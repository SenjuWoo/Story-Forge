// Pure helpers behind the Write view, the reader and the Bible: block versions, selection ranges,
// display-to-raw offset mapping, word counts, export names, list moves. DOM-free, so they run
// under `node --test` (tests/view-write.test.js). Importing this module does nothing.

import { blockText, chapterText } from '../core/schema.js';
import { wordCount, nowIso } from '../core/util.js';

/** Reading speed used for "min read" estimates (words per minute). */
export const READ_WPM = 230;

/**
 * "2 / 3" for a block with several versions, '' for one version.
 * @param {object} block
 * @returns {string}
 */
export function versionLabel(block) {
  const n = Array.isArray(block && block.versions) ? block.versions.length : 0;
  if (n < 2) return '';
  return `${activeIndex(block) + 1} / ${n}`;
}

/**
 * The active version index, clamped to the versions that exist (0 when none).
 * @param {object} block
 * @returns {number}
 */
export function activeIndex(block) {
  const n = Array.isArray(block && block.versions) ? block.versions.length : 0;
  if (!n) return 0;
  const a = Number.isInteger(block.active) ? block.active : n - 1;
  return Math.max(0, Math.min(n - 1, a));
}

/**
 * Move the active version by `dir` (-1 previous, +1 next). Stops at the ends (no wrap).
 * Mutates the block. Returns true when the active version changed.
 * @param {object} block
 * @param {number} dir
 * @returns {boolean}
 */
export function stepVersion(block, dir) {
  const n = Array.isArray(block && block.versions) ? block.versions.length : 0;
  if (n < 2) return false;
  const from = activeIndex(block);
  const to = Math.max(0, Math.min(n - 1, from + (dir < 0 ? -1 : 1)));
  if (to === from) return false;
  block.active = to;
  return true;
}

/**
 * Store an edit as a new active version, only when the text really changed (whitespace at the
 * ends ignored). Older versions stay. Mutates the block. Returns true when a version was added.
 * @param {object} block
 * @param {string} text
 * @param {{ model?: string, ts?: string }} [opts]
 * @returns {boolean}
 */
export function applyEdit(block, text, { model = '', ts } = {}) {
  const next = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '').replace(/^\s*\n/, '');
  if (next.trim() === blockText(block).trim()) return false;
  if (!Array.isArray(block.versions)) block.versions = [];
  block.versions.push({ text: next, ts: ts || nowIso(), model });
  block.active = block.versions.length - 1;
  return true;
}

/**
 * Clamp and order a selection range inside a text. Returns null for an empty range.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {{ start: number, end: number, text: string }|null}
 */
export function normalizeRange(text, start, end) {
  const t = String(text ?? '');
  let a = Math.max(0, Math.min(t.length, Number(start) || 0));
  let b = Math.max(0, Math.min(t.length, Number(end) || 0));
  if (a > b) [a, b] = [b, a];
  // Trim whitespace at the edges of the selection so a sloppy drag still reads as a passage.
  while (a < b && /\s/.test(t[a])) a++;
  while (b > a && /\s/.test(t[b - 1])) b--;
  if (a === b) return null;
  return { start: a, end: b, text: t.slice(a, b) };
}

/**
 * True when `range` still points at the passage it was taken from (the block was not edited,
 * regenerated or switched to another version since).
 * @param {string} text current block text
 * @param {{ start: number, end: number, text: string }} range
 * @returns {boolean}
 */
export function rangeStillValid(text, range) {
  return !!range && String(text ?? '').slice(range.start, range.end) === range.text;
}

/**
 * Replace `[start, end)` of `text` with `replacement`.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @param {string} replacement
 * @returns {string}
 */
export function replaceRange(text, start, end, replacement) {
  const t = String(text ?? '');
  return t.slice(0, start) + String(replacement ?? '').trim() + t.slice(end);
}

/**
 * Insert `addition` after position `end`: as its own paragraph when it holds several paragraphs or
 * `end` closes a paragraph, else after one space in the running sentence.
 * @param {string} text
 * @param {number} end
 * @param {string} addition
 * @returns {string}
 */
export function insertAfter(text, end, addition) {
  const t = String(text ?? '');
  const add = String(addition ?? '').trim();
  if (!add) return t;
  const at = Math.max(0, Math.min(t.length, end));
  const before = t.slice(0, at).replace(/[ \t]+$/, '');
  const after = t.slice(at).replace(/^[ \t]+/, '');
  const paragraph = /\n\s*\n/.test(add) || at >= t.length || /^\n/.test(after);
  if (paragraph) {
    const rest = after.replace(/^\n+/, '');
    return `${before}\n\n${add}${rest ? `\n\n${rest}` : ''}`;
  }
  return `${before} ${add}${after ? (/^[\s.,;:!?)]/.test(after) ? '' : ' ') + after : ''}`;
}

/**
 * Raw-text start offset of every rendered text node. `prose()` keeps story text literal and only
 * drops markup (`*`, `**`, scene-break lines, newlines), so each text node occurs in the raw text
 * in order: a forward search finds it. -1 when a node cannot be placed (then callers fall back).
 * @param {string} raw
 * @param {string[]} nodeTexts text of each rendered text node, in document order
 * @returns {number[]}
 */
export function mapNodesToRaw(raw, nodeTexts) {
  const t = String(raw ?? '');
  const out = [];
  let cursor = 0;
  for (const s of nodeTexts || []) {
    const piece = String(s ?? '');
    if (!piece) { out.push(cursor); continue; }
    const at = t.indexOf(piece, cursor);
    if (at < 0) { out.push(-1); continue; }
    out.push(at);
    cursor = at + piece.length;
  }
  return out;
}

/**
 * Locate a passage in raw text when the node map could not (last resort): exact match first,
 * then a match that ignores `*` markup and runs of whitespace. Returns the raw range or null.
 * @param {string} raw
 * @param {string} passage
 * @returns {{ start: number, end: number }|null}
 */
export function findPassage(raw, passage) {
  const t = String(raw ?? '');
  const p = String(passage ?? '').trim();
  if (!p) return null;
  const at = t.indexOf(p);
  if (at >= 0) return { start: at, end: at + p.length };
  // Build a stripped copy of the raw text with an index back to raw positions.
  const map = [];
  let flat = '';
  let lastSpace = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '*') continue;
    const space = /\s/.test(c);
    if (space && lastSpace) continue;
    flat += space ? ' ' : c;
    map.push(i);
    lastSpace = space;
  }
  const want = p.replace(/\*/g, '').replace(/\s+/g, ' ');
  const k = flat.indexOf(want);
  if (k < 0) return null;
  return { start: map[k], end: map[k + want.length - 1] + 1 };
}

/**
 * Words in a chapter's prose (notes, directions and pictures do not count).
 * @param {object} chapter
 * @returns {number}
 */
export function chapterWords(chapter) {
  return chapter ? wordCount(chapterText(chapter)) : 0;
}

/**
 * Words in every chapter of the story.
 * @param {object} project
 * @returns {number}
 */
export function storyWords(project) {
  return ((project && project.story && project.story.chapters) || []).reduce((n, c) => n + chapterWords(c), 0);
}

/**
 * "6 min read" style estimate; "under a minute" for short text, '' for none.
 * @param {number} words
 * @param {number} [wpm]
 * @returns {string}
 */
export function readingTime(words, wpm = READ_WPM) {
  const w = Number(words) || 0;
  if (w <= 0) return '';
  const min = w / wpm;
  if (min < 1) return 'under a minute';
  return `${Math.round(min)} min read`;
}

/**
 * "1,234 words" (singular for one).
 * @param {number} n
 * @returns {string}
 */
export function wordsLabel(n) {
  const v = Number(n) || 0;
  return `${v.toLocaleString('en-US')} ${v === 1 ? 'word' : 'words'}`;
}

/**
 * File name for an export: a slug of the title plus the extension ("the-ninth-ward.epub").
 * @param {object} project
 * @param {string} ext without the dot
 * @returns {string}
 */
export function exportFileName(project, ext) {
  const slug = String((project && project.title) || 'story').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'story';
  return `${slug}.${String(ext || 'txt').replace(/^\.+/, '')}`;
}

/**
 * Asset ids an export needs: the cover and every picture block (deduplicated, in story order).
 * @param {object} project
 * @returns {string[]}
 */
export function exportAssetIds(project) {
  const ids = [];
  if (project && project.coverAssetId) ids.push(project.coverAssetId);
  for (const ch of (project && project.story && project.story.chapters) || []) {
    for (const b of ch.blocks || []) if (b.kind === 'image' && b.assetId && !ids.includes(b.assetId)) ids.push(b.assetId);
  }
  return ids;
}

/**
 * The picture that should sit behind a reading position: the nearest image block at or above
 * `blockIndex` in the chapter, else the project cover, else null.
 * @param {object} project
 * @param {object} chapter
 * @param {number} blockIndex
 * @returns {string|null} asset id
 */
export function backdropAssetId(project, chapter, blockIndex) {
  const blocks = (chapter && chapter.blocks) || [];
  for (let i = Math.min(blockIndex, blocks.length - 1); i >= 0; i--) {
    const b = blocks[i];
    if (b && b.kind === 'image' && b.assetId) return b.assetId;
  }
  return (project && project.coverAssetId) || null;
}

/**
 * Move an item inside an array (in place). Out-of-range targets are clamped. Returns true when
 * something moved.
 * @param {any[]} list
 * @param {number} from
 * @param {number} to
 * @returns {boolean}
 */
export function moveItem(list, from, to) {
  if (!Array.isArray(list) || from < 0 || from >= list.length) return false;
  const t = Math.max(0, Math.min(list.length - 1, to));
  if (t === from) return false;
  const [x] = list.splice(from, 1);
  list.splice(t, 0, x);
  return true;
}

/**
 * The last `max` characters of a text, cut forward to a sentence (else a word) start so the
 * excerpt does not begin mid-word. Used for "illustrate the last scene".
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
export function tailText(text, max = 1200) {
  const t = String(text ?? '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(t.length - max);
  const s = cut.search(/[.!?…]["'”’)\]]*\s+\S/);
  if (s >= 0 && s < max * 0.4) return cut.slice(cut.slice(s).search(/\s\S/) + s + 1).trim();
  const w = cut.search(/\s\S/);
  return (w >= 0 ? cut.slice(w + 1) : cut).trim();
}

/**
 * The chapter a Write route means: `rest[0]` when it names a chapter of the project, else the
 * active chapter, else the last one, else null.
 * @param {object} project
 * @param {string} [chapterId]
 * @returns {object|null}
 */
export function pickChapter(project, chapterId) {
  const list = (project && project.story && project.story.chapters) || [];
  return list.find((c) => c.id === chapterId)
    || list.find((c) => c.id === project.story.activeChapterId)
    || list[list.length - 1] || null;
}

/**
 * Short text for a chapter row: its summary when finished, else the first prose line.
 * @param {object} chapter
 * @param {number} [max]
 * @returns {string}
 */
export function chapterBlurb(chapter, max = 110) {
  const s = String((chapter && chapter.summary) || '').trim() || chapterText(chapter || { blocks: [] }).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : s;
}

/**
 * "0:07" elapsed label from milliseconds.
 * @param {number} ms
 * @returns {string}
 */
export function elapsed(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

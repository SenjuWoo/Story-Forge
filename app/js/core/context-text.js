// Text cleanup for model replies and request metadata. Helpers behind context.js.

const PREFACE_RE = /^(?:sure|certainly|of course|okay|ok|alright|all right|absolutely|great|understood|here(?:'s|’s| is| are| you go| goes)|below is|as requested)\b/i;

function norm(s) {
  return String(s || '').toLowerCase().replace(/\{\{[^}]*\}\}/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** True for a short "Sure, here is the next part:" style line. */
function isPreface(line) {
  const l = line.trim();
  if (!l || l.length > 160) return false;
  if (!PREFACE_RE.test(l)) return false;
  return /[:!.]$/.test(l) || /\bhere\b/i.test(l) || /\b(story|continu|scene|passage|opening|text|version|rewrite|draft)/i.test(l);
}

/** True when `line` repeats the start of the task instruction. */
function isEcho(line, instruction) {
  const a = norm(line);
  if (a.length < 20) return false;
  const b = norm(instruction);
  return b.startsWith(a) || (a.length >= 30 && b.includes(a));
}

function dropLeadingLines(text, test) {
  let t = text;
  for (let i = 0; i < 2; i++) {
    const nl = t.indexOf('\n');
    const first = nl < 0 ? t : t.slice(0, nl);
    if (nl < 0 || !test(first)) break;
    t = t.slice(nl + 1).replace(/^\s+/, '');
  }
  return t;
}

/**
 * Clean prose from a model: trimmed, with a leading echo of the instruction or a leading
 * "Sure, here is..." preface line removed. (Thinking is already stripped by chat().)
 * @param {string} text
 * @param {string} [instruction]
 * @returns {string}
 */
export function cleanProse(text, instruction = '') {
  const t = String(text || '').trim();
  const out = dropLeadingLines(t, (line) => isPreface(line) || isEcho(line, instruction));
  return out.trim() || t;
}

const QUOTE_PAIRS = [['"', '"'], ['“', '”'], ['«', '»'], ['„', '“'], ['\'', '\''], ['‘', '’'], ['「', '」']];

/**
 * Clean a text-task reply: trimmed, a preface line removed, a wrapping code fence removed, and
 * one pair of quotes removed only when it wraps the whole text (no quote of either kind inside).
 * @param {string} text
 * @returns {string}
 */
export function cleanText(text) {
  let t = String(text || '').trim();
  const fence = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
  if (fence) t = fence[1].trim();
  const nl = t.indexOf('\n');
  if (nl > 0 && isPreface(t.slice(0, nl))) {
    t = t.slice(nl + 1).trim();
    const f2 = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
    if (f2) t = f2[1].trim();
  }
  for (const [open, close] of QUOTE_PAIRS) {
    if (t.length > 2 && t.startsWith(open) && t.endsWith(close)) {
      const inner = t.slice(open.length, t.length - close.length);
      if (!inner.includes(open) && !inner.includes(close)) {
        t = inner.trim();
      }
      break;
    }
  }
  return t;
}

/**
 * Separator between text cut off at the length limit and its continuation: nothing when either
 * side already has whitespace or the continuation starts with closing punctuation, else a space.
 * @param {string} soFar
 * @param {string} next
 * @returns {string}
 */
export function joinContinuation(soFar, next) {
  if (!soFar || !next) return '';
  if (/\s$/.test(soFar) || /^\s/.test(next)) return '';
  if (/^[,.;:!?…)\]}’”»'-]/.test(next)) return '';
  return ' ';
}

// Where text may be cut: a full stop, question mark, exclamation mark or ellipsis, then any closing
// quotes, brackets or emphasis marks. A dash is never a place to cut (it sits mid-sentence).
const CUT_POINT = /[.!?…]["'”’»」』)\]*_]*/gu;
// Text that ends like this is finished: the above, or a deliberate trailing dash or tilde.
const ENDS_COMPLETE = /[.!?…—–~]["'”’»」』)\]*_]*\s*$/u;
// A full stop after one of these does not end a sentence (titles, initials, common abbreviations).
const ABBREVIATION = /(?:^|[\s("'“‘—–-])(?:Dr|Mr|Mrs|Ms|Mx|St|Prof|Sr|Jr|Lt|Col|Gen|Capt|Sgt|Rev|Hon|Mt|No|vs|etc|e\.g|i\.e|\p{Lu})$/u;

/** Offsets just after each sentence that ends inside `t` (followed by white space). */
function cutPoints(t) {
  const out = [];
  for (const m of t.matchAll(CUT_POINT)) {
    const end = m.index + m[0].length;
    if (end >= t.length || !/\s/.test(t[end])) continue;
    if (t[m.index] === '.' && ABBREVIATION.test(t.slice(Math.max(0, m.index - 6), m.index))) continue;
    out.push(end);
  }
  return out;
}

/**
 * True when text reads as punctuated prose that stops in the middle of a sentence: every earlier
 * line ends a sentence and the last one breaks off in running text. Left alone: verse, lists and
 * headings (lines that never end in a full stop), a last line that ends on a closing quote or
 * bracket, a scene break or an all-capitals marker (`* * *`, `THE END`), and a short closing
 * line. Used when a provider does not say that it hit the length limit.
 * @param {string} text
 * @returns {boolean}
 */
export function looksCutOff(text) {
  const lines = String(text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return false;
  const last = lines.pop();
  if (ENDS_COMPLETE.test(last)) return false;
  if (!/[\p{L}\p{N},;:]$/u.test(last) || !/\p{Ll}/u.test(last)) return false;
  if (!lines.every((l) => ENDS_COMPLETE.test(l))) return false;
  const inLast = cutPoints(last).length;
  if (!inLast && last.split(/\s+/).length < 6) return false;
  return lines.length + inLast >= 2;
}

/**
 * Prose that was cut off at the length limit, trimmed back to its last complete sentence so a
 * block never ends on a fragment (the next continuation would restate it). Text that already ends
 * on a sentence is returned unchanged; so is text where the trim would drop more than
 * `maxLoss` of it (a single long unfinished sentence is better than nothing).
 * @param {string} text
 * @param {{ maxLoss?: number }} [opts]
 * @returns {string}
 */
export function completeProse(text, { maxLoss = 0.4 } = {}) {
  const t = String(text || '').trimEnd();
  if (!t || ENDS_COMPLETE.test(t)) return t;
  const points = cutPoints(t);
  const cut = points.length ? points[points.length - 1] : -1;
  if (cut < 0 || cut < t.length * (1 - maxLoss)) return t;
  return t.slice(0, cut);
}

/**
 * Remove from the start of `next` any text that repeats the end of `prev` (models often restate
 * the last line before going on). Only overlaps of at least `min` characters count.
 * @param {string} prev
 * @param {string} next
 * @param {{ min?: number, max?: number }} [opts]
 * @returns {string}
 */
export function stripOverlap(prev, next, { min = 16, max = 400 } = {}) {
  const a = String(prev || '').trimEnd();
  const b = String(next || '');
  const lead = b.length - b.trimStart().length;
  const body = b.slice(lead);
  for (let k = Math.min(max, a.length, body.length); k >= min; k--) {
    if (a.endsWith(body.slice(0, k))) {
      const rest = body.slice(k);
      // Keep the cut only on a word boundary, so a shared prefix of two different words stays.
      if (!rest || /^[\s,.;:!?…—–"'”’)\]]/u.test(rest) || /\s$/.test(body.slice(0, k))) return rest.replace(/^\s+/, '');
    }
  }
  return b;
}

/**
 * Request metadata about the project (SPEC 6.4 meta.project), extended with names the offline
 * demo and diagnostics use. Never contains story text beyond the premise.
 * @param {object|null} project
 * @returns {object}
 */
export function projectMeta(project) {
  if (!project) return { title: '', premise: '', genreIds: [], ratingId: '', world: '', cast: [], places: [] };
  const codex = Array.isArray(project.codex) ? project.codex : [];
  return {
    title: project.title || '',
    premise: project.premise || '',
    genreIds: (project.settings && project.settings.genreIds) || [],
    ratingId: (project.settings && project.settings.ratingId) || '',
    world: (project.world && project.world.name) || '',
    cast: codex.filter((e) => e.type === 'character' && e.enabled !== false).map((e) => ({ id: e.id, name: e.name, role: (e.fields && e.fields.role) || '' })),
    places: codex.filter((e) => e.type === 'location' && e.enabled !== false).map((e) => e.name)
  };
}

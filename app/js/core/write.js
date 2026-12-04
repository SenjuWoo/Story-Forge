// Writing tools over the manuscript: continue, write a beat, regenerate (versions, nothing ever
// deleted), selection tools, brainstorming, feedback, user tools, chapters. SPEC 6.7.

import { newChapter as makeChapter, newBlock, blockText, chapterText, touch } from './schema.js';
import { nowIso, wordCount } from './util.js';
import { REWRITE_MODES } from '../data/index.js';
import { storyHistory } from './prompt.js';
import { stripOverlap } from './context-text.js';
import { summarizeChapter } from './memory.js';

/** Thrown by write tools. code: 'not_found' | 'bad_block'. */
export class WriteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WriteError';
    this.code = code;
  }
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * The active chapter (else the last one), creating "Chapter 1" when the story has none.
 * @param {object} project
 * @returns {object} Chapter
 */
export function ensureChapter(project) {
  const story = project.story;
  let ch = story.chapters.find((c) => c.id === story.activeChapterId) || story.chapters[story.chapters.length - 1];
  if (!ch) {
    ch = makeChapter({ title: 'Chapter 1' });
    story.chapters.push(ch);
  }
  story.activeChapterId = ch.id;
  return ch;
}

function chapterFor(project, chapterId) {
  if (chapterId) {
    const ch = project.story.chapters.find((c) => c.id === chapterId);
    if (!ch) throw new WriteError('not_found', 'That chapter no longer exists');
    return ch;
  }
  return ensureChapter(project);
}

// `before` is the text the new prose follows: an echo of its last lines is dropped.
function version(r, before = '') {
  const text = before ? (stripOverlap(before, r.text) || r.text) : r.text;
  return { text, ts: nowIso(), model: r.model || '' };
}

function sceneTail(chapter) {
  return chapterText(chapter);
}

/**
 * Continue the story. A non-empty direction is stored as a direction block before the new prose
 * block; both are added only when the model call succeeds.
 * @param {object} ctx
 * @param {object} project
 * @param {{ chapterId?: string, direction?: string, words?: number, signal?: AbortSignal, onDelta?: Function, onStatus?: Function }} [opts]
 * @returns {Promise<object>} the new prose Block
 */
export async function continueStory(ctx, project, { chapterId, direction = '', words, signal, onDelta, onStatus } = {}) {
  const ch = chapterFor(project, chapterId);
  const dir = str(direction);
  const history = storyHistory(project, { chapterId: ch.id });
  const r = await ctx.run('write.continue', {
    project, chapterId: ch.id, history, words, signal, onDelta, onStatus, vars: { direction: dir ? `Direction: ${dir}` : '' }
  });
  const before = sceneTail(ch);
  if (dir) ch.blocks.push(newBlock('direction', dir));
  const block = newBlock('prose', '', { versions: [version(r, before)] });
  ch.blocks.push(block);
  touch(project);
  return block;
}

/**
 * Write an outline beat as prose at the end of a chapter and mark the beat done.
 * @param {object} ctx
 * @param {object} project
 * @param {{ beatId: string, chapterId?: string, words?: number, signal?: AbortSignal, onDelta?: Function }} opts
 * @returns {Promise<object>} Block
 */
export async function writeBeat(ctx, project, { beatId, chapterId, words, signal, onDelta, onStatus } = {}) {
  const beat = project.story.outline.find((b) => b.id === beatId);
  if (!beat) throw new WriteError('not_found', 'That beat no longer exists');
  const ch = chapterFor(project, chapterId || beat.chapterId || undefined);
  const r = await ctx.run('write.beat', {
    project, chapterId: ch.id, history: storyHistory(project, { chapterId: ch.id }), words, signal, onDelta, onStatus,
    vars: { beat: [str(beat.title), str(beat.summary)].filter(Boolean).join(': ') }
  });
  const block = newBlock('prose', '', { versions: [version(r, sceneTail(ch))] });
  ch.blocks.push(block);
  beat.done = true;
  beat.chapterId = ch.id;
  touch(project);
  return block;
}

/**
 * Generate a new version of a prose block from the story before it (the direction block right
 * before it, if any, steers it). The new version becomes active; older versions stay. A failed
 * call leaves the block untouched.
 * @param {object} ctx
 * @param {object} project
 * @param {{ chapterId?: string, blockId: string, signal?: AbortSignal, onDelta?: Function }} opts
 * @returns {Promise<object>} Block
 */
export async function regenerateBlock(ctx, project, { chapterId, blockId, signal, onDelta, onStatus } = {}) {
  const ch = chapterId ? chapterFor(project, chapterId) : project.story.chapters.find((c) => c.blocks.some((b) => b.id === blockId));
  const idx = ch ? ch.blocks.findIndex((b) => b.id === blockId) : -1;
  if (idx < 0) throw new WriteError('not_found', 'That block no longer exists');
  const block = ch.blocks[idx];
  if (block.kind !== 'prose') throw new WriteError('bad_block', 'Only prose blocks can be regenerated');
  let history = storyHistory(project, { chapterId: ch.id, uptoBlockId: block.id });
  let direction = '';
  const prev = ch.blocks.slice(0, idx).reverse().find((b) => b.kind === 'prose' || b.kind === 'direction');
  if (prev && prev.kind === 'direction') {
    direction = blockText(prev).trim();
    if (history.length && history[history.length - 1].role === 'user') history = history.slice(0, -1);
  }
  const words = Math.max(80, wordCount(blockText(block))) || undefined;
  const isOpening = !history.length && project.story.chapters.indexOf(ch) === 0;
  const r = await ctx.run(isOpening ? 'forge.opening' : 'write.continue', {
    project, chapterId: ch.id, history, words, signal, onDelta, onStatus,
    vars: isOpening ? { beat: direction } : { direction: direction ? `Direction: ${direction}` : '' }
  });
  block.versions.push(version(r));
  block.active = block.versions.length - 1;
  touch(project);
  return block;
}

async function textTool(ctx, project, taskId, vars, { chapterId, signal, onDelta, tail } = {}) {
  const ch = project.story.chapters.length || chapterId ? chapterFor(project, chapterId) : null;
  const r = await ctx.run(taskId, { project, chapterId: ch && ch.id, vars, signal, onDelta, tail: tail !== undefined ? tail : (ch ? sceneTail(ch) : '') });
  return r;
}

/**
 * Rewrite a passage (write.rewrite). `modeId` picks a REWRITE_MODES phrasing; `how` overrides it.
 * @returns {Promise<string>}
 */
export async function rewriteSelection(ctx, project, { text, modeId, how, chapterId, signal, onDelta } = {}) {
  const mode = REWRITE_MODES.find((m) => m.id === modeId);
  const phrasing = str(how) || (mode ? mode.how : '');
  return (await textTool(ctx, project, 'write.rewrite', { selection: str(text), how: phrasing }, { chapterId, signal, onDelta })).text;
}

/** Expand a passage to about twice its length (write.expand). @returns {Promise<string>} */
export async function expandSelection(ctx, project, { text, chapterId, signal, onDelta } = {}) {
  return (await textTool(ctx, project, 'write.expand', { selection: str(text) }, { chapterId, signal, onDelta })).text;
}

/** Cut a passage to about half its length (write.shorten). @returns {Promise<string>} */
export async function shortenSelection(ctx, project, { text, chapterId, signal, onDelta } = {}) {
  return (await textTool(ctx, project, 'write.shorten', { selection: str(text) }, { chapterId, signal, onDelta })).text;
}

const SENSES = ['sight', 'sound', 'smell', 'taste', 'touch', 'metaphor'];
const lines = (v) => (Array.isArray(v) ? v : (str(v) ? [v] : [])).map(str).filter(Boolean);

/**
 * Sensory lines for a moment (write.describe).
 * @returns {Promise<{ sight: string[], sound: string[], smell: string[], taste: string[], touch: string[], metaphor: string[] }>}
 */
export async function describeSelection(ctx, project, { text, chapterId, signal } = {}) {
  const r = await textTool(ctx, project, 'write.describe', { selection: str(text) }, { chapterId, signal });
  const out = {};
  for (const k of SENSES) out[k] = lines(r.value && r.value[k]);
  return out;
}

/** Brainstorm options for a topic (write.brainstorm). @returns {Promise<string[]>} */
export async function brainstorm(ctx, project, { topic, count = 8, signal } = {}) {
  const r = await ctx.run('write.brainstorm', { project, vars: { topic: str(topic) || 'what could happen next', count }, signal });
  return lines(r.value).slice(0, Math.max(1, count));
}

/** Plot twists at the current point (write.twist). @returns {Promise<{ twist: string, setup: string, fallout: string }[]>} */
export async function twists(ctx, project, { chapterId, signal } = {}) {
  const r = await textTool(ctx, project, 'write.twist', {}, { chapterId, signal });
  return (Array.isArray(r.value) ? r.value : []).map((t) => ({ twist: str(t && t.twist), setup: str(t && t.setup), fallout: str(t && t.fallout) }))
    .filter((t) => t.twist);
}

/** Three directions for the next scene (write.suggest). @returns {Promise<string[]>} */
export async function suggestNext(ctx, project, { chapterId, signal } = {}) {
  const r = await textTool(ctx, project, 'write.suggest', {}, { chapterId, signal });
  return lines(r.value);
}

/** Editorial feedback on a passage, else on the active chapter (write.feedback). @returns {Promise<string>} */
export async function feedback(ctx, project, { text, chapterId, signal, onDelta } = {}) {
  const selection = str(text) || (project.story.chapters.length ? chapterText(chapterFor(project, chapterId)) : '');
  const r = await ctx.run('write.feedback', { project, vars: { selection }, signal, onDelta });
  return r.text;
}

/**
 * Run a user-defined tool (write.custom). `tool` is a tool preset object or its id. Without a
 * selection the chapter's latest text is used.
 * @returns {Promise<string>}
 */
export async function runTool(ctx, project, { tool, text, chapterId, signal, onDelta } = {}) {
  const t = tool && typeof tool === 'object' ? tool : ctx.presets.get('tool', tool);
  const ch = project.story.chapters.length || chapterId ? chapterFor(project, chapterId) : null;
  const selection = str(text) || (ch ? chapterText(ch).slice(-6000) : '');
  const r = await ctx.run('write.custom', {
    project, chapterId: ch && ch.id, vars: { instruction: str(t && t.instruction) || 'Improve this text.', selection }, signal, onDelta,
    tail: ch ? sceneTail(ch) : ''
  });
  return r.text;
}

/**
 * Title and summarise a chapter (memory.chapter); the summary feeds the memory slot of later chapters.
 * @returns {Promise<object>} Chapter
 */
export async function finishChapter(ctx, project, chapterId, { signal } = {}) {
  const ch = chapterFor(project, chapterId);
  await summarizeChapter(ctx, project, ch, { signal });
  touch(project);
  return ch;
}

/**
 * Add a chapter and make it active. With `beatId` the beat is assigned to it.
 * @param {object} project
 * @param {{ title?: string, beatId?: string }} [opts]
 * @returns {object} Chapter
 */
export function newChapter(project, { title, beatId } = {}) {
  const ch = makeChapter({ title: str(title) || `Chapter ${project.story.chapters.length + 1}` });
  project.story.chapters.push(ch);
  project.story.activeChapterId = ch.id;
  if (beatId) {
    const beat = project.story.outline.find((b) => b.id === beatId);
    if (beat) beat.chapterId = ch.id;
  }
  touch(project);
  return ch;
}

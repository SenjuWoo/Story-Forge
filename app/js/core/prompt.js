// Prompt assembly: lore activation, cast selection, history turns, and the two message builders
// (prose through the project's prompt stack with a token budget; utility tasks with a fixed
// system message). SPEC 6.3.

import { estimateTokens, renderMacros, truncateToTokens } from './util.js';
import { blockText, msgText, getEntry } from './schema.js';
import { createPresets } from './presets.js';
import {
  POVS, SLOT_HEADINGS, UNNAMED_PLAYER, DEFAULT_STACK_ID, DEFAULT_PLAY_STACK_ID, JSON_SYSTEM, TEXT_SYSTEM, VISION_SYSTEM, DEFAULT_RATING_ID
} from '../data/index.js';
import {
  findTerms, characterTerms, entryTerms, renderEntry, buildDigest, playerName, formatInput
} from './prompt-render.js';

export {
  renderEntry, buildDigest, playerName, formatInput, findTerms, characterTerms, entryTerms, normalizeForMatch,
  lastWordMatch, entrySummaryLine
} from './prompt-render.js';

const MSG_OVERHEAD = 4; // rough per-message framing tokens
const SCAN_TOKENS = 1500;

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const tok = (s) => (s ? estimateTokens(s) + MSG_OVERHEAD : 0);

/** Plain text of OpenAI message content (string or parts). */
export function contentText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).join('');
  return '';
}

/**
 * Lore that applies to `scanText`: enabled non-character entries that are `always` on, or whose
 * name, alias or key appears as a whole word (case-insensitive, any script). Sorted by priority
 * (high first), then by the position of their last mention (latest first).
 * @param {object} project
 * @param {string} scanText
 * @param {{ max?: number }} [opts]
 * @returns {object[]} Entry[]
 */
export function activateLore(project, scanText, { max = 12 } = {}) {
  const codex = Array.isArray(project && project.codex) ? project.codex : [];
  const hits = [];
  for (const e of codex) {
    if (!e || e.enabled === false || e.type === 'character') continue;
    const pos = findTerms(scanText || '', entryTerms(e));
    if (pos < 0 && !e.always) continue;
    hits.push({ e, pos, pri: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50 });
  }
  hits.sort((a, b) => b.pri - a.pri || b.pos - a.pos);
  return hits.slice(0, Math.max(0, max)).map((h) => h.e);
}

/**
 * Characters in play: explicit ids first, then `always` characters, then characters named in
 * `scanText` (full name, alias or a distinctive name part; latest mention first). `exclude`
 * ids (the player's character) are never returned. Never more than `max`.
 * @param {object} project
 * @param {{ ids?: string[], scanText?: string, max?: number, exclude?: string[] }} [opts]
 * @returns {object[]} Entry[]
 */
export function castInPlay(project, { ids = [], scanText = '', max = 6, exclude = [] } = {}) {
  const codex = Array.isArray(project && project.codex) ? project.codex : [];
  const skip = new Set((exclude || []).filter(Boolean));
  const out = [];
  const seen = new Set();
  const add = (e) => {
    if (!e || e.type !== 'character' || seen.has(e.id) || skip.has(e.id)) return;
    seen.add(e.id);
    out.push(e);
  };
  for (const id of ids || []) add(getEntry(project, id));
  for (const e of codex) if (e && e.always && e.enabled !== false) add(e);
  if (scanText) {
    const named = [];
    for (const e of codex) {
      if (!e || e.type !== 'character' || e.enabled === false || seen.has(e.id)) continue;
      const pos = findTerms(scanText, characterTerms(e));
      if (pos >= 0) named.push({ e, pos });
    }
    named.sort((a, b) => b.pos - a.pos);
    for (const n of named) add(n.e);
  }
  return out.slice(0, Math.max(0, max));
}

function activeChapter(project, chapterId) {
  const chapters = (project && project.story && project.story.chapters) || [];
  return chapters.find((c) => c.id === chapterId)
    || chapters.find((c) => c.id === (project.story && project.story.activeChapterId))
    || chapters[chapters.length - 1] || null;
}

/**
 * Story turns of one chapter (the given, else the active, else the last): prose blocks ->
 * assistant, direction blocks -> user "[Direction: ...]", notes and images skipped. Stops before
 * `uptoBlockId` when given.
 * @param {object} project
 * @param {{ chapterId?: string, uptoBlockId?: string }} [opts]
 * @returns {{ role: 'assistant'|'user', content: string }[]}
 */
export function storyHistory(project, { chapterId, uptoBlockId } = {}) {
  const ch = activeChapter(project, chapterId);
  if (!ch) return [];
  const turns = [];
  for (const b of ch.blocks || []) {
    if (uptoBlockId && b.id === uptoBlockId) break;
    const t = blockText(b).trim();
    if (!t) continue;
    if (b.kind === 'prose') turns.push({ role: 'assistant', content: t });
    else if (b.kind === 'direction') turns.push({ role: 'user', content: `[Direction: ${t}]` });
  }
  return turns;
}

/**
 * Session turns after `session.summarizedUpTo`: narrator/character -> assistant (character lines
 * prefixed "Name: " in chat mode), player -> user (formatted by input mode), system -> user "[...]".
 * @param {object} project
 * @param {object} session
 * @param {{ uptoMsgId?: string }} [opts] stop before this message
 * @returns {{ role: 'assistant'|'user', content: string }[]}
 */
export function sessionHistory(project, session, { uptoMsgId } = {}) {
  if (!session || !Array.isArray(session.messages)) return [];
  const start = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  const name = playerName(project, session);
  const turns = [];
  for (let i = start; i < session.messages.length; i++) {
    const m = session.messages[i];
    if (uptoMsgId && m.id === uptoMsgId) break;
    const t = msgText(m).trim();
    if (!t) continue;
    if (m.role === 'player') {
      turns.push({ role: 'user', content: formatInput(t, m.inputMode || 'do', name) });
    } else if (m.role === 'system') {
      turns.push({ role: 'user', content: `[${t}]` });
    } else {
      const who = m.role === 'character' && session.mode === 'chat' && m.charId ? (getEntry(project, m.charId) || {}).name : '';
      turns.push({ role: 'assistant', content: who && !t.startsWith(`${who}:`) ? `${who}: ${t}` : t });
    }
  }
  return turns;
}

function resolveStack(reg, project, stackId, session) {
  const own = project && project.settings && project.settings.stackId;
  let id = stackId;
  if (!id) id = session ? (own && own !== DEFAULT_STACK_ID ? own : DEFAULT_PLAY_STACK_ID) : (own || DEFAULT_STACK_ID);
  return reg.get('stack', id);
}

function baseMacros(project, session, cast) {
  const s = (project && project.settings) || {};
  const player = playerName(project, session);
  return {
    player, user: player, language: s.language || 'English', title: (project && project.title) || '',
    world: (project && project.world && project.world.name) || '', char: (cast && cast[0] && cast[0].name) || ''
  };
}

function taskMacros(task, base, vars) {
  const out = { ...base };
  for (const v of task.vars || []) out[v] = '';
  for (const [k, v] of Object.entries(vars || {})) if (v !== undefined && v !== null) out[k] = v;
  return out;
}

function wrapSlot(block, content, macros) {
  const own = typeof block.content === 'string' && block.content.includes('{{content}}') ? block.content : '';
  const heading = own || (SLOT_HEADINGS[block.slot] && SLOT_HEADINGS[block.slot].includes('{{content}}') ? SLOT_HEADINGS[block.slot] : '');
  if (!heading) return content;
  // Each piece is macro-rendered once; split/join keeps `$` patterns in content literal.
  return renderMacros(heading, macros).split('{{content}}').join(content);
}

function styleSlot(reg, settings) {
  const style = reg.get('style', settings.styleId);
  const pov = POVS.find((p) => p.id === settings.pov) || POVS.find((p) => p.id === 'third-limited');
  const line = `Point of view: ${pov ? pov.line : str(settings.pov)}. Tense: ${settings.tense || 'past'}. Language: ${settings.language || 'English'}.`;
  return [str(style && style.directive), line].filter(Boolean).join('\n');
}

function worldSlot(world, level) {
  const w = world || {};
  const rows = [['Name', w.name], ['Summary', w.summary]];
  if (level === 'full') rows.push(['Era', w.era], ['Tone', w.tone], ['Rules', w.rules]);
  return rows.filter(([, v]) => str(v)).map(([k, v]) => `${k}: ${str(v)}`).join('\n');
}

function memoryItems(project, session, chapterId) {
  if (session) return str(session.summary) ? [{ label: 'session summary', text: str(session.summary) }] : [];
  const chapters = (project.story && project.story.chapters) || [];
  const current = activeChapter(project, chapterId);
  const idx = current ? chapters.indexOf(current) : chapters.length;
  const items = [];
  chapters.slice(0, idx < 0 ? chapters.length : idx).forEach((c, i) => {
    if (str(c.summary)) items.push({ label: `summary of "${c.title || `Chapter ${i + 1}`}"`, text: `${c.title || `Chapter ${i + 1}`}: ${str(c.summary)}` });
  });
  return items;
}

/**
 * Messages for a prose task through the prompt stack, fitted to the context budget (SPEC 6.3).
 * @param {{ project: object, presets?: object, taskId: string, vars?: object, history?: object[],
 *   stackId?: string, castIds?: string[], session?: object, chapterId?: string, contextTokens?: number,
 *   maxOutputTokens?: number, extraSystem?: string }} opts
 * @returns {{ messages: object[], report: object }}
 */
export function buildProse(opts) {
  const {
    project, taskId, vars = {}, stackId, castIds = [], session = null, chapterId,
    contextTokens = 8192, maxOutputTokens = 512, extraSystem = ''
  } = opts;
  const reg = opts.presets || createPresets();
  const task = reg.task(taskId);
  const settings = project.settings || {};
  const stack = resolveStack(reg, project, stackId, session);
  const blocks = (stack.blocks || []).filter((b) => b && b.enabled !== false);
  const hasSlot = (slot) => blocks.some((b) => b.kind === 'slot' && b.slot === slot);

  const rawTurns = opts.history !== undefined && opts.history !== null
    ? opts.history
    : (session ? sessionHistory(project, session) : storyHistory(project, { chapterId }));
  const turns = (rawTurns || []).filter((t) => t && contentText(t.content).trim())
    .map((t) => ({ role: t.role === 'user' || t.role === 'system' ? t.role : 'assistant', content: t.content }));

  // Lore and cast are chosen from the latest history plus the task's own vars.
  const histText = turns.map((t) => contentText(t.content)).join('\n\n');
  const varText = Object.values(vars || {}).filter((v) => typeof v === 'string' || typeof v === 'number').join('\n');
  const scan = `${truncateToTokens(histText, SCAN_TOKENS, { from: 'end' })}\n${varText}`;
  const exclude = session && session.playerId ? [session.playerId] : [];
  let cast = castInPlay(project, { ids: [...(castIds || []), ...((session && session.castIds) || [])], scanText: scan, max: 6, exclude });
  if (!cast.length) {
    // Nobody named yet: the most important characters keep the model oriented.
    cast = (project.codex || []).filter((e) => e.type === 'character' && e.enabled !== false && !exclude.includes(e.id))
      .map((e, i) => ({ e, i })).sort((a, b) => (Number(b.e.priority) || 0) - (Number(a.e.priority) || 0) || a.i - b.i)
      .slice(0, 4).map((x) => x.e);
  }
  const macros = taskMacros(task, baseMacros(project, session, cast), vars);

  const state = {
    lore: hasSlot('lore') ? activateLore(project, scan) : [],
    cast: hasSlot('cast') ? cast.map((e) => ({ e, detail: 'full' })) : [],
    memory: hasSlot('memory') ? memoryItems(project, session, chapterId) : [],
    world: 'full', histStart: 0, lastTurn: null
  };
  const pinned = ((project.memory && project.memory.pinned) || []).map((p) => str(p && p.text)).filter(Boolean);
  const persona = () => {
    if (!session) return '';
    const pc = session.playerId ? getEntry(project, session.playerId) : null;
    if (pc) return renderEntry(pc, { detail: 'full', project });
    const p = session.persona || {};
    const named = str(p.name) && str(p.name).toLowerCase() !== 'you';
    return named ? [str(p.name), str(p.description)].filter(Boolean).join(': ') : [UNNAMED_PLAYER, str(p.description)].filter(Boolean).join(' ');
  };
  const slotContent = (slot) => {
    switch (slot) {
      case 'rating': return str(reg.get('rating', settings.ratingId).directive);
      case 'style': return styleSlot(reg, settings);
      case 'genre': return (settings.genreIds || []).filter((id) => reg.has('genre', id))
        .map((id) => str(reg.get('genre', id).directive)).filter(Boolean).join('\n');
      case 'custom': return str(settings.customDirective);
      case 'world': return worldSlot(project.world, state.world);
      case 'cast': return state.cast.map((c) => renderEntry(c.e, { detail: c.detail, project })).join(state.cast.some((c) => c.detail === 'full') ? '\n\n' : '\n');
      case 'lore': return state.lore.map((e) => renderEntry(e, { detail: 'full', project })).join('\n\n');
      case 'memory': return [...state.memory.map((m) => m.text), pinned.length ? `Pinned facts:\n${pinned.map((p) => `- ${p}`).join('\n')}` : '']
        .filter(Boolean).join('\n\n');
      case 'continuity': return str(session ? session.continuity : project.memory && project.memory.continuity);
      case 'persona': return persona();
      case 'task': return task.instruction || '';
      default: return '';
    }
  };
  // Text blocks never change during budgeting; render them once.
  const textCache = new Map(blocks.filter((b) => b.kind !== 'slot').map((b) => [b, renderMacros(b.content || '', macros).trim()]));
  const extra = str(extraSystem) ? renderMacros(str(extraSystem), macros) : '';

  const turnTok = turns.map((t) => tok(contentText(t.content)));
  const assemble = () => {
    const sys = [];
    const post = [];
    const depth = [];
    const sections = [];
    for (const b of blocks) {
      let text = '';
      if (b.kind === 'slot') {
        // Slot content is macro-rendered exactly once (var values are never re-expanded).
        const c = slotContent(b.slot);
        const rendered = c ? renderMacros(c, macros).trim() : '';
        text = rendered ? wrapSlot(b, rendered, macros).trim() : '';
      } else {
        text = textCache.get(b);
      }
      sections.push({ id: b.id, name: b.name, slot: b.slot || null, position: b.position, tokens: text ? estimateTokens(text) : 0, included: !!text });
      if (!text) continue;
      if (b.position === 'post_history') post.push(text);
      else if (b.position === 'depth') depth.push({ depth: Math.max(0, Math.floor(Number(b.depth) || 0)), role: ['user', 'assistant', 'system'].includes(b.role) ? b.role : 'system', text });
      else sys.push(text);
    }
    if (extra) sys.push(extra);
    const sysText = sys.join('\n\n');
    const postText = post.join('\n\n');
    let history = 0;
    for (let i = state.histStart; i < turns.length; i++) history += i === turns.length - 1 && state.lastTurn !== null ? tok(state.lastTurn) : turnTok[i];
    const system = tok(sysText) + depth.reduce((n, d) => n + tok(d.text), 0);
    const postTok = tok(postText);
    return { sysText, postText, depth, sections, system, history, post: postTok, total: system + history + postTok };
  };

  const available = Math.max(0, Math.floor(contextTokens - maxOutputTokens - 64));
  const cuts = [];
  let a = assemble();
  const over = () => a.total > available;

  // 1. Oldest history turns, keeping the latest turn and at least 30% of the budget for history.
  const floor = 0.3 * available;
  let dropped = 0;
  while (over() && state.histStart < turns.length - 1 && a.history - turnTok[state.histStart] >= floor) {
    a.history -= turnTok[state.histStart];
    a.total -= turnTok[state.histStart];
    state.histStart++;
    dropped++;
  }
  if (dropped) cuts.push(`history: dropped ${dropped} oldest turn${dropped === 1 ? '' : 's'}`);
  // 2. Lore from the lowest priority.
  while (over() && state.lore.length) {
    const e = state.lore.pop();
    cuts.push(`lore: dropped "${e.name}" (priority ${Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50})`);
    a = assemble();
  }
  // 3. Cast detail to summaries (least important first), then fewer characters.
  for (let i = state.cast.length - 1; i >= 0 && over(); i--) {
    if (state.cast[i].detail === 'summary') continue;
    state.cast[i].detail = 'summary';
    cuts.push(`cast: "${state.cast[i].e.name}" reduced to summary`);
    a = assemble();
  }
  while (over() && state.cast.length) {
    const c = state.cast.pop();
    cuts.push(`cast: dropped "${c.e.name}"`);
    a = assemble();
  }
  // 4. Memory from the oldest summary.
  while (over() && state.memory.length) {
    const m = state.memory.shift();
    cuts.push(`memory: dropped ${m.label}`);
    a = assemble();
  }
  // 5. World to its summary only.
  if (over() && hasSlot('world') && state.world === 'full' && worldSlot(project.world, 'full') !== worldSlot(project.world, 'summary')) {
    state.world = 'summary';
    cuts.push('world: reduced to name and summary');
    a = assemble();
  }
  // Beyond the stated order: history below the 30% floor, then the latest turn itself.
  let more = 0;
  while (over() && state.histStart < turns.length - 1) {
    state.histStart++;
    more++;
    a = assemble();
  }
  if (more) cuts.push(`history: dropped ${more} more turn${more === 1 ? '' : 's'} below the 30% floor`);
  if (over() && turns.length) {
    const lastText = contentText(turns[turns.length - 1].content);
    const room = Math.max(64, available - (a.total - turnTok[turns.length - 1]) - MSG_OVERHEAD);
    const cut = truncateToTokens(lastText, room, { from: 'end' });
    if (cut && cut !== lastText) {
      state.lastTurn = cut;
      cuts.push(`history: latest turn trimmed to about ${room} tokens`);
      a = assemble();
    }
  }
  if (over()) cuts.push(`over budget by ${a.total - available} tokens after every cut (the fixed blocks alone are too long for this context)`);

  // Final messages: system, history with depth blocks, one final user message.
  const kept = turns.slice(state.histStart).map((t, i, arr) => (i === arr.length - 1 && state.lastTurn !== null ? { ...t, content: state.lastTurn } : { ...t }));
  const hist = [];
  for (let i = 0; i <= kept.length; i++) {
    for (const d of a.depth) if (Math.max(0, kept.length - d.depth) === i) hist.push({ role: d.role, content: d.text });
    if (i < kept.length) hist.push(kept[i]);
  }
  const messages = [];
  if (a.sysText) messages.push({ role: 'system', content: a.sysText });
  messages.push(...hist);
  if (a.postText) messages.push({ role: 'user', content: a.postText });

  const report = {
    tokens: { system: a.system, history: a.history, post: a.post, total: a.total },
    budget: available,
    lore: state.lore.map((e) => e.name),
    cast: state.cast.map((c) => c.e.name),
    historyTurns: kept.length,
    droppedTurns: state.histStart,
    cuts,
    kind: 'prose',
    taskId,
    stackId: stack.id,
    contextTokens,
    maxOutputTokens,
    castDetail: state.cast.map((c) => ({ id: c.e.id, name: c.e.name, detail: c.detail })),
    sections: a.sections
  };
  return { messages, report };
}

/**
 * Messages for a json/text task: one system message (JSON_SYSTEM, TEXT_SYSTEM or VISION_SYSTEM,
 * plus the rating directive when the task is `rated`, plus the digest for context 'digest', plus
 * digest and the latest story text for 'scene') and one user message (the rendered instruction,
 * and for json tasks the reply format). `images` become image_url parts on the user message.
 * @param {{ project?: object, presets?: object, taskId: string, vars?: object, images?: string[],
 *   tail?: string, session?: object, chapterId?: string, ratingId?: string, contextTokens?: number,
 *   maxOutputTokens?: number }} opts
 * @returns {{ messages: object[], task: object, report: object }}
 */
export function buildUtility(opts) {
  const { project = null, taskId, vars = {}, images = [], session = null, chapterId } = opts;
  const reg = opts.presets || createPresets();
  const task = reg.task(taskId);
  const settings = (project && project.settings) || {};
  const sys = [task.kind === 'json' ? JSON_SYSTEM : (task.role === 'vision' ? VISION_SYSTEM : TEXT_SYSTEM)];
  if (task.rated) sys.push(str(reg.get('rating', settings.ratingId || opts.ratingId || DEFAULT_RATING_ID).directive));
  const ctxKind = task.context || 'none';
  if (project && (ctxKind === 'digest' || ctxKind === 'scene')) {
    const digest = buildDigest(project);
    if (digest) sys.push(`STORY BIBLE\n${digest}`);
  }
  const cast = project ? castInPlay(project, { ids: (session && session.castIds) || [] }) : [];
  const macros = taskMacros(task, baseMacros(project, session, cast), vars);
  let user = renderMacros(task.instruction || '', macros).trim();
  if (task.kind === 'json' && task.format) user += `\n\nReply with JSON in exactly this form:\n${task.format}`;
  const cuts = [];
  if (project && ctxKind === 'scene') {
    let tail = opts.tail;
    if (tail === undefined || tail === null) {
      tail = session
        ? sessionHistory(project, session).map((t) => contentText(t.content)).join('\n\n')
        : storyHistory(project, { chapterId }).filter((t) => t.role === 'assistant').map((t) => t.content).join('\n\n');
    }
    tail = str(tail);
    if (tail) {
      let room = 1500;
      if (opts.contextTokens) {
        const used = tok(sys.join('\n\n')) + tok(user) + 16;
        room = Math.max(0, Math.min(3000, opts.contextTokens - (opts.maxOutputTokens || 512) - 64 - used));
      }
      const cut = truncateToTokens(tail, room, { from: 'end' });
      if (cut !== tail) cuts.push(`tail: trimmed to the last ${room} tokens of the story`);
      if (cut) sys.push(`LATEST STORY TEXT (the story so far ends here)\n${cut}`);
    }
  }
  const sysText = sys.filter(Boolean).join('\n\n');
  const imgs = (images || []).filter(Boolean);
  const content = imgs.length
    ? [{ type: 'text', text: user }, ...imgs.map((url) => ({ type: 'image_url', image_url: { url } }))]
    : user;
  const messages = [{ role: 'system', content: sysText }, { role: 'user', content }];
  const system = tok(sysText);
  const post = tok(user);
  const report = {
    tokens: { system, history: 0, post, total: system + post },
    budget: opts.contextTokens ? Math.max(0, opts.contextTokens - (opts.maxOutputTokens || 512) - 64) : 0,
    lore: [], cast: [], historyTurns: 0, droppedTurns: 0, cuts, kind: task.kind, taskId, stackId: null,
    images: imgs.length
  };
  return { messages, task, report };
}

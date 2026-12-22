// Prompt assembly: lore activation, cast selection, history turns, and the two message builders
// (prose through the project's prompt stack with a token budget; utility tasks with a fixed
// system message). SPEC 6.3.

import { estimateTokens, renderMacros, truncateToTokens, createRng, deepClone } from './util.js';
import { expandMacros } from './macros.js';
import { blockText, msgText, getEntry } from './schema.js';
import { createPresets } from './presets.js';
import {
  POVS, SLOT_HEADINGS, UNNAMED_PLAYER, DEFAULT_STACK_ID, DEFAULT_PLAY_STACK_ID, DEFAULT_CHAT_STACK_ID, DEFAULT_CALL_STACK_ID, DEFAULT_RPG_STACK_ID, DEFAULT_SIM_STACK_ID, DEFAULT_VN_STACK_ID, JSON_SYSTEM, TEXT_SYSTEM, VISION_SYSTEM, DEFAULT_RATING_ID,
  LORE_HEADINGS
} from '../data/index.js';
import {
  findTerms, characterTerms, renderEntry, buildDigest, playerName, formatInput, formatProfileOf
} from './prompt-render.js';
import { runLore, loreReason, AUTO_SCAN_TOKENS } from './lore.js';
import { normRecall, normLoreState, cardPromptsOn } from './lore-settings.js';
import { cardFields, characterValues } from './cards-prompt.js';
import { keywordRecall, recallQuery } from './recall.js';
import { applyScripts, collectScripts, REGEX_PLACEMENT } from './regex.js';

export {
  renderEntry, buildDigest, playerName, formatInput, findTerms, characterTerms, entryTerms, normalizeForMatch,
  lastWordMatch, entrySummaryLine
} from './prompt-render.js';
export { greetingsFor, cardFields, characterValues } from './cards-prompt.js';

const MSG_OVERHEAD = 4; // rough per-message framing tokens
const SCAN_TOKENS = AUTO_SCAN_TOKENS;

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const tok = (s) => (s ? estimateTokens(s) + MSG_OVERHEAD : 0);

/** Plain text of OpenAI message content (string or parts). */
export function contentText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).join('');
  return '';
}

/**
 * Lore that applies to `scanText` (core/lore.js with this text only: no timed effects, every
 * chance roll passes, every scope counts): enabled non-character entries that are `always` on,
 * or whose keys (by default also name and aliases) match as whole words, case-insensitively, in
 * any script; secondary keys, regex keys, groups and the entry cap apply. Sorted by priority
 * (high first), then by the position of their last mention (latest first).
 * @param {object} project
 * @param {string} scanText
 * @param {{ max?: number }} [opts] entry cap (default: the project setting, 12)
 * @returns {object[]} Entry[]
 */
export function activateLore(project, scanText, { max } = {}) {
  const r = runLore({
    entries: Array.isArray(project && project.codex) ? project.codex : [], scanText: scanText || '',
    settings: project && project.settings && project.settings.lore, max, timed: false, scene: null, rng: () => 0
  });
  return r.active.map((a) => a.entry);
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
 * Messages hidden from the model (`hidden: true`, 0.3.0) are left out. A character line without a
 * codex character uses its plain `name` (imported chats).
 * @param {object} project
 * @param {object} session
 * @param {{ uptoMsgId?: string }} [opts] stop before this message
 * @returns {{ role: 'assistant'|'user', content: string }[]}
 */
export function sessionHistory(project, session, { uptoMsgId, presets } = {}) {
  if (!session || !Array.isArray(session.messages)) return [];
  const start = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  const name = playerName(project, session);
  // Player turns render in the chosen chat preset's format (0.4.10): WooJuice/GM locks get bare
  // plain speech and asterisked actions; generic presets keep quoted third-person.
  let fmtStack = resolveStack(presets || createPresets(), project, null, session, 'play.turn');
  if (!fmtStack) fmtStack = createPresets().get('stack', 'chat'); // unknown custom id in a default registry: the built-in chat lock still applies
  const fmtProfile = formatProfileOf(fmtStack);
  const turns = [];
  // Each chat turn carries (not enumerable, so never sent) where prompt-only regex scripts look:
  // the raw message text, its placement and speaker. buildProse applies them (core/regex.js).
  const tag = (turn, raw, placement, charName) => {
    Object.defineProperty(turn, 'rx', { value: { raw, placement, charName }, enumerable: false });
    return turn;
  };
  for (let i = start; i < session.messages.length; i++) {
    const m = session.messages[i];
    if (uptoMsgId && m.id === uptoMsgId) break;
    if (m.hidden) continue;
    const t = msgText(m).trim();
    if (!t) continue;
    if (m.role === 'player') {
      // A player message may carry its own actor's name (RPG co-op: several players on one screen).
      const who = str(m.name) || name;
      turns.push(tag({ role: 'user', content: formatInput(t, m.inputMode || 'do', who, fmtProfile) }, t, REGEX_PLACEMENT.USER_INPUT,
        (rx) => formatInput(rx, m.inputMode || 'do', who, fmtProfile)));
    } else if (m.role === 'system') {
      turns.push({ role: 'user', content: `[${t}]` });
    } else {
      const who = m.role === 'character' && session.mode === 'chat'
        ? ((m.charId ? (getEntry(project, m.charId) || {}).name : '') || str(m.name)) : '';
      const dress = (x) => (who && !x.startsWith(`${who}:`) ? `${who}: ${x}` : x);
      turns.push(tag({ role: 'assistant', content: dress(t) }, t, REGEX_PLACEMENT.AI_OUTPUT, dress));
    }
  }
  return turns;
}

/**
 * Prompt-only regex scripts on chat turns (SillyTavern: `isPrompt`, depth 0 = the newest chat
 * message; notes spliced in between do not count). Turns without a tag pass unchanged. A changed
 * turn is rebuilt from the message text with its usual dressing (speaker label, player format).
 * @param {object[]} turns
 * @param {object[]} scripts
 * @param {(text: string, o?: object) => string} [macros]
 * @param {number} [offset] messages newer than these turns (1 when the player's newest message
 *   rides in vars.input instead of the history)
 * @returns {object[]}
 */
export function regexTurns(turns, scripts, macros, offset = 0) {
  const list = Array.isArray(turns) ? turns : [];
  if (!Array.isArray(scripts) || !scripts.some((s) => s && s.promptOnly && !s.disabled)) return list;
  let depth = list.filter((t) => t && t.rx).length + Math.max(0, Math.floor(Number(offset) || 0));
  return list.map((t) => {
    if (!t || !t.rx) return t;
    depth -= 1;
    const out = applyScripts(scripts, t.rx.raw, t.rx.placement, { isPrompt: true, depth, macros });
    return out === t.rx.raw ? t : { role: t.role, content: t.rx.charName(out) };
  });
}

// SillyTavern's chat macros from a play session: swipe numbers are 1-based (a message's versions),
// lastUserTime feeds {{idleDuration}}, firstIncludedMessageId is the first message not folded into
// the summary. Outside a chat only the generation type is known.
function chatValues(session, generationType) {
  const out = { lastGenerationType: str(generationType) || 'normal' };
  const msgs = session && Array.isArray(session.messages) ? session.messages : null;
  if (!msgs) return out;
  const versionOf = (m) => {
    const v = Array.isArray(m && m.versions) ? m.versions : [];
    const i = Math.floor(Number(m && m.active));
    return { count: v.length, index: Number.isFinite(i) && i >= 0 && i < v.length ? i : v.length - 1, list: v };
  };
  const last = msgs[msgs.length - 1];
  if (last) {
    const lv = versionOf(last);
    out.lastSwipeId = String(Math.max(1, lv.count));
    out.currentSwipeId = String(Math.max(1, lv.index + 1));
  }
  out.allChatRange = msgs.length ? `0-${msgs.length - 1}` : '';
  out.firstDisplayedMessageId = msgs.length ? '0' : '';
  out.firstIncludedMessageId = msgs.length ? String(Math.min(msgs.length - 1, Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0)))) : '';
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i] && msgs[i].role === 'player') {
      const pv = versionOf(msgs[i]);
      const ts = pv.list[pv.index] && pv.list[pv.index].ts;
      if (ts) out.lastUserTime = String(ts);
      break;
    }
  }
  return out;
}

// Prose stacks that are only for writing: a project that picked one still plays on the play stacks.
const WRITING_ONLY_STACKS = new Set([DEFAULT_STACK_ID, 'novelist']);

/**
 * The preset lane for a call (0.4.6): sessions decide chat/adventure first; task families carry
 * their own lanes next (visual novel scripts, the living world, RPG mode), so each mode resolves
 * its own stack, sampler and style. Writing (no session, ordinary prose task) is the fallback.
 */
export function presetLane(taskId, session) {
  if (session && session.mode === 'chat') return session.call ? 'call' : 'chat';
  const t = String(taskId || '');
  if (t.startsWith('vn.')) return 'vn';
  if (t.startsWith('sim.')) return 'sim';
  if (t.startsWith('rpg.')) return 'rpg';
  if (session) return 'play';
  return 'write';
}

/** The project settings key holding each lane's sampler (0.4.6). */
export const LANE_SAMPLER_KEYS = {
  vn: 'vnSamplerId', sim: 'simSamplerId', rpg: 'rpgSamplerId',
  play: 'playSamplerId', chat: 'chatSamplerId', call: 'callSamplerId', write: 'samplerId'
};

/**
 * The stack for a call (SPEC 6.3, 6.28, 6.29): the caller's, else the session's own; then by lane:
 * a voice call -> WooJuice speech, a chat -> the chat lane (WooJuice chat), an RPG turn -> the RPG
 * lane, a living-world scene -> the world lane, an adventure -> the play lane, writing -> the
 * project's own stack. Unset lane stacks (null) take their built-in default.
 */
export function resolveStack(reg, project, stackId, session, taskId) {
  if (stackId) return reg.get('stack', stackId);
  const s = (project && project.settings) || {};
  const own = s.stackId;
  if (session && session.stackId) return reg.get('stack', session.stackId);
  const lane = presetLane(taskId, session);
  if (lane === 'call') return reg.get('stack', DEFAULT_CALL_STACK_ID);
  if (lane === 'chat') return reg.get('stack', s.chatStackId || DEFAULT_CHAT_STACK_ID);
  if (lane === 'rpg') return reg.get('stack', s.rpgStackId || DEFAULT_RPG_STACK_ID);
  if (lane === 'sim') return reg.get('stack', s.simStackId || DEFAULT_SIM_STACK_ID);
  if (lane === 'vn') return reg.get('stack', s.vnStackId || DEFAULT_VN_STACK_ID);
  if (!session && lane !== 'sim' && lane !== 'rpg') return reg.get('stack', own || DEFAULT_STACK_ID);
  return reg.get('stack', s.playStackId || (own && !WRITING_ONLY_STACKS.has(own) ? own : DEFAULT_PLAY_STACK_ID));
}

/**
 * The sampler for a call, by lane (0.4.6, extending 0.4.4): writing `samplerId`, chat
 * `chatSamplerId`, adventure `playSamplerId`, voice call `callSamplerId` (then the chat
 * sampler), RPG `rpgSamplerId`, living world `simSamplerId`, visual novel `vnSamplerId`, each
 * falling back to the writing sampler when unset (null).
 */
export function resolveSamplerId(settings, session, taskId) {
  const s = settings || {};
  const lane = presetLane(taskId, session);
  if (lane === 'call') return s.callSamplerId || s.chatSamplerId || s.samplerId || null;
  if (lane === 'write') return s.samplerId || null;
  return s[LANE_SAMPLER_KEYS[lane]] || s.samplerId || null;
}

/**
 * The lane's own sampler id when the user set one explicitly (null otherwise). An explicit lane
 * sampler overrides a task's built-in temperatures (core/context.js); an unset lane keeps the
 * task's tuned values.
 */
export function explicitLaneSamplerId(settings, session, taskId) {
  const s = settings || {};
  const lane = presetLane(taskId, session);
  if (lane === 'call') return s.callSamplerId || s.chatSamplerId || null;
  if (lane === 'write') return null;
  return s[LANE_SAMPLER_KEYS[lane]] || null;
}

/**
 * The prose style for a call, by lane: chat its `chatStyleId`, adventure its `playStyleId`, RPG
 * its `rpgStyleId`, the living world its `simStyleId`, each falling back to the writing `styleId`.
 * The chat stack ships without an enabled style slot, so a chat style only speaks when the user
 * turns that slot on in the stack editor.
 */
export function resolveStyleId(settings, session, taskId) {
  const s = settings || {};
  const lane = presetLane(taskId, session);
  if (lane === 'chat' || lane === 'call') return s.chatStyleId || s.styleId || null;
  if (lane === 'rpg') return s.rpgStyleId || s.styleId || null;
  if (lane === 'sim') return s.simStyleId || s.styleId || null;
  if (lane === 'vn') return s.vnStyleId || s.styleId || null;
  if (lane === 'play') return s.playStyleId || s.styleId || null;
  return s.styleId || null;
}

function baseMacros(project, session, cast) {
  const s = (project && project.settings) || {};
  const player = playerName(project, session);
  return {
    player, user: player, language: s.language || 'English', title: (project && project.title) || '',
    world: (project && project.world && project.world.name) || '', char: (cast && cast[0] && cast[0].name) || ''
  };
}

/**
 * The macro expander regex scripts use ({{char}}, {{user}}, {{world}} and the built-ins), for a
 * chat and its speaking character. `o.charName` overrides {{char}}; `o.escape` makes each value
 * literal inside a find pattern.
 * @param {object} project
 * @param {object|null} session
 * @param {object|null} character entry
 * @returns {(text: string, o?: { charName?: string, escape?: Function }) => string}
 */
export function regexMacros(project, session, character) {
  const base = baseMacros(project, session, character ? [character] : []);
  return (text, o = {}) => expandMacros(text, {
    values: { ...base, ...(o.charName ? { char: o.charName } : {}) },
    ...(o.escape ? { escape: o.escape } : {})
  });
}

function taskMacros(task, base, vars) {
  const out = { ...base };
  for (const v of task.vars || []) out[v] = '';
  for (const [k, v] of Object.entries(vars || {})) if (v !== undefined && v !== null) out[k] = v;
  return out;
}

function wrapSlot(block, content, render) {
  const own = typeof block.content === 'string' && block.content.includes('{{content}}') ? block.content : '';
  const heading = own || (SLOT_HEADINGS[block.slot] && SLOT_HEADINGS[block.slot].includes('{{content}}') ? SLOT_HEADINGS[block.slot] : '');
  if (!heading) return content;
  // Each piece is macro-rendered once; split/join keeps `$` patterns in content literal.
  return render(heading).split('{{content}}').join(content);
}

function wrapHeading(heading, content, render) {
  if (!content) return '';
  return heading && heading.includes('{{content}}') ? render(heading).split('{{content}}').join(content) : content;
}

function styleSlot(reg, settings, session, taskId) {
  const style = reg.get('style', resolveStyleId(settings, session, taskId));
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
 * Messages for a prose task through the prompt stack, fitted to the context budget (SPEC 6.3,
 * 6.17). Lore runs through core/lore.js (keys, groups, chance, timed effects, positions), the
 * lead character's card instructions replace or wrap the stack's own ({{original}}), recall adds
 * older text, and every macro is expanded once (core/macros.js).
 * @param {{ project: object, presets?: object, taskId: string, vars?: object, history?: object[],
 *   stackId?: string, castIds?: string[], session?: object, chapterId?: string, contextTokens?: number,
 *   maxOutputTokens?: number, extraSystem?: string, model?: string, turn?: number, loreState?: object,
 *   macroVars?: { local?: object, global?: object }, recall?: object[]|{ chunks: object[], mode?: string, note?: string }, regexGlobal?: object[],
 *   rng?: { next(): number } | (() => number), now?: Date|number }} opts
 * @returns {{ messages: object[], report: object, loreState: object, macroVars: { local: object, global: object } }}
 */
export function buildProse(opts) {
  const {
    project, taskId, vars = {}, stackId, castIds = [], session = null, chapterId,
    contextTokens = 8192, maxOutputTokens = 512, extraSystem = ''
  } = opts;
  const reg = opts.presets || createPresets();
  const task = reg.task(taskId);
  const settings = project.settings || {};
  const stack = resolveStack(reg, project, stackId, session, taskId);
  const blocks = (stack.blocks || []).filter((b) => b && b.enabled !== false);
  const hasSlot = (slot) => blocks.some((b) => b.kind === 'slot' && b.slot === slot);
  const available = Math.max(0, Math.floor(contextTokens - maxOutputTokens - 64));

  const rawTurns = opts.history !== undefined && opts.history !== null
    ? opts.history
    : (session ? sessionHistory(project, session, { presets: reg }) : storyHistory(project, { chapterId }));
  // Regex scripts (0.5.0): global and world ones always, the stack's and the lead character's
  // once allowed. Prompt-only scripts change what is sent, never the stored chat.
  const leadEarly = [...(castIds || []), ...((session && session.castIds) || [])].map((id) => getEntry(project, id))
    .find((e) => e && e.type === 'character') || null;
  const regexScripts = collectScripts({ settings: { regexScripts: opts.regexGlobal }, project, stack, character: leadEarly });
  const rxMacros = regexMacros(project, session, leadEarly);
  const turns = regexTurns(rawTurns || [], regexScripts, rxMacros, str(vars && vars.input) ? 1 : 0).filter((t) => t && contentText(t.content).trim())
    .map((t) => ({ role: t.role === 'user' || t.role === 'system' ? t.role : 'assistant', content: t.content }));

  // Lore and cast are chosen from the latest history plus the task's own vars.
  const histText = turns.map((t) => contentText(t.content)).join('\n\n');
  const varText = Object.values(vars || {}).filter((v) => typeof v === 'string' || typeof v === 'number').join('\n');
  const scan = `${truncateToTokens(histText, SCAN_TOKENS, { from: 'end' })}\n${varText}`;
  // `castExclude` (0.3.0): characters a chat keeps out of this one request ("only the speaker's
  // sheet" in a group chat); set on a per-call view of the session by core/play.js, never stored.
  const exclude = [...(session && session.playerId ? [session.playerId] : []),
    ...(session && Array.isArray(session.castExclude) ? session.castExclude : [])];
  const explicitIds = [...(castIds || []), ...((session && session.castIds) || [])];
  let cast = castInPlay(project, { ids: explicitIds, scanText: scan, max: 6, exclude });
  if (!cast.length) {
    // Nobody named yet: the most important characters keep the model oriented.
    cast = (project.codex || []).filter((e) => e.type === 'character' && e.enabled !== false && !exclude.includes(e.id))
      .map((e, i) => ({ e, i })).sort((a, b) => (Number(b.e.priority) || 0) - (Number(a.e.priority) || 0) || a.i - b.i)
      .slice(0, 4).map((x) => x.e);
  }
  // The character whose card instructions apply: the first one the caller or the chat names.
  const lead = explicitIds.map((id) => getEntry(project, id))
    .find((e) => e && e.type === 'character' && e.enabled !== false && !exclude.includes(e.id)) || null;
  const cardsOn = cardPromptsOn(project);
  const card = lead && cardsOn ? cardFields(lead) : null;

  const persona = () => {
    if (!session) return '';
    const pc = session.playerId ? getEntry(project, session.playerId) : null;
    if (pc) return renderEntry(pc, { detail: 'full', project });
    const p = session.persona || {};
    const named = str(p.name) && str(p.name).toLowerCase() !== 'you';
    return named ? [str(p.name), str(p.description)].filter(Boolean).join(': ') : [UNNAMED_PLAYER, str(p.description)].filter(Boolean).join(' ');
  };
  const personaText = persona();

  // ----- macro values, variables and the renderer -----
  const base = baseMacros(project, session, cast);
  const lastOf = (role) => {
    for (let i = turns.length - 1; i >= 0; i--) if (!role || turns[i].role === role) return contentText(turns[i].content);
    return '';
  };
  const names = cast.map((e) => e.name).filter(Boolean);
  const values = taskMacros(task, {
    ...characterValues(cast[0] || null),
    ...base,
    group: names.join(', '),
    groupNotMuted: names.join(', '),
    notChar: [base.player, ...names.slice(1)].filter(Boolean).join(', '),
    persona: personaText,
    model: str(opts.model),
    input: '',
    lastMessage: lastOf(null),
    lastUserMessage: lastOf('user'),
    lastCharMessage: lastOf('assistant'),
    lastMessageId: String(Math.max(0, (session && Array.isArray(session.messages) ? session.messages.length : turns.length) - 1)),
    maxPrompt: String(available),
    maxContext: String(contextTokens),
    maxResponse: String(maxOutputTokens),
    ...chatValues(session, opts.generationType)
  }, vars);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const mv = isObj(opts.macroVars) ? opts.macroVars : {};
  const localIn = isObj(mv.local) ? mv.local : (session ? session.vars : project.story && project.story.vars);
  const globalIn = isObj(mv.global) ? mv.global : project.memory && project.memory.vars;
  const macroVars = { local: deepClone(isObj(localIn) ? localIn : {}), global: deepClone(isObj(globalIn) ? globalIn : {}) };
  const banned = [];
  const outlets = {};
  const env = {
    values, vars: macroVars, rng: opts.rng, seed: (session && session.id) || project.id || '', now: opts.now, banned, outlets
  };
  // Every distinct text is expanded once, so stateful macros ({{setvar}}, {{roll}}) run once per
  // turn however often the budget loop reassembles the prompt.
  const memo = new Map();
  const R = (text, charName) => {
    if (!text) return '';
    const key = charName === undefined ? `\u0000${text}` : `${charName}\u0000${text}`;
    if (memo.has(key)) return memo.get(key);
    const out = expandMacros(text, charName === undefined ? env : { ...env, values: { ...values, char: charName } });
    memo.set(key, out);
    return out;
  };

  // ----- lore -----
  const loreOn = hasSlot('lore') || hasSlot('cast');
  const loreStateIn = opts.loreState !== undefined ? opts.loreState
    : (session ? session.loreState : project.memory && project.memory.loreState);
  const clock = Number.isFinite(Number(opts.turn)) ? Number(opts.turn)
    : (session && Array.isArray(session.messages) ? session.messages.length : turns.length);
  const lore = loreOn ? runLore({
    entries: Array.isArray(project.codex) ? project.codex : [],
    messages: turns.map((t) => contentText(t.content)),
    extraText: varText,
    settings: settings.lore,
    state: loreStateIn,
    turn: clock,
    rng: opts.rng,
    contextTokens,
    scene: {
      castIds: [...new Set([...explicitIds, ...cast.map((e) => e.id)])],
      sessionId: (session && session.id) || null,
      playerId: (session && session.playerId) || null,
      hasSession: !!session
    },
    textOf: (e) => renderEntry(e, { detail: 'full', project }),
    expandKey: (k) => R(k)
  }) : { active: [], report: [], state: normLoreState(loreStateIn), budget: 0, loops: 0 };
  const rowOf = new Map(lore.report.map((row) => [row.id, row]));
  // Where each fired entry goes on this stack; entries with no place are reported, not sent.
  const placeOf = (position) => {
    switch (position) {
      case 'lore': return hasSlot('lore') ? 'lore' : 'after_cast';
      case 'before_cast': case 'examples_top': return hasSlot('cast') ? 'before_cast' : 'lore';
      case 'after_cast': case 'examples_bottom': return hasSlot('cast') ? 'after_cast' : 'lore';
      case 'note_top': return hasSlot('custom') ? 'note_top' : (hasSlot('lore') ? 'lore' : 'after_cast');
      case 'note_bottom': return hasSlot('custom') ? 'note_bottom' : (hasSlot('lore') ? 'lore' : 'after_cast');
      case 'depth': return 'depth';
      case 'outlet': return 'outlet';
      default: return 'lore';
    }
  };
  const placed = [];
  for (const it of lore.active) {
    let place = placeOf(it.position);
    if ((place === 'before_cast' || place === 'after_cast') && !hasSlot('cast')) place = hasSlot('lore') ? 'lore' : null;
    if (place === 'lore' && !hasSlot('lore')) place = hasSlot('cast') ? 'after_cast' : null;
    const row = rowOf.get(it.id);
    if (!place) {
      if (row) Object.assign(row, { fired: false, reason: 'no-place', detail: it.position });
      continue;
    }
    // Only entries that fire are expanded, so their macros never run for unused lore. An outlet
    // is pasted inline where {{outlet::name}} stands, so it carries the entry text alone.
    const loreText = place === 'outlet' ? R(str(it.entry.body) || str(it.entry.summary)).trim() : R(it.text).trim();
    // SillyTavern runs prompt-only lore scripts here, with the entry's depth when it goes in at one.
    const text = regexScripts.length
      ? applyScripts(regexScripts, loreText, REGEX_PLACEMENT.WORLD_INFO, {
        isPrompt: true, depth: place === 'depth' ? Math.max(0, Math.floor(Number(it.depth) || 0)) : undefined, macros: rxMacros
      }).trim()
      : loreText;
    if (place === 'outlet') {
      const name = str(it.outletName);
      if (name && text) outlets[name] = outlets[name] ? `${outlets[name]}\n${text}` : text;
      else if (row) Object.assign(row, { fired: false, reason: 'no-place', detail: 'outlet without a name' });
      continue;
    }
    if (text) placed.push({ ...it, place, text });
  }

  // ----- recall -----
  const recallCfg = normRecall(settings.recall);
  let recall = { chunks: [], mode: recallCfg.mode, note: '' };
  if (opts.recall) {
    recall = Array.isArray(opts.recall)
      ? { chunks: opts.recall, mode: recallCfg.mode, note: '' }
      : { chunks: opts.recall.chunks || [], mode: opts.recall.mode || recallCfg.mode, note: opts.recall.note || '' };
  } else if (recallCfg.mode !== 'off') {
    recall = keywordRecall(project, session, { query: recallQuery(turns, vars), castIds: cast.map((e) => e.id), chapterId, contextTokens });
  }

  const state = {
    lore: placed,
    cast: hasSlot('cast') ? cast.map((e) => ({ e, detail: 'full' })) : [],
    memory: hasSlot('memory') ? memoryItems(project, session, chapterId) : [],
    recall: (recall.chunks || []).slice(),
    world: 'full', histStart: 0, lastTurn: null
  };
  const pinned = ((project.memory && project.memory.pinned) || []).map((p) => str(p && p.text)).filter(Boolean);
  const loreAt = (place) => state.lore.filter((it) => it.place === place).map((it) => it.text);
  const recallText = () => state.recall.map((c) => `${c.label}\n${c.text}`).join('\n\n');
  // Slot content comes back already expanded.
  const slotContent = (slot) => {
    switch (slot) {
      case 'rating': return R(str(reg.get('rating', settings.ratingId).directive));
      case 'style': return R(styleSlot(reg, settings, session, taskId));
      case 'genre': return R((settings.genreIds || []).filter((id) => reg.has('genre', id))
        .map((id) => str(reg.get('genre', id).directive)).filter(Boolean).join('\n'));
      case 'custom': return [...loreAt('note_top'), R(str(settings.customDirective)), ...loreAt('note_bottom')].filter(Boolean).join('\n\n');
      case 'world': return R(worldSlot(project.world, state.world));
      case 'cast': {
        const text = state.cast.map((c) => R(renderEntry(c.e, { detail: c.detail, project }), c.e.name).trim())
          .join(state.cast.some((c) => c.detail === 'full') ? '\n\n' : '\n');
        const before = wrapHeading(LORE_HEADINGS.before_cast, loreAt('before_cast').join('\n\n'), R);
        const after = wrapHeading(LORE_HEADINGS.after_cast, loreAt('after_cast').join('\n\n'), R);
        return [before, text, after].filter(Boolean).join('\n\n');
      }
      case 'lore': return loreAt('lore').join('\n\n');
      case 'memory': return R([...state.memory.map((m) => m.text), pinned.length ? `Pinned facts:\n${pinned.map((p) => `- ${p}`).join('\n')}` : '']
        .filter(Boolean).join('\n\n'));
      case 'recall': return recallText(); // older story text is sent as written
      case 'continuity': return R(str(session ? session.continuity : project.memory && project.memory.continuity));
      case 'persona': return R(personaText);
      case 'task': return R(task.instruction || '');
      default: return '';
    }
  };

  // Text blocks never change during budgeting; render them once (after lore filled the outlets).
  const textCache = new Map(blocks.filter((b) => b.kind !== 'slot').map((b) => [b, R(b.content || '').trim()]));
  const cardReport = lead ? { id: lead.id, name: lead.name, on: cardsOn, systemPrompt: false, postHistory: false, depthPrompts: [] } : null;
  let cardSystem = '';
  let cardPost = '';
  const leadEnv = (original) => ({ ...env, values: { ...values, char: lead.name || '' }, original });
  if (card && str(card.systemPrompt)) {
    const first = blocks.find((b) => b.kind !== 'slot' && b.position !== 'post_history' && b.position !== 'depth');
    const text = expandMacros(card.systemPrompt, leadEnv(first ? textCache.get(first) : '')).trim();
    if (first) textCache.set(first, text); else cardSystem = text;
    cardReport.systemPrompt = true;
  }
  if (card && str(card.postHistory)) {
    const postBlocks = blocks.filter((b) => b.kind !== 'slot' && b.position === 'post_history');
    const original = postBlocks.map((b) => textCache.get(b)).filter(Boolean).join('\n\n');
    const text = expandMacros(card.postHistory, leadEnv(original)).trim();
    if (postBlocks.length) {
      postBlocks.forEach((b, i) => textCache.set(b, i === 0 ? text : ''));
    } else cardPost = text;
    cardReport.postHistory = true;
  }
  const extra = str(extraSystem) ? R(str(extraSystem)) : '';
  const roleOf = (r) => (['user', 'assistant', 'system'].includes(r) ? r : 'system');

  const turnTok = turns.map((t) => tok(contentText(t.content)));
  const assemble = () => {
    const sys = [];
    const post = [];
    const depth = [];
    const sections = [];
    if (cardSystem) sys.push(cardSystem);
    for (const b of blocks) {
      let text = '';
      if (b.kind === 'slot') {
        const c = slotContent(b.slot).trim();
        text = c ? wrapSlot(b, c, R).trim() : '';
      } else {
        text = textCache.get(b);
      }
      sections.push({ id: b.id, name: b.name, slot: b.slot || null, position: b.position, tokens: text ? estimateTokens(text) : 0, included: !!text });
      if (!text) continue;
      if (b.position === 'post_history') post.push(text);
      else if (b.position === 'depth') depth.push({ depth: Math.max(0, Math.floor(Number(b.depth) || 0)), role: roleOf(b.role), text });
      else sys.push(text);
    }
    // A stack without a recall slot still gets recalled text, at the end of the system message.
    if (!hasSlot('recall') && state.recall.length) {
      const text = wrapHeading(SLOT_HEADINGS.recall, recallText(), R).trim();
      sections.push({ id: 'recall', name: 'Recalled from earlier', slot: 'recall', position: 'system', tokens: estimateTokens(text), included: true });
      sys.push(text);
    }
    if (extra) sys.push(extra);
    if (cardPost) post.push(cardPost);
    // Card depth prompts (every character in the cast while card instructions are on), then
    // lore at depth, grouped by depth and role as SillyTavern sends them.
    if (cardsOn) {
      for (const c of state.cast) {
        const dp = cardFields(c.e).depthPrompt;
        const text = dp ? R(dp.prompt, c.e.name).trim() : '';
        if (text) depth.push({ depth: dp.depth, role: dp.role, text });
      }
    }
    const groups = new Map();
    for (const it of state.lore) {
      if (it.place !== 'depth') continue;
      const d = Math.max(0, Math.floor(Number(it.depth) || 0));
      const key = `${d}|${roleOf(it.role)}`;
      if (!groups.has(key)) groups.set(key, { depth: d, role: roleOf(it.role), parts: [] });
      groups.get(key).parts.push(it.text);
    }
    for (const g of groups.values()) depth.push({ depth: g.depth, role: g.role, text: g.parts.join('\n') });
    const sysText = sys.join('\n\n');
    const postText = post.join('\n\n');
    let history = 0;
    for (let i = state.histStart; i < turns.length; i++) history += i === turns.length - 1 && state.lastTurn !== null ? tok(state.lastTurn) : turnTok[i];
    const system = tok(sysText) + depth.reduce((n, d) => n + tok(d.text), 0);
    const postTok = tok(postText);
    return { sysText, postText, depth, sections, system, history, post: postTok, total: system + history + postTok };
  };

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
  // 2. Recalled text from the weakest match.
  while (over() && state.recall.length) {
    let worst = 0;
    state.recall.forEach((c, i) => { if ((c.score || 0) < (state.recall[worst].score || 0)) worst = i; });
    const [c] = state.recall.splice(worst, 1);
    cuts.push(`recall: dropped ${c.label}${c.score !== undefined ? ` (score ${c.score})` : ''}`);
    a = assemble();
  }
  // 3. Lore from the lowest priority (entries that ignore the budget stay).
  while (over()) {
    let i = state.lore.length - 1;
    while (i >= 0 && state.lore[i].ignoreBudget) i--;
    if (i < 0) break;
    const [it] = state.lore.splice(i, 1);
    const row = rowOf.get(it.id);
    if (row) Object.assign(row, { fired: false, reason: 'cut', detail: `priority ${it.priority}` });
    cuts.push(`lore: dropped "${it.name}" (priority ${Number.isFinite(Number(it.priority)) ? Number(it.priority) : 50})`);
    a = assemble();
  }
  // 4. Cast detail to summaries (least important first), then fewer characters.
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
  // 5. Memory from the oldest summary.
  while (over() && state.memory.length) {
    const m = state.memory.shift();
    cuts.push(`memory: dropped ${m.label}`);
    a = assemble();
  }
  // 6. World to its summary only.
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

  if (cardReport) cardReport.depthPrompts = cardsOn ? state.cast.filter((c) => cardFields(c.e).depthPrompt).map((c) => c.e.name) : [];
  const report = {
    tokens: { system: a.system, history: a.history, post: a.post, total: a.total },
    budget: available,
    lore: [...state.lore.map((it) => it.name), ...lore.active.filter((it) => it.position === 'outlet' && outlets[str(it.outletName)]).map((it) => it.name)],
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
    sections: a.sections,
    loreDetail: lore.report.map((row) => ({ ...row, why: loreReason(row) })),
    recall: state.recall.map((c) => ({ id: c.id, source: c.source, name: c.name, label: c.label, score: c.score, tokens: c.tokens })),
    recallMode: recall.mode,
    recallNote: recall.note || '',
    banned: [...new Set(banned)],
    card: cardReport
  };
  return { messages, report, loreState: lore.state, macroVars };
}

/**
 * Messages for a json/text task: one system message (JSON_SYSTEM, TEXT_SYSTEM or VISION_SYSTEM,
 * plus the rating directive when the task is `rated`, plus the digest for context 'digest', plus
 * digest and the latest story text for 'scene') and one user message (the rendered instruction,
 * and for json tasks the reply format). `images` become image_url parts on the user message.
 * @param {{ project?: object, presets?: object, taskId: string, vars?: object, images?: string[],
 *   tail?: string, session?: object, chapterId?: string, ratingId?: string, contextTokens?: number,
 *   maxOutputTokens?: number, extraSystem?: string }} opts (extraSystem leads the system text)
 * @returns {{ messages: object[], task: object, report: object }}
 */
export function buildUtility(opts) {
  const { project = null, taskId, vars = {}, images = [], session = null, chapterId } = opts;
  const reg = opts.presets || createPresets();
  const task = reg.task(taskId);
  const settings = (project && project.settings) || {};
  const sys = [task.kind === 'json' ? JSON_SYSTEM : (task.role === 'vision' ? VISION_SYSTEM : TEXT_SYSTEM)];
  if (task.rated) sys.push(str(reg.get('rating', settings.ratingId || opts.ratingId || DEFAULT_RATING_ID).directive));
  // A preamble the caller brings (0.5.0: the Backroom forge's own for the critic) leads the system text.
  if (str(opts.extraSystem)) sys.unshift(str(opts.extraSystem));
  const ctxKind = task.context || 'none';
  if (project && (ctxKind === 'digest' || ctxKind === 'scene')) {
    // The bible may take a tenth of the context (600 tokens at least), so a big cast is not cut
    // for a model that can read it whole.
    const digest = buildDigest(project, { maxTokens: Math.max(600, Math.floor((opts.contextTokens || 0) / 10)) });
    if (digest) sys.push(`STORY BIBLE\n${digest}`);
  }
  const cast = project ? castInPlay(project, { ids: (session && session.castIds) || [] }) : [];
  const macros = taskMacros(task, baseMacros(project, session, cast), vars);
  // Visual novel scripts (0.4.8): the VN lane's stack rides along as extra system text (its text
  // blocks, its Style slot in the VN lane's style, and the story's own directive), so the script
  // voice is a preset like every other mode instead of only the task prompt.
  if (project && String(taskId).startsWith('vn.')) {
    const vstack = resolveStack(reg, project, null, session, taskId);
    for (const b of (vstack && vstack.blocks) || []) {
      if (!b || b.enabled === false) continue;
      if (b.kind === 'text') {
        const t = renderMacros(b.content || '', macros).trim();
        if (t) sys.push(t);
      } else if (b.slot === 'style') {
        const st = styleSlot(reg, settings, session, taskId);
        if (st.trim()) sys.push(st);
      } else if (b.slot === 'custom' && settings.customDirective) {
        sys.push(renderMacros(`Author's standing instruction:\n${settings.customDirective}`, macros));
      }
    }
  }
  let user = renderMacros(task.instruction || '', macros).trim();
  if (task.kind === 'json' && task.format) user += `\n\nReply with JSON in exactly this form:\n${task.format}`;
  const cuts = [];
  if (project && ctxKind === 'scene') {
    let tail = opts.tail;
    if (tail === undefined || tail === null) {
      tail = session
        ? sessionHistory(project, session, { presets: reg }).map((t) => contentText(t.content)).join('\n\n')
        : storyHistory(project, { chapterId }).filter((t) => t.role === 'assistant').map((t) => t.content).join('\n\n');
    }
    tail = str(tail);
    if (tail) {
      let room = 1500;
      if (opts.contextTokens) {
        const used = tok(sys.join('\n\n')) + tok(user) + 16;
        room = Math.max(0, Math.min(Math.max(3000, Math.floor(opts.contextTokens / 8)), opts.contextTokens - (opts.maxOutputTokens || 512) - 64 - used));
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

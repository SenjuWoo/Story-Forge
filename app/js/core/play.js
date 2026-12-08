// Interactive play: sessions, turns, group chat (each member answers as itself in its own
// message), continuing a scene or a message, regenerating any reply as a version, "write for me",
// suggestions, rule-based speaker picking and the background summary roll-up. SPEC 6.8, 6.20.
// The chat helpers live in play-group.js (who speaks), play-actions.js (message and chat actions),
// play-note.js (notes and personas), play-live.js (expression, place, pictures) and
// play-commands.js (slash commands, quick replies); this module re-exports them.

import { newSession, newMsg, msgText, getEntry, touch, REASONING_KEEP } from './schema.js';
import { nowIso, renderMacros, deepClone } from './util.js';
import { sessionHistory, castInPlay, greetingsFor, resolveSamplerId, resolveStack, regexMacros } from './prompt.js';
import { applyScripts, collectScripts, REGEX_PLACEMENT } from './regex.js';
import { playerName, formatInput, formatProfileOf, characterTerms, findTerms, renderEntry } from './prompt-render.js';
import { updateSessionSummary, transcript } from './memory.js';
import { joinContinuation } from './context-text.js';
import {
  NARRATOR_ID, groupOf, groupMembers, isGroupChat, chooseSpeakers, directorPick, stopStrings, trimToSpeaker, otherNames,
  repliesSincePlayer, lastText
} from './play-group.js';
import { markStaleAfter, keepReport } from './play-actions.js';
import { notePlacement, spliceDepth, syncPersona, lockedPersona, applyPersona } from './play-note.js';
import { scoreExpression, followPlace } from './play-live.js';

export { playerName, formatInput } from './prompt-render.js';
export * from './play-group.js';
export * from './play-actions.js';
export * from './play-note.js';
export * from './play-live.js';
export * from './play-commands.js';

/** Thrown by play functions. code: 'not_found' | 'bad_message' | 'empty_input' | 'nobody'. */
export class PlayError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PlayError';
    this.code = code;
  }
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const aborted = (err) => !!err && (err.code === 'aborted' || err.name === 'AbortError');

function version(r, text) {
  const v = { text: text !== undefined ? text : r.text, ts: nowIso(), model: r.model || '' };
  // 0.5.0: the model's thinking for this version (shown folded under the message), capped so a
  // long-thinking model cannot bloat the project file.
  if (r.reasoning && typeof r.reasoning === 'string') v.reasoning = r.reasoning.slice(0, REASONING_KEEP);
  return v;
}

/**
 * The player's newest message as the request carries it (vars.input): prompt-only regex scripts at
 * depth 0 (SillyTavern counts the message being answered as the newest), then the chat format.
 */
function promptInput(ctx, project, session, raw, inputMode, name, taskId) {
  let text = raw;
  if (typeof raw === 'string' && raw) {
    let stack = null;
    try {
      stack = ctx && ctx.presets && typeof ctx.presets.get === 'function' ? resolveStack(ctx.presets, project, null, session, taskId) : null;
    } catch {
      stack = null;
    }
    const scripts = collectScripts({ settings: ctx && ctx.settings, project, stack });
    if (scripts.length) text = applyScripts(scripts, raw, REGEX_PLACEMENT.USER_INPUT, { isPrompt: true, depth: 0, macros: regexMacros(project, session, null) });
  }
  return formatInput(text, inputMode, name, fmtProfileOf(ctx, project, session, taskId));
}

/** The placement a stored chat message belongs to (SillyTavern: user, narrator/command, reply). */
export function regexPlacementOf(msg) {
  if (msg && msg.role === 'player') return REGEX_PLACEMENT.USER_INPUT;
  if (msg && msg.role === 'system') return REGEX_PLACEMENT.SLASH_COMMAND;
  return REGEX_PLACEMENT.AI_OUTPUT;
}

/**
 * Display-only regex scripts on a message as it is drawn (SillyTavern `isMarkdown`; depth 0 = the
 * newest message, system messages not counted). The stored text never changes. `cache` (a Map the
 * caller keeps for one render) saves resolving the stack for every message.
 * @param {object} ctx
 * @param {object} project
 * @param {object} session
 * @param {object} msg
 * @param {string} text the text to draw
 * @param {Map} [cache]
 * @param {number|null} [placement] another placement than the message's own (REASONING for its thoughts)
 * @returns {string}
 */
export function regexDisplay(ctx, project, session, msg, text, cache = new Map(), placement = null) {
  if (typeof text !== 'string' || !text || !msg) return text;
  const character = msg.charId ? getEntry(project, msg.charId) : null;
  const key = character ? character.id : '';
  if (!cache.has(key)) {
    let stack = null;
    try {
      stack = ctx && ctx.presets && typeof ctx.presets.get === 'function' ? resolveStack(ctx.presets, project, null, session, 'play.turn') : null;
    } catch {
      stack = null;
    }
    const scripts = collectScripts({ settings: ctx && ctx.settings, project, stack, character }).filter((x) => x.markdownOnly && !x.disabled);
    cache.set(key, scripts);
  }
  const scripts = cache.get(key);
  if (!scripts.length) return text;
  const msgs = (session && Array.isArray(session.messages) ? session.messages : []).filter((m) => m.role !== 'system');
  const i = msgs.indexOf(msg);
  const depth = i >= 0 ? msgs.length - i - 1 : undefined;
  return applyScripts(scripts, text, placement || regexPlacementOf(msg), {
    isMarkdown: true, depth, macros: regexMacros(project, session, character), charName: character ? character.name : undefined
  });
}

export { REASONING_KEEP };

/**
 * Regex scripts' store lane (0.5.0, core/regex.js): scripts that are neither display-only nor
 * prompt-only change what the player sends and what the model writes before it is kept, as in
 * SillyTavern. Global and world scripts always; the chat stack's and the character's once allowed.
 * @param {object} ctx
 * @param {object} project
 * @param {object} session
 * @param {string} text
 * @param {number} placement REGEX_PLACEMENT value
 * @param {{ taskId?: string, character?: object|null, isEdit?: boolean }} [opts]
 * @returns {string}
 */
export function regexStore(ctx, project, session, text, placement, { taskId = 'play.turn', character = null, isEdit = false } = {}) {
  if (typeof text !== 'string' || !text) return text;
  let stack = null;
  try {
    stack = ctx && ctx.presets && typeof ctx.presets.get === 'function' ? resolveStack(ctx.presets, project, null, session, taskId) : null;
  } catch {
    stack = null;
  }
  const scripts = collectScripts({ settings: ctx && ctx.settings, project, stack, character });
  if (!scripts.length) return text;
  return applyScripts(scripts, text, placement, { isEdit, macros: regexMacros(project, session, character), charName: character ? character.name : undefined });
}

/**
 * Who should answer the player in a one-to-one chat or an adventure: characters named in the input
 * (whole words, any script), else the last character who spoke, else the first cast member. Never
 * the player's own character. Group chats choose with `chooseSpeakers` (play-group.js).
 * @param {object} project
 * @param {object} session
 * @param {string} input
 * @returns {object[]} Entry[]
 */
export function pickSpeakers(project, session, input) {
  const exclude = session.playerId ? [session.playerId] : [];
  const pool = (session.castIds || []).length ? session.castIds : [];
  const codexChars = (project.codex || []).filter((e) => e.type === 'character' && e.enabled !== false && !exclude.includes(e.id));
  const named = codexChars.map((e) => ({ e, pos: findTerms(input || '', characterTerms(e)) })).filter((x) => x.pos >= 0)
    .sort((a, b) => (pool.includes(b.e.id) - pool.includes(a.e.id)) || a.pos - b.pos).map((x) => x.e);
  if (named.length) return named.slice(0, 3);
  for (let i = (session.messages || []).length - 1; i >= 0; i--) {
    const m = session.messages[i];
    if (m.role === 'character' && m.charId && !exclude.includes(m.charId)) {
      const e = getEntry(project, m.charId);
      if (e) return [e];
    }
  }
  const first = pool.map((id) => getEntry(project, id)).find((e) => e && !exclude.includes(e.id));
  return first ? [first] : [];
}

function speakersLine(speakers) {
  if (!speakers.length) return '';
  const names = speakers.map((e) => e.name);
  return `${names.length === 1 ? `${names[0]} is the one most likely to respond` : `Most likely to respond: ${names.join(', ')}`}. `;
}

function replyRole(session, speakers) {
  return session.mode === 'chat' && speakers.length ? { role: 'character', charId: speakers[0].id } : { role: 'narrator', charId: null };
}

function stripSpeakerLabel(text, name) {
  if (!name) return text;
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "Name:", "**Name**:" and "**Name:**"
  const re = new RegExp(`^\\s*(?:\\*{1,2}${n}\\s*:\\*{1,2}|\\**${n}\\**\\s*:)\\s*`, 'i');
  return text.replace(re, '');
}

/** The format profile of the preset this session's lane resolves to (0.4.10), for input rendering. */
function fmtProfileOf(ctx, project, session, taskId) {
  const reg = ctx && ctx.presets && typeof ctx.presets.get === 'function' ? ctx.presets : null;
  if (!reg) return 'generic';
  try { return formatProfileOf(resolveStack(reg, project, null, session, taskId)); } catch { return 'generic'; }
}

function scheduleSummary(ctx, project, session) {
  // Not awaited by the UI stream; failures (and aborts) never surface as unhandled rejections.
  return updateSessionSummary(ctx, project, session, { fmtProfile: fmtProfileOf(ctx, project, session, 'play.turn') }).catch((err) => ({ updated: false, error: err, summary: session.summary || '' }));
}

const playerTurns = (session) => (session.messages || []).filter((m) => m.role === 'player').length;

/**
 * One model call for a reply, with everything a chat adds: the speaker leads the prompt (its card
 * instructions apply), the other members' sheets are joined in or left out (group setting
 * `sheets`), the notes go where they belong, stop strings keep a group reply to its speaker, the
 * saved persona is refreshed, and the lore timers and chat variables are kept after success.
 * @returns {Promise<object>} ctx.run result
 */
async function runReply(ctx, project, session, {
  taskId, speakerId = null, vars = {}, history, uptoMsgId, castIds, group = false, signal, onDelta, onStatus, words, persist = true,
  generationType, trimIncomplete, guidance = ''
} = {}) {
  syncPersona(project, session);
  const g = groupOf(session);
  const speaker = speakerId && speakerId !== NARRATOR_ID ? getEntry(project, speakerId) : null;
  const memberIds = groupMembers(project, session).filter((m) => !m.narrator).map((m) => m.id);
  const others = memberIds.filter((id) => id !== (speaker && speaker.id));
  const only = !!speaker && g.sheets === 'speaker';
  // "Only the speaker's sheet": a per-call view of the session whose cast is the speaker alone and
  // whose other members are kept out (prompt.js reads `castExclude`); nothing of it is stored.
  let view = session;
  if (only) {
    view = Object.create(session);
    view.castIds = [speaker.id];
    view.castExclude = others;
  }
  const notes = notePlacement(project, session, { speakerId: speaker ? speaker.id : (session.castIds || [])[0] || null, turns: playerTurns(session) });
  const turns = history || sessionHistory(project, session, uptoMsgId ? { uptoMsgId, presets: ctx.presets } : { presets: ctx.presets });
  const params = {};
  if (group && speaker) {
    // The lane sampler for this session (group stop strings ride on its params), as in context.js.
    const sampler = ctx.presets && typeof ctx.presets.get === 'function'
      ? (ctx.presets.get('sampler', resolveSamplerId(project.settings, view, taskId)) || {}) : {};
    const base = sampler.params && Array.isArray(sampler.params.stop) ? sampler.params.stop : [];
    params.stop = stopStrings(project, session, speaker.id, { base });
  }
  const ids = speaker ? [speaker.id, ...(only ? [] : others)] : (castIds || session.castIds || []);
  const r = await ctx.run(taskId, {
    project, session: view, history: spliceDepth(turns, notes.depth), castIds: ids, signal, onDelta, onStatus,
    vars: { ...notes.vars, ...vars }, extraSystem: [notes.extraSystem, str(guidance)].filter(Boolean).join('\n\n') || undefined, words, persistLore: persist,
    params: Object.keys(params).length ? params : undefined, generationType, trimIncomplete
  });
  // Regex store lane: an impersonation is the player's text, everything else the model's.
  if (r && typeof r.text === 'string') {
    const placement = taskId === 'play.impersonate' ? REGEX_PLACEMENT.USER_INPUT : REGEX_PLACEMENT.AI_OUTPUT;
    r.text = regexStore(ctx, project, session, r.text, placement, { taskId, character: speaker });
  }
  if (r && typeof r.reasoning === 'string' && r.reasoning) {
    r.reasoning = regexStore(ctx, project, session, r.reasoning, REGEX_PLACEMENT.REASONING, { taskId, character: speaker });
  }
  if (view !== session) {
    for (const k of ['loreState', 'vars']) if (Object.prototype.hasOwnProperty.call(view, k)) session[k] = view[k];
  }
  return r;
}

/** The reply call above, for engines built on play (core/rpg.js): notes, persona and lore timers included. */
export { runReply as runPlayReply };

/** Text of a character's reply, kept to that character. */
function cleanReply(project, session, text, speaker, group) {
  if (!speaker) return text;
  return group ? trimToSpeaker(text, speaker.name, otherNames(project, session, speaker.id)) : stripSpeakerLabel(text, speaker.name);
}

function newReply(project, session, { r, speaker, group }) {
  const text = cleanReply(project, session, r.text, speaker, group);
  const msg = speaker
    ? newMsg('character', '', { charId: speaker.id, versions: [version(r, text)] })
    : newMsg('narrator', '', { versions: [version(r, text)] });
  if (speaker) msg.expression = scoreExpression(text).id;
  keepReport(msg.id, r.report);
  return msg;
}

/**
 * One group member's reply, added to the chat. The narrator member speaks through play.turn /
 * play.continue; a character through play.reply with its name and the others'.
 * @returns {Promise<object>} Msg
 */
async function memberReply(ctx, project, session, member, { input = '', inputMode = 'do', uptoMsgId, signal, onDelta, onStatus } = {}) {
  const name = playerName(project, session);
  if (member.narrator) {
    const r = input
      ? await runReply(ctx, project, session, { taskId: 'play.turn', uptoMsgId, vars: { input: promptInput(ctx, project, session, input, inputMode, name, 'play.turn'), speakers: '' }, signal, onDelta, onStatus })
      : await runReply(ctx, project, session, { taskId: 'play.continue', vars: { speakers: '' }, signal, onDelta, onStatus });
    return newReply(project, session, { r, speaker: null });
  }
  const others = otherNames(project, session, member.id).filter((n) => n !== name);
  const r = await runReply(ctx, project, session, {
    taskId: 'play.reply', speakerId: member.id, group: true, uptoMsgId: input ? uptoMsgId : undefined, signal, onDelta, onStatus,
    vars: { input: input ? promptInput(ctx, project, session, input, inputMode, name, 'play.reply') : '', speaker: member.name, others: others.length ? others.join(', ') : 'the others' }
  });
  return newReply(project, session, { r, speaker: member.entry, group: true });
}

/**
 * The opening of a chat: the group's own opening (narration) when set, else the first member who
 * has greetings, with every greeting (first message and alternates) as swipes. -> Msg or null.
 * @param {object} project
 * @param {object} session
 * @returns {object|null}
 */
export function openingMessage(project, session) {
  const g = groupOf(session);
  const user = playerName(project, session);
  if (str(g.greeting)) {
    const first = groupMembers(project, session).find((m) => m.entry);
    return newMsg('narrator', renderMacros(g.greeting, { user, player: user, char: first ? first.name : '' }));
  }
  for (const m of groupMembers(project, session)) {
    if (!m.entry) continue;
    const list = greetingsFor(m.entry, { project, session, user });
    if (!list.length) continue;
    const ts = nowIso();
    const msg = newMsg('character', '', { charId: m.id, versions: list.map((text) => ({ text, ts, model: '', greeting: true })), active: 0 });
    msg.expression = scoreExpression(list[0]).id;
    return msg;
  }
  return null;
}

/**
 * Start a play session. A chat opens with its greeting without a model call (the group's own
 * opening, else the first member's greetings as swipes, macros filled) when `useFirstMessage`;
 * otherwise the model opens the scene (play.open). The session is added to the project and made
 * active before any model call (a `temporary` chat is not added); if the opening fails the error
 * carries `err.session`. A persona locked to a member is used unless the caller chose one.
 * @param {object} ctx
 * @param {object} project
 * @param {object} [opts] see SPEC 6.8, 6.20: + group, note, live, personaId, temporary, greeting
 * @returns {Promise<object>} Session
 */
export async function startSession(ctx, project, opts = {}) {
  const { mode = 'adventure', playerId = null, persona, locationId = null, scenario = '', useFirstMessage = true, signal, onDelta, onStatus } = opts;
  let castIds = (opts.castIds || []).filter((id) => id && id !== playerId && getEntry(project, id));
  if (!castIds.length && !opts.emptyCast) {
    castIds = (project.codex || []).filter((e) => e.type === 'character' && e.enabled !== false && e.id !== playerId)
      .slice(0, mode === 'chat' ? 1 : 3).map((e) => e.id);
  }
  const names = castIds.map((id) => (getEntry(project, id) || {}).name).filter(Boolean);
  const session = newSession({
    title: str(opts.title) || (mode === 'chat' && names.length ? names.join(', ') : 'Adventure'),
    mode, playerId, persona: persona || undefined, castIds, locationId, scenario: str(scenario)
  });
  if (isObj(opts.group) && Object.keys(opts.group).length) session.group = { ...opts.group };
  if (str(opts.greeting)) session.group = { ...(session.group || {}), greeting: str(opts.greeting) };
  if (isObj(opts.note) && str(opts.note.text)) session.note = { ...opts.note };
  if (isObj(opts.live) && Object.keys(opts.live).length) session.live = { ...opts.live };
  if (!playerId) {
    const locked = opts.personaId === undefined ? lockedPersona(project, castIds) : null;
    const pid = opts.personaId || (locked && locked.id) || null;
    if (pid) applyPersona(project, session, pid);
  }
  if (opts.temporary) session.temp = true;
  else project.play.sessions.push(session);
  project.play.activeSessionId = session.id;

  if (mode === 'chat' && useFirstMessage) {
    const open = openingMessage(project, session);
    if (open) {
      // SillyTavern runs reply scripts on greetings and every alternate greeting.
      const who = open.charId ? getEntry(project, open.charId) : null;
      for (const v of open.versions || []) v.text = regexStore(ctx, project, session, v.text, REGEX_PLACEMENT.AI_OUTPUT, { character: who });
      session.messages.push(open);
      touch(project);
      return session;
    }
  }
  const solo = mode === 'chat' && castIds.length === 1 ? getEntry(project, castIds[0]) : null;
  const place = locationId ? getEntry(project, locationId) : null;
  const scene = [str(scenario), place ? `The scene is set at ${place.name}${place.summary ? `: ${place.summary}` : '.'}` : '',
    solo && str(solo.fields && solo.fields.scenario) ? solo.fields.scenario : ''].filter(Boolean).join(' ');
  try {
    const r = await runReply(ctx, project, session, { taskId: 'play.open', history: [], castIds, signal, onDelta, onStatus, vars: { scenario: scene } });
    const who = replyRole(session, solo ? [solo] : []);
    const msg = newMsg(who.role, stripSpeakerLabel(r.text, solo && solo.name), { charId: who.charId, versions: [version(r, stripSpeakerLabel(r.text, solo && solo.name))] });
    keepReport(msg.id, r.report);
    session.messages.push(msg);
  } catch (err) {
    err.session = session;
    throw err;
  }
  session.updatedAt = nowIso();
  touch(project);
  return session;
}

/**
 * Who answers now in a group: the turn order (natural, in turn, random, the director; "I choose"
 * names nobody). -> { speakers: member[], wait }.
 */
async function groupSpeakers(ctx, project, session, { input, fromPlayer, rng, signal, forceSomeone = false }) {
  const g = groupOf(session);
  if (g.order === 'director') {
    const d = await directorPick(ctx, project, session, { input, fromPlayer, rng, signal });
    if (d.speakers.length || !forceSomeone) return d;
  }
  const order = forceSomeone && (g.order === 'manual' || g.order === 'director') ? 'natural' : g.order;
  const speakers = chooseSpeakers(project, session, { input, fromPlayer, rng, order });
  return { speakers: fromPlayer ? speakers : speakers.slice(0, 1), wait: !speakers.length };
}

/**
 * One player turn. The player's message is stored with its input mode, then:
 *  - adventure, or a chat with one member: one reply (play.turn; a chat reply is the character
 *    with a leading "Name:" label stripped). On failure the player message is removed again and
 *    the error rethrown.
 *  - group chat: the members chosen by the turn order answer one by one, each in its own message
 *    (`onSpeaker(member, index)` before each starts streaming). A failed speaker does not lose the
 *    turn: it is listed in `failed` and the others go on. A stop ends the round; with no reply at
 *    all the player message is removed and the abort rethrown. "I choose" adds no reply.
 * Afterwards the scene follows a place named in the turn (`moved`), and the summary roll-up runs in
 * the background (`summary`, never rejects).
 * @returns {Promise<{ player: object, reply: object|null, replies: object[], failed: { id: string, name: string, error: Error }[],
 *   waiting: boolean, stopped: boolean, moved: object|null, summary: Promise<object> }>}
 */
export async function playTurn(ctx, project, session, { input, inputMode = 'do', signal, onDelta, onStatus, onSpeaker, rng } = {}) {
  const text = str(regexStore(ctx, project, session, str(input), REGEX_PLACEMENT.USER_INPUT));
  if (!text) throw new PlayError('empty_input', 'Write what you do or say first');
  const name = playerName(project, session);
  const player = newMsg('player', text, { inputMode, charId: session.playerId || null });

  if (!isGroupChat(project, session)) {
    const history = sessionHistory(project, session, { presets: ctx.presets });
    session.messages.push(player);
    if (session.mode === 'chat' && groupOf(session).order === 'manual') {
      session.updatedAt = nowIso();
      touch(project);
      return { player, reply: null, replies: [], failed: [], waiting: true, stopped: false, moved: null, summary: Promise.resolve({ updated: false, summary: session.summary || '' }) };
    }
    const speakers = pickSpeakers(project, session, text);
    const who = replyRole(session, speakers);
    const speaker = who.charId ? getEntry(project, who.charId) : null;
    if (onSpeaker) onSpeaker(speaker ? { id: speaker.id, entry: speaker, name: speaker.name, narrator: false } : null, 0);
    let r;
    try {
      r = await runReply(ctx, project, session, {
        taskId: 'play.turn', history, castIds: [...speakers.map((e) => e.id), ...(session.castIds || [])], signal, onDelta, onStatus,
        speakerId: speaker ? speaker.id : null,
        vars: { input: promptInput(ctx, project, session, text, inputMode, name, 'play.turn'), speakers: speakersLine(speakers) }
      });
    } catch (err) {
      const i = session.messages.indexOf(player);
      if (i >= 0) session.messages.splice(i, 1);
      throw err;
    }
    const reply = newReply(project, session, { r, speaker });
    session.messages.push(reply);
    const moved = followPlace(project, session, { messages: [player, reply] });
    session.updatedAt = nowIso();
    touch(project);
    return { player, reply, replies: [reply], failed: [], waiting: false, stopped: false, moved, summary: scheduleSummary(ctx, project, session) };
  }

  session.messages.push(player);
  const out = { player, reply: null, replies: [], failed: [], waiting: false, stopped: false, moved: null, summary: null };
  let pick;
  try {
    pick = await groupSpeakers(ctx, project, session, { input: text, fromPlayer: true, rng, signal });
  } catch (err) {
    const i = session.messages.indexOf(player);
    if (i >= 0) session.messages.splice(i, 1);
    throw err;
  }
  out.waiting = !pick.speakers.length;
  // Snapshot lore timers/vars before the turn (0.4.9): a stopped turn rolls these back too, so
  // resending starts from the exact state before the canceled request.
  const savedLoreState = deepClone(session.loreState);
  const savedVars = deepClone(session.vars);
  for (let i = 0; i < pick.speakers.length; i++) {
    const member = pick.speakers[i];
    if (onSpeaker) onSpeaker(member, i);
    try {
      const msg = await memberReply(ctx, project, session, member, {
        input: i === 0 ? text : '', inputMode, uptoMsgId: player.id, signal, onDelta, onStatus
      });
      session.messages.push(msg);
      out.replies.push(msg);
    } catch (err) {
      if (aborted(err) || (signal && signal.aborted)) {
        // Stopped mid-turn (0.4.9): wipe the whole turn — the player message, any replies that
        // already landed, and the lore timers/vars they advanced — then rethrow. The UI gives
        // the words back for resending, and no summary is scheduled over a canceled turn.
        // (Single-speaker and RPG turns already rolled back like this; group turns now match.)
        const landed = new Set(out.replies);
        session.messages = session.messages.filter((m) => m !== player && !landed.has(m));
        if (savedLoreState === undefined) delete session.loreState; else session.loreState = savedLoreState;
        if (savedVars === undefined) delete session.vars; else session.vars = savedVars;
        throw err;
      }
      out.failed.push({ id: member.id, name: member.name, error: err });
    }
  }
  out.reply = out.replies[0] || null;
  if (out.replies.length) out.moved = followPlace(project, session, { messages: [player, ...out.replies] });
  session.updatedAt = nowIso();
  touch(project);
  out.summary = out.replies.length ? scheduleSummary(ctx, project, session) : Promise.resolve({ updated: false, summary: session.summary || '' });
  return out;
}

/**
 * The player waits: the scene goes on (play.continue; in a group, the next member by the turn
 * order answers, natural order when the order would pick nobody). Returns the new message; the
 * summary roll-up runs in the background (its failures are swallowed).
 * @returns {Promise<object>} Msg
 */
export async function continueScene(ctx, project, session, { signal, onDelta, onStatus, onSpeaker, rng } = {}) {
  if (isGroupChat(project, session)) {
    const pick = await groupSpeakers(ctx, project, session, { input: lastText(session), fromPlayer: false, rng, signal, forceSomeone: true });
    const member = pick.speakers[0];
    if (!member) throw new PlayError('nobody', 'Nobody can answer right now: everyone is muted.');
    if (onSpeaker) onSpeaker(member, 0);
    const msg = await memberReply(ctx, project, session, member, { signal, onDelta, onStatus });
    session.messages.push(msg);
    followPlace(project, session, { messages: [msg] });
    session.updatedAt = nowIso();
    touch(project);
    scheduleSummary(ctx, project, session);
    return msg;
  }
  const speakers = pickSpeakers(project, session, '');
  const who = replyRole(session, speakers);
  const speaker = who.charId ? getEntry(project, who.charId) : null;
  if (onSpeaker) onSpeaker(speaker ? { id: speaker.id, entry: speaker, name: speaker.name, narrator: false } : null, 0);
  const r = await runReply(ctx, project, session, {
    taskId: 'play.continue', castIds: session.castIds, signal, onDelta, onStatus, speakerId: speaker ? speaker.id : null,
    vars: { speakers: speakersLine(speakers) }
  });
  const msg = newReply(project, session, { r, speaker });
  session.messages.push(msg);
  followPlace(project, session, { messages: [msg] });
  session.updatedAt = nowIso();
  touch(project);
  scheduleSummary(ctx, project, session);
  return msg;
}

/**
 * "I choose": this member speaks now (any member, muted ones too; NARRATOR_ID for the narrator),
 * in every turn order and session kind. -> the new Msg.
 * @param {object} ctx
 * @param {object} project
 * @param {object} session
 * @param {{ speakerId: string, signal?: AbortSignal, onDelta?: Function, onStatus?: Function }} opts
 * @returns {Promise<object>}
 */
export async function speakNow(ctx, project, session, { speakerId, signal, onDelta, onStatus } = {}) {
  let member = groupMembers(project, session).find((m) => m.id === speakerId);
  if (!member && speakerId === NARRATOR_ID) member = { id: NARRATOR_ID, entry: null, name: 'Narrator', narrator: true };
  if (!member) {
    const e = getEntry(project, speakerId);
    if (!e || e.type !== 'character') throw new PlayError('not_found', 'That character is not in this chat');
    member = { id: e.id, entry: e, name: e.name, narrator: false };
  }
  // An unanswered player line is the input; otherwise the member just speaks next.
  const msgs = session.messages;
  const last = msgs[msgs.length - 1];
  const unanswered = last && last.role === 'player' ? last : null;
  const msg = await memberReply(ctx, project, session, member, {
    input: unanswered ? msgText(unanswered) : '', inputMode: unanswered ? unanswered.inputMode || 'do' : 'do', uptoMsgId: unanswered ? unanswered.id : undefined, signal, onDelta, onStatus
  });
  if (session.mode !== 'chat' && member.narrator) msg.role = 'narrator';
  msgs.push(msg);
  followPlace(project, session, { messages: [msg] });
  session.updatedAt = nowIso();
  touch(project);
  scheduleSummary(ctx, project, session);
  return msg;
}

/**
 * "Let them keep talking": one more reply without the player when auto-play is on and fewer than
 * `autoCap` replies came since the player last wrote. -> the new Msg, or null when it is the
 * player's turn (auto-play off, the cap reached, nobody to speak, or the director says wait).
 * @returns {Promise<object|null>}
 */
export async function autoReply(ctx, project, session, { signal, onDelta, onStatus, onSpeaker, rng } = {}) {
  const g = groupOf(session);
  if (!g.autoPlay || !isGroupChat(project, session)) return null;
  if (repliesSincePlayer(session) >= g.autoCap) return null;
  const pick = await groupSpeakers(ctx, project, session, { input: lastText(session), fromPlayer: false, rng, signal });
  const member = pick.speakers[0];
  if (!member) return null;
  if (onSpeaker) onSpeaker(member, 0);
  const msg = await memberReply(ctx, project, session, member, { signal, onDelta, onStatus });
  session.messages.push(msg);
  followPlace(project, session, { messages: [msg] });
  session.updatedAt = nowIso();
  touch(project);
  scheduleSummary(ctx, project, session);
  return msg;
}

/**
 * New version of a narrator/character message (any message, not only the last): after a player
 * message it answers that input again, at the start it re-opens the scene, otherwise it continues.
 * A group member's message is written by that member again. The new version becomes active; the
 * messages after it stay and are marked as written before this changed. A failed call changes
 * nothing. `guidance` (0.5.0: the second opinion's notes) rides along as extra system text.
 * @returns {Promise<object>} Msg
 */
export async function regenerateReply(ctx, project, session, { msgId, signal, onDelta, onStatus, guidance = '' } = {}) {
  const msgs = session.messages || [];
  let idx = -1;
  if (msgId) idx = msgs.findIndex((m) => m.id === msgId);
  else for (let i = msgs.length - 1; i >= 0 && idx < 0; i--) if (msgs[i].role === 'narrator' || msgs[i].role === 'character') idx = i;
  if (idx < 0) throw new PlayError('not_found', 'That message no longer exists');
  const msg = msgs[idx];
  if (msg.role === 'player') throw new PlayError('bad_message', 'Player messages are yours; edit them instead of regenerating');
  const prev = msgs[idx - 1];
  const name = playerName(project, session);
  const upto = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  // A message already folded into the summary: its history is the messages before it, not the fold.
  const histOf = (stopId) => (idx < upto
    ? sessionHistory(project, { ...session, summarizedUpTo: 0 }, { uptoMsgId: stopId, presets: ctx.presets })
    : sessionHistory(project, session, { uptoMsgId: stopId, presets: ctx.presets }));
  const group = isGroupChat(project, session);
  const speaker = msg.charId ? getEntry(project, msg.charId) : null;
  let r;
  if (group && speaker) {
    const member = groupMembers(project, session).find((m) => m.id === speaker.id) || { id: speaker.id, entry: speaker, name: speaker.name, narrator: false };
    const others = otherNames(project, session, member.id).filter((n) => n !== name);
    const afterPlayer = prev && prev.role === 'player';
    r = await runReply(ctx, project, session, {
      taskId: 'play.reply', speakerId: member.id, group: true, history: histOf(afterPlayer ? prev.id : msg.id), signal, onDelta, onStatus, generationType: 'regenerate', guidance,
      vars: { input: afterPlayer ? formatInput(msgText(prev), prev.inputMode || 'do', name, fmtProfileOf(ctx, project, session, 'play.reply')) : '', speaker: member.name, others: others.length ? others.join(', ') : 'the others' }
    });
  } else if (prev && prev.role === 'player') {
    const input = msgText(prev);
    const speakers = speaker ? [speaker] : pickSpeakers(project, session, input);
    r = await runReply(ctx, project, session, {
      taskId: 'play.turn', history: histOf(prev.id), castIds: [...speakers.map((e) => e.id), ...(session.castIds || [])], speakerId: speaker ? speaker.id : null,
      signal, onDelta, onStatus, generationType: 'regenerate', guidance, vars: { input: promptInput(ctx, project, session, input, prev.inputMode || 'do', name, 'play.turn'), speakers: speakersLine(speakers) }
    });
  } else if (idx === 0) {
    r = await runReply(ctx, project, session, { taskId: 'play.open', history: [], castIds: session.castIds, signal, onDelta, onStatus, generationType: 'regenerate', guidance, vars: { scenario: str(session.scenario) } });
  } else {
    const speakers = speaker ? [speaker] : [];
    r = await runReply(ctx, project, session, {
      taskId: 'play.continue', history: histOf(msg.id), castIds: session.castIds, speakerId: speaker ? speaker.id : null, signal, onDelta, onStatus,
      generationType: 'regenerate', guidance, vars: { speakers: speakersLine(speakers) }
    });
  }
  const text = cleanReply(project, session, r.text, speaker, group);
  msg.versions.push(version(r, text));
  msg.active = msg.versions.length - 1;
  if (speaker) msg.expression = scoreExpression(text).id;
  keepReport(msg.id, r.report);
  if (idx < msgs.length - 1) markStaleAfter(session, msg.id);
  session.updatedAt = nowIso();
  touch(project);
  return msg;
}

/**
 * Keep writing a message: the model continues it from where it stops (play.extend) and the text
 * is added to the shown version. -> the Msg. A failed call changes nothing.
 * @returns {Promise<object>}
 */
export async function continueMessage(ctx, project, session, { msgId, signal, onDelta, onStatus, words = 120 } = {}) {
  const msgs = session.messages || [];
  const idx = msgId ? msgs.findIndex((m) => m.id === msgId) : msgs.length - 1;
  if (idx < 0) throw new PlayError('not_found', 'That message no longer exists');
  const msg = msgs[idx];
  const next = msgs[idx + 1];
  const speaker = msg.charId ? getEntry(project, msg.charId) : null;
  const who = msg.role === 'player' ? playerName(project, session) : speaker ? speaker.name : 'the narrator';
  const soFar = msgText(msg);
  const upto = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  const history = sessionHistory(project, idx < upto ? { ...session, summarizedUpTo: 0 } : session, next ? { uptoMsgId: next.id, presets: ctx.presets } : { presets: ctx.presets });
  let sep = null;
  const delta = onDelta ? (chunk) => {
    if (sep === null) { sep = joinContinuation(soFar, chunk); if (sep) onDelta(sep); }
    onDelta(chunk);
  } : undefined;
  const r = await runReply(ctx, project, session, {
    taskId: 'play.extend', history, speakerId: speaker ? speaker.id : null, castIds: session.castIds, signal, onDelta: delta, onStatus, words,
    generationType: 'continue', vars: { speaker: who }
  });
  const more = cleanReply(project, session, r.text, speaker, isGroupChat(project, session));
  if (!str(more)) return msg;
  if (sep === null) sep = joinContinuation(soFar, more);
  msg.versions[msg.active].text = soFar + sep + more;
  keepReport(msg.id, r.report);
  if (idx < msgs.length - 1) markStaleAfter(session, msg.id);
  session.updatedAt = nowIso();
  touch(project);
  return msg;
}

/**
 * Write for me (impersonate): the model drafts the player's next line in the persona's voice
 * (play.impersonate). Nothing is added to the chat and no lore timer moves; the caller puts the
 * text in the input box.
 * @returns {Promise<string>}
 */
export async function writeForMe(ctx, project, session, { signal, onDelta, onStatus, words = 70 } = {}) {
  const r = await runReply(ctx, project, session, {
    taskId: 'play.impersonate', castIds: session.castIds, signal, onDelta, onStatus, words, persist: false, generationType: 'impersonate', vars: {}
  });
  return stripSpeakerLabel(String(r.text || '').trim(), playerName(project, session)).trim();
}

// ---------- chat tools (from the WooJuice tool set: format fix, rewrite, continuity check, OOC) ----------

/**
 * The format rules a chat answers in: the text of its stack's post-history format block (WooJuice
 * Format Lock, the game master's lock or a user block whose id ends in "lock" or "format").
 * @returns {string}
 */
export function formatRules(ctx, project, session) {
  const reg = ctx.presets && typeof ctx.presets.get === 'function' ? ctx.presets : null;
  if (!reg) return '';
  const stack = resolveStack(reg, project, null, session) || {};
  const profile = formatProfileOf(stack);
  if (profile.lock) return renderMacros(profile.lock, { player: playerName(project, session), user: playerName(project, session), char: 'the character', language: (project.settings && project.settings.language) || 'English' });
  const block = (stack.blocks || []).find((b) => b && b.enabled !== false && b.kind === 'text' && /(?:lock|format)$/i.test(String(b.id || '')));
  return block ? renderMacros(String(block.content || ''), { player: playerName(project, session), user: playerName(project, session), char: 'the character', language: (project.settings && project.settings.language) || 'English' }) : '';
}

function findMsg(session, msgId) {
  const msgs = session.messages || [];
  const idx = msgId ? msgs.findIndex((m) => m.id === msgId) : msgs.length - 1;
  if (idx < 0) throw new PlayError('not_found', 'That message no longer exists');
  return { msgs, idx, msg: msgs[idx] };
}

function addVersion(project, session, { msgs, idx, msg }, r, text) {
  msg.versions.push(version(r, text));
  msg.active = msg.versions.length - 1;
  if (msg.charId) msg.expression = scoreExpression(text).id;
  keepReport(msg.id, r.report);
  if (idx < msgs.length - 1) markStaleAfter(session, msg.id);
  session.updatedAt = nowIso();
  touch(project);
  return msg;
}

/**
 * Fix a reply's format and nothing else (play.fix): the same words in the chat's format, added as
 * a new version of the message. A failed call changes nothing.
 * @returns {Promise<object>} the Msg
 */
export async function fixMessage(ctx, project, session, { msgId, signal, onStatus } = {}) {
  const at = findMsg(session, msgId);
  const text = msgText(at.msg);
  if (!str(text)) throw new PlayError('empty', 'That message has no text to fix');
  const r = await ctx.run('play.fix', { project, session, signal, onStatus, vars: { text, format: formatRules(ctx, project, session) || 'Keep the format the rest of the chat uses.' } });
  const fixed = String(r.text || '').trim();
  return fixed ? addVersion(project, session, at, r, fixed) : at.msg;
}

/**
 * Rewrite a reply (play.rewrite): same facts, positions, clothes and secrets, the format fixed,
 * richer sense detail where the beat supports it; a new version of the message.
 * @returns {Promise<object>} the Msg
 */
export async function rewriteMessage(ctx, project, session, { msgId, signal, onDelta, onStatus } = {}) {
  const at = findMsg(session, msgId);
  const text = msgText(at.msg);
  if (!str(text)) throw new PlayError('empty', 'That message has no text to rewrite');
  const speaker = at.msg.charId ? getEntry(project, at.msg.charId) : null;
  const history = sessionHistory(project, session, { uptoMsgId: at.msg.id, presets: ctx.presets });
  const r = await runReply(ctx, project, session, {
    taskId: 'play.rewrite', history, speakerId: speaker ? speaker.id : null, castIds: session.castIds, signal, onDelta, onStatus,
    generationType: 'regenerate', vars: { text, speaker: speaker ? speaker.name : 'the narrator' }
  });
  const out = cleanReply(project, session, r.text, speaker, isGroupChat(project, session));
  return str(out) ? addVersion(project, session, at, r, out) : at.msg;
}

/**
 * Check the chat against the sheets (play.check): contradictions, forgotten objects, clothes,
 * fluids and injuries, secrets said too freely, and player actions the model invented. Nothing is
 * changed; the answer is for the player.
 * @returns {Promise<string>}
 */
export async function checkContinuity(ctx, project, session, { signal, onStatus } = {}) {
  const sheets = sceneCast(project, session).map((e) => renderEntry(e, { detail: 'full', project })).join('\n\n') || '(no sheets)';
  const recent = transcript(project, session, Math.max(0, (session.messages || []).length - 20));
  const r = await ctx.run('play.check', { project, session, signal, onStatus, vars: { sheets, recent } });
  return String(r.text || '').trim();
}

/**
 * Ask out of character (play.ooc): the question goes into the chat as the player's "OOC:" line,
 * the answer is one short OOC block and then the scene resumes in character.
 * @returns {Promise<object>} the reply Msg
 */
export async function askOoc(ctx, project, session, { question, signal, onDelta, onStatus } = {}) {
  const q = str(question);
  if (!q) throw new PlayError('empty', 'Write the question after /ooc');
  const asked = newMsg('player', `OOC: ${q}`);
  session.messages.push(asked);
  const speakerId = session.mode === 'chat' ? ((session.castIds || [])[0] || null) : null;
  const speaker = speakerId ? getEntry(project, speakerId) : null;
  let r;
  try {
    r = await runReply(ctx, project, session, { taskId: 'play.ooc', speakerId, castIds: session.castIds, signal, onDelta, onStatus, vars: { question: q } });
  } catch (err) {
    session.messages = session.messages.filter((m) => m !== asked);
    throw err;
  }
  const msg = newReply(project, session, { r, speaker, group: false });
  session.messages.push(msg);
  session.updatedAt = nowIso();
  touch(project);
  return msg;
}

/**
 * Four things the player could do next (play.suggest).
 * @returns {Promise<string[]>}
 */
export async function suggestActions(ctx, project, session, { signal } = {}) {
  const r = await ctx.run('play.suggest', {
    project, session, signal, vars: { player: playerName(project, session) }, tail: transcript(project, session, Math.max(0, session.messages.length - 16))
  });
  return (Array.isArray(r.value) ? r.value : []).map(str).filter(Boolean);
}

/**
 * Characters present in a session's scene: its cast plus anyone named in the last messages.
 * @param {object} project
 * @param {object} session
 * @returns {object[]} Entry[]
 */
export function sceneCast(project, session) {
  const recent = (session.messages || []).slice(-6).map((m) => msgText(m)).join('\n');
  return castInPlay(project, { ids: session.castIds || [], scanText: recent, exclude: session.playerId ? [session.playerId] : [] });
}

/**
 * Add a member mid-chat (list order: at the end). With `greet` and a chat, the newcomer enters
 * with its first greeting (alternates as swipes). -> the greeting message or null.
 * @param {object} project
 * @param {object} session
 * @param {string} charId
 * @param {{ greet?: boolean }} [opts]
 * @returns {object|null}
 */
export function addMember(project, session, charId, { greet = false } = {}) {
  const e = getEntry(project, charId);
  if (!e || e.type !== 'character' || charId === session.playerId) return null;
  if (!session.castIds.includes(charId)) session.castIds.push(charId);
  session.updatedAt = nowIso();
  if (!greet) return null;
  const list = greetingsFor(e, { project, session });
  if (!list.length) return null;
  const ts = nowIso();
  const msg = newMsg('character', '', { charId, versions: list.map((text) => ({ text, ts, model: '', greeting: true })) });
  msg.expression = scoreExpression(list[0]).id;
  session.messages.push(msg);
  touch(project);
  return msg;
}

/**
 * Remove a member mid-chat. Their messages stay.
 * @param {object} session
 * @param {string} charId
 * @returns {boolean}
 */
export function removeMember(session, charId) {
  const before = session.castIds.length;
  session.castIds = session.castIds.filter((id) => id !== charId);
  if (isObj(session.group) && Array.isArray(session.group.muted)) session.group.muted = session.group.muted.filter((id) => id !== charId);
  session.updatedAt = nowIso();
  return before !== session.castIds.length;
}

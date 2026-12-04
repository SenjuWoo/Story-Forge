// Interactive play: sessions, turns, continuing a scene, regenerating replies as versions,
// suggestions, rule-based speaker picking and the background summary roll-up. SPEC 6.8.

import { newSession, newMsg, msgText, getEntry, touch } from './schema.js';
import { nowIso, renderMacros } from './util.js';
import { sessionHistory, castInPlay } from './prompt.js';
import { playerName, formatInput, characterTerms, findTerms } from './prompt-render.js';
import { updateSessionSummary, transcript } from './memory.js';

export { playerName, formatInput } from './prompt-render.js';

/** Thrown by play functions. code: 'not_found' | 'bad_message' | 'empty_input'. */
export class PlayError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PlayError';
    this.code = code;
  }
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

function version(r) {
  return { text: r.text, ts: nowIso(), model: r.model || '' };
}

/**
 * Who should answer the player: characters named in the input (whole words, any script), else
 * the last character who spoke, else the first cast member. Never the player's own character.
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

function scheduleSummary(ctx, project, session) {
  // Not awaited by the UI stream; failures (and aborts) never surface as unhandled rejections.
  return updateSessionSummary(ctx, project, session).catch((err) => ({ updated: false, error: err, summary: session.summary || '' }));
}

/**
 * Start a play session. Chat mode with exactly one character that has a firstMessage (and
 * useFirstMessage) opens with that text verbatim ({{user}}/{{char}} macros filled); otherwise the
 * model opens the scene (play.open). The session is added to the project and made active before
 * any model call; if the opening fails the error carries `err.session`.
 * @param {object} ctx
 * @param {object} project
 * @param {object} [opts] see SPEC 6.8
 * @returns {Promise<object>} Session
 */
export async function startSession(ctx, project, opts = {}) {
  const { mode = 'adventure', playerId = null, persona, locationId = null, scenario = '', useFirstMessage = true, signal, onDelta, onStatus } = opts;
  let castIds = (opts.castIds || []).filter((id) => id && id !== playerId && getEntry(project, id));
  if (!castIds.length) {
    castIds = (project.codex || []).filter((e) => e.type === 'character' && e.enabled !== false && e.id !== playerId)
      .slice(0, mode === 'chat' ? 1 : 3).map((e) => e.id);
  }
  const names = castIds.map((id) => (getEntry(project, id) || {}).name).filter(Boolean);
  const session = newSession({
    title: str(opts.title) || (mode === 'chat' && names.length ? names.join(', ') : 'Adventure'),
    mode, playerId, persona: persona || undefined, castIds, locationId, scenario: str(scenario)
  });
  project.play.sessions.push(session);
  project.play.activeSessionId = session.id;

  const solo = mode === 'chat' && castIds.length === 1 ? getEntry(project, castIds[0]) : null;
  if (solo && useFirstMessage && str(solo.fields && solo.fields.firstMessage)) {
    const text = renderMacros(solo.fields.firstMessage, { user: playerName(project, session), char: solo.name });
    session.messages.push(newMsg('character', text, { charId: solo.id }));
    touch(project);
    return session;
  }
  const place = locationId ? getEntry(project, locationId) : null;
  const scene = [str(scenario), place ? `The scene is set at ${place.name}${place.summary ? `: ${place.summary}` : '.'}` : '',
    solo && str(solo.fields && solo.fields.scenario) ? solo.fields.scenario : ''].filter(Boolean).join(' ');
  try {
    const r = await ctx.run('play.open', { project, session, history: [], castIds, signal, onDelta, onStatus, vars: { scenario: scene } });
    const who = replyRole(session, solo ? [solo] : []);
    session.messages.push(newMsg(who.role, stripSpeakerLabel(r.text, solo && solo.name), { charId: who.charId, versions: [version(r)] }));
  } catch (err) {
    err.session = session;
    throw err;
  }
  session.updatedAt = nowIso();
  touch(project);
  return session;
}

/**
 * One player turn: the player's message is stored with its input mode, the model answers
 * (play.turn), and the summary roll-up runs in the background. On failure the player message is
 * removed again and the error rethrown. `summary` is the roll-up promise (never rejects).
 * @returns {Promise<{ player: object, reply: object, summary: Promise<object> }>}
 */
export async function playTurn(ctx, project, session, { input, inputMode = 'do', signal, onDelta, onStatus } = {}) {
  const text = str(input);
  if (!text) throw new PlayError('empty_input', 'Write what you do or say first');
  const history = sessionHistory(project, session);
  const name = playerName(project, session);
  const player = newMsg('player', text, { inputMode, charId: session.playerId || null });
  session.messages.push(player);
  const speakers = pickSpeakers(project, session, text);
  let r;
  try {
    r = await ctx.run('play.turn', {
      project, session, history, castIds: [...(session.castIds || []), ...speakers.map((e) => e.id)], signal, onDelta, onStatus,
      vars: { input: formatInput(text, inputMode, name), speakers: speakersLine(speakers) }
    });
  } catch (err) {
    const i = session.messages.indexOf(player);
    if (i >= 0) session.messages.splice(i, 1);
    throw err;
  }
  const who = replyRole(session, speakers);
  const speaker = who.charId ? getEntry(project, who.charId) : null;
  const reply = newMsg(who.role, '', { charId: who.charId, versions: [{ ...version(r), text: stripSpeakerLabel(r.text, speaker && speaker.name) }] });
  session.messages.push(reply);
  session.updatedAt = nowIso();
  touch(project);
  return { player, reply, summary: scheduleSummary(ctx, project, session) };
}

/**
 * The player waits: the other characters act (play.continue). Returns the new message; the
 * summary roll-up runs in the background (its failures are swallowed).
 * @returns {Promise<object>} Msg
 */
export async function continueScene(ctx, project, session, { signal, onDelta, onStatus } = {}) {
  const speakers = pickSpeakers(project, session, '');
  const r = await ctx.run('play.continue', {
    project, session, history: sessionHistory(project, session), castIds: session.castIds, signal, onDelta, onStatus,
    vars: { speakers: speakersLine(speakers) }
  });
  const who = replyRole(session, speakers);
  const speaker = who.charId ? getEntry(project, who.charId) : null;
  const msg = newMsg(who.role, '', { charId: who.charId, versions: [{ ...version(r), text: stripSpeakerLabel(r.text, speaker && speaker.name) }] });
  session.messages.push(msg);
  session.updatedAt = nowIso();
  touch(project);
  scheduleSummary(ctx, project, session);
  return msg;
}

/**
 * New version of a narrator/character message from the history before it: after a player
 * message it answers that input again, at the start it re-opens the scene, otherwise it
 * continues. The new version becomes active; a failed call changes nothing.
 * @returns {Promise<object>} Msg
 */
export async function regenerateReply(ctx, project, session, { msgId, signal, onDelta, onStatus } = {}) {
  const msgs = session.messages || [];
  let idx = -1;
  if (msgId) idx = msgs.findIndex((m) => m.id === msgId);
  else for (let i = msgs.length - 1; i >= 0 && idx < 0; i--) if (msgs[i].role === 'narrator' || msgs[i].role === 'character') idx = i;
  if (idx < 0) throw new PlayError('not_found', 'That message no longer exists');
  const msg = msgs[idx];
  if (msg.role === 'player') throw new PlayError('bad_message', 'Player messages are yours; edit them instead of regenerating');
  const prev = msgs[idx - 1];
  const name = playerName(project, session);
  let r;
  if (prev && prev.role === 'player') {
    const input = msgText(prev);
    const speakers = msg.charId ? [getEntry(project, msg.charId)].filter(Boolean) : pickSpeakers(project, session, input);
    r = await ctx.run('play.turn', {
      project, session, history: sessionHistory(project, session, { uptoMsgId: prev.id }), castIds: [...(session.castIds || []), ...speakers.map((e) => e.id)],
      signal, onDelta, onStatus, vars: { input: formatInput(input, prev.inputMode || 'do', name), speakers: speakersLine(speakers) }
    });
  } else if (idx === 0 || idx <= (Number(session.summarizedUpTo) || 0)) {
    r = await ctx.run('play.open', { project, session, history: [], castIds: session.castIds, signal, onDelta, onStatus, vars: { scenario: str(session.scenario) } });
  } else {
    const speakers = msg.charId ? [getEntry(project, msg.charId)].filter(Boolean) : [];
    r = await ctx.run('play.continue', {
      project, session, history: sessionHistory(project, session, { uptoMsgId: msg.id }), castIds: session.castIds, signal, onDelta, onStatus,
      vars: { speakers: speakersLine(speakers) }
    });
  }
  const speaker = msg.charId ? getEntry(project, msg.charId) : null;
  msg.versions.push({ ...version(r), text: stripSpeakerLabel(r.text, speaker && speaker.name) });
  msg.active = msg.versions.length - 1;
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

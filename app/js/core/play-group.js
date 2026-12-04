// Group chat: who is in the chat, who speaks next (natural order, in turn, random, the player's pick,
// a director call), talkativeness and mute, and keeping a reply to the one character who speaks
// (stop strings, trimming a reply that turns into someone else's line). SPEC 6.20. DOM-free.

import { getEntry, msgText } from './schema.js';
import { characterTerms, findTerms, playerName } from './prompt-render.js';
import { transcript } from './memory.js';
import { GROUP_DEFAULTS, DEFAULT_TALKATIVENESS } from '../data/index.js';

/** Id of the narrator when it answers as a member of a group. */
export const NARRATOR_ID = 'narrator';
/** Display name of the narrator member. */
export const NARRATOR_NAME = 'Narrator';
/** OpenAI-style APIs reject more than four stop strings. */
export const MAX_STOPS = 4;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const rngNext = (rng) => (typeof rng === 'function' ? rng() : (rng && typeof rng.next === 'function' ? rng.next() : Math.random()));

/**
 * The group settings of a session with the defaults filled (never stored).
 * @param {object} session
 * @returns {object} see GROUP_DEFAULTS
 */
export function groupOf(session) {
  const g = isObj(session && session.group) ? session.group : {};
  const out = { ...GROUP_DEFAULTS, ...g };
  out.talk = isObj(g.talk) ? { ...g.talk } : {};
  out.muted = Array.isArray(g.muted) ? g.muted.filter(Boolean) : [];
  if (!['natural', 'list', 'random', 'manual', 'director'].includes(out.order)) out.order = 'natural';
  if (!['all', 'speaker'].includes(out.sheets)) out.sheets = 'all';
  out.autoDelay = Math.max(0, Math.min(60, Number(out.autoDelay) || 0));
  out.autoCap = Math.max(1, Math.min(20, Math.floor(Number(out.autoCap) || 1)));
  return out;
}

/**
 * Change group settings: `patch` is merged into `session.group` (created on first use, so a
 * session that never changed them stays as it was saved).
 * @param {object} session
 * @param {object} patch
 * @returns {object} the filled settings
 */
export function setGroup(session, patch = {}) {
  session.group = { ...(isObj(session.group) ? session.group : {}), ...patch };
  return groupOf(session);
}

/**
 * Mute or unmute a member: a muted member never answers by itself (tap their face to make them).
 * @param {object} session
 * @param {string} id member id (or NARRATOR_ID)
 * @param {boolean} [muted=true]
 */
export function muteMember(session, id, muted = true) {
  const list = groupOf(session).muted.filter((x) => x !== id);
  if (muted) list.push(id);
  session.group = { ...(isObj(session.group) ? session.group : {}), muted: list };
}

/**
 * Talkativeness 0-100 of a member: the chat's own value, else the card's
 * `extensions.talkativeness` (SillyTavern stores 0-1), else 50.
 * @param {object} project
 * @param {object} session
 * @param {string} id
 * @returns {number}
 */
export function talkativeness(project, session, id) {
  const g = groupOf(session);
  if (g.talk[id] !== undefined && Number.isFinite(Number(g.talk[id]))) return Math.max(0, Math.min(100, Number(g.talk[id])));
  const e = id === NARRATOR_ID ? null : getEntry(project, id);
  const ext = e && e.fields && e.fields.ext && isObj(e.fields.ext.extensions) ? e.fields.ext.extensions : null;
  const raw = ext ? Number(ext.talkativeness) : NaN;
  if (Number.isFinite(raw) && ext.talkativeness !== '' && ext.talkativeness !== null) return Math.max(0, Math.min(100, Math.round(raw <= 1 ? raw * 100 : raw)));
  return DEFAULT_TALKATIVENESS;
}

/**
 * Members of a chat in list order (`session.castIds`, the player's character left out), plus the
 * narrator when it is a member (group setting `narrator`).
 * @param {object} project
 * @param {object} session
 * @returns {{ id: string, entry: object|null, name: string, narrator: boolean, muted: boolean, talk: number }[]}
 */
export function groupMembers(project, session) {
  const g = groupOf(session);
  const out = [];
  for (const id of (session && session.castIds) || []) {
    if (!id || id === session.playerId) continue;
    const entry = getEntry(project, id);
    if (!entry) continue;
    out.push({ id, entry, name: entry.name || '', narrator: false, muted: g.muted.includes(id), talk: talkativeness(project, session, id) });
  }
  if (g.narrator) out.push({ id: NARRATOR_ID, entry: null, name: NARRATOR_NAME, narrator: true, muted: g.muted.includes(NARRATOR_ID), talk: talkativeness(project, session, NARRATOR_ID) });
  return out;
}

/**
 * A chat whose members answer one by one, each in its own message: chat mode with more than one
 * member (the narrator counts when it is a member).
 * @param {object} project
 * @param {object} session
 * @returns {boolean}
 */
export function isGroupChat(project, session) {
  return !!session && session.mode === 'chat' && groupMembers(project, session).length > 1;
}

/**
 * Who spoke last: the id of the newest character message (NARRATOR_ID for narration in a chat), or
 * null when the newest message is the player's or there is none. Hidden messages count.
 * @param {object} session
 * @returns {string|null}
 */
export function lastSpeakerId(session) {
  const msgs = (session && session.messages) || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role === 'player') return null;
    if (m.role === 'character' && m.charId) return m.charId;
    if (m.role === 'narrator') return NARRATOR_ID;
  }
  return null;
}

/**
 * Number of replies since the player last wrote (system lines do not count).
 * @param {object} session
 * @returns {number}
 */
export function repliesSincePlayer(session) {
  const msgs = (session && session.messages) || [];
  let n = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === 'player') break;
    if (msgs[i].role === 'character' || msgs[i].role === 'narrator') n++;
  }
  return n;
}

/**
 * Members named in a text (whole words: full name, alias or a distinctive name part; "Narrator"
 * for the narrator), in the order they are named.
 * @param {object[]} members from groupMembers
 * @param {string} text
 * @returns {object[]}
 */
export function addressedMembers(members, text) {
  if (!str(text)) return [];
  return members.map((m) => ({ m, pos: findTerms(text, m.narrator ? [NARRATOR_NAME] : characterTerms(m.entry)) }))
    .filter((x) => x.pos >= 0).sort((a, b) => a.pos - b.pos).map((x) => x.m);
}

/**
 * Who answers now (rules only; the director is `directorPick`).
 *  - natural: the members named in `input`; otherwise each one by talkativeness (a roll per
 *    member in shuffled order; nobody rolled -> one chatty member at random). The last speaker
 *    never answers itself unless `selfReply` is on. After the player several may answer; when
 *    the scene goes on without the player (`fromPlayer` false) only the first does.
 *  - list ("In turn"): after the player everyone in list order; otherwise the next one after the
 *    last speaker.
 *  - random: one at random, not the last speaker.
 *  - manual ("I choose"), director: nobody (the player picks; the director call decides).
 * Muted members never answer by themselves.
 * @param {object} project
 * @param {object} session
 * @param {{ input?: string, fromPlayer?: boolean, rng?: Function|{ next(): number }, order?: string }} [opts]
 * @returns {object[]} members in the order they answer
 */
export function chooseSpeakers(project, session, { input = '', fromPlayer = false, rng, order } = {}) {
  const g = groupOf(session);
  const how = order || g.order;
  const all = groupMembers(project, session);
  const live = all.filter((m) => !m.muted);
  if (!live.length || how === 'manual') return [];
  const last = lastSpeakerId(session);
  const banned = !fromPlayer && !g.selfReply && last ? last : null;
  const pool = live.filter((m) => m.id !== banned);
  if (!pool.length) return g.selfReply ? [live[0]] : [];
  const one = (list) => (fromPlayer ? list : list.slice(0, 1));
  if (how === 'list') {
    if (fromPlayer) return live;
    const i = live.findIndex((m) => m.id === last);
    const next = live[(i + 1) % live.length];
    return next.id === banned ? (pool[0] ? [pool[0]] : []) : [next];
  }
  if (how === 'random') return [pool[Math.floor(rngNext(rng) * pool.length) % pool.length]];
  // natural (and the director's fallback)
  const named = addressedMembers(pool, input);
  if (named.length) return one(named);
  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rngNext(rng) * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const rolled = shuffled.filter((m) => m.talk / 100 >= rngNext(rng) && m.talk > 0);
  if (rolled.length) return one(rolled);
  const chatty = pool.filter((m) => m.talk > 0);
  const from = chatty.length ? chatty : pool;
  return [from[Math.floor(rngNext(rng) * from.length) % from.length]];
}

/**
 * Read the director's answer: a member name (whole word, the latest named wins ties by order of
 * the answer) or PLAYER. -> { speaker, wait } or null when the answer names nobody.
 * @param {object[]} members
 * @param {string} answer
 * @returns {{ speaker: object|null, wait: boolean }|null}
 */
export function readDirector(members, answer) {
  const a = str(answer);
  if (!a) return null;
  const named = addressedMembers(members, a);
  if (named.length) return { speaker: named[0], wait: false };
  if (/\bplayer\b|\buser\b|\bwait/i.test(a)) return { speaker: null, wait: true };
  return null;
}

/**
 * Director: one cheap model call (play.director) names who speaks next or says the scene waits for
 * the player. Any failure or an answer naming nobody falls back to natural order. Never rejects
 * except on an abort.
 * @param {object} ctx
 * @param {object} project
 * @param {object} session
 * @param {{ input?: string, fromPlayer?: boolean, rng?: object, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ speakers: object[], wait: boolean, fallback: boolean, error?: Error }>}
 */
export async function directorPick(ctx, project, session, { input = '', fromPlayer = false, rng, signal } = {}) {
  const members = groupMembers(project, session).filter((m) => !m.muted);
  const fallback = (error) => ({ speakers: chooseSpeakers(project, session, { input, fromPlayer, rng, order: 'natural' }).slice(0, 1), wait: false, fallback: true, error });
  if (!members.length) return { speakers: [], wait: true, fallback: false };
  const lastId = lastSpeakerId(session);
  const last = lastId ? (members.find((m) => m.id === lastId) || { name: lastId === NARRATOR_ID ? NARRATOR_NAME : '' }).name : playerName(project, session);
  try {
    const r = await ctx.run('play.director', {
      project, session, signal,
      vars: { members: members.map((m) => m.name).join(', '), last: last || 'nobody yet', recent: transcript(project, session, Math.max(0, session.messages.length - 10)) || '(nothing yet)' }
    });
    const pick = readDirector(members, r.text);
    if (!pick) return fallback(null);
    if (pick.wait) return { speakers: [], wait: true, fallback: false };
    const g = groupOf(session);
    if (!fromPlayer && !g.selfReply && pick.speaker.id === lastId) return fallback(null);
    return { speakers: [pick.speaker], wait: false, fallback: false };
  } catch (err) {
    if (err && err.code === 'aborted') throw err;
    return fallback(err);
  }
}

/**
 * Stop strings that end a reply where another speaker would begin: "\nName:" for the player and
 * every other member (the most recent speakers first), at most MAX_STOPS, merged after `base`.
 * @param {object} project
 * @param {object} session
 * @param {string} speakerId
 * @param {{ base?: string[] }} [opts]
 * @returns {string[]}
 */
export function stopStrings(project, session, speakerId, { base = [] } = {}) {
  const names = [playerName(project, session)];
  const recent = [];
  for (let i = (session.messages || []).length - 1; i >= 0 && recent.length < 8; i--) {
    const m = session.messages[i];
    if (m.role === 'character' && m.charId && m.charId !== speakerId && !recent.includes(m.charId)) recent.push(m.charId);
  }
  const others = groupMembers(project, session).filter((m) => m.id !== speakerId && !m.narrator)
    .sort((a, b) => (recent.indexOf(a.id) < 0 ? 99 : recent.indexOf(a.id)) - (recent.indexOf(b.id) < 0 ? 99 : recent.indexOf(b.id)));
  for (const m of others) names.push(m.name);
  const out = [...(Array.isArray(base) ? base.filter((s) => typeof s === 'string' && s) : [])];
  for (const n of names) {
    const s = `\n${str(n)}:`;
    if (str(n) && str(n).toLowerCase() !== 'you' && !out.includes(s)) out.push(s);
  }
  return out.slice(0, MAX_STOPS);
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const labelRe = (name) => new RegExp(`^[ \\t]*(?:\\*{1,2}${esc(name)}\\s*:\\*{1,2}|\\**${esc(name)}\\**\\s*:)[ \\t]*`, 'im');

/**
 * Keep a reply to its speaker: a leading "Name:" label of the speaker is removed; the text is cut
 * where a line starts with another speaker's label ("Tom:", "**Tom:**"). A reply that opens with
 * someone else's label loses that label and keeps only that first speech.
 * @param {string} text
 * @param {string} speaker
 * @param {string[]} others names of the player and the other members
 * @returns {string}
 */
export function trimToSpeaker(text, speaker, others = []) {
  let t = String(text || '');
  const ownLabel = str(speaker)
    ? new RegExp(`^\\s*(?:\\*{1,2}${esc(str(speaker))}\\s*:\\*{1,2}|\\**${esc(str(speaker))}\\**\\s*:)\\s*`, 'i')
    : null;
  if (ownLabel) t = t.replace(ownLabel, '');
  const names = others.map(str).filter((n) => n && n.toLowerCase() !== str(speaker).toLowerCase());
  const cutAt = (s) => {
    let at = -1;
    for (const n of [...names, str(speaker)].filter(Boolean)) {
      const re = labelRe(n);
      const m = re.exec(s);
      if (m && (at < 0 || m.index < at)) at = m.index;
    }
    return at;
  };
  let at = -1;
  for (const n of names) {
    const m = labelRe(n).exec(t);
    if (m && (at < 0 || m.index < at)) at = m.index;
  }
  if (at === 0) {
    // Opens as someone else: drop that line (it is not the speaker's) and keep what follows up to
    // the next label; when nothing follows, keep that speech without its label.
    const m = names.map((n) => labelRe(n).exec(t)).filter((x) => x && x.index === 0)[0];
    const rest = t.slice(m[0].length);
    const nl = rest.indexOf('\n');
    let after = nl >= 0 ? rest.slice(nl + 1) : '';
    // The speaker's own label on the next line is not a cut point: it opens their real line.
    if (ownLabel) after = after.replace(ownLabel, '');
    const next = cutAt(after);
    const own = (next >= 0 ? after.slice(0, next) : after).trim();
    if (own) return own;
    const stop = cutAt(rest);
    return (stop >= 0 ? rest.slice(0, stop) : rest).trim();
  }
  if (at > 0) t = t.slice(0, at);
  return t.trim();
}

/**
 * Names a speaker's reply must not speak for: the player and every other member.
 * @param {object} project
 * @param {object} session
 * @param {string} speakerId
 * @returns {string[]}
 */
export function otherNames(project, session, speakerId) {
  return [playerName(project, session), ...groupMembers(project, session).filter((m) => m.id !== speakerId && !m.narrator).map((m) => m.name)]
    .filter((n) => str(n) && str(n).toLowerCase() !== 'you');
}

/**
 * Plain text of the newest message (for natural order's "who was named").
 * @param {object} session
 * @returns {string}
 */
export function lastText(session) {
  const msgs = (session && session.messages) || [];
  return msgs.length ? msgText(msgs[msgs.length - 1]) : '';
}

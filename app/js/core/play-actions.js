// Message and chat actions on the data model, no model calls: edit as a new version, delete one or
// from here on, swipe anywhere, hide from the model, mark later messages as written before an
// earlier one changed, branch and checkpoint (never destructive), duplicate, pin, chats by member,
// search, and the bounded "why this reply" report store. SPEC 6.20. DOM-free.

import { newSession, newMsg, msgText, getEntry } from './schema.js';
import { uid, nowIso, deepClone, estimateTokens } from './util.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const idx = (session, msgId) => ((session && session.messages) || []).findIndex((m) => m.id === msgId);

/** Thrown by the actions. code: 'not_found' | 'bad_message'. */
export class ChatError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChatError';
    this.code = code;
  }
}

function must(session, msgId) {
  const i = idx(session, msgId);
  if (i < 0) throw new ChatError('not_found', 'That message no longer exists');
  return i;
}

const touched = (session) => { session.updatedAt = nowIso(); };

/**
 * Mark every message after `msgId` as written before that message changed (`stale: true`). The
 * marks go when the user clears them (`clearStale`).
 * @param {object} session
 * @param {string} msgId
 * @returns {number} how many were marked
 */
export function markStaleAfter(session, msgId) {
  const i = idx(session, msgId);
  if (i < 0) return 0;
  let n = 0;
  for (const m of session.messages.slice(i + 1)) {
    if (m.role === 'system') continue;
    if (!m.stale) n++;
    m.stale = true;
  }
  return n;
}

/**
 * Remove the "written before this changed" marks (all, or one message's).
 * @param {object} session
 * @param {string} [msgId]
 */
export function clearStale(session, msgId) {
  for (const m of (session && session.messages) || []) if (!msgId || m.id === msgId) delete m.stale;
}

/**
 * Edit a message: the new text becomes a new version (the earlier text stays one swipe away) and
 * the active one. Same text: nothing changes. Later messages are marked stale when the message is
 * not the last one.
 * @param {object} session
 * @param {string} msgId
 * @param {string} text
 * @returns {boolean} changed
 */
export function editMessage(session, msgId, text) {
  const i = must(session, msgId);
  const m = session.messages[i];
  const t = String(text ?? '');
  if (t === msgText(m)) return false;
  m.versions.push({ text: t, ts: nowIso(), model: '', edited: true });
  m.active = m.versions.length - 1;
  if (i < session.messages.length - 1) markStaleAfter(session, msgId);
  touched(session);
  return true;
}

/**
 * Show another version of a message (any message). `to`: an index, or 'next' / 'prev'. Swiping a
 * message that is not the last marks the later ones stale.
 * @param {object} session
 * @param {string} msgId
 * @param {number|'next'|'prev'} to
 * @returns {number} the active index after the swipe
 */
export function swipeMessage(session, msgId, to) {
  const i = must(session, msgId);
  const m = session.messages[i];
  const n = m.versions.length;
  let want = to === 'next' ? m.active + 1 : to === 'prev' ? m.active - 1 : Math.floor(Number(to));
  if (!Number.isFinite(want)) want = m.active;
  want = Math.max(0, Math.min(n - 1, want));
  if (want !== m.active) {
    m.active = want;
    if (i < session.messages.length - 1) markStaleAfter(session, msgId);
    touched(session);
  }
  return m.active;
}

/**
 * Delete one message; everything after it stays. Keeps `summarizedUpTo` pointing at the same
 * messages (a message before the fold moves the fold back by one).
 * @param {object} session
 * @param {string} msgId
 * @returns {boolean}
 */
export function deleteMessage(session, msgId) {
  const i = idx(session, msgId);
  if (i < 0) return false;
  session.messages.splice(i, 1);
  const upto = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  if (i < upto) session.summarizedUpTo = upto - 1;
  session.summarizedUpTo = Math.min(Math.max(0, Number(session.summarizedUpTo) || 0), session.messages.length);
  touched(session);
  return true;
}

/**
 * Delete a message and everything after it. Keeps `summarizedUpTo` inside the new length.
 * @param {object} session
 * @param {string} msgId
 * @returns {number} how many messages were removed (0 when the id is unknown)
 */
export function deleteFrom(session, msgId) {
  const msgs = (session && session.messages) || [];
  const i = msgs.findIndex((m) => m.id === msgId);
  if (i < 0) return 0;
  const removed = msgs.length - i;
  msgs.splice(i);
  session.summarizedUpTo = Math.min(Math.max(0, Number(session.summarizedUpTo) || 0), msgs.length);
  for (const cp of session.checkpoints || []) if (!msgs.some((m) => m.id === cp.msgId)) cp.gone = true;
  touched(session);
  return removed;
}

/**
 * Hide messages from the model (they stay on screen, dimmed) or show them again.
 * @param {object} session
 * @param {string[]|string} msgIds
 * @param {boolean} [hidden=true]
 * @returns {number} how many changed
 */
export function setHidden(session, msgIds, hidden = true) {
  const ids = new Set(Array.isArray(msgIds) ? msgIds : [msgIds]);
  let n = 0;
  for (const m of (session && session.messages) || []) {
    if (!ids.has(m.id)) continue;
    if (!!m.hidden !== !!hidden) n++;
    if (hidden) m.hidden = true; else delete m.hidden;
  }
  if (n) touched(session);
  return n;
}

/**
 * Ids of the last `n` messages (for "/hide n").
 * @param {object} session
 * @param {number} [n=1]
 * @returns {string[]}
 */
export function lastIds(session, n = 1) {
  const msgs = (session && session.messages) || [];
  return msgs.slice(Math.max(0, msgs.length - Math.max(1, Math.floor(Number(n) || 1)))).map((m) => m.id);
}

function copyMsg(m) {
  const c = deepClone(m);
  c.id = '';
  delete c.stale;
  return newMsg(c.role, '', c);
}

/**
 * Branch: a new chat with the messages up to and including `msgId` (copies with new ids), linked
 * to its parent (`parentId`, `branchMsgId`) and added to the project right after it. The summary is
 * kept only when the cut is after everything it folded in; lore timers and chat variables are copied.
 * The original chat is never changed.
 * @param {object} project
 * @param {object} session
 * @param {string} msgId
 * @param {{ title?: string, activate?: boolean }} [opts]
 * @returns {object} the new Session
 */
export function branchSession(project, session, msgId, { title, activate = true } = {}) {
  const i = must(session, msgId);
  const keep = session.messages.slice(0, i + 1);
  const upto = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  const foldKept = upto <= keep.length;
  const src = deepClone({ ...session, messages: [] });
  for (const k of ['id', 'checkpoints', 'pinned', 'temp', 'createdAt', 'updatedAt']) delete src[k];
  const s = newSession({
    ...src,
    title: str(title) || `${session.title || 'Chat'} (branch)`,
    messages: keep.map(copyMsg),
    summary: foldKept ? session.summary : '',
    summarizedUpTo: foldKept ? upto : 0,
    parentId: session.id,
    branchMsgId: msgId
  });
  const list = project.play.sessions;
  const at = list.indexOf(session);
  if (at >= 0) list.splice(at + 1, 0, s); else list.push(s);
  if (activate) project.play.activeSessionId = s.id;
  return s;
}

/**
 * Name a point of the chat. -> the checkpoint `{ id, name, msgId, createdAt }`.
 * @param {object} session
 * @param {string} msgId
 * @param {string} name
 * @returns {object}
 */
export function addCheckpoint(session, msgId, name) {
  const i = must(session, msgId);
  const cp = { id: uid('cp_'), name: str(name) || `Checkpoint ${(session.checkpoints || []).length + 1}`, msgId: session.messages[i].id, createdAt: nowIso() };
  if (!Array.isArray(session.checkpoints)) session.checkpoints = [];
  session.checkpoints.push(cp);
  touched(session);
  return cp;
}

/**
 * Remove a checkpoint (the messages stay).
 * @param {object} session
 * @param {string} cpId
 * @returns {boolean}
 */
export function removeCheckpoint(session, cpId) {
  const before = (session.checkpoints || []).length;
  session.checkpoints = (session.checkpoints || []).filter((c) => c.id !== cpId);
  if (!session.checkpoints.length) delete session.checkpoints;
  return before !== (session.checkpoints || []).length;
}

/**
 * Go back to a checkpoint: a branch from its message, titled after it. Nothing is destroyed.
 * @param {object} project
 * @param {object} session
 * @param {string} cpId
 * @returns {object} the new Session
 */
export function jumpToCheckpoint(project, session, cpId) {
  const cp = (session.checkpoints || []).find((c) => c.id === cpId);
  if (!cp || idx(session, cp.msgId) < 0) throw new ChatError('not_found', 'That point of the chat no longer exists');
  return branchSession(project, session, cp.msgId, { title: `${session.title || 'Chat'}: ${cp.name}` });
}

/**
 * A full copy of a chat (new ids), added after it.
 * @param {object} project
 * @param {object} session
 * @returns {object} the new Session
 */
export function duplicateSession(project, session) {
  const last = session.messages[session.messages.length - 1];
  if (!last) {
    const src = deepClone(session);
    delete src.id;
    const s = newSession({ ...src, title: `${session.title || 'Chat'} (copy)` });
    project.play.sessions.splice(project.play.sessions.indexOf(session) + 1, 0, s);
    return s;
  }
  const s = branchSession(project, session, last.id, { title: `${session.title || 'Chat'} (copy)`, activate: false });
  delete s.parentId;
  delete s.branchMsgId;
  s.checkpoints = (session.checkpoints || []).map((c) => ({ ...c, id: uid('cp_'), msgId: s.messages[idx(session, c.msgId)] ? s.messages[idx(session, c.msgId)].id : c.msgId }));
  if (!s.checkpoints.length) delete s.checkpoints;
  return s;
}

/**
 * Remove a chat. Its branches stay and lose the link (they become chats of their own).
 * @param {object} project
 * @param {object} session
 * @returns {boolean}
 */
export function removeSession(project, session) {
  const before = project.play.sessions.length;
  project.play.sessions = project.play.sessions.filter((s) => s !== session);
  for (const s of project.play.sessions) if (s.parentId === session.id) { delete s.parentId; delete s.branchMsgId; }
  if (project.play.activeSessionId === session.id) {
    const last = project.play.sessions[project.play.sessions.length - 1];
    project.play.activeSessionId = last ? last.id : null;
  }
  return before !== project.play.sessions.length;
}

/**
 * Who a chat is with, as a stable key and a label: the members' ids (sorted) -> "with:<ids>",
 * or "adventure" for a narrator-run adventure without a cast.
 * @param {object} project
 * @param {object} session
 * @returns {{ key: string, label: string, ids: string[] }}
 */
export function chatGroupKey(project, session) {
  const ids = ((session && session.castIds) || []).filter((id) => getEntry(project, id));
  if (!ids.length) return { key: session && session.mode === 'chat' ? 'nobody' : 'adventure', label: session && session.mode === 'chat' ? 'Nobody yet' : 'Adventures', ids: [] };
  const sorted = [...ids].sort();
  const names = ids.map((id) => getEntry(project, id).name);
  return { key: `with:${sorted.join(',')}`, label: names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', '), ids };
}

/**
 * Chats organised by who is in them: one group per member set, pinned chats first, then newest.
 * Branches are listed right under their parent (`depth` 1+). A temporary chat is left out.
 * @param {object} project
 * @param {{ charId?: string, query?: string }} [opts] only chats with this character / matching the search
 * @returns {{ key: string, label: string, ids: string[], sessions: { session: object, depth: number }[] }[]}
 */
export function chatsByMember(project, { charId, query } = {}) {
  let list = ((project.play && project.play.sessions) || []).filter((s) => !s.temp);
  if (charId) list = list.filter((s) => (s.castIds || []).includes(charId) || s.playerId === charId);
  if (str(query)) {
    const hits = new Set(searchChats(project, query).map((h) => h.session));
    list = list.filter((s) => hits.has(s));
  }
  const time = (s) => Date.parse(s.updatedAt || s.createdAt || 0) || 0;
  const byId = new Map(list.map((s) => [s.id, s]));
  const groups = new Map();
  for (const s of list) {
    if (s.parentId && byId.has(s.parentId)) continue;
    const g = chatGroupKey(project, s);
    if (!groups.has(g.key)) groups.set(g.key, { ...g, sessions: [], newest: 0, pinned: false });
    const grp = groups.get(g.key);
    grp.sessions.push(s);
    grp.newest = Math.max(grp.newest, time(s));
    grp.pinned = grp.pinned || !!s.pinned;
  }
  const childrenOf = (s, depth, out, seen) => {
    for (const c of list.filter((x) => x.parentId === s.id).sort((a, b) => time(b) - time(a))) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ session: c, depth });
      childrenOf(c, depth + 1, out, seen);
    }
  };
  return [...groups.values()]
    .sort((a, b) => (b.pinned - a.pinned) || b.newest - a.newest)
    .map((g) => {
      const out = [];
      const seen = new Set();
      for (const s of g.sessions.sort((a, b) => (!!b.pinned - !!a.pinned) || time(b) - time(a))) {
        seen.add(s.id);
        out.push({ session: s, depth: 0 });
        childrenOf(s, 1, out, seen);
      }
      return { key: g.key, label: g.label, ids: g.ids, sessions: out };
    });
}

/**
 * Search across chats: title and message text (every version), case-insensitive, every word must
 * appear. -> hits with the first matching snippet, newest chat first.
 * @param {object} project
 * @param {string} query
 * @param {{ max?: number }} [opts]
 * @returns {{ session: object, msgId: string|null, snippet: string }[]}
 */
export function searchChats(project, query, { max = 50 } = {}) {
  const words = str(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (t) => { const l = String(t || '').toLowerCase(); return words.every((w) => l.includes(w)); };
  const out = [];
  const sessions = ((project.play && project.play.sessions) || []).filter((s) => !s.temp);
  for (const s of [...sessions].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))) {
    if (has(s.title)) { out.push({ session: s, msgId: null, snippet: s.title || '' }); continue; }
    const all = (s.messages || []).map((m) => ({ m, t: (m.versions || []).map((v) => v.text).join('\n') }));
    const whole = `${s.title || ''}\n${all.map((x) => x.t).join('\n')}`;
    if (!has(whole)) continue;
    const hit = all.find((x) => words.some((w) => x.t.toLowerCase().includes(w)));
    const t = hit ? hit.t.replace(/\s+/g, ' ') : '';
    const at = Math.max(0, t.toLowerCase().indexOf(words[0]) - 40);
    out.push({ session: s, msgId: hit ? hit.m.id : null, snippet: `${at ? '…' : ''}${t.slice(at, at + 120)}${t.length > at + 120 ? '…' : ''}` });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Keep a temporary chat: it joins the saved chats.
 * @param {object} project
 * @param {object} session
 */
export function keepTemporary(project, session) {
  delete session.temp;
  if (!project.play.sessions.includes(session)) project.play.sessions.push(session);
  project.play.activeSessionId = session.id;
}

// ---- "why this reply": the context report of each reply, kept in memory only (a report carries
// the whole prompt, so it never goes into the project), newest REPORT_LIMIT replies.

/** How many reply reports are kept. */
export const REPORT_LIMIT = 40;
const reports = new Map();

/**
 * Keep the context report a reply was written from.
 * @param {string} msgId
 * @param {object} report
 */
export function keepReport(msgId, report) {
  if (!msgId || !report) return;
  reports.delete(msgId);
  reports.set(msgId, report);
  while (reports.size > REPORT_LIMIT) reports.delete(reports.keys().next().value);
}

/**
 * The report a reply was written from, or null when it is no longer kept (older replies, a reload).
 * @param {string} msgId
 * @returns {object|null}
 */
export function reportFor(msgId) {
  return reports.get(msgId) || null;
}

/**
 * The composer's token meter (0.5.0): an estimate for the text being typed, and what the latest
 * reply of this chat was written from (its prompt tokens and the budget it had), when that reply's
 * report is still kept. Reports live in memory only, so after a reload `prompt` is 0 until the next
 * reply.
 * @param {object|null} session
 * @param {string} [text] the input box
 * @returns {{ input: number, prompt: number, budget: number }}
 */
export function contextMeter(session, text = '') {
  const out = { input: estimateTokens(text), prompt: 0, budget: 0 };
  const msgs = session && Array.isArray(session.messages) ? session.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const r = reports.get(msgs[i].id);
    if (!r || !r.tokens) continue;
    out.prompt = Number(r.tokens.total) || 0;
    out.budget = Number(r.budget) || 0;
    break;
  }
  return out;
}

/**
 * When a message version was written, short for the message head: "14:32" today, "Dec 3, 14:32"
 * this year, "Dec 3 2025, 14:32" before; '' for a missing or unreadable time.
 * @param {string} iso
 * @param {Date} [now]
 * @returns {string}
 */
export function messageTime(iso, now = new Date()) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const two = (n) => String(n).padStart(2, '0');
  const clock = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return clock;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  return d.getFullYear() === now.getFullYear() ? `${month} ${d.getDate()}, ${clock}` : `${month} ${d.getDate()} ${d.getFullYear()}, ${clock}`;
}

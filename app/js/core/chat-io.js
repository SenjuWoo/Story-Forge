// Chat files in and out: SillyTavern chat JSONL (single and group chats, swipes, hidden messages and
// the note for the chat kept), readable text and Markdown. SPEC 6.20. DOM-free.
//
// SillyTavern's format: line 1 is a header { user_name, character_name, create_date, chat_metadata }
// (chat_metadata holds the author's note as note_prompt / note_interval / note_position (0 = in the
// prompt, 1 = in the chat at a depth) / note_depth / note_role (0 system, 1 user, 2 assistant)); every
// other line is a message { name, is_user, is_system, send_date, mes, swipes, swipe_id, swipe_info,
// extra }. A hidden message has is_system true; narration has extra.type 'narrator'. Story Forge's
// own fields ride along in extra.storyforge and chat_metadata.storyforge, which SillyTavern keeps.

import { newSession, newMsg, msgText, getEntry, findEntryByName, REASONING_KEEP } from './schema.js';
import { nowIso } from './util.js';
import { playerName } from './prompt-render.js';
import { noteOf } from './play-note.js';

const str = (v) => (v === null || v === undefined ? '' : String(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ROLE_CODE = { system: 0, user: 1, assistant: 2 };
const CODE_ROLE = ['system', 'user', 'assistant'];

/** Thrown by importers. code: 'bad_file' | 'empty'. */
export class ChatFileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChatFileError';
    this.code = code;
  }
}

function nameOf(project, session, m) {
  if (m.role === 'player') return str(m.name).trim() || playerName(project, session);
  if (m.role === 'character') return (m.charId && (getEntry(project, m.charId) || {}).name) || str(m.name).trim() || 'Character';
  return 'Narrator';
}

function dateOf(m) {
  const v = m.versions && m.versions[m.active];
  return (v && v.ts) || (m.versions && m.versions[0] && m.versions[0].ts) || nowIso();
}

/**
 * A chat as SillyTavern JSONL. Every version is a swipe; hidden messages are `is_system: true`;
 * the note goes into `chat_metadata`.
 * @param {object} project
 * @param {object} session
 * @returns {string}
 */
export function toSillyTavernJsonl(project, session) {
  const members = (session.castIds || []).map((id) => getEntry(project, id)).filter(Boolean);
  const group = members.length > 1;
  const n = noteOf(session);
  const header = {
    user_name: playerName(project, session),
    character_name: group ? 'unused' : (members[0] ? members[0].name : 'Narrator'),
    create_date: session.createdAt || nowIso(),
    chat_metadata: {
      note_prompt: n.text, note_interval: n.interval, note_position: n.position === 'instructions' ? 0 : 1, note_depth: n.depth, note_role: ROLE_CODE[n.role] ?? 0,
      storyforge: {
        title: session.title || '', mode: session.mode, members: members.map((e) => e.name), group: isObj(session.group) ? session.group : undefined,
        scenario: session.scenario || undefined, summary: session.summary || undefined, summarizedUpTo: session.summarizedUpTo || undefined,
        continuity: session.continuity || undefined, persona: session.persona || undefined
      }
    }
  };
  const lines = [JSON.stringify(header)];
  for (const m of session.messages || []) {
    const swipes = (m.versions || []).map((v) => str(v.text));
    const sf = { role: m.role };
    for (const k of ['inputMode', 'charId', 'expression', 'assetId', 'stale']) if (m[k] !== undefined && m[k] !== null && m[k] !== false) sf[k] = m[k];
    const extra = { storyforge: sf };
    if (m.role === 'narrator' || m.role === 'system') extra.type = 'narrator';
    const v = m.versions[m.active] || {};
    if (v.model) extra.model = v.model;
    if (v.reasoning) extra.reasoning = v.reasoning; // SillyTavern keeps the model's thinking here too
    const line = {
      name: nameOf(project, session, m),
      is_user: m.role === 'player',
      is_system: !!m.hidden,
      send_date: dateOf(m),
      mes: msgText(m),
      extra
    };
    if (m.role !== 'player' || swipes.length > 1) {
      line.swipes = swipes;
      line.swipe_id = m.active;
      line.swipe_info = (m.versions || []).map((x) => ({
        send_date: x.ts || dateOf(m), extra: { ...(x.model ? { model: x.model } : {}), ...(x.reasoning ? { reasoning: x.reasoning } : {}) }
      }));
    }
    lines.push(JSON.stringify(line));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Read SillyTavern JSONL into a new chat (not added to the project). Names that match a codex
 * character (name or alias) become members with their messages linked; other names stay plain
 * names on their messages. Swipes become versions, hidden messages stay hidden, the note is kept.
 * @param {object} project
 * @param {string} text
 * @param {{ title?: string }} [opts]
 * @returns {{ session: object, members: string[], unknownNames: string[] }}
 */
export function fromSillyTavernJsonl(project, text, { title } = {}) {
  const rows = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    try { rows.push(JSON.parse(l)); } catch { throw new ChatFileError('bad_file', 'This is not a SillyTavern chat file: a line is not JSON.'); }
  }
  if (!rows.length) throw new ChatFileError('empty', 'The chat file is empty.');
  const header = rows[0] && !('mes' in rows[0]) ? rows.shift() : {};
  if (!rows.every((r) => isObj(r) && 'mes' in r)) throw new ChatFileError('bad_file', 'This is not a SillyTavern chat file: a message has no text.');
  const meta = isObj(header.chat_metadata) ? header.chat_metadata : {};
  const sf = isObj(meta.storyforge) ? meta.storyforge : {};
  const castIds = [];
  const unknown = [];
  const userNames = new Set(rows.filter((r) => r.is_user).map((r) => str(r.name)));
  const messages = rows.map((r) => {
    const own = isObj(r.extra) && isObj(r.extra.storyforge) ? r.extra.storyforge : {};
    const narration = isObj(r.extra) && r.extra.type === 'narrator';
    const swipes = Array.isArray(r.swipes) && r.swipes.length ? r.swipes.map(str) : [str(r.mes)];
    const infos = Array.isArray(r.swipe_info) ? r.swipe_info : [];
    const ts = (i) => str((infos[i] && infos[i].send_date) || r.send_date) || nowIso();
    const model = (i) => str((infos[i] && infos[i].extra && infos[i].extra.model) || (i === Number(r.swipe_id) && r.extra && r.extra.model) || '');
    let active = Number.isInteger(Number(r.swipe_id)) ? Number(r.swipe_id) : swipes.indexOf(str(r.mes));
    if (!(active >= 0 && active < swipes.length)) active = 0;
    // The model's thinking: per swipe in swipe_info, the shown one also in extra.reasoning.
    const thought = (i) => str((infos[i] && isObj(infos[i].extra) && infos[i].extra.reasoning) || (i === active && isObj(r.extra) && r.extra.reasoning) || '').slice(0, REASONING_KEEP);
    const versions = swipes.map((t, i) => (thought(i) ? { text: t, ts: ts(i), model: model(i), reasoning: thought(i) } : { text: t, ts: ts(i), model: model(i) }));
    if (!Array.isArray(r.swipes) && versions[0]) versions[0].text = str(r.mes);
    let msg;
    if (r.is_user) {
      msg = newMsg('player', '', { versions, active, inputMode: own.inputMode || 'story' });
    } else if (narration) {
      msg = newMsg(own.role === 'system' ? 'system' : 'narrator', '', { versions, active });
    } else {
      const name = str(r.name).trim();
      const e = (own.charId && getEntry(project, own.charId)) || findEntryByName(project, name);
      const ch = e && e.type === 'character' ? e : null;
      if (ch && !castIds.includes(ch.id)) castIds.push(ch.id);
      if (!ch && name && !unknown.includes(name)) unknown.push(name);
      msg = newMsg('character', '', { versions, active, charId: ch ? ch.id : null });
      if (!ch) msg.name = name || 'Character';
    }
    if (r.is_system && !narration) msg.hidden = true;
    else if (r.is_system && narration) msg.hidden = true;
    if (own.expression) msg.expression = own.expression;
    if (own.assetId) msg.assetId = own.assetId;
    if (own.stale) msg.stale = true;
    return msg;
  });
  const userName = str(header.user_name).trim() && str(header.user_name) !== 'unused' ? str(header.user_name).trim() : [...userNames][0] || 'You';
  const names = castIds.map((id) => getEntry(project, id).name);
  const players = (project.codex || []).filter((e) => e.type === 'character' && e.name === userName && !castIds.includes(e.id));
  const session = newSession({
    title: str(title).trim() || str(sf.title).trim() || (names.length ? names.join(', ') : (header.character_name && header.character_name !== 'unused' ? header.character_name : 'Imported chat')),
    mode: sf.mode === 'adventure' ? 'adventure' : 'chat',
    castIds,
    playerId: players[0] ? players[0].id : null,
    persona: players[0] ? undefined : (isObj(sf.persona) ? sf.persona : { name: userName, description: '' }),
    messages,
    scenario: str(sf.scenario),
    summary: str(sf.summary),
    summarizedUpTo: Math.min(messages.length, Math.max(0, Math.floor(Number(sf.summarizedUpTo) || 0))),
    continuity: str(sf.continuity)
  });
  if (isObj(sf.group)) session.group = sf.group;
  if (str(meta.note_prompt).trim()) {
    session.note = {
      text: str(meta.note_prompt),
      position: Number(meta.note_position) === 0 || Number(meta.note_position) === 2 ? 'instructions' : 'depth',
      depth: Math.max(0, Math.floor(Number(meta.note_depth ?? 4) || 0)),
      interval: Math.max(0, Math.floor(Number(meta.note_interval ?? 1))),
      role: CODE_ROLE[Number(meta.note_role)] || 'system'
    };
    if (!Number.isFinite(session.note.interval)) session.note.interval = 1;
  }
  return { session, members: names, unknownNames: unknown };
}

/**
 * Import a SillyTavern chat file into the project and make it the active chat.
 * @param {object} project
 * @param {string} text
 * @param {{ title?: string }} [opts]
 * @returns {{ session: object, members: string[], unknownNames: string[] }}
 */
export function importChatFile(project, text, opts = {}) {
  const out = fromSillyTavernJsonl(project, text, opts);
  project.play.sessions.push(out.session);
  project.play.activeSessionId = out.session.id;
  return out;
}

function lineFor(project, session, m, md) {
  const t = msgText(m).trim();
  if (!t) return '';
  const hidden = m.hidden ? (md ? ' _(hidden from the model)_' : ' (hidden from the model)') : '';
  if (m.role === 'narrator' || m.role === 'system' || (m.role === 'player' && m.inputMode === 'story')) return md ? `${m.role === 'system' ? `_[${t}]_` : t}${hidden}` : `${m.role === 'system' ? `[${t}]` : t}${hidden}`;
  const who = nameOf(project, session, m);
  const said = m.role === 'player' && m.inputMode === 'say' ? `“${t.replace(/^["“]|["”]$/g, '')}”` : t;
  return md ? `**${who}:** ${said}${hidden}` : `${who}: ${said}${hidden}`;
}

/**
 * A chat as readable text ("Name: text" paragraphs, narration as written; the shown version of
 * each message).
 * @param {object} project
 * @param {object} session
 * @returns {string}
 */
export function chatToText(project, session) {
  const body = (session.messages || []).map((m) => lineFor(project, session, m, false)).filter(Boolean).join('\n\n');
  return `${session.title || 'Chat'}\n\n${body}\n`;
}

/**
 * A chat as Markdown (title heading, bold names, narration as plain paragraphs).
 * @param {object} project
 * @param {object} session
 * @returns {string}
 */
export function chatToMarkdown(project, session) {
  const members = (session.castIds || []).map((id) => getEntry(project, id)).filter(Boolean).map((e) => e.name);
  const head = [`# ${session.title || 'Chat'}`, members.length ? `_With ${members.join(', ')}; you are ${playerName(project, session)}._` : ''].filter(Boolean).join('\n\n');
  const body = (session.messages || []).map((m) => lineFor(project, session, m, true)).filter(Boolean).join('\n\n');
  return `${head}\n\n${body}\n`;
}

/**
 * A file name for a chat export ("Title.jsonl" without characters file systems refuse).
 * @param {object} session
 * @param {'jsonl'|'txt'|'md'} ext
 * @returns {string}
 */
export function chatFileName(session, ext) {
  const base = str(session && session.title).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chat';
  return `${base}.${ext}`;
}

// Slash commands typed in the chat input and the quick-reply buttons above it. Commands are data
// (SLASH_COMMANDS in data/play.js) plus the handlers here: a handler changes the chat directly, or
// returns an `action` for the view to run with its streaming (continue, regenerate, imagine, a
// branch to open). Unknown commands say so and send nothing. SPEC 6.20. DOM-free.

import { newMsg, msgText, getEntry, findEntryByName } from './schema.js';
import { nowIso, deepClone, estimateTokens } from './util.js';
import { expandMacros } from './macros.js';
import { playerName } from './prompt-render.js';
import { lookOf } from './images-look.js';
import { SLASH_COMMANDS, QUICK_REPLIES, LOOK_NONE_OUTFIT } from '../data/index.js';
import { groupMembers, muteMember as muteIn, NARRATOR_ID, lastSpeakerId } from './play-group.js';
import { swipeMessage, setHidden, lastIds, branchSession, addCheckpoint, deleteMessage } from './play-actions.js';
import { setNote, applyPersona, playAs, findPersonaOrCharacter } from './play-note.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * Read "/name args" -> { name (lower case), args } or null when the text is not a command.
 * @param {string} text
 * @returns {{ name: string, args: string }|null}
 */
export function parseCommand(text) {
  const m = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(str(text));
  return m ? { name: m[1].toLowerCase(), args: str(m[2]) } : null;
}

/**
 * Autocomplete: the commands whose name starts with what is typed after "/" (only while the name
 * is being typed). [] when the text is not a command start.
 * @param {string} text
 * @returns {object[]} SLASH_COMMANDS entries
 */
export function commandSuggestions(text) {
  const m = /^\/([a-z-]*)$/i.exec(String(text || ''));
  if (!m) return [];
  const p = m[1].toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(p));
}

/** The help text: one line per command. */
export function commandHelp() {
  return SLASH_COMMANDS.map((c) => `/${c.name}${c.args ? ` ${c.args}` : ''}: ${c.help}`).join('\n');
}

// The candidate whose name (or first name) starts `args`, longest first -> { item, rest }.
function splitName(candidates, args) {
  const a = str(args);
  const lower = a.toLowerCase();
  const names = [];
  for (const c of candidates) {
    const full = str(c.name);
    if (!full) continue;
    names.push({ c, n: full });
    for (const al of (c.aliases || [])) if (str(al)) names.push({ c, n: str(al) });
    const firstName = full.split(/\s+/)[0];
    if (firstName !== full) names.push({ c, n: firstName });
  }
  names.sort((x, y) => y.n.length - x.n.length);
  for (const { c, n } of names) {
    const l = n.toLowerCase();
    if (lower === l || lower.startsWith(`${l} `)) return { item: c, rest: a.slice(n.length).trim() };
  }
  return null;
}

const characters = (project) => (project.codex || []).filter((e) => e.type === 'character' && e.enabled !== false);
const lastReply = (session) => [...(session.messages || [])].reverse().find((m) => m.role === 'character' || m.role === 'narrator') || null;
const ok = (message, extra = {}) => ({ ok: true, changed: true, message, ...extra });
const fail = (message) => ({ ok: false, changed: false, message });

/**
 * Parse "+2h", "+30m", "+1h30m" or "21:05" against the chat's time ("HH:MM", default 08:00).
 * -> "HH:MM" or null.
 * @param {string} arg
 * @param {string} [current]
 * @returns {string|null}
 */
export function parseTime(arg, current = '08:00') {
  const a = str(arg).toLowerCase();
  const cur = /^(\d{1,2}):(\d{2})$/.exec(str(current) || '08:00');
  const base = cur ? Number(cur[1]) * 60 + Number(cur[2]) : 480;
  const fmt = (min) => { const x = ((min % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
  const abs = /^(\d{1,2}):(\d{2})$/.exec(a);
  if (abs && Number(abs[1]) < 24 && Number(abs[2]) < 60) return fmt(Number(abs[1]) * 60 + Number(abs[2]));
  const rel = /^\+\s*(?:(\d+(?:\.\d+)?)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/.exec(a);
  if (rel && (rel[1] || rel[2])) return fmt(base + Math.round(Number(rel[1] || 0) * 60) + Number(rel[2] || 0));
  return null;
}

/**
 * Run a slash command against a chat. -> { ok, changed, message, action?, added?, session? }.
 * `action` is for the view: { type: 'continue' } | { type: 'regenerate', msgId } | { type: 'imagine',
 * text } | { type: 'open', sessionId }. `added` is a message the command put in the chat.
 * @param {object} project
 * @param {object} session
 * @param {string} text the whole input, starting with "/"
 * @param {{ rng?: Function|object, now?: Date }} [opts]
 * @returns {object}
 */
export function runCommand(project, session, text, { rng, now } = {}) {
  const cmd = parseCommand(text);
  if (!cmd) return fail('That is not a command. Commands start with /, for example /help.');
  const known = SLASH_COMMANDS.find((c) => c.name === cmd.name);
  if (!known) return fail(`Unknown command /${cmd.name}. Type /help for the list.`);
  const { args } = cmd;
  const touch = () => { session.updatedAt = nowIso(); };
  const push = (msg) => { session.messages.push(msg); touch(); return msg; };
  switch (cmd.name) {
    case 'help': return { ok: true, changed: false, message: commandHelp() };
    case 'continue': return { ok: true, changed: false, message: '', action: { type: 'continue' } };
    case 'regenerate': {
      const r = lastReply(session);
      return r ? { ok: true, changed: false, message: '', action: { type: 'regenerate', msgId: r.id } } : fail('There is no reply to write again yet.');
    }
    case 'swipe': {
      const r = lastReply(session);
      if (!r) return fail('There is no reply to swipe yet.');
      const dir = /^p/i.test(args) ? 'prev' : 'next';
      if (dir === 'next' && r.active >= r.versions.length - 1) return { ok: true, changed: false, message: '', action: { type: 'regenerate', msgId: r.id } };
      swipeMessage(session, r.id, dir);
      return ok(`Version ${r.active + 1} of ${r.versions.length}.`);
    }
    case 'fix':
    case 'rewrite': {
      const r = lastReply(session);
      return r ? { ok: true, changed: false, message: '', action: { type: cmd.name, msgId: r.id } } : fail(`There is no reply to ${cmd.name} yet.`);
    }
    case 'check': return { ok: true, changed: false, message: '', action: { type: 'check' } };
    case 'ooc': {
      if (!args) return fail('Write /ooc and your question.');
      return { ok: true, changed: false, message: '', action: { type: 'ooc', text: args } };
    }
    case 'call': {
      if (session.mode !== 'chat') return fail('A voice call is for chats.');
      const on = /^off\b/i.test(args) ? false : /^on\b/i.test(args) ? true : !session.call;
      session.call = on;
      touch();
      return ok(on ? 'Voice call on: replies are spoken words only. Turn on Read aloud to hear them.' : 'Voice call off.');
    }
    case 'sendas':
    case 'as': {
      const pool = [...groupMembers(project, session).filter((m) => m.entry).map((m) => m.entry), ...characters(project)];
      const hit = splitName(pool, args);
      if (!hit || !hit.rest) return fail('Write /as, a member\'s name, then what they say.');
      return ok(`${hit.item.name} says it.`, { added: push(newMsg('character', hit.rest, { charId: hit.item.id })) });
    }
    case 'sys': {
      if (!args) return fail('Write /sys and the narration.');
      return ok('Narration added.', { added: push(newMsg('narrator', args, { versions: [{ text: args, ts: nowIso(), model: '', manual: true }] })) });
    }
    case 'note': {
      setNote(session, { text: args });
      touch();
      return ok(args ? 'The note for this chat is set.' : 'The note for this chat is cleared.');
    }
    case 'hide': {
      if (args && !(Number(args) >= 1)) return fail('Use /hide or /hide 3 (the last three messages).');
      const n = Math.max(1, Math.floor(Number(args) || 1));
      const changed = setHidden(session, lastIds(session, n), true);
      return changed ? ok(`${changed === 1 ? 'The last message is' : `The last ${changed} messages are`} hidden from the model.`) : { ok: true, changed: false, message: 'Already hidden.' };
    }
    case 'unhide': {
      const all = /^all$/i.test(args);
      if (args && !all && !(Number(args) >= 1)) return fail('Use /unhide, /unhide 3 or /unhide all.');
      const hidden = (session.messages || []).filter((m) => m.hidden && !m.comment);
      if (!hidden.length) return { ok: true, changed: false, message: 'Nothing is hidden.' };
      const pick = all ? hidden : hidden.slice(-Math.max(1, Math.floor(Number(args) || 1)));
      const changed = setHidden(session, pick.map((m) => m.id), false);
      return ok(`${changed === 1 ? 'One message is' : `${changed} messages are`} shown to the model again.`);
    }
    case 'del': {
      if (args && !(Number(args) >= 1)) return fail('Use /del or /del 3 (the last three messages).');
      const ids = lastIds(session, Math.max(1, Math.floor(Number(args) || 1)));
      if (!ids.length) return fail('There is nothing to delete.');
      let n = 0;
      for (const id of ids) if (deleteMessage(session, id)) n++;
      return ok(n === 1 ? 'The last message is deleted.' : `The last ${n} messages are deleted.`);
    }
    case 'addswipe': {
      const r = lastReply(session);
      if (!r) return fail('There is no reply to add a version to yet.');
      if (!args) return fail('Write /addswipe and the text of your version.');
      r.versions.push({ text: args, ts: nowIso(), model: '', manual: true });
      r.active = r.versions.length - 1;
      touch();
      return ok(`Your version is ${r.active + 1} of ${r.versions.length}.`);
    }
    case 'delswipe': {
      const r = lastReply(session);
      if (!r) return fail('There is no reply yet.');
      if (r.versions.length < 2) return fail('That reply has only one version; delete the message instead (/del).');
      r.versions.splice(r.active, 1);
      r.active = Math.min(r.active, r.versions.length - 1);
      touch();
      return ok(`Version deleted. Showing ${r.active + 1} of ${r.versions.length}.`);
    }
    case 'impersonate': return { ok: true, changed: false, message: '', action: { type: 'impersonate' } };
    case 'comment': {
      if (!args) return fail('Write /comment and the note.');
      return ok('Comment added (the model never sees it).', { added: push(newMsg('system', args, { hidden: true, comment: true, versions: [{ text: args, ts: nowIso(), model: '', manual: true }] })) });
    }
    case 'renamechat': {
      if (!args) return fail('Write /renamechat and the new title.');
      session.title = args.slice(0, 120);
      touch();
      return ok(`Renamed to “${session.title}”.`);
    }
    case 'tokens': {
      const shown = (session.messages || []).filter((m) => !m.hidden);
      const words = shown.map((m) => msgText(m)).join('\n');
      const n = estimateTokens(words) + estimateTokens(String(session.summary || ''));
      return { ok: true, changed: false, message: `About ${n.toLocaleString('en-US')} tokens in ${shown.length} messages${session.summary ? ' plus the summary' : ''} (estimated; each model counts a little differently).` };
    }
    case 'branch': {
      const last = session.messages[session.messages.length - 1];
      if (!last) return fail('There is nothing to branch from yet.');
      const s = branchSession(project, session, last.id);
      return ok(`Branched into “${s.title}”.`, { action: { type: 'open', sessionId: s.id }, session: s });
    }
    case 'checkpoint': {
      const last = session.messages[session.messages.length - 1];
      if (!last) return fail('There is nothing to mark yet.');
      const cp = addCheckpoint(session, last.id, args);
      return ok(`Checkpoint “${cp.name}” set.`);
    }
    case 'persona': {
      const hit = findPersonaOrCharacter(project, args);
      if (!hit) return fail(args ? `No persona or character called “${args}”.` : 'Write /persona and a name.');
      if (hit.kind === 'persona') applyPersona(project, session, hit.item.id);
      else playAs(session, hit.item.id);
      touch();
      return ok(`You are ${hit.item.name} in this chat.`);
    }
    case 'member': {
      const m = /^(add|remove|mute|unmute)\s+(.+)$/i.exec(args);
      if (!m) return fail('Write /member add, remove, mute or unmute, then a name.');
      const verb = m[1].toLowerCase();
      if (verb === 'mute' || verb === 'unmute') {
        if (/^narrator$/i.test(str(m[2]))) { muteIn(session, NARRATOR_ID, verb === 'mute'); touch(); return ok(`The narrator is ${verb === 'mute' ? 'muted' : 'back'}.`); }
      }
      const hit = splitName(characters(project), m[2]);
      if (!hit) return fail(`No character called “${m[2]}”.`);
      const e = hit.item;
      if (verb === 'add') {
        if (e.id === session.playerId) return fail(`You are playing ${e.name}.`);
        if (!session.castIds.includes(e.id)) session.castIds.push(e.id);
        touch();
        return ok(`${e.name} joins the chat.`);
      }
      if (!session.castIds.includes(e.id)) return fail(`${e.name} is not in this chat.`);
      if (verb === 'remove') {
        session.castIds = session.castIds.filter((id) => id !== e.id);
        touch();
        return ok(`${e.name} leaves the chat.`);
      }
      muteIn(session, e.id, verb === 'mute');
      touch();
      return ok(verb === 'mute' ? `${e.name} is muted: they answer only when you tap them.` : `${e.name} answers again.`);
    }
    case 'go': {
      const places = (project.codex || []).filter((e) => e.type === 'location');
      const place = findEntryByName(project, args) && findEntryByName(project, args).type === 'location'
        ? findEntryByName(project, args)
        : places.find((p) => p.name.toLowerCase().startsWith(args.toLowerCase()) && args);
      if (!place) return fail(args ? `No place called “${args}” in the codex.` : 'Write /go and a place.');
      const from = session.locationId || null;
      session.locationId = place.id;
      touch();
      return ok(`Moved to ${place.name}.`, { moved: { from, to: place.id } });
    }
    case 'time': {
      const t = parseTime(args, session.time);
      if (!t) return fail('Write /time with a time (21:30) or how much passes (+2h, +30m).');
      session.time = t;
      return ok(`It is now ${t}.`, { added: push(newMsg('system', `It is now ${t}.`)) });
    }
    case 'roll': {
      const dice = args || '1d20';
      const env = { values: {}, rng, now, seed: session.id };
      const total = expandMacros(`{{roll::${dice}}}`, env);
      if (!/^-?\d+$/.test(total)) return fail(`“${dice}” is not a dice roll. Try /roll 2d6 or /roll 1d20+3.`);
      const line = `${playerName(project, session)} rolls ${dice}: ${total}.`;
      return ok(line, { added: push(newMsg('narrator', line, { versions: [{ text: line, ts: nowIso(), model: '', manual: true }] })) });
    }
    case 'imagine': {
      const last = session.messages[session.messages.length - 1];
      const what = args || (last ? msgText(last) : '');
      if (!what) return fail('Write /imagine and what to paint.');
      return { ok: true, changed: false, message: '', action: { type: 'imagine', text: what } };
    }
    case 'outfit': {
      const pool = [...groupMembers(project, session).filter((m) => m.entry).map((m) => m.entry), ...characters(project)];
      const hit = splitName(pool, args);
      if (!hit || !hit.rest) return fail('Write /outfit, a name, then the outfit.');
      const e = hit.item;
      const want = hit.rest.toLowerCase();
      if (!isObj(session.outfits)) session.outfits = {};
      if (/^(usual|default|normal|their usual clothes)$/.test(want)) {
        delete session.outfits[e.id];
        touch();
        return ok(`${e.name} wears the usual clothes.`);
      }
      let look = { outfits: [] };
      try { look = lookOf(e) || look; } catch { /* no look yet */ }
      const outfits = [...(look.outfits || []), LOOK_NONE_OUTFIT];
      const match = outfits.find((o) => str(o.id).toLowerCase() === want || str(o.name).toLowerCase() === want)
        || (/^(none|nothing|naked|nude|nothing on)$/.test(want) ? LOOK_NONE_OUTFIT : null)
        || outfits.find((o) => str(o.name).toLowerCase().startsWith(want));
      session.outfits[e.id] = match ? match.id : hit.rest;
      touch();
      return ok(`${e.name} now wears ${match ? match.name : hit.rest} in this chat.`);
    }
    case 'setvar': {
      const m = /^(\S+)\s*([\s\S]*)$/.exec(args);
      if (!m) return fail('Write /setvar, a name, then the value.');
      session.vars = { ...(isObj(session.vars) ? session.vars : {}), [m[1]]: m[2] };
      touch();
      return ok(`${m[1]} = ${m[2]}`);
    }
    case 'getvar': {
      if (!args) return fail('Write /getvar and a name.');
      const v = isObj(session.vars) ? session.vars[args] : undefined;
      return { ok: true, changed: false, message: v === undefined ? `${args} is not set.` : `${args} = ${typeof v === 'string' ? v : JSON.stringify(v)}` };
    }
    default: return fail(`Unknown command /${cmd.name}. Type /help for the list.`);
  }
}

// ---------- quick replies ----------

/**
 * The quick replies of a chat: the project's own set for this kind of session
 * (`project.play.quickReplies[kind]`), else the built-in set (QUICK_REPLIES).
 * @param {object} project
 * @param {object} session
 * @returns {{ id: string, label: string, text: string, send: boolean, mode?: string }[]}
 */
export function quickRepliesFor(project, session) {
  const kind = session && session.mode === 'chat' ? 'chat' : 'adventure';
  const own = project && project.play && isObj(project.play.quickReplies) ? project.play.quickReplies[kind] : null;
  return Array.isArray(own) ? own : QUICK_REPLIES[kind];
}

/**
 * Save the quick replies of one kind (null: back to the built-in set).
 * @param {object} project
 * @param {'chat'|'adventure'} kind
 * @param {object[]|null} list
 */
export function setQuickReplies(project, kind, list) {
  if (!isObj(project.play.quickReplies)) project.play.quickReplies = {};
  if (Array.isArray(list)) project.play.quickReplies[kind] = deepClone(list);
  else delete project.play.quickReplies[kind];
  if (!Object.keys(project.play.quickReplies).length) delete project.play.quickReplies;
}

/**
 * Quick replies from a SillyTavern Quick Reply set file (version 2: `{ name, disableSend,
 * placeBeforeInput, injectInput, qrList: [{ label, title, message, isHidden, ... }] }`; version 1
 * sets with `quickReplySlots` read too). A message that is a SillyTavern script Story Forge cannot
 * run (pipes, closures, several lines, a command it does not have) is left out and named in
 * `skipped`, as are hidden entries; nothing is ever run on import.
 * @param {object} json
 * @returns {{ name: string, items: object[], skipped: { label: string, reason: string }[] }}
 */
export function quickRepliesFromSillyTavern(json) {
  const j = isObj(json) ? json : {};
  const raw = Array.isArray(j.qrList) ? j.qrList : Array.isArray(j.quickReplySlots) ? j.quickReplySlots : [];
  // A set that only fills the box (SillyTavern: disable send, place before input, inject input).
  const fillOnly = !!(j.disableSend || j.placeBeforeInput || j.injectInput || j.AutoInputInject);
  const known = new Set(SLASH_COMMANDS.map((c) => c.name));
  const items = [];
  const skipped = [];
  for (const q of raw) {
    if (!isObj(q)) continue;
    const text = String(q.message ?? q.mes ?? '');
    const label = str(q.label) || str(q.title) || str(text).slice(0, 24);
    if (!str(text) || !label) continue;
    if (q.isHidden || q.hidden) { skipped.push({ label, reason: 'hidden in SillyTavern' }); continue; }
    if (/^\s*\//.test(text)) {
      const cmd = parseCommand(text.trim());
      const script = /\|\s*\/|\{:|:\}|\{\{pipe\}\}/.test(text) || text.trim().split(/\r?\n/).filter((l) => l.trim()).length > 1;
      if (!cmd || script || !known.has(cmd.name)) {
        skipped.push({ label, reason: script ? 'a SillyTavern script (Story Forge runs single commands)' : `/${cmd ? cmd.name : '?'} is not a Story Forge command` });
        continue;
      }
    }
    const title = str(q.title) && str(q.title) !== label ? { title: str(q.title) } : {};
    items.push({ id: `qr_st_${hashText(label + text)}`, label, text, send: !fillOnly, mode: 'do', ...title });
  }
  return { name: str(j.name) || 'Quick replies', items, skipped };
}

function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * Add quick replies to a list, leaving out any with the same label and text. -> { list, added }.
 * @param {object[]} list
 * @param {object[]} items
 */
export function mergeQuickReplies(list, items) {
  const out = deepClone(Array.isArray(list) ? list : []);
  const keyOf = (q) => JSON.stringify([str(q.label), String(q.text || '')]);
  const seen = new Set(out.map(keyOf));
  let added = 0;
  for (const q of items || []) {
    if (seen.has(keyOf(q))) continue;
    seen.add(keyOf(q));
    out.push(deepClone(q));
    added++;
  }
  return { list: out, added };
}

/**
 * A quick reply ready to use: label and text with macros filled ({{char}} = the last speaker, else
 * the first member; {{user}} = the player), whether it is a command. Chat variables are read, not
 * changed.
 * @param {object} project
 * @param {object} session
 * @param {object} qr
 * @param {{ rng?: object, now?: Date }} [opts]
 * @returns {{ label: string, text: string, send: boolean, mode: string, command: boolean }}
 */
export function resolveQuickReply(project, session, qr, { rng, now } = {}) {
  const lastId = lastSpeakerId(session);
  const char = (lastId && lastId !== NARRATOR_ID && getEntry(project, lastId)) || (groupMembers(project, session).find((m) => m.entry) || {}).entry || null;
  const user = playerName(project, session);
  const env = {
    values: { user, player: user, char: char ? char.name : 'them' },
    vars: { local: deepClone(isObj(session.vars) ? session.vars : {}), global: deepClone(isObj(project.memory && project.memory.vars) ? project.memory.vars : {}) },
    rng, now, seed: session.id
  };
  const text = expandMacros(String(qr.text || ''), env);
  return {
    label: expandMacros(String(qr.label || ''), env), text, send: qr.send !== false,
    mode: ['do', 'say', 'story'].includes(qr.mode) ? qr.mode : 'do', command: /^\//.test(str(text))
  };
}

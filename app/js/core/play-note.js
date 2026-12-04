// The note for a chat (author's note) and each character's own note, where they go in the prompt
// and how often; saved personas ("who I am" profiles) and persona locks. SPEC 6.20. DOM-free.

import { getEntry, msgText } from './schema.js';
import { uid, deepClone } from './util.js';
import { expandMacros } from './macros.js';
import { playerName, renderEntry } from './prompt-render.js';
import { characterValues } from './cards-prompt.js';
import { NOTE_DEFAULTS } from '../data/index.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const ROLES = ['system', 'user', 'assistant'];

function fillNote(raw) {
  const n = { ...NOTE_DEFAULTS, ...(isObj(raw) ? raw : {}) };
  n.text = String(n.text ?? '');
  n.position = n.position === 'instructions' ? 'instructions' : 'depth';
  n.depth = Math.max(0, Math.min(100, Math.floor(Number(n.depth) || 0)));
  n.interval = Math.max(0, Math.min(100, Math.floor(Number(n.interval))));
  if (!Number.isFinite(n.interval)) n.interval = 1;
  n.role = ROLES.includes(n.role) ? n.role : 'system';
  return n;
}

/**
 * The note for this chat with the defaults filled (never stored).
 * @param {object} session
 * @returns {{ text: string, position: 'instructions'|'depth', depth: number, interval: number, role: string }}
 */
export function noteOf(session) {
  return fillNote(session && session.note);
}

/**
 * Change the note for this chat (merged into `session.note`; an empty text with default
 * placement removes the key again).
 * @param {object} session
 * @param {object} patch
 * @returns {object} the filled note
 */
export function setNote(session, patch = {}) {
  session.note = { ...(isObj(session.note) ? session.note : {}), ...patch };
  const n = fillNote(session.note);
  const isDefault = !n.text && Object.keys(NOTE_DEFAULTS).every((k) => k === 'text' || n[k] === NOTE_DEFAULTS[k]);
  if (isDefault) delete session.note;
  return n;
}

/**
 * A character's own note, which follows the character into every chat
 * (`project.play.charNotes[charId]`), defaults filled.
 * @param {object} project
 * @param {string} charId
 * @returns {object}
 */
export function charNoteOf(project, charId) {
  const all = project && project.play && isObj(project.play.charNotes) ? project.play.charNotes : {};
  return fillNote(all[charId]);
}

/**
 * Change a character's own note. An empty text removes it.
 * @param {object} project
 * @param {string} charId
 * @param {object} patch
 * @returns {object} the filled note
 */
export function setCharNote(project, charId, patch = {}) {
  if (!isObj(project.play.charNotes)) project.play.charNotes = {};
  const next = { ...(isObj(project.play.charNotes[charId]) ? project.play.charNotes[charId] : {}), ...patch };
  const n = fillNote(next);
  if (!n.text) delete project.play.charNotes[charId];
  else project.play.charNotes[charId] = next;
  if (!Object.keys(project.play.charNotes).length) delete project.play.charNotes;
  return n;
}

/**
 * Whether a note goes in on this turn: every `interval` player turns (1 = every turn, 0 = never;
 * the {{authorsNote}} macro still works).
 * @param {object} note filled note
 * @param {number} turns player turns so far, this one included
 * @returns {boolean}
 */
export function noteDue(note, turns) {
  if (!note || !str(note.text) || !(note.interval > 0)) return false;
  return Math.max(0, Math.floor(Number(turns) || 0)) % note.interval === 0;
}

/**
 * Where the notes go for one reply. The chat's note and the speaking character's own note:
 * "with the instructions" -> `extraSystem` (expanded by the prompt builder like any prompt text);
 * "near the end" -> `depth` items (macros expanded here, since chat history is sent as written).
 * `vars` fill the {{authorsNote}} and {{charAuthorsNote}} macros either way.
 * @param {object} project
 * @param {object} session
 * @param {{ speakerId?: string|null, turns?: number, now?: Date }} [opts]
 * @returns {{ extraSystem: string, depth: { depth: number, role: string, text: string }[], vars: { authorsNote: string, charAuthorsNote: string } }}
 */
export function notePlacement(project, session, { speakerId = null, turns, now } = {}) {
  const n = noteOf(session);
  const speaker = speakerId ? getEntry(project, speakerId) : null;
  const c = speaker ? charNoteOf(project, speaker.id) : fillNote(null);
  const count = turns !== undefined ? turns : ((session && session.messages) || []).filter((m) => m.role === 'player').length;
  const user = playerName(project, session);
  const env = {
    values: { ...characterValues(speaker), user, player: user, char: speaker ? speaker.name : '' },
    vars: { local: deepClone(isObj(session && session.vars) ? session.vars : {}), global: deepClone(isObj(project.memory && project.memory.vars) ? project.memory.vars : {}) },
    now, seed: (session && session.id) || ''
  };
  const out = { extraSystem: '', depth: [], vars: { authorsNote: n.text, charAuthorsNote: c.text } };
  const sys = [];
  for (const note of [n, c]) {
    if (!noteDue(note, count)) continue;
    if (note.position === 'instructions') sys.push(note.text);
    else {
      const text = expandMacros(note.text, env).trim();
      if (text) out.depth.push({ depth: note.depth, role: note.role, text });
    }
  }
  out.extraSystem = sys.join('\n\n');
  return out;
}

/**
 * Insert items into history turns, each `depth` turns from the end (0 = after the last turn), with
 * its role. The input is not changed.
 * @param {{ role: string, content: string }[]} history
 * @param {{ depth: number, role: string, text: string }[]} items
 * @returns {{ role: string, content: string }[]}
 */
export function spliceDepth(history, items) {
  const out = (history || []).slice();
  const sorted = (items || []).filter((it) => it && str(it.text)).slice().sort((a, b) => a.depth - b.depth);
  // Deeper items go in first so a shallower one is never pushed past them.
  for (const it of sorted.reverse()) {
    const at = Math.max(0, out.length - Math.max(0, Math.floor(Number(it.depth) || 0)));
    out.splice(at, 0, { role: ROLES.includes(it.role) ? it.role : 'system', content: it.text });
  }
  return out;
}

// ---------- personas ----------

/**
 * Saved personas of a project (`project.play.personas`): `{ id, name, description, assetId, loreId }`.
 * They travel with the project export.
 * @param {object} project
 * @returns {object[]}
 */
export function personasOf(project) {
  return project && project.play && Array.isArray(project.play.personas) ? project.play.personas : [];
}

/**
 * Add or update a persona (matched by id). -> the stored persona.
 * @param {object} project
 * @param {{ id?: string, name: string, description?: string, assetId?: string|null, loreId?: string|null }} p
 * @returns {object}
 */
export function savePersona(project, p) {
  if (!Array.isArray(project.play.personas)) project.play.personas = [];
  const clean = {
    id: str(p.id) || uid('per_'), name: str(p.name) || 'You', description: String(p.description ?? '').trim(),
    assetId: p.assetId || null, loreId: p.loreId || null
  };
  const i = project.play.personas.findIndex((x) => x.id === clean.id);
  if (i >= 0) project.play.personas[i] = { ...project.play.personas[i], ...clean };
  else project.play.personas.push(clean);
  return project.play.personas.find((x) => x.id === clean.id);
}

/**
 * Remove a persona and its locks. Chats that used it keep their copy of the name and description.
 * @param {object} project
 * @param {string} id
 * @returns {boolean}
 */
export function removePersona(project, id) {
  const before = personasOf(project).length;
  project.play.personas = personasOf(project).filter((p) => p.id !== id);
  if (isObj(project.play.personaLocks)) {
    for (const [k, v] of Object.entries(project.play.personaLocks)) if (v === id) delete project.play.personaLocks[k];
    if (!Object.keys(project.play.personaLocks).length) delete project.play.personaLocks;
  }
  for (const s of project.play.sessions || []) if (s.personaId === id) delete s.personaId;
  return before !== project.play.personas.length;
}

/**
 * Lock a persona to a character ("always be X with this character"); null removes the lock.
 * @param {object} project
 * @param {string} charId
 * @param {string|null} personaId
 */
export function lockPersona(project, charId, personaId) {
  if (!isObj(project.play.personaLocks)) project.play.personaLocks = {};
  if (personaId) project.play.personaLocks[charId] = personaId;
  else delete project.play.personaLocks[charId];
  if (!Object.keys(project.play.personaLocks).length) delete project.play.personaLocks;
}

/**
 * The persona locked to the first of these characters that has a lock, or null.
 * @param {object} project
 * @param {string[]} castIds
 * @returns {object|null}
 */
export function lockedPersona(project, castIds) {
  const locks = isObj(project.play && project.play.personaLocks) ? project.play.personaLocks : {};
  for (const id of castIds || []) {
    const p = locks[id] && personasOf(project).find((x) => x.id === locks[id]);
    if (p) return p;
  }
  return null;
}

function personaText(project, p) {
  const lore = p.loreId ? getEntry(project, p.loreId) : null;
  const extra = lore ? renderEntry(lore, { detail: 'full', project }) : '';
  return [str(p.description), extra].filter(Boolean).join('\n');
}

/**
 * Be a saved persona in this chat (null: back to an unnamed "You"). The chat keeps a copy of the
 * name and description, so it plays the same if the persona is deleted.
 * @param {object} project
 * @param {object} session
 * @param {string|null} personaId
 * @returns {boolean} found
 */
export function applyPersona(project, session, personaId) {
  const p = personaId ? personasOf(project).find((x) => x.id === personaId) : null;
  if (personaId && !p) return false;
  session.playerId = null;
  if (p) {
    session.personaId = p.id;
    session.persona = { name: p.name, description: personaText(project, p) };
  } else {
    delete session.personaId;
    session.persona = { name: 'You', description: '' };
  }
  return true;
}

/**
 * Play as a codex character in this chat (it leaves the members).
 * @param {object} session
 * @param {string} charId
 */
export function playAs(session, charId) {
  session.playerId = charId;
  delete session.personaId;
  session.castIds = (session.castIds || []).filter((id) => id !== charId);
}

/**
 * Refresh the chat's copy of its saved persona (name, description, linked lore) before a turn.
 * @param {object} project
 * @param {object} session
 */
export function syncPersona(project, session) {
  if (!session || session.playerId || !session.personaId) return;
  const p = personasOf(project).find((x) => x.id === session.personaId);
  if (p) session.persona = { name: p.name, description: personaText(project, p) };
}

/**
 * Find a persona or codex character by name for "/persona <name>" (case-insensitive, whole name
 * first, then a name that starts with it). -> { kind: 'persona' | 'character', item } or null.
 * @param {object} project
 * @param {string} name
 * @returns {{ kind: string, item: object }|null}
 */
export function findPersonaOrCharacter(project, name) {
  const n = str(name).toLowerCase();
  if (!n) return null;
  const personas = personasOf(project);
  const chars = (project.codex || []).filter((e) => e.type === 'character');
  const exact = personas.find((p) => p.name.toLowerCase() === n);
  if (exact) return { kind: 'persona', item: exact };
  const ch = chars.find((e) => e.name.toLowerCase() === n || (e.aliases || []).some((a) => String(a).toLowerCase() === n));
  if (ch) return { kind: 'character', item: ch };
  const p2 = personas.find((p) => p.name.toLowerCase().startsWith(n));
  if (p2) return { kind: 'persona', item: p2 };
  const c2 = chars.find((e) => e.name.toLowerCase().startsWith(n));
  return c2 ? { kind: 'character', item: c2 } : null;
}

/** Number of player turns in a session (this module's view; used for note intervals). */
export const playerTurnCount = (session) => ((session && session.messages) || []).filter((m) => m.role === 'player' && msgText(m) !== '').length;

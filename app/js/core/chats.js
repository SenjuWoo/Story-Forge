// Chats across the library (0.5.0, SPEC 6.36): the listing summary of a world's chats, the
// characters shelf with favourites and tags, and "one tap to chat" (resume the newest chat with a
// character, else start one). Chat data stays where it is (`project.play.sessions`); this module
// only reads it, plus the favourite flag on a codex entry. DOM-free, runs in Node.

import { msgText } from './schema.js';

/** Chats kept in a world's listing index (newest first). */
export const CHATS_INDEXED = 40;
/** Characters the shelf shows before "show all". */
export const CHARACTERS_SHOWN = 24;
const LINE_MAX = 140;

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : '');
const time = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : 0; };

function oneLine(text, max = LINE_MAX) {
  const s = str(text).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * Listing summary of a world's chats, newest first: what a Chats home needs without loading the
 * whole world. Temporary chats are never stored, so they never appear.
 * @param {object} project
 * @param {number} [cap]
 * @returns {{ id: string, title: string, mode: string, castIds: string[], castNames: string[], avatarId: string|null, group: boolean,
 *   messages: number, last: string, lastRole: string, updatedAt: string }[]}
 */
export function chatSummaries(project, cap = CHATS_INDEXED) {
  const sessions = arr(project && project.play && project.play.sessions).filter((s) => s && s.id);
  const byId = new Map(arr(project && project.codex).filter((e) => e && e.id).map((e) => [e.id, e]));
  const out = sessions.map((s) => {
    const msgs = arr(s.messages).filter((m) => m && m.role !== 'system' && !m.hidden);
    const lastMsg = msgs[msgs.length - 1] || null;
    const castIds = arr(s.castIds).filter((id) => typeof id === 'string');
    return {
      id: s.id,
      title: oneLine(s.title, 80) || (s.mode === 'chat' ? 'Chat' : 'Adventure'),
      mode: str(s.mode) || 'adventure',
      castIds,
      castNames: castIds.map((id) => str((byId.get(id) || {}).name)).filter(Boolean),
      avatarId: (castIds.map((id) => byId.get(id)).find((e) => e && e.imageAssetId) || {}).imageAssetId || null,
      group: castIds.length > 1,
      messages: msgs.length,
      last: lastMsg ? oneLine(msgText(lastMsg)) : '',
      lastRole: lastMsg ? str(lastMsg.role) : '',
      updatedAt: str(s.updatedAt) || str(s.createdAt)
    };
  });
  out.sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
  return out.slice(0, Math.max(0, cap));
}

/**
 * The listing with full chat summaries for the worlds whose documents are loaded: the index keeps
 * only the newest CHATS_INDEXED per world, so one tap and search would miss an older chat in a big
 * characters library (and start a duplicate). Worlds not loaded keep their indexed summary. Pure.
 * @param {object[]} listing store.list() summaries
 * @param {Map<string, object>} docs projectId -> loaded document
 */
export function withFullChats(listing = [], docs = new Map()) {
  return arr(listing).map((s) => {
    const d = s && docs && docs.get(s.id);
    return d ? { ...s, index: { ...(s.index || {}), chats: chatSummaries(d, Infinity) } } : s;
  });
}

/**
 * Recent chats across worlds from listing summaries (`{ id, title, index: { chats } }`), newest
 * first, each carrying its world.
 * @param {object[]} listing store.list() summaries or loaded projects with an index
 * @param {{ cap?: number }} [opts]
 */
export function recentChats(listing = [], { cap = 30 } = {}) {
  const out = [];
  for (const s of arr(listing)) {
    if (!s || !s.id) continue;
    const chats = arr(s.index && s.index.chats);
    for (const c of chats) {
      if (!c || !c.id) continue;
      out.push({ ...c, castNames: arr(c.castNames), projectId: s.id, projectTitle: s.title || 'Untitled' });
    }
  }
  out.sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
  return out.slice(0, Math.max(0, cap));
}

/**
 * Favourite flag of a character. A SillyTavern card's own `fav` counts, so imported favourites
 * stay favourites.
 */
export function isFavourite(entry) {
  const f = (entry && entry.fields) || {};
  if (typeof f.favourite === 'boolean') return f.favourite;
  const ext = f.ext && f.ext.extensions;
  return !!(ext && (ext.fav === true || ext.fav === 'true'));
}

/**
 * Set or clear the favourite flag. When the entry came from a card, the card's `fav` follows, so
 * an export back to SillyTavern keeps it. Mutates and returns the entry.
 */
export function setFavourite(entry, on) {
  if (!entry) return entry;
  entry.fields = entry.fields && typeof entry.fields === 'object' ? entry.fields : {};
  entry.fields.favourite = !!on;
  const ext = entry.fields.ext && entry.fields.ext.extensions;
  if (ext && typeof ext === 'object') ext.fav = !!on;
  return entry;
}

/**
 * Every character in the given project documents, flattened: characters are their own library
 * citizen, separate from the worlds that hold them. Player personas and switched-off entries stay
 * out. Favourites first, then by name. Pure.
 * @param {object[]} docs project documents
 * @param {number} [cap] cards shown (the total is always reported)
 * @returns {{ shown: object[], total: number, all: object[] }}
 */
export function libraryCharacters(docs = [], cap = CHARACTERS_SHOWN) {
  const out = [];
  for (const d of arr(docs)) {
    if (!d || !Array.isArray(d.codex)) continue;
    for (const e of d.codex) {
      if (!e || e.type !== 'character' || e.enabled === false) continue;
      if (e.fields && e.fields.isPlayer) continue;
      out.push({
        projectId: d.id, projectTitle: d.title || 'Untitled', id: e.id,
        name: e.name || 'Unnamed', line: String(e.summary || '').split('\n')[0].trim(),
        assetId: e.imageAssetId || null,
        tags: arr(e.tags).map((t) => String(t).trim()).filter(Boolean),
        fav: isFavourite(e),
        library: !!(d.ext && d.ext.libraryKind === 'characters')
      });
    }
  }
  out.sort((a, b) => (Number(b.fav) - Number(a.fav)) || a.name.localeCompare(b.name));
  return { shown: out.slice(0, cap), total: out.length, all: out };
}

/**
 * Filter the characters shelf: words over name, line, world and tags; one tag; favourites only.
 * @param {object[]} list libraryCharacters().all
 * @param {{ q?: string, tag?: string, favOnly?: boolean }} [opts]
 */
export function filterCharacters(list = [], { q = '', tag = '', favOnly = false } = {}) {
  const words = str(q).toLowerCase().split(/\s+/).filter(Boolean);
  const t = str(tag).toLowerCase();
  return arr(list).filter((c) => {
    if (favOnly && !c.fav) return false;
    if (t && !arr(c.tags).some((x) => x.toLowerCase() === t)) return false;
    if (!words.length) return true;
    const hay = `${c.name} ${c.line} ${c.projectTitle} ${arr(c.tags).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Tags on the shelf, most used first (ties by name). */
export function characterTags(list = [], cap = 24) {
  const n = new Map();
  for (const c of arr(list)) for (const t of arr(c.tags)) n.set(t, (n.get(t) || 0) + 1);
  return [...n.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0])).slice(0, cap).map(([tag, count]) => ({ tag, count }));
}

/**
 * Where one tap on a character goes: the newest one-on-one chat with them in their world (as
 * SillyTavern opens the last chat), else a new chat.
 * @param {{ projectId: string, id: string }} character
 * @param {object[]} chats recentChats() items, or chatSummaries() of that world with projectId set
 * @returns {{ projectId: string, query: { session: string } | { chatWith: string } }}
 */
export function chatTarget(character, chats = []) {
  const hit = arr(chats)
    .filter((c) => c && c.projectId === character.projectId && c.mode === 'chat' && arr(c.castIds).length === 1 && c.castIds[0] === character.id)
    .sort((a, b) => time(b.updatedAt) - time(a.updatedAt))[0];
  return { projectId: character.projectId, query: hit ? { session: hit.id } : { chatWith: character.id } };
}

// Codex helpers without a DOM: type tabs and counts, search and sort, form <-> entry mapping,
// two-way place links, reference clean-up on delete, relation graph layout, file names and list
// reordering. Imported by the Codex view and tested by tests/view-codex.test.js.

import { deepClone, uid, nowIso } from '../core/util.js';

/** Entry types in display order with their labels and icons. */
export const ENTRY_TYPES_UI = [
  { id: 'character', label: 'Character', plural: 'Characters', icon: 'user' },
  { id: 'location', label: 'Place', plural: 'Places', icon: 'map' },
  { id: 'faction', label: 'Faction', plural: 'Factions', icon: 'users' },
  { id: 'item', label: 'Item', plural: 'Items', icon: 'key' },
  { id: 'lore', label: 'Lore', plural: 'Lore', icon: 'scroll' }
];

/** Tabs of the list: All plus one per type. */
export const TYPE_TABS = [{ id: 'all', label: 'All', icon: 'layers' }, ...ENTRY_TYPES_UI.map((t) => ({ id: t.id, label: t.plural, icon: t.icon }))];

/** Sort options of the list. */
export const SORTS = [
  { value: 'name', label: 'Name' },
  { value: 'recent', label: 'Recent' },
  { value: 'priority', label: 'Priority' }
];

const str = (v) => (v === null || v === undefined ? '' : String(v));

/**
 * Info for one type id (falls back to lore).
 * @param {string} type
 * @returns {{ id: string, label: string, plural: string, icon: string }}
 */
export function typeInfo(type) {
  return ENTRY_TYPES_UI.find((t) => t.id === type) || ENTRY_TYPES_UI[4];
}

/**
 * Number of entries per type plus `all`.
 * @param {object[]} codex
 * @returns {Record<string, number>}
 */
export function typeCounts(codex) {
  const out = { all: 0 };
  for (const t of ENTRY_TYPES_UI) out[t.id] = 0;
  for (const e of Array.isArray(codex) ? codex : []) {
    if (!e) continue;
    out.all++;
    out[e.type] = (out[e.type] || 0) + 1;
  }
  return out;
}

/**
 * True when every word of the query appears in the name, aliases, keys, tags or summary.
 * @param {object} entry
 * @param {string} query
 * @returns {boolean}
 */
export function entryMatches(entry, query) {
  const words = str(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [entry.name, ...(entry.aliases || []), ...(entry.keys || []), ...(entry.tags || []), entry.summary]
    .map(str).join(' \u0001 ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/**
 * Sort a list of entries: 'name' (A-Z), 'recent' (last edited first) or 'priority' (highest
 * first, then name). Returns a new array.
 * @param {object[]} list
 * @param {string} [sort='name']
 * @returns {object[]}
 */
export function sortEntries(list, sort = 'name') {
  const byName = (a, b) => str(a.name).localeCompare(str(b.name), undefined, { sensitivity: 'base' });
  const out = (Array.isArray(list) ? list : []).slice();
  if (sort === 'recent') return out.sort((a, b) => str(b.updatedAt).localeCompare(str(a.updatedAt)) || byName(a, b));
  if (sort === 'priority') return out.sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) || byName(a, b));
  return out.sort(byName);
}

/**
 * Entries of a type tab that match the query, sorted.
 * @param {object[]} codex
 * @param {{ type?: string, query?: string, sort?: string }} [opts]
 * @returns {object[]}
 */
export function filterEntries(codex, { type = 'all', query = '', sort = 'name' } = {}) {
  const list = (Array.isArray(codex) ? codex : []).filter((e) => e && (type === 'all' || e.type === type) && entryMatches(e, query));
  return sortEntries(list, sort);
}

/**
 * Short "what is it" line for a row: a character's role or occupation, a place's kind, a lore
 * entry's category, else the type label.
 * @param {object} entry
 * @returns {string}
 */
export function entryKindLine(entry) {
  const f = (entry && entry.fields) || {};
  const pick = entry.type === 'character' ? (str(f.role) || str(f.occupation))
    : entry.type === 'location' ? str(f.kind)
      : entry.type === 'lore' ? str(f.category) : '';
  return pick.trim() || typeInfo(entry.type).label;
}

/**
 * First line of a text, cut on a word edge to `max` characters.
 * @param {string} text
 * @param {number} [max=110]
 * @returns {string}
 */
export function firstLine(text, max = 110) {
  const t = str(text).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, '')}...`;
}

/**
 * Summary line for a row: the summary, else the first useful body field.
 * @param {object} entry
 * @returns {string}
 */
export function entryBlurb(entry) {
  const f = (entry && entry.fields) || {};
  return firstLine(entry.summary || f.description || f.appearance || f.personality || f.goals || entry.body || '');
}

/**
 * Comma or newline separated text -> trimmed unique strings.
 * @param {string} text
 * @returns {string[]}
 */
export function splitList(text) {
  const out = [];
  for (const part of str(text).split(/[,\n]/)) {
    const t = part.trim();
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/**
 * Strings -> "a, b, c".
 * @param {string[]} list
 * @returns {string}
 */
export function joinList(list) {
  return (Array.isArray(list) ? list : []).map(str).filter(Boolean).join(', ');
}

/**
 * Read a dotted path of an entry ('name', 'fields.age', 'fields.ext.workId').
 * @param {object} entry
 * @param {string} path
 * @returns {any}
 */
export function getField(entry, path) {
  let cur = entry;
  for (const k of str(path).split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[k];
  }
  return cur;
}

/**
 * Write a dotted path of an entry, creating objects on the way, and stamp `updatedAt`.
 * @param {object} entry
 * @param {string} path
 * @param {any} value
 * @returns {object} entry
 */
export function setField(entry, path, value) {
  const keys = str(path).split('.');
  let cur = entry;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
  entry.updatedAt = nowIso();
  return entry;
}

/**
 * Copy of an entry with a new id, " (copy)" on the name and fresh timestamps. Pictures are kept
 * (assets are shared, never copied).
 * @param {object} entry
 * @returns {object}
 */
export function duplicateEntry(entry) {
  const e = deepClone(entry);
  const now = nowIso();
  e.id = uid('ent_');
  e.name = `${str(entry.name) || 'Unnamed'} (copy)`;
  e.createdAt = now;
  e.updatedAt = now;
  if (e.type === 'character' && e.fields) e.fields.isPlayer = false;
  return e;
}

const placeById = (project, id) => (project.codex || []).find((e) => e.id === id && e.type === 'location') || null;
const linksOf = (p) => {
  if (!Array.isArray(p.fields.links)) p.fields.links = [];
  return p.fields.links;
};

/**
 * Link two places both ways. Returns true when anything changed.
 * @param {object} project
 * @param {string} aId
 * @param {string} bId
 * @returns {boolean}
 */
export function linkPlaces(project, aId, bId) {
  const a = placeById(project, aId);
  const b = placeById(project, bId);
  if (!a || !b || a === b) return false;
  let changed = false;
  if (!linksOf(a).includes(b.id)) { a.fields.links.push(b.id); changed = true; }
  if (!linksOf(b).includes(a.id)) { b.fields.links.push(a.id); changed = true; }
  return changed;
}

/**
 * Remove the link between two places on both sides (linkLocations only ever adds the reverse
 * link, so a one-sided removal would come back). Returns true when anything changed.
 * @param {object} project
 * @param {string} aId
 * @param {string} bId
 * @returns {boolean}
 */
export function unlinkPlaces(project, aId, bId) {
  let changed = false;
  for (const [x, y] of [[aId, bId], [bId, aId]]) {
    const p = placeById(project, x);
    if (!p) continue;
    const before = linksOf(p).length;
    p.fields.links = p.fields.links.filter((id) => id !== y);
    if (p.fields.links.length !== before) changed = true;
  }
  return changed;
}

/**
 * Make a place's links exactly `ids` (two-way): adds the new ones, removes the dropped ones.
 * @param {object} project
 * @param {string} placeId
 * @param {string[]} ids
 * @returns {{ added: number, removed: number }}
 */
export function setPlaceLinks(project, placeId, ids) {
  const p = placeById(project, placeId);
  if (!p) return { added: 0, removed: 0 };
  const want = new Set((ids || []).filter((id) => id !== placeId && placeById(project, id)));
  let added = 0;
  let removed = 0;
  for (const id of linksOf(p).slice()) if (!want.has(id) && unlinkPlaces(project, placeId, id)) removed++;
  for (const id of want) if (linkPlaces(project, placeId, id)) added++;
  return { added, removed };
}

/**
 * Remove every reference to an entry id that is about to disappear: relation targets (the row is
 * dropped), place links, parent places, homes and workplaces, faction members and rivals, item
 * owners, play sessions (cast, player, location) and the living-world agent. Call it before or
 * after removing the entry itself, and before any linkLocations call (a dead id in `links` would
 * otherwise be kept as an unlinked name). Returns how many references were removed.
 * @param {object} project
 * @param {string} id
 * @returns {number}
 */
export function removeEntryRefs(project, id) {
  let n = 0;
  for (const e of project.codex || []) {
    const f = e.fields || {};
    if (e.type === 'character') {
      const rel = Array.isArray(f.relations) ? f.relations : [];
      const kept = rel.filter((r) => r.targetId !== id);
      n += rel.length - kept.length;
      f.relations = kept;
      if (f.homeId === id) { f.homeId = null; n++; }
      if (f.ext && f.ext.workId === id) { delete f.ext.workId; n++; }
    }
    if (e.type === 'location') {
      const before = (f.links || []).length;
      f.links = (f.links || []).filter((x) => x !== id);
      n += before - f.links.length;
      if (f.parentId === id) { f.parentId = null; n++; }
    }
    if (e.type === 'faction') {
      for (const k of ['memberIds', 'rivalIds']) {
        const before = (f[k] || []).length;
        f[k] = (f[k] || []).filter((x) => x !== id);
        n += before - f[k].length;
      }
    }
    if (e.type === 'item' && f.ownerId === id) { f.ownerId = null; n++; }
  }
  for (const s of (project.play && project.play.sessions) || []) {
    const before = (s.castIds || []).length;
    s.castIds = (s.castIds || []).filter((x) => x !== id);
    n += before - s.castIds.length;
    if (s.playerId === id) { s.playerId = null; n++; }
    if (s.locationId === id) { s.locationId = null; n++; }
  }
  const sim = project.sim;
  if (sim && sim.agents && typeof sim.agents === 'object') {
    if (sim.agents[id]) { delete sim.agents[id]; n++; }
    for (const a of Object.values(sim.agents)) {
      if (a && a.relations && a.relations[id]) { delete a.relations[id]; n++; }
      if (a && a.locationId === id) { a.locationId = null; n++; }
    }
  }
  return n;
}

/**
 * Every relation of every character as a readable row, with the target's name resolved when the
 * relation is linked.
 * @param {object} project
 * @returns {{ fromId: string, fromName: string, toId: string|null, toName: string, kind: string, note: string }[]}
 */
export function relationRows(project) {
  const byId = new Map((project.codex || []).map((e) => [e.id, e]));
  const rows = [];
  for (const c of (project.codex || []).filter((e) => e.type === 'character')) {
    for (const r of (c.fields && c.fields.relations) || []) {
      const t = r.targetId ? byId.get(r.targetId) : null;
      const toName = t ? t.name : str(r.targetName);
      if (!toName) continue;
      rows.push({ fromId: c.id, fromName: c.name, toId: t ? t.id : null, toName, kind: str(r.kind), note: str(r.note) });
    }
  }
  return rows;
}

/**
 * Radial layout of the characters and their linked relations: nodes evenly on a circle (the
 * focused one, if given, in the centre), one edge per pair with both directions' kinds.
 * @param {object} project
 * @param {{ size?: number, focusId?: string|null }} [opts]
 * @returns {{ size: number, nodes: { id: string, name: string, x: number, y: number, degree: number }[],
 *   edges: { a: string, b: string, kinds: string[], x1: number, y1: number, x2: number, y2: number, mx: number, my: number }[] }}
 */
export function relationGraph(project, { size = 560, focusId = null } = {}) {
  const chars = (project.codex || []).filter((e) => e.type === 'character');
  const c = size / 2;
  const ring = chars.filter((e) => e.id !== focusId);
  const r = ring.length > 1 ? size * 0.36 : 0;
  const nodes = [];
  const focus = chars.find((e) => e.id === focusId);
  if (focus) nodes.push({ id: focus.id, name: focus.name, x: c, y: c, degree: 0 });
  ring.forEach((e, i) => {
    const a = -Math.PI / 2 + (i / Math.max(1, ring.length)) * Math.PI * 2;
    nodes.push({ id: e.id, name: e.name, x: Math.round((c + r * Math.cos(a)) * 10) / 10, y: Math.round((c + r * Math.sin(a)) * 10) / 10, degree: 0 });
  });
  const pos = new Map(nodes.map((n) => [n.id, n]));
  const pairs = new Map();
  for (const row of relationRows(project)) {
    if (!row.toId || !pos.has(row.toId) || row.toId === row.fromId) continue;
    const key = [row.fromId, row.toId].sort().join('|');
    if (!pairs.has(key)) pairs.set(key, { a: row.fromId, b: row.toId, kinds: [] });
    const label = row.kind || 'knows';
    const p = pairs.get(key);
    if (!p.kinds.includes(label)) p.kinds.push(label);
  }
  const edges = [];
  for (const p of pairs.values()) {
    const A = pos.get(p.a);
    const B = pos.get(p.b);
    A.degree++;
    B.degree++;
    edges.push({ ...p, x1: A.x, y1: A.y, x2: B.x, y2: B.y, mx: (A.x + B.x) / 2, my: (A.y + B.y) / 2 });
  }
  return { size, nodes, edges };
}

/**
 * A safe download file name: letters, digits, spaces, dashes and underscores; never empty.
 * @param {string} name
 * @param {string} ext without the dot
 * @returns {string}
 */
export function safeFileName(name, ext) {
  const base = str(name).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 80) || 'untitled';
  return ext ? `${base}.${ext}` : base;
}

/**
 * Move one item of a list to another index (clamped). Returns a new array.
 * @param {any[]} list
 * @param {number} from
 * @param {number} to
 * @returns {any[]}
 */
export function moveItem(list, from, to) {
  const out = (Array.isArray(list) ? list : []).slice();
  if (from < 0 || from >= out.length) return out;
  const dest = Math.max(0, Math.min(out.length - 1, to));
  if (dest === from) return out;
  const [item] = out.splice(from, 1);
  out.splice(dest, 0, item);
  return out;
}

/**
 * Expression ids that have no sprite yet.
 * @param {object} entry character entry
 * @param {string[]} ids every expression id
 * @returns {string[]}
 */
export function missingExpressions(entry, ids) {
  const have = (entry && entry.fields && entry.fields.expressions) || {};
  return (ids || []).filter((id) => !have[id]);
}

/**
 * Initials for a placeholder portrait ("Mira Lark" -> "ML").
 * @param {string} name
 * @returns {string}
 */
export function initials(name) {
  const parts = str(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

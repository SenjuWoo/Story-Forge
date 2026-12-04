// Name resolution and linking for forge.js: relations by name, location links (two-way), home
// and work places on characters, and the mapping of task output / starter seeds into Entries.

import { newEntry, newBeat, entriesOfType } from './schema.js';
import { normalizeForMatch } from './prompt-render.js';

const ARTICLES = /^(?:the|a|an|le|la|les|el|los|las|der|die|das|il|lo)\s+/;
const TITLES = new Set(['ser', 'sir', 'lady', 'lord', 'dame', 'queen', 'king', 'prince', 'princess', 'brother', 'sister', 'father',
  'mother', 'inspector', 'detective', 'doctor', 'dr', 'mr', 'mrs', 'ms', 'miss', 'captain', 'chancellor', 'professor', 'saint', 'st']);

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * Normalise a name for tolerant comparison: lower case, typographic apostrophes unified,
 * possessive/punctuation dropped, a leading article removed, whitespace collapsed.
 * @param {string} name
 * @returns {string}
 */
export function normalizeName(name) {
  return normalizeForMatch(name)
    .replace(/[^\p{L}\p{N}'\s-]+/gu, ' ')
    .replace(/'s\b/g, 's')
    .replace(/'/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(ARTICLES, '');
}

function tokens(name) {
  return normalizeName(name).split(/[\s-]+/).filter((t) => t && !TITLES.has(t));
}

/**
 * Find a codex entry by a loosely written name: exact name/alias (case, articles, punctuation
 * ignored), then a unique entry whose name tokens contain every token of the query ("Maren" ->
 * "Maren Holt", "Inspector Pike" -> "Inspector Halloran Pike"), then a unique entry whose
 * aliases partially match. Ambiguous partial matches resolve to null.
 * @param {object} project
 * @param {string} name
 * @param {{ types?: string[], excludeId?: string }} [opts]
 * @returns {object|null} Entry
 */
export function resolveName(project, name, { types = null, excludeId = null } = {}) {
  const q = normalizeName(name);
  if (!q) return null;
  const pool = (Array.isArray(project && project.codex) ? project.codex : [])
    .filter((e) => e && e.id !== excludeId && (!types || types.includes(e.type)));
  const exact = pool.filter((e) => normalizeName(e.name) === q || (e.aliases || []).some((a) => normalizeName(a) === q));
  if (exact.length) return exact[0];
  const qt = tokens(name);
  if (!qt.length) return null;
  const covers = (label) => {
    const et = tokens(label);
    return et.length > 0 && qt.every((t) => et.includes(t));
  };
  const byName = pool.filter((e) => covers(e.name));
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) return null;
  const reverse = pool.filter((e) => {
    const et = tokens(e.name);
    return et.length > 0 && et.every((t) => qt.includes(t));
  });
  if (reverse.length === 1) return reverse[0];
  const byAlias = pool.filter((e) => (e.aliases || []).some((a) => covers(a)));
  return byAlias.length === 1 ? byAlias[0] : null;
}

/**
 * Resolve every character relation's targetName to a targetId (idempotent: valid ids stay, a
 * character never links to itself). Fills an empty targetName from the linked entry.
 * @param {object} project
 * @returns {number} relations newly linked
 */
export function linkRelations(project) {
  let linked = 0;
  const ids = new Set((project.codex || []).map((e) => e.id));
  for (const c of entriesOfType(project, 'character')) {
    for (const r of (c.fields && c.fields.relations) || []) {
      if (r.targetId && ids.has(r.targetId) && r.targetId !== c.id) {
        if (!str(r.targetName)) r.targetName = (project.codex.find((e) => e.id === r.targetId) || {}).name || '';
        continue;
      }
      if (r.targetId === c.id || (r.targetId && !ids.has(r.targetId))) r.targetId = null;
      const t = resolveName(project, r.targetName, { types: ['character'], excludeId: c.id })
        || resolveName(project, r.targetName, { excludeId: c.id });
      if (t) {
        r.targetId = t.id;
        linked++;
      }
    }
  }
  return linked;
}

/**
 * Turn location `fields.links` (names or ids) into ids of other locations, two-way; names that do
 * not resolve are kept in `fields.unlinked` and retried on the next call. Characters' home and work
 * place names (`fields.ext.home`, `fields.ext.work`) become `fields.homeId` and `fields.ext.workId`.
 * Idempotent.
 * @param {object} project
 * @returns {{ links: number, homes: number }}
 */
export function linkLocations(project) {
  const places = entriesOfType(project, 'location');
  const placeIds = new Set(places.map((p) => p.id));
  const resolvePlace = (name, selfId) => (placeIds.has(name) && name !== selfId
    ? places.find((p) => p.id === name)
    : resolveName(project, name, { types: ['location'], excludeId: selfId }));
  for (const p of places) {
    const f = p.fields;
    const ids = [];
    const unlinked = [];
    for (const raw of [...(f.links || []), ...(Array.isArray(f.unlinked) ? f.unlinked : [])]) {
      const name = str(raw);
      if (!name) continue;
      const hit = resolvePlace(name, p.id);
      if (hit) {
        if (!ids.includes(hit.id)) ids.push(hit.id);
      } else if (!placeIds.has(name) && name !== p.id && !unlinked.includes(name)) {
        unlinked.push(name);
      }
    }
    f.links = ids;
    if (unlinked.length) f.unlinked = unlinked;
    else delete f.unlinked;
  }
  let links = 0;
  for (const p of places) {
    for (const id of p.fields.links) {
      const other = places.find((x) => x.id === id);
      if (other && !other.fields.links.includes(p.id)) other.fields.links.push(p.id);
    }
    links += p.fields.links.length;
  }
  let homes = 0;
  for (const c of entriesOfType(project, 'character')) {
    const f = c.fields;
    if (!f.ext || typeof f.ext !== 'object') f.ext = {};
    if (!(f.homeId && placeIds.has(f.homeId)) && str(f.ext.home)) {
      const h = resolvePlace(str(f.ext.home), null);
      f.homeId = h ? h.id : null;
    }
    if (!(f.ext.workId && placeIds.has(f.ext.workId)) && str(f.ext.work)) {
      const w = resolvePlace(str(f.ext.work), null);
      if (w) f.ext.workId = w.id;
    }
    if (f.homeId) homes++;
  }
  // Living world (0.3.0): place parents, people's factions and faction rivals given as names become ids.
  for (const p of places) {
    const parent = str(p.fields.parentId);
    if (parent && !placeIds.has(parent)) {
      const hit = resolvePlace(parent, p.id);
      if (hit) p.fields.parentId = hit.id;
    }
  }
  const factions = entriesOfType(project, 'faction');
  const factionIds = new Set(factions.map((x) => x.id));
  const resolveFaction = (name, selfId = null) => (factionIds.has(name) ? factions.find((x) => x.id === name) : resolveName(project, name, { types: ['faction'], excludeId: selfId }));
  for (const c of entriesOfType(project, 'character')) {
    const raw = str(c.fields.factionId);
    if (raw && !factionIds.has(raw)) {
      const hit = resolveFaction(raw);
      if (hit) c.fields.factionId = hit.id;
    }
  }
  for (const fx of factions) {
    if (!Array.isArray(fx.fields.rivalIds) || !fx.fields.rivalIds.length) continue;
    fx.fields.rivalIds = fx.fields.rivalIds.map((r) => {
      const hit = resolveFaction(str(r), fx.id);
      return hit && hit.id !== fx.id ? hit.id : str(r);
    });
  }
  return { links: links / 2, homes };
}

const strings = (v) => (Array.isArray(v) ? v : (str(v) ? [v] : [])).map(str).filter(Boolean);

/**
 * Character Entry from a forge.character sheet or a starter cast seed (not yet added).
 * @param {object} sheet
 * @param {{ name?: string, role?: string, oneLine?: string }} [fallback]
 * @returns {object} Entry
 */
export function characterFromSheet(sheet, fallback = {}) {
  const s = sheet && typeof sheet === 'object' ? sheet : {};
  const name = str(s.name) || str(fallback.name) || 'Unnamed';
  const aliases = [...new Set(strings(s.aliases))].filter((a) => normalizeName(a) !== normalizeName(name));
  const relations = (Array.isArray(s.relations) ? s.relations : [])
    .filter((r) => r && str(r.targetName || r.name))
    .map((r) => ({ targetId: null, targetName: str(r.targetName || r.name), kind: str(r.kind), note: str(r.note) }));
  const ext = {};
  if (str(s.home)) ext.home = str(s.home);
  if (str(s.work)) ext.work = str(s.work);
  // Living world (0.3.0): the faction a person belongs to (a name until linkLocations) and their role in it.
  const faction = {};
  if (str(s.faction)) faction.factionId = str(s.faction);
  if (str(s.factionRole)) faction.factionRole = str(s.factionRole);
  return newEntry('character', {
    name, aliases, summary: str(s.summary) || str(fallback.oneLine), tags: strings(s.tags),
    fields: {
      age: str(s.age), species: str(s.species), role: str(s.role) || str(fallback.role), pronouns: str(s.pronouns),
      occupation: str(s.occupation), appearance: str(s.appearance), visual: str(s.visual), voice: str(s.voice),
      personality: str(s.personality), drives: str(s.drives), secrets: str(s.secrets), backstory: str(s.backstory),
      intimacy: str(s.intimacy), speechSamples: strings(s.speechSamples), scenario: str(s.scenario),
      firstMessage: str(s.firstMessage), alternateGreetings: strings(s.alternateGreetings), goals: strings(s.goals),
      relations, schedule: str(s.schedule), ext, ...faction
    }
  });
}

/**
 * Location Entry from a forge.location reply or a starter place seed (links still names).
 * @param {object} data
 * @param {{ name?: string, kind?: string, oneLine?: string }} [fallback]
 * @returns {object} Entry
 */
export function locationFromData(data, fallback = {}) {
  const d = data && typeof data === 'object' ? data : {};
  // Living world (0.3.0): the place this one is inside (a name until linkLocations), who rules it, how many live there.
  const extra = {};
  if (str(d.parent)) extra.parentId = str(d.parent);
  const ext = {};
  if (str(d.controlledBy)) ext.controlledBy = str(d.controlledBy);
  if (Number(d.population) > 0) ext.population = Math.round(Number(d.population));
  if (Object.keys(ext).length) extra.ext = ext;
  return newEntry('location', {
    name: str(d.name) || str(fallback.name) || 'Unnamed place',
    summary: str(d.summary) || str(fallback.oneLine),
    fields: {
      kind: str(d.kind) || str(fallback.kind), description: str(d.description), atmosphere: str(d.atmosphere),
      visual: str(d.visual), features: strings(d.features), links: strings(d.links), ...extra
    }
  });
}

const LORE_TYPES = new Set(['lore', 'faction', 'item']);

/**
 * Lore/faction/item Entry from a forge.lore item or a starter lore seed. The type comes from
 * `type` (lore | faction | item), else 'faction' when the category says so, else 'lore'.
 * @param {object} data
 * @returns {object|null} Entry, or null when the item has no name
 */
export function loreFromData(data) {
  const d = data && typeof data === 'object' ? data : {};
  const name = str(d.name);
  if (!name) return null;
  const rawType = str(d.type).toLowerCase().split(/[\s|/,]+/)[0];
  const category = str(d.category);
  const type = LORE_TYPES.has(rawType) ? rawType : (category.toLowerCase() === 'faction' ? 'faction' : 'lore');
  const keys = [...new Set(strings(d.keys))].filter((k) => normalizeName(k) !== normalizeName(name));
  const fields = { category };
  if (type === 'item') fields.description = str(d.summary);
  if (type === 'faction') {
    // Living world (0.3.0): goals and methods drive its decisions; rivals start hostile (names until linkLocations).
    if (str(d.goals)) fields.goals = str(d.goals);
    if (str(d.methods)) fields.methods = str(d.methods);
    if (strings(d.rivals).length) fields.rivalIds = strings(d.rivals);
    if (d.start && typeof d.start === 'object') fields.ext = { start: { ...d.start } };
  }
  return newEntry(type, { name, keys, summary: str(d.summary), body: str(d.body), fields });
}

/**
 * Outline beats from a forge.outline reply or starter outline (empty items dropped).
 * @param {object[]} items
 * @returns {object[]} Beat[]
 */
export function beatsFromData(items) {
  return (Array.isArray(items) ? items : [])
    .filter((b) => b && (str(b.title) || str(b.summary)))
    .map((b) => newBeat({ title: str(b.title), summary: str(b.summary) }));
}

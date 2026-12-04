// Living world: the static picture of a project the simulation runs on (characters, places, the
// location graph, parsed schedules), the clock, starting relations and the pause error.

import { clamp, uid } from './util.js';
import { DAY_PARTS } from '../data/simrules.js';
import { normalizeName, resolveEntry, shortName, hasWord } from './sim-names.js';
import { buildTree } from './sim-places.js';

/** Thrown by tickSim when the simulation must stop: code call_cap | rate_limit | aborted. */
export class SimPaused extends Error {
  /**
   * @param {'call_cap'|'rate_limit'|'aborted'} code
   * @param {string} [message]
   * @param {{ retryAfter?: number|null, cause?: unknown }} [info]
   */
  constructor(code, message, info = {}) {
    super(message || code);
    this.name = 'SimPaused';
    this.code = code;
    this.retryAfter = info.retryAfter === undefined ? null : info.retryAfter;
    if (info.cause !== undefined) this.cause = info.cause;
  }
}

/** Thrown for invalid interventions and missing simulations: code no_sim | bad_action | empty. */
export class SimError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SimError';
    this.code = code;
  }
}

/** Absolute sim minutes from a clock. */
export function clockT(clock) {
  const c = clock || {};
  return ((Number(c.day) || 1) - 1) * 1440 + (Number(c.minute) || 0);
}

/** Day part object for a minute of the day. */
export function partAt(minute) {
  const m = ((Math.floor(Number(minute) || 0) % 1440) + 1440) % 1440;
  return DAY_PARTS.find((p) => m >= p.from && m < p.to) || DAY_PARTS[0];
}

/** "14:30" for a minute of the day. */
export function hhmm(minute) {
  const m = ((Math.floor(Number(minute) || 0) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** "Day 2 14:30" for an absolute time. */
export function stamp(t) {
  const n = Math.max(0, Math.floor(Number(t) || 0));
  return `Day ${Math.floor(n / 1440) + 1} ${hhmm(n % 1440)}`;
}

/** Work parts of the day (where `work` applies). */
export const WORK_PARTS = ['morning', 'afternoon'];

const PART_WORDS = [
  ['late night', ['late']], ['late', ['late']], ['early morning', ['morning']], ['morning', ['morning']],
  ['midday', ['afternoon']], ['noon', ['afternoon']], ['afternoon', ['afternoon']], ['daytime', ['morning', 'afternoon']],
  ['day', ['morning', 'afternoon']], ['evening', ['evening']], ['nights', ['night', 'late']], ['night', ['night', 'late']]
];
const SLEEP_RE = /\b(asleep|sleeps?|sleeping|bed|in bed)\b/i;
const AWAKE_RE = /\b(awake|sleepless|does not sleep|never sleeps|up all night)\b/i;
const HOME_RE = /\b(home|house|flat|apartment|quarters|room|bed)\b/i;
const WORK_RE = /\b(work|works|working|job|shop|office|shift)\b/i;

/**
 * Parse a free-text schedule ("morning: the harbour mending nets; afternoon: ...") into day-part
 * segments. Labels: morning, afternoon, evening, night (also covers late), late / late night, day.
 * @param {string} text
 * @returns {{ [partId: string]: string }} raw segment text per DAY_PARTS id
 */
export function parseScheduleText(text) {
  const s = String(text || '');
  const out = {};
  const labels = PART_WORDS.map(([w]) => w.replace(' ', '\\s+')).join('|');
  const re = new RegExp(`(?:^|[;\\n.,]|\\s)(${labels})\\s*(?:[:=\\-\u2013\u2014]|\\bat\\b|\\bin\\b)`, 'gi');
  const hits = [];
  let m;
  while ((m = re.exec(s))) hits.push({ label: m[1].toLowerCase().replace(/\s+/g, ' '), start: m.index + m[0].length, at: m.index });
  for (let i = 0; i < hits.length; i++) {
    const seg = s.slice(hits[i].start, i + 1 < hits.length ? hits[i + 1].at : s.length).replace(/^[\s:;,.-]+|[\s;,.]+$/g, '');
    const parts = (PART_WORDS.find(([w]) => w === hits[i].label) || [null, []])[1];
    for (const p of parts) {
      // An explicit "late" label wins over the "night" label's coverage of late.
      if (p === 'late' && out.late !== undefined && hits[i].label.startsWith('night')) continue;
      out[p] = seg;
    }
  }
  return out;
}

/**
 * Find the location named in a text: longest full-name match (case-insensitive, article optional),
 * then a distinctive word match ("cottage" -> "Renn's Cottage").
 * @param {object[]} locs location entries
 * @param {string} text
 * @returns {object|null}
 */
export function locationInText(locs, text) {
  const t = normalizeName(text);
  if (!t) return null;
  let best = null;
  let bestLen = 0;
  for (const l of locs) {
    for (const n of [l.name, ...(l.aliases || [])]) {
      const nn = normalizeName(n);
      const bare = nn.replace(/^(the|a|an)\s+/, '');
      for (const cand of [nn, bare]) {
        if (cand.length >= 3 && cand.length > bestLen && hasWord(t, cand)) {
          best = l;
          bestLen = cand.length;
        }
      }
    }
  }
  if (best) return best;
  const stop = new Set(['the', 'old', 'new', 'and', 'of', 'house', 'room', 'place', 'home']);
  const words = t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !stop.has(w));
  const hits = locs.filter((l) => normalizeName(l.name).split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/'s$/, '')).some((w) => w.length >= 4 && !stop.has(w) && words.includes(w)));
  return hits.length === 1 ? hits[0] : null;
}

function linkIds(loc, locs, byId) {
  const out = [];
  for (const raw of Array.isArray(loc.fields && loc.fields.links) ? loc.fields.links : []) {
    const id = byId.has(raw) ? raw : (resolveEntry(locs, raw) || {}).id;
    if (id && id !== loc.id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Static world view for one tick. Characters and places in codex order, limited to the world's
 * cast and places subsets (`sim.castIds`, `sim.placeIds`: null = all; a chosen place brings
 * everything inside it). Entries born in another world (`fields.ext.worldId`) stay out.
 * @param {object} project
 * @param {object} [simArg] the world (default project.sim; createSim passes the new one)
 */
export function buildWorld(project, simArg) {
  const sim = simArg === undefined ? (project && project.sim) : simArg;
  const codex = Array.isArray(project && project.codex) ? project.codex : [];
  const ownWorld = (e) => {
    const ext = (e.fields && e.fields.ext) || {};
    const tag = ext.worldId;
    return !tag || (sim && (tag === sim.id || (Array.isArray(ext.worldIds) && ext.worldIds.includes(sim.id))));
  };
  let chars = codex.filter((e) => e && e.type === 'character' && e.enabled !== false && ownWorld(e));
  let locs = codex.filter((e) => e && e.type === 'location' && e.enabled !== false && ownWorld(e));
  if (sim && Array.isArray(sim.castIds)) {
    const keep = new Set(sim.castIds);
    chars = chars.filter((c) => keep.has(c.id) || (c.fields && c.fields.ext && c.fields.ext.worldId === sim.id));
  }
  // 0.4.0: people a leader fired, exiled or threw out (`sim.goneIds`) have left this world.
  if (sim && Array.isArray(sim.goneIds) && sim.goneIds.length) {
    const gone = new Set(sim.goneIds);
    chars = chars.filter((c) => !gone.has(c.id));
  }
  if (sim && Array.isArray(sim.placeIds)) {
    const all = new Map(locs.map((l) => [l.id, l]));
    const fullTree = buildTree(locs, all);
    const keep = new Set();
    for (const id of sim.placeIds) {
      if (!all.has(id)) continue;
      const stack = [id];
      while (stack.length) {
        const cur = stack.pop();
        if (keep.has(cur)) continue;
        keep.add(cur);
        stack.push(...(fullTree.children.get(cur) || []));
      }
    }
    locs = locs.filter((l) => keep.has(l.id) || (l.fields && l.fields.ext && l.fields.ext.worldId === sim.id));
    // A places subset without its own cast list brings the people who live there (and the homeless).
    if (!Array.isArray(sim.castIds)) {
      const kept = new Set(locs.map((l) => l.id));
      chars = chars.filter((c) => !(c.fields && c.fields.homeId && all.has(c.fields.homeId)) || kept.has(c.fields.homeId));
    }
  }
  const charById = new Map(chars.map((c) => [c.id, c]));
  const locById = new Map(locs.map((l) => [l.id, l]));
  const adj = new Map(locs.map((l) => [l.id, new Set()]));
  for (const l of locs) {
    for (const id of linkIds(l, locs, locById)) {
      adj.get(l.id).add(id);
      adj.get(id).add(l.id);
    }
  }
  const factions = codex.filter((e) => e && e.type === 'faction' && e.enabled !== false && ownWorld(e));
  const items = codex.filter((e) => e && e.type === 'item' && e.enabled !== false && ownWorld(e));
  const w = {
    project, sim, chars, locs, charById, locById, adj, home: new Map(), work: new Map(), schedule: new Map(),
    tree: buildTree(locs, locById), factions, factionById: new Map(factions.map((f) => [f.id, f])), items
  };
  for (const c of chars) {
    const f = c.fields || {};
    const home = locById.has(f.homeId) ? f.homeId : null;
    const workId = f.ext && locById.has(f.ext.workId) ? f.ext.workId : null;
    w.home.set(c.id, home);
    w.work.set(c.id, workId);
    w.schedule.set(c.id, parseSchedule(w, c));
  }
  // Characters with no home: the schedule's night place, else a stable pick from the places.
  for (const c of chars) {
    if (w.home.get(c.id) || !locs.length) continue;
    const night = w.schedule.get(c.id).night;
    w.home.set(c.id, (night && night.locationId) || locs[stableIndex(c.id, locs.length)].id);
  }
  return w;
}

function stableIndex(id, n) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % n;
}

function parseSchedule(w, c) {
  const f = c.fields || {};
  const raw = parseScheduleText(f.schedule);
  const anyLabel = Object.keys(raw).length > 0;
  const out = {};
  for (const p of DAY_PARTS) {
    let text = raw[p.id];
    if (text === undefined && !anyLabel && f.schedule && WORK_PARTS.includes(p.id)) text = f.schedule;
    const seg = { text: text || '', locationId: null, sleep: false, awake: false, named: false };
    if (text) {
      const loc = locationInText(w.locs, text);
      seg.sleep = SLEEP_RE.test(text) && !AWAKE_RE.test(text);
      seg.awake = AWAKE_RE.test(text);
      if (loc) {
        seg.locationId = loc.id;
        seg.named = true;
      } else if (HOME_RE.test(text) || seg.sleep) {
        seg.locationId = w.home.get(c.id) || null;
      } else if (WORK_RE.test(text)) {
        seg.locationId = w.work.get(c.id) || null;
      }
    }
    out[p.id] = seg;
  }
  return out;
}

/**
 * Where a character means to be in a day part: the schedule's place, else home at night, work
 * (or home) in work hours, null (free) in the evening.
 */
export function intendedPlace(w, charId, partId) {
  const seg = (w.schedule.get(charId) || {})[partId] || {};
  if (seg.locationId && w.locById.has(seg.locationId)) return seg.locationId;
  if (partId === 'night' || partId === 'late') return w.home.get(charId) || null;
  if (WORK_PARTS.includes(partId)) return w.work.get(charId) || w.home.get(charId) || null;
  return null;
}

/** Schedule segment for a character and part ({ text, locationId, sleep, awake, named }). */
export function segmentFor(w, charId, partId) {
  return (w.schedule.get(charId) || {})[partId] || { text: '', locationId: null, sleep: false, awake: false, named: false };
}

/**
 * Next hop from `from` toward `to` over the location graph (BFS, codex order breaks ties). When
 * no linked route exists (or either end has no links) the target is reachable directly.
 */
export function nextHop(w, from, to) {
  if (!to || from === to) return to || from;
  if (!w.locById.has(from)) return to;
  const start = w.adj.get(from);
  if (!start || !start.size || !(w.adj.get(to) || new Set()).size) return to;
  const prev = new Map([[from, null]]);
  const queue = [from];
  const order = new Map(w.locs.map((l, i) => [l.id, i]));
  while (queue.length) {
    const cur = queue.shift();
    if (cur === to) break;
    const next = [...(w.adj.get(cur) || [])].sort((a, b) => order.get(a) - order.get(b));
    for (const n of next) {
      if (!prev.has(n)) {
        prev.set(n, cur);
        queue.push(n);
      }
    }
  }
  if (!prev.has(to)) return to;
  let step = to;
  while (prev.get(step) !== from) step = prev.get(step);
  return step;
}

/** Places reachable in one step: linked neighbours, else every other place. */
export function neighbours(w, from) {
  const linked = [...(w.adj.get(from) || [])];
  if (linked.length) return w.locs.filter((l) => linked.includes(l.id)).map((l) => l.id);
  return w.locs.filter((l) => l.id !== from).map((l) => l.id);
}

/** Short display name of a character id (or the id when unknown). */
export function nameOf(w, charId) {
  const c = w.charById.get(charId);
  return c ? shortName(c.name) : 'Someone';
}

/** Place name for templates: "the Harbour" mid-sentence. */
export function placeOf(w, locId, { midSentence = true } = {}) {
  const l = w.locById.get(locId);
  if (!l) return 'somewhere';
  return midSentence ? String(l.name).replace(/^The /, 'the ') : l.name;
}

/** Fill an ACTIVITIES / SMALL_TALK line. A sentence-initial "the" is capitalised again. */
export function fillLine(line, vars) {
  const out = String(line || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** New SimEvent (ids random; everything else deterministic). */
export function makeEvent(t, type, { actorId = null, targetId = null, locationId = null, text = '' } = {}) {
  return { id: uid('ev_'), t, type, actorId, targetId, locationId, text: String(text || '').trim() };
}

// Starting feelings from relation kind and note text. Each rule adds to the three axes.
const REL_RULES = [
  [/\b(lovers?|in love|beloved|loves?|loved|wife|husband|spouse|fianc[eé]e?|sweetheart|the one it wants)\b/i, 45, 25, 55],
  [/\b(former lover|ex)\b/i, 10, 0, 20],
  [/\b(friends?|ally|allies|confessor|mentor|daughter|son|sister|brother|family|kin|spiritual)\b/i, 30, 30, 0],
  [/\bpartners?\b/i, 30, 25, 5],
  [/\b(rivals?|enem(y|ies)|nemesis|suspects?|threat|obstacle|target|dread|hates?|adversar(y|ies)|nuisance)\b/i, -25, -30, 0],
  [/\b(neighbou?rs?|client|employer|landlady|landlord|handler|colleague|hired hand|asset|newcomer|tool|liege)\b/i, 5, 5, 0],
  [/\b(trusts?|relies on|confides)\b/i, 5, 20, 0],
  [/\b(does not trust|doesn't trust|distrusts|not trust|lying|lies to|betray)\b/i, -5, -40, 0],
  [/\b(fears?|afraid|frightened)\b/i, -10, -15, 0],
  [/\b(likes?|fond|respects?|admires?|grateful|kinder)\b/i, 15, 10, 0],
  [/\b(curious|interested|fascinated|cannot stop watching|can't stop watching|more interested)\b/i, 5, 0, 15],
  [/\b(would die for|devoted|give his other eye|give her other eye)\b/i, 25, 20, 0],
  [/\b(resents?|despises?|contempt|furious)\b/i, -25, -10, 0]
];

/**
 * Rough starting relation numbers (-100..100) from a codex relation's kind and note.
 * @param {{ kind?: string, note?: string }} rel
 */
export function seedRelation(rel) {
  const text = `${rel && rel.kind ? rel.kind : ''}. ${rel && rel.note ? rel.note : ''}`;
  let affinity = 0;
  let trust = 0;
  let attraction = 0;
  for (const [re, a, t, x] of REL_RULES) {
    if (re.test(text)) {
      affinity += a;
      trust += t;
      attraction += x;
    }
  }
  const note = [rel && rel.kind, rel && rel.note].filter(Boolean).join(': ');
  return { affinity: clamp(affinity, -100, 100), trust: clamp(trust, -100, 100), attraction: clamp(attraction, -100, 100), note };
}

/** Relation record of `a` toward `b`, created when missing. */
export function relationOf(agent, otherId) {
  if (!agent.relations || typeof agent.relations !== 'object') agent.relations = {};
  if (!agent.relations[otherId]) agent.relations[otherId] = { affinity: 0, trust: 0, attraction: 0, note: '' };
  return agent.relations[otherId];
}

/** Add deltas to a relation, each delta clamped to `perChange`, totals to -100..100. */
export function shiftRelation(agent, otherId, { affinity = 0, trust = 0, attraction = 0, note = '' } = {}, perChange = 20) {
  const r = relationOf(agent, otherId);
  const d = (v) => Math.round(clamp(Number(v) || 0, -perChange, perChange));
  r.affinity = clamp(r.affinity + d(affinity), -100, 100);
  r.trust = clamp(r.trust + d(trust), -100, 100);
  r.attraction = clamp(r.attraction + d(attraction), -100, 100);
  if (note && String(note).trim()) r.note = String(note).trim().slice(0, 200);
  return r;
}

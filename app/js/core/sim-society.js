// Living world: actors beyond named people. At city scale and up, codex factions and the crowds of
// the larger places act: factions hold resources (treasury, food, force, influence), stances toward
// each other (affinity, trust, tension, treaty, war), a goal and one decision per tick; crowds have
// a population, mood, wealth, loyalty to whoever controls the place and a few traits. World events
// (elections, coups, festivals, shortages, epidemics, disasters, battles, marriages, scandals...)
// are data rows with conditions and effects (WORLD_EVENTS plus the world's own `customEvents`).
// Ongoing states, blessings and curses, weather and tracked items live here too.
// Every random draw comes from tc.wr, the world's second rng stream, so a town without actors
// keeps exactly the 0.2.0 sequence of the main stream.

import { clamp } from './util.js';
import {
  FACTION_ACTIONS, WORLD_EVENTS, STATE_EFFECTS, WAR_LINES, BLESSINGS, WEATHER, CROWD_TRAITS, SIM_DEFAULTS, NEEDS
} from '../data/simrules.js';
import { addMemory } from './sim-memory.js';
import { resolveEntry, clip, normalizeName, hasWord } from './sim-names.js';
import { nameOf, placeOf, fillLine, makeEvent, locationInText, shiftRelation } from './sim-world.js';
import { isWithin, peopleIn } from './sim-places.js';
import { calendar } from './sim-scale.js';
import { addCompany, companyFacts, companyLineVars } from './sim-company.js';

export const RESOURCES = ['treasury', 'food', 'force', 'influence'];
const CROWD_KEYS = ['mood', 'wealth', 'loyalty'];
const NEED_IDS = new Set(NEEDS.map((n) => n.id));

const finite = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;

// ---------- setup ----------

function textOf(e) {
  const f = e.fields || {};
  return [e.summary, e.body, f.goals, f.methods, f.description, f.kind].filter(Boolean).join(' ').toLowerCase();
}

const CUES = [
  [/\b(army|armies|soldiers?|military|legion|knights?|guard|militia|warband|mercenar\w*|gang|enforcers?|navy|fleet)\b/, 'force', 18],
  [/\b(trade|merchants?|coin|bank\w*|guild|money|gold|tax\w*|commerce|utility|company|syndicate|debt)\b/, 'treasury', 18],
  [/\b(church|faith|priests?|temple|cult|order|court|crown|throne|council|parliament|press|rumou?rs?|spies)\b/, 'influence', 15],
  [/\b(farms?|grain|harvest|fields|granar\w*|fishing|herds?)\b/, 'food', 18]
];

/** Starting state of a faction actor from its codex entry (text cues, `fields.ext.start`, jitter). */
export function seedFaction(w, f, wr) {
  const text = textOf(f);
  const res = {};
  for (const r of RESOURCES) res[r] = 45 + wr.int(21) - 10;
  for (const [re, key, add] of CUES) if (re.test(text)) res[key] += add;
  const start = f.fields && f.fields.ext && f.fields.ext.start;
  if (start && typeof start === 'object') for (const r of RESOURCES) if (Number.isFinite(Number(start[r]))) res[r] = Number(start[r]);
  for (const r of RESOURCES) res[r] = clamp(Math.round(res[r]), 0, 100);
  const goal = String((f.fields && f.fields.goals) || '').split(/[.;\n]/)[0].trim();
  return { ...res, stances: {}, goal: clip(goal, 140), lastAction: '', leaderId: leaderOf(w, f.id), lastT: null };
}

const LEADER_RE = /\b(leader|head|chief|queen|king|monarch|ruler|chancellor|boss|general|captain|master|matriarch|patriarch|president|prince(ss)?|high|lord|lady|archbishop|commander|founder)\b/i;

/** The member whose role reads as a leader (first in codex order), else the first member, else null. */
export function leaderOf(w, factionId) {
  const members = w.chars.filter((c) => factionOfChar(w, c) === factionId);
  const lead = members.find((c) => LEADER_RE.test(String((c.fields && c.fields.factionRole) || '')));
  return (lead || members[0] || {}).id || null;
}

/** A character's faction id (fields.factionId as an id or a name), or null. */
export function factionOfChar(w, c) {
  const raw = c && c.fields && c.fields.factionId;
  if (!raw) return null;
  if (w.factionById.has(raw)) return raw;
  return (resolveEntry(w.factions, raw) || {}).id || null;
}

function mentions(text, name) {
  const n = normalizeName(name).replace(/^(the|a|an)\s+/, '');
  return n.length >= 3 && hasWord(text, n);
}

/** Starting stance of `a` toward `b`: rivals hostile, named allies friendly, the rest lukewarm. */
export function seedStance(a, b, wr) {
  const rivals = new Set([...(a.fields.rivalIds || []), ...(b.fields.rivalIds || [])]);
  const ta = textOf(a);
  const st = { affinity: wr.int(21) - 10, trust: wr.int(21) - 10, tension: 15 + wr.int(16), war: false, treaty: '' };
  if (rivals.has(a.id) || rivals.has(b.id) || ((a.fields.rivalIds || []).some((x) => normalizeName(x) === normalizeName(b.name)))) {
    st.affinity -= 35; st.trust -= 25; st.tension += 40;
  }
  if (mentions(ta, b.name)) {
    if (/\b(ally|allies|allied|friends?|partners?|serves?|loyal)\b/.test(ta)) { st.affinity += 35; st.trust += 25; st.tension -= 10; } else if (/\b(enem\w+|rival\w*|hates?|war|against|overthrow|destroy|crush)\b/.test(ta)) { st.affinity -= 25; st.tension += 30; }
  }
  st.affinity = clamp(st.affinity, -100, 100);
  st.trust = clamp(st.trust, -100, 100);
  st.tension = clamp(st.tension, 0, 100);
  return st;
}

/** Places that carry a crowd: the top two levels (all places in a flat world). */
export function crowdPlaces(w) {
  return w.locs.filter((l) => (w.tree.depth.get(l.id) || 0) <= 1).map((l) => l.id);
}

const RICH = /\b(palace|spire|penthouse|noble|manor|royal|solar|rich|gilded|capital|citadel)\b/i;
const POOR = /\b(slum|ward|dock|market|tenement|camp|barge|warren|undercity|mines?)\b/i;

/** Starting crowd of a place (`fields.ext.population` wins), its traits and who controls it. */
export function seedCrowd(w, sim, scale, l, wr) {
  const d = w.tree.depth.get(l.id) || 0;
  const base = (Array.isArray(scale.population) && scale.population.length ? scale.population[Math.min(d, scale.population.length - 1)] : 1000) || 1000;
  const ext = (l.fields && l.fields.ext) || {};
  const kind = `${l.fields && l.fields.kind} ${l.name}`;
  const factor = /\bcapital\b/i.test(kind) ? 3 : /\b(village|hamlet|outpost|camp|house|cottage|shrine)\b/i.test(kind) ? 0.15 : 1;
  const population = Number(ext.population) > 0 ? Math.round(Number(ext.population)) : Math.max(10, Math.round(base * factor * (0.6 + wr.next() * 0.8)));
  let wealth = 50 + wr.int(31) - 15;
  if (RICH.test(kind)) wealth += 20;
  if (POOR.test(kind)) wealth -= 18;
  const traits = wr.shuffle(CROWD_TRAITS).slice(0, 2);
  return {
    population, mood: 50 + wr.int(21) - 10, wealth: clamp(wealth, 0, 100), loyalty: 50 + wr.int(21) - 10, traits,
    controllerId: controllerFor(w, sim, l)
  };
}

/** Who controls a place: `fields.ext.controlledBy` (id or name), else the faction with most members living there, else the parent's. */
export function controllerFor(w, sim, l) {
  const ext = (l.fields && l.fields.ext) || {};
  if (ext.controlledBy) {
    const id = w.factionById.has(ext.controlledBy) ? ext.controlledBy : (resolveEntry(w.factions, ext.controlledBy) || {}).id;
    if (id) return id;
  }
  const counts = new Map();
  for (const c of w.chars) {
    const fid = factionOfChar(w, c);
    const home = w.home.get(c.id);
    if (fid && home && isWithin(w, home, l.id)) counts.set(fid, (counts.get(fid) || 0) + 1);
  }
  let best = null;
  let n = 0;
  for (const f of w.factions) if ((counts.get(f.id) || 0) > n) { n = counts.get(f.id); best = f.id; }
  if (best) return best;
  const p = w.tree.parent.get(l.id);
  if (p && sim.crowds[p]) return sim.crowds[p].controllerId || null;
  const text = textOf(l);
  const named = w.factions.find((f) => mentions(text, f.name));
  return named ? named.id : null;
}

/** Item state from the codex: owner (a character in this world) and where it lies. */
function seedItem(w, sim, it) {
  const owner = it.fields && it.fields.ownerId && w.charById.has(it.fields.ownerId) ? it.fields.ownerId : null;
  const at = owner && sim.agents[owner] ? sim.agents[owner].locationId : (locationInText(w.locs, `${it.fields && it.fields.description} ${it.summary}`) || {}).id || null;
  return { ownerId: owner, locationId: at || null };
}

/**
 * Create missing faction, crowd and item states (and stances between factions). Factions and crowds
 * exist at scales with actors; items at every scale. Never removes state.
 */
export function ensureSociety(w, sim, scale, wr) {
  if (!sim.items || typeof sim.items !== 'object') sim.items = {};
  for (const it of w.items) if (!sim.items[it.id]) sim.items[it.id] = seedItem(w, sim, it);
  if (!scale.actors) return;
  if (!sim.factions || typeof sim.factions !== 'object') sim.factions = {};
  if (!sim.crowds || typeof sim.crowds !== 'object') sim.crowds = {};
  for (const f of w.factions) if (!sim.factions[f.id]) sim.factions[f.id] = seedFaction(w, f, wr);
  for (const a of w.factions) {
    for (const b of w.factions) {
      if (a.id === b.id) continue;
      const fa = sim.factions[a.id];
      if (!fa.stances[b.id]) fa.stances[b.id] = seedStance(a, b, wr);
    }
  }
  // Parents first, so a district can inherit its city's ruler. A scale may keep some kinds of
  // place out of the crowds (`noCrowd`, a pattern: homes at the company scale).
  const skip = scale.noCrowd ? new RegExp(scale.noCrowd, 'i') : null;
  const ids = crowdPlaces(w).filter((id) => !skip || !skip.test(`${w.locById.get(id).fields && w.locById.get(id).fields.kind} ${w.locById.get(id).name}`))
    .sort((x, y) => (w.tree.depth.get(x) || 0) - (w.tree.depth.get(y) || 0));
  for (const id of ids) if (!sim.crowds[id]) sim.crowds[id] = seedCrowd(w, sim, scale, w.locById.get(id), wr);
}

// ---------- conditions and effects ----------

/** Stance of faction a toward b (created neutral when missing). */
export function stanceOf(sim, a, b) {
  const fa = sim.factions[a];
  if (!fa) return null;
  if (!fa.stances || typeof fa.stances !== 'object') fa.stances = {};
  if (!fa.stances[b]) fa.stances[b] = { affinity: 0, trust: 0, tension: 20, war: false, treaty: '' };
  return fa.stances[b];
}

function lookup(path, ctx) {
  const [head, key] = String(path).split('.');
  switch (head) {
    case 'crowd': return ctx.crowd ? ctx.crowd[key] : undefined;
    case 'faction': return ctx.faction ? ctx.faction[key] : undefined;
    case 'rival': return ctx.rival ? ctx.rival[key] : undefined;
    case 'stance': return ctx.stance ? ctx.stance[key] : undefined;
    case 'season': return ctx.season;
    case 'weather': return ctx.weather || 'fair';
    case 'couple': return ctx.couple ? ctx.couple[key] : undefined;
    case 'person': return ctx.person ? ctx.person[key] : undefined;
    case 'state': return !!(ctx.states && ctx.states.has(key));
    case 'company': return ctx.company ? ctx.company[key] : undefined;
    case 'lead': return ctx.lead ? ctx.lead[key] : undefined;
    default: return undefined;
  }
}

/**
 * One condition string ("crowd.mood < 30", "stance.war = true", "season in winter,autumn").
 * Unknown paths and missing subjects fail. Exported for tests and editors.
 */
export function checkCondition(cond, ctx) {
  const m = /^\s*([a-z]+(?:\.[a-z]+)?)\s*(<=|>=|!=|=|<|>|\bin\b)\s*(.+?)\s*$/i.exec(String(cond || ''));
  if (!m) return false;
  const have = lookup(m[1].toLowerCase(), ctx);
  if (have === undefined || have === null) return m[2] === '!=' ? true : (m[3] === 'false' && have !== undefined);
  const raw = m[3];
  const op = m[2].toLowerCase();
  if (op === 'in') return raw.split(',').map((x) => x.trim().toLowerCase()).includes(String(have).toLowerCase());
  const num = Number(raw);
  const want = raw === 'true' ? true : raw === 'false' ? false : Number.isFinite(num) && typeof have === 'number' ? num : raw.toLowerCase();
  const val = typeof have === 'string' ? have.toLowerCase() : have;
  switch (op) {
    case '<': return val < want;
    case '>': return val > want;
    case '<=': return val <= want;
    case '>=': return val >= want;
    case '=': return val === want;
    case '!=': return val !== want;
    default: return false;
  }
}

/** All conditions of a row hold. */
export function conditionsHold(row, ctx) {
  return (Array.isArray(row.when) ? row.when : []).every((c) => checkCondition(c, ctx));
}

function clampFaction(f) {
  for (const r of RESOURCES) f[r] = round1(clamp(finite(f[r], 50), 0, 100));
}

function clampCrowd(c) {
  for (const k of CROWD_KEYS) c[k] = round1(clamp(finite(c[k], 50), 0, 100));
  c.population = Math.max(0, Math.round(finite(c.population, 0)));
}

function clampStance(s) {
  s.affinity = round1(clamp(finite(s.affinity), -100, 100));
  s.trust = round1(clamp(finite(s.trust), -100, 100));
  s.tension = round1(clamp(finite(s.tension), 0, 100));
}

/** Named people an effect reaches: the couple or person, else everyone awake in the place, else everyone. */
function reached(tc, ctx) {
  if (ctx.people) return ctx.people.filter((id) => tc.sim.agents[id] && !tc.sim.agents[id].dead);
  const ids = tc.order.filter((id) => !tc.sim.agents[id].dead);
  if (!ctx.placeId) return ids;
  return ids.filter((id) => tc.sim.agents[id].locationId && isWithin(tc.w, tc.sim.agents[id].locationId, ctx.placeId));
}

/** Everyone awake in a place (deep; null = everywhere) remembers a line. */
export function rememberWithin(tc, placeId, text, importance, extra = []) {
  const seen = new Set();
  for (const id of [...extra, ...tc.order]) {
    const a = tc.sim.agents[id];
    if (!a || seen.has(id) || a.dead || a.asleep) continue;
    if (!extra.includes(id) && placeId && !(a.locationId && isWithin(tc.w, a.locationId, placeId))) continue;
    seen.add(id);
    addMemory(a, { t: tc.t, kind: 'event', text, importance });
  }
}

/** Log a world-level event (type `world`, optional factionId) and return it. */
export function worldRecord(tc, text, { placeId = null, factionId = null, actorId = null, targetId = null } = {}) {
  const ev = makeEvent(tc.t, 'world', { locationId: placeId, actorId, targetId, text });
  if (!ev.text) return null;
  if (factionId) ev.factionId = factionId;
  tc.sim.log.push(ev);
  tc.events.push(ev);
  return ev;
}

/** Kill a named person (the god tool, a riot, a plague): flag, memories for those close to them. */
export function killAgent(tc, id, cause = '') {
  const { sim, w } = tc;
  const a = sim.agents[id];
  if (!a || a.dead) return null;
  a.dead = true;
  a.asleep = false;
  a.diedT = tc.t;
  a.activity = 'dead';
  a.activityId = '';
  if (a.transit) delete a.transit;
  for (const [itemId, st] of Object.entries(sim.items || {})) if (st.ownerId === id) { st.ownerId = null; st.locationId = a.locationId; void itemId; }
  const name = nameOf(w, id);
  const text = cause ? `${name} is dead: ${cause}` : `${name} is dead.`;
  const ev = makeEvent(tc.t, 'world', { actorId: id, locationId: a.locationId, text });
  sim.log.push(ev);
  tc.events.push(ev);
  for (const [oid, o] of Object.entries(sim.agents)) {
    if (oid === id || o.dead) continue;
    const r = o.relations && o.relations[id];
    const close = r && (Math.abs(r.affinity) + Math.abs(r.attraction)) >= 40;
    const there = o.locationId && o.locationId === a.locationId && !o.asleep;
    if (close || there) addMemory(o, { t: tc.t, kind: 'event', text: close && r.affinity > 0 ? `${text} I cannot take it in.` : text, importance: close ? 9 : 7 });
  }
  return ev;
}

function pickStrongestOther(sim, factionIds, exceptId) {
  let best = null;
  let v = -Infinity;
  for (const id of factionIds) {
    if (id === exceptId || !sim.factions[id]) continue;
    const f = sim.factions[id];
    const s = finite(f.force) + finite(f.influence);
    if (s > v) { v = s; best = id; }
  }
  return best;
}

/**
 * Apply an effects object (see WORLD_EVENTS in data/simrules.js) in a context. Returns the
 * extra line variables it produced ({ name } for a new leader, { rival } for a coup).
 */
export function applyEffects(tc, effects, ctx, scaleK = 1) {
  const { sim, w } = tc;
  const out = {};
  if (!effects || typeof effects !== 'object') return out;
  const add = (obj, key, v) => { obj[key] = finite(obj[key], key === 'population' ? 0 : 50) + v; };
  for (const [path, raw] of Object.entries(effects)) {
    const v = typeof raw === 'number' ? raw * scaleK : raw;
    const [head, key] = path.split('.');
    if (head === 'crowd' && key) {
      for (const c of ctx.crowds || (ctx.crowd ? [ctx.crowd] : [])) {
        if (key === 'population') c.population = finite(c.population) * (1 + v / 100);
        else if (CROWD_KEYS.includes(key) && typeof v === 'number') add(c, key, v);
        clampCrowd(c);
      }
    } else if ((head === 'faction' || head === 'rival') && key && typeof v === 'number') {
      const f = head === 'faction' ? ctx.faction : ctx.rival;
      if (f && RESOURCES.includes(key)) { add(f, key, v); clampFaction(f); }
    } else if (head === 'stance' && key && ctx.factionId && ctx.rivalId) {
      for (const [a, b] of [[ctx.factionId, ctx.rivalId], [ctx.rivalId, ctx.factionId]]) {
        const s = stanceOf(sim, a, b);
        if (!s) continue;
        if (typeof v === 'number') s[key] = finite(s[key]) + v;
        else if (key === 'war') s.war = !!v;
        else s[key] = v;
        clampStance(s);
      }
    } else if (head === 'people' && key && NEED_IDS.has(key) && typeof v === 'number') {
      for (const id of reached(tc, ctx)) {
        const a = sim.agents[id];
        a.needs[key] = clamp(finite(a.needs[key]) + v, 0, 100);
      }
    } else if (head === 'relation' && key && Array.isArray(ctx.people) && ctx.people.length === 2) {
      const [a, b] = ctx.people;
      for (const [x, y] of [[a, b], [b, a]]) {
        if (key === 'note') shiftRelation(sim.agents[x], y, { note: `${v} to ${nameOf(w, y)}` }, 0);
        else if (typeof v === 'number') shiftRelation(sim.agents[x], y, { [key]: v }, 100);
      }
    } else if (path === 'state' && v && typeof v === 'object') {
      const kind = String(v.kind || '').trim();
      if (kind) {
        if (!Array.isArray(sim.states)) sim.states = [];
        const ticks = Math.max(1, Math.round(finite(v.ticks, 3)));
        sim.states.push({ kind, placeId: ctx.placeId || null, factionIds: [ctx.factionId, ctx.rivalId].filter(Boolean), sinceT: tc.t, untilT: tc.t + ticks * tc.tickMin, severity: clamp(finite(v.severity, 60), 1, 100) });
        const cap = SIM_DEFAULTS.maxStates;
        if (sim.states.length > cap) sim.states.splice(0, sim.states.length - cap);
      }
    } else if (path === 'kill' && typeof raw === 'number' && tc.wr.chance(Math.min(1, raw * scaleK))) {
      const pool = reached(tc, ctx).filter((id) => id !== sim.playerId && !sim.agents[id].asleep);
      if (pool.length) {
        const id = tc.wr.pick(pool);
        killAgent(tc, id, ctx.cause || 'caught up in it');
      }
    } else if (path === 'controller' && ctx.crowd) {
      const from = ctx.crowd.controllerId || null;
      const to = v === 'none' ? null : pickStrongestOther(sim, Object.keys(sim.factions || {}), from);
      if (v !== 'none' && to) {
        ctx.crowd.controllerId = to;
        out.rival = w.factionById.get(to).name;
        out.faction = from && w.factionById.get(from) ? w.factionById.get(from).name : 'the old rulers';
      } else if (v === 'none') ctx.crowd.controllerId = null;
    } else if (path === 'leader' && ctx.factionId && ctx.faction) {
      const members = w.chars.filter((c) => factionOfChar(w, c) === ctx.factionId && sim.agents[c.id] && !sim.agents[c.id].dead).map((c) => c.id);
      const pool = members.filter((id) => id !== ctx.faction.leaderId);
      if (pool.length) {
        const id = tc.wr.pick(pool);
        ctx.faction.leaderId = id;
        out.name = nameOf(w, id);
      } else out.name = 'an outsider';
    } else if (path === 'weather' && typeof v === 'string' && WEATHER.some((x) => x.id === v)) {
      sim.weather = { id: v, sinceT: tc.t };
    } else if (head === 'company' && key && sim.company && typeof v === 'number') {
      addCompany(sim.company, key, v); // 0.4.0: money keys by percent, the rest by points
    } else if (head === 'lead' && (key === 'approval' || key === 'treasury') && sim.lead && typeof v === 'number') {
      sim.lead[key] = round1(clamp(finite(sim.lead[key], 50) + v, 0, 100));
    }
  }
  return out;
}

// ---------- subjects ----------

function seasonNow(tc) {
  return calendar(tc.sim.clock.day).season;
}

function statesAt(sim, placeId) {
  return new Set((sim.states || []).filter((s) => !s.placeId || s.placeId === placeId).map((s) => s.kind));
}

function placeCtx(tc, placeId) {
  const { sim, w } = tc;
  const crowd = sim.crowds && sim.crowds[placeId] ? sim.crowds[placeId] : null;
  const fid = crowd && crowd.controllerId && sim.factions[crowd.controllerId] ? crowd.controllerId : null;
  return {
    placeId, crowd, faction: fid ? sim.factions[fid] : null, factionId: fid, season: seasonNow(tc), weather: sim.weather && sim.weather.id,
    states: statesAt(sim, placeId), vars: { place: placeOf(w, placeId), faction: fid ? w.factionById.get(fid).name : 'the people' }
  };
}

function factionCtx(tc, fid) {
  const { sim, w } = tc;
  const places = Object.entries(sim.crowds || {}).filter(([, c]) => c.controllerId === fid).map(([id]) => id);
  const crowds = places.map((id) => sim.crowds[id]);
  const avg = (k) => (crowds.length ? crowds.reduce((s, c) => s + finite(c[k], 50), 0) / crowds.length : 50);
  const placeId = places.length ? places[0] : null;
  return {
    placeId, crowds, crowd: { mood: avg('mood'), wealth: avg('wealth'), loyalty: avg('loyalty') }, faction: sim.factions[fid], factionId: fid,
    season: seasonNow(tc), weather: sim.weather && sim.weather.id, states: statesAt(sim, placeId),
    vars: { faction: w.factionById.get(fid).name, place: placeId ? placeOf(w, placeId) : 'its lands' }
  };
}

function pairCtx(tc, a, b) {
  const base = factionCtx(tc, a);
  return { ...base, rival: tc.sim.factions[b], rivalId: b, stance: stanceOf(tc.sim, a, b), vars: { ...base.vars, rival: tc.w.factionById.get(b).name } };
}

function activeFactions(tc) {
  return tc.w.factions.map((f) => f.id).filter((id) => tc.sim.factions && tc.sim.factions[id]);
}

/** Candidate contexts for a WORLD_EVENTS row's subject (shuffled with the world rng). */
function candidates(tc, row) {
  const { sim, w, wr } = tc;
  const subject = row.subject || 'world';
  if (subject === 'world') return [{ placeId: null, season: seasonNow(tc), weather: sim.weather && sim.weather.id, states: statesAt(sim, null), vars: {} }];
  if (subject === 'place') {
    // Without crowds: where awake people are, kept to the homes and what holds them (a house
    // event happens in the house, not at someone's work across town).
    const homeRoots = new Set([...w.home.values()].filter(Boolean).map((h) => w.tree.parent.get(h) || h));
    const atHome = (id) => tc.scale.id !== 'house' || !homeRoots.size || [...homeRoots].some((r) => isWithin(w, id, r));
    const ids = tc.scale.actors ? Object.keys(sim.crowds || {}).filter((id) => w.locById.has(id))
      : [...new Set(tc.order.filter((id) => !sim.agents[id].asleep).map((id) => sim.agents[id].locationId).filter((id) => id && w.locById.has(id) && atHome(id)))];
    return wr.shuffle(ids).map((id) => placeCtx(tc, id));
  }
  if (subject === 'faction') return wr.shuffle(activeFactions(tc)).map((id) => factionCtx(tc, id));
  if (subject === 'pair') {
    const ids = activeFactions(tc);
    const out = [];
    for (const a of ids) for (const b of ids) if (a < b) out.push([a, b]);
    return wr.shuffle(out).map(([a, b]) => pairCtx(tc, a, b));
  }
  const awake = tc.order.filter((id) => !sim.agents[id].asleep && !sim.agents[id].dead);
  if (subject === 'person') {
    return wr.shuffle(awake).map((id) => {
      const c = w.charById.get(id);
      const fid = factionOfChar(w, c);
      const loc = sim.agents[id].locationId;
      return {
        placeId: loc, people: [id], person: { secrets: c.fields && String(c.fields.secrets || '').trim() ? 'yes' : 'no' }, faction: fid ? sim.factions[fid] || null : null,
        factionId: fid && sim.factions[fid] ? fid : null, season: seasonNow(tc), states: statesAt(sim, loc), cause: '',
        vars: { name: nameOf(w, id), place: placeOf(w, loc), faction: fid ? w.factionById.get(fid).name : '' }
      };
    }).map((ctx) => ({ ...ctx, peopleWide: true }));
  }
  if (subject === 'couple') {
    const out = [];
    for (const a of awake) {
      for (const b of awake) {
        if (a >= b) continue;
        const ra = sim.agents[a].relations[b];
        const rb = sim.agents[b].relations[a];
        if (!ra || !rb || /married/i.test(`${ra.note} ${rb.note}`)) continue;
        out.push({
          placeId: sim.agents[a].locationId, people: [a, b], couple: { attraction: Math.min(finite(ra.attraction), finite(rb.attraction)) }, season: seasonNow(tc),
          states: statesAt(sim, sim.agents[a].locationId), vars: { name: nameOf(w, a), other: nameOf(w, b), place: placeOf(w, sim.agents[a].locationId) }
        });
      }
    }
    return wr.shuffle(out);
  }
  return [];
}

/** Rows of WORLD_EVENTS and the world's custom rows that may fire at this scale. */
export function eventRows(sim, scaleId) {
  const custom = Array.isArray(sim.customEvents) ? sim.customEvents : [];
  return [...WORLD_EVENTS, ...custom].filter((r) => r && r.id && r.enabled !== false && (!Array.isArray(r.scales) || !r.scales.length || r.scales.includes(scaleId)));
}

/**
 * Fire one event row in a context: effects, the line in the feed (type `world`), memories.
 * `force` skips the conditions (god tools). Returns the event or null.
 */
export function fireEvent(tc, row, ctx, { text = '' } = {}) {
  const extra = applyEffects(tc, row.effects, { ...ctx, cause: row.name ? row.name.toLowerCase() : '' });
  const vars = { season: seasonNow(tc), weather: (tc.sim.weather && tc.sim.weather.id) || 'fair', place: 'the world', faction: 'the rulers', rival: 'their rivals', name: 'someone', other: 'someone', ...companyLineVars(tc), ...ctx.vars, ...extra };
  const line = text || fillLine(tc.wr.pick(Array.isArray(row.lines) && row.lines.length ? row.lines : [`${row.name || row.id}.`]), vars);
  const ev = worldRecord(tc, line, { placeId: ctx.placeId || null, factionId: ctx.factionId || null, actorId: ctx.people ? ctx.people[0] : null, targetId: ctx.people && ctx.people[1] ? ctx.people[1] : null });
  if (ev) ev.eventId = row.id;
  const imp = clamp(Math.round(finite(row.effects && row.effects.memory, 5)), 1, 10);
  rememberWithin(tc, ctx.peopleWide ? null : ctx.placeId || null, line, imp, ctx.people || []);
  return ev;
}

/** Rules mode: maybe fire one random row this tick (chance = the scale's eventChance). */
export function randomEventStep(tc) {
  const chance = finite(tc.scale.eventChance, 0);
  if (chance <= 0 || !tc.wr.chance(chance)) return null;
  const rows = eventRows(tc.sim, tc.scale.id);
  const options = [];
  // 0.4.0: conditions may read company.<key> and lead.approval (only worlds that have them).
  const facts = tc.sim.company || tc.sim.lead ? { company: companyFacts(tc.sim.company), lead: tc.sim.lead || null } : null;
  for (const row of rows) {
    const ctx = candidates(tc, row).find((c) => conditionsHold(row, facts ? { ...c, ...facts } : c));
    if (ctx) options.push({ row, ctx, weight: Math.max(0.01, finite(row.weight, 1)) });
  }
  if (!options.length) return null;
  const total = options.reduce((s, o) => s + o.weight, 0);
  let roll = tc.wr.next() * total;
  for (const o of options) {
    roll -= o.weight;
    if (roll <= 0) return fireEvent(tc, o.row, o.ctx);
  }
  return fireEvent(tc, options[options.length - 1].row, options[options.length - 1].ctx);
}

/**
 * Start a row on purpose (god tools): the first candidate that matches the wanted place or
 * factions, conditions ignored. Throws nothing; returns null when the row has no subject here.
 */
export function startEvent(tc, rowId, { placeId = null, factionIds = [], charIds = [], text = '' } = {}) {
  const row = eventRows(tc.sim, tc.scale.id).find((r) => r.id === rowId) || [...WORLD_EVENTS, ...(tc.sim.customEvents || [])].find((r) => r && r.id === rowId);
  if (!row) return null;
  let ctx = null;
  const subject = row.subject || 'world';
  if (subject === 'place') ctx = placeId && tc.w.locById.has(placeId) ? placeCtx(tc, placeId) : candidates(tc, row)[0];
  else if (subject === 'faction') ctx = factionIds[0] && tc.sim.factions[factionIds[0]] ? factionCtx(tc, factionIds[0]) : candidates(tc, row)[0];
  else if (subject === 'pair') ctx = factionIds.length >= 2 && tc.sim.factions[factionIds[0]] && tc.sim.factions[factionIds[1]] ? pairCtx(tc, factionIds[0], factionIds[1]) : candidates(tc, row)[0];
  else if (subject === 'couple' && charIds.length === 2) ctx = { placeId: tc.sim.agents[charIds[0]].locationId, people: charIds.slice(0, 2), vars: { name: nameOf(tc.w, charIds[0]), other: nameOf(tc.w, charIds[1]) } };
  else if (subject === 'person' && charIds.length) ctx = { placeId: tc.sim.agents[charIds[0]].locationId, people: [charIds[0]], vars: { name: nameOf(tc.w, charIds[0]) } };
  else ctx = candidates(tc, row)[0];
  if (!ctx) {
    // No subject at this scale (no crowds, no factions): it happens at the place or everywhere.
    ctx = { placeId: placeId && tc.w.locById.has(placeId) ? placeId : null, season: seasonNow(tc), states: new Set(), vars: { place: placeId ? placeOf(tc.w, placeId) : 'the world' } };
  }
  return fireEvent(tc, row, ctx, { text });
}

// ---------- the society step ----------

/** Income, upkeep and drift for every faction (before decisions). */
function upkeep(tc) {
  const { sim } = tc;
  const k = tc.societyK;
  for (const id of activeFactions(tc)) {
    const f = sim.factions[id];
    if (tc.scale.company) {
      // 0.4.0: departments and rivals. Budget and headcount settle, money buys talent, clout fades.
      f.treasury = finite(f.treasury) + (50 - finite(f.treasury)) * 0.01 * k;
      f.food = finite(f.food) + (50 - finite(f.food)) * 0.005 * k;
      f.force = finite(f.force) + (finite(f.treasury) - 50) * 0.004 * k;
      f.influence = finite(f.influence) + (50 - finite(f.influence)) * 0.02 * k;
      clampFaction(f);
      for (const s of Object.values(f.stances || {})) { s.tension = finite(s.tension) + (s.war ? 1 : -0.5) * k; clampStance(s); }
      continue;
    }
    const crowds = Object.values(sim.crowds || {}).filter((c) => c.controllerId === id);
    const income = crowds.reduce((s, c) => s + finite(c.wealth, 50) / 100, 0);
    // Taxes from the places it holds, minus the cost of its soldiers; fields feed, soldiers eat.
    f.treasury = finite(f.treasury) + (Math.min(2, income) * 0.8 - 0.5 - finite(f.force) * 0.012) * k;
    f.food = finite(f.food) + (0.5 - finite(f.force) * 0.015 + Math.min(1.5, crowds.length * 0.25) - (calendar(sim.clock.day).season === 'winter' && tc.scale.daily ? 0.8 : 0)) * k;
    f.influence = finite(f.influence) + (50 - finite(f.influence)) * 0.02 * k;
    const wx = WEATHER.find((x) => x.id === (sim.weather && sim.weather.id));
    if (wx && wx.faction) for (const [r, v] of Object.entries(wx.faction)) if (RESOURCES.includes(r)) f[r] = finite(f[r]) + v * k;
    // Shortage: no food, no loyalty.
    if (f.food < 10) for (const c of crowds) { c.mood = finite(c.mood) - 2 * k; c.loyalty = finite(c.loyalty) - 1 * k; clampCrowd(c); }
    clampFaction(f);
    for (const s of Object.values(f.stances || {})) {
      s.tension = finite(s.tension) + (s.war ? 1 : -0.5) * k;
      clampStance(s);
    }
  }
  for (const c of Object.values(sim.crowds || {})) {
    c.mood = finite(c.mood, 50) + (50 - finite(c.mood, 50)) * 0.02 * k;
    clampCrowd(c);
  }
}

/**
 * FACTION_ACTIONS rows that run at a scale: a row with `scales` runs only there; a row without
 * runs everywhere except at scales with `factionActions: 'own'` (the company). Order is kept, so
 * scales without their own rows see exactly the 0.3.0 list.
 */
export function factionRows(scale) {
  const id = scale && scale.id;
  const own = scale && scale.factionActions === 'own';
  return FACTION_ACTIONS.filter((r) => (Array.isArray(r.scales) && r.scales.length ? r.scales.includes(id) : !own));
}

/** Rules decision for one faction: the best-scoring FACTION_ACTIONS row whose conditions hold. */
export function decideFaction(tc, fid) {
  const ids = activeFactions(tc).filter((x) => x !== fid);
  const rows = factionRows(tc.scale);
  // Rows with `between` (the company) pair departments with departments or a department with an
  // outside company; "staffed" means a faction with named people here.
  const staffed = rows.some((r) => r.between) ? new Set(tc.order.map((id) => factionOfChar(tc.w, tc.w.charById.get(id))).filter(Boolean)) : null;
  const fits = (row, o) => !row.between || (row.between === 'departments' ? staffed.has(fid) && staffed.has(o) : staffed.has(fid) !== staffed.has(o));
  let best = null;
  for (const row of rows) {
    const ctxs = row.target === 'other' ? ids.filter((o) => fits(row, o)).map((o) => pairCtx(tc, fid, o)) : [factionCtx(tc, fid)];
    for (const ctx of ctxs) {
      if (!conditionsHold(row, ctx)) continue;
      const score = finite(row.weight, 1) * (0.5 + tc.wr.next());
      if (!best || score > best.score) best = { row, ctx, score };
    }
  }
  return best;
}

function applyFactionDecision(tc, fid, row, ctx, text = '') {
  const f = tc.sim.factions[fid];
  const extra = applyEffects(tc, row.effects, ctx);
  const line = text || fillLine(tc.wr.pick(row.lines && row.lines.length ? row.lines : [`{faction} decides to ${row.name || row.id}.`]), { ...ctx.vars, ...extra });
  f.lastAction = row.id;
  f.lastT = tc.t;
  const ev = worldRecord(tc, line, { placeId: ctx.placeId || null, factionId: fid });
  const imp = clamp(Math.round(finite(row.effects && row.effects.memory, 4)), 1, 10);
  const members = tc.order.filter((id) => factionOfChar(tc.w, tc.w.charById.get(id)) === fid || (ctx.rivalId && factionOfChar(tc.w, tc.w.charById.get(id)) === ctx.rivalId));
  rememberWithin(tc, ctx.placeId || null, line, imp, members);
  return ev;
}

/** Faction lines for the society director: resources, goal, leader, stances. */
export function factionsDigest(w, sim) {
  return w.factions.filter((f) => sim.factions && sim.factions[f.id]).map((f) => {
    const s = sim.factions[f.id];
    const leader = s.leaderId && w.charById.has(s.leaderId) ? `led by ${w.charById.get(s.leaderId).name}` : '';
    const holds = Object.entries(sim.crowds || {}).filter(([, c]) => c.controllerId === f.id).map(([id]) => w.locById.has(id) ? w.locById.get(id).name : null).filter(Boolean);
    const stances = Object.entries(s.stances || {}).filter(([id]) => w.factionById.has(id)).map(([id, st]) => `${w.factionById.get(id).name}: ${st.war ? 'AT WAR' : st.treaty || (st.affinity >= 30 ? 'friendly' : st.affinity <= -30 ? 'hostile' : 'wary')}, tension ${Math.round(st.tension)}`);
    return clip(`${f.name}: treasury ${Math.round(s.treasury)}, food ${Math.round(s.food)}, force ${Math.round(s.force)}, influence ${Math.round(s.influence)}. ${leader}${holds.length ? `. Holds ${holds.join(', ')}` : ''}. Goal: ${s.goal || 'more power'}. ${stances.join('; ')}`, 600);
  }).join('\n');
}

/** Crowd lines for the society director. */
export function crowdsDigest(w, sim) {
  return Object.entries(sim.crowds || {}).filter(([id]) => w.locById.has(id)).map(([id, c]) => {
    const ruler = c.controllerId && w.factionById.has(c.controllerId) ? `, ruled by ${w.factionById.get(c.controllerId).name}` : '';
    return `${w.locById.get(id).name}: ${c.population} people, mood ${Math.round(c.mood)}, wealth ${Math.round(c.wealth)}, loyalty ${Math.round(c.loyalty)} (${(c.traits || []).join(', ')})${ruler}`;
  }).join('\n');
}

/**
 * The society step of a tick (scales with actors): upkeep, one decision per faction (one
 * `sim.society` call in model mode every `societyEvery` ticks, rules for the rest and on failure),
 * battles of the wars that run.
 * @param {object} tc tick context
 * @param {boolean} useModel
 * @param {(tc: object, taskId: string, vars: object) => Promise<object>} callModel the guarded call
 */
export async function societyStep(tc, useModel, callModel, extraVars = {}) {
  const { sim, w } = tc;
  const ids = activeFactions(tc);
  if (!ids.length) return;
  upkeep(tc);
  const handled = new Set();
  const every = Math.max(0, Math.floor(finite(tc.scale.societyEvery, 0)));
  if (useModel && every > 0 && sim.stats.ticks % every === 0) {
    const res = await callModel(tc, 'sim.society', {
      factions: factionsDigest(w, sim), crowds: crowdsDigest(w, sim) || '(no crowds)', ...extraVars
    });
    if (res.error) {
      worldRecord(tc, `The powers could not be directed by the model (${clip((res.error && res.error.message) || 'error', 120)}), so the factions followed their habits.`).type = 'system';
    } else if (res.value) {
      for (const d of Array.isArray(res.value.decisions) ? res.value.decisions : []) {
        if (!d || typeof d !== 'object') continue;
        const f = resolveEntry(w.factions, d.faction);
        if (!f || handled.has(f.id) || !sim.factions[f.id]) continue;
        const target = d.target ? resolveEntry(w.factions.filter((x) => x.id !== f.id), d.target) : null;
        const known = factionRows(tc.scale).find((r) => r.id === String(d.action || '').trim().toLowerCase().replace(/\s+/g, '_'));
        const ctx = target && sim.factions[target.id] ? pairCtx(tc, f.id, target.id) : factionCtx(tc, f.id);
        const nudge = {};
        for (const r of RESOURCES) if (Number.isFinite(Number(d[r]))) nudge[`faction.${r}`] = clamp(Number(d[r]), -10, 10);
        const text = clip(String(d.text || '').trim(), 280);
        if (known && (known.target !== 'other' || ctx.rivalId)) {
          applyFactionDecision(tc, f.id, known, ctx, text);
          applyEffects(tc, nudge, ctx);
        } else {
          applyFactionDecision(tc, f.id, { id: String(d.action || 'act').slice(0, 24), name: String(d.action || 'act'), effects: nudge, lines: [] }, ctx, text || `${f.name} makes a move.`);
        }
        handled.add(f.id);
      }
      const e = res.value.event;
      if (e && typeof e === 'object' && String(e.text || '').trim()) {
        const loc = e.place ? (resolveEntry(w.locs, e.place) || locationInText(w.locs, e.place) || {}).id || null : null;
        const text = clip(String(e.text).trim(), 300);
        worldRecord(tc, text, { placeId: loc });
        rememberWithin(tc, loc, text, clamp(Math.round(finite(e.importance, 6)), 1, 10));
      }
    }
  }
  // A scale with short ticks lets each faction move only now and then (`factionChance`; the draw
  // happens only where it is set, so other scales keep their sequence).
  const act = Number.isFinite(Number(tc.scale.factionChance)) ? Number(tc.scale.factionChance) : 1;
  for (const id of ids) {
    if (handled.has(id)) continue;
    if (act < 1 && !tc.wr.chance(act)) continue;
    const pick = decideFaction(tc, id);
    if (pick) applyFactionDecision(tc, id, pick.row, pick.ctx);
  }
  // Wars: a battle now and then.
  const battle = WORLD_EVENTS.find((r) => r.id === (tc.scale.battleEvent || 'battle'));
  for (const a of ids) {
    for (const b of ids) {
      if (a >= b) continue;
      const s = stanceOf(sim, a, b);
      if (s && s.war && tc.wr.chance(finite(tc.scale.battleChance, 0.35)) && battle) fireEvent(tc, battle, pairCtx(tc, a, b));
    }
  }
}

/**
 * Named people and their factions feed each other: work fills the treasury, plans build influence,
 * leaders who talk move their factions' stance; a war reaches into a member's day.
 */
export function feedFactions(tc) {
  const { sim, w } = tc;
  if (!sim.factions || !Object.keys(sim.factions).length) return;
  const k = tc.societyK;
  for (const id of tc.order) {
    const a = sim.agents[id];
    if (a.dead || a.asleep) continue;
    const fid = factionOfChar(w, w.charById.get(id));
    const f = fid && sim.factions[fid];
    if (!f) continue;
    if (a.activityId === 'work') f.treasury = finite(f.treasury) + 0.4 * k;
    if (a.activityId === 'pursue') f.influence = finite(f.influence) + 0.3 * k;
    clampFaction(f);
    if (f.leaderId === id && a.activityId === 'socialise') {
      const other = tc.order.find((o) => o !== id && sim.agents[o].locationId === a.locationId && !sim.agents[o].asleep && sim.factions[factionOfChar(w, w.charById.get(o))] && factionOfChar(w, w.charById.get(o)) !== fid);
      const ofid = other ? factionOfChar(w, w.charById.get(other)) : null;
      if (ofid && sim.factions[ofid].leaderId === other) {
        for (const [x, y] of [[fid, ofid], [ofid, fid]]) {
          const s = stanceOf(sim, x, y);
          s.affinity = finite(s.affinity) + 2; s.trust = finite(s.trust) + 1; clampStance(s);
        }
      }
    }
    const atWar = Object.values(f.stances || {}).some((s) => s.war);
    if (atWar && tc.wr.chance(0.15)) {
      a.mood = 'wary';
      if (a.needs.fun !== undefined) a.needs.fun = clamp(finite(a.needs.fun) - 3, 0, 100);
      const ev = makeEvent(tc.t, 'action', { actorId: id, locationId: a.locationId, text: fillLine(tc.wr.pick(Array.isArray(tc.scale.warLines) && tc.scale.warLines.length ? tc.scale.warLines : WAR_LINES), { name: nameOf(w, id), place: placeOf(w, a.locationId) }) });
      sim.log.push(ev);
      tc.events.push(ev);
      addMemory(a, { t: tc.t, kind: 'event', text: ev.text, importance: 4 });
    }
  }
}

/** Ongoing states (epidemics, shortages, festivals, disasters): per-tick effects, fade, expiry. */
export function statesStep(tc) {
  const { sim } = tc;
  if (!Array.isArray(sim.states) || !sim.states.length) return;
  const keep = [];
  for (const s of sim.states) {
    if (tc.t >= finite(s.untilT, 0)) continue;
    const fx = STATE_EFFECTS[s.kind];
    if (fx) {
      const ctx = s.placeId && tc.w.locById.has(s.placeId) ? placeCtx(tc, s.placeId) : { placeId: null, crowds: Object.values(sim.crowds || {}), vars: {} };
      applyEffects(tc, fx, { ...ctx, cause: s.kind }, (finite(s.severity, 50) / 100) * tc.societyK);
    }
    s.severity = Math.max(1, Math.round(finite(s.severity, 50) * 0.92));
    keep.push(s);
  }
  sim.states = keep;
}

/** Blessings and curses: per-tick effects while they last. */
export function modifiersStep(tc) {
  const { sim, w } = tc;
  if (!Array.isArray(sim.modifiers) || !sim.modifiers.length) return;
  const keep = [];
  for (const m of sim.modifiers) {
    if (m.untilT !== null && m.untilT !== undefined && tc.t >= m.untilT) continue;
    const def = BLESSINGS[m.kind];
    const power = clamp(finite(m.power, 1), 0.1, 5) * tc.societyK;
    const target = m.target || {};
    if (def && target.type === 'character' && sim.agents[target.id] && !sim.agents[target.id].dead) {
      const a = sim.agents[target.id];
      for (const [need, v] of Object.entries(def.character)) a.needs[need] = clamp(finite(a.needs[need]) + v * power, 0, 100);
      if (!a.asleep && tc.wr.chance(0.2)) a.mood = def.mood;
    } else if (def && target.type === 'place') {
      for (const [id, c] of Object.entries(sim.crowds || {})) {
        if (!isWithin(w, id, target.id) && id !== target.id) continue;
        for (const [k, v] of Object.entries(def.place)) c[k] = finite(c[k], 50) + v * power;
        clampCrowd(c);
      }
      for (const id of peopleIn(w, sim, target.id, { awakeOnly: true })) {
        const a = sim.agents[id];
        for (const [need, v] of Object.entries(def.character)) a.needs[need] = clamp(finite(a.needs[need]) + v * power * 0.5, 0, 100);
      }
    } else if (def && target.type === 'faction' && sim.factions && sim.factions[target.id]) {
      const f = sim.factions[target.id];
      for (const [r, v] of Object.entries(def.faction)) f[r] = finite(f[r]) + v * power;
      clampFaction(f);
    }
    keep.push(m);
  }
  sim.modifiers = keep.slice(-SIM_DEFAULTS.maxModifiers);
}

/** Weather: small nudges to everyone awake (and to crowds). */
export function weatherStep(tc) {
  const { sim } = tc;
  const wx = sim.weather && WEATHER.find((x) => x.id === sim.weather.id);
  if (!wx) return;
  const k = Math.min(1, tc.minutes / 60);
  for (const id of tc.order) {
    const a = sim.agents[id];
    if (a.asleep || a.dead) continue;
    for (const [need, v] of Object.entries(wx.effects || {})) if (a.needs[need] !== undefined) a.needs[need] = clamp(finite(a.needs[need]) + v * k, 0, 100);
  }
  if (wx.crowd) for (const c of Object.values(sim.crowds || {})) { for (const [key, v] of Object.entries(wx.crowd)) c[key] = finite(c[key], 50) + v * tc.societyK; clampCrowd(c); }
}

/** Items follow their owners. */
export function itemsStep(tc) {
  const { sim } = tc;
  for (const st of Object.values(sim.items || {})) {
    const owner = st.ownerId && sim.agents[st.ownerId];
    if (owner && !owner.dead && owner.locationId) st.locationId = owner.locationId;
    else if (owner && owner.dead) st.ownerId = null;
  }
}

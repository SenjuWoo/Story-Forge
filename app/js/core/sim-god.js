// Living world: "Play god". Every tool here changes the world on purpose and is logged as a `user`
// event (or the event row it starts). All of them need the world's role to be "god"; in "Watch"
// and "Live in it" they throw SimError('not_allowed'). Only `newcomer` may call the model (one
// sim.newcomer call, counted like worldEvent and not capped); everything else is rules.
//
// godAct(ctx, project, action) actions:
//   { type: 'weather', weather }                         set the weather (WEATHER ids)
//   { type: 'season', season }                           jump the calendar to the next start of a season
//   { type: 'bless'|'curse', target: { type: 'character'|'place'|'faction', id }, ticks?, power?, note? }
//   { type: 'lift', modifierId }                         end a blessing or curse
//   { type: 'disaster'|'plague'|'festival', placeId?, text? }
//   { type: 'war', factionIds: [a, b] }  /  { type: 'peace', factionIds: [a, b] }
//   { type: 'event', eventId, placeId?, factionIds?, charIds?, text? }   start any WORLD_EVENTS or custom row
//   { type: 'meet', charIds: [a, b], placeId? }          fate brings two people together
//   { type: 'feel', charIds: [a, b], feeling }           a falls for / desires / hates / trusts / fears b
//   { type: 'kill', charId, cause? }  /  { type: 'revive', charId }
//   { type: 'newcomer', kind: 'person'|'faction', hint?, placeId? }
//   { type: 'skip', ticks }                              time skip (rules ticks) with a summary
// Checkpoints, rewind and forks: checkpoint(), rewind(), and duplicateWorld in sim-worlds.js.

import { clamp, createRng } from './util.js';
import { newEntry } from './schema.js';
import { WEATHER, BLESSINGS, FEELINGS, NEWCOMER, CALENDAR, NEEDS, SIM_DEFAULTS } from '../data/simrules.js';
import { addMemory } from './sim-memory.js';
import { clip, resolveEntry } from './sim-names.js';
import { SimError, buildWorld, nameOf, placeOf, makeEvent, shiftRelation, clockT, fillLine } from './sim-world.js';
import { callModel, worldLine } from './sim-director.js';
import { initAgent, seedRelations } from './sim-agents.js';
import { seedFaction, seedStance, stanceOf, startEvent, killAgent, worldRecord, factionsDigest } from './sim-society.js';
import { calendar } from './sim-scale.js';
import { makeCheckpoint, restoreCheckpoint, listCheckpoints } from './sim-timeline.js';
import { worldContext, requireGod, tickSim, simTime } from './sim.js';
import { genName } from './demo-json.js';

/** The god tool types godAct accepts. */
export const GOD_TOOLS = ['weather', 'season', 'bless', 'curse', 'lift', 'disaster', 'plague', 'festival', 'war', 'peace', 'event', 'meet', 'feel', 'kill', 'revive', 'newcomer', 'skip'];

const SHORTCUT_EVENTS = { disaster: 'disaster', plague: 'epidemic', festival: 'festival' };

function needSim(project) {
  if (!project || !project.sim) throw new SimError('no_sim', 'Start the living world first');
  return project.sim;
}

function userEvent(tc, text, { actorId = null, targetId = null, locationId = null } = {}) {
  const ev = makeEvent(tc.t, 'user', { actorId, targetId, locationId, text });
  tc.sim.log.push(ev);
  tc.events.push(ev);
  return ev;
}

function trimLog(sim) {
  const max = Math.max(1, Math.floor(Number(sim.settings.maxLog) || SIM_DEFAULTS.maxLog));
  if (sim.log.length > max) sim.log.splice(0, sim.log.length - max);
}

function person(tc, id, { alive = true } = {}) {
  const a = id && tc.sim.agents[id];
  if (!a || !tc.w.charById.has(id)) throw new SimError('bad_action', 'Unknown character');
  if (alive && a.dead) throw new SimError('bad_action', `${nameOf(tc.w, id)} is dead`);
  return a;
}

/** Make sure the codex factions named exist as actors (war and peace work at every scale). */
function factionActor(tc, id) {
  if (!tc.w.factionById.has(id)) throw new SimError('bad_action', 'Unknown faction');
  if (!tc.sim.factions || typeof tc.sim.factions !== 'object') tc.sim.factions = {};
  if (!tc.sim.factions[id]) tc.sim.factions[id] = seedFaction(tc.w, tc.w.factionById.get(id), tc.wr);
  return tc.sim.factions[id];
}

function members(tc, fid) {
  return tc.w.chars.filter((c) => {
    const raw = c.fields && c.fields.factionId;
    return raw && (raw === fid || (resolveEntry([tc.w.factionById.get(fid)], raw) || {}).id === fid);
  }).map((c) => c.id).filter((id) => tc.sim.agents[id] && !tc.sim.agents[id].dead);
}

function remember(tc, ids, text, importance) {
  for (const id of ids) {
    const a = tc.sim.agents[id];
    if (a && !a.dead && !a.asleep) addMemory(a, { t: tc.t, kind: 'event', text, importance });
  }
}

/**
 * Apply one god tool. Returns { events, value } (value: the modifier, the newcomer's codex entry,
 * the skip summary...). Throws SimError('not_allowed') outside "Play god", SimError('bad_action')
 * for unknown targets.
 * @param {object|null} ctx  needed only for a model-written newcomer
 * @param {object} project
 * @param {object} action
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<{ events: object[], value: any }>}
 */
export async function godAct(ctx, project, action, { signal } = {}) {
  const sim = needSim(project);
  requireGod(sim, 'That tool');
  const a = action || {};
  if (a.type === 'skip') {
    const value = await timeSkip(project, { ticks: a.ticks, signal });
    return { events: value.events, value };
  }
  const tc = worldContext(ctx, project, { signal });
  const { w } = tc;
  let value = null;
  switch (a.type) {
    case 'weather': {
      const wx = WEATHER.find((x) => x.id === a.weather);
      if (!wx) throw new SimError('bad_action', 'Unknown weather');
      sim.weather = { id: wx.id, sinceT: tc.t };
      userEvent(tc, `The weather turns: ${wx.name.toLowerCase()}.`);
      remember(tc, tc.order, `The weather turned: ${wx.name.toLowerCase()}.`, 2);
      value = sim.weather;
      break;
    }
    case 'season': {
      const want = String(a.season || '').toLowerCase();
      if (!CALENDAR.seasons.includes(want)) throw new SimError('bad_action', 'Unknown season');
      const perSeason = CALENDAR.daysPerYear / CALENDAR.seasons.length;
      let day = sim.clock.day;
      // Already that season: stay. Otherwise the next first day of it (at most a year ahead).
      if (calendar(day).season !== want) {
        for (let i = 0; i <= CALENDAR.daysPerYear; i++) {
          day++;
          if (calendar(day).season === want && (calendar(day).dayOfYear - 1) % perSeason === 0) break;
        }
      }
      sim.clock.day = day;
      tc.t = clockT(sim.clock);
      userEvent(tc, `The year turns to ${want}.`);
      value = { day, season: want };
      break;
    }
    case 'bless':
    case 'curse': {
      const tgt = a.target || {};
      let label = '';
      if (tgt.type === 'character') { person(tc, tgt.id); label = nameOf(w, tgt.id); } else if (tgt.type === 'place') {
        if (!w.locById.has(tgt.id)) throw new SimError('bad_action', 'Unknown place');
        label = w.locById.get(tgt.id).name;
      } else if (tgt.type === 'faction') { factionActor(tc, tgt.id); label = w.factionById.get(tgt.id).name; } else throw new SimError('bad_action', 'Choose who or what to ' + a.type);
      const ticks = a.ticks === null || a.ticks === undefined || a.ticks === '' ? null : Math.max(1, Math.round(Number(a.ticks) || 1));
      const mod = { id: `mod_${sim.stats.ticks}_${(sim.modifiers || []).length}`, kind: a.type, target: { type: tgt.type, id: tgt.id }, power: clamp(Number(a.power) || 1, 0.1, 5), sinceT: tc.t, untilT: ticks === null ? null : tc.t + ticks * tc.tickMin, note: clip(String(a.note || '').trim(), 160) };
      if (!Array.isArray(sim.modifiers)) sim.modifiers = [];
      sim.modifiers.push(mod);
      sim.modifiers = sim.modifiers.slice(-SIM_DEFAULTS.maxModifiers);
      const word = a.type === 'bless' ? 'blessed' : 'cursed';
      userEvent(tc, `${label} is ${word}${mod.note ? `: ${mod.note}` : ''}${ticks === null ? '' : ` for ${ticks} turn${ticks === 1 ? '' : 's'}`}.`, { actorId: tgt.type === 'character' ? tgt.id : null, locationId: tgt.type === 'place' ? tgt.id : null });
      if (tgt.type === 'character') {
        const ag = sim.agents[tgt.id];
        ag.mood = BLESSINGS[a.type].mood;
        addMemory(ag, { t: tc.t, kind: 'event', text: a.type === 'bless' ? `Something changed: luck is on my side${mod.note ? ` (${mod.note})` : ''}.` : `Something changed: nothing goes right for me${mod.note ? ` (${mod.note})` : ''}.`, importance: 6 });
      }
      value = mod;
      break;
    }
    case 'lift': {
      const before = (sim.modifiers || []).length;
      sim.modifiers = (sim.modifiers || []).filter((m) => m.id !== a.modifierId);
      if (sim.modifiers.length === before) throw new SimError('bad_action', 'Unknown blessing or curse');
      userEvent(tc, 'A blessing or curse is lifted.');
      break;
    }
    case 'disaster':
    case 'plague':
    case 'festival':
    case 'event': {
      const rowId = a.type === 'event' ? a.eventId : SHORTCUT_EVENTS[a.type];
      if (a.placeId && !w.locById.has(a.placeId)) throw new SimError('bad_action', 'Unknown place');
      const ev = startEvent(tc, rowId, { placeId: a.placeId || null, factionIds: a.factionIds || [], charIds: (a.charIds || []).filter((id) => sim.agents[id] && !sim.agents[id].dead), text: clip(String(a.text || '').trim(), 300) });
      if (!ev) throw new SimError('bad_action', 'Unknown event');
      value = ev;
      break;
    }
    case 'war':
    case 'peace': {
      const [x, y] = Array.isArray(a.factionIds) ? a.factionIds : [];
      if (!x || !y || x === y) throw new SimError('bad_action', 'Choose two factions');
      factionActor(tc, x);
      factionActor(tc, y);
      for (const [p, q] of [[x, y], [y, x]]) {
        const s = stanceOf(sim, p, q);
        if (a.type === 'war') { s.war = true; s.treaty = ''; s.tension = 100; s.affinity = Math.min(s.affinity, -40); } else { s.war = false; s.treaty = 'peace'; s.tension = Math.min(s.tension, 30); s.affinity = Math.max(s.affinity, 0); }
      }
      const nx = w.factionById.get(x).name;
      const ny = w.factionById.get(y).name;
      const text = a.type === 'war' ? `War: ${nx} and ${ny} take up arms against each other.` : `Peace: ${nx} and ${ny} lay down their arms.`;
      worldRecord(tc, text, { factionId: x });
      remember(tc, [...members(tc, x), ...members(tc, y)], text, 8);
      remember(tc, tc.order, text, 5);
      value = { factionIds: [x, y], war: a.type === 'war' };
      break;
    }
    case 'meet': {
      const [x, y] = Array.isArray(a.charIds) ? a.charIds : [];
      if (!x || !y || x === y) throw new SimError('bad_action', 'Choose two people');
      const ax = person(tc, x);
      const ay = person(tc, y);
      const at = a.placeId ? (w.locById.has(a.placeId) ? a.placeId : null) : ax.locationId;
      if (!at) throw new SimError('bad_action', 'Unknown place');
      for (const ag of [ax, ay]) {
        ag.locationId = at;
        ag.asleep = false;
        if (ag.transit) delete ag.transit;
        if (ag.dormant) { delete ag.dormant; delete ag.dormantSince; }
      }
      ax.activity = `face to face with ${nameOf(w, y)}`;
      ay.activity = `face to face with ${nameOf(w, x)}`;
      const text = `Fate brings ${nameOf(w, x)} and ${nameOf(w, y)} together at ${placeOf(w, at)}.`;
      userEvent(tc, text, { actorId: x, targetId: y, locationId: at });
      addMemory(ax, { t: tc.t, kind: 'event', text: `I ran into ${nameOf(w, y)} at ${placeOf(w, at)}.`, importance: 6 });
      addMemory(ay, { t: tc.t, kind: 'event', text: `I ran into ${nameOf(w, x)} at ${placeOf(w, at)}.`, importance: 6 });
      if (sim.settings.focusLocationId !== at && w.locById.has(at)) sim.settings.focusLocationId = at;
      value = { placeId: at };
      break;
    }
    case 'feel': {
      const [x, y] = Array.isArray(a.charIds) ? a.charIds : [];
      const f = FEELINGS[a.feeling];
      if (!f) throw new SimError('bad_action', 'Unknown feeling');
      if (!x || !y || x === y) throw new SimError('bad_action', 'Choose two people');
      const ax = person(tc, x);
      person(tc, y);
      shiftRelation(ax, y, { affinity: f.affinity, trust: f.trust, attraction: f.attraction, note: f.note }, 100);
      const vars = { name: nameOf(w, x), other: nameOf(w, y) };
      addMemory(ax, { t: tc.t, kind: 'thought', text: fillLine(f.thought, vars), importance: 8 });
      userEvent(tc, fillLine(f.line, vars), { actorId: x, targetId: y, locationId: ax.locationId });
      value = { ...ax.relations[y] };
      break;
    }
    case 'kill': {
      person(tc, a.charId);
      const cause = clip(String(a.cause || '').trim(), 200);
      const ev = killAgent(tc, a.charId, cause);
      if (ev) ev.type = 'user';
      if (sim.playerId === a.charId && sim.role === 'live') sim.role = 'god';
      value = ev;
      break;
    }
    case 'revive': {
      const ag = person(tc, a.charId, { alive: false });
      if (!ag.dead) throw new SimError('bad_action', `${nameOf(w, a.charId)} is alive`);
      delete ag.dead;
      delete ag.diedT;
      for (const n of NEEDS) ag.needs[n.id] = n.start;
      ag.activity = 'breathing again';
      ag.activityId = '';
      ag.mood = 'shaken';
      addMemory(ag, { t: tc.t, kind: 'event', text: 'I died, and then I was back. Nothing looks the same.', importance: 9 });
      const text = `${nameOf(w, a.charId)} lives again.`;
      userEvent(tc, text, { actorId: a.charId, locationId: ag.locationId });
      for (const [oid, o] of Object.entries(sim.agents)) {
        if (oid === a.charId || o.dead) continue;
        const r = o.relations && o.relations[a.charId];
        if ((r && (Math.abs(r.affinity) + Math.abs(r.attraction)) >= 40) || (o.locationId === ag.locationId && !o.asleep)) addMemory(o, { t: tc.t, kind: 'event', text, importance: 8 });
      }
      value = ag;
      break;
    }
    case 'newcomer': {
      value = await newcomer(tc, a);
      break;
    }
    default:
      throw new SimError('bad_action', `Unknown god tool "${a.type}"`);
  }
  tc.commit();
  trimLog(sim);
  return { events: tc.events, value };
}

async function newcomer(tc, a) {
  const { sim, w, project } = tc;
  const kind = a.kind === 'faction' ? 'faction' : 'person';
  if (a.placeId && !w.locById.has(a.placeId)) throw new SimError('bad_action', 'Unknown place');
  const used = w.chars.map((c) => c.name);
  let v = null;
  if (tc.ctx && typeof tc.ctx.run === 'function' && sim.settings.mode !== 'rules') {
    const res = await callModel(tc, 'sim.newcomer', {
      world: worldLine(project), kind: kind === 'faction' ? 'faction (a group with its own goals)' : 'person (an adult)',
      hint: clip(String(a.hint || '').trim(), 300), places: w.locs.map((l) => l.name).join(', '), factions: factionsDigest(w, sim) || w.factions.map((f) => f.name).join(', ') || '(none)'
    });
    if (res.value && String(res.value.name || '').trim()) v = res.value;
  }
  const r = tc.wr;
  if (!v) {
    v = kind === 'faction'
      ? { name: `The ${r.pick(['Lantern', 'Iron', 'Salt', 'Velvet', 'Ash', 'Crimson', 'Silent'])} ${r.pick(NEWCOMER.factionWords)}`, summary: '', goal: r.pick(NEWCOMER.factionGoals), methods: 'bribes, threats and favours owed' }
      : { name: genName(r, used), occupation: r.pick(NEWCOMER.occupations), goal: r.pick(NEWCOMER.goals), age: String(20 + r.int(35)), personality: 'restless, watchful, quick to charm', summary: '' };
    if (a.hint) v.summary = clip(String(a.hint), 200);
  }
  const name = clip(String(v.name).trim(), 80);
  const tag = { worldId: sim.id, newcomer: true };
  if (kind === 'faction') {
    const entry = newEntry('faction', {
      name, summary: clip(String(v.summary || `${name}, newly arrived.`), 400), keys: [name],
      fields: { goals: clip(String(v.goal || ''), 300), methods: clip(String(v.methods || ''), 300), ext: tag }
    });
    project.codex.push(entry);
    w.factions.push(entry);
    w.factionById.set(entry.id, entry);
    if (!sim.factions || typeof sim.factions !== 'object') sim.factions = {};
    sim.factions[entry.id] = seedFaction(w, entry, r);
    for (const f of w.factions) {
      if (f.id === entry.id || !sim.factions[f.id]) continue;
      sim.factions[entry.id].stances[f.id] = seedStance(entry, f, r);
      sim.factions[f.id].stances[entry.id] = seedStance(f, entry, r);
    }
    const text = `A new power rises: ${name}${v.goal ? `. They want to ${String(v.goal).replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(/\.$/, '')}` : ''}.`;
    worldRecord(tc, text, { factionId: entry.id, placeId: a.placeId || null });
    remember(tc, tc.order, text, 5);
    return entry;
  }
  const home = a.placeId || (resolveEntry(w.locs, v.home) || {}).id || (w.locs.length ? w.locs[r.int(w.locs.length)].id : null);
  const faction = v.faction ? resolveEntry(w.factions, v.faction) : null;
  const age = Math.max(18, Math.floor(Number(String(v.age || '').replace(/[^0-9]/g, '')) || 25));
  const entry = newEntry('character', {
    name, summary: clip(String(v.summary || `${name}, a newcomer${v.occupation ? `, ${v.occupation}` : ''}.`), 400), keys: [name.split(' ')[0]],
    fields: {
      age: String(age), occupation: clip(String(v.occupation || ''), 80), appearance: clip(String(v.appearance || ''), 300), visual: clip(String(v.visual || ''), 300),
      personality: clip(String(v.personality || ''), 300), secrets: clip(String(v.secrets || ''), 300), goals: v.goal ? [clip(String(v.goal), 200)] : [],
      homeId: home, ...(faction ? { factionId: faction.id, factionRole: 'newcomer' } : {}), ext: tag
    }
  });
  project.codex.push(entry);
  if (Array.isArray(sim.castIds)) sim.castIds.push(entry.id);
  // A fresh world view includes the newcomer; their needs and place come from the people rng.
  const w2 = buildWorld(project, sim);
  const rng = createRng(sim.rngState);
  const agent = initAgent(w2, sim, entry, rng);
  if (home) agent.locationId = home;
  agent.asleep = false;
  agent.activity = 'just arrived';
  agent.activityId = '';
  sim.agents[entry.id] = agent;
  seedRelations(w2, sim.agents, [entry.id]);
  sim.rngState = rng.state;
  tc.rng = createRng(sim.rngState);
  const text = `A newcomer arrives at ${home ? placeOf(w2, home) : 'the edge of things'}: ${name}${v.occupation ? `, ${v.occupation}` : ''}.`;
  userEvent(tc, text, { actorId: entry.id, locationId: home });
  for (const [id, o] of Object.entries(sim.agents)) if (id !== entry.id && !o.dead && !o.asleep && o.locationId === home) addMemory(o, { t: tc.t, kind: 'event', text, importance: 5 });
  addMemory(agent, { t: tc.t, kind: 'event', text: `I arrived here${v.goal ? `. I want to ${String(v.goal).replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(/\.$/, '')}` : ''}.`, importance: 7 });
  return entry;
}

/**
 * Time skip: a checkpoint, then `ticks` rules ticks (no model calls; capped at skipMaxTicks), then
 * one summary line in the feed (type `world`) with the biggest happenings, deaths and changes.
 * @returns {Promise<{ ticks: number, summary: string, events: object[], checkpointId: string }>}
 */
export async function timeSkip(project, { ticks = 24, signal } = {}) {
  const sim = needSim(project);
  // A leader may skip ahead too (orders take time to show); everyone else needs "Play god".
  if (sim.role !== 'lead') requireGod(sim, 'Skipping time');
  const n = clamp(Math.round(Number(ticks) || 1), 1, SIM_DEFAULTS.skipMaxTicks);
  const from = simTime(sim).label;
  const cp = makeCheckpoint(sim, { kind: 'skip', label: `Before the skip (${from})` });
  const alive = new Set(Object.keys(sim.agents).filter((id) => !sim.agents[id].dead));
  const all = [];
  for (let i = 0; i < n; i++) {
    if (signal && signal.aborted) break;
    const evs = await tickSim(null, project, { signal });
    for (const e of evs) all.push(e);
    if (all.length > 4000) all.splice(0, all.length - 4000);
  }
  const w = buildWorld(project, sim);
  const big = all.filter((e) => e.type === 'world' || e.type === 'user' || (e.type === 'talk' && /married|kiss|love|fight|betray/i.test(e.text)));
  const deaths = [...alive].filter((id) => sim.agents[id] && sim.agents[id].dead).map((id) => nameOf(w, id));
  const lines = [...new Set(big.map((e) => clip(e.text, 140).replace(/\.$/, '')))].slice(-6);
  const to = simTime(sim).label;
  const summary = clip(`Time passes (${from} to ${to}). ${lines.length ? `${lines.join('. ')}.` : 'Life goes on quietly.'}${deaths.length ? ` Gone: ${deaths.join(', ')}.` : ''}`, 1200);
  const t = clockT(sim.clock);
  const ev = makeEvent(t, 'world', { text: summary });
  sim.log.push(ev);
  trimLog(sim);
  for (const a of Object.values(sim.agents)) if (!a.dead && !a.dormant) addMemory(a, { t, kind: 'event', text: clip(summary, 300), importance: 5, count: false });
  return { ticks: n, summary, events: [...all, ev], checkpointId: cp.id };
}

/** Save a checkpoint now (any role). Returns its info. */
export function checkpoint(project, { label = '' } = {}) {
  const sim = needSim(project);
  return makeCheckpoint(sim, { kind: 'manual', label: label || simTime(sim).label });
}

/** Rewind the world to a checkpoint ("Play god"). Later checkpoints are dropped. Returns its info. */
export function rewind(project, checkpointId) {
  const sim = needSim(project);
  requireGod(sim, 'Rewinding time');
  const role = sim.role;
  const info = restoreCheckpoint(sim, checkpointId);
  if (!info) throw new SimError('bad_action', 'Unknown checkpoint');
  sim.role = role;
  sim.log.push(makeEvent(clockT(sim.clock), 'system', { text: `Time runs back to ${info.label || simTime(sim).label}.` }));
  trimLog(sim);
  return info;
}

export { listCheckpoints };

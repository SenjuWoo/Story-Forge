// Rules mode for the living world: needs, sleep, the rule engine's choice of action, applying an
// action (effects, events, memories) and small talk. Everything random goes through tc.rng.
// Used on its own (no model) and as the fallback for anything the director does not cover.

import { clamp } from './util.js';
import { NEEDS, ACTIVITIES, SMALL_TALK, MOODS, SIM_DEFAULTS, MEMORY } from '../data/simrules.js';
import { addMemory } from './sim-memory.js';
import {
  WORK_PARTS, intendedPlace, segmentFor, nextHop, nameOf, placeOf, fillLine, makeEvent,
  locationInText, relationOf, shiftRelation
} from './sim-world.js';
import { namedIn } from './sim-names.js';
import { travel as travelOn, wanderOptions } from './sim-places.js';

const ACT = Object.fromEntries(ACTIVITIES.map((a) => [a.id, a]));
/** Activity energy costs are scaled down: the base drift in NEEDS already models a day's fatigue. */
export const ENERGY_EFFECT_SCALE = 0.1;
/** Below this energy in the evening a character calls it an early night. */
const EARLY_NIGHT = 15;
/** Below this energy anyone falls asleep where they are. */
const COLLAPSE = 4;
const IMPORTANCE = { sleep: 1, eat: 1, work: 2, socialise: 3, relax: 1, flirt: 5, wander: 1, pursue: 3, brood: 2, move: 1, talk: 3 };
const LOW_MOODS = new Set(['lonely', 'irritable', 'wistful', 'tired', 'wary']);

/** Record an event: log it, give the actor (and target) a memory, witnesses remember at -1. */
export function record(tc, type, { actorId = null, targetId = null, locationId = null, text = '' }, importance = MEMORY.defaultImportance,
  { kind = 'event', actorMemory = true, witnesses = true } = {}) {
  const ev = makeEvent(tc.t, type, { actorId, targetId, locationId, text });
  if (!ev.text) return null;
  tc.sim.log.push(ev);
  tc.events.push(ev);
  const imp = clamp(Math.round(Number(importance) || MEMORY.defaultImportance), 1, 10);
  const agents = tc.sim.agents;
  if (actorMemory) {
    for (const id of [actorId, targetId]) if (id && agents[id] && !agents[id].asleep) addMemory(agents[id], { t: tc.t, kind, text: ev.text, importance: imp });
  }
  if (witnesses && locationId) {
    for (const id of tc.order) {
      if (id === actorId || id === targetId) continue;
      const a = agents[id];
      if (a && !a.asleep && a.locationId === locationId) addMemory(a, { t: tc.t, kind, text: ev.text, importance: Math.max(1, imp - 1), count: false });
    }
  }
  return ev;
}

/**
 * Step 1: needs drift for one tick (sleepers do not tire, get lonely or bored; hunger rises half as
 * fast). `needs` (ids) limits which needs drift at this scale; null = all.
 */
export function driftNeeds(agent, minutes, needs = null) {
  const hours = minutes / 60;
  for (const n of NEEDS) {
    if (needs && !needs.includes(n.id)) continue;
    let rate = n.perHour;
    if (agent.asleep) {
      if (n.id === 'energy' || n.id === 'social' || n.id === 'fun' || n.id === 'drive') rate = 0;
      if (n.id === 'hunger') rate /= 2;
    }
    agent.needs[n.id] = clamp((Number(agent.needs[n.id]) || 0) + rate * hours, 0, 100);
  }
}

/** Apply an activity's effects scaled to the tick length (`needs`: only these ids; null = all). */
export function applyEffects(agent, activityId, minutes, needs = null) {
  const a = ACT[activityId];
  if (!a || !a.effects) return;
  const k = minutes / 30;
  for (const [need, v] of Object.entries(a.effects)) {
    if (needs && !needs.includes(need)) continue;
    const scale = need === 'energy' && v < 0 && activityId !== 'sleep' ? ENERGY_EFFECT_SCALE : 1;
    agent.needs[need] = clamp((Number(agent.needs[need]) || 0) + v * k * scale, 0, 100);
  }
}

/** Whether a character should be asleep now and where their bed is. */
export function sleepPlan(tc, charId) {
  const home = tc.w.home.get(charId) || null;
  if (tc.scale && tc.scale.sleep === false) return { time: false, bed: home };
  const seg = segmentFor(tc.w, charId, tc.part.id);
  if (seg.sleep) return { time: true, bed: seg.locationId || home };
  if (tc.part.id === 'night' || tc.part.id === 'late') {
    const target = intendedPlace(tc.w, charId, tc.part.id);
    const atNight = !seg.awake && (!seg.named || target === home);
    return { time: atNight, bed: home };
  }
  if (tc.part.id === 'evening' && tc.sim.agents[charId] && tc.sim.agents[charId].needs.energy < EARLY_NIGHT) return { time: true, bed: home };
  return { time: false, bed: home };
}

/**
 * Whether a character should be heading to bed now (their sleep time and tired, or deep night, or
 * a schedule segment that says they sleep). Agents due for bed are left to the rule engine in
 * llm mode so the director never keeps the whole town up.
 */
export function dueForBed(tc, id) {
  const sp = sleepPlan(tc, id);
  const agent = tc.sim.agents[id];
  return sp.time && (agent.needs.energy < 35 || tc.part.id === 'night' || segmentFor(tc.w, id, tc.part.id).sleep);
}

/** Step 2: wake sleepers whose night is over; anyone at the end of their strength drops off. */
export function wakeOrCollapse(tc, id) {
  const agent = tc.sim.agents[id];
  const plan = sleepPlan(tc, id);
  if (agent.asleep) {
    const rested = agent.needs.energy >= 50 && tc.rng.chance(0.6);
    const bedtime = plan.time || tc.part.id === 'evening'; // an early night is not cut short
    if ((!bedtime && (rested || agent.needs.energy >= 95)) || agent.needs.hunger >= 95) {
      agent.asleep = false;
      agent.activity = 'waking up';
      record(tc, 'action', { actorId: id, locationId: agent.locationId, text: `${nameOf(tc.w, id)} wakes up at ${placeOf(tc.w, agent.locationId)}.` }, 1);
    }
  } else if (agent.needs.energy < COLLAPSE) {
    agent.asleep = true;
    agent.activity = 'asleep';
    agent.mood = 'tired';
    record(tc, 'action', { actorId: id, locationId: agent.locationId, text: `${nameOf(tc.w, id)} can barely keep their eyes open and dozes off at ${placeOf(tc.w, agent.locationId)}.` }, 2);
  }
}

function awakeAt(tc, locId, exceptId) {
  return tc.order.filter((id) => id !== exceptId && tc.sim.agents[id] && !tc.sim.agents[id].asleep && tc.sim.agents[id].locationId === locId);
}

function bestBy(tc, agent, ids, key) {
  let best = null;
  let bestV = -Infinity;
  for (const id of ids) {
    const v = (agent.relations[id] ? agent.relations[id][key] : 0) + tc.rng.next() * 0.5;
    if (v > bestV) {
      bestV = v;
      best = id;
    }
  }
  return { id: best, value: bestV };
}

/** Rule engine (spec priority: pressing need -> scheduled work -> goal -> social -> wander). */
export function decideRules(tc, id) {
  const { w, sim, rng, part } = tc;
  const agent = sim.agents[id];
  const here = agent.locationId;
  const others = awakeAt(tc, here, id);
  const workHours = WORK_PARTS.includes(part.id);
  const target = intendedPlace(w, id, part.id);
  const n = agent.needs;
  const go = (to, label) => travelAction(tc, id, to, label);
  const on = (need) => !tc.needs || tc.needs.includes(need);

  // 0. Starving beats everything, even bed.
  if (on('hunger') && n.hunger >= 90) return { activityId: 'eat' };
  // 1. Sleep at night (or when the schedule says so), at home.
  const sp = sleepPlan(tc, id);
  if (dueForBed(tc, id)) {
    if (on('hunger') && n.hunger > 40 && agent.activityId !== 'sleep') return { activityId: 'eat' }; // supper before bed
    if (!sp.bed || here === sp.bed) return { activityId: 'sleep' };
    return go(sp.bed, 'heading home to sleep');
  }
  // 2. Pressing needs.
  if (on('hunger') && n.hunger > ACT.eat.above) return { activityId: 'eat' };
  if (on('drive') && n.drive > ACT.flirt.above && others.length) {
    const b = bestBy(tc, agent, others, 'attraction');
    if (b.id && relationOf(agent, b.id).attraction >= ACT.flirt.attraction) return { activityId: 'flirt', otherId: b.id };
  }
  if (on('social') && n.social < (workHours ? 25 : ACT.socialise.below)) {
    if (others.length) return { activityId: 'socialise', otherId: bestBy(tc, agent, others, 'affinity').id };
    const spot = busiestPlace(tc, id);
    if (spot && spot !== here) return go(spot, 'looking for company');
  }
  if (on('fun') && n.fun < (workHours ? 20 : ACT.relax.below)) return { activityId: LOW_MOODS.has(agent.mood) && rng.chance(0.4) ? 'brood' : 'relax' };
  // 3. Where the day says they should be.
  if (target && here !== target) return go(target, '');
  const seg = segmentFor(w, id, part.id);
  const hasWork = (w.work.get(id) && target === w.work.get(id)) || seg.named || !!seg.text;
  if (target && workHours && hasWork) {
    if (agent.goal && rng.chance(0.12)) return { activityId: 'pursue' };
    return { activityId: 'work' };
  }
  // 4. Their goal: a person or a place named in it pulls them there.
  if (agent.goal && rng.chance(0.35)) {
    const person = namedIn(w.chars.filter((c) => c.id !== id), agent.goal).find((c) => sim.agents[c.id] && !sim.agents[c.id].asleep && !sim.agents[c.id].dead && !sim.agents[c.id].dormant);
    if (person) {
      const loc = sim.agents[person.id].locationId;
      if (loc === here) return { activityId: 'socialise', otherId: person.id, addressed: true };
      if (loc) return go(loc, `looking for ${nameOf(w, person.id)}`);
    }
    const place = locationInText(w.locs, agent.goal);
    if (place && place.id !== here) return go(place.id, '');
    return { activityId: 'pursue' };
  }
  // 5. Company.
  if (others.length && rng.chance(0.45)) return { activityId: 'socialise', otherId: bestBy(tc, agent, others, 'affinity').id };
  // 6. Drift.
  if (rng.chance(target ? 0.1 : 0.3)) {
    const opts = wanderOptions(w, here);
    if (opts.length) return { activityId: 'wander', moveTo: rng.pick(opts), label: '' };
  }
  return { activityId: LOW_MOODS.has(agent.mood) && rng.chance(0.5) ? 'brood' : 'relax' };
}

/**
 * A move toward `to` for one tick: one linked hop in a flat world at town scale (0.2.0), else as
 * far as the scale's travel budget goes through the place tree; a long step carries over.
 */
export function travelAction(tc, id, to, label = '') {
  const agent = tc.sim.agents[id];
  const here = agent.locationId;
  if (!tc.budget || (!tc.w.tree.nested && tc.budget === 1)) return { activityId: 'wander', moveTo: nextHop(tc.w, here, to), label };
  const r = travelOn(tc.w, here, to, { budget: tc.budget, travel: tc.scale.travel, transit: agent.transit || null, nextHop });
  return { activityId: 'wander', moveTo: r.at, label, transit: r.transit, travelTo: to };
}

function busiestPlace(tc, id) {
  const agent = tc.sim.agents[id];
  let best = null;
  let bestV = 0;
  for (const l of tc.w.locs) {
    const there = awakeAt(tc, l.id, id);
    if (!there.length) continue;
    const v = there.length + there.reduce((s, o) => s + Math.max(0, relationOf(agent, o).affinity) / 50, 0);
    if (v > bestV) {
      bestV = v;
      best = l.id;
    }
  }
  return best;
}

function moodAfter(tc, agent, activityId) {
  const n = agent.needs;
  if (n.hunger > 75) return 'hungry';
  if (n.energy < 20) return 'tired';
  if (n.social < 25) return 'lonely';
  if (n.drive > 80) return 'restless';
  switch (activityId) {
    case 'flirt': return 'smitten';
    case 'socialise': return n.fun > 50 ? 'cheerful' : 'content';
    case 'work': return 'focused';
    case 'pursue': return tc.rng.chance(0.5) ? 'eager' : 'focused';
    case 'brood': return tc.rng.pick(['wistful', 'irritable', 'wary']);
    case 'eat': case 'relax': return 'content';
    default: return agent.mood && MOODS.includes(agent.mood) && tc.rng.chance(0.7) ? agent.mood : 'content';
  }
}

function labelFor(tc, activityId, otherId, agent) {
  switch (activityId) {
    case 'sleep': return 'asleep';
    case 'eat': return 'eating';
    case 'work': return 'working';
    case 'socialise': return `talking with ${nameOf(tc.w, otherId)}`;
    case 'flirt': return `flirting with ${nameOf(tc.w, otherId)}`;
    case 'relax': return 'taking it easy';
    case 'pursue': return agent.goal ? `working on: ${agent.goal}` : 'busy with a plan';
    case 'brood': return 'brooding';
    default: return 'looking around';
  }
}

/**
 * Step 4 for a rules action: move, effects, activity, mood, an event (routine repeats are logged
 * only now and then) and memories. Returns the action with `eventText` filled.
 */
export function applyRulesAction(tc, id, action) {
  const { w, sim, rng } = tc;
  const agent = sim.agents[id];
  const prevActivity = agent.activityId || '';
  const prevLoc = agent.locationId;
  let activityId = action.activityId;
  const name = nameOf(w, id);
  const linesOf = (act) => (tc.scale && tc.scale.lines && Array.isArray(tc.scale.lines[act]) && tc.scale.lines[act].length ? tc.scale.lines[act] : (ACT[act] || ACT.relax).lines);
  if (action.transit) agent.transit = action.transit;
  else if (agent.transit) delete agent.transit;
  if (action.moveTo && action.moveTo !== agent.locationId && w.locById.has(action.moveTo)) {
    agent.locationId = action.moveTo;
    applyEffects(agent, 'wander', tc.minutes, tc.needs);
    const dest = action.transit && action.travelTo ? action.travelTo : action.moveTo;
    agent.activity = action.label || `${action.transit ? 'on the way to' : 'walking to'} ${placeOf(w, dest, { midSentence: false })}`;
    agent.activityId = 'wander';
    agent.mood = moodAfter(tc, agent, 'wander');
    const line = fillLine(rng.pick(linesOf('wander')), { name, place: placeOf(w, action.moveTo) });
    record(tc, 'move', { actorId: id, locationId: action.moveTo, text: line }, IMPORTANCE.move);
    return { ...action, eventText: line };
  }
  if (action.transit && action.travelTo) {
    // A long stretch of road: still travelling, no new place this tick.
    applyEffects(agent, 'wander', tc.minutes, tc.needs);
    agent.activity = action.label || `on the way to ${placeOf(w, action.travelTo, { midSentence: false })}`;
    agent.activityId = 'wander';
    return { ...action, eventText: '' };
  }
  if (activityId === 'wander') activityId = 'relax';
  const def = ACT[activityId] || ACT.relax;
  const otherId = action.otherId && sim.agents[action.otherId] ? action.otherId : null;
  if (def.withOther && !otherId) activityId = 'relax';
  applyEffects(agent, activityId, tc.minutes, tc.needs);
  agent.asleep = activityId === 'sleep';
  agent.activity = labelFor(tc, activityId, otherId, agent);
  agent.activityId = activityId;
  agent.mood = activityId === 'sleep' ? agent.mood : moodAfter(tc, agent, activityId);
  if (activityId === 'flirt' && otherId) {
    const other = sim.agents[otherId];
    const welcome = relationOf(other, id).affinity >= 0;
    shiftRelation(other, id, welcome ? { affinity: 2, attraction: 3 } : { affinity: -3 });
  }
  const line = fillLine(rng.pick(linesOf(activityId)), { name, place: placeOf(w, agent.locationId), other: otherId ? nameOf(w, otherId) : 'someone' });
  const repeat = prevActivity === activityId && prevLoc === agent.locationId && !otherId;
  const show = activityId === 'sleep' ? prevActivity !== 'sleep' : !repeat || rng.chance(0.3);
  if (show) record(tc, 'action', { actorId: id, targetId: otherId, locationId: agent.locationId, text: line }, IMPORTANCE[activityId] || 2);
  return { ...action, activityId, otherId, eventText: show ? line : '' };
}

/**
 * Step 5 candidates: a pair (or group) in one place where someone addressed another this tick,
 * else a random co-located pair by SIM_DEFAULTS.talkChance. Null when nobody talks.
 */
export function pickConversation(tc, addressed) {
  const agents = tc.sim.agents;
  const ok = (id) => agents[id] && !agents[id].asleep;
  for (const a of addressed) {
    if (ok(a.from) && ok(a.to) && agents[a.from].locationId === agents[a.to].locationId && agents[a.from].locationId) {
      const loc = agents[a.from].locationId;
      const extra = awakeAt(tc, loc, a.from).filter((x) => x !== a.to).slice(0, 1);
      return { ids: [a.from, a.to, ...extra], locationId: loc, reason: a.reason || '' };
    }
  }
  const spots = tc.w.locs.map((l) => ({ loc: l.id, ids: awakeAt(tc, l.id, null) })).filter((s) => s.ids.length >= 2);
  if (!spots.length || !tc.rng.chance(SIM_DEFAULTS.talkChance)) return null;
  const s = tc.rng.pick(spots);
  const pair = tc.rng.shuffle(s.ids).slice(0, 2);
  return { ids: pair, locationId: s.loc, reason: '' };
}

/** Rules conversation: one SMALL_TALK line, +2..+6 affinity both ways, company for both. */
export function rulesTalk(tc, conv) {
  const [a, b] = conv.ids;
  const line = fillLine(tc.rng.pick(SMALL_TALK), { a: nameOf(tc.w, a), b: nameOf(tc.w, b), place: placeOf(tc.w, conv.locationId) });
  const gain = 2 + tc.rng.int(5);
  shiftRelation(tc.sim.agents[a], b, { affinity: gain });
  shiftRelation(tc.sim.agents[b], a, { affinity: 2 + tc.rng.int(5) });
  for (const id of [a, b]) tc.sim.agents[id].needs.social = clamp(tc.sim.agents[id].needs.social + 8, 0, 100);
  return record(tc, 'talk', { actorId: a, targetId: b, locationId: conv.locationId, text: line }, IMPORTANCE.talk);
}

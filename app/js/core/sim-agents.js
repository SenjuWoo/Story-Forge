// Living world: agents. Creating an agent for a character (place for the time of day, needs with
// seeded jitter, first goal, day plan), seeding relations from the sheets, and reconciling a
// running world with codex changes. Moved out of sim.js unchanged in behaviour (0.2.0 order of
// random draws) so god tools can add newcomers without a circular import.

import { clamp } from './util.js';
import { newAgent } from './schema.js';
import { NEEDS, DAY_PARTS } from '../data/simrules.js';
import { clip } from './sim-names.js';
import { partAt, intendedPlace, segmentFor, seedRelation, WORK_PARTS } from './sim-world.js';
import { scaleOf } from './sim-scale.js';

export function placeFor(w, id, minute, rng) {
  const part = partAt(minute).id;
  const loc = intendedPlace(w, id, part) || w.home.get(id);
  if (loc && w.locById.has(loc)) return loc;
  return w.locs.length ? rng.pick(w.locs).id : null;
}

export function initAgent(w, sim, c, rng) {
  const needs = {};
  for (const n of NEEDS) needs[n.id] = clamp(n.start + rng.int(21) - 10, 0, 100);
  const minute = sim.clock.minute;
  const part = partAt(minute).id;
  const loc = placeFor(w, c.id, minute, rng);
  const seg = segmentFor(w, c.id, part);
  const nightHome = (part === 'night' || part === 'late') && !seg.awake && loc === w.home.get(c.id);
  // Scales without sleep (ticks of a day or more) never start anyone asleep.
  const asleep = scaleOf(sim).sleep !== false && !!(seg.sleep || nightHome);
  const goals = Array.isArray(c.fields && c.fields.goals) ? c.fields.goals.filter((g) => String(g || '').trim()) : [];
  const agent = newAgent(c.id, {
    locationId: loc, asleep, needs, goal: goals[0] ? String(goals[0]).trim() : '',
    mood: 'content', activity: asleep ? 'asleep' : (WORK_PARTS.includes(part) && loc === w.work.get(c.id) ? 'working' : 'looking around'),
    activityId: asleep ? 'sleep' : '', plan: planFor(w, c.id)
  });
  return agent;
}

/** The day plan (one slot per day part) derived from the schedule, for display. */
export function planFor(w, id) {
  return DAY_PARTS.map((p) => {
    const seg = segmentFor(w, id, p.id);
    const loc = intendedPlace(w, id, p.id);
    const sleeps = seg.sleep || ((p.id === 'night' || p.id === 'late') && !seg.awake && (!seg.named || loc === w.home.get(id)));
    const working = WORK_PARTS.includes(p.id) && loc && (loc === w.work.get(id) || seg.named || seg.text);
    const activity = sleeps ? 'sleep' : working ? 'work' : seg.text ? clip(seg.text, 60) : 'free time';
    return { start: p.from, end: p.to, activity, locationId: loc || null };
  });
}

export function seedRelations(w, agents, only = null) {
  for (const c of w.chars) {
    const agent = agents[c.id];
    if (!agent || (only && !only.includes(c.id))) continue;
    for (const rel of Array.isArray(c.fields && c.fields.relations) ? c.fields.relations : []) {
      const target = rel && rel.targetId && w.charById.has(rel.targetId)
        ? rel.targetId
        : (w.chars.find((o) => o.id !== c.id && rel && rel.targetName && o.name.toLowerCase() === String(rel.targetName).trim().toLowerCase()) || {}).id;
      if (!target || target === c.id) continue;
      agent.relations[target] = seedRelation(rel);
    }
  }
}

/** Add agents for characters created after the sim started; re-home anyone in a missing place. */
export function reconcile(w, sim, rng) {
  for (const c of w.chars) if (!sim.agents[c.id]) sim.agents[c.id] = initAgent(w, sim, c, rng);
  for (const c of w.chars) {
    const a = sim.agents[c.id];
    if (!a.locationId || !w.locById.has(a.locationId)) a.locationId = placeFor(w, c.id, sim.clock.minute, rng);
    if (!a.plan || !a.plan.length) a.plan = planFor(w, c.id);
  }
}

// Living world 0.4.0: the leader's standing. In the role "lead" the user runs the world (CEO,
// mayor, ruler, head of the house: LEAD_TITLES) and `sim.lead` keeps what that costs:
//   approval   0..100, the rating shown everywhere; drifts each tick toward what the people think
//              of you (personal opinions) and how the place feels (company morale, crowd mood or
//              the named people's needs)
//   opinions   { charId: -100..100 } what each named person thinks of you; fades toward neutral
//   treasury   0..100, your purse where no faction holds the money (a town, a house)
//   factionId  the faction you govern through at city scale and up (most places held), or null
//   goal, last (the latest order), orders, crises, council (people you appointed), history
// The step runs only while the role is "lead" (other worlds and roles keep their exact random
// sequence). A crisis can strike when approval collapses. Directives themselves are sim-lead.js.

import { clamp } from './util.js';
import { LEAD_TITLES } from '../data/simrules.js';
import { LEAD, LEAD_CRISES } from '../data/simlead.js';
import { addMemory } from './sim-memory.js';
import { makeEvent, fillLine, nameOf, clockT } from './sim-world.js';
import { companyNote } from './sim-company.js';

const finite = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;

/** The leader's title at a scale ("CEO", "Mayor", "Ruler"...). */
export function leadTitle(scaleId) {
  return LEAD_TITLES[scaleId] || LEAD_TITLES.town;
}

/** The faction a leader governs through: the one holding the most places, else null (not at the company scale). */
export function rulerFaction(w, sim) {
  if (sim.scale === 'company' || !sim.factions || !Object.keys(sim.factions).length) return null;
  const held = new Map();
  for (const c of Object.values(sim.crowds || {})) if (c.controllerId && sim.factions[c.controllerId]) held.set(c.controllerId, (held.get(c.controllerId) || 0) + 1);
  let best = null;
  let n = 0;
  for (const f of w.factions) if ((held.get(f.id) || 0) > n) { n = held.get(f.id); best = f.id; }
  return best;
}

/** Create or normalise `sim.lead`. Returns it. */
export function ensureLead(w, sim) {
  const l = sim.lead && typeof sim.lead === 'object' ? sim.lead : {};
  l.approval = round1(clamp(finite(l.approval, LEAD.startApproval), 0, 100));
  if (!l.opinions || typeof l.opinions !== 'object') l.opinions = {};
  if (!Array.isArray(l.history)) l.history = [];
  l.treasury = round1(clamp(finite(l.treasury, LEAD.startTreasury), 0, 100));
  if (typeof l.goal !== 'string') l.goal = '';
  if (l.last === undefined) l.last = null;
  l.orders = Math.max(0, Math.floor(finite(l.orders)));
  l.crises = Math.max(0, Math.floor(finite(l.crises)));
  if (!Array.isArray(l.council)) l.council = [];
  if (l.factionId === undefined || (l.factionId && !(sim.factions && sim.factions[l.factionId]))) l.factionId = rulerFaction(w, sim);
  if (l.since === undefined) l.since = clockT(sim.clock);
  sim.lead = l;
  return l;
}

/** What one person thinks of you (-100..100). */
export function opinionOf(sim, id) {
  return finite(sim && sim.lead && sim.lead.opinions && sim.lead.opinions[id], 0);
}

/** Shift one person's opinion of you. Returns the new value. */
export function shiftOpinion(sim, id, d) {
  const l = sim.lead;
  if (!l || !id) return 0;
  l.opinions[id] = round1(clamp(opinionOf(sim, id) + finite(d), -100, 100));
  return l.opinions[id];
}

/** How the place feels, 0..100: company morale, else the crowds you rule (or all), else the named people. */
export function moodOf(w, sim, ids) {
  if (sim.company) return finite(sim.company.morale, 50);
  const crowds = Object.values(sim.crowds || {});
  const ruled = sim.lead && sim.lead.factionId ? crowds.filter((c) => c.controllerId === sim.lead.factionId) : [];
  const pool = ruled.length ? ruled : crowds;
  if (pool.length) return pool.reduce((s, c) => s + finite(c.mood, 50), 0) / pool.length;
  const people = ids.map((id) => sim.agents[id]).filter((a) => a && !a.dead);
  if (!people.length) return 50;
  return people.reduce((s, a) => s + (finite(a.needs.fun, 50) + finite(a.needs.social, 50)) / 2, 0) / people.length;
}

/** The rating approval drifts toward: personal opinions and the mood. */
export function approvalTarget(w, sim, ids) {
  const living = ids.filter((id) => sim.agents[id] && !sim.agents[id].dead);
  const avg = living.length ? living.reduce((s, id) => s + opinionOf(sim, id), 0) / living.length : 0;
  return clamp(LEAD.opinionWeight * (50 + avg / 2) + (1 - LEAD.opinionWeight) * moodOf(w, sim, living), 0, 100);
}

function pushHistory(sim, t) {
  const l = sim.lead;
  l.history.push({ t, approval: l.approval });
  if (l.history.length > LEAD.history) l.history.splice(0, l.history.length - LEAD.history);
}

/**
 * One tick of standing (role "lead" only): approval drifts, opinions fade, and below
 * LEAD.crisisBelow a crisis may strike (a world event naming the angriest person).
 */
export function leadStep(tc) {
  const { sim, w } = tc;
  if (sim.role !== 'lead' || !sim.lead) return;
  const l = sim.lead;
  const k = Math.min(1, tc.tickMin / 60);
  const target = approvalTarget(w, sim, tc.order);
  l.approval = round1(clamp(l.approval + (target - l.approval) * LEAD.drift * k, 0, 100));
  const decay = Math.pow(LEAD.opinionDecay, k);
  for (const id of Object.keys(l.opinions)) l.opinions[id] = round1(finite(l.opinions[id]) * decay);
  if (l.approval < LEAD.crisisBelow && tc.wr.chance(LEAD.crisisChance)) {
    const lines = LEAD_CRISES[sim.scale] || LEAD_CRISES.town;
    const living = tc.order.filter((id) => sim.agents[id] && !sim.agents[id].dead);
    const angriest = living.slice().sort((a, b) => opinionOf(sim, a) - opinionOf(sim, b) || (a < b ? -1 : 1))[0];
    const text = fillLine(tc.wr.pick(lines), { title: leadTitle(sim.scale), company: sim.company ? sim.company.name : '', name: angriest ? nameOf(w, angriest) : 'someone' });
    const ev = makeEvent(tc.t, 'world', { actorId: angriest || null, text });
    ev.eventId = 'lead-crisis';
    sim.log.push(ev);
    tc.events.push(ev);
    for (const id of living) if (!sim.agents[id].asleep) addMemory(sim.agents[id], { t: tc.t, kind: 'event', text, importance: 7 });
    l.approval = round1(clamp(l.approval - 2, 0, 100));
    l.crises += 1;
  }
  pushHistory(sim, tc.t);
}

/** Record approval now (after an order) for the trend. */
export function noteApproval(sim, t) {
  if (sim.lead) pushHistory(sim, t);
}

/** The trend of approval: -1, 0 or 1 against LEAD.trendSpan entries back. */
export function approvalTrend(sim) {
  const h = (sim && sim.lead && sim.lead.history) || [];
  if (h.length < 2) return 0;
  const then = h[Math.max(0, h.length - 1 - LEAD.trendSpan)];
  const d = finite(sim.lead.approval) - finite(then.approval);
  return Math.abs(d) < 0.5 ? 0 : d > 0 ? 1 : -1;
}

/**
 * Lines for the director (model colour): the company report and, while someone leads, who they
 * are, their approval, their goal and their latest order. Empty for worlds with neither.
 */
export function leadNote(w, sim) {
  const bits = [];
  const co = companyNote(sim);
  if (co) bits.push(co);
  if (sim.role === 'lead' && sim.lead) {
    const l = sim.lead;
    bits.push(`THE ${leadTitle(sim.scale).toUpperCase()} (the user) runs this place by orders; approval ${Math.round(l.approval)} of 100.${l.goal ? ` Their goal for everyone: ${l.goal}.` : ''}${l.last && l.last.line ? ` Their latest order: ${l.last.line}` : ''} People react to their orders, gossip about them, scheme for or against them.`);
  }
  return bits.join('\n');
}

// Living world: a deterministic, real-time simulation of the codex characters living in the
// codex places (SPEC 6.12, 6.18). Rules mode needs no model; llm mode lets a director model decide
// for up to 8 characters per tick with the rule engine covering everyone else and every failure.
// A world has a scale (house, town, company, city, country, world: data/simrules.js SCALES), honours nested
// places, runs factions and crowds at city scale and up, and only details the place in view at
// country and world scale. All randomness comes from createRng(sim.rngState) (people) and
// createRng(sim.worldRngState) (society, events, weather); nothing reads the wall clock.

import { createRng, clamp, deepClone, isAbortError } from './util.js';
import { newSim, newSession, newMsg, newBlock, newChapter } from './schema.js';
import { NEEDS, MEMORY, SIM_DEFAULTS, WEATHER, BLESSINGS } from '../data/simrules.js';
import { addMemory, pruneMemories, scoreMemories } from './sim-memory.js';
import { clip, shortName } from './sim-names.js';
import {
  SimPaused, SimError, buildWorld, clockT, partAt, hhmm, stamp, intendedPlace,
  makeEvent, nameOf, placeOf, locationInText
} from './sim-world.js';
import { driftNeeds, wakeOrCollapse, decideRules, applyRulesAction, applyEffects, pickConversation, dueForBed } from './sim-rules.js';
import {
  digestFor, directorStep, conversationStep, reflectionStep, worldLine, recentLines, callModel, feelingWords, resolveMove
} from './sim-director.js';
import { initAgent, seedRelations, reconcile } from './sim-agents.js';
import { scaleOf, isScale, tickFor, needMinutes, travelBudget, decisionPart, calendar, calendarLabel } from './sim-scale.js';
import {
  ensureSociety, societyStep, feedFactions, randomEventStep, statesStep, modifiersStep, weatherStep, itemsStep
} from './sim-society.js';
import { applyDetail } from './sim-detail.js';
import { checkpointLimits, makeCheckpoint } from './sim-timeline.js';
import { ensureCompany, companyStep } from './sim-company.js';
import { ensureLead, leadStep, leadNote } from './sim-approval.js';

export { SimPaused, SimError } from './sim-world.js';
export { tokenize, lexicalSimilarity, scoreMemories, addMemory, pruneMemories } from './sim-memory.js';
export { SCALE_IDS, isScale, scaleOf, scaleRank, tickFor, tickLabel, calendar, calendarLabel, seasonOf } from './sim-scale.js';
export { buildTree, ancestors, isWithin, descendants, levelPlaces, placeAtLevel, breadcrumb, peopleIn, route, wanderOptions } from './sim-places.js';
export {
  RESOURCES, checkCondition, conditionsHold, eventRows, factionsDigest, crowdsDigest, decideFaction, stanceOf, factionOfChar, leaderOf
} from './sim-society.js';
export { mainCharacters, awakeZone, defaultFocus } from './sim-detail.js';
export { listCheckpoints, checkpointLimits, CHECKPOINT_LOG } from './sim-timeline.js';
export { companyView, companyFacts, runwayMonths, money } from './sim-company.js';
export { leadTitle, approvalTrend, opinionOf } from './sim-approval.js';

const MAX_BATCH = 8;
const ROLE_IDS = ['watch', 'live', 'god', 'lead'];

// ---------- creation ----------

/**
 * New simulation for a project: an agent for every enabled character (of `castIds`, in the places
 * of `placeIds`), placed by schedule/home for the starting time (08:00 on day 1), needs from NEEDS
 * with seeded jitter, the first goal, and starting relations read from the characters' relation
 * kinds and notes. At city scale and up factions and crowds get their starting state. Not attached
 * to the project. Defaults: town scale, "Play god", 30-minute ticks (0.2.0 behaviour).
 * 0.4.0: scale 'company' adds the company block (sim.company); role 'lead' starts the leader's
 * standing (sim.lead), so `createSim(p, { scale: 'company', role: 'lead', mode: 'rules' })` is a
 * ready company with you as CEO in one call.
 * @param {object} project
 * @param {{ seed?: number, mode?: 'llm'|'rules', scale?: string, role?: 'watch'|'live'|'god'|'lead', name?: string,
 *   castIds?: string[]|null, placeIds?: string[]|null, tickMinutes?: number, playerId?: string|null }} [opts]
 * @returns {object} Sim
 */
export function createSim(project, { seed = 1, mode = 'llm', scale, role, name = '', castIds = null, placeIds = null, tickMinutes, playerId = null } = {}) {
  const s = Number(seed) >>> 0 || 1;
  const sc = isScale(scale) ? scale : SIM_DEFAULTS.scale;
  const tick = tickMinutes === undefined && sc === SIM_DEFAULTS.scale ? SIM_DEFAULTS.tickMinutes : tickFor(sc, tickMinutes);
  const sim = newSim({
    seed: s, rngState: s, clock: { day: 1, minute: 480 }, tickMinutes: tick,
    settings: { mode: mode === 'rules' ? 'rules' : 'llm', callCap: SIM_DEFAULTS.callCap, maxLog: SIM_DEFAULTS.maxLog, focusLocationId: null, directorNote: '' },
    scale: sc, role: ROLE_IDS.includes(role) ? role : SIM_DEFAULTS.role, name: String(name || '').slice(0, 80),
    castIds: Array.isArray(castIds) ? castIds.slice() : null, placeIds: Array.isArray(placeIds) ? placeIds.slice() : null
  });
  const w = buildWorld(project, sim);
  const rng = createRng(s);
  for (const c of w.chars) sim.agents[c.id] = initAgent(w, sim, c, rng);
  seedRelations(w, sim.agents);
  sim.rngState = rng.state;
  const wr = createRng(sim.worldRngState);
  ensureSociety(w, sim, scaleOf(sim), wr);
  sim.worldRngState = wr.state;
  ensureCompany(w, sim, scaleOf(sim));
  if (sim.role === 'lead') ensureLead(w, sim);
  if (sim.role === 'live' && playerId && sim.agents[playerId]) sim.playerId = playerId;
  return sim;
}

/**
 * Clock view: { t, day, minute, hh, mm, part, label } with label "Day 3, 14:30 (afternoon)". At
 * country and world scale the label is the calendar ("Year 1, spring, day 34" / "Year 3, autumn
 * (month 8)") and the view adds `calendar` ({ year, season, month, dayOfYear }).
 * @param {object} sim
 */
export function simTime(sim) {
  const clock = (sim && sim.clock) || { day: 1, minute: 0 };
  const minute = ((Math.floor(Number(clock.minute) || 0) % 1440) + 1440) % 1440;
  const day = Math.max(1, Math.floor(Number(clock.day) || 1));
  const part = partAt(minute);
  const hh = Math.floor(minute / 60);
  const mm = minute % 60;
  const out = { t: (day - 1) * 1440 + minute, day, minute, hh, mm, part: part.id, label: `Day ${day}, ${hhmm(minute)} (${part.name})` };
  const cal = sim && calendarLabel(sim.scale, day);
  if (cal) {
    out.label = cal;
    out.calendar = calendar(day);
  }
  return out;
}

/** A feed timestamp at the world's scale: "Day 2, 14:30" or the calendar label. */
export function timeStamp(sim, t) {
  return calendarLabel(sim && sim.scale, Math.floor((Number(t) || 0) / 1440) + 1) || stamp(t);
}

// ---------- tick ----------

function restore(target, snapshot) {
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, snapshot);
}

function chooseBatch(tc, skip = null) {
  const { sim, order } = tc;
  const awake = order.filter((id) => !sim.agents[id].asleep && !dueForBed(tc, id) && !(skip && skip.has(id)));
  const focus = sim.settings.focusLocationId;
  const first = focus ? awake.filter((id) => sim.agents[id].locationId === focus) : [];
  const rest = awake.filter((id) => !first.includes(id));
  const off = rest.length ? (sim.stats.ticks * MAX_BATCH) % rest.length : 0;
  const rotated = rest.slice(off).concat(rest.slice(0, off));
  return first.concat(rotated).slice(0, MAX_BATCH);
}

/** Weather, ongoing states and lasting blessings or curses as a line for the director. */
export function worldNote(w, sim) {
  const bits = [];
  const wx = sim.weather && WEATHER.find((x) => x.id === sim.weather.id);
  if (wx) bits.push(`Weather: ${wx.name.toLowerCase()}.`);
  const states = (sim.states || []).slice(-4).map((s) => `${s.kind}${s.placeId && w.locById.has(s.placeId) ? ` in ${w.locById.get(s.placeId).name}` : ''}`);
  if (states.length) bits.push(`Ongoing: ${states.join(', ')}.`);
  const mods = (sim.modifiers || []).slice(-4).map((m) => {
    const tgt = m.target || {};
    const who = tgt.type === 'character' ? nameOf(w, tgt.id) : tgt.type === 'place' && w.locById.has(tgt.id) ? w.locById.get(tgt.id).name : tgt.type === 'faction' && w.factionById.has(tgt.id) ? w.factionById.get(tgt.id).name : '';
    return who && BLESSINGS[m.kind] ? `${who} is ${m.kind === 'bless' ? 'blessed' : 'cursed'}${m.note ? ` (${clip(m.note, 60)})` : ''}` : '';
  }).filter(Boolean);
  if (mods.length) bits.push(`${mods.join('; ')}.`);
  // 0.4.0: the company report and the leader (empty for worlds with neither).
  const lead = leadNote(w, sim);
  if (lead) bits.push(lead);
  return bits.join(' ');
}

/**
 * Advance the world by one tick (SPEC 6.12, 6.18): clock and needs, weather/states/modifiers,
 * wake/sleep, decisions (rules or one director call for up to 8 awake characters), moves/events/
 * memories, factions and crowds (city scale and up), a random world event, at most one
 * conversation, at most one reflection, log trim, memory pruning and the automatic checkpoint.
 * Never more than 3 model calls.
 * Rate limit and abort roll the tick back completely (project.sim deep-equal to before) and throw
 * SimPaused; the call cap throws SimPaused('call_cap') before any call; other model errors fall
 * back to rules with a `system` event. `onEvent(ev)` is called for each new event after commit.
 * In "Live in it" the player's character makes no decision of its own (see sim-player.js).
 * @param {object|null} ctx  null = rules mode
 * @param {object} project   project.sim must exist
 * @param {{ signal?: AbortSignal, onEvent?: (ev: object) => void }} [opts]
 * @returns {Promise<object[]>} the new events
 */
export async function tickSim(ctx, project, { signal, onEvent } = {}) {
  return runWorldTick(ctx, project, { signal, onEvent });
}

/**
 * tickSim with a hook that runs inside the tick after needs and wake/sleep and before decisions,
 * on the same tick context (so its model calls count toward the 3 per tick) and inside the same
 * rollback. The hook may return { addressed: [{ from, to, reason }] } to steer the conversation and
 * { hold: [charId] } for people it already moved this tick (they make no other decision).
 * Used by the player turn and by god tools that act "now".
 * @param {object|null} ctx
 * @param {object} project
 * @param {{ signal?: AbortSignal, onEvent?: Function, before?: (tc: object) => Promise<object|void>|object|void, noCapCheck?: boolean }} [opts]
 */
export async function runWorldTick(ctx, project, { signal, onEvent, before } = {}) {
  const sim = project && project.sim;
  if (!sim || typeof sim !== 'object') throw new SimError('no_sim', 'Start the living world first');
  const useModel = !!(ctx && typeof ctx.run === 'function') && sim.settings.mode !== 'rules';
  if (signal && signal.aborted) throw new SimPaused('aborted', 'The simulation was stopped');
  if (useModel && sim.stats.llmCalls >= sim.settings.callCap) {
    throw new SimPaused('call_cap', `The model call cap (${sim.settings.callCap}) is reached. Raise it or switch to rules mode to continue.`);
  }
  // Checkpoints stay out of the rollback copy (they are large strings and only ever appended).
  const checkpoints = Array.isArray(sim.checkpoints) ? sim.checkpoints : [];
  sim.checkpoints = [];
  const snapshot = deepClone(sim);
  sim.checkpoints = checkpoints.slice();
  snapshot.checkpoints = checkpoints;
  try {
    const events = await runTick(ctx, project, sim, useModel, signal, before);
    if (typeof onEvent === 'function') for (const ev of events) onEvent(ev);
    return events;
  } catch (err) {
    restore(sim, snapshot);
    if (err instanceof SimPaused) throw err;
    if ((signal && signal.aborted) || isAbortError(err)) throw new SimPaused('aborted', 'The simulation was stopped', { cause: err });
    throw err;
  }
}

/**
 * The tick context for a world now, without advancing anything (god tools and the player turn use
 * it to apply effects outside a tick). `order` is every living, awake-zone character.
 */
export function worldContext(ctx, project, { signal } = {}) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const scale = scaleOf(sim);
  const rng = createRng(sim.rngState);
  const wr = createRng(sim.worldRngState);
  reconcile(w, sim, rng);
  ensureSociety(w, sim, scale, wr);
  ensureCompany(w, sim, scale);
  if (sim.role === 'lead') ensureLead(w, sim);
  const time = simTime(sim);
  const tickMin = Math.max(1, Math.floor(Number(sim.tickMinutes) || SIM_DEFAULTS.tickMinutes));
  const tc = {
    ctx, project, sim, w, rng, wr, signal, order: [], calls: 0, events: [], t: time.t, minute: time.minute,
    part: scale.daily ? decisionPart(scale, time.minute, sim.stats.ticks) : partAt(time.minute), label: time.label,
    minutes: needMinutes(scale, tickMin), tickMin, scale, needs: scale.needs.length >= NEEDS.length ? null : scale.needs,
    budget: travelBudget(scale, tickMin), societyK: 1, noCap: true
  };
  tc.order = w.chars.map((c) => c.id).filter((id) => sim.agents[id] && !sim.agents[id].dead && !sim.agents[id].dormant);
  tc.commit = () => {
    sim.rngState = rng.state;
    sim.worldRngState = wr.state;
  };
  return tc;
}

async function runTick(ctx, project, sim, useModel, signal, before) {
  const rng = createRng(sim.rngState);
  const wr = createRng(sim.worldRngState);
  const w = buildWorld(project, sim);
  const scale = scaleOf(sim);
  reconcile(w, sim, rng);
  ensureSociety(w, sim, scale, wr);
  ensureCompany(w, sim, scale);
  if (sim.role === 'lead') ensureLead(w, sim);
  const tickMin = Math.max(1, Math.floor(Number(sim.tickMinutes) || SIM_DEFAULTS.tickMinutes));
  // 1. Clock.
  const total = (Number(sim.clock.minute) || 0) + tickMin;
  sim.clock.day = (Number(sim.clock.day) || 1) + Math.floor(total / 1440);
  sim.clock.minute = total % 1440;
  const time = simTime(sim);
  const tc = {
    ctx, project, sim, w, rng, wr, signal, order: [], calls: 0, events: [], t: time.t, minute: time.minute,
    part: scale.daily ? decisionPart(scale, time.minute, sim.stats.ticks) : partAt(time.minute), label: time.label,
    minutes: needMinutes(scale, tickMin), tickMin, scale, needs: scale.needs.length >= NEEDS.length ? null : scale.needs,
    budget: travelBudget(scale, tickMin), societyK: 1
  };
  // Detail where the eye is: dormant people (outside the awake zone) and the dead sit this tick out.
  const living = applyDetail(tc, w.chars.map((c) => c.id).filter((id) => sim.agents[id]));
  tc.order = rng.shuffle(living);
  tc.worldNote = worldNote(w, sim);
  const order = tc.order;
  // 2. Needs, weather, lasting effects.
  for (const id of order) driftNeeds(sim.agents[id], tc.minutes, tc.needs);
  weatherStep(tc);
  modifiersStep(tc);
  statesStep(tc);
  // 3. Wake / sleep (scales with ticks of a day or more have no nights to sleep through).
  if (scale.sleep !== false) for (const id of order) wakeOrCollapse(tc, id);
  else for (const id of order) if (sim.agents[id].asleep) sim.agents[id].asleep = false;
  // 4. The player's move ("Live in it") or another hook on this tick.
  const handled = new Set();
  let addressed = [];
  const playerId = sim.role === 'live' && sim.playerId && order.includes(sim.playerId) ? sim.playerId : null;
  if (playerId && !sim.agents[playerId].asleep) handled.add(playerId);
  if (typeof before === 'function') {
    const r = await before(tc);
    if (r && Array.isArray(r.addressed)) addressed.push(...r.addressed);
    if (r && Array.isArray(r.hold)) for (const id of r.hold) if (order.includes(id)) handled.add(id);
  }
  // 5-6. Decide and apply.
  if (useModel) {
    const r = await directorStep(tc, chooseBatch(tc, handled));
    for (const id of r.handled) handled.add(id);
    addressed = addressed.concat(r.addressed);
  }
  for (const id of order) {
    if (handled.has(id)) continue;
    const agent = sim.agents[id];
    if (agent.asleep) {
      applyEffects(agent, 'sleep', tc.minutes, tc.needs);
      agent.activity = 'asleep';
      agent.activityId = 'sleep';
      continue;
    }
    // Someone the director had speak to this character holds them there for the answer.
    const spoken = addressed.find((a) => a.to === id && sim.agents[a.from] && sim.agents[a.from].locationId === agent.locationId);
    const decided = spoken && agent.needs.hunger < 90 ? { activityId: 'socialise', otherId: spoken.from } : decideRules(tc, id);
    const action = applyRulesAction(tc, id, decided);
    if ((action.activityId === 'socialise' || action.activityId === 'flirt') && action.otherId) {
      addressed.push({ from: id, to: action.otherId, reason: action.eventText || '' });
    }
  }
  // 7. People and powers (city scale and up), a world event, items.
  feedFactions(tc);
  if (scale.actors) {
    await societyStep(tc, useModel, callModel, {
      world: worldLine(project), time: tc.label, scaleBrief: [scale.director || '', tc.worldNote].filter(Boolean).join('\n'),
      recent: recentLines(w, sim.log.slice(-8)) || '(nothing yet)',
      directorNote: sim.settings.directorNote ? `DIRECTOR'S NOTE: ${String(sim.settings.directorNote).trim()}` : ''
    });
  }
  randomEventStep(tc);
  itemsStep(tc);
  // 0.4.0: the company's numbers (company scale) and the leader's standing (role "lead").
  if (scale.company) companyStep(tc);
  leadStep(tc);
  // 8. One conversation (the player's partner never gets a rules line in the player's mouth).
  const conv = pickConversation(tc, addressed);
  await conversationStep(tc, conv && playerId && conv.ids.includes(playerId) && !addressed.some((a) => a.from === playerId) ? null : conv, useModel);
  // 9. One reflection.
  await reflectionStep(tc, useModel);
  // 10. Housekeeping.
  const maxLog = Math.max(1, Math.floor(Number(sim.settings.maxLog) || SIM_DEFAULTS.maxLog));
  if (sim.log.length > maxLog) sim.log.splice(0, sim.log.length - maxLog);
  for (const id of Object.keys(sim.agents)) pruneMemories(sim.agents[id], MEMORY.keepMax);
  sim.stats.ticks += 1;
  sim.rngState = rng.state;
  sim.worldRngState = wr.state;
  const { every } = checkpointLimits(sim);
  if (every > 0 && sim.stats.ticks % every === 0) makeCheckpoint(sim, { kind: 'auto', label: time.label });
  return tc.events;
}

// ---------- user and model interventions ----------

function needSim(project) {
  if (!project || !project.sim) throw new SimError('no_sim', 'Start the living world first');
  return project.sim;
}

/** Throw SimError('not_allowed') unless the world is in "Play god". */
export function requireGod(sim, what = 'That') {
  if (sim.role && sim.role !== 'god') {
    throw new SimError('not_allowed', `${what} needs "Play god". Switch the mode to use it.`);
  }
}

function pushEvent(sim, ev) {
  sim.log.push(ev);
  const maxLog = Math.max(1, Math.floor(Number(sim.settings.maxLog) || SIM_DEFAULTS.maxLog));
  if (sim.log.length > maxLog) sim.log.splice(0, sim.log.length - maxLog);
  return ev;
}

function rememberAt(sim, locationId, t, text, importance) {
  for (const a of Object.values(sim.agents)) {
    if (a.asleep || a.dead) continue;
    if (locationId && a.locationId !== locationId) continue;
    addMemory(a, { t, kind: 'event', text, importance });
  }
}

/**
 * Apply a user intervention and log it as a `user` event ("Play god" only):
 *   { type: 'event', text, locationId }   something happens (null place = everywhere); awake agents there remember (importance 6)
 *   { type: 'whisper', charId, text }     a thought planted in one agent (memory, importance 8)
 *   { type: 'move', charId, locationId }  teleport (wakes them)
 *   { type: 'need', charId, need, value } set a need 0..100
 *   { type: 'goal', charId, goal }        replace the current goal
 * Throws SimError('bad_action') for unknown types, characters, places or needs, and
 * SimError('not_allowed') in "Watch" and "Live in it".
 * @returns {object} SimEvent
 */
export function intervene(project, action) {
  const sim = needSim(project);
  requireGod(sim, 'Changing the world');
  const w = buildWorld(project, sim);
  const a = action || {};
  const t = clockT(sim.clock);
  const agent = a.charId ? sim.agents[a.charId] : null;
  const needAgent = () => {
    if (!agent || !w.charById.has(a.charId)) throw new SimError('bad_action', 'Unknown character');
    if (agent.dead) throw new SimError('bad_action', `${nameOf(w, a.charId)} is dead`);
    return agent;
  };
  switch (a.type) {
    case 'event': {
      const text = String(a.text || '').trim();
      if (!text) throw new SimError('bad_action', 'Describe what happens');
      const loc = a.locationId && w.locById.has(a.locationId) ? a.locationId : null;
      if (a.locationId && !loc) throw new SimError('bad_action', 'Unknown place');
      rememberAt(sim, loc, t, text, 6);
      return pushEvent(sim, makeEvent(t, 'user', { locationId: loc, text }));
    }
    case 'whisper': {
      const ag = needAgent();
      const text = String(a.text || '').trim();
      if (!text) throw new SimError('bad_action', 'Write the thought to plant');
      addMemory(ag, { t, kind: 'thought', text, importance: 8 });
      return pushEvent(sim, makeEvent(t, 'user', { actorId: a.charId, locationId: ag.locationId, text: `A thought takes root in ${nameOf(w, a.charId)}: ${text}` }));
    }
    case 'move': {
      const ag = needAgent();
      if (!w.locById.has(a.locationId)) throw new SimError('bad_action', 'Unknown place');
      ag.locationId = a.locationId;
      ag.asleep = false;
      ag.activity = 'just arrived';
      ag.activityId = '';
      if (ag.transit) delete ag.transit;
      return pushEvent(sim, makeEvent(t, 'user', { actorId: a.charId, locationId: a.locationId, text: `${nameOf(w, a.charId)} is suddenly at ${placeOf(w, a.locationId)}.` }));
    }
    case 'need': {
      const ag = needAgent();
      const def = NEEDS.find((n) => n.id === a.need);
      if (!def) throw new SimError('bad_action', 'Unknown need');
      ag.needs[def.id] = clamp(Math.round(Number(a.value)), 0, 100);
      return pushEvent(sim, makeEvent(t, 'user', { actorId: a.charId, locationId: ag.locationId, text: `${nameOf(w, a.charId)}'s ${def.name.toLowerCase()} is now ${ag.needs[def.id]}.` }));
    }
    case 'goal': {
      const ag = needAgent();
      const goal = String(a.goal || '').trim();
      if (!goal) throw new SimError('bad_action', 'Write the goal');
      ag.goal = goal;
      addMemory(ag, { t, kind: 'thought', text: `I have decided: ${goal}`, importance: 5 });
      return pushEvent(sim, makeEvent(t, 'user', { actorId: a.charId, locationId: ag.locationId, text: `${nameOf(w, a.charId)} sets their mind on something new: ${goal}` }));
    }
    default:
      throw new SimError('bad_action', `Unknown intervention "${a.type}"`);
  }
}

/**
 * Ask the model for something that happens in the world now (sim.event task) and apply it as a
 * `world` event; awake agents there remember it at the returned importance. Counts toward
 * stats.llmCalls (not capped: it is user-initiated). Rate limit / abort -> SimPaused; other model
 * errors fall back to the hint as the event when one was given, else rethrow. "Play god" only.
 * @returns {Promise<object>} SimEvent
 */
export async function worldEvent(ctx, project, { hint = '', signal } = {}) {
  const sim = needSim(project);
  requireGod(sim, 'Making something happen');
  const w = buildWorld(project, sim);
  const t = clockT(sim.clock);
  const tc = { ctx, project, sim, signal, calls: 0, noCap: true };
  const ids = w.chars.map((c) => c.id).filter((id) => sim.agents[id] && !sim.agents[id].dead && !sim.agents[id].dormant).slice(0, 16);
  const res = await callModel(tc, 'sim.event', {
    world: worldLine(project), time: simTime(sim).label, hint: String(hint || ''),
    state: digestFor(w, sim, ids)
  });
  let text = '';
  let loc = null;
  let importance = 7;
  if (res.error) {
    if (!String(hint || '').trim()) throw res.error;
    text = String(hint).trim();
  } else {
    const v = res.value;
    text = clip(String(v.event || '').trim(), 400) || String(hint || '').trim();
    if (!text) throw new SimError('empty', 'The model described no event');
    loc = resolveMove(w, v.place);
    const n = Number(v.importance);
    importance = Number.isFinite(n) && n > 0 ? clamp(Math.round(n), 1, 10) : 7;
  }
  rememberAt(sim, loc, t, text, importance);
  return pushEvent(sim, makeEvent(t, 'world', { locationId: loc, text }));
}

// ---------- views ----------

/**
 * The CHARACTERS NOW block the director sees (read-only: does not touch memory access times).
 * @param {object} project
 * @param {{ forIds?: string[] }} [opts]
 */
export function stateDigest(project, { forIds } = {}) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const ids = (Array.isArray(forIds) && forIds.length ? forIds : w.chars.map((c) => c.id)).filter((id) => sim.agents[id] && w.charById.has(id));
  return digestFor(w, sim, ids, { touch: false });
}

/**
 * The latest events, oldest first. Filters: locationId (events there), charId (events where the
 * character is actor or target).
 * @param {object} sim
 * @param {{ count?: number, locationId?: string, charId?: string }} [opts]
 */
export function recentEvents(sim, { count = 12, locationId, charId } = {}) {
  const log = Array.isArray(sim && sim.log) ? sim.log : [];
  const out = [];
  for (let i = log.length - 1; i >= 0 && out.length < count; i--) {
    const e = log[i];
    if (locationId && e.locationId !== locationId) continue;
    if (charId && e.actorId !== charId && e.targetId !== charId) continue;
    out.push(e);
  }
  return out.reverse();
}

/**
 * Everything the UI needs for a character card in the living world.
 * @returns {{ entry, agent, location, here: object[], topMemories: object[], relations: object[] } | null}
 *   relations: [{ charId, name, affinity, trust, attraction, note, words }] strongest first
 */
export function agentView(project, charId) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const entry = w.charById.get(charId) || (project.codex || []).find((e) => e.id === charId) || null;
  const agent = sim.agents[charId];
  if (!entry || !agent) return null;
  const location = w.locById.get(agent.locationId) || null;
  const here = Object.keys(sim.agents).filter((id) => id !== charId && !sim.agents[id].dead && sim.agents[id].locationId === agent.locationId && w.charById.has(id)).map((id) => w.charById.get(id));
  const query = [location && location.name, agent.activity, agent.goal, ...here.map((e) => e.name)].join(' ');
  const topMemories = scoreMemories(agent.memories, { nowT: clockT(sim.clock), query, top: MEMORY.retrieveTop, touch: false });
  const relations = Object.entries(agent.relations || {}).filter(([id]) => w.charById.has(id)).map(([id, r]) => ({
    charId: id, name: w.charById.get(id).name, affinity: r.affinity, trust: r.trust, attraction: r.attraction, note: r.note, words: feelingWords(r)
  })).sort((a, b) => (Math.abs(b.affinity) + Math.abs(b.trust) + Math.abs(b.attraction)) - (Math.abs(a.affinity) + Math.abs(a.trust) + Math.abs(a.attraction)));
  return { entry, agent, location, here, topMemories, relations };
}

/**
 * Step into a character: a new adventure Session at their location with everyone there as cast,
 * a scenario from the latest events there, and an opening narrator message. Pushed into
 * project.play.sessions and made active.
 * @returns {object} Session
 */
export function possess(project, charId) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const entry = w.charById.get(charId);
  const agent = sim.agents[charId];
  if (!entry || !agent) throw new SimError('bad_action', 'Unknown character');
  if (agent.dead) throw new SimError('bad_action', `${entry.name} is dead`);
  const locId = agent.locationId && w.locById.has(agent.locationId) ? agent.locationId : null;
  const castIds = Object.keys(sim.agents).filter((id) => id !== charId && w.charById.has(id) && !sim.agents[id].dead && locId && sim.agents[id].locationId === locId);
  const recent = locId ? recentEvents(sim, { locationId: locId, count: 3 }).filter((e) => e.type !== 'system').map((e) => e.text) : [];
  const place = locId ? w.locById.get(locId).name : 'somewhere';
  const scenario = recent.length
    ? recent.map((s) => (/[.!?"]$/.test(s) ? s : `${s}.`)).join(' ')
    : `${entry.name} is at ${place}, ${agent.activity || 'taking stock'}.${castIds.length ? ` ${castIds.map((id) => w.charById.get(id).name).join(', ')} ${castIds.length > 1 ? 'are' : 'is'} here too.` : ''}`;
  const time = simTime(sim);
  const opening = `${time.label}. ${place}. ${castIds.length ? `${castIds.map((id) => w.charById.get(id).name).join(', ')} ${castIds.length > 1 ? 'are' : 'is'} here.` : `${shortName(entry.name)} is alone.`} ${scenario}`;
  const session = newSession({
    title: `${entry.name} - ${place}`, mode: 'adventure', playerId: charId, castIds, locationId: locId, scenario,
    messages: [newMsg('narrator', opening)]
  });
  if (!project.play || typeof project.play !== 'object') project.play = { sessions: [], activeSessionId: null };
  if (!Array.isArray(project.play.sessions)) project.play.sessions = [];
  project.play.sessions.push(session);
  project.play.activeSessionId = session.id;
  return session;
}

/**
 * Turn living-world events into prose (sim.novelise task) and append it as a prose Block to the
 * chapter titled "Living World" (created when missing). Default range: the last 40 non-system
 * events. focusId keeps events involving that character or happening where they were.
 * Allowed in every mode.
 * @returns {Promise<object>} Block
 */
export async function novelise(ctx, project, { fromT, toT, focusId, words = 600, signal, onDelta } = {}) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  let events = sim.log.filter((e) => e.type !== 'system'
    && (fromT === undefined || fromT === null || e.t >= fromT) && (toT === undefined || toT === null || e.t <= toT));
  if (focusId) {
    const places = new Set(events.filter((e) => e.actorId === focusId || e.targetId === focusId).map((e) => `${e.t}|${e.locationId}`));
    events = events.filter((e) => e.actorId === focusId || e.targetId === focusId || places.has(`${e.t}|${e.locationId}`) || (e.type === 'world' && !e.locationId));
  }
  if (fromT === undefined && toT === undefined) events = events.slice(-40);
  if (!events.length) throw new SimError('empty', 'Nothing has happened in that stretch of time yet');
  const focus = focusId && w.charById.has(focusId) ? `Tell it from ${w.charById.get(focusId).name}'s point of view.` : '';
  const lines = events.map((e) => `${timeStamp(sim, e.t)}${e.locationId && w.locById.has(e.locationId) ? `, ${w.locById.get(e.locationId).name}` : ''}: ${e.text}`).join('\n');
  const res = await ctx.run('sim.novelise', {
    project, vars: { events: lines, focus, words }, words, signal, onDelta,
    castIds: [...new Set(events.flatMap((e) => [e.actorId, e.targetId]).filter((id) => id && w.charById.has(id)))].slice(0, 6)
  });
  sim.stats.llmCalls += 1;
  const text = String((res && res.text) || '').trim();
  if (!text) throw new SimError('empty', 'The model wrote nothing');
  if (!project.story || typeof project.story !== 'object') project.story = { outline: [], chapters: [], activeChapterId: null };
  if (!Array.isArray(project.story.chapters)) project.story.chapters = [];
  let chapter = project.story.chapters.find((c) => c && c.title === 'Living World');
  if (!chapter) {
    chapter = newChapter({ title: 'Living World' });
    project.story.chapters.push(chapter);
  }
  const block = newBlock('prose', text, { versions: [{ text, model: (res && res.model) || '' }] });
  chapter.blocks.push(block);
  return block;
}

/** Recent events rendered as prompt lines (exported for UIs that preview the director input). */
export function recentEventLines(project, count = 12) {
  const sim = needSim(project);
  return recentLines(buildWorld(project, sim), sim.log.slice(-count));
}

/** Where the schedule puts a character in a day part (exported for UI hints and tests). */
export function scheduledPlace(project, charId, partId) {
  return intendedPlace(buildWorld(project), charId, partId);
}

/** Location named in a text (exported for UIs that parse free text). */
export function findPlaceInText(project, text) {
  const w = buildWorld(project);
  const l = locationInText(w.locs, text);
  return l ? l.id : null;
}

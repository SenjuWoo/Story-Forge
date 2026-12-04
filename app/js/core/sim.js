// Living world: a deterministic, real-time simulation of the codex characters living in the
// codex places (SPEC 6.12). Rules mode needs no model; llm mode lets a director model decide for up
// to 8 characters per tick with the rule engine covering everyone else and every failure.
// All randomness comes from createRng(sim.rngState); nothing reads the wall clock.

import { createRng, clamp, deepClone, isAbortError } from './util.js';
import { newSim, newAgent, newSession, newMsg, newBlock, newChapter } from './schema.js';
import { NEEDS, DAY_PARTS, MEMORY, SIM_DEFAULTS } from '../data/simrules.js';
import { addMemory, pruneMemories, scoreMemories } from './sim-memory.js';
import { clip, shortName } from './sim-names.js';
import {
  SimPaused, SimError, buildWorld, clockT, partAt, hhmm, stamp, intendedPlace, segmentFor, seedRelation,
  makeEvent, nameOf, placeOf, locationInText, WORK_PARTS
} from './sim-world.js';
import { driftNeeds, wakeOrCollapse, decideRules, applyRulesAction, applyEffects, pickConversation, dueForBed } from './sim-rules.js';
import {
  digestFor, directorStep, conversationStep, reflectionStep, worldLine, recentLines, callModel, feelingWords, resolveMove
} from './sim-director.js';

export { SimPaused, SimError } from './sim-world.js';
export { tokenize, lexicalSimilarity, scoreMemories, addMemory, pruneMemories } from './sim-memory.js';

const MAX_BATCH = 8;

// ---------- creation ----------

function placeFor(w, id, minute, rng) {
  const part = partAt(minute).id;
  const loc = intendedPlace(w, id, part) || w.home.get(id);
  if (loc && w.locById.has(loc)) return loc;
  return w.locs.length ? rng.pick(w.locs).id : null;
}

function initAgent(w, sim, c, rng) {
  const needs = {};
  for (const n of NEEDS) needs[n.id] = clamp(n.start + rng.int(21) - 10, 0, 100);
  const minute = sim.clock.minute;
  const part = partAt(minute).id;
  const loc = placeFor(w, c.id, minute, rng);
  const seg = segmentFor(w, c.id, part);
  const nightHome = (part === 'night' || part === 'late') && !seg.awake && loc === w.home.get(c.id);
  const asleep = !!(seg.sleep || nightHome);
  const goals = Array.isArray(c.fields && c.fields.goals) ? c.fields.goals.filter((g) => String(g || '').trim()) : [];
  const agent = newAgent(c.id, {
    locationId: loc, asleep, needs, goal: goals[0] ? String(goals[0]).trim() : '',
    mood: 'content', activity: asleep ? 'asleep' : (WORK_PARTS.includes(part) && loc === w.work.get(c.id) ? 'working' : 'looking around'),
    activityId: asleep ? 'sleep' : '', plan: planFor(w, c.id)
  });
  return agent;
}

/** The day plan (one slot per day part) derived from the schedule, for display. */
function planFor(w, id) {
  return DAY_PARTS.map((p) => {
    const seg = segmentFor(w, id, p.id);
    const loc = intendedPlace(w, id, p.id);
    const sleeps = seg.sleep || ((p.id === 'night' || p.id === 'late') && !seg.awake && (!seg.named || loc === w.home.get(id)));
    const working = WORK_PARTS.includes(p.id) && loc && (loc === w.work.get(id) || seg.named || seg.text);
    const activity = sleeps ? 'sleep' : working ? 'work' : seg.text ? clip(seg.text, 60) : 'free time';
    return { start: p.from, end: p.to, activity, locationId: loc || null };
  });
}

function seedRelations(w, agents) {
  for (const c of w.chars) {
    const agent = agents[c.id];
    if (!agent) continue;
    for (const rel of Array.isArray(c.fields && c.fields.relations) ? c.fields.relations : []) {
      const target = rel && rel.targetId && w.charById.has(rel.targetId)
        ? rel.targetId
        : (w.chars.find((o) => o.id !== c.id && rel && rel.targetName && o.name.toLowerCase() === String(rel.targetName).trim().toLowerCase()) || {}).id;
      if (!target || target === c.id) continue;
      agent.relations[target] = seedRelation(rel);
    }
  }
}

/**
 * New simulation for a project: an agent for every enabled character, placed by schedule/home for
 * the starting time (08:00 on day 1), needs from NEEDS with seeded jitter, the first goal, and
 * starting relations read from the characters' relation kinds and notes. Not attached to the project.
 * @param {object} project
 * @param {{ seed?: number, mode?: 'llm'|'rules' }} [opts]
 * @returns {object} Sim
 */
export function createSim(project, { seed = 1, mode = 'llm' } = {}) {
  const s = Number(seed) >>> 0 || 1;
  const sim = newSim({
    seed: s, rngState: s, clock: { day: 1, minute: 480 }, tickMinutes: SIM_DEFAULTS.tickMinutes,
    settings: { mode: mode === 'rules' ? 'rules' : 'llm', callCap: SIM_DEFAULTS.callCap, maxLog: SIM_DEFAULTS.maxLog, focusLocationId: null, directorNote: '' }
  });
  const w = buildWorld(project);
  const rng = createRng(s);
  for (const c of w.chars) sim.agents[c.id] = initAgent(w, sim, c, rng);
  seedRelations(w, sim.agents);
  sim.rngState = rng.state;
  return sim;
}

/**
 * Clock view: { t, day, minute, hh, mm, part, label } with label "Day 3, 14:30 (afternoon)".
 * @param {object} sim
 */
export function simTime(sim) {
  const clock = (sim && sim.clock) || { day: 1, minute: 0 };
  const minute = ((Math.floor(Number(clock.minute) || 0) % 1440) + 1440) % 1440;
  const day = Math.max(1, Math.floor(Number(clock.day) || 1));
  const part = partAt(minute);
  const hh = Math.floor(minute / 60);
  const mm = minute % 60;
  return { t: (day - 1) * 1440 + minute, day, minute, hh, mm, part: part.id, label: `Day ${day}, ${hhmm(minute)} (${part.name})` };
}

// ---------- tick ----------

/** Add agents for characters created after the sim started; re-home anyone in a missing place. */
function reconcile(w, sim, rng) {
  for (const c of w.chars) if (!sim.agents[c.id]) sim.agents[c.id] = initAgent(w, sim, c, rng);
  for (const c of w.chars) {
    const a = sim.agents[c.id];
    if (!a.locationId || !w.locById.has(a.locationId)) a.locationId = placeFor(w, c.id, sim.clock.minute, rng);
    if (!a.plan || !a.plan.length) a.plan = planFor(w, c.id);
  }
}

function restore(target, snapshot) {
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, snapshot);
}

function chooseBatch(tc) {
  const { sim, order } = tc;
  const awake = order.filter((id) => !sim.agents[id].asleep && !dueForBed(tc, id));
  const focus = sim.settings.focusLocationId;
  const first = focus ? awake.filter((id) => sim.agents[id].locationId === focus) : [];
  const rest = awake.filter((id) => !first.includes(id));
  const off = rest.length ? (sim.stats.ticks * MAX_BATCH) % rest.length : 0;
  const rotated = rest.slice(off).concat(rest.slice(0, off));
  return first.concat(rotated).slice(0, MAX_BATCH);
}

/**
 * Advance the world by one tick (SPEC 6.12): clock and needs, wake/sleep, decisions (rules or one
 * director call for up to 8 awake characters), moves/events/memories, at most one conversation, at
 * most one reflection, log trim and memory pruning. Never more than 3 model calls.
 * Rate limit and abort roll the tick back completely (project.sim deep-equal to before) and throw
 * SimPaused; the call cap throws SimPaused('call_cap') before any call; other model errors fall
 * back to rules with a `system` event. `onEvent(ev)` is called for each new event after commit.
 * @param {object|null} ctx  null = rules mode
 * @param {object} project   project.sim must exist
 * @param {{ signal?: AbortSignal, onEvent?: (ev: object) => void }} [opts]
 * @returns {Promise<object[]>} the new events
 */
export async function tickSim(ctx, project, { signal, onEvent } = {}) {
  const sim = project && project.sim;
  if (!sim || typeof sim !== 'object') throw new SimError('no_sim', 'Start the living world first');
  const useModel = !!(ctx && typeof ctx.run === 'function') && sim.settings.mode !== 'rules';
  if (signal && signal.aborted) throw new SimPaused('aborted', 'The simulation was stopped');
  if (useModel && sim.stats.llmCalls >= sim.settings.callCap) {
    throw new SimPaused('call_cap', `The model call cap (${sim.settings.callCap}) is reached. Raise it or switch to rules mode to continue.`);
  }
  const snapshot = deepClone(sim);
  try {
    const events = await runTick(ctx, project, sim, useModel, signal);
    if (typeof onEvent === 'function') for (const ev of events) onEvent(ev);
    return events;
  } catch (err) {
    restore(sim, snapshot);
    if (err instanceof SimPaused) throw err;
    if ((signal && signal.aborted) || isAbortError(err)) throw new SimPaused('aborted', 'The simulation was stopped', { cause: err });
    throw err;
  }
}

async function runTick(ctx, project, sim, useModel, signal) {
  const rng = createRng(sim.rngState);
  const w = buildWorld(project);
  reconcile(w, sim, rng);
  const tickMin = Math.max(1, Math.floor(Number(sim.tickMinutes) || SIM_DEFAULTS.tickMinutes));
  // 1. Clock and needs.
  sim.clock.minute = (Number(sim.clock.minute) || 0) + tickMin;
  while (sim.clock.minute >= 1440) {
    sim.clock.minute -= 1440;
    sim.clock.day = (Number(sim.clock.day) || 1) + 1;
  }
  const time = simTime(sim);
  const order = rng.shuffle(w.chars.map((c) => c.id).filter((id) => sim.agents[id]));
  const tc = {
    ctx, project, sim, w, rng, signal, order, calls: 0, events: [], t: time.t, minute: time.minute,
    part: partAt(time.minute), label: time.label, minutes: tickMin
  };
  for (const id of order) driftNeeds(sim.agents[id], tickMin);
  // 2. Wake / sleep.
  for (const id of order) wakeOrCollapse(tc, id);
  // 3-4. Decide and apply.
  let handled = new Set();
  let addressed = [];
  if (useModel) {
    const r = await directorStep(tc, chooseBatch(tc));
    handled = r.handled;
    addressed = r.addressed;
  }
  for (const id of order) {
    if (handled.has(id)) continue;
    const agent = sim.agents[id];
    if (agent.asleep) {
      applyEffects(agent, 'sleep', tickMin);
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
  // 5. One conversation.
  await conversationStep(tc, pickConversation(tc, addressed), useModel);
  // 6. One reflection.
  await reflectionStep(tc, useModel);
  // 7. Housekeeping.
  const maxLog = Math.max(1, Math.floor(Number(sim.settings.maxLog) || SIM_DEFAULTS.maxLog));
  if (sim.log.length > maxLog) sim.log.splice(0, sim.log.length - maxLog);
  for (const id of Object.keys(sim.agents)) pruneMemories(sim.agents[id], MEMORY.keepMax);
  sim.stats.ticks += 1;
  sim.rngState = rng.state;
  return tc.events;
}

// ---------- user and model interventions ----------

function needSim(project) {
  if (!project || !project.sim) throw new SimError('no_sim', 'Start the living world first');
  return project.sim;
}

function pushEvent(sim, ev) {
  sim.log.push(ev);
  const maxLog = Math.max(1, Math.floor(Number(sim.settings.maxLog) || SIM_DEFAULTS.maxLog));
  if (sim.log.length > maxLog) sim.log.splice(0, sim.log.length - maxLog);
  return ev;
}

function rememberAt(sim, locationId, t, text, importance) {
  for (const a of Object.values(sim.agents)) {
    if (a.asleep) continue;
    if (locationId && a.locationId !== locationId) continue;
    addMemory(a, { t, kind: 'event', text, importance });
  }
}

/**
 * Apply a user intervention and log it as a `user` event:
 *   { type: 'event', text, locationId }   something happens (null place = everywhere); awake agents there remember (importance 6)
 *   { type: 'whisper', charId, text }     a thought planted in one agent (memory, importance 8)
 *   { type: 'move', charId, locationId }  teleport (wakes them)
 *   { type: 'need', charId, need, value } set a need 0..100
 *   { type: 'goal', charId, goal }        replace the current goal
 * Throws SimError('bad_action') for unknown types, characters, places or needs.
 * @returns {object} SimEvent
 */
export function intervene(project, action) {
  const sim = needSim(project);
  const w = buildWorld(project);
  const a = action || {};
  const t = clockT(sim.clock);
  const agent = a.charId ? sim.agents[a.charId] : null;
  const needAgent = () => {
    if (!agent || !w.charById.has(a.charId)) throw new SimError('bad_action', 'Unknown character');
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
 * errors fall back to the hint as the event when one was given, else rethrow.
 * @returns {Promise<object>} SimEvent
 */
export async function worldEvent(ctx, project, { hint = '', signal } = {}) {
  const sim = needSim(project);
  const w = buildWorld(project);
  const t = clockT(sim.clock);
  const tc = { ctx, project, sim, signal, calls: 0, noCap: true };
  const res = await callModel(tc, 'sim.event', {
    world: worldLine(project), time: simTime(sim).label, hint: String(hint || ''),
    state: digestFor(w, sim, w.chars.map((c) => c.id).filter((id) => sim.agents[id]))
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
  const w = buildWorld(project);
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
  const w = buildWorld(project);
  const entry = w.charById.get(charId) || (project.codex || []).find((e) => e.id === charId) || null;
  const agent = sim.agents[charId];
  if (!entry || !agent) return null;
  const location = w.locById.get(agent.locationId) || null;
  const here = Object.keys(sim.agents).filter((id) => id !== charId && sim.agents[id].locationId === agent.locationId && w.charById.has(id)).map((id) => w.charById.get(id));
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
  const w = buildWorld(project);
  const entry = w.charById.get(charId);
  const agent = sim.agents[charId];
  if (!entry || !agent) throw new SimError('bad_action', 'Unknown character');
  const locId = agent.locationId && w.locById.has(agent.locationId) ? agent.locationId : null;
  const castIds = Object.keys(sim.agents).filter((id) => id !== charId && w.charById.has(id) && locId && sim.agents[id].locationId === locId);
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
 * @returns {Promise<object>} Block
 */
export async function novelise(ctx, project, { fromT, toT, focusId, words = 600, signal, onDelta } = {}) {
  const sim = needSim(project);
  const w = buildWorld(project);
  let events = sim.log.filter((e) => e.type !== 'system'
    && (fromT === undefined || fromT === null || e.t >= fromT) && (toT === undefined || toT === null || e.t <= toT));
  if (focusId) {
    const places = new Set(events.filter((e) => e.actorId === focusId || e.targetId === focusId).map((e) => `${e.t}|${e.locationId}`));
    events = events.filter((e) => e.actorId === focusId || e.targetId === focusId || places.has(`${e.t}|${e.locationId}`) || (e.type === 'world' && !e.locationId));
  }
  if (fromT === undefined && toT === undefined) events = events.slice(-40);
  if (!events.length) throw new SimError('empty', 'Nothing has happened in that stretch of time yet');
  const focus = focusId && w.charById.has(focusId) ? `Tell it from ${w.charById.get(focusId).name}'s point of view.` : '';
  const lines = events.map((e) => `${stamp(e.t)}${e.locationId && w.locById.has(e.locationId) ? `, ${w.locById.get(e.locationId).name}` : ''}: ${e.text}`).join('\n');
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
  return recentLines(buildWorld(project), sim.log.slice(-count));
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

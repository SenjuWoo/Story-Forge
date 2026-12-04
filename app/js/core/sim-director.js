// Model-directed living world: the CHARACTERS NOW digest, the guarded model call, and the three
// model steps of a tick (director actions, one conversation, one reflection). Every model value is
// treated as untrusted text: names and places are resolved tolerantly, junk is dropped, and
// whatever the model leaves out is handled by the rule engine.

import { clamp, isAbortError } from './util.js';
import { ACTIVITIES, MEMORY, SIM_DEFAULTS } from '../data/simrules.js';
import { addMemory, scoreMemories } from './sim-memory.js';
import { resolveEntry, clip, shortName } from './sim-names.js';
import {
  SimPaused, nameOf, placeOf, locationInText, relationOf, shiftRelation, hhmm, stamp, fillLine
} from './sim-world.js';
import { record, applyEffects, rulesTalk, travelAction } from './sim-rules.js';
import { scaleOf } from './sim-scale.js';

const ACT = Object.fromEntries(ACTIVITIES.map((a) => [a.id, a]));
const MAX_DIGEST_CHARS = 520;

// ---------- digest ----------

function needWords(n, only = null) {
  const out = [];
  const add = (p, word, need) => { if (p > 0.25 && (!only || only.includes(need))) out.push([p, word]); };
  const h = Number(n.hunger) || 0;
  const e = Number(n.energy) || 0;
  const s = Number(n.social) || 0;
  const f = Number(n.fun) || 0;
  const d = Number(n.drive) || 0;
  add((h - 40) / 60, h > 80 ? 'starving' : h > 60 ? 'hungry' : 'peckish', 'hunger');
  add((60 - e) / 60, e < 15 ? 'exhausted' : e < 35 ? 'tired' : 'flagging', 'energy');
  add((60 - s) / 60, s < 20 ? 'very lonely' : s < 40 ? 'lonely' : 'wants company', 'social');
  add((60 - f) / 60, f < 20 ? 'bored stiff' : f < 40 ? 'bored' : 'restless', 'fun');
  add((d - 40) / 60, d > 85 ? 'aching with desire' : d > 70 ? 'full of desire' : 'a little frustrated', 'drive');
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, 2).map((x) => x[1]);
}

/** Words for a relation ("likes, drawn to"), '' when neutral. */
export function feelingWords(r) {
  if (!r) return '';
  const out = [];
  const a = Number(r.affinity) || 0;
  const t = Number(r.trust) || 0;
  const x = Number(r.attraction) || 0;
  if (a >= 60) out.push('adores'); else if (a >= 25) out.push('likes'); else if (a <= -60) out.push('hates'); else if (a <= -25) out.push('dislikes');
  if (t >= 40) out.push('trusts'); else if (t <= -30) out.push('distrusts');
  if (x >= 50) out.push('wants'); else if (x >= 25) out.push('drawn to');
  return out.join(', ');
}

function strength(r) {
  return Math.abs(Number(r.affinity) || 0) + Math.abs(Number(r.trust) || 0) * 0.6 + Math.abs(Number(r.attraction) || 0);
}

/**
 * The CHARACTERS NOW block: one short paragraph per agent (who, where, doing what, mood, the two
 * most pressing needs in words, goal, top 3 memories for the situation, feelings toward those present).
 * @param {object} w world from buildWorld
 * @param {object} sim
 * @param {string[]} ids agent ids in the order to list
 * @param {{ touch?: boolean, t?: number }} [opts]
 */
export function digestFor(w, sim, ids, { touch = false, t } = {}) {
  const nowT = t === undefined ? ((sim.clock.day - 1) * 1440 + sim.clock.minute) : t;
  const scaleNeeds = scaleOf(sim).needs;
  const needsOn = scaleNeeds.length < 5 ? scaleNeeds : null;
  const paras = [];
  for (const id of ids) {
    const agent = sim.agents[id];
    const c = w.charById.get(id);
    if (!agent || !c) continue;
    const f = c.fields || {};
    const here = Object.keys(sim.agents).filter((o) => o !== id && w.charById.has(o) && !sim.agents[o].dead && sim.agents[o].locationId && sim.agents[o].locationId === agent.locationId);
    const place = placeOf(w, agent.locationId, { midSentence: false });
    const query = [place, agent.activity, agent.goal, ...here.map((o) => w.charById.get(o).name)].join(' ');
    const mems = [...new Set(scoreMemories(agent.memories, { nowT, query, top: 8, touch })
      .map((s) => clip(s.memory.text, 80).replace(/\.$/, '')))].slice(0, 3);
    const feel = here
      .map((o) => ({ o, r: agent.relations[o] }))
      .filter((x) => x.r && feelingWords(x.r))
      .sort((a, b) => strength(b.r) - strength(a.r))
      .slice(0, 3)
      .map((x) => `${shortName(w.charById.get(x.o).name)} (${feelingWords(x.r)})`);
    const needs = needWords(agent.needs, needsOn);
    const faction = f.factionId && w.factionById && w.factionById.get(f.factionId);
    const carried = (w.items || []).filter((it) => sim.items && sim.items[it.id] && sim.items[it.id].ownerId === id).map((it) => it.name);
    const bits = [
      `${c.name}${f.occupation ? ` (${clip(f.occupation, 40)})` : ''}: at ${place}, ${agent.asleep ? 'asleep' : clip(agent.activity || 'idle', 60)}; mood ${agent.mood || 'neutral'}.`,
      `Needs: ${needs.length ? needs.join(', ') : 'nothing pressing'}.`,
      faction ? `${f.factionRole ? clip(f.factionRole, 30) : 'Member'} of ${faction.name}.` : '',
      carried.length ? `Carries: ${clip(carried.join(', '), 60)}.` : '',
      agent.goal ? `Goal: ${clip(agent.goal, 80)}.` : '',
      f.secrets ? `Hides: ${clip(f.secrets, 70)}.` : '',
      feel.length ? `Feels: ${feel.join(', ')}.` : (here.length ? `With: ${here.map((o) => shortName(w.charById.get(o).name)).join(', ')}.` : ''),
      mems.length ? `Remembers: ${mems.join('; ')}.` : ''
    ];
    paras.push(clip(bits.filter(Boolean).join(' '), MAX_DIGEST_CHARS));
  }
  return paras.join('\n');
}

// ---------- guarded model call ----------

/**
 * Call a task through ctx.run with the tick's guards: at most 3 calls per tick, the session call
 * cap, abort and rate limit become SimPaused (the caller rolls back), anything else comes back as
 * { error } so the step can fall back to rules.
 */
export async function callModel(tc, taskId, vars) {
  if (tc.calls >= 3) return { skipped: 'tick_limit' };
  if (!tc.noCap && tc.sim.stats.llmCalls >= tc.sim.settings.callCap) return { skipped: 'call_cap' };
  if (tc.signal && tc.signal.aborted) throw new SimPaused('aborted', 'The simulation was stopped');
  tc.calls += 1;
  tc.sim.stats.llmCalls += 1;
  try {
    const res = await tc.ctx.run(taskId, { project: tc.project, vars, signal: tc.signal });
    if (tc.signal && tc.signal.aborted) throw new SimPaused('aborted', 'The simulation was stopped');
    const v = res && res.value;
    return { value: v && typeof v === 'object' ? v : {}, res };
  } catch (err) {
    if (err instanceof SimPaused) throw err;
    if ((tc.signal && tc.signal.aborted) || isAbortError(err)) throw new SimPaused('aborted', 'The simulation was stopped', { cause: err });
    if (err && (err.code === 'rate_limit' || err.status === 429)) {
      throw new SimPaused('rate_limit', 'The model provider is rate limiting; the simulation paused', { retryAfter: err.retryAfter ?? null, cause: err });
    }
    return { error: err };
  }
}

function why(err) {
  return clip((err && err.message) || 'unknown error', 140);
}

// ---------- shared vars ----------

/** One-line world description for prompts. */
export function worldLine(project) {
  const wd = (project && project.world) || {};
  return clip([wd.name, wd.summary, wd.tone ? `Tone: ${wd.tone}.` : '', wd.rules ? `Rules: ${wd.rules}` : ''].filter(Boolean).join(' - '), 700) || clip(project && project.premise, 400);
}

/**
 * Places with who is there and where each leads. In a nested world each place also says what it
 * is inside; `only` (ids) limits the list (the awake part of a big world).
 */
export function placesLine(w, sim, only = null) {
  const keep = only ? new Set(only) : null;
  return w.locs.filter((l) => !keep || keep.has(l.id)).map((l) => {
    const who = Object.keys(sim.agents).filter((id) => w.charById.has(id) && !sim.agents[id].dead && sim.agents[id].locationId === l.id).map((id) => nameOf(w, id));
    const to = [...(w.adj.get(l.id) || [])].map((x) => w.locById.get(x).name);
    const parent = w.tree && w.tree.nested && w.tree.parent.get(l.id) ? w.locById.get(w.tree.parent.get(l.id)) : null;
    return `${l.name}${l.fields && l.fields.kind ? ` (${l.fields.kind})` : ''}${parent ? ` in ${parent.name}` : ''}${to.length ? ` -> ${to.join(', ')}` : ''}${who.length ? ` [here: ${who.join(', ')}]` : ''}`;
  }).join('; ');
}

/** Recent events as "HH:MM, Place: text" lines. */
export function recentLines(w, events) {
  return events.map((e) => `${hhmm(e.t % 1440)}${e.locationId && w.locById.has(e.locationId) ? `, ${w.locById.get(e.locationId).name}` : ''}: ${clip(e.text, 160)}`).join('\n');
}

// ---------- step 3: director ----------

const CLASSES = [
  ['sleep', /\b(sleeps?|asleep|naps?|dozes?|goes to bed|in bed)\b/i],
  ['eat', /\b(eats?|eating|meal|dinner|lunch|breakfast|supper|food|snack|stew|soup|bread)\b/i],
  ['flirt', /\b(flirts?|kiss(es)?|seduces?|caress(es)?|teases?|winks?)\b/i],
  ['socialise', /\b(talks?|chats?|gossips?|laughs?|joins|asks|tells|argues?|confronts?|meets?)\b/i],
  ['work', /\b(works?|working|mends?|repairs?|serves?|polish(es)?|files|guards?|patrols?|sells?|counts?|cleans?|tends?|fixes|cuts?|studies|copies)\b/i],
  ['relax', /\b(relax(es)?|rests?|reads?|drinks?|sits?|watches|smokes?|listens?)\b/i],
  ['brood', /\b(broods?|stares?|worries|frets?|paces?|sulks?)\b/i]
];

// "watches Tobias sleep", "wakes Ines from her nap": someone else is the sleeper.
const OTHER_SLEEPS = /\b(watch(es|ing)?|guards?|guarding|wakes?|waking|checks? on|tucks?)\b.*\b(sleep(s|ing)?|asleep|naps?|nap(ping)?|doz(es|ing))\b/i;

/** Map a free-text activity to an ACTIVITIES id for needs effects (default pursue). */
export function classifyActivity(text) {
  const s = String(text || '');
  const otherSleeps = OTHER_SLEEPS.test(s);
  for (const [id, re] of CLASSES) if (!(id === 'sleep' && otherSleeps) && re.test(s)) return id;
  return 'pursue';
}

const STAY = /^(stay|stays|staying|here|none|no|nowhere|same|same place|current|-|n\/a|null|empty|nothing)$/i;

/** Resolve a moveTo text against known places; empty or unknown -> null (stay). */
export function resolveMove(w, text, charId = null) {
  const t = String(text ?? '').trim();
  if (!t || STAY.test(t)) return null;
  const hit = resolveEntry(w.locs, t) || locationInText(w.locs, t);
  if (hit) return hit.id;
  // "home", "to bed", "back to work": the character's own places.
  if (charId && /\b(home|bed|bedroom|house|flat|quarters)\b/i.test(t)) return w.home.get(charId) || null;
  if (charId && /\b(work|job|shift|workplace)\b/i.test(t)) return w.work.get(charId) || null;
  return null;
}

function cleanText(v, max) {
  return clip(String(v ?? '').trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim(), max);
}

/** Validate the director's actions against the batch. Exported for tests. */
export function validateActions(w, batch, value) {
  const entries = batch.map((id) => w.charById.get(id)).filter(Boolean);
  const actions = Array.isArray(value && value.actions) ? value.actions : [];
  const seen = new Set();
  const out = [];
  let dropped = 0;
  for (const raw of actions) {
    if (!raw || typeof raw !== 'object') { dropped++; continue; }
    const entry = resolveEntry(entries, raw.name);
    if (!entry) { dropped++; continue; }
    if (seen.has(entry.id)) { dropped++; continue; }
    const others = w.chars.filter((c) => c.id !== entry.id);
    const imp = Number(raw.importance);
    const act = {
      charId: entry.id,
      moveTo: resolveMove(w, raw.moveTo, entry.id),
      activity: cleanText(raw.activity, 80),
      event: cleanText(raw.event, 240),
      say: cleanText(raw.say, 240),
      to: (resolveEntry(others, raw.to) || {}).id || null,
      mood: cleanText(raw.mood, 24).toLowerCase(),
      thought: cleanText(raw.thought, 200),
      importance: Number.isFinite(imp) && imp > 0 ? clamp(Math.round(imp), 1, 10) : MEMORY.defaultImportance
    };
    if (!act.activity && !act.event && !act.moveTo && !act.say) { dropped++; continue; }
    seen.add(entry.id);
    out.push(act);
  }
  return { actions: out, dropped };
}

/** Apply one validated director action (step 4). Returns an addressed pair or null. */
export function applyDirectorAction(tc, act) {
  const { w, sim } = tc;
  const id = act.charId;
  const agent = sim.agents[id];
  const name = nameOf(w, id);
  let dest = act.moveTo;
  if (dest && dest !== agent.locationId && (tc.w.tree.nested || (tc.budget && tc.budget !== 1))) {
    // Bigger worlds: the director names a destination and the person travels toward it.
    const step = travelAction(tc, id, dest);
    if (step.transit) agent.transit = step.transit;
    else if (agent.transit) delete agent.transit;
    dest = step.moveTo;
  }
  const moved = dest && dest !== agent.locationId;
  if (moved) agent.locationId = dest;
  // The activity decides (an event like "watches Tobias sleep" must not put the watcher to sleep).
  const cls = moved && !act.activity ? 'wander' : classifyActivity(act.activity || act.event);
  applyEffects(agent, cls, tc.minutes, tc.needs);
  agent.asleep = cls === 'sleep' && !(tc.scale && tc.scale.sleep === false);
  agent.activityId = cls;
  agent.activity = act.activity || (moved ? `walking to ${placeOf(w, dest, { midSentence: false })}` : agent.activity);
  if (act.mood) agent.mood = act.mood;
  const fallback = moved
    ? fillLine(ACT.wander.lines[0], { name, place: placeOf(w, dest) })
    : act.activity ? `${name} ${act.activity.replace(/[.!]+$/, '')}.` : '';
  const text = act.event || fallback;
  record(tc, moved ? 'move' : 'action', { actorId: id, locationId: agent.locationId, text }, act.importance);
  if (act.thought) addMemory(agent, { t: tc.t, kind: 'thought', text: act.thought, importance: act.importance, count: false });
  if (act.say) {
    const to = act.to && sim.agents[act.to] ? act.to : null;
    const line = `${name}${to ? ` to ${nameOf(w, to)}` : ''}: "${act.say}"`;
    record(tc, 'talk', { actorId: id, targetId: to, locationId: agent.locationId, text: line }, act.importance);
    if (to) return { from: id, to, reason: `${name} said to ${nameOf(w, to)}: "${act.say}"` };
  }
  return null;
}

/**
 * Director step: one sim.tick call for `batch`. Returns { handled: Set, addressed: [] }; on a
 * model failure a system event is logged and nothing is handled (rules take over).
 */
export async function directorStep(tc, batch) {
  const { w, sim } = tc;
  const result = { handled: new Set(), addressed: [] };
  if (!batch.length) return result;
  const vars = {
    world: worldLine(tc.project),
    time: tc.label,
    places: placesLine(w, sim, tc.visibleLocs || null),
    state: digestFor(w, sim, batch, { touch: true, t: tc.t }),
    recent: recentLines(w, sim.log.slice(-12)) || '(nothing yet)',
    directorNote: sim.settings.directorNote ? `DIRECTOR'S NOTE: ${String(sim.settings.directorNote).trim()}` : '',
    scaleBrief: [tc.scale && tc.scale.director ? String(tc.scale.director) : '', tc.worldNote || ''].filter(Boolean).join('\n')
  };
  const res = await callModel(tc, 'sim.tick', vars);
  if (res.skipped) return result;
  if (res.error) {
    record(tc, 'system', { text: `The director model could not answer (${why(res.error)}), so everyone acted on their own this turn.` }, 1, { actorMemory: false, witnesses: false });
    return result;
  }
  const { actions } = validateActions(w, batch, res.value);
  for (const act of actions) {
    const pair = applyDirectorAction(tc, act);
    result.handled.add(act.charId);
    if (pair) result.addressed.push(pair);
  }
  const we = cleanText(res.value.worldEvent, 300);
  if (we) {
    record(tc, 'world', { text: we }, 5, { actorMemory: false, witnesses: false });
    for (const id of tc.order) if (!sim.agents[id].asleep) addMemory(sim.agents[id], { t: tc.t, kind: 'event', text: we, importance: 5 });
  }
  return result;
}

// ---------- step 5: conversation ----------

function participantBlock(w, sim, id, others, t) {
  const c = w.charById.get(id);
  const f = c.fields || {};
  const agent = sim.agents[id];
  const feel = others.map((o) => {
    const r = relationOf(agent, o);
    return `${shortName(w.charById.get(o).name)}: ${feelingWords(r) || 'no strong feeling'}${r.note ? ` (${clip(r.note, 80)})` : ''}`;
  }).join('; ');
  const query = others.map((o) => w.charById.get(o).name).join(' ');
  const mems = scoreMemories(agent.memories, { nowT: t, query, top: 3 }).map((s) => clip(s.memory.text, 90));
  return [
    `${c.name}${f.occupation ? `, ${clip(f.occupation, 50)}` : ''}. ${clip(f.personality || c.summary, 160)}`,
    f.voice ? `Voice: ${clip(f.voice, 120)}` : '',
    `Wants now: ${clip(agent.goal || f.drives || 'nothing in particular', 100)}. Mood: ${agent.mood || 'neutral'}.`,
    f.secrets ? `Hides: ${clip(f.secrets, 100)}` : '',
    feel ? `Feelings: ${feel}` : '',
    mems.length ? `Remembers: ${mems.join('; ')}` : ''
  ].filter(Boolean).join('\n');
}

/** Conversation step with the model; false when the caller should use rules. */
export async function directorTalk(tc, conv) {
  const { w, sim } = tc;
  const ids = conv.ids.filter((id) => w.charById.has(id));
  if (ids.length < 2) return false;
  const loc = w.locById.get(conv.locationId);
  const vars = {
    world: worldLine(tc.project),
    time: tc.label,
    place: loc ? `${loc.name}${loc.fields && loc.fields.atmosphere ? ` (${loc.fields.atmosphere})` : ''}` : 'somewhere',
    participants: ids.map((id) => participantBlock(w, sim, id, ids.filter((o) => o !== id), tc.t)).join('\n\n'),
    reason: conv.reason || `They are both at ${placeOf(w, conv.locationId)} and have a moment.`,
    lines: SIM_DEFAULTS.talkLines
  };
  const res = await callModel(tc, 'sim.talk', vars);
  if (res.skipped) return false;
  if (res.error) {
    record(tc, 'system', { text: `The conversation could not be written (${why(res.error)}), so it became small talk.` }, 1, { actorMemory: false, witnesses: false });
    return false;
  }
  const entries = ids.map((id) => w.charById.get(id));
  const v = res.value;
  let count = 0;
  let firstLine = '';
  for (const raw of Array.isArray(v.lines) ? v.lines : []) {
    if (!raw || typeof raw !== 'object') continue;
    const sp = resolveEntry(entries, raw.speaker);
    const text = cleanText(raw.text, 300);
    if (!sp || !text) continue;
    const action = cleanText(raw.action, 80);
    const to = ids.find((o) => o !== sp.id) || null;
    const line = `${nameOf(w, sp.id)}: "${text}"${action ? ` (${action.replace(/[.]+$/, '')})` : ''}`;
    record(tc, 'talk', { actorId: sp.id, targetId: to, locationId: conv.locationId, text: line }, 3, { actorMemory: false, witnesses: false });
    if (!firstLine) firstLine = line;
    count++;
  }
  if (!count) {
    record(tc, 'system', { text: 'The conversation came back empty, so it became small talk.' }, 1, { actorMemory: false, witnesses: false });
    return false;
  }
  const outcome = cleanText(v.outcome, 240);
  if (outcome) record(tc, 'talk', { actorId: ids[0], targetId: ids[1], locationId: conv.locationId, text: outcome }, 3, { actorMemory: false, witnesses: true });
  for (const r of Array.isArray(v.relations) ? v.relations : []) {
    if (!r || typeof r !== 'object') continue;
    const a = resolveEntry(entries, r.a);
    const b = resolveEntry(entries, r.b);
    if (!a || !b || a.id === b.id) continue;
    shiftRelation(sim.agents[a.id], b.id, { affinity: r.affinity, trust: r.trust, attraction: r.attraction, note: cleanText(r.note, 200) }, 20);
  }
  const remembered = new Set();
  for (const m of Array.isArray(v.memories) ? v.memories : []) {
    if (!m || typeof m !== 'object') continue;
    const who = resolveEntry(entries, m.who);
    const text = cleanText(m.text, 240);
    if (!who || !text) continue;
    const imp = Number(m.importance);
    addMemory(sim.agents[who.id], { t: tc.t, kind: 'talk', text, importance: Number.isFinite(imp) && imp > 0 ? clamp(Math.round(imp), 1, 10) : 4 });
    remembered.add(who.id);
  }
  for (const id of ids) {
    if (!remembered.has(id)) {
      const others = ids.filter((o) => o !== id).map((o) => nameOf(w, o)).join(' and ');
      addMemory(sim.agents[id], { t: tc.t, kind: 'talk', text: `Talked with ${others} at ${placeOf(w, conv.locationId)}: ${outcome || firstLine}`, importance: 4 });
    }
    sim.agents[id].needs.social = clamp(sim.agents[id].needs.social + 12, 0, 100);
  }
  return true;
}

/** Step 5 entry: model conversation in llm mode, else (or on failure) rules small talk. */
export async function conversationStep(tc, conv, useModel) {
  if (!conv) return;
  if (useModel && (await directorTalk(tc, conv))) return;
  rulesTalk(tc, conv);
}

// ---------- step 6: reflection ----------

/** Minimum sim minutes between two reflections of one agent. */
export const REFLECT_COOLDOWN = 360;

/**
 * The agent due for a reflection: highest importanceSince at or over the threshold, awake, and
 * not reflected in the last REFLECT_COOLDOWN minutes. Null when nobody is due.
 */
export function pickReflector(tc) {
  let best = null;
  let bestV = MEMORY.reflectThreshold - 1;
  for (const id of tc.order) {
    const a = tc.sim.agents[id];
    const v = Number(a.importanceSince) || 0;
    const last = Number.isFinite(Number(a.lastReflectT)) && a.lastReflectT !== null && a.lastReflectT !== undefined ? Number(a.lastReflectT) : -Infinity;
    if (a.asleep || tc.t - last < REFLECT_COOLDOWN) continue;
    if (v > bestV) {
      best = id;
      bestV = v;
    }
  }
  return best;
}

/** Reflection step. Rules mode (or any failure): the counter is reset and nothing else happens. */
export async function reflectionStep(tc, useModel) {
  const id = pickReflector(tc);
  if (!id) return;
  const { w, sim } = tc;
  const agent = sim.agents[id];
  if (useModel) {
    const c = w.charById.get(id);
    const f = c.fields || {};
    const sheet = [
      `${c.name}${f.occupation ? `, ${f.occupation}` : ''}.`, clip(c.summary, 200),
      f.personality ? `Personality: ${clip(f.personality, 200)}` : '', f.drives ? `Drives: ${clip(f.drives, 160)}` : '',
      f.secrets ? `Secrets: ${clip(f.secrets, 160)}` : '', agent.goal ? `Current goal: ${clip(agent.goal, 140)}` : ''
    ].filter(Boolean).join('\n');
    const mems = scoreMemories(agent.memories, { nowT: tc.t, query: `${agent.goal} ${f.drives || ''} feel want plan`, top: 12 })
      .sort((a, b) => a.memory.t - b.memory.t)
      .map((s) => `- (${stamp(s.memory.t)}) ${clip(s.memory.text, 160)}`).join('\n');
    const res = await callModel(tc, 'sim.reflect', { name: c.name, sheet, memories: mems || '- nothing much yet' });
    if (res.skipped) return; // no call budget left this tick: try again next tick
    if (!res.error) {
      const v = res.value;
      const insights = (Array.isArray(v.insights) ? v.insights : [v.insights]).map((x) => cleanText(x, 240)).filter(Boolean).slice(0, 3);
      if (insights.length) {
        for (const text of insights) addMemory(agent, { t: tc.t, kind: 'reflection', text, importance: 7, count: false });
        const goal = cleanText(v.goal, 140);
        if (goal) agent.goal = goal;
        const mood = cleanText(v.mood, 24).toLowerCase();
        if (mood) agent.mood = mood;
        record(tc, 'reflection', { actorId: id, locationId: agent.locationId, text: `${nameOf(w, id)} thinks it over: "${insights[0]}"${goal ? ` New aim: ${goal}` : ''}` }, 1, { actorMemory: false, witnesses: false });
      } else {
        record(tc, 'system', { text: `${nameOf(w, id)}'s reflection came back empty and was skipped.` }, 1, { actorMemory: false, witnesses: false });
      }
    } else if (res.error) {
      record(tc, 'system', { text: `${nameOf(w, id)}'s reflection could not be written (${why(res.error)}) and was skipped.` }, 1, { actorMemory: false, witnesses: false });
    }
  }
  agent.importanceSince = 0;
  agent.lastReflectT = tc.t;
}

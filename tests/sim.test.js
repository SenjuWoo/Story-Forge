// Living-world simulation: rules-mode determinism and behaviour on every starter world, model mode
// against a scripted director (junk included), call limits, pauses with rollback, interventions,
// possession, novelising and memory scoring.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createSim, tickSim, simTime, intervene, worldEvent, stateDigest, recentEvents, novelise, possess, agentView,
  SimPaused, SimError, scheduledPlace, scoreMemories, addMemory, pruneMemories, tokenize, lexicalSimilarity
} from '../app/js/core/sim.js';
import { pickReflector, validateActions, classifyActivity, resolveMove } from '../app/js/core/sim-director.js';
import { buildWorld, parseScheduleText, seedRelation } from '../app/js/core/sim-world.js';
import { LLMError } from '../app/js/core/llm-errors.js';
import { AbortedError, deepClone, estimateTokens } from '../app/js/core/util.js';
import { newEntry, migrateProject } from '../app/js/core/schema.js';
import { NEEDS, MEMORY } from '../app/js/data/simrules.js';
import { STARTERS } from '../app/js/data/starters.js';
import { starterProject, fakeCtx, seq } from './fixtures/world-project.js';

const MAREN = 'chr-maren-holt';
const TOBIAS = 'chr-tobias-renn';
const EDDA = 'chr-edda-vane';
const INES = 'chr-ines-okafor';
const PUB = 'loc-the-gull-lantern';
const HARBOUR = 'loc-the-harbour';

function world(id = 'saltmarsh-lane', opts = { seed: 1, mode: 'rules' }) {
  const p = starterProject(id);
  p.sim = createSim(p, opts);
  return p;
}

async function run(p, n, ctx = null, each) {
  for (let i = 0; i < n; i++) {
    await tickSim(ctx, p);
    if (each) each(p, i);
  }
}

const trace = (p) => p.sim.log.map((e) => `${e.t}|${e.type}|${e.actorId}|${e.targetId}|${e.locationId}|${e.text}`);

// ---------- creation and clock ----------

test('createSim places every character in a known place, seeds needs and relations', () => {
  for (const st of STARTERS) {
    const p = starterProject(st.id);
    const sim = createSim(p, { seed: 5 });
    const w = buildWorld(p);
    assert.equal(Object.keys(sim.agents).length, st.cast.length);
    for (const a of Object.values(sim.agents)) {
      assert.ok(w.locById.has(a.locationId), `${a.charId} in a known place`);
      for (const n of NEEDS) assert.ok(a.needs[n.id] >= 0 && a.needs[n.id] <= 100);
      assert.ok(a.goal, 'first goal taken from the sheet');
      assert.equal(a.plan.length, 5);
    }
    assert.notEqual(sim.rngState, 5, 'rng state written back');
    assert.equal(sim.settings.mode, 'llm');
  }
  const p = world();
  const tob = p.sim.agents[TOBIAS].relations[MAREN];
  assert.ok(tob.attraction > 20 && tob.affinity > 20, 'quiet love reads as attraction and affinity');
  assert.ok(p.sim.agents[EDDA].relations[INES].trust < 0, 'suspect reads as distrust');
  assert.ok(p.sim.agents[MAREN].relations[TOBIAS].trust > 20, '"trusts him" raises trust');
  assert.equal(p.sim.agents[MAREN].locationId, PUB, '08:00 morning: Maren at work');
  assert.equal(p.sim.agents[TOBIAS].locationId, HARBOUR);
});

test('seedRelation maps kinds and notes to rough numbers', () => {
  assert.ok(seedRelation({ kind: 'lover', note: '' }).attraction >= 50);
  assert.ok(seedRelation({ kind: 'friend', note: '' }).affinity > 0);
  assert.ok(seedRelation({ kind: 'enemy', note: '' }).affinity < 0);
  assert.deepEqual(seedRelation({ kind: '', note: '' }), { affinity: 0, trust: 0, attraction: 0, note: '' });
});

test('simTime labels and parts', () => {
  assert.deepEqual(simTime({ clock: { day: 3, minute: 870 } }), { t: 2 * 1440 + 870, day: 3, minute: 870, hh: 14, mm: 30, part: 'afternoon', label: 'Day 3, 14:30 (afternoon)' });
  assert.equal(simTime({ clock: { day: 1, minute: 1380 } }).label, 'Day 1, 23:00 (late night)');
});

test('schedules parse into day parts and resolve places, home and work', () => {
  const seg = parseScheduleText('morning: out on the boat; afternoon: the harbour mending nets; evening: the Gull & Lantern; night: cottage');
  assert.equal(seg.afternoon, 'the harbour mending nets');
  assert.equal(seg.late, 'cottage');
  const p = world();
  assert.equal(scheduledPlace(p, TOBIAS, 'afternoon'), HARBOUR);
  assert.equal(scheduledPlace(p, TOBIAS, 'night'), 'loc-renn-s-cottage', '"cottage" finds Renn\'s Cottage');
  assert.equal(scheduledPlace(p, TOBIAS, 'morning'), HARBOUR, 'no place named -> work');
  assert.equal(scheduledPlace(p, MAREN, 'night'), PUB, '"upstairs flat" -> home');
  assert.equal(scheduledPlace(p, EDDA, 'morning'), 'loc-vane-house', '"at home" -> home');
});

// ---------- rules mode ----------

test('200 rules-mode ticks: deterministic per seed, different across seeds, always valid', async () => {
  for (const st of STARTERS) {
    const a = world(st.id, { seed: 42, mode: 'rules' });
    const b = world(st.id, { seed: 42, mode: 'rules' });
    const c = world(st.id, { seed: 43, mode: 'rules' });
    const w = buildWorld(a);
    const check = (p) => {
      for (const ag of Object.values(p.sim.agents)) {
        assert.ok(w.locById.has(ag.locationId), `${st.id}: ${ag.charId} in a known place`);
        for (const n of NEEDS) assert.ok(ag.needs[n.id] >= 0 && ag.needs[n.id] <= 100, `${n.id} in range`);
      }
    };
    await run(a, 200, null, check);
    await run(b, 200, null);
    await run(c, 200, null);
    assert.deepEqual(trace(a), trace(b), `${st.id}: same seed, same story`);
    assert.notDeepEqual(trace(a), trace(c), `${st.id}: another seed, another story`);
    assert.equal(a.sim.rngState, b.sim.rngState);
    assert.equal(a.sim.stats.ticks, 200);
    assert.equal(a.sim.stats.llmCalls, 0);
    assert.ok(a.sim.log.some((e) => e.type === 'talk'), 'people talk');
    assert.ok(a.sim.log.some((e) => e.type === 'move'), 'people move');
    for (const ag of Object.values(a.sim.agents)) assert.ok(ag.memories.length > 0 && ag.memories.length <= MEMORY.keepMax);
  }
});

test('rules mode: people sleep at night and are mostly where their day puts them in work hours', async () => {
  for (const st of STARTERS) {
    const p = world(st.id, { seed: 9, mode: 'rules' });
    const sleptOn = {};
    let night = 0;
    let nightAsleep = 0;
    let work = 0;
    let atPlace = 0;
    await run(p, 200, null, (pp) => {
      const tm = simTime(pp.sim);
      for (const a of Object.values(pp.sim.agents)) {
        if (a.asleep) (sleptOn[a.charId] ||= new Set()).add(Math.floor((tm.t - 360) / 1440));
        if (tm.hh === 3 && a.plan[0].activity === 'sleep') {
          night++;
          if (a.asleep) nightAsleep++;
        }
        if (tm.day >= 2 && tm.hh >= 9 && tm.hh < 17 && !a.asleep) {
          work++;
          if (a.locationId === scheduledPlace(pp, a.charId, tm.part)) atPlace++;
        }
      }
    });
    assert.ok(nightAsleep / night > 0.8, `${st.id}: people who sleep at night are asleep at 3am (${nightAsleep}/${night})`);
    for (const id of Object.keys(p.sim.agents)) {
      // Every "day" from 06:00 to 06:00 after the first contains some sleep, even for night owls.
      for (const d of [0, 1, 2]) assert.ok(sleptOn[id] && sleptOn[id].has(d), `${st.id}: ${id} sleeps in day ${d}`);
    }
    assert.ok(atPlace / work > 0.6, `${st.id}: at the scheduled place in work hours (${atPlace}/${work})`);
  }
});

test('rules mode caps the log, prunes memories and keeps working without a ctx', async () => {
  const p = world('ninth-ward', { seed: 3, mode: 'llm' });
  p.sim.settings.maxLog = 50;
  await run(p, 60, null); // ctx null = rules even in llm mode
  assert.ok(p.sim.log.length <= 50);
  assert.equal(p.sim.stats.llmCalls, 0);
  const agent = p.sim.agents['chr-juno-vasquez-lim'];
  for (let i = 0; i < 450; i++) addMemory(agent, { t: i, text: `m${i}`, importance: i % 10 === 0 ? 9 : 1 });
  await tickSim(null, p);
  assert.ok(agent.memories.length <= MEMORY.keepMax);
  assert.ok(agent.memories.some((m) => m.text === 'm0'), 'old but important memories survive');
});

test('rules mode with a ctx makes no model calls', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'rules' });
  const ctx = fakeCtx({});
  await run(p, 10, ctx);
  assert.equal(ctx.calls.length, 0);
});

test('characters added later join at the next tick', async () => {
  const p = world();
  p.codex.push(newEntry('character', { id: 'chr-new', name: 'Pell Arkwright', fields: { homeId: HARBOUR, schedule: 'morning: the harbour' } }));
  await tickSim(null, p);
  assert.equal(p.sim.agents['chr-new'].locationId, HARBOUR);
});

// ---------- model mode ----------

function directorScript(extra = {}) {
  return {
    'sim.tick': {
      actions: [
        { name: 'Gandalf', moveTo: 'the harbour', activity: 'casts a spell', event: 'A wizard appears.', importance: 5 },
        { name: 'maren holt', moveTo: 'harbour', activity: 'walks down to the quay', event: 'Maren strides down to the quay, apron still on.', say: '', to: '', mood: 'Determined', thought: 'Someone here knows about the ledgers.', importance: 99 },
        { name: 'Maren', moveTo: 'Vane House', activity: 'duplicate', event: 'DUPLICATE SHOULD NOT APPEAR', importance: 2 },
        { name: 'Ines', moveTo: 'Narnia', activity: 'sketches the marsh', event: 'Ines sketches the channels, tongue between her teeth.', importance: 'abc' },
        { name: 'Edda Vane', moveTo: '', activity: '', event: '', say: '', importance: 0 },
        'junk',
        null
      ],
      worldEvent: 'The foghorn sounds once, though it has been broken for years.'
    },
    'sim.talk': { lines: [], outcome: '', relations: [], memories: [] },
    'sim.reflect': { insights: [], goal: '', mood: '' },
    ...extra
  };
}

test('model tick validates director output: junk names, places, duplicates, missing characters', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  const inesBefore = p.sim.agents[INES].locationId;
  const ctx = fakeCtx(directorScript());
  const events = await tickSim(ctx, p);
  const texts = events.map((e) => e.text);
  assert.ok(texts.includes('Maren strides down to the quay, apron still on.'));
  assert.ok(!texts.some((t) => /wizard|DUPLICATE/.test(t)), 'unknown and duplicate actions dropped');
  const maren = p.sim.agents[MAREN];
  assert.equal(maren.locationId, HARBOUR, 'moveTo resolved tolerantly');
  assert.equal(maren.mood, 'determined');
  assert.ok(maren.memories.some((m) => m.kind === 'thought' && /ledgers/.test(m.text) && m.importance === 10), 'importance clamped to 10');
  assert.equal(p.sim.agents[INES].locationId, inesBefore, 'unknown place -> stay');
  assert.ok(p.sim.agents[INES].memories.some((m) => /sketches/.test(m.text) && m.importance === MEMORY.defaultImportance), 'junk importance -> default');
  // Edda's empty action and Tobias's missing one fall to rules: they still act this tick.
  assert.ok(p.sim.agents[EDDA].activity && p.sim.agents[TOBIAS].activity);
  assert.ok(events.some((e) => e.type === 'world' && /foghorn/.test(e.text)));
  // Witnesses at the harbour remember Maren arriving at importance - 1.
  const tob = p.sim.agents[TOBIAS];
  if (tob.locationId === HARBOUR && !tob.asleep) assert.ok(tob.memories.some((m) => /strides/.test(m.text) && m.importance === 9));
  assert.equal(ctx.calls.filter((c) => c.taskId === 'sim.tick').length, 1);
  const vars = ctx.calls[0].opts.vars;
  for (const k of ['world', 'time', 'places', 'state', 'recent', 'directorNote']) assert.equal(typeof vars[k], 'string', k);
  assert.match(vars.state, /Maren Holt/);
  assert.equal(p.sim.stats.llmCalls, ctx.calls.length);
});

test('validateActions keeps the first of duplicates and drops characters outside the batch', () => {
  const p = world();
  const w = buildWorld(p);
  const { actions, dropped } = validateActions(w, [MAREN, TOBIAS], {
    actions: [{ name: 'Tobias', activity: 'mends a net' }, { name: 'tobias renn', activity: 'second' }, { name: 'Ines', activity: 'not in batch' }]
  });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].activity, 'mends a net');
  assert.equal(dropped, 2);
  assert.equal(classifyActivity('eats a bowl of stew'), 'eat');
  assert.equal(classifyActivity('stares at the sea'), 'brood');
  assert.equal(classifyActivity('sleeps by the fire'), 'sleep');
  assert.notEqual(classifyActivity('watches Tobias sleep'), 'sleep', 'someone else is the sleeper');
  assert.notEqual(classifyActivity('wakes Ines from her nap'), 'sleep');
});

test('director moveTo "home" and "work" go to the character\'s own places', () => {
  const p = world();
  const w = buildWorld(p);
  assert.equal(resolveMove(w, 'home', TOBIAS), 'loc-renn-s-cottage');
  assert.equal(resolveMove(w, 'back to bed', TOBIAS), 'loc-renn-s-cottage');
  assert.equal(resolveMove(w, 'off to work', MAREN), PUB);
  assert.equal(resolveMove(w, 'back to work', TOBIAS), HARBOUR);
  assert.equal(resolveMove(w, 'the harbour', MAREN), HARBOUR, 'a named place still wins');
  assert.equal(resolveMove(w, 'home'), null, 'no character, no guess');
  assert.equal(resolveMove(w, 'stay'), null);
});

test('a director event about someone sleeping does not put the watcher to sleep', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  const ctx = fakeCtx({
    'sim.tick': { actions: [{ name: 'Maren', activity: 'keeps watch by the window', event: 'Maren watches Tobias sleep in the corner.', importance: 3 }] },
    'sim.talk': { lines: [], outcome: '', relations: [], memories: [] },
    'sim.reflect': { insights: [], goal: '', mood: '' }
  });
  await tickSim(ctx, p);
  assert.equal(p.sim.agents[MAREN].asleep, false);
  assert.notEqual(p.sim.agents[MAREN].activityId, 'sleep');
});

test('llm mode: a director that answers for everyone and never mentions sleep still lets people go to bed', async () => {
  for (const st of STARTERS) {
    const p = world(st.id, { seed: 4, mode: 'llm' });
    p.sim.settings.callCap = 10000;
    const w = buildWorld(p);
    const names = w.chars.map((c) => c.name);
    const ctx = fakeCtx({
      'sim.tick': () => ({ actions: names.map((name) => ({ name, activity: 'keeps busy with small things', event: `${name} keeps busy with small things.`, importance: 2 })) }),
      'sim.talk': { lines: [{ speaker: names[0], text: 'Evening.' }], outcome: '', relations: [], memories: [] },
      'sim.reflect': { insights: ['Nothing changes here.'], goal: '', mood: '' }
    });
    let night = 0;
    let asleepAtHome = 0;
    for (let i = 0; i < 60; i++) {
      const before = ctx.calls.length;
      await tickSim(ctx, p);
      assert.ok(ctx.calls.length - before <= 3, `${st.id}: tick ${i} made ${ctx.calls.length - before} calls`);
      const tm = simTime(p.sim);
      if (tm.hh !== 3) continue;
      for (const a of Object.values(p.sim.agents)) {
        if (a.plan[0].activity !== 'sleep') continue;
        night++;
        if (a.asleep && a.locationId === w.home.get(a.charId)) asleepAtHome++;
      }
    }
    assert.ok(ctx.calls.some((c) => c.taskId === 'sim.tick'), `${st.id}: the director was used`);
    assert.ok(night > 0, `${st.id}: some night sleepers sampled`);
    assert.ok(asleepAtHome / night >= 0.8, `${st.id}: night sleepers asleep at home at 3am (${asleepAtHome}/${night})`);
    assert.equal(p.sim.stats.llmCalls, ctx.calls.length);
  }
});

test('a saved and reloaded sim continues exactly like one that never stopped', async () => {
  const a = world('saltmarsh-lane', { seed: 11, mode: 'rules' });
  await run(a, 50);
  const b = migrateProject(JSON.parse(JSON.stringify(a)));
  await run(a, 50);
  await run(b, 50);
  assert.deepEqual(trace(b), trace(a));
  assert.equal(b.sim.rngState, a.sim.rngState);
});

test('a tick never makes more than 3 model calls; talk applies clamped deltas and memories; reflection runs', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  intervene(p, { type: 'move', charId: TOBIAS, locationId: PUB });
  p.sim.agents[MAREN].relations[TOBIAS].affinity = 95;
  p.sim.agents[EDDA].importanceSince = 100;
  const ctx = fakeCtx({
    'sim.tick': { actions: [{ name: 'Maren', activity: 'leans on the bar', event: 'Maren leans across the bar.', say: 'You saw the light.', to: 'Tobias', importance: 4 }] },
    'sim.talk': {
      lines: [{ speaker: 'Maren', text: '"You saw it."', action: 'sets down a glass' }, { speaker: 'tobias', text: 'Aye.', action: '' }, { speaker: 'Nobody', text: 'dropped' }],
      outcome: 'Tobias admits he saw the light.',
      relations: [{ a: 'Maren', b: 'Tobias', affinity: 50, trust: -50, attraction: 3, note: 'He finally told me.' }, { a: 'Maren', b: 'Maren', affinity: 20 }],
      memories: [{ who: 'Maren Holt', text: 'Tobias saw the lighthouse lit.', importance: 8 }]
    },
    'sim.reflect': { insights: ['I have been protecting a ghost.', 'Ines deserves the truth.'], goal: 'Show Ines the ledgers', mood: 'resolved' },
    'sim.event': { event: 'never', place: '', importance: 5 }
  });
  const events = await tickSim(ctx, p);
  assert.equal(ctx.calls.length, 3);
  assert.deepEqual(ctx.calls.map((c) => c.taskId), ['sim.tick', 'sim.talk', 'sim.reflect']);
  const r = p.sim.agents[MAREN].relations[TOBIAS];
  assert.equal(r.affinity, 100, 'delta clamped to 20, total to 100');
  assert.ok(r.trust <= 50 - 20 + 50, 'trust moved by at most 20');
  assert.equal(r.note, 'He finally told me.');
  assert.ok(events.some((e) => e.type === 'talk' && e.text === 'Maren: "You saw it." (sets down a glass)'));
  assert.ok(!events.some((e) => /dropped/.test(e.text)), 'unknown speaker dropped');
  assert.ok(p.sim.agents[MAREN].memories.some((m) => m.kind === 'talk' && m.text === 'Tobias saw the lighthouse lit.' && m.importance === 8));
  assert.ok(p.sim.agents[TOBIAS].memories.some((m) => m.kind === 'talk' && /^Talked with Maren/.test(m.text)), 'default memory for the other participant');
  const edda = p.sim.agents[EDDA];
  assert.equal(edda.goal, 'Show Ines the ledgers');
  assert.equal(edda.importanceSince, 0);
  assert.equal(edda.memories.filter((m) => m.kind === 'reflection').length, 2);
  assert.ok(events.some((e) => e.type === 'reflection'));
  assert.equal(p.sim.stats.llmCalls, 3);
});

test('trust deltas are clamped per talk', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  intervene(p, { type: 'move', charId: TOBIAS, locationId: PUB });
  const before = p.sim.agents[MAREN].relations[TOBIAS].trust;
  const ctx = fakeCtx({
    'sim.tick': { actions: [{ name: 'Maren', activity: 'asks', event: 'Maren asks.', say: 'Well?', to: 'Tobias' }] },
    'sim.talk': { lines: [{ speaker: 'Tobias', text: 'No.' }], outcome: '', relations: [{ a: 'Maren', b: 'Tobias', trust: -80 }], memories: [] },
    'sim.reflect': { insights: [] }
  });
  await tickSim(ctx, p);
  assert.equal(p.sim.agents[MAREN].relations[TOBIAS].trust, Math.max(-100, before - 20));
});

test('reflection triggers at the threshold', () => {
  const p = world();
  const order = Object.keys(p.sim.agents);
  const tc = { sim: p.sim, order, t: 600 };
  p.sim.agents[EDDA].importanceSince = MEMORY.reflectThreshold - 1;
  assert.equal(pickReflector(tc), null);
  p.sim.agents[EDDA].importanceSince = MEMORY.reflectThreshold;
  assert.equal(pickReflector(tc), EDDA);
  p.sim.agents[INES].importanceSince = MEMORY.reflectThreshold + 5;
  assert.equal(pickReflector(tc), INES, 'the most pressing one first');
});

test('call cap pauses before calling and leaves the sim untouched', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  p.sim.settings.callCap = 0;
  const before = deepClone(p.sim);
  const ctx = fakeCtx(directorScript());
  await assert.rejects(tickSim(ctx, p), (err) => err instanceof SimPaused && err.code === 'call_cap');
  assert.equal(ctx.calls.length, 0);
  assert.deepEqual(p.sim, before);
});

test('a 429 rolls the whole tick back and pauses with retryAfter', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  await tickSim(null, p);
  intervene(p, { type: 'move', charId: TOBIAS, locationId: PUB });
  intervene(p, { type: 'move', charId: MAREN, locationId: PUB });
  const before = deepClone(p.sim);
  // The director call succeeds, the conversation call is rate limited: everything must roll back.
  const ctx = fakeCtx({
    'sim.tick': { actions: [{ name: 'Maren', activity: 'asks', event: 'Maren asks Tobias straight out.', say: 'Well?', to: 'Tobias', importance: 6 }] },
    'sim.talk': new LLMError('rate_limit', 'Too many requests', { status: 429, retryAfter: 7 }),
    'sim.reflect': { insights: [] }
  });
  await assert.rejects(tickSim(ctx, p), (err) => err instanceof SimPaused && err.code === 'rate_limit' && err.retryAfter === 7);
  assert.equal(ctx.calls.length, 2);
  assert.deepEqual(p.sim, before);
});

test('abort rolls back and pauses', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  const before = deepClone(p.sim);
  const ac = new AbortController();
  const ctx = fakeCtx({
    'sim.tick': () => {
      ac.abort();
      return new AbortedError();
    }
  });
  await assert.rejects(tickSim(ctx, p, { signal: ac.signal }), (err) => err instanceof SimPaused && err.code === 'aborted');
  assert.deepEqual(p.sim, before);
  await assert.rejects(tickSim(ctx, p, { signal: ac.signal }), (err) => err.code === 'aborted');
  assert.equal(ctx.calls.length, 1, 'an already aborted signal makes no call');
});

test('a generic model error falls back to rules and says so in a system event', async () => {
  const p = world('saltmarsh-lane', { seed: 1, mode: 'llm' });
  const ctx = fakeCtx({
    'sim.tick': new Error('boom: provider exploded'),
    'sim.talk': new Error('talk failed'),
    'sim.reflect': new Error('reflect failed')
  });
  const seen = [];
  const events = await tickSim(ctx, p, { onEvent: (e) => seen.push(e) });
  const sys = events.filter((e) => e.type === 'system');
  assert.ok(sys.some((e) => /director model could not answer \(boom: provider exploded\)/.test(e.text)));
  assert.ok(events.some((e) => e.type === 'action' || e.type === 'move'), 'rules acted');
  assert.equal(p.sim.stats.ticks, 1);
  assert.deepEqual(seen, events, 'onEvent gets every committed event');
});

test('stateDigest is compact: needs in words, memories and feelings, within budget for 8 agents', async () => {
  const p = starterProject('saltmarsh-lane');
  const extra = starterProject('ninth-ward');
  p.codex.push(...extra.codex.filter((e) => e.type !== 'lore'));
  p.sim = createSim(p, { seed: 2, mode: 'rules' });
  assert.equal(Object.keys(p.sim.agents).length, 8);
  for (const a of Object.values(p.sim.agents)) {
    for (let i = 0; i < 60; i++) addMemory(a, { t: i * 10, text: `A long and winding memory number ${i} about the fog, the harbour, the ledgers and the lighthouse keeper who vanished.`, importance: 1 + (i % 9) });
  }
  p.sim.agents[MAREN].needs.hunger = 90;
  p.sim.agents[MAREN].needs.energy = 10;
  intervene(p, { type: 'move', charId: TOBIAS, locationId: PUB });
  const lastAccess = p.sim.agents[MAREN].memories.map((m) => m.lastAccess);
  const d = stateDigest(p);
  assert.ok(estimateTokens(d) <= 1200, `digest ${estimateTokens(d)} tokens`);
  assert.equal(d.split('\n').length, 8);
  const maren = d.split('\n').find((l) => l.startsWith('Maren Holt'));
  assert.match(maren, /Needs: (starving|exhausted), (starving|exhausted)/);
  assert.match(maren, /Remembers: /);
  assert.match(maren, /Feels: Tobias \(/);
  assert.deepEqual(p.sim.agents[MAREN].memories.map((m) => m.lastAccess), lastAccess, 'reading does not touch memories');
  assert.equal(stateDigest(p, { forIds: [TOBIAS] }).split('\n').length, 1);
});

// ---------- interventions and views ----------

test('intervene: event, whisper, move, need, goal; bad actions throw', () => {
  const p = world();
  const e1 = intervene(p, { type: 'event', text: 'A body washes up at the harbour.', locationId: HARBOUR });
  assert.equal(e1.type, 'user');
  for (const a of Object.values(p.sim.agents)) {
    const has = a.memories.some((m) => m.text === 'A body washes up at the harbour.');
    assert.equal(has, a.locationId === HARBOUR && !a.asleep);
  }
  intervene(p, { type: 'whisper', charId: INES, text: 'The old woman has the key.' });
  assert.ok(p.sim.agents[INES].memories.some((m) => m.kind === 'thought' && m.importance === 8));
  intervene(p, { type: 'move', charId: INES, locationId: PUB });
  assert.equal(p.sim.agents[INES].locationId, PUB);
  intervene(p, { type: 'need', charId: INES, need: 'hunger', value: 250 });
  assert.equal(p.sim.agents[INES].needs.hunger, 100);
  intervene(p, { type: 'goal', charId: INES, goal: 'Steal the archive key' });
  assert.equal(p.sim.agents[INES].goal, 'Steal the archive key');
  assert.equal(p.sim.log.length, 5);
  assert.throws(() => intervene(p, { type: 'move', charId: INES, locationId: 'nowhere' }), (e) => e instanceof SimError && e.code === 'bad_action');
  assert.throws(() => intervene(p, { type: 'need', charId: INES, need: 'mana', value: 1 }), SimError);
  assert.throws(() => intervene(p, { type: 'dance' }), SimError);
  assert.throws(() => intervene({ codex: [] }, { type: 'event', text: 'x' }), (e) => e.code === 'no_sim');
});

test('worldEvent applies the model event at a resolved place', async () => {
  const p = world();
  const ctx = fakeCtx({ 'sim.event': seq({ event: 'A seal hauls itself onto the quay.', place: 'harbour', importance: 40 }, { event: 'Thunder.', place: 'Atlantis', importance: 2 }) });
  const e = await worldEvent(ctx, p, { hint: 'animals' });
  assert.equal(e.type, 'world');
  assert.equal(e.locationId, HARBOUR);
  assert.ok(p.sim.agents[TOBIAS].memories.some((m) => /seal/.test(m.text) && m.importance === 10));
  const e2 = await worldEvent(ctx, p);
  assert.equal(e2.locationId, null, 'unknown place -> everywhere');
  assert.equal(ctx.calls[0].opts.vars.hint, 'animals');
  assert.equal(p.sim.stats.llmCalls, 2);
});

test('recentEvents filters by place and character, oldest first', async () => {
  const p = world();
  await run(p, 20);
  const all = recentEvents(p.sim, { count: 5 });
  assert.equal(all.length, 5);
  assert.ok(all[0].t <= all[4].t);
  for (const e of recentEvents(p.sim, { locationId: PUB, count: 50 })) assert.equal(e.locationId, PUB);
  for (const e of recentEvents(p.sim, { charId: TOBIAS, count: 50 })) assert.ok(e.actorId === TOBIAS || e.targetId === TOBIAS);
});

test('agentView reports place, company, memories and relations without touching state', async () => {
  const p = world();
  await run(p, 6);
  const before = deepClone(p.sim);
  const v = agentView(p, MAREN);
  assert.equal(v.entry.id, MAREN);
  assert.equal(v.location.id, p.sim.agents[MAREN].locationId);
  assert.ok(Array.isArray(v.here));
  assert.ok(v.topMemories.length > 0);
  assert.equal(v.relations[0].charId, TOBIAS, 'strongest relation first');
  assert.ok(v.relations[0].words);
  assert.deepEqual(p.sim, before);
  assert.equal(agentView(p, 'nobody'), null);
});

test('possess opens an adventure session at the character\'s place with everyone there', async () => {
  const p = world();
  intervene(p, { type: 'move', charId: INES, locationId: PUB });
  intervene(p, { type: 'event', text: 'The fire spits and the room goes quiet.', locationId: PUB });
  const s = possess(p, MAREN);
  assert.equal(s.mode, 'adventure');
  assert.equal(s.playerId, MAREN);
  assert.equal(s.locationId, PUB);
  assert.deepEqual(s.castIds, [INES]);
  assert.match(s.scenario, /room goes quiet/);
  assert.equal(p.play.sessions.at(-1), s);
  assert.equal(p.play.activeSessionId, s.id);
  assert.equal(s.messages[0].role, 'narrator');
  assert.throws(() => possess(p, 'nobody'), SimError);
});

test('novelise appends prose to the Living World chapter', async () => {
  const p = world();
  await run(p, 12);
  const deltas = [];
  const ctx = fakeCtx({ 'sim.novelise': 'The fog came in, and with it the day\'s small business.' });
  const b1 = await novelise(ctx, p, { focusId: MAREN, words: 300, onDelta: (d) => deltas.push(d) });
  const ch = p.story.chapters.find((c) => c.title === 'Living World');
  assert.ok(ch);
  assert.equal(ch.blocks.at(-1), b1);
  assert.equal(b1.kind, 'prose');
  assert.equal(b1.versions[0].text, 'The fog came in, and with it the day\'s small business.');
  assert.equal(deltas.length, 1);
  const call = ctx.calls[0];
  assert.equal(call.taskId, 'sim.novelise');
  assert.match(call.opts.vars.focus, /Maren Holt/);
  assert.equal(call.opts.vars.words, 300);
  assert.ok(call.opts.vars.events.split('\n').length > 0);
  await novelise(ctx, p, {});
  assert.equal(p.story.chapters.filter((c) => c.title === 'Living World').length, 1);
  assert.equal(ch.blocks.length, 2);
  await assert.rejects(novelise(ctx, p, { fromT: 1e9 }), (e) => e.code === 'empty');
});

// ---------- memory ----------

test('memory scoring: recency, importance and relevance each pull', () => {
  const now = 100 * 60;
  const mems = [
    { id: 'old-dull', t: 0, text: 'ate some bread', importance: 1, lastAccess: 0 },
    { id: 'recent', t: now - 30, text: 'watched the gulls', importance: 1, lastAccess: now - 30 },
    { id: 'important', t: 0, text: 'saw a body in the water', importance: 10, lastAccess: 0 },
    { id: 'relevant', t: 0, text: 'the lighthouse lamp was lit at midnight', importance: 1, lastAccess: 0 }
  ];
  const r = scoreMemories(deepClone(mems), { nowT: now, query: 'who lit the lighthouse lamp', top: 4, touch: false });
  assert.equal(r.at(-1).memory.id, 'old-dull');
  assert.ok(r.findIndex((x) => x.memory.id === 'relevant') < 3);
  const byImp = scoreMemories(deepClone(mems), { nowT: now, top: 1 });
  assert.ok(['important', 'recent'].includes(byImp[0].memory.id));
  const onlyImp = scoreMemories(deepClone(mems).map((m) => ({ ...m, lastAccess: 0 })), { nowT: now, top: 1 });
  assert.equal(onlyImp[0].memory.id, 'important');
  const onlyRec = scoreMemories(deepClone(mems).map((m) => ({ ...m, importance: 3 })), { nowT: now, top: 1 });
  assert.equal(onlyRec[0].memory.id, 'recent');
  const onlyRel = scoreMemories(deepClone(mems).map((m) => ({ ...m, importance: 3, lastAccess: 0 })), { nowT: now, query: 'lighthouse lamp', top: 1 });
  assert.equal(onlyRel[0].memory.id, 'relevant');
  const touched = deepClone(mems);
  scoreMemories(touched, { nowT: now, top: 2 });
  assert.equal(touched.filter((m) => m.lastAccess === now).length, 2, 'top results get lastAccess = now');
  assert.deepEqual(scoreMemories([], { nowT: 1 }), []);
});

test('tokenize, similarity, addMemory and pruneMemories', () => {
  assert.deepEqual(tokenize('The Lighthouse was DARK, and the keeper\'s log...'), ['lighthouse', 'dark', 'keeper', 'log']);
  assert.equal(lexicalSimilarity('fog harbour', 'fog harbour'), 1);
  assert.equal(lexicalSimilarity('fog', 'bread'), 0);
  assert.equal(lexicalSimilarity('', 'bread'), 0);
  const a = { memories: [], importanceSince: 0 };
  addMemory(a, { t: 1, text: 'x', importance: 50 });
  addMemory(a, { t: 2, text: 'seen', importance: 4, count: false });
  assert.equal(a.memories[0].importance, 10);
  assert.equal(a.importanceSince, 10);
  for (let i = 0; i < 20; i++) addMemory(a, { t: 10 + i, kind: i === 0 ? 'reflection' : 'event', text: `e${i}`, importance: i === 0 ? 5 : 3 });
  pruneMemories(a, 5);
  assert.equal(a.memories.length, 5);
  assert.ok(a.memories.some((m) => m.kind === 'reflection'), 'reflections outlive equal events');
  assert.ok(a.memories.some((m) => m.text === 'x'));
  const ts = a.memories.map((m) => m.t);
  assert.deepEqual(ts, [...ts].sort((x, y) => x - y), 'survivors keep their order');
});

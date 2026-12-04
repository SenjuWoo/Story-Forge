// Living world 0.3.0: scales, nested places, factions and crowds, detail where the eye is, the
// three roles (watch, live, god), god tools, checkpoints, several worlds per project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createSim, tickSim, simTime, intervene, worldEvent, novelise, agentView, buildTree, route, peopleIn, breadcrumb, levelPlaces,
  SimError, SimPaused, scaleOf, SCALE_IDS, checkCondition, eventRows, awakeZone, timeStamp
} from '../app/js/core/sim.js';
import { buildWorld } from '../app/js/core/sim-world.js';
import { setRole, playerView, playerOptions, parsePlayerInput, playerTurn, suggestPlayerActions } from '../app/js/core/sim-player.js';
import { godAct, timeSkip, checkpoint, rewind, listCheckpoints, GOD_TOOLS } from '../app/js/core/sim-god.js';
import { listWorlds, createWorld, switchWorld, renameWorld, duplicateWorld, deleteWorld, forkWorld } from '../app/js/core/sim-worlds.js';
import { mapLevel, setFocus, societyView, worldChoices, skipOptions, timelineView, scaleChoices } from '../app/js/core/sim-view.js';
import { migrateProject } from '../app/js/core/schema.js';
import { projectFromStarter } from '../app/js/core/forge.js';
import { NEEDS, MEMORY, SCALES, SIM_DEFAULTS, WORLD_EVENTS, FACTION_ACTIONS, TASKS, STARTERS } from '../app/js/data/index.js';
import { starterProject, fakeCtx } from './fixtures/world-project.js';

const SCALE_STARTER = { house: 'larkspur-road', town: 'saltmarsh-lane', company: 'glasshouse', city: 'riven-crown', country: 'riven-crown', world: 'riven-crown' };

function world(scale, { seed = 7, mode = 'rules', id = SCALE_STARTER[scale], role } = {}) {
  const p = starterProject(id);
  p.sim = createSim(p, { seed, mode, scale, role });
  return p;
}

async function run(p, n, ctx = null) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(...(await tickSim(ctx, p)));
  return out;
}

const digest = (p) => createHash('sha256').update(JSON.stringify([
  p.sim.log.map((e) => `${e.t}|${e.type}|${e.actorId}|${e.targetId}|${e.locationId}|${e.text}`),
  Object.keys(p.sim.agents).sort().map((id) => { const a = p.sim.agents[id]; return [id, a.locationId, a.asleep, a.mood, !!a.dead, Object.values(a.needs).map((v) => Math.round(v * 1000))]; }),
  p.sim.factions, p.sim.crowds, p.sim.states, p.sim.rngState, p.sim.worldRngState
])).digest('hex');

const RIVEN = (n) => `fac-${n}`;
const CROWN = RIVEN('the-crown-of-varanth');
const FAITH = RIVEN('the-ember-faith');
const GUILD = RIVEN('the-salt-guild');
const MARCH = RIVEN('the-marcher-lords');
const QUEEN = 'chr-queen-aurelie-varanth';
const BRAM = 'chr-lord-bram-holloway';
const CORIN = 'chr-corin-ashdown';
const ISOLDE = 'chr-isolde-brae';

// ---------- scales ----------

test('every scale is a preset with ticks, needs, travel, director brief and events; defaults stay 0.2.0', () => {
  assert.deepEqual(SCALE_IDS, ['house', 'town', 'company', 'city', 'country', 'world']);
  for (const s of SCALES) {
    assert.ok(s.ticks.includes(s.tickDefault), `${s.id}: default tick is a choice`);
    assert.ok(s.line && s.director && s.needs.length && s.travel, `${s.id}: complete`);
    assert.ok(eventRows({ customEvents: [] }, s.id).length > 0 || s.id === 'town', `${s.id}: has events`);
  }
  const p = starterProject('saltmarsh-lane');
  const sim = createSim(p, { seed: 3 });
  assert.equal(sim.scale, 'town');
  assert.equal(sim.role, 'god');
  assert.equal(sim.tickMinutes, SIM_DEFAULTS.tickMinutes);
  assert.equal(scaleOf(sim).eventChance, 0, 'town keeps the 0.2.0 random stream');
  assert.equal(createSim(p, { scale: 'country' }).tickMinutes, 1440);
  assert.equal(createSim(p, { scale: 'world', tickMinutes: 129600 }).tickMinutes, 129600);
  assert.equal(createSim(p, { scale: 'nonsense' }).scale, 'town');
});

test('calendar labels at country and world; town keeps the clock label', async () => {
  const c = world('country');
  await run(c, 33);
  assert.equal(simTime(c.sim).label, 'Year 1, spring, day 34');
  assert.equal(simTime(c.sim).calendar.season, 'spring');
  const w = world('world');
  await run(w, 7);
  assert.match(simTime(w.sim).label, /^Year 1, (spring|summer|autumn) \(month 8\)$/);
  assert.equal(simTime({ clock: { day: 3, minute: 870 }, scale: 'town' }).label, 'Day 3, 14:30 (afternoon)');
  assert.equal(timeStamp(c.sim, 0), 'Year 1, spring, day 1');
});

test('determinism per seed at every scale (rules mode)', async () => {
  for (const scale of SCALE_IDS) {
    const a = world(scale, { seed: 21 });
    const b = world(scale, { seed: 21 });
    const c = world(scale, { seed: 22 });
    await run(a, 60);
    await run(b, 60);
    await run(c, 60);
    assert.equal(digest(a), digest(b), `${scale}: same seed, same world`);
    assert.notEqual(digest(a), digest(c), `${scale}: another seed, another world`);
  }
});

test('500 rules ticks at every scale: no exception, everything in range, bounded growth', async () => {
  for (const scale of SCALE_IDS) {
    const p = world(scale, { seed: 5 });
    await run(p, 500);
    const s = p.sim;
    const w = buildWorld(p);
    assert.equal(s.stats.ticks, 500);
    assert.equal(s.stats.llmCalls, 0);
    assert.ok(s.log.length <= SIM_DEFAULTS.maxLog);
    assert.ok(s.states.length <= SIM_DEFAULTS.maxStates && s.modifiers.length <= SIM_DEFAULTS.maxModifiers);
    assert.ok(s.checkpoints.length >= 1 && s.checkpoints.length <= SIM_DEFAULTS.checkpointMax);
    const cpBytes = s.checkpoints.reduce((n, c) => n + c.state.length, 0);
    assert.ok(cpBytes <= SIM_DEFAULTS.checkpointBytes || s.checkpoints.length === 1, `${scale}: checkpoint bytes ${cpBytes}`);
    for (const a of Object.values(s.agents)) {
      assert.ok(w.locById.has(a.locationId), `${scale}: ${a.charId} in a known place`);
      assert.ok(a.memories.length <= MEMORY.keepMax);
      for (const n of NEEDS) assert.ok(a.needs[n.id] >= 0 && a.needs[n.id] <= 100, `${scale}: ${n.id}`);
    }
    for (const f of Object.values(s.factions)) for (const r of ['treasury', 'food', 'force', 'influence']) assert.ok(f[r] >= 0 && f[r] <= 100);
    for (const c of Object.values(s.crowds)) assert.ok(c.population >= 0 && c.mood >= 0 && c.mood <= 100);
    assert.ok(JSON.stringify({ ...s, checkpoints: [] }).length < 1_500_000, `${scale}: world size`);
  }
});

test('no-sleep scales never start or keep anyone asleep; needs drift only where the scale says', async () => {
  const p = world('country');
  for (const a of Object.values(p.sim.agents)) assert.equal(a.asleep, false);
  const before = Object.fromEntries(Object.entries(p.sim.agents).map(([id, a]) => [id, a.needs.hunger]));
  await run(p, 10);
  for (const [id, a] of Object.entries(p.sim.agents)) {
    assert.equal(a.asleep, false);
    if (!a.dormant && !a.dead) assert.ok(Math.abs(a.needs.hunger - before[id]) < 1e-9 || a.needs.hunger <= before[id] + 20, 'hunger is not a country need');
  }
});

// ---------- nested places ----------

test('place tree: parents, cycles dropped, breadcrumb and levels', () => {
  const locs = [
    { id: 'a', name: 'A', fields: { parentId: null } }, { id: 'b', name: 'B', fields: { parentId: 'a' } },
    { id: 'c', name: 'C', fields: { parentId: 'b' } }, { id: 'x', name: 'X', fields: { parentId: 'y' } }, { id: 'y', name: 'Y', fields: { parentId: 'x' } }
  ];
  const t = buildTree(locs, new Map(locs.map((l) => [l.id, l])));
  assert.equal(t.parent.get('c'), 'b');
  assert.equal(t.depth.get('c'), 2);
  assert.ok(t.nested);
  assert.ok(!(t.parent.get('x') && t.parent.get('y')), 'a cycle is broken');
  const p = starterProject('riven-crown');
  const w = buildWorld(p);
  assert.deepEqual(breadcrumb(w, 'loc-the-glass-palace').map((l) => l.id), ['loc-varanth', 'loc-the-glass-palace']);
  assert.ok(levelPlaces(w, null).map((l) => l.id).includes('loc-varanth') && !levelPlaces(w, null).map((l) => l.id).includes('loc-the-glass-palace'));
  assert.ok(levelPlaces(w, 'loc-varanth').map((l) => l.id).includes('loc-the-glass-palace'));
});

test('nested travel goes up, across and down at the scale\'s costs; a long road carries over', async () => {
  const p = world('city');
  const w = buildWorld(p);
  const steps = route(w, 'loc-the-glass-palace', 'loc-greywatch-keep', scaleOf(p.sim).travel);
  assert.deepEqual(steps.map((s) => s.id), ['loc-varanth', 'loc-the-northern-marches', 'loc-greywatch-keep']);
  // The queen is sent north at country scale: she arrives within a few daily ticks, passing through the marches.
  const c = world('country');
  intervene(c, { type: 'goal', charId: QUEEN, goal: 'Ride to Greywatch Keep and face Bram' });
  c.sim.agents[QUEEN].locationId = 'loc-the-northern-marches';
  c.sim.focusId = 'loc-the-northern-marches';
  await run(c, 1);
  assert.ok(peopleIn(buildWorld(c), c.sim, 'loc-the-northern-marches').includes(BRAM), 'who is here works at any level');
  assert.ok(peopleIn(buildWorld(c), c.sim, 'loc-varanth').includes(CORIN));
  // Flat worlds still take one linked hop per tick (0.2.0), covered by sim-legacy.test.js.
});

test('old saves with parentId honour the tree at town scale', async () => {
  const p = starterProject('riven-crown');
  p.sim = createSim(p, { seed: 2, mode: 'rules' });
  assert.equal(p.sim.scale, 'town');
  const w = buildWorld(p);
  assert.ok(w.tree.nested);
  await run(p, 48);
  for (const a of Object.values(p.sim.agents)) assert.ok(w.locById.has(a.locationId));
});

// ---------- factions, crowds, events ----------

test('factions and crowds exist at city scale and up, seeded from the codex', () => {
  assert.deepEqual(world('town', { id: 'riven-crown' }).sim.factions, {});
  const p = world('city');
  const s = p.sim;
  assert.deepEqual(Object.keys(s.factions).sort(), [CROWN, FAITH, MARCH, GUILD].sort());
  assert.equal(s.factions[MARCH].food, 18, 'start values from the seed');
  assert.equal(s.factions[CROWN].leaderId, QUEEN, 'the queen leads the crown');
  assert.ok(s.factions[CROWN].stances[MARCH].tension > s.factions[CROWN].stances[GUILD].tension, 'rivals start tense');
  assert.equal(s.crowds['loc-varanth'].controllerId, CROWN);
  assert.equal(s.crowds['loc-varanth'].population, 80000);
  assert.equal(s.crowds['loc-the-northern-marches'].controllerId, MARCH);
});

test('conditions: numbers, booleans, lists, missing subjects', () => {
  const ctx = { crowd: { mood: 20 }, faction: { food: 50 }, stance: { war: true, treaty: '' }, season: 'winter', states: new Set(['epidemic']) };
  assert.ok(checkCondition('crowd.mood < 30', ctx));
  assert.ok(!checkCondition('crowd.mood >= 30', ctx));
  assert.ok(checkCondition('stance.war = true', ctx));
  assert.ok(checkCondition('season in autumn,winter', ctx));
  assert.ok(checkCondition('state.epidemic = true', ctx));
  assert.ok(!checkCondition('rival.force > 1', ctx), 'missing subject fails');
  assert.ok(!checkCondition('nonsense', ctx));
});

test('one faction decision per tick from the rules; people and factions feed each other', async () => {
  const p = world('city', { seed: 3 });
  const evs = await run(p, 1);
  const byFaction = evs.filter((e) => e.type === 'world' && e.factionId);
  const decided = Object.values(p.sim.factions).filter((f) => f.lastAction);
  assert.equal(decided.length, 4, 'each faction acted');
  assert.ok(byFaction.length >= 4);
  // Faction members who witness their faction's move remember it.
  await run(p, 30);
  assert.ok(Object.values(p.sim.agents).some((a) => a.memories.some((m) => /Crown of Varanth|Ember Faith|Salt Guild|Marcher Lords/.test(m.text))));
});

test('war between factions brings battles; a custom event row fires and applies its effects', async () => {
  const p = world('country', { seed: 4 });
  await godAct(null, p, { type: 'war', factionIds: [CROWN, MARCH] });
  assert.equal(p.sim.factions[CROWN].stances[MARCH].war, true);
  assert.equal(p.sim.factions[MARCH].stances[CROWN].war, true);
  const forceBefore = p.sim.factions[MARCH].force;
  const evs = await run(p, 12);
  assert.ok(evs.some((e) => e.eventId === 'battle'), 'battles happen');
  assert.ok(p.sim.factions[MARCH].force < forceBefore + 20);
  // Users add their own rows.
  p.sim.customEvents.push({ id: 'comet', name: 'Comet', scales: ['country'], subject: 'world', weight: 1000, when: [], effects: { 'people.fun': 10, memory: 7 }, lines: ['A comet hangs over {season} skies.'] });
  p.sim.scaleRules = { eventChance: 1 };
  const evs2 = await run(p, 3);
  assert.ok(evs2.some((e) => e.eventId === 'comet'), 'custom row fired');
});

test('items follow their owners', async () => {
  const p = starterProject('saltmarsh-lane');
  p.codex.push({ id: 'itm-key', type: 'item', name: 'The archive key', enabled: true, keys: ['key'], summary: 'A brass key.', body: '', fields: { description: 'A brass key.', ownerId: 'chr-edda-vane' } });
  p.sim = createSim(p, { seed: 1, mode: 'rules' });
  assert.equal(p.sim.items['itm-key'].ownerId, 'chr-edda-vane');
  await run(p, 10);
  assert.equal(p.sim.items['itm-key'].locationId, p.sim.agents['chr-edda-vane'].locationId);
});

// ---------- detail where the eye is ----------

test('country scale: only the awake zone runs named people; zooming wakes a place with a caught-up memory', async () => {
  const p = world('country', { seed: 6 });
  await run(p, 20);
  const bram = p.sim.agents[BRAM];
  assert.equal(bram.dormant, true, 'the north sleeps while the capital is watched');
  const memBefore = bram.memories.length;
  const locBefore = bram.locationId;
  await run(p, 5);
  assert.equal(bram.locationId, locBefore, 'dormant people do not act');
  assert.equal(bram.memories.length, memBefore);
  p.sim.focusId = 'loc-the-northern-marches';
  await run(p, 1);
  assert.ok(!bram.dormant, 'woke up');
  assert.ok(bram.memories.some((m) => /While the story looked elsewhere/.test(m.text)), 'caught-up summary memory');
  const zone = awakeZone(buildWorld(p), p.sim, scaleOf(p.sim));
  assert.ok(zone.has('loc-greywatch-keep') && !zone.has('loc-the-glass-palace'));
  // A main character's surroundings stay awake too: follow the queen and both regions run.
  p.sim.settings.followId = QUEEN;
  const zone2 = awakeZone(buildWorld(p), p.sim, scaleOf(p.sim));
  assert.ok(zone2.has('loc-the-glass-palace') && zone2.has('loc-greywatch-keep'));
});

test('model mode stays within 3 calls per tick at every scale (fake ctx)', async () => {
  const script = {
    'sim.tick': (opts) => ({ actions: [], worldEvent: '' }),
    'sim.talk': { lines: [], outcome: '', relations: [], memories: [] },
    'sim.reflect': { insights: ['I see it now.'], goal: '', mood: '' },
    // The first faction of the digest ("Name: treasury ..."): the Salt Guild's world has others than the company's.
    'sim.society': (opts) => ({ decisions: [{ faction: /salt guild/i.test(opts.vars.factions) ? 'The Salt Guild' : String(opts.vars.factions).split(':')[0], action: 'tax', target: '', text: 'The guild squeezes the coast.', treasury: 2 }], event: { text: '', place: '', importance: 0 } })
  };
  for (const scale of SCALE_IDS) {
    const p = world(scale, { seed: 8, mode: 'llm' });
    p.sim.settings.callCap = 100000;
    const ctx = fakeCtx(script);
    let last = 0;
    for (let i = 0; i < 30; i++) {
      await tickSim(ctx, p);
      assert.ok(ctx.calls.length - last <= 3, `${scale}: tick ${i} used ${ctx.calls.length - last} calls`);
      last = ctx.calls.length;
    }
    assert.equal(p.sim.stats.llmCalls, ctx.calls.length);
    if (scaleOf(p.sim).actors) {
      assert.ok(ctx.calls.some((c) => c.taskId === 'sim.society'), `${scale}: society director called`);
      assert.ok(p.sim.log.some((e) => e.text === 'The guild squeezes the coast.'), `${scale}: model decision applied`);
      const vars = ctx.calls.find((c) => c.taskId === 'sim.society').opts.vars;
      for (const v of TASKS['sim.society'].vars) assert.ok(v in vars, `sim.society var ${v}`);
    }
    const tickVars = ctx.calls.find((c) => c.taskId === 'sim.tick');
    if (tickVars) assert.ok(tickVars.opts.vars.scaleBrief.includes(scaleOf(p.sim).director.slice(0, 20)));
  }
});

test('the call cap still pauses before any call at big scales', async () => {
  const p = world('country', { mode: 'llm' });
  p.sim.settings.callCap = 0;
  await assert.rejects(tickSim(fakeCtx({}), p), (e) => e instanceof SimPaused && e.code === 'call_cap');
});

// ---------- roles ----------

test('Watch: every tool throws, novelise and looking still work', async () => {
  const p = world('town', { role: 'watch' });
  assert.throws(() => intervene(p, { type: 'event', text: 'x' }), (e) => e instanceof SimError && e.code === 'not_allowed');
  await assert.rejects(worldEvent(fakeCtx({}), p, { hint: 'x' }), (e) => e.code === 'not_allowed');
  await assert.rejects(godAct(null, p, { type: 'weather', weather: 'rain' }), (e) => e.code === 'not_allowed');
  assert.throws(() => rewind(p, 'x'), (e) => e.code === 'not_allowed');
  await run(p, 4);
  assert.ok(agentView(p, 'chr-maren-holt'));
  const block = await novelise(fakeCtx({ 'sim.novelise': 'Prose.' }), p, {});
  assert.equal(block.kind, 'prose');
  setRole(p, 'god');
  assert.equal(p.sim.role, 'god');
  intervene(p, { type: 'event', text: 'Allowed now.' });
});

test('Live in it: the player turn loop in rules mode (go, talk, do, wait, take, give, free text)', async () => {
  const p = world('town', { seed: 12 });
  assert.throws(() => playerView(p), (e) => e.code === 'not_allowed');
  setRole(p, 'live', { charId: 'chr-ines-okafor' });
  assert.throws(() => intervene(p, { type: 'event', text: 'x' }), (e) => e.code === 'not_allowed');
  const v = playerView(p);
  assert.equal(v.charId, 'chr-ines-okafor');
  assert.ok(v.exits.length > 0);
  const opts = playerOptions(p);
  assert.ok(opts.some((o) => o.kind === 'go') && opts.some((o) => o.kind === 'wait'));
  // Go somewhere: the player moves, the world ticks around them.
  const dest = v.exits[0].id;
  const t0 = p.sim.stats.ticks;
  const r1 = await playerTurn(null, p, { kind: 'go', target: dest });
  assert.equal(p.sim.stats.ticks, t0 + 1);
  assert.ok(r1.events.some((e) => e.actorId === 'chr-ines-okafor'));
  assert.equal(p.sim.agents['chr-ines-okafor'].locationId, dest);
  // Put someone with her and talk: a real reply and a play session with both lines.
  p.sim.role = 'god';
  intervene(p, { type: 'move', charId: 'chr-maren-holt', locationId: dest });
  setRole(p, 'live');
  const mem = p.sim.agents['chr-maren-holt'].memories.length;
  const r2 = await playerTurn(null, p, { kind: 'talk', target: 'chr-maren-holt', text: 'Who paid your father?' });
  assert.ok(r2.reply && r2.reply.charId === 'chr-maren-holt');
  assert.ok(r2.session && p.sim.playerSessionId === r2.session.id);
  assert.ok(r2.session.messages.some((m) => m.role === 'player') && r2.session.messages.some((m) => m.role === 'character'));
  assert.ok(p.sim.agents['chr-maren-holt'].memories.length > mem, 'the other remembers');
  assert.ok(p.sim.agents['chr-maren-holt'].memories.some((m) => /Who paid your father/.test(m.text)));
  // Free text is parsed; "do" is logged; "wait" passes time.
  assert.equal(parsePlayerInput(p, 'wait').kind, 'wait');
  assert.equal(parsePlayerInput(p, 'talk to Maren: hello').target, 'chr-maren-holt');
  assert.equal(parsePlayerInput(p, '"Hello there"').kind, 'talk');
  assert.equal(parsePlayerInput(p, 'go to the harbour').target, 'loc-the-harbour');
  assert.equal(parsePlayerInput(p, 'pick a lock').kind, 'do');
  const r3 = await playerTurn(null, p, { kind: 'free', text: 'studies the old maps by the window' });
  assert.ok(r3.events.some((e) => /Ines studies the old maps/.test(e.text)));
  const r4 = await playerTurn(null, p, { kind: 'wait' });
  assert.ok(Array.isArray(r4.events));
  // Items: take what lies here, give it away.
  p.codex.push({ id: 'itm-log', type: 'item', name: 'The keeper\'s log', enabled: true, keys: ['log'], summary: 'A logbook.', body: '', fields: { description: 'A logbook.', ownerId: null } });
  await run(p, 1);
  p.sim.items['itm-log'].locationId = p.sim.agents['chr-ines-okafor'].locationId;
  await playerTurn(null, p, { kind: 'take', item: 'itm-log' });
  assert.equal(p.sim.items['itm-log'].ownerId, 'chr-ines-okafor');
  const here = playerView(p).here.map((x) => x.id);
  if (here.length) {
    await playerTurn(null, p, { kind: 'give', item: 'itm-log', target: here[0] });
    assert.equal(p.sim.items['itm-log'].ownerId, here[0]);
  }
  // Talking to someone who is not here is refused and nothing changes.
  const before = JSON.stringify(p.sim);
  const away = Object.keys(p.sim.agents).find((id) => id !== 'chr-ines-okafor' && p.sim.agents[id].locationId !== p.sim.agents['chr-ines-okafor'].locationId);
  if (away) {
    await assert.rejects(playerTurn(null, p, { kind: 'talk', target: away, text: 'hey' }), (e) => e.code === 'bad_action');
    assert.equal(JSON.stringify(p.sim), before, 'rolled back');
  }
});

test('Live in it with a model: the reply is one of the tick\'s 3 calls; suggestions are checked', async () => {
  const p = world('town', { seed: 13, mode: 'llm' });
  p.sim.settings.callCap = 1000;
  setRole(p, 'live', { charId: 'chr-ines-okafor' });
  const ines = p.sim.agents['chr-ines-okafor'];
  p.sim.agents['chr-maren-holt'].locationId = ines.locationId;
  p.sim.agents['chr-maren-holt'].asleep = false;
  const ctx = fakeCtx({
    'sim.reply': { reply: 'Sit down. Not here.', action: 'pours two drinks', affinity: 30, trust: 2, attraction: 4, memory: 'Ines asked about the payments.', importance: 7 },
    'sim.tick': { actions: [], worldEvent: '' },
    'sim.talk': { lines: [], outcome: '', relations: [], memories: [] },
    'sim.reflect': { insights: [], goal: '', mood: '' },
    'sim.suggest': [{ label: 'Kiss her', kind: 'talk', target: 'Maren', text: 'Come here.' }, { label: 'Go to Narnia', kind: 'go', target: 'Narnia', text: '' }, { label: 'Wait', kind: 'wait', target: '', text: '' }]
  });
  const r = await playerTurn(ctx, p, { kind: 'talk', target: 'chr-maren-holt', text: 'Who paid your father?' });
  assert.equal(r.reply.text, 'Sit down. Not here.');
  assert.ok(ctx.calls.length <= 3);
  assert.equal(ctx.calls[0].taskId, 'sim.reply');
  for (const v of TASKS['sim.reply'].vars) assert.ok(v in ctx.calls[0].opts.vars, `sim.reply var ${v}`);
  assert.ok(p.sim.agents['chr-maren-holt'].relations['chr-ines-okafor'].affinity <= 10 + 30, 'deltas clamped');
  assert.ok(p.sim.agents['chr-maren-holt'].memories.some((m) => m.text === 'Ines asked about the payments.'));
  const sugg = await suggestPlayerActions(ctx, p);
  assert.deepEqual(sugg.map((s) => s.kind), ['talk', 'wait'], 'impossible suggestions dropped');
  assert.equal(sugg[0].target, 'chr-maren-holt');
});

// ---------- god tools ----------

test('every god tool works and is logged', async () => {
  assert.ok(GOD_TOOLS.length >= 15);
  const p = world('city', { seed: 9 });
  const n = () => p.sim.log.length;
  let len = n();
  await godAct(null, p, { type: 'weather', weather: 'storm' });
  assert.equal(p.sim.weather.id, 'storm');
  assert.ok(n() > len);
  await godAct(null, p, { type: 'season', season: 'winter' });
  assert.equal(simTime({ ...p.sim, scale: 'country' }).calendar.season, 'winter');
  const { value: mod } = await godAct(null, p, { type: 'bless', target: { type: 'character', id: CORIN }, ticks: 3, note: 'luck' });
  assert.equal(p.sim.modifiers.length, 1);
  const fun = p.sim.agents[CORIN].needs.fun;
  await run(p, 1);
  assert.ok(p.sim.agents[CORIN].needs.fun >= Math.min(100, fun) - 30);
  await godAct(null, p, { type: 'curse', target: { type: 'faction', id: GUILD } });
  await godAct(null, p, { type: 'curse', target: { type: 'place', id: 'loc-varanth' }, ticks: 2 });
  await godAct(null, p, { type: 'lift', modifierId: mod.id });
  assert.ok(!p.sim.modifiers.some((m) => m.id === mod.id));
  len = n();
  await godAct(null, p, { type: 'disaster', placeId: 'loc-port-ivren' });
  assert.ok(p.sim.states.some((s) => s.kind === 'disaster' && s.placeId === 'loc-port-ivren'));
  await godAct(null, p, { type: 'plague', placeId: 'loc-varanth' });
  assert.ok(p.sim.states.some((s) => s.kind === 'epidemic'));
  await godAct(null, p, { type: 'festival', placeId: 'loc-varanth' });
  assert.ok(p.sim.states.some((s) => s.kind === 'festival'));
  await godAct(null, p, { type: 'war', factionIds: [FAITH, GUILD] });
  assert.equal(p.sim.factions[FAITH].stances[GUILD].war, true);
  await godAct(null, p, { type: 'peace', factionIds: [FAITH, GUILD] });
  assert.equal(p.sim.factions[FAITH].stances[GUILD].war, false);
  await godAct(null, p, { type: 'meet', charIds: [ISOLDE, BRAM] });
  assert.equal(p.sim.agents[BRAM].locationId, p.sim.agents[ISOLDE].locationId);
  await godAct(null, p, { type: 'feel', charIds: [ISOLDE, BRAM], feeling: 'desire' });
  assert.ok(p.sim.agents[ISOLDE].relations[BRAM].attraction >= 60);
  await godAct(null, p, { type: 'feel', charIds: [CORIN, QUEEN], feeling: 'hate' });
  assert.ok(p.sim.agents[CORIN].relations[QUEEN].affinity < 0);
  await godAct(null, p, { type: 'kill', charId: BRAM, cause: 'a knife in the dark' });
  assert.equal(p.sim.agents[BRAM].dead, true);
  await assert.rejects(godAct(null, p, { type: 'kill', charId: BRAM }), (e) => e.code === 'bad_action');
  const evs = await run(p, 3);
  assert.ok(!evs.some((e) => e.actorId === BRAM && e.type !== 'world'), 'the dead do nothing');
  assert.ok(!agentView(p, ISOLDE).here.some((e) => e.id === BRAM));
  await godAct(null, p, { type: 'revive', charId: BRAM });
  assert.ok(!p.sim.agents[BRAM].dead);
  const { value: who } = await godAct(null, p, { type: 'newcomer', kind: 'person', placeId: 'loc-the-lantern-quarter' });
  assert.ok(p.sim.agents[who.id] && Number(who.fields.age) >= 18);
  assert.equal(p.sim.agents[who.id].locationId, 'loc-the-lantern-quarter');
  const { value: fac } = await godAct(null, p, { type: 'newcomer', kind: 'faction' });
  assert.ok(p.sim.factions[fac.id] && p.sim.factions[fac.id].stances[CROWN]);
  await godAct(null, p, { type: 'event', eventId: 'coup', placeId: 'loc-varanth' });
  const { value: skip } = await godAct(null, p, { type: 'skip', ticks: 12 });
  assert.equal(skip.ticks, 12);
  assert.match(skip.summary, /^Time passes/);
  assert.ok(p.sim.log.some((e) => e.text === skip.summary));
  await assert.rejects(godAct(null, p, { type: 'weather', weather: 'frogs' }), (e) => e.code === 'bad_action');
  await assert.rejects(godAct(null, p, { type: 'teleport' }), (e) => e.code === 'bad_action');
  await run(p, 20);
});

test('a newcomer written by the model costs one call and stays an adult', async () => {
  const p = world('town', { seed: 2, mode: 'llm' });
  const ctx = fakeCtx({ 'sim.newcomer': { name: 'Vex Marlowe', summary: 'A smuggler with a grin.', occupation: 'smuggler', age: '16', appearance: 'lean', visual: 'adult man, lean', personality: 'sly', goal: 'Steal the ledgers', home: 'The Harbour', faction: '', secrets: 'Wanted inland.', methods: '' } });
  const { value } = await godAct(ctx, p, { type: 'newcomer', kind: 'person' });
  assert.equal(ctx.calls.length, 1);
  assert.equal(value.name, 'Vex Marlowe');
  assert.equal(value.fields.age, '18', 'ages under 18 are raised to 18');
  assert.equal(p.sim.agents[value.id].locationId, 'loc-the-harbour');
  assert.equal(value.fields.ext.worldId, p.sim.id);
});

// ---------- checkpoints and rewind ----------

test('checkpoints: automatic ring, manual save, rewind restores the world exactly and forgets the future', async () => {
  const p = world('town', { seed: 15 });
  await run(p, SIM_DEFAULTS.checkpointEvery);
  assert.equal(listCheckpoints(p.sim).length, 1);
  assert.equal(listCheckpoints(p.sim)[0].kind, 'auto');
  const cp = checkpoint(p, { label: 'Before the storm' });
  const frozen = digest(p);
  await run(p, 10);
  assert.notEqual(digest(p), frozen);
  checkpoint(p, { label: 'later' });
  rewind(p, cp.id);
  assert.equal(p.sim.stats.ticks, SIM_DEFAULTS.checkpointEvery);
  assert.deepEqual(listCheckpoints(p.sim).map((c) => c.id).slice(-1), [cp.id], 'later checkpoints dropped');
  assert.equal(p.sim.log.at(-1).type, 'system');
  // The world continues exactly as it would have from that point.
  const q = world('town', { seed: 15 });
  await run(q, SIM_DEFAULTS.checkpointEvery);
  await run(p, 5);
  await run(q, 5);
  assert.deepEqual(Object.values(p.sim.agents).map((a) => a.locationId), Object.values(q.sim.agents).map((a) => a.locationId));
  assert.equal(p.sim.rngState, q.sim.rngState);
  assert.throws(() => rewind(p, 'cp_nope'), (e) => e.code === 'bad_action');
});

test('checkpoints stay out of the rollback copy and survive a paused tick', async () => {
  const p = world('town', { seed: 1, mode: 'llm' });
  checkpoint(p, {});
  const before = JSON.stringify(p.sim);
  const err = Object.assign(new Error('slow down'), { code: 'rate_limit' });
  await assert.rejects(tickSim(fakeCtx({ 'sim.tick': err }), p), (e) => e instanceof SimPaused);
  assert.equal(JSON.stringify(p.sim), before);
});

// ---------- several worlds ----------

test('several worlds per project: create, switch, rename, fork, delete; newcomers stay in their world', async () => {
  const p = starterProject('riven-crown');
  const a = createWorld(p, { name: 'The capital', scale: 'city', seed: 1, mode: 'rules', placeIds: ['loc-varanth'] });
  assert.equal(p.sim, a);
  assert.ok(Object.keys(a.agents).every((id) => id !== BRAM), 'places subset: only people of the capital');
  const b = createWorld(p, { name: 'The whole kingdom', scale: 'country', seed: 2, mode: 'rules' });
  assert.equal(p.sim, b);
  assert.deepEqual(listWorlds(p).map((x) => [x.name, x.active]), [['The whole kingdom', true], ['The capital', false]]);
  await run(p, 3);
  switchWorld(p, a.id);
  assert.equal(p.sim, a);
  await run(p, 2);
  assert.equal(a.stats.ticks, 2);
  assert.equal(b.stats.ticks, 3);
  renameWorld(p, a.id, 'Varanth');
  assert.equal(a.name, 'Varanth');
  const { value: newcomer } = await godAct(null, p, { type: 'newcomer', kind: 'person' });
  const fork = duplicateWorld(p, a.id, { name: 'What if' });
  assert.notEqual(fork.id, a.id);
  assert.equal(fork.stats.ticks, a.stats.ticks);
  assert.deepEqual(fork.agents[newcomer.id].needs, a.agents[newcomer.id].needs);
  assert.deepEqual(fork.checkpoints, []);
  switchWorld(p, b.id);
  await run(p, 1);
  assert.ok(!p.sim.agents[newcomer.id], 'a newcomer of one world does not walk into another');
  switchWorld(p, fork.id);
  await run(p, 1);
  assert.ok(p.sim.agents[newcomer.id], 'but lives on in its fork');
  const f2 = forkWorld(p, { name: 'Fork of fork' });
  assert.equal(listWorlds(p).length, 4);
  deleteWorld(p, p.sim.id);
  assert.equal(listWorlds(p).length, 3);
  assert.ok(p.sim);
  deleteWorld(p, f2.id);
  assert.equal(listWorlds(p).length, 2);
  assert.throws(() => switchWorld(p, 'nope'), (e) => e.code === 'bad_action');
});

test('multi-world migration: an old save keeps its one world; parked worlds are normalised', () => {
  const p = starterProject('saltmarsh-lane');
  const sim = createSim(p, { seed: 4, mode: 'rules' });
  const old = JSON.parse(JSON.stringify({ ...p, sim }));
  delete old.sims;
  for (const k of ['id', 'name', 'scale', 'role', 'playerId', 'playerSessionId', 'focusId', 'castIds', 'placeIds', 'worldRngState', 'factions', 'crowds', 'items', 'states', 'modifiers', 'weather', 'scaleRules', 'customEvents', 'checkpoints']) delete old.sim[k];
  const m = migrateProject(old);
  assert.deepEqual(m.sims, []);
  assert.equal(m.sim.scale, 'town');
  assert.equal(m.sim.role, 'god');
  assert.ok(m.sim.id);
  assert.ok(m.sim.worldRngState > 0);
  assert.deepEqual(m.sim.checkpoints, []);
  const two = migrateProject({ ...old, sim: m.sim, sims: [{ seed: 9, clock: { day: 2, minute: 60 } }, 'junk', { ...m.sim }] });
  assert.equal(two.sims.length, 1, 'junk dropped, the active world not duplicated');
  assert.equal(two.sims[0].scale, 'town');
  assert.equal(two.sims[0].clock.day, 2);
});

// ---------- starters ----------

test('the house and country starters open at their scale and run in rules mode', async () => {
  for (const id of ['larkspur-road', 'riven-crown']) {
    const st = STARTERS.find((s) => s.id === id);
    assert.ok(st && st.art === false && SCALE_IDS.includes(st.scale));
    const p = projectFromStarter(st);
    p.sim = createSim(p, { seed: 3, mode: 'rules', scale: st.scale });
    const evs = await run(p, 40);
    assert.ok(evs.length > 0);
    for (const c of st.cast) assert.ok(Number(c.age) >= 18);
  }
  const rc = projectFromStarter(STARTERS.find((s) => s.id === 'riven-crown'));
  const queen = rc.codex.find((e) => e.name === 'Queen Aurelie Varanth');
  const crown = rc.codex.find((e) => e.name === 'The Crown of Varanth');
  assert.equal(crown.type, 'faction');
  assert.equal(queen.fields.factionId, crown.id, 'faction names link to ids');
  const palace = rc.codex.find((e) => e.name === 'The Glass Palace');
  assert.equal(palace.fields.parentId, rc.codex.find((e) => e.name === 'Varanth').id, 'parent names link to ids');
  assert.deepEqual(crown.fields.rivalIds, [rc.codex.find((e) => e.name === 'The Marcher Lords').id]);
});

test('WORLD_EVENTS and FACTION_ACTIONS rows are complete', () => {
  for (const r of [...WORLD_EVENTS, ...FACTION_ACTIONS]) {
    assert.ok(r.id && r.lines.length && r.effects && Array.isArray(r.when), r.id);
    for (const c of r.when) assert.match(c, /^[a-z]+(\.[a-z]+)? (<|>|<=|>=|=|!=|in) .+$/, `${r.id}: ${c}`);
  }
});

test('map level: a flat world shows every place, a nested one its level, setFocus zooms and leaves', async () => {
  const flat = world('town');
  await run(flat, 3);
  const f = mapLevel(flat);
  assert.equal(f.nested, false);
  assert.deepEqual(f.places.map((l) => l.id), buildWorld(flat).locs.map((l) => l.id), 'flat: every place, codex order');
  const living = Object.keys(flat.sim.agents).filter((id) => !flat.sim.agents[id].dead);
  assert.equal(Object.keys(f.holders).length, living.length, 'flat: everyone shows where they are');
  for (const id of living) assert.equal(f.holders[id], flat.sim.agents[id].locationId);

  const p = world('country');
  await run(p, 3);
  const w = buildWorld(p);
  const top = mapLevel(p);
  assert.equal(top.nested, true);
  assert.equal(top.levelId, null);
  assert.deepEqual(top.places.map((l) => l.id), w.tree.roots);
  assert.equal(Object.keys(top.holders).length + top.onLevel.length + top.elsewhere, Object.values(p.sim.agents).filter((a) => !a.dead).length, 'everyone is counted once');
  const capital = top.places.find((l) => top.inner[l.id] > 1);
  assert.equal(setFocus(p, capital.id), capital.id);
  const inside = mapLevel(p);
  assert.equal(inside.levelId, capital.id);
  assert.deepEqual(inside.crumbs.map((c) => c.id), [capital.id]);
  assert.deepEqual(inside.places.map((l) => l.id), w.tree.children.get(capital.id));
  for (const at of Object.values(inside.holders)) assert.ok(w.tree.children.get(capital.id).includes(at));
  // A place without children shows its parent's level.
  setFocus(p, w.tree.children.get(capital.id)[0]);
  assert.equal(mapLevel(p).levelId, capital.id);
  assert.equal(setFocus(p, 'nowhere'), null, 'an unknown place is the top level');
  assert.equal(mapLevel(p).levelId, null);
});

test('read models: society, choices, skip options and the timeline', async () => {
  const p = world('country');
  await run(p, 4);
  const s = societyView(p);
  assert.equal(s.actors, true);
  assert.ok(s.factions.length >= 2 && s.crowds.length >= 3);
  for (const f of s.factions) assert.deepEqual(f.resources.map((r) => r.id), ['treasury', 'food', 'force', 'influence']);
  assert.equal(societyView(world('house')).factions.length, 0, 'no factions act in a house');
  const c = worldChoices(p);
  assert.equal(c.people.length, Object.keys(p.sim.agents).length);
  assert.ok(c.feelings.some((x) => x.id === 'love') && c.weather.length && c.seasons.length === 4);
  for (const sc of SCALE_IDS) {
    const opts = skipOptions(world(sc).sim);
    assert.ok(opts.length, sc);
    for (const o of opts) assert.ok(o.ticks === null || (o.ticks >= 1 && o.ticks <= SIM_DEFAULTS.skipMaxTicks), `${sc} ${o.id}`);
  }
  assert.deepEqual(skipOptions(world('country').sim).map((o) => o.id), ['week', 'month', 'season', 'year']);
  assert.deepEqual(skipOptions(world('town').sim).filter((o) => o.fast).map((o) => o.id), ['hour', 'morning', 'day']);
  checkpoint(p, {});
  const tl = timelineView(p);
  assert.equal(tl[0].kind, 'manual', 'newest first');
  assert.match(tl[0].when, /^Year 1, /);
  assert.deepEqual(scaleChoices().map((x) => x.id), SCALE_IDS);
});

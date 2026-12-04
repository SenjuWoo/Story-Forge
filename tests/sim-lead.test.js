// Living world 0.4.0: the leader role ("lead"): CEO, Mayor, Ruler, Sovereign, Head of the house.
// Directives at every scale, opinions and approval, free words with and without a model, the
// leader's standing through checkpoints and saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, tickSim, SimError, leadTitle } from '../app/js/core/sim.js';
import { buildWorld } from '../app/js/core/sim-world.js';
import { setRole } from '../app/js/core/sim-player.js';
import { checkpoint, rewind, godAct, timeSkip } from '../app/js/core/sim-god.js';
import { roleChoices } from '../app/js/core/sim-view.js';
import { leadOptions, leadAct, interpretDirective, leadView, requireLead, LEAD_IDS } from '../app/js/core/sim-lead.js';
import { migrateProject } from '../app/js/core/schema.js';
import { LEAD, LEAD_DIRECTIVES, LEAD_KEYWORDS, LEAD_TITLES, SIM_ROLES, TASKS } from '../app/js/data/index.js';
import { starterProject, fakeCtx } from './fixtures/world-project.js';

const STARTER = { house: 'larkspur-road', town: 'saltmarsh-lane', company: 'glasshouse', city: 'riven-crown', country: 'riven-crown', world: 'riven-crown' };

function world(scale, { seed = 5, mode = 'rules', role = 'lead' } = {}) {
  const p = starterProject(STARTER[scale]);
  p.sim = createSim(p, { seed, mode, scale, role });
  return p;
}

/** Everything a directive can move: the company, approval, opinions, the leader's record, factions, crowds, people. */
function state(p) {
  const s = p.sim;
  return JSON.stringify({
    company: s.company || null, approval: s.lead.approval, opinions: s.lead.opinions, goal: s.lead.goal, council: s.lead.council,
    factions: s.factions, crowds: s.crowds, states: s.states, gone: s.goneIds || [], people: Object.keys(s.agents).length
  });
}

function orderFor(o) {
  return {
    id: o.id,
    targetId: o.choices && o.choices.length ? o.choices[o.choices.length - 1].id : undefined,
    option: o.options ? o.options[0].id : undefined,
    text: o.text ? 'From now on, results or the door.' : undefined
  };
}

test('the role: data, titles, the switch names the leader for the scale', () => {
  assert.ok(SIM_ROLES.some((r) => r.id === 'lead'));
  assert.deepEqual(Object.keys(LEAD_TITLES).sort(), ['city', 'company', 'country', 'house', 'town', 'world']);
  assert.equal(leadTitle('company'), 'CEO');
  assert.equal(leadTitle('town'), 'Mayor');
  assert.equal(leadTitle('country'), 'Ruler');
  assert.equal(leadTitle('world'), 'Sovereign');
  assert.equal(leadTitle('house'), 'Head of the house');
  assert.equal(roleChoices('country').find((r) => r.id === 'lead').name, 'Ruler');
  // Every directive row is well formed; every keyword row names a directive.
  for (const r of LEAD_DIRECTIVES) {
    assert.ok(r.id && Array.isArray(r.scales) && r.scales.length && r.hint, r.id);
    assert.ok(r.name || r.names, `${r.id}: name`);
  }
  for (const k of LEAD_KEYWORDS) assert.ok(LEAD_IDS.includes(k.id) && k.words.length, k.id);
  assert.ok(TASKS['sim.directive'] && TASKS['sim.directive'].kind === 'json');
});

test('setRole and createSim give the leader a standing at every scale', () => {
  for (const scale of Object.keys(STARTER)) {
    const p = world(scale, { role: 'watch' });
    assert.ok(!p.sim.lead, `${scale}: no standing before leading`);
    setRole(p, 'lead');
    assert.equal(p.sim.role, 'lead');
    assert.equal(p.sim.lead.approval, LEAD.startApproval);
    assert.ok(p.sim.log.at(-1).text.startsWith(LEAD_TITLES[scale]), `${scale}: the switch is logged with the title`);
    const q = world(scale);
    assert.equal(q.sim.role, 'lead');
    assert.ok(q.sim.lead, `${scale}: createSim with role lead`);
    assert.ok(leadOptions(q).length >= 4, `${scale}: directives`);
  }
});

test('orders need the leader role', async () => {
  const p = world('company', { role: 'watch' });
  assert.throws(() => requireLead(p.sim), SimError);
  await assert.rejects(leadAct(null, p, { id: 'bonus' }), (e) => e instanceof SimError && e.code === 'not_allowed');
});

test('company: every directive applies and shows in the metrics, opinions or approval', async () => {
  const ids = leadOptions(world('company')).map((o) => o.id);
  for (const want of ['hire', 'fire', 'promote', 'budget', 'crunch', 'dayoff', 'launch', 'raise', 'cutcosts', 'layoffs', 'bonus', 'sue', 'acquire', 'investigate', 'announce', 'goal', 'meet']) {
    assert.ok(ids.includes(want), `company offers ${want}`);
  }
  for (const id of ids) {
    const p = world('company');
    for (let i = 0; i < 3; i++) await tickSim(null, p);
    const o = leadOptions(p).find((x) => x.id === id);
    const before = state(p);
    const logBefore = p.sim.log.length;
    const res = await leadAct(null, p, orderFor(o));
    assert.equal(res.value.id, id);
    assert.equal(res.value.via, 'button');
    assert.ok(res.value.line.length > 10, `${id}: a line`);
    assert.notEqual(state(p), before, `${id}: something changed`);
    assert.ok(p.sim.log.length > logBefore && res.events.length, `${id}: logged`);
    assert.equal(p.sim.lead.last.id, id);
    assert.ok(p.sim.lead.history.length >= 1);
    assert.ok(p.sim.lead.approval >= 0 && p.sim.lead.approval <= 100);
  }
});

test('company: the big levers move the dashboard the right way', async () => {
  const act = async (id, extra = {}) => {
    const p = world('company');
    const before = { ...p.sim.company, approval: p.sim.lead.approval };
    const o = leadOptions(p).find((x) => x.id === id);
    await leadAct(null, p, { ...orderFor(o), ...extra });
    return { p, before, c: p.sim.company };
  };
  let r = await act('bonus');
  assert.ok(r.c.cash < r.before.cash && r.c.morale > r.before.morale && r.p.sim.lead.approval > r.before.approval, 'bonus: cash for morale');
  r = await act('layoffs');
  assert.ok(r.c.burn < r.before.burn && r.c.morale < r.before.morale && r.p.sim.lead.approval < r.before.approval, 'layoffs: burn down, morale and approval down');
  r = await act('raise');
  assert.ok(r.c.cash > r.before.cash, 'raise: cash in');
  r = await act('budget', { option: 'up' });
  const fid = leadOptions(r.p).find((x) => x.id === 'budget').choices.at(-1).id;
  assert.ok(r.p.sim.factions[fid].treasury > 0);
  // Firing someone takes them out of the world and their friends remember.
  const p = world('company');
  const theo = 'chr-theo-park';
  const dana = 'chr-dana-okafor';
  await leadAct(null, p, { id: 'fire', targetId: theo });
  assert.ok(p.sim.goneIds.includes(theo) && p.sim.agents[theo].gone === 'fired');
  assert.ok(!buildWorld(p, p.sim).charById.has(theo), 'fired people leave the world');
  assert.ok(p.sim.lead.opinions[dana] < 0, 'his mentor resents it');
  assert.ok(p.sim.agents[dana].memories.some((m) => /fire/i.test(m.text)), 'and remembers it');
  for (let i = 0; i < 5; i++) await tickSim(null, p);
  // Hiring brings a new adult into a department.
  const n = Object.keys(p.sim.agents).length;
  const eng = leadOptions(p).find((x) => x.id === 'hire').choices.find((c) => /engineering/i.test(c.name));
  const hired = await leadAct(null, p, { id: 'hire', targetId: eng.id });
  assert.equal(Object.keys(p.sim.agents).length, n + 1);
  const entry = p.codex.find((e) => e.id === hired.value.extra.personId);
  assert.ok(Number(entry.fields.age) >= 18 && entry.fields.factionId === eng.id);
  for (let i = 0; i < 5; i++) await tickSim(null, p);
});

test('free words without a model map to the nearest directive', async () => {
  const p = world('company');
  const cases = [
    ['Fire Theo Park, today.', 'fire', 'chr-theo-park'],
    ['Give everyone a bonus', 'bonus', null],
    ['Cut the budget for Engineering', 'budget', 'fac-engineering', 'down'],
    ['Sue Paragon Labs into the ground', 'sue', 'fac-paragon-labs'],
    ['Sue Northgate', 'sue', 'fac-northgate-ventures'],
    ['Cut the budget for Sales and Operations', 'budget', 'fac-sales-and-operations', 'down'],
    ['Give product and design more money', 'budget', 'fac-product-and-design', 'up'],
    ['Sue them all', 'announce', null],
    ['Lay off a third of the staff', 'layoffs', null],
    ['Everyone stays late until it ships', 'crunch', null],
    ['Promote Jun Sato', 'promote', 'chr-jun-sato'],
    ['We are the best company in the world and do not forget it', 'announce', null]
  ];
  for (const [text, id, target, option] of cases) {
    const d = interpretDirective(p, text);
    assert.equal(d.id, id, text);
    if (target) assert.equal(d.targetId, target, text);
    if (option) assert.equal(d.option, option, text);
  }
  // In rules mode leadAct uses the same mapping and applies it.
  const res = await leadAct(null, p, 'Give everyone a bonus, they earned it');
  assert.equal(res.value.via, 'rules');
  assert.equal(res.value.id, 'bonus');
  const ann = await leadAct(null, p, { text: 'No more meetings on Fridays.' });
  assert.equal(ann.value.id, 'announce');
  assert.match(ann.value.line, /No more meetings on Fridays/);
  await assert.rejects(leadAct(null, p, { text: '   ' }), SimError);
});

test('free words with a model: one sim.directive call, its pick and its line; a bad answer falls back', async () => {
  const p = world('company', { mode: 'llm' });
  const ctx = fakeCtx({ 'sim.directive': { directive: 'fire', target: 'Marcus', option: '', text: '', line: 'Marcus learns he is fired from a sticky note on his monitor.', approval: 2, morale: 1 } });
  const res = await leadAct(ctx, p, 'Get rid of the COO, quietly');
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].taskId, 'sim.directive');
  for (const v of TASKS['sim.directive'].vars) assert.ok(v in ctx.calls[0].opts.vars, `var ${v}`);
  assert.equal(res.value.via, 'model');
  assert.equal(res.value.id, 'fire');
  assert.equal(res.value.targetId, 'chr-marcus-hale');
  assert.match(res.value.line, /sticky note/);
  assert.ok(p.sim.goneIds.includes('chr-marcus-hale'));
  // Nonsense from the model: the keyword rules decide.
  const q = world('company', { mode: 'llm' });
  const bad = fakeCtx({ 'sim.directive': { directive: 'teleport', target: '', option: '', text: '', line: '', approval: 0, morale: 0 } });
  const r2 = await leadAct(bad, q, 'Give everyone a bonus');
  assert.equal(r2.value.via, 'rules');
  assert.equal(r2.value.id, 'bonus');
  // Buttons never call the model.
  const none = fakeCtx({});
  await leadAct(none, q, { id: 'dayoff' });
  assert.equal(none.calls.length, 0);
});

test('town, country, house: the leader governs with the scale\'s own directives', async () => {
  const town = world('town');
  const tIds = leadOptions(town).map((o) => o.id);
  for (const id of ['taxup', 'taxdown', 'build', 'police', 'festival', 'appoint', 'announce']) assert.ok(tIds.includes(id), `town ${id}`);
  assert.ok(!tIds.includes('layoffs') && !tIds.includes('raise'), 'no company levers in a town');
  for (const id of tIds) {
    const p = world('town');
    const o = leadOptions(p).find((x) => x.id === id);
    const before = state(p);
    await leadAct(null, p, orderFor(o));
    assert.notEqual(state(p), before, `town ${id}`);
  }
  const land = world('country');
  const cIds = leadOptions(land).map((o) => o.id);
  for (const id of ['taxup', 'fund', 'policy', 'war', 'investigate']) assert.ok(cIds.includes(id), `country ${id}`);
  assert.equal(leadView(land).title, 'Ruler');
  assert.ok(!cIds.includes('peace'), 'no peace without a war');
  const target = leadOptions(land).find((x) => x.id === 'war').choices[0].id;
  await leadAct(null, land, { id: 'war', targetId: target });
  const peace = leadOptions(land).find((x) => x.id === 'peace');
  assert.ok(peace && peace.choices.some((c) => c.id === target), 'peace once at war');
  await leadAct(null, land, { id: 'peace', targetId: target });
  const house = world('house');
  const hIds = leadOptions(house).map((o) => o.id);
  for (const id of ['chores', 'rent', 'guest', 'meeting', 'fire', 'announce', 'meet']) assert.ok(hIds.includes(id), `house ${id}`);
  assert.equal(leadOptions(house).find((x) => x.id === 'fire').name, 'Kick out');
  for (const id of hIds) {
    const p = world('house');
    await leadAct(null, p, orderFor(leadOptions(p).find((x) => x.id === id)));
  }
  for (let i = 0; i < 10; i++) await tickSim(null, house);
});

test('approval drifts, crises strike when it collapses, the panel view reads it all', async () => {
  const p = world('company');
  p.sim.lead.approval = 5;
  for (const id of Object.keys(p.sim.agents)) p.sim.lead.opinions[id] = -80;
  let crises = 0;
  for (let i = 0; i < 200; i++) crises += (await tickSim(null, p)).filter((e) => e.eventId === 'lead-crisis').length;
  assert.ok(crises >= 1 && p.sim.lead.crises === crises, `crises ${crises}`);
  const v = leadView(p);
  assert.equal(v.title, 'CEO');
  assert.ok(v.leading && typeof v.approval === 'number' && [-1, 0, 1].includes(v.trend));
  assert.ok(v.critics.length >= 1 && v.company && v.company.metrics.length === 7);
  // Watching or playing god, the standing stays as it was.
  setRole(p, 'watch');
  const a = p.sim.lead.approval;
  for (let i = 0; i < 10; i++) await tickSim(null, p);
  assert.equal(p.sim.lead.approval, a);
});

test('the leader may skip ahead; god tools still need "Play god"', async () => {
  const p = world('company');
  const res = await timeSkip(p, { ticks: 6 });
  assert.equal(res.ticks, 6);
  await assert.rejects(Promise.resolve().then(() => godAct(null, p, { tool: 'weather', weather: 'storm' })), SimError);
});

test('checkpoints and rewind restore approval, the company and people who were fired', async () => {
  const p = world('company');
  for (let i = 0; i < 5; i++) await tickSim(null, p);
  const cp = checkpoint(p);
  const saved = JSON.parse(JSON.stringify({ lead: p.sim.lead, company: p.sim.company }));
  await leadAct(null, p, { id: 'fire', targetId: 'chr-sasha-petrov' });
  await leadAct(null, p, { id: 'layoffs' });
  assert.notDeepEqual(p.sim.company, saved.company);
  setRole(p, 'god');
  rewind(p, cp.id);
  assert.deepEqual(p.sim.company, saved.company);
  assert.deepEqual(p.sim.lead, saved.lead);
  assert.ok(buildWorld(p, p.sim).charById.has('chr-sasha-petrov'), 'she is back');
});

test('old saves: no lead, no company, same world; a lead save round-trips', async () => {
  const p = world('city', { role: 'watch' });
  const q = world('city', { role: 'watch' });
  for (let i = 0; i < 30; i++) { await tickSim(null, p); await tickSim(null, q); }
  assert.ok(!('lead' in p.sim) && !('company' in p.sim));
  assert.deepEqual(p.sim.clock, q.sim.clock);
  assert.deepEqual(p.sim.log.map((e) => e.text), q.sim.log.map((e) => e.text));
  const saved = JSON.parse(JSON.stringify(p));
  assert.deepEqual(migrateProject(JSON.parse(JSON.stringify(saved))).sim, saved.sim);
  const l = world('company');
  await leadAct(null, l, { id: 'bonus' });
  const back = migrateProject(JSON.parse(JSON.stringify(l)));
  assert.deepEqual(back.sim.lead, l.sim.lead);
  assert.equal(back.sim.role, 'lead');
});

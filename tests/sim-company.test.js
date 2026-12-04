// Living world 0.4.0: the company scale. The Glasshouse starter, the company block (cash, revenue,
// burn, morale, reputation, product, valuation), its events and faction rows, checkpoints, and
// old saves that never had a company.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, tickSim, companyView, runwayMonths, money, scaleOf, SCALE_IDS } from '../app/js/core/sim.js';
import { buildWorld } from '../app/js/core/sim-world.js';
import { checkpoint, rewind } from '../app/js/core/sim-god.js';
import { setRole } from '../app/js/core/sim-player.js';
import { societyView, roleChoices } from '../app/js/core/sim-view.js';
import { factionRows } from '../app/js/core/sim-society.js';
import { migrateProject } from '../app/js/core/schema.js';
import { projectFromStarter } from '../app/js/core/forge.js';
import { STARTERS, SCALES, COMPANY, COMPANY_EVENTS, WORLD_EVENTS } from '../app/js/data/index.js';
import { starterProject } from './fixtures/world-project.js';

const company = (opts = {}) => {
  const p = starterProject('glasshouse');
  p.sim = createSim(p, { seed: 11, mode: 'rules', scale: 'company', ...opts });
  return p;
};

test('the company scale is a preset between town and city', () => {
  assert.deepEqual(SCALE_IDS, ['house', 'town', 'company', 'city', 'country', 'world']);
  const s = SCALES.find((x) => x.id === 'company');
  assert.ok(s.company && s.actors && s.sleep && s.ticks.includes(60) && s.tickDefault === 60);
  assert.ok(s.director.length > 40 && s.resourceNames.treasury === 'Budget');
  // Company events run only at the company scale; the other scales keep their 0.3.0 rows.
  for (const r of COMPANY_EVENTS) assert.deepEqual(r.scales, ['company'], r.id);
  assert.ok(WORLD_EVENTS.filter((r) => r.scales && r.scales.includes('company')).length >= 15);
  const rows = factionRows(s).map((r) => r.id);
  assert.ok(rows.includes('sue') && rows.includes('poach') && !rows.includes('declare_war'), 'company rows only');
  assert.ok(!factionRows(SCALES.find((x) => x.id === 'city')).some((r) => r.id === 'poach'), 'no company rows in a city');
  assert.equal(roleChoices('company').find((r) => r.id === 'lead').name, 'CEO');
});

test('the Glasshouse starter: a company of adults with departments, a rival, investors and a crisis', () => {
  const st = STARTERS.find((s) => s.id === 'glasshouse');
  assert.ok(st && st.scale === 'company' && st.role === 'lead' && st.art === false);
  assert.ok(st.cast.length >= 6 && st.cast.length <= 10);
  const factions = st.lore.filter((l) => l.category === 'faction').map((l) => l.name);
  const departments = new Set(st.cast.map((c) => c.faction).filter(Boolean));
  assert.ok(departments.size >= 3, 'three departments with staff');
  const outside = factions.filter((f) => !departments.has(f));
  assert.ok(outside.includes('Paragon Labs') && outside.includes('Northgate Ventures'), 'a rival and investors');
  for (const c of st.cast) {
    assert.ok(Number(c.age) >= 18 && c.secrets.length > 20 && c.relations.length >= 2, c.name);
    assert.ok(departments.has(c.faction), `${c.name} works in a department`);
  }
  assert.ok(st.world.company && st.world.company.cash > 0 && st.world.company.productName);
  // The real forge path keeps the company numbers and the faction links.
  const p = projectFromStarter(st);
  assert.equal(p.world.company.productName, 'Spark 3.0');
  p.sim = createSim(p, { seed: 1, mode: 'rules', scale: st.scale, role: st.role });
  assert.equal(p.sim.role, 'lead');
  assert.equal(p.sim.company.name, 'Glasshouse');
  assert.equal(p.sim.company.cash, st.world.company.cash);
  const w = buildWorld(p, p.sim);
  assert.equal(w.chars.length, st.cast.length);
  assert.ok(w.chars.every((c) => c.fields.factionId), 'everyone has a department');
});

test('createSim: one call gives a ready company world; homes and the bar are not staff crowds', () => {
  const p = company({ role: 'lead' });
  const sim = p.sim;
  assert.equal(sim.scale, 'company');
  assert.equal(sim.role, 'lead');
  assert.ok(sim.lead && sim.lead.approval > 0);
  for (const k of COMPANY.keys) assert.ok(Number.isFinite(sim.company[k]), k);
  const w = buildWorld(p, sim);
  const crowdNames = Object.keys(sim.crowds).map((id) => w.locById.get(id).name);
  assert.ok(crowdNames.includes('The Bullpen') && crowdNames.includes('Glasshouse HQ'));
  assert.ok(!crowdNames.includes('Riverside Flats') && !crowdNames.includes('Marlowe Loft'), 'homes hold no staff');
  // The scale names its own resources.
  const s = societyView(p);
  assert.ok(s.factions.length >= 5);
  assert.equal(s.factions[0].resources.find((r) => r.id === 'treasury').label, 'Budget');
});

test('300 rules ticks: fast, varied, everything in range', async () => {
  const p = company();
  const seen = new Map();
  const t0 = performance.now();
  for (let i = 0; i < 300; i++) {
    for (const e of await tickSim(null, p)) if (e.eventId) seen.set(e.eventId, (seen.get(e.eventId) || 0) + 1);
  }
  const ms = performance.now() - t0;
  // A budget, not a benchmark: 1.5 s was seen on a busy CI runner; a blow-up is far beyond 4 s.
  assert.ok(ms < 4000, `300 ticks took ${Math.round(ms)} ms`);
  const companyIds = new Set(COMPANY_EVENTS.map((r) => r.id));
  const kinds = [...seen.keys()].filter((id) => companyIds.has(id));
  assert.ok(kinds.length >= 8, `varied company events: ${kinds.join(', ')}`);
  const c = p.sim.company;
  for (const k of ['morale', 'reputation', 'product']) assert.ok(c[k] >= 0 && c[k] <= 100, `${k} ${c[k]}`);
  for (const k of ['revenue', 'burn', 'valuation']) assert.ok(Number.isFinite(c[k]) && c[k] >= 0, `${k} ${c[k]}`);
  assert.ok(Number.isFinite(c.cash));
  assert.ok(c.history.length > 0 && c.history.length <= COMPANY.history);
  // Departments do not sue each other: lawsuits run between the company and the outside.
  const w = buildWorld(p, p.sim);
  const staffed = new Set(w.chars.map((ch) => ch.fields.factionId));
  for (const [a, f] of Object.entries(p.sim.factions)) {
    for (const [b, s] of Object.entries(f.stances || {})) if (s.war) assert.ok(staffed.has(a) !== staffed.has(b), `${a} at war with ${b}`);
  }
  // Same seed, same company.
  const q = company();
  for (let i = 0; i < 300; i++) await tickSim(null, q);
  assert.deepEqual(q.sim.company, p.sim.company);
});

test('product grows in office hours and launches on its own at 100', async () => {
  const p = company();
  const before = p.sim.company.product;
  for (let i = 0; i < 24; i++) await tickSim(null, p);
  assert.ok(p.sim.company.product > before, 'a working day moves the product');
  p.sim.company.product = 99.9;
  p.sim.company.reputation = 90;
  let launched = null;
  for (let i = 0; i < 48 && !launched; i++) launched = (await tickSim(null, p)).find((e) => e.eventId === 'launch' || e.eventId === 'flop');
  assert.ok(launched, 'a launch or a flop');
  assert.ok(p.sim.company.product < 50, 'the next version starts over');
});

test('dashboard: labels, money text, trend arrows, runway', async () => {
  const p = company();
  for (let i = 0; i < 30; i++) await tickSim(null, p);
  const v = companyView(p.sim);
  assert.deepEqual(v.metrics.map((m) => m.id), COMPANY.keys);
  for (const m of v.metrics) {
    assert.ok(m.label && m.hint && m.text && [-1, 0, 1].includes(m.trend), m.id);
  }
  assert.match(v.metrics.find((m) => m.id === 'cash').text, /^\$/);
  assert.equal(money(4200000), '$4.2M');
  assert.equal(runwayMonths({ cash: 1200000, revenue: 100000, burn: 400000 }), 4);
  assert.equal(runwayMonths({ cash: 1, revenue: 5, burn: 4 }), 99);
  // A fall in cash shows as a down arrow; burn going up is bad news.
  p.sim.company.cash = Math.round(p.sim.company.cash * 0.5);
  p.sim.company.burn = Math.round(p.sim.company.burn * 1.5);
  const after = companyView(p.sim);
  assert.equal(after.metrics.find((m) => m.id === 'cash').trend, -1);
  const burn = after.metrics.find((m) => m.id === 'burn');
  assert.equal(burn.trend, 1);
  assert.equal(burn.good, false);
});

test('checkpoints and rewind restore the company', async () => {
  const p = company();
  for (let i = 0; i < 10; i++) await tickSim(null, p);
  const cp = checkpoint(p);
  const saved = JSON.parse(JSON.stringify(p.sim.company));
  for (let i = 0; i < 40; i++) await tickSim(null, p);
  p.sim.company.cash = -5;
  setRole(p, 'god');
  rewind(p, cp.id);
  assert.deepEqual(p.sim.company, saved);
});

test('other scales get no company block; old saves load unchanged', async () => {
  const st = starterProject('saltmarsh-lane');
  st.sim = createSim(st, { seed: 4, mode: 'rules', scale: 'town' });
  for (let i = 0; i < 40; i++) await tickSim(null, st);
  for (const k of ['company', 'lead', 'goneIds']) assert.ok(!(k in st.sim), `no ${k} in a town`);
  assert.equal(scaleOf(st.sim).id, 'town');
  // A 0.3.0 save round-trips through the migration untouched.
  const saved = JSON.parse(JSON.stringify(st));
  const m = migrateProject(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(m.sim, saved.sim);
  // A company save keeps its company.
  const p = company({ role: 'lead' });
  for (let i = 0; i < 5; i++) await tickSim(null, p);
  const back = migrateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(back.sim.company, p.sim.company);
  assert.deepEqual(back.sim.lead, p.sim.lead);
  await tickSim(null, back);
});

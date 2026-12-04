// Regression: a 0.2.0 save (one flat world, no scale, no factions) simulates exactly as it did
// before worlds at every scale existed. The expected hashes were recorded with the 0.2.0 engine
// before the 0.3.0 refactor; any change in rules-mode behaviour, rng use or event text shows here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

import { createSim, tickSim } from '../app/js/core/sim.js';
import { migrateProject } from '../app/js/core/schema.js';
import { starterProject, fakeCtx } from './fixtures/world-project.js';

// Keys a 0.2.0 sim document had; anything else is stripped to make an "old save".
const OLD_SIM_KEYS = ['schema', 'seed', 'rngState', 'clock', 'tickMinutes', 'settings', 'agents', 'log', 'stats'];
const OLD_SETTINGS = ['mode', 'callCap', 'maxLog', 'focusLocationId', 'directorNote'];
const OLD_AGENT_KEYS = ['charId', 'locationId', 'activity', 'mood', 'goal', 'asleep', 'busyUntil', 'needs', 'plan', 'memories', 'relations', 'importanceSince', 'activityId', 'lastReflectT'];

/** A project as 0.2.0 would have stored it: JSON, without any key 0.3.0 added. */
function oldSave(id, seed, mode) {
  const p = starterProject(id);
  p.sim = createSim(p, { seed, mode });
  const doc = JSON.parse(JSON.stringify(p));
  delete doc.sims;
  for (const k of Object.keys(doc.sim)) if (!OLD_SIM_KEYS.includes(k)) delete doc.sim[k];
  for (const k of Object.keys(doc.sim.settings)) if (!OLD_SETTINGS.includes(k)) delete doc.sim.settings[k];
  for (const a of Object.values(doc.sim.agents)) for (const k of Object.keys(a)) if (!OLD_AGENT_KEYS.includes(k)) delete a[k];
  for (const e of doc.codex) {
    if (e.type === 'character') { delete e.fields.factionId; delete e.fields.factionRole; }
  }
  return migrateProject(doc);
}

function digest(p) {
  const lines = p.sim.log.map((e) => `${e.t}|${e.type}|${e.actorId}|${e.targetId}|${e.locationId}|${e.text}`);
  const agents = Object.keys(p.sim.agents).sort().map((id) => {
    const a = p.sim.agents[id];
    const needs = Object.keys(a.needs).sort().map((k) => `${k}=${Math.round(a.needs[k] * 1000)}`).join(',');
    return `${id}|${a.locationId}|${a.asleep}|${a.mood}|${a.activity}|${needs}|${a.memories.length}`;
  });
  return createHash('sha256').update([...lines, ...agents, String(p.sim.rngState)].join('\n')).digest('hex').slice(0, 16);
}

const EXPECTED_RULES = {
  'saltmarsh-lane': 'de5498367598c48f',
  'ninth-ward': '1d5450e3d1bf7907',
  'ashen-court': 'ef68ab1cbbb8c4d0'
};
const EXPECTED_LLM = '596f1bce60492572';

test('an old flat save simulates the same under the same seed (rules, 300 ticks, every original starter)', async () => {
  const got = {};
  for (const id of Object.keys(EXPECTED_RULES)) {
    const p = oldSave(id, 77, 'rules');
    for (let i = 0; i < 300; i++) await tickSim(null, p);
    got[id] = digest(p);
  }
  assert.deepEqual(got, EXPECTED_RULES);
});

test('an old flat save in model mode makes the same moves with a scripted director (40 ticks)', async () => {
  const p = oldSave('saltmarsh-lane', 5, 'llm');
  p.sim.settings.callCap = 100000;
  const ctx = fakeCtx({
    'sim.tick': (opts, n) => ({
      actions: [
        { name: 'Maren', activity: n % 2 ? 'polishes glasses' : 'walks the quay', moveTo: n % 3 === 0 ? 'the harbour' : '', event: `Maren does thing ${n}.`, importance: 3 },
        { name: 'Tobias', activity: 'mends a net', event: '', say: n % 4 === 0 ? 'Weather is turning.' : '', to: n % 4 === 0 ? 'Maren' : '', importance: 2 }
      ],
      worldEvent: n % 7 === 0 ? 'A gull steals a whole fish.' : ''
    }),
    'sim.talk': { lines: [{ speaker: 'Maren', text: 'Well?' }, { speaker: 'Tobias', text: 'Aye.' }], outcome: 'Nothing settled.', relations: [], memories: [] },
    'sim.reflect': { insights: ['Fog again.'], goal: '', mood: 'wistful' }
  });
  for (let i = 0; i < 40; i++) await tickSim(ctx, p);
  assert.equal(digest(p), EXPECTED_LLM);
});

// A save written by the 0.2.0 engine itself, 24 ticks into a rules run (tests/fixtures).
const EXPECTED_FROZEN = '1dd7f3e743a520b3';

test('a frozen 0.2.0 save document migrates and continues exactly as 0.2.0 continued it', async () => {
  const doc = JSON.parse(fs.readFileSync(new URL('./fixtures/sim-0.2.0-save.json', import.meta.url), 'utf8'));
  const p = migrateProject(doc);
  assert.equal(p.sim.stats.ticks, 24);
  for (let i = 0; i < 120; i++) await tickSim(null, p);
  assert.equal(digest(p), EXPECTED_FROZEN);
});

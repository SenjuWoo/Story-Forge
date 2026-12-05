import test from 'node:test';
import assert from 'node:assert/strict';
import { castNeed, worldPrompt, mergeForged } from '../app/js/core/sim-fill.js';

const ch = (id, name) => ({ id, type: 'character', name });
const loc = (id, name) => ({ id, type: 'location', name });

test('empty world needs a cast and places; a ready one needs nothing', () => {
  assert.deepEqual(castNeed({ codex: [] }), { chars: 6, places: 5 });
  assert.deepEqual(castNeed({ codex: [ch('a', 'A'), ch('b', 'B'), loc('l', 'L')] }), { chars: 0, places: 0 });
  assert.deepEqual(castNeed({ codex: [ch('a', 'A'), ch('b', 'B')] }), { chars: 0, places: 5 });
});
test('prompt comes from premise, else title, else nothing', () => {
  assert.match(worldPrompt({ title: 'A Dance Studio in Japan' }, 'company'), /^A Dance Studio in Japan \(a company/);
  assert.equal(worldPrompt({ title: '' }), '');
});
test('merge skips names already there and keeps ids', () => {
  const p = { codex: [ch('a', 'Aiko')] };
  const n = mergeForged(p, { codex: [ch('x', 'aiko'), ch('y', 'Ren'), loc('z', 'Studio'), null] });
  assert.equal(n, 2);
  assert.deepEqual(p.codex.map((e) => e.id), ['a', 'y', 'z']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPresets, loadPresets, presetDocId, PresetError, PRESET_KINDS } from '../app/js/core/presets.js';
import { MemoryStore } from '../app/js/core/store.js';
import { RATINGS, TASKS, DEFAULT_RATING_ID, STACKS } from '../app/js/data/index.js';

test('built-ins listed per kind; get falls back to the default', () => {
  const r = createPresets();
  assert.deepEqual(r.list('rating').map((x) => x.id), RATINGS.map((x) => x.id));
  assert.equal(r.get('rating', 'nope').id, DEFAULT_RATING_ID);
  assert.equal(r.get('stack', undefined).id, 'forge');
  assert.equal(r.get('sampler', 'x').id, 'balanced');
  assert.equal(r.get('artStyle', 'x').id, 'anime');
  assert.equal(r.get('livingPreset', 'x').id, 'gentle');
  assert.ok(r.get('genre', 'x').directive);
  assert.equal(r.has('genre', 'x'), false);
  assert.equal(r.has('genre', 'horror'), true);
  const tool = r.get('tool', 'nothing');
  assert.ok(tool && typeof tool === 'object', 'never undefined');
  assert.equal(r.list('task').length, Object.keys(TASKS).length);
  for (const k of PRESET_KINDS) assert.ok(Array.isArray(r.list(k)));
  assert.throws(() => r.list('weird'), (e) => e instanceof PresetError && e.code === 'bad_kind');
});

test('overrides: upsert, isOverridden, remove restores the built-in; doc ids are store-safe', async () => {
  const r = createPresets();
  const doc = r.upsert('task', { id: 'write.continue', instruction: 'Keep going, {{words}} words.' });
  assert.equal(doc.id, 'task--write_continue');
  assert.match(doc.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(doc.kind, 'preset');
  assert.equal(doc.presetKind, 'task');
  assert.equal(r.task('write.continue').instruction, 'Keep going, {{words}} words.');
  assert.equal(r.task('write.continue').kind, 'prose', 'override merged over the built-in');
  assert.equal(r.isBuiltIn('task', 'write.continue'), true);
  assert.equal(r.isOverridden('task', 'write.continue'), true);
  const store = new MemoryStore();
  await store.put('presets', doc.id, doc);
  const tool = r.upsert('tool', { name: 'Make it rhyme', instruction: 'Rewrite as rhyming couplets.', needsSelection: true });
  await store.put('presets', tool.id, tool);
  const again = await loadPresets(store);
  assert.equal(again.task('write.continue').instruction, 'Keep going, {{words}} words.');
  assert.equal(again.list('tool').length, 1);
  assert.equal(again.get('tool', tool.data.id).name, 'Make it rhyme');
  assert.equal(again.isBuiltIn('tool', tool.data.id), false);
  assert.equal(r.remove('task', 'write.continue'), 'task--write_continue');
  assert.equal(r.task('write.continue').instruction, TASKS['write.continue'].instruction);
  assert.equal(r.isOverridden('task', 'write.continue'), false);
  assert.equal(r.remove('task', 'write.continue'), null);
  assert.equal(presetDocId('stack', 'a.b c'), 'stack--a_b_c');
});

test('user stacks and unknown tasks', () => {
  const r = createPresets([{ id: 'stack--mine', kind: 'preset', presetKind: 'stack', data: { id: 'mine', name: 'Mine', blocks: STACKS[2].blocks } }]);
  assert.equal(r.get('stack', 'mine').name, 'Mine');
  assert.ok(r.list('stack').some((s) => s.id === 'mine'));
  assert.equal(r.docs().length, 1);
  assert.throws(() => r.task('no.such.task'), (e) => e.code === 'unknown_task');
  const got = r.get('rating', 'explicit');
  got.directive = 'mutated';
  assert.notEqual(r.get('rating', 'explicit').directive, 'mutated', 'get returns copies');
});

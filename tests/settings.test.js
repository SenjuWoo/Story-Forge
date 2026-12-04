import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadSettings, saveSettings, getKey, setKey, clearKey, resolveRole, SettingsError, firstRunSettings, FIRST_RUN_PROVIDERS
} from '../app/js/core/settings.js';
import { MemoryStore } from '../app/js/core/store.js';
import { newAppSettings } from '../app/js/core/schema.js';
import { memoryStorage } from './fixtures/engine-helpers.js';

test('first run: providers from templates, writer on AI Horde with an automatic model', async () => {
  for (const s of [await loadSettings(null), await loadSettings(new MemoryStore())]) {
    assert.deepEqual(s.providers.map((p) => p.id), FIRST_RUN_PROVIDERS);
    assert.deepEqual(FIRST_RUN_PROVIDERS, ['horde', 'openrouter', 'lmstudio', 'ollama', 'koboldcpp', 'mock']);
    assert.deepEqual(s.roles.writer, { providerId: 'horde', model: '' });
    assert.equal(s.roles.utility, null);
    assert.equal(s.providers.find((p) => p.id === 'horde').streaming, true);
  }
});

test('settings never persist keys: save strips apiKey, keys live only in key storage', async () => {
  const store = new MemoryStore();
  const storage = memoryStorage();
  const s = firstRunSettings();
  s.providers.find((p) => p.id === 'openrouter').apiKey = 'sk-or-v1-secret';
  s.providers.find((p) => p.id === 'mock').handler = () => 'x';
  setKey('openrouter', 'sk-or-v1-secret', storage);
  const doc = await saveSettings(store, s);
  const stored = await store.get('settings', 'app');
  for (const d of [doc, stored]) {
    assert.equal(JSON.stringify(d).includes('sk-or-v1-secret'), false);
    assert.equal(d.providers.find((p) => p.id === 'openrouter').apiKey, undefined);
    assert.equal('handler' in d.providers.find((p) => p.id === 'mock'), false);
  }
  assert.equal(storage.dump()['storyforge.key.openrouter'], 'sk-or-v1-secret');
  assert.equal(getKey('openrouter', storage), 'sk-or-v1-secret');
  const back = await loadSettings(store);
  assert.deepEqual(back.providers.map((p) => p.id), FIRST_RUN_PROVIDERS);
  assert.equal(JSON.stringify(back).includes('secret'), false);
  clearKey('openrouter', storage);
  assert.equal(getKey('openrouter', storage), '');
  setKey('openrouter', '  ', storage);
  assert.equal(storage.size, 0, 'an empty key clears');
  assert.equal(getKey('', storage), '');
});

test('resolveRole: utility and vision fall back to the writer; image never throws', () => {
  const s = newAppSettings({
    providers: [{ id: 'horde', kind: 'horde', baseUrl: 'https://oai.aihorde.net/v1' }, { id: 'or', kind: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' }],
    roles: { writer: { providerId: 'horde', model: 'w' }, vision: { providerId: 'or', model: 'v' }, utility: { providerId: 'gone', model: 'u' } }
  });
  assert.equal(resolveRole(s, 'writer').provider.id, 'horde');
  assert.equal(resolveRole(s, 'writer').model, 'w');
  assert.equal(resolveRole(s, 'vision').provider.id, 'or');
  assert.equal(resolveRole(s, 'vision').model, 'v');
  const u = resolveRole(s, 'utility');
  assert.equal(u.provider.id, 'horde', 'missing utility provider falls back to the writer');
  assert.equal(u.model, 'w');
  assert.equal(resolveRole(s, 'image').providerId, 'pollinations');
  assert.equal(resolveRole(s, 'image').provider, null);
  const noWriter = newAppSettings({ providers: [{ id: 'x', kind: 'openai', baseUrl: 'http://127.0.0.1:1/v1' }], roles: { writer: { providerId: 'nope', model: 'm' } } });
  assert.equal(resolveRole(noWriter, 'writer').provider.id, 'x');
  assert.equal(resolveRole(noWriter, 'writer').model, '');
  assert.throws(() => resolveRole(newAppSettings({ providers: [] }), 'writer'), (e) => e instanceof SettingsError && e.code === 'no_provider');
});

test('saveSettings without a store still returns the sanitised document', async () => {
  const doc = await saveSettings(null, { providers: [{ id: 'a', kind: 'openai', baseUrl: 'x', key: 'k1', apiKey: 'k2' }] });
  assert.equal(doc.providers[0].key, undefined);
  assert.equal(doc.providers[0].apiKey, undefined);
});

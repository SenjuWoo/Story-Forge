// ctx.pictureReader: which model reads a picture the forge was given (SPEC 6.6).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, seesPictures, VISION_MODEL_NAME } from '../app/js/core/context.js';
import { configureLLM } from '../app/js/core/llm.js';
import { newAppSettings } from '../app/js/core/schema.js';
import { setKey } from '../app/js/core/settings.js';
import { fakeFetch, jsonResponse } from './fixtures/http.js';
import { memoryStorage } from './fixtures/engine-helpers.js';

beforeEach(() => configureLLM());

const horde = { id: 'horde', kind: 'horde', name: 'AI Horde', baseUrl: 'https://oai.aihorde.net/v1', headers: {} };
const or = { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', headers: {} };
const lm = { id: 'lmstudio', kind: 'openai', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', headers: {} };
const modality = (id, image, free = true) => ({ id, context_length: 8192, pricing: free ? { prompt: '0', completion: '0' } : { prompt: '0.000001', completion: '0.000002' }, architecture: { input_modalities: image ? ['text', 'image'] : ['text'], output_modalities: ['text'] } });

function ctxWith(providers, lists, { roles, key } = {}) {
  const f = fakeFetch((call) => {
    for (const [host, data] of Object.entries(lists)) if (call.url.includes(host) && call.url.endsWith('/models')) return jsonResponse({ data });
    return jsonResponse({ data: [] });
  });
  const keyStorage = memoryStorage();
  if (key) setKey('openrouter', key, keyStorage);
  return createContext({ settings: newAppSettings({ providers, roles: roles || { writer: { providerId: providers[0].id, model: '' } } }), fetchImpl: f, keyStorage });
}

test('vision model names are recognised on servers that do not report modalities', () => {
  for (const id of ['qwen2.5-vl-7b-instruct', 'Qwen2-VL-72B', 'llava-v1.6-mistral-7b', 'gemma-3-12b-it', 'minicpm-v-2_6', 'llama3.2-vision:11b', 'pixtral-12b', 'moondream2', 'InternVL3-8B'])
    assert.ok(VISION_MODEL_NAME.test(id), id);
  for (const id of ['llama-3.1-8b-instruct', 'mistral-nemo', 'qwen2.5-14b-instruct', 'cydonia-24b', 'deepseek-r1'])
    assert.ok(!VISION_MODEL_NAME.test(id), id);
  assert.equal(seesPictures({ id: 'x', vision: true }, or), true);
  assert.equal(seesPictures({ id: 'x', vision: false }, or), false);
  assert.equal(seesPictures({ id: 'x', vision: false }, lm), null, 'a local list that says nothing is unknown');
});

test('the default free route cannot see: no reader', async () => {
  const ctx = ctxWith([horde], { aihorde: [{ id: 'koboldcpp/Some-12B', name: 'Some 12B', max_context_length: 8192 }] });
  assert.equal(await ctx.pictureReader(), null);
});

test('a free OpenRouter vision model is picked when OpenRouter has a key; a paid one only when it is the writer', async () => {
  const lists = { openrouter: [modality('text/only', false), modality('paid/vision', true, false), modality('free/vision:free', true)] };
  const r = await ctxWith([horde, or], lists, { key: 'k' }).pictureReader();
  assert.deepEqual([r.providerId, r.model], ['openrouter', 'free/vision:free']);
  assert.equal(await ctxWith([horde, or], lists).pictureReader(), null, 'no key, no OpenRouter');
  const paidOnly = { openrouter: [modality('paid/vision', true, false)] };
  assert.equal(await ctxWith([horde, or], paidOnly, { key: 'k' }).pictureReader(), null, 'never spends money unasked');
  const asWriter = await ctxWith([or], paidOnly, { key: 'k', roles: { writer: { providerId: 'openrouter', model: 'paid/vision' } } }).pictureReader();
  assert.equal(asWriter.providerId, '', 'the writer itself can see');
});

test('a local vision model is preferred and found by its name; an explicit vision role is trusted', async () => {
  const lists = { '127.0.0.1:1234': [{ id: 'mistral-nemo-12b' }, { id: 'qwen2.5-vl-7b-instruct' }], openrouter: [modality('free/vision:free', true)] };
  const r = await ctxWith([horde, or, lm], lists, { key: 'k' }).pictureReader();
  assert.deepEqual([r.providerId, r.model], ['lmstudio', 'qwen2.5-vl-7b-instruct']);
  const set = await ctxWith([horde, lm], { '127.0.0.1:1234': [{ id: 'my-own-model' }] }, { roles: { writer: { providerId: 'horde', model: '' }, vision: { providerId: 'lmstudio', model: 'my-own-model' } } }).pictureReader();
  assert.equal(set.providerId, '', 'the configured vision role is used as it is');
  assert.equal(set.model, 'my-own-model');
});

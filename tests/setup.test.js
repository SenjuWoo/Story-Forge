// Setup (core/setup.js): detect -> plan -> apply -> prove, and the Settings status line.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectServers, makePlan, applyPlan, pickTextModel, proveText, statusFrom, textCause } from '../app/js/core/setup.js';
import { newAppSettings } from '../app/js/core/schema.js';
import { createContext } from '../app/js/core/context.js';
import { providerFromTemplate } from '../app/js/core/llm-providers.js';
import { deepClone } from '../app/js/core/util.js';

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const srv = (over) => ({ ok: true, models: [], loadedModel: null, context: null, source: 'table', note: '', ...over });
const LM = srv({ id: 'lmstudio', kind: 'text', name: 'LM Studio', provider: 'lmstudio', url: 'http://127.0.0.1:1234/v1', models: ['text-embedding-nomic', 'qwen2.5-14b-instruct'], loadedModel: 'qwen2.5-14b-instruct', context: 32768 });
const OLLAMA = srv({ id: 'ollama', kind: 'text', name: 'Ollama', provider: 'ollama', url: 'http://127.0.0.1:11434/v1', models: ['nomic-embed-text', 'llama3.1:8b'] });
const KOBOLD_EMPTY = srv({ id: 'koboldcpp', kind: 'text', name: 'KoboldCpp', provider: 'koboldcpp', url: 'http://127.0.0.1:5001/v1' });
const TABBY_KEY = srv({ id: 'tabby', kind: 'text', name: 'TabbyAPI', provider: 'tabby', url: 'http://127.0.0.1:5000/v1', needsKey: true });
const SWARM = srv({ id: 'swarmui', kind: 'image', name: 'SwarmUI', provider: 'swarmui', url: 'http://127.0.0.1:7801', models: ['sdxl/juggernaut.safetensors'], loadedModel: 'sdxl/juggernaut.safetensors' });
const COMFY_EMPTY = srv({ id: 'comfyui', kind: 'image', name: 'ComfyUI', provider: 'comfyui', url: 'http://127.0.0.1:8188' });
const A1111_NOAPI = srv({ id: 'a1111', kind: 'image', name: 'Stable Diffusion WebUI', provider: 'a1111', url: 'http://127.0.0.1:7860', ok: false, note: 'running, but started without --api' });
const KOKORO = srv({ id: 'kokoro', kind: 'voice', name: 'Kokoro-FastAPI', provider: 'kokoro', url: 'http://127.0.0.1:8880/v1' });

test('detectServers: the launcher answer, or null without it', async () => {
  const calls = [];
  const got = await detectServers({ fetchImpl: async (url) => { calls.push(url); return json({ app: 'storyforge', ok: true, ms: 42, servers: [LM] }); } });
  assert.equal(calls[0], 'api/detect');
  assert.equal(got.ms, 42);
  assert.equal(got.servers.length, 1);
  assert.equal(await detectServers({ fetchImpl: async () => json({ error: 'not_found' }, 404) }), null);
  assert.equal(await detectServers({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), null);
});

test('pickTextModel skips embeddings, speech, pictures and tiny models; prefers chat and roleplay', () => {
  assert.equal(pickTextModel(['nomic-embed-text', 'whisper-large', 'llama3.1:8b']), 'llama3.1:8b');
  assert.equal(pickTextModel(['qwen2.5-0.5b-instruct', 'mistral-nemo-12b-instruct']), 'mistral-nemo-12b-instruct');
  assert.equal(pickTextModel(['llama-3-8b-base', 'llama-3-8b-instruct']), 'llama-3-8b-instruct');
  assert.equal(pickTextModel(['MN-12B-Rocinante-v1.1', 'llama-3-8b-instruct']), 'MN-12B-Rocinante-v1.1');
  assert.equal(pickTextModel(['bge-m3', 'kokoro-82m']), '');
  assert.equal(pickTextModel([]), '');
});

test('makePlan: loaded local model first, then on-demand, then the free route', () => {
  const plan = makePlan({ servers: [OLLAMA, LM, KOBOLD_EMPTY, TABBY_KEY, SWARM, KOKORO] }, newAppSettings());
  assert.equal(plan.launcher, true);
  assert.equal(plan.text.providerId, 'lmstudio');
  assert.equal(plan.text.model, 'qwen2.5-14b-instruct');
  assert.deepEqual(plan.textCandidates.map((c) => c.route), ['local', 'local', 'horde', 'demo']);
  assert.equal(plan.textCandidates[1].model, 'llama3.1:8b');
  assert.equal(plan.picture.providerId, 'swarmui');
  assert.equal(plan.voice.engine, 'server');
  assert.equal(plan.voice.baseUrl, 'http://127.0.0.1:8880', 'the base URL core/voice.js expects');
  const areas = plan.problems.map((p) => `${p.area}:${p.server}`);
  assert.ok(areas.includes('words:KoboldCpp') && areas.includes('words:TabbyAPI'));
  assert.ok(plan.problems.every((p) => p.fix));
  assert.equal(plan.sentences.length, 3);
});

test('makePlan: nothing local -> OpenRouter with a key, else Horde; pictures Pollinations; browser voice', () => {
  const none = makePlan({ servers: [COMFY_EMPTY, A1111_NOAPI] }, newAppSettings());
  assert.equal(none.text.route, 'horde');
  assert.equal(none.picture.providerId, 'pollinations');
  assert.equal(none.voice.engine, 'browser');
  assert.ok(none.problems.some((p) => p.server === 'ComfyUI' && /checkpoint/.test(p.message)));
  assert.ok(none.problems.some((p) => p.server === 'Stable Diffusion WebUI' && /--api/.test(p.fix)));
  const keyed = makePlan({ servers: [] }, newAppSettings(), { hasKey: (id) => id === 'openrouter' });
  assert.equal(keyed.text.route, 'openrouter');
  // Without the launcher: one sentence saying so, the free route.
  const static_ = makePlan(null, newAppSettings());
  assert.equal(static_.launcher, false);
  assert.equal(static_.text.route, 'horde');
  assert.ok(static_.sentences.some((s) => /without its launcher/.test(s)));
  assert.ok(static_.problems.some((p) => p.area === 'launcher'));
});

test('makePlan: the Hermes picture reader and the Backroom advisor are never writers; they fill empty roles', () => {
  const HERMES = srv({ id: 'llamacpp', kind: 'text', name: 'Hermes Vision (picture reader)', provider: 'llamacpp', url: 'http://127.0.0.1:8080/v1', models: ['hermes-vision-uncensored'], loadedModel: 'hermes-vision-uncensored', role: 'vision', vision: true });
  const BACKROOM = srv({ id: 'backroom', kind: 'text', name: 'Backroom (second opinion)', provider: 'backroom', url: 'http://127.0.0.1:8081/v1', models: ['backroom-advisor'], loadedModel: 'backroom-advisor', role: 'critic' });
  const plan = makePlan({ servers: [HERMES, BACKROOM, LM] }, newAppSettings());
  assert.equal(plan.text.providerId, 'lmstudio');
  assert.ok(!plan.textCandidates.some((c) => c.server && (c.server.role === 'vision' || c.server.role === 'critic')));
  assert.equal(plan.critic.providerId, 'backroom');
  assert.equal(plan.reader.baseUrl, 'http://127.0.0.1:8080/v1');
  assert.ok(plan.sentences.some((x) => /Second opinion: found Backroom/.test(x)));
  const out = applyPlan(newAppSettings(), plan);
  assert.equal(out.roles.critic.model, 'backroom-advisor');
  assert.equal(out.providers.find((p) => p.id === out.roles.critic.providerId).templateId, 'backroom');
  assert.equal(out.providers.find((p) => p.id === out.roles.vision.providerId).baseUrl, 'http://127.0.0.1:8080/v1');
  assert.notEqual(out.roles.writer.providerId, out.roles.critic.providerId);
  // A role the user set is kept; only the forges -> the demo writer, still never them.
  const mine = applyPlan(newAppSettings({ roles: { critic: { providerId: 'other', model: 'x' } } }), plan);
  assert.deepEqual(mine.roles.critic, { providerId: 'other', model: 'x' });
  assert.equal(makePlan({ servers: [HERMES, BACKROOM] }, newAppSettings()).text.route, 'horde');
});

test('applyPlan sets the routes, never keys, and leaves the input alone', () => {
  const settings = newAppSettings({ contextBudget: 0 });
  const before = deepClone(settings);
  const plan = makePlan({ servers: [LM, SWARM, KOKORO] }, settings);
  const out = applyPlan(settings, plan);
  assert.deepEqual(settings, before, 'input unchanged');
  const writer = out.providers.find((p) => p.id === out.roles.writer.providerId);
  assert.equal(writer.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(writer.useProxy, true);
  assert.equal(out.roles.writer.model, 'qwen2.5-14b-instruct');
  assert.equal(out.contextBudget, 32768);
  assert.equal(out.roles.image.providerId, 'swarmui');
  assert.equal(out.roles.image.model, 'sdxl/juggernaut.safetensors');
  assert.equal(out.speech.engine, 'server');
  assert.equal(out.speechProviders.server.baseUrl, 'http://127.0.0.1:8880');
  assert.ok(!/apiKey|"key"/.test(JSON.stringify(out)), 'no key in settings');
  // A second apply reuses the provider and keeps a hand-set context budget.
  const again = applyPlan({ ...out, contextBudget: 8192 }, plan);
  assert.equal(again.providers.length, out.providers.length);
  assert.equal(again.contextBudget, 8192);
  // Only one area when asked.
  const textOnly = applyPlan(settings, plan, { picture: false, voice: false });
  assert.equal(textOnly.roles.image, null);
  assert.notEqual(textOnly.speech.engine, 'server');
});

test('proveText: one short line through the writer; plain cause when it fails', async () => {
  const mock = providerFromTemplate('mock', { id: 'mock' });
  const ok = await proveText(createContext({ settings: newAppSettings({ providers: [mock], roles: { writer: { providerId: 'mock', model: '' } } }) }));
  assert.equal(ok.ok, true, ok.cause);
  assert.ok(ok.reply.length > 0);
  const local = { id: 'lm', kind: 'openai', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', streaming: false, headers: {} };
  const down = createContext({
    settings: newAppSettings({ providers: [local], roles: { writer: { providerId: 'lm', model: 'x' } } }),
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
  });
  const bad = await proveText(down, { timeoutMs: 5000 });
  assert.equal(bad.ok, false);
  assert.match(bad.cause, /LM Studio did not answer/);
  assert.match(textCause({ code: 'auth' }, { name: 'OpenRouter' }), /refused the key/);
});

test('statusFrom: what works, and one fix per problem', () => {
  const horde = statusFrom(newAppSettings(), null, { launcher: false });
  assert.equal(horde.words.state, 'ok');
  assert.equal(horde.pictures.state, 'ok');
  assert.equal(horde.voice.state, 'ok');
  assert.equal(horde.problems.length, 0);
  const settings = applyPlan(newAppSettings(), makePlan({ servers: [LM, SWARM, KOKORO] }, newAppSettings()));
  const off = statusFrom(settings, null, { launcher: false });
  assert.equal(off.words.state, 'problem');
  assert.match(off.words.fix, /StoryForge\.cmd/);
  assert.equal(off.problems.length, 3);
  const checked = statusFrom(settings, { at: '2026-01-01T00:00:00Z', text: { ok: true }, picture: { ok: false, cause: 'SwarmUI did not answer. Is it running?' } }, { launcher: true });
  assert.equal(checked.words.state, 'ok');
  assert.equal(checked.pictures.state, 'problem');
  assert.equal(checked.checkedAt, '2026-01-01T00:00:00Z');
  assert.deepEqual(checked.problems.map((p) => p.area), ['pictures']);
  const or = newAppSettings({ providers: [providerFromTemplate('openrouter', { id: 'openrouter' })], roles: { writer: { providerId: 'openrouter', model: '' } } });
  assert.equal(statusFrom(or, null, { hasKey: () => false }).words.state, 'problem');
  assert.equal(statusFrom(or, null, { hasKey: () => true }).words.state, 'unchecked');
});

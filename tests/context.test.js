import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, pickHordeModels, modelSizeB, cleanProse, cleanText, joinContinuation } from '../app/js/core/context.js';
import { configureLLM, providerFromTemplate, LLMError } from '../app/js/core/llm.js';
import { newAppSettings, newProject, newEntry } from '../app/js/core/schema.js';
import { setKey } from '../app/js/core/settings.js';
import { TASKS, RATINGS } from '../app/js/data/index.js';
import { fakeFetch, streamResponse, jsonResponse, sse, delta } from './fixtures/http.js';
import { scriptedContext, memoryStorage, systemText, lastMessage } from './fixtures/engine-helpers.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const finish = (reason) => ({ id: 'gen-1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: reason }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
const isModels = (call) => call.url.endsWith('/models');

beforeEach(() => configureLLM());

test('pickHordeModels: drops debug, embedding and sub-3B models, prefers 4096+ context, sorts by workers then queue', () => {
  const m = (id, context, workers, queued) => ({ id, context, queue: { workers, queued } });
  const list = [
    m('koboldcpp/Tiny-1.5B', 8192, 50, 0), m('debug/Model-70B', 8192, 99, 0), m('nomic-embed-text-v1', 8192, 30, 0),
    m('koboldcpp/L3-8B-Stheno', 2048, 40, 0), m('a/Mid-13B', 8192, 4, 10), m('b/Big-70B', 16384, 4, 2), m('c/Busy-12B', 8192, 9, 500),
    m('d/Unsized', 4096, 1, 0), m('e/Mix-8x7B', 32768, 2, 0), m('f/Small-270M', 8192, 80, 0)
  ];
  assert.deepEqual(pickHordeModels(list).map((x) => x.id), ['c/Busy-12B', 'b/Big-70B', 'a/Mid-13B']);
  assert.deepEqual(pickHordeModels(list, { count: 10 }).map((x) => x.id), ['c/Busy-12B', 'b/Big-70B', 'a/Mid-13B', 'e/Mix-8x7B', 'd/Unsized']);
  assert.deepEqual(pickHordeModels([m('x/Only-8B', 2048, 1, 0)]).map((x) => x.id), ['x/Only-8B'], 'falls back when nothing has 4096');
  assert.deepEqual(pickHordeModels([]), []);
  assert.equal(modelSizeB('L3-8B-Stheno-v3.2'), 8);
  assert.equal(modelSizeB('Qwen2.5-1.5B-Instruct'), 1.5);
  assert.equal(modelSizeB('Mixtral-8x7B'), 56);
  assert.equal(modelSizeB('phi-mini'), null);
});

test('prose: auto-continue on finishReason length, streaming through the same onDelta', async () => {
  const chats = [];
  const f = fakeFetch((call) => {
    if (isModels(call)) return jsonResponse({ data: [{ id: 'm1', context_length: 8192 }] });
    chats.push(call);
    return chats.length === 1
      ? streamResponse([sse([delta('The door opened and the wind came in'), finish('length')])])
      : streamResponse([sse([delta('with the smell of salt. She did not move.'), finish('stop')])]);
  });
  const provider = { id: 'c1', kind: 'openai', name: 'Remote', baseUrl: 'https://llm.example.com/v1', streaming: true, headers: {} };
  const ctx = createContext({ settings: newAppSettings({ providers: [provider], roles: { writer: { providerId: 'c1', model: 'm1' } } }), fetchImpl: f });
  const project = newProject();
  const deltas = [];
  const r = await ctx.run('write.continue', { project, words: 100, history: [{ role: 'assistant', content: 'Earlier.' }], onDelta: (d) => deltas.push(d) });
  assert.equal(chats.length, 2);
  assert.equal(r.text, 'The door opened and the wind came in with the smell of salt. She did not move.');
  assert.equal(deltas.join(''), r.text, 'separator streamed too');
  assert.equal(r.attempts, 2);
  const second = chats[1].body.messages;
  assert.deepEqual(second[second.length - 1], { role: 'assistant', content: 'The door opened and the wind came in' });
  assert.equal(chats[0].body.max_tokens, Math.round(100 * 1.5 + 64));
  assert.equal(chats[0].body.temperature, 1, 'project sampler (WooJuice) for prose');
  assert.equal(project.stats.llmCalls, 2);
  assert.equal(project.stats.promptTokens, 20);
  assert.equal(project.stats.completionTokens, 10);
  assert.ok(lastMessage(chats[0].body).content.includes('about 100 words'));
});

test('prose: no continuation when enough words arrived, at most three continuations', async () => {
  let calls = 0;
  const f = fakeFetch((call) => {
    if (isModels(call)) return jsonResponse({ data: [] });
    calls++;
    return streamResponse([sse([delta(`Part ${calls}. `), finish('length')])]);
  });
  const provider = { id: 'c1', kind: 'openai', baseUrl: 'https://llm.example.com/v1', streaming: true, headers: {} };
  const ctx = createContext({ settings: newAppSettings({ providers: [provider], roles: { writer: { providerId: 'c1', model: 'm1' } } }), fetchImpl: f });
  const r = await ctx.run('write.continue', { words: 500, history: [] });
  assert.equal(calls, 4, 'first call + 3 continuations');
  assert.equal(r.attempts, 4);
  calls = 0;
  const r2 = await ctx.run('write.continue', { words: 2, history: [] });
  assert.equal(calls, 1, '80% of the words arrived: no continuation');
  assert.equal(r2.attempts, 1);
});

test('json: one retry after a garbage reply, with the corrective text after the bad reply', async () => {
  const good = { sight: ['a', 'b'], sound: ['c'], smell: ['d'], taste: ['e'], touch: ['f'], metaphor: ['g'] };
  const { ctx, requests } = scriptedContext(['I would describe it as foggy and cold.', JSON.stringify(good)]);
  const project = newProject({ settings: { ratingId: 'explicit' } });
  const r = await ctx.run('write.describe', { project, vars: { selection: 'the quay' }, tail: 'The quay was empty.' });
  assert.deepEqual(r.value, good);
  assert.equal(r.attempts, 2);
  assert.equal(requests.length, 2);
  const msgs = requests[1].messages;
  assert.equal(msgs.length, 4);
  assert.deepEqual(msgs[2], { role: 'assistant', content: 'I would describe it as foggy and cold.' });
  assert.equal(msgs[3].role, 'user');
  assert.match(msgs[3].content, /^Your previous reply could not be used/);
  assert.ok(msgs[1].content.endsWith(`Reply with JSON in exactly this form:\n${TASKS['write.describe'].format}`));
  assert.ok(systemText(requests[0]).includes(RATINGS.find((x) => x.id === 'explicit').directive), 'rated task carries the rating');
  assert.ok(systemText(requests[0]).includes('The quay was empty.'), 'scene tail');
  assert.equal(requests[0].params.temperature, 1.0, 'task params over UTILITY_PARAMS');
  assert.equal(requests[0].params.top_p, 0.9);
  assert.equal(project.stats.llmCalls, 2);
});

test('json: a second bad reply rejects with JsonError', async () => {
  const { ctx } = scriptedContext(['nope', 'still nope']);
  await assert.rejects(ctx.run('write.brainstorm', { vars: { topic: 'x', count: 3 } }), (e) => e.code === 'json' && e.attempts === 2);
});

test('text: wrapping fences, quotes and preface removed; prose preface and echo removed', async () => {
  const { ctx } = scriptedContext([
    'Here is the shortened passage:\n```\n"She left. He stayed."\n```',
    '"Hi," she said. "Bye."',
    'Sure, here is the continuation:\nThe door opened.',
    'Continue the story from exactly where it stops.\nRain fell.'
  ]);
  assert.equal((await ctx.run('write.shorten', { vars: { selection: 'x' } })).text, 'She left. He stayed.');
  assert.equal((await ctx.run('write.shorten', { vars: { selection: 'x' } })).text, '"Hi," she said. "Bye."', 'dialogue is not a wrapping pair');
  assert.equal((await ctx.run('write.continue', { history: [] })).text, 'The door opened.');
  assert.equal((await ctx.run('write.continue', { history: [] })).text, 'Rain fell.');
  assert.equal(cleanText('“Quoted”'), 'Quoted');
  assert.equal(cleanProse('Okay.\nStory.'), 'Story.');
  assert.equal(cleanProse('Only line'), 'Only line');
  assert.equal(joinContinuation('word', ', next'), '');
  assert.equal(joinContinuation('end.', 'Next'), ' ');
  assert.equal(joinContinuation('end ', 'Next'), '');
});

test('every call carries meta; usage, events and lastReport', async () => {
  const { ctx, requests } = scriptedContext(() => 'Some prose here.');
  const project = newProject({ title: 'Ashes', premise: 'A knight returns.' });
  const events = [];
  const off = ctx.on('call', (e) => events.push(e.phase));
  await ctx.run('write.continue', { project, vars: { direction: 'go' }, words: 50, history: [] });
  const meta = requests[0].meta;
  assert.equal(meta.task, 'write.continue');
  assert.equal(meta.kind, 'prose');
  assert.equal(meta.vars.direction, 'go');
  assert.equal(meta.vars.words, 50);
  assert.equal(meta.project.title, 'Ashes');
  assert.equal(meta.project.premise, 'A knight returns.');
  assert.deepEqual(events, ['start', 'end']);
  assert.equal(ctx.lastReport.taskId, 'write.continue');
  assert.ok(Array.isArray(ctx.lastReport.messages) && ctx.lastReport.messages.length >= 2);
  assert.equal(project.stats.llmCalls, 1);
  assert.ok(project.stats.promptTokens > 0);
  off();
  await ctx.run('write.continue', { project, history: [] });
  assert.equal(events.length, 2, 'unsubscribed');
  const { ctx: bad } = scriptedContext([new LLMError('rate_limit')]);
  const seen = [];
  bad.on('call', (e) => seen.push(e.phase));
  await assert.rejects(bad.run('write.continue', { history: [] }), (e) => e.code === 'rate_limit');
  assert.deepEqual(seen, ['start', 'error']);
});

test('vision: rejected when the model is known to lack vision; allowed with a vision model', async () => {
  let posts = 0;
  const f = fakeFetch((call) => {
    if (isModels(call)) {
      return jsonResponse({
        data: [
          { id: 'text/model', context_length: 4096, architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
          { id: 'see/model', context_length: 4096, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } }
        ]
      });
    }
    posts++;
    return jsonResponse({ choices: [{ message: { content: 'A harbour at dusk.' }, finish_reason: 'stop' }] });
  });
  const or = { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', streaming: false, headers: {} };
  const settings = newAppSettings({ providers: [or], roles: { writer: { providerId: 'openrouter', model: 'text/model' } } });
  const ctx = createContext({ settings, fetchImpl: f });
  await assert.rejects(ctx.run('vision.describe', { images: ['data:image/png;base64,AAAA'] }),
    (e) => e instanceof LLMError && e.code === 'bad_request' && /cannot read images/.test(e.message));
  assert.equal(posts, 0, 'no request was sent');
  ctx.settings.roles.vision = { providerId: 'openrouter', model: 'see/model' };
  const r = await ctx.run('vision.describe', { images: ['data:image/png;base64,AAAA'] });
  assert.equal(r.text, 'A harbour at dusk.');
  const body = f.calls.find((c) => !isModels(c)).body;
  assert.equal(body.model, 'see/model');
  assert.equal(body.messages[1].content[1].type, 'image_url');
  // unknown capability (a local server listing no modalities) is not blocked
  const local = { id: 'lm', kind: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', streaming: false, headers: {} };
  const f2 = fakeFetch((call) => (isModels(call) ? jsonResponse({ data: [{ id: 'llava' }] }) : jsonResponse({ choices: [{ message: { content: 'ok' } }] })));
  const ctx2 = createContext({ settings: newAppSettings({ providers: [local], roles: { writer: { providerId: 'lm', model: '' } } }), fetchImpl: f2 });
  assert.equal((await ctx2.run('vision.describe', { images: ['data:x'] })).text, 'ok');
});

test('model resolution: horde picks models (sent as models), forwards onStatus; openrouter uses openrouter/free', async () => {
  const list = fixture('models-horde.json');
  list.data.push({ id: 'debug/Thing-70B', context_length: 8192, x_horde: { workers: 50, queued: 0 } });
  const f = fakeFetch((call) => (isModels(call) ? jsonResponse(list) : streamResponse([': horde queue_position=2 wait_time=30\n\n', sse([delta('Hello there.')])])));
  const horde = providerFromTemplate('horde');
  const ctx = createContext({ settings: newAppSettings({ providers: [horde], roles: { writer: { providerId: 'horde', model: '' } } }), fetchImpl: f });
  const statuses = [];
  const r = await ctx.run('write.continue', { history: [], words: 400, onStatus: (s) => statuses.push(s) });
  const body = f.calls.find((c) => !isModels(c)).body;
  assert.deepEqual(body.models, ['aphrodite/Behemoth-123B-v1.2']);
  assert.equal('model' in body, false);
  assert.equal(body.max_tokens, 512, 'clamped to the model max output');
  assert.deepEqual(statuses, [{ queuePosition: 2, waitTime: 30 }]);
  assert.equal(r.text, 'Hello there.');
  assert.equal(ctx.lastReport.contextTokens, 16384);
  assert.equal((await ctx.modelInfo('writer')).id, 'aphrodite/Behemoth-123B-v1.2');
  assert.equal(f.calls.filter(isModels).length, 1, 'model list cached');

  const f2 = fakeFetch((call) => (isModels(call) ? jsonResponse({ data: [] }) : jsonResponse({ choices: [{ message: { content: 'Free.' } }] })));
  const or = { id: 'openrouter', kind: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', streaming: false, headers: {} };
  const ctx2 = createContext({ settings: newAppSettings({ providers: [or], roles: { writer: { providerId: 'openrouter', model: '' } } }), fetchImpl: f2 });
  await ctx2.run('write.continue', { history: [] });
  assert.equal(f2.calls.find((c) => !isModels(c)).body.model, 'openrouter/free');

  const f3 = fakeFetch(() => jsonResponse({ data: [] }));
  const empty = createContext({ settings: newAppSettings({ providers: [horde], roles: { writer: { providerId: 'horde', model: '' } } }), fetchImpl: f3 });
  await assert.rejects(empty.run('write.continue', { history: [] }), (e) => e.code === 'bad_request' && /Settings/.test(e.message));
});

test('context length: a set budget wins (bounded by the model), else the model, up to 128k on its own', async () => {
  const { ctx } = scriptedContext(() => 'Text.', { settings: { contextBudget: 3000 } });
  await ctx.run('write.continue', { history: [] });
  assert.equal(ctx.lastReport.contextTokens, 3000);
  ctx.settings.contextBudget = 0;
  await ctx.run('write.continue', { history: [] });
  assert.equal(ctx.lastReport.contextTokens, 8192, 'mock model context');
  assert.equal(ctx.contextLengthFor({ context: 1000000 }), 131072);
  assert.equal(ctx.contextLengthFor({ context: 100000 }), 100000);
  ctx.settings.contextBudget = 100000;
  assert.equal(ctx.contextLengthFor({ context: 200000 }), 100000);
  assert.equal(ctx.contextLengthFor({ context: 4096 }), 4096);
  assert.equal(await ctx.contextLength('writer'), 8192);
});

/** A remote model with a big context; `reply(call, n)` answers chat call n. */
function remote(reply, model = {}) {
  const chats = [];
  const f = fakeFetch((call) => {
    if (isModels(call)) return jsonResponse({ data: [{ id: 'm1', context_length: 131072, ...model }] });
    chats.push(call);
    return jsonResponse({ choices: [reply(call, chats.length)] });
  });
  const provider = { id: 'c1', kind: 'openai', name: 'Remote', baseUrl: 'https://llm.example.com/v1', streaming: false, headers: {} };
  return { chats, ctx: createContext({ settings: newAppSettings({ providers: [provider], roles: { writer: { providerId: 'c1', model: 'm1' } } }), fetchImpl: f }) };
}
const answer = (content, reason = 'stop', reasoning) => ({ message: { content, ...(reasoning ? { reasoning } : {}) }, finish_reason: reason });

test('a JSON or text reply cut at its ceiling is asked for again with room, not kept in half', async () => {
  const whole = { title: 'Fog', summary: 'Ines arrived. The lamp was out. She lit it.' };
  const j = remote((c, n) => (n === 1 ? answer('{"title": "Fog", "summary": "Ines arr', 'length') : answer(JSON.stringify(whole))));
  const r = await j.ctx.run('memory.chapter', { project: newProject(), vars: { text: 'x' } });
  assert.deepEqual(r.value, whole);
  assert.equal(j.chats.length, 2);
  assert.ok(j.chats[1].body.max_tokens > j.chats[0].body.max_tokens);

  const t = remote((c, n) => (n === 1 ? answer('Maren lied about the', 'length') : answer('Maren lied about the key.')));
  assert.equal((await t.ctx.run('memory.summarize', { project: newProject(), vars: { text: 'x', words: 50 } })).text, 'Maren lied about the key.');

  // A model that cannot give more, or a second try that fails, still returns what came first.
  const full = remote(() => answer('Maren lied about the', 'length'), { max_completion_tokens: 256 });
  assert.ok((await full.ctx.run('memory.summarize', { project: newProject(), vars: { text: 'x', words: 50 } })).text.startsWith('Maren lied'));
  assert.equal(full.chats.length, 1);
});

test('a model that thinks first gets room for it, and never more than it can give', async () => {
  const known = remote(() => answer('A whole reply.'), { supported_parameters: ['reasoning', 'max_tokens'] });
  await known.ctx.run('write.continue', { words: 100, history: [] });
  assert.equal(known.chats[0].body.max_tokens, 8192, 'the list says it reasons');
  const learnt = remote(() => answer('A whole reply.', 'stop', 'let me see'));
  await learnt.ctx.run('write.continue', { words: 100, history: [] });
  await learnt.ctx.run('write.continue', { words: 100, history: [] });
  assert.deepEqual(learnt.chats.map((c) => c.body.max_tokens), [214, 8192], 'learnt from its first reply');
  const small = remote(() => answer('A whole reply.'), { supported_parameters: ['reasoning'], max_completion_tokens: 2000 });
  await small.ctx.run('write.continue', { words: 100, history: [] });
  assert.equal(small.chats[0].body.max_tokens, 2000);
});

test('helper calls see as much of the story as the model can hold', async () => {
  const p = newProject({ premise: 'A lighthouse keeper lies.' });
  for (let i = 0; i < 60; i++) p.codex.push(newEntry('character', { name: `Person ${i}`, summary: `Keeps the ${i}th key and tells nobody why, not even the harbour master who asks each spring.` }));
  const tail = Array.from({ length: 900 }, (_, i) => `Line ${i} of the story so far, with the keeper on the wall and the boats below.`).join('\n\n');
  const sys = async (context) => {
    const m = remote(() => answer('["a","b","c"]'), { context_length: context });
    await m.ctx.run('write.suggest', { project: p, tail });
    return m.chats[0].body.messages[0].content;
  };
  const big = await sys(131072);
  assert.ok(big.includes('Person 59') && big.includes('59th key'), 'the whole cast, not the first 600 tokens');
  assert.ok(big.includes('Line 250 of') && big.includes('Line 899 of'));
  const little = await sys(8192);
  assert.ok(!little.includes('Line 250 of') && little.includes('Line 899 of'), 'a small model still gets what fits');
});

test('API keys come from key storage at call time and never enter settings', async () => {
  const storage = memoryStorage();
  setKey('c1', 'sk-local', storage);
  const f = fakeFetch((call) => (isModels(call) ? jsonResponse({ data: [{ id: 'm' }] }) : jsonResponse({ choices: [{ message: { content: 'ok' } }] })));
  const provider = { id: 'c1', kind: 'openai', baseUrl: 'https://llm.example.com/v1', streaming: false, headers: {} };
  const ctx = createContext({ settings: newAppSettings({ providers: [provider], roles: { writer: { providerId: 'c1', model: 'm' } } }), fetchImpl: f, keyStorage: storage });
  await ctx.run('write.continue', { history: [] });
  assert.equal(f.calls.find((c) => !isModels(c)).headers.Authorization, 'Bearer sk-local');
  assert.equal(JSON.stringify(ctx.settings).includes('sk-local'), false);
});

test('a bare mock provider (no handler) runs the offline demo', async () => {
  const mock = providerFromTemplate('mock');
  const ctx = createContext({ settings: newAppSettings({ providers: [mock], roles: { writer: { providerId: 'mock', model: '' } } }) });
  const r = await ctx.run('write.brainstorm', { vars: { topic: 'names', count: 3 } });
  assert.equal(r.value.length, 3);
  assert.ok(r.value.every((x) => typeof x === 'string' && x.length > 5));
});

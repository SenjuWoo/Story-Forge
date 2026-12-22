import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as llm from '../app/js/core/llm.js';
import {
  LLMError, PROVIDER_TEMPLATES, configureLLM, chat, listModels, stripThinking, classifyHttpError,
  providerFromTemplate, buildChatBody
} from '../app/js/core/llm.js';
import { VERSION } from '../app/js/version.js';
import { fakeFetch, streamResponse, jsonResponse, splitBytes, chunkEvery, sse, delta } from './fixtures/http.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

const OR = { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', useProxy: false, streaming: true, headers: {} };
const HORDE = providerFromTemplate('horde');
const LOCAL = providerFromTemplate('lmstudio');
const CUSTOM = { id: 'c1', kind: 'openai', name: 'Remote', baseUrl: 'https://llm.example.com/v1/', useProxy: false, streaming: true, headers: {} };
const MSGS = [{ role: 'user', content: 'Hello' }];

function collector() {
  const out = { deltas: [], reasoning: [] };
  out.onDelta = (s) => out.deltas.push(s);
  out.onReasoning = (s) => out.reasoning.push(s);
  return out;
}

beforeEach(() => {
  configureLLM();
});

test('exports the frozen names', () => {
  for (const n of ['configureLLM', 'chat', 'listModels', 'stripThinking', 'classifyHttpError']) assert.equal(typeof llm[n], 'function', n);
  assert.equal(typeof llm.LLMError, 'function');
  assert.ok(Array.isArray(llm.PROVIDER_TEMPLATES));
});

test('PROVIDER_TEMPLATES: ids, defaults, local proxying', () => {
  const ids = PROVIDER_TEMPLATES.map((t) => t.id);
  assert.deepEqual(ids, ['horde', 'openrouter', 'lmstudio', 'ollama', 'koboldcpp', 'llamacpp', 'backroom', 'hermes', 'textgen', 'tabby', 'custom', 'mock']);
  const t = Object.fromEntries(PROVIDER_TEMPLATES.map((x) => [x.id, x]));
  assert.equal(t.horde.baseUrl, 'https://oai.aihorde.net/v1');
  assert.equal(t.horde.needsKey, false);
  assert.equal(t.horde.streaming, true, 'SPEC 6.15: horde streams queue comments');
  assert.equal(t.horde.kind, 'horde');
  assert.equal(t.openrouter.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(t.openrouter.needsKey, true);
  assert.equal(t.openrouter.keyUrl, 'https://openrouter.ai/keys');
  assert.equal(t.openrouter.defaultModel, 'openrouter/free');
  assert.equal(t.lmstudio.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(t.ollama.baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(t.koboldcpp.baseUrl, 'http://127.0.0.1:5001/v1');
  assert.equal(t.llamacpp.baseUrl, 'http://127.0.0.1:8080/v1');
  assert.equal(t.textgen.baseUrl, 'http://127.0.0.1:5000/v1');
  assert.equal(t.tabby.baseUrl, 'http://127.0.0.1:5000/v1');
  assert.equal(t.custom.baseUrl, '');
  assert.equal(t.mock.kind, 'mock');
  // 0.5.0: the owner forges' llama-servers (critic and picture reader), non-streaming.
  assert.equal(t.backroom.baseUrl, 'http://127.0.0.1:8081/v1');
  assert.equal(t.backroom.defaultModel, 'backroom-advisor');
  assert.equal(t.hermes.baseUrl, 'http://127.0.0.1:8080/v1');
  assert.equal(t.hermes.defaultModel, 'hermes-vision-uncensored');
  for (const id of ['backroom', 'hermes']) assert.equal(t[id].streaming, false, id);
  for (const id of ['lmstudio', 'ollama', 'koboldcpp', 'llamacpp', 'backroom', 'hermes', 'textgen', 'tabby']) {
    assert.equal(t[id].useProxy, true, id);
    assert.equal(t[id].kind, 'openai', id);
  }
  for (const x of PROVIDER_TEMPLATES) for (const k of ['keyHint', 'keyUrl', 'note', 'defaultModel', 'needsKey', 'headers']) assert.ok(k in x, `${x.id}.${k}`);
  assert.ok(Object.isFrozen(t.horde));
  const p = providerFromTemplate('openrouter', { name: 'Mine' });
  p.headers.X = '1';
  assert.equal(t.openrouter.headers.X, undefined, 'copies are independent');
  assert.equal(p.id, 'openrouter');
  assert.equal(p.name, 'Mine');
  assert.equal('keyHint' in p, false);
});

test('streams SSE split at awkward byte boundaries (mid-line and mid-codepoint)', async () => {
  const text = sse([
    delta('Hé'),
    delta('llo, 世'),
    delta('界 🙂!'),
    { ...delta(''), choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
  ]);
  const bytes = new TextEncoder().encode(text);
  const smile = bytes.indexOf(0xf0); // first byte of the emoji
  const world = text.indexOf('世');
  const offsets = [5, 40, new TextEncoder().encode(text.slice(0, world)).length + 1, smile + 2, smile + 3];
  const f = fakeFetch(() => streamResponse(splitBytes(text, offsets)));
  configureLLM({ fetchImpl: f, getKey: () => 'sk-test' });
  const c = collector();
  const r = await chat({ provider: OR, model: 'x/y', messages: MSGS, onDelta: c.onDelta });
  assert.equal(r.text, 'Héllo, 世界 🙂!');
  assert.equal(c.deltas.join(''), 'Héllo, 世界 🙂!');
  assert.equal(r.finishReason, 'stop');
  assert.equal(r.model, 'test/model');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.stream, true);
});

test('byte-at-a-time stream with CRLF and OpenRouter comment lines', async () => {
  const text = ': OPENROUTER PROCESSING\r\n\r\n'
    + sse([delta('One ')], { eol: '\r\n', done: false })
    + ': OPENROUTER PROCESSING\r\n\r\n'
    + sse([delta('two.')], { eol: '\r\n' });
  assert.equal(text.split(': OPENROUTER PROCESSING\r\n').length, 3, 'two real comment lines');
  assert.equal(text.includes('data: :'), false);
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse(chunkEvery(text, 1))) });
  const c = collector();
  const r = await chat({ provider: OR, messages: MSGS, onDelta: c.onDelta });
  assert.equal(r.text, 'One two.');
  assert.equal(c.deltas.join(''), 'One two.');
});

test('reasoning deltas: delta.reasoning and reasoning_details[]', async () => {
  const text = sse([
    { choices: [{ delta: { reasoning: 'Think A. ' } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', text: 'Think B. ' }, { type: 'reasoning.summary', summary: 'Sum C.' }] } }] },
    delta('Answer.')
  ]);
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([text])) });
  const c = collector();
  const r = await chat({ provider: OR, messages: MSGS, onDelta: c.onDelta, onReasoning: c.onReasoning });
  assert.equal(r.text, 'Answer.');
  assert.equal(c.reasoning.join(''), 'Think A. Think B. Sum C.');
  assert.equal(r.reasoning, 'Think A. Think B. Sum C.');
  assert.equal(c.deltas.join(''), 'Answer.');
});

test('mid-stream top-level error rejects with the classified error and keeps partial text', async () => {
  const text = sse([
    delta('The ship '),
    delta('sank'),
    { id: 'gen-1', object: 'chat.completion.chunk', error: { code: 502, message: 'Provider disconnected' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] }
  ], { done: false });
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([text])) });
  await assert.rejects(chat({ provider: OR, messages: MSGS }), (e) => {
    assert.ok(e instanceof LLMError);
    assert.equal(e.code, 'server');
    assert.equal(e.partial, 'The ship sank');
    assert.match(e.providerMessage, /Provider disconnected/);
    return true;
  });
});

test('final usage chunk with usage.cost', async () => {
  const text = sse([delta('Hi.'), { choices: [], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15, cost: 0.00042 } }]);
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([text])) });
  const r = await chat({ provider: OR, messages: MSGS });
  assert.deepEqual(r.usage, { promptTokens: 12, completionTokens: 3, cost: 0.00042 });
});

test('a streaming request answered with a plain JSON completion', async () => {
  const completion = {
    id: 'x', object: 'chat.completion', model: 'koboldcpp/L3-8B-Stheno-v3.2',
    choices: [{ index: 0, message: { role: 'assistant', content: 'A plain reply.' }, finish_reason: 'length' }],
    usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 }
  };
  const f = fakeFetch(() => jsonResponse(completion));
  configureLLM({ fetchImpl: f });
  const c = collector();
  const r = await chat({ provider: CUSTOM, messages: MSGS, onDelta: c.onDelta });
  assert.equal(r.text, 'A plain reply.');
  assert.deepEqual(c.deltas, ['A plain reply.'], 'delivered exactly once');
  assert.equal(r.finishReason, 'length');
  assert.equal(r.model, 'koboldcpp/L3-8B-Stheno-v3.2');
  assert.deepEqual(r.usage, { promptTokens: 5, completionTokens: 4, cost: 0 });
  // same thing with a wrong content type (text/plain): detected from the body
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([JSON.stringify(completion)], { headers: { 'content-type': 'text/plain' } })) });
  const c2 = collector();
  const r2 = await chat({ provider: CUSTOM, messages: MSGS, onDelta: c2.onDelta });
  assert.equal(r2.text, 'A plain reply.');
  assert.deepEqual(c2.deltas, ['A plain reply.']);
});

test('empty stream triggers exactly one non-streaming retry', async () => {
  const f = fakeFetch((call, i) => (i === 0
    ? streamResponse([': OPENROUTER PROCESSING\n\n', 'data: [DONE]\n\n'])
    : jsonResponse({ choices: [{ message: { content: 'Second try.' }, finish_reason: 'stop' }] })));
  configureLLM({ fetchImpl: f });
  const c = collector();
  const r = await chat({ provider: OR, messages: MSGS, onDelta: c.onDelta });
  assert.equal(r.text, 'Second try.');
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].body.stream, true);
  assert.equal(f.calls[1].body.stream, false);
  assert.deepEqual(c.deltas, ['Second try.']);
});

test('empty after retry -> LLMError empty', async () => {
  const f = fakeFetch((call, i) => (i === 0 ? streamResponse(['data: [DONE]\n\n']) : jsonResponse({ choices: [{ message: { content: '' } }] })));
  configureLLM({ fetchImpl: f });
  await assert.rejects(chat({ provider: OR, messages: MSGS }), (e) => e.code === 'empty');
  assert.equal(f.calls.length, 2);
});

test('non-streaming providers (streaming: false) send stream false', async () => {
  const f = fakeFetch(() => jsonResponse({ object: 'chat.completion', choices: [{ message: { content: 'Horde says hi.' } }], usage: { prompt_tokens: 1, completion_tokens: 3 } }));
  configureLLM({ fetchImpl: f });
  const c = collector();
  const r = await chat({ provider: { ...HORDE, streaming: false }, model: 'koboldcpp/L3-8B-Stheno-v3.2', messages: MSGS, onDelta: c.onDelta });
  assert.equal(r.text, 'Horde says hi.');
  assert.equal(f.calls[0].body.stream, false);
  assert.deepEqual(c.deltas, ['Horde says hi.']);
  // request.stream === false also disables streaming
  await chat({ provider: OR, messages: MSGS, stream: false });
  assert.equal(f.calls[1].body.stream, false);
});

test('HTTP errors map to codes', async () => {
  const cases = [
    [401, '{"error":{"message":"No auth credentials found","code":401}}', {}, 'auth'],
    [403, '{"error":{"message":"Input was flagged by moderation","metadata":{"reasons":["sexual"]}}}', {}, 'moderation'],
    [403, '{"error":{"message":"Key disabled"}}', {}, 'auth'],
    [402, '{"error":{"message":"Insufficient credits"}}', {}, 'credits'],
    [429, '{"error":{"message":"Rate limit exceeded: free-models-per-day"}}', { 'Retry-After': '17' }, 'rate_limit'],
    [400, '{"error":{"message":"This endpoint\'s maximum context length is 8192 tokens. However, you requested about 9000 tokens"}}', {}, 'context'],
    [400, '{"error":{"message":"model is required"}}', {}, 'bad_request'],
    [500, 'Internal Server Error', {}, 'server']
  ];
  for (const [status, body, headers, code] of cases) {
    configureLLM({ fetchImpl: fakeFetch(() => new Response(body, { status, headers })) });
    await assert.rejects(chat({ provider: OR, messages: MSGS }), (e) => {
      assert.ok(e instanceof LLMError, `${status}`);
      assert.equal(e.code, code, `${status} ${body}`);
      assert.equal(e.status, status);
      if (status === 429) assert.equal(e.retryAfter, 17);
      else assert.equal(e.retryAfter, null);
      assert.ok(e.providerMessage.length > 0);
      return true;
    });
  }
});

test('classifyHttpError directly: Retry-After date, HTML bodies, metadata.raw', () => {
  const future = new Date(Date.now() + 30000).toUTCString();
  const e = classifyHttpError(429, '', new Headers({ 'retry-after': future }));
  assert.equal(e.code, 'rate_limit');
  assert.ok(e.retryAfter >= 28 && e.retryAfter <= 31, String(e.retryAfter));
  assert.equal(classifyHttpError(502, '<html><body><h1>Bad Gateway</h1></body></html>').providerMessage, 'Bad Gateway');
  const raw = classifyHttpError(400, JSON.stringify({ error: { message: 'Provider returned error', metadata: { raw: 'prompt is too long: 250000 tokens' } } }));
  assert.equal(raw.code, 'context');
  assert.match(raw.providerMessage, /prompt is too long/);
});

test('fetch rejection -> network', async () => {
  configureLLM({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(chat({ provider: OR, messages: MSGS }), (e) => e.code === 'network' && /fetch failed/.test(e.message));
});

test('abort: before start, during fetch, and mid-stream (partial kept)', async () => {
  const pre = new AbortController();
  pre.abort();
  configureLLM({ fetchImpl: fakeFetch(() => { throw new Error('should not fetch'); }) });
  await assert.rejects(chat({ provider: OR, messages: MSGS, signal: pre.signal }), (e) => e.code === 'aborted');

  const during = new AbortController();
  configureLLM({
    fetchImpl: (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })
  });
  const p1 = chat({ provider: OR, messages: MSGS, signal: during.signal });
  setTimeout(() => during.abort(), 5);
  await assert.rejects(p1, (e) => e instanceof LLMError && e.code === 'aborted');

  const mid = new AbortController();
  configureLLM({ fetchImpl: fakeFetch((call) => streamResponse([sse([delta('Half a ')], { done: false })], { hang: true, signal: call.init.signal })) });
  const c = collector();
  const p2 = chat({ provider: OR, messages: MSGS, signal: mid.signal, onDelta: (s) => { c.onDelta(s); mid.abort(); } });
  await assert.rejects(p2, (e) => {
    assert.equal(e.code, 'aborted');
    assert.equal(e.partial, 'Half a ');
    return true;
  });

  // a fetch implementation that ignores the signal for the body still stops (reader cancelled)
  const deaf = new AbortController();
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([sse([delta('x')], { done: false })], { hang: true })) });
  const p3 = chat({ provider: OR, messages: MSGS, signal: deaf.signal, onDelta: () => deaf.abort() });
  await assert.rejects(p3, (e) => e.code === 'aborted');
});

test('think tags: stripped from text, routed to onReasoning while streaming', async () => {
  const text = sse([delta('<thi'), delta('nk>plan the '), delta('scene</th'), delta('ink>\n\nThe door '), delta('creaked.')]);
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([text])) });
  const c = collector();
  const r = await chat({ provider: OR, messages: MSGS, onDelta: c.onDelta, onReasoning: c.onReasoning });
  assert.equal(r.text, 'The door creaked.');
  assert.equal(c.deltas.join(''), 'The door creaked.');
  assert.equal(c.reasoning.join(''), 'plan the scene');
  assert.equal(r.reasoning, 'plan the scene');
});

test('only thinking and no answer -> empty', async () => {
  configureLLM({ fetchImpl: fakeFetch(() => streamResponse([sse([delta('<think>still thinking when cut off')])])) });
  await assert.rejects(chat({ provider: OR, messages: MSGS }), (e) => e.code === 'empty');
});

test('stripThinking cases', () => {
  assert.deepEqual(stripThinking('plain text'), { text: 'plain text', thinking: '' });
  assert.deepEqual(stripThinking(' keep leading space'), { text: ' keep leading space', thinking: '' });
  assert.deepEqual(stripThinking('<think>a</think>\nAnswer'), { text: 'Answer', thinking: 'a' });
  assert.deepEqual(stripThinking('<thinking>b</thinking>Answer <THINK>c</THINK> end'), { text: 'Answer  end', thinking: 'b\n\nc' });
  assert.deepEqual(stripThinking('<think>never closed'), { text: '', thinking: 'never closed' });
  assert.deepEqual(stripThinking('reasoning without opening</think>\n\nThe answer.'), { text: 'The answer.', thinking: 'reasoning without opening' });
});

test('useProxy rewrites the URL; local servers get no Authorization without a key', async () => {
  const f = fakeFetch(() => jsonResponse({ choices: [{ message: { content: 'ok' } }] }));
  configureLLM({ fetchImpl: f, proxyBase: '/api/proxy' });
  await chat({ provider: LOCAL, messages: MSGS, stream: false });
  assert.equal(f.calls[0].url, '/api/proxy/http/127.0.0.1:1234/v1/chat/completions');
  assert.equal(f.calls[0].headers.Authorization, undefined);
  configureLLM({ proxyBase: 'http://localhost:7707/api/proxy/' });
  await listModels({ ...CUSTOM, useProxy: true, baseUrl: 'https://openrouter.ai/api/v1' }).catch(() => {});
  assert.equal(f.calls[1].url, 'http://localhost:7707/api/proxy/https/openrouter.ai/api/v1/models');
  // without useProxy the URL is used directly (trailing slash on the base handled)
  await chat({ provider: CUSTOM, messages: MSGS, stream: false });
  assert.equal(f.calls[2].url, 'https://llm.example.com/v1/chat/completions');
});

test('headers per provider kind', async () => {
  const f = fakeFetch(() => jsonResponse({ choices: [{ message: { content: 'ok' } }] }));
  const keys = { openrouter: 'sk-or-v1-abc', c1: '' };
  configureLLM({ fetchImpl: f, getKey: (id) => keys[id] || '' });
  await chat({ provider: OR, messages: MSGS, stream: false });
  let h = f.calls[0].headers;
  assert.equal(h.Authorization, 'Bearer sk-or-v1-abc');
  assert.equal(h['HTTP-Referer'], 'https://github.com/');
  assert.equal(h['X-Title'], 'Story Forge');
  assert.equal(h['Content-Type'], 'application/json');

  await chat({ provider: HORDE, messages: MSGS });
  h = f.calls[1].headers;
  assert.equal(h.Authorization, 'Bearer 0000000000');
  assert.equal(h['Client-Agent'], `StoryForge:${VERSION}:github`);
  assert.equal(h['HTTP-Referer'], undefined);
  keys.horde = 'registered-key';
  await chat({ provider: HORDE, messages: MSGS });
  assert.equal(f.calls[2].headers.Authorization, 'Bearer registered-key');

  await chat({ provider: CUSTOM, messages: MSGS, stream: false });
  assert.equal(f.calls[3].headers.Authorization, undefined);
  keys.c1 = 'local-secret';
  await chat({ provider: { ...CUSTOM, headers: { 'X-Extra': 'yes' } }, messages: MSGS, stream: false });
  assert.equal(f.calls[4].headers.Authorization, 'Bearer local-secret');
  assert.equal(f.calls[4].headers['X-Extra'], 'yes');
  assert.equal(f.calls[4].headers['X-Title'], undefined);
});

test('request body: params filtered, reasoning mapped for OpenRouter, extra merged', () => {
  const body = buildChatBody({
    provider: OR, model: 'm', messages: MSGS, reasoning: { effort: 'high' }, responseFormat: { type: 'json_object' },
    params: { temperature: 0.8, top_p: undefined, top_k: 40, min_p: null, stop: [], seed: 7, max_tokens: 500 },
    extra: { transforms: ['middle-out'] }
  }, true);
  assert.deepEqual(body, {
    model: 'm', messages: MSGS, stream: true, temperature: 0.8, top_k: 40, seed: 7, max_tokens: 500,
    response_format: { type: 'json_object' }, reasoning: { effort: 'high' }, usage: { include: true }, transforms: ['middle-out']
  });
  const local = buildChatBody({ provider: LOCAL, model: '', messages: MSGS, reasoning: { effort: 'high' }, params: { temperature: 1 } }, false);
  assert.deepEqual(local, { messages: MSGS, stream: false, temperature: 1 });
});

test('mock provider: no network, several chunks, custom handler, abort', async () => {
  configureLLM({ fetchImpl: () => { throw new Error('network used'); } });
  const c = collector();
  const r = await chat({ provider: { id: 'mock', kind: 'mock' }, messages: MSGS, onDelta: c.onDelta });
  assert.ok(r.text.length > 40);
  assert.ok(c.deltas.length >= 3, `chunks: ${c.deltas.length}`);
  assert.equal(c.deltas.join(''), r.text);
  assert.equal(r.model, 'mock');
  assert.ok(r.usage.completionTokens > 0);

  const r2 = await chat({ provider: { id: 'mock', kind: 'mock', handler: async (req) => `<think>hm</think>Echo: ${req.messages[0].content}` }, messages: MSGS });
  assert.equal(r2.text, 'Echo: Hello');
  assert.equal(r2.reasoning, 'hm');

  const ctl = new AbortController();
  const p = chat({ provider: { id: 'mock', kind: 'mock', delayMs: 50 }, messages: MSGS, signal: ctl.signal, onDelta: () => ctl.abort() });
  await assert.rejects(p, (e) => e.code === 'aborted' && e.partial.length > 0);
});

test('listModels: OpenRouter mapping (free, moderated, vision, imageOutput, prices per 1M)', async () => {
  const f = fakeFetch(() => jsonResponse(fixture('models-openrouter.json')));
  configureLLM({ fetchImpl: f });
  const list = await listModels(OR);
  assert.equal(f.calls[0].url, 'https://openrouter.ai/api/v1/models');
  assert.equal(f.calls[0].method, 'GET');
  const by = Object.fromEntries(list.map((m) => [m.id, m]));
  assert.deepEqual(by['minimax/minimax-m4'], {
    id: 'minimax/minimax-m4', name: 'MiniMax: MiniMax M4', context: 1000000, maxOutput: 524288, free: false,
    moderated: false, vision: true, reasons: false, imageOutput: false, pricePrompt: 0.8, priceCompletion: 3.1,
    description: 'Long-context multimodal model.', queue: null
  });
  assert.equal(by['openrouter/free'].free, true);
  assert.equal(by['openrouter/free'].pricePrompt, 0);
  assert.equal(by['openrouter/free'].maxOutput, 0);
  assert.equal(by['meta-llama/llama-4-scout:free'].free, true, ':free suffix');
  assert.equal(by['meta-llama/llama-4-scout:free'].moderated, true);
  assert.equal(by['meta-llama/llama-4-scout:free'].vision, true, 'modality string fallback');
  assert.equal(by['google/gemini-3-flash-image'].imageOutput, true);
  assert.equal(by['google/gemini-3-flash-image'].moderated, null);
  assert.equal(by['openrouter/auto'].pricePrompt, null, 'negative price = unknown');
  assert.equal(by['openrouter/auto'].free, false);
});

test('listModels: AI Horde shape with x_horde queue', async () => {
  const f = fakeFetch(() => jsonResponse(fixture('models-horde.json')));
  configureLLM({ fetchImpl: f });
  const list = await listModels(HORDE);
  assert.equal(f.calls[0].url, 'https://oai.aihorde.net/v1/models');
  assert.equal(f.calls[0].headers['Client-Agent'], `StoryForge:${VERSION}:github`);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], {
    id: 'koboldcpp/L3-8B-Stheno-v3.2', name: 'koboldcpp/L3-8B-Stheno-v3.2', context: 2048, maxOutput: 256, free: true,
    moderated: null, vision: false, reasons: false, imageOutput: false, pricePrompt: 0, priceCompletion: 0, description: '',
    queue: { workers: 1, queued: 512, eta: null }
  });
  assert.deepEqual(list[1].queue, { workers: 4, queued: 0, eta: 12 });
});

test('listModels: bare arrays, local server down -> [], remote failures reject', async () => {
  configureLLM({ fetchImpl: fakeFetch(() => jsonResponse([{ id: 'local-model' }])) });
  const bare = await listModels({ ...LOCAL, useProxy: false });
  assert.equal(bare[0].id, 'local-model');
  assert.equal(bare[0].free, true);

  configureLLM({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.deepEqual(await listModels({ ...LOCAL, useProxy: false }), []);
  await assert.rejects(listModels(OR), (e) => e.code === 'network');

  configureLLM({ fetchImpl: fakeFetch(() => jsonResponse({ error: 'upstream unreachable' }, 502)) });
  assert.deepEqual(await listModels(LOCAL), [], 'proxied local server down');
  await assert.rejects(listModels(OR), (e) => e.code === 'server');

  configureLLM({ fetchImpl: fakeFetch(() => jsonResponse({ error: { message: 'bad key' } }, 401)) });
  await assert.rejects(listModels(OR), (e) => e.code === 'auth');

  const mock = await listModels({ id: 'mock', kind: 'mock' });
  assert.equal(mock[0].id, 'mock');
});

test('fetchImpl is called as a plain function (no `this`), like native fetch requires', async () => {
  let seenThis = 'unset';
  configureLLM({
    fetchImpl: function strictFetch() {
      'use strict';
      seenThis = this;
      return Promise.resolve(jsonResponse({ choices: [{ message: { content: 'ok' } }] }));
    }
  });
  await chat({ provider: OR, messages: MSGS, stream: false });
  assert.equal(seenThis, undefined);
  seenThis = 'unset';
  await listModels(OR).catch(() => {});
  assert.equal(seenThis, undefined);
});

test('listModels: abort while the body is read -> aborted', async () => {
  const ctl = new AbortController();
  configureLLM({
    fetchImpl: (url, init) => Promise.resolve(streamResponse(['{"data": ['], { headers: { 'content-type': 'application/json' }, hang: true, signal: init.signal }))
  });
  const p = listModels(OR, { signal: ctl.signal });
  setTimeout(() => ctl.abort(), 5);
  await assert.rejects(p, (e) => e instanceof LLMError && e.code === 'aborted');
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(listModels(OR, { signal: pre.signal }), (e) => e.code === 'aborted');
});

test('a 200 JSON body carrying an error object is classified', async () => {
  configureLLM({ fetchImpl: fakeFetch(() => jsonResponse({ error: { code: 429, message: 'Too many requests' } })) });
  await assert.rejects(chat({ provider: OR, messages: MSGS, stream: false }), (e) => e.code === 'rate_limit');
});

test('SPEC 6.15: request.models is sent as models (model omitted); horde queue comments feed onStatus', async () => {
  const body = sse([delta('Queued '), delta('then written.')]);
  const f = fakeFetch(() => streamResponse([': horde queue_position=5 wait_time=60\n\n', ': horde queue_position=1 wait_time=8\n\n', body]));
  configureLLM({ fetchImpl: f });
  const statuses = [];
  const r = await chat({
    provider: HORDE, model: 'ignored', models: ['a/Model-13B', 'b/Model-8B', ''], messages: MSGS,
    onStatus: (s) => statuses.push(s)
  });
  assert.equal(r.text, 'Queued then written.');
  assert.deepEqual(f.calls[0].body.models, ['a/Model-13B', 'b/Model-8B']);
  assert.equal('model' in f.calls[0].body, false);
  assert.equal(f.calls[0].body.stream, true);
  assert.deepEqual(statuses, [{ queuePosition: 5, waitTime: 60 }, { queuePosition: 1, waitTime: 8 }]);
  assert.equal(buildChatBody({ model: 'm', models: [] }, false).model, 'm');
  assert.equal(llm.parseHordeStatus('OPENROUTER PROCESSING'), null);
});

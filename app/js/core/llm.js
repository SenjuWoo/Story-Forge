// Model calls over the OpenAI chat-completions protocol: AI Horde, OpenRouter, any
// OpenAI-compatible server (local or remote) and an offline mock. Streaming with SSE, a JSON
// fallback for providers that ignore `stream`, one non-streaming retry for empty streams,
// thinking separation, error classification and model listing.

import { createSSEParser } from './sse.js';
import { isAbortError, sleep, estimateTokens } from './util.js';
import { LLMError, classifyHttpError, messageFromObject } from './llm-errors.js';
import { stripThinking, createThinkSplitter } from './llm-think.js';
import { buildHeaders, proxyUrl, joinUrl, isLocalProvider } from './llm-providers.js';
import { applyExtendedSamplers } from './samplers.js';

export { LLMError, classifyHttpError, parseRetryAfter, providerMessageFrom } from './llm-errors.js';
export { stripThinking, createThinkSplitter } from './llm-think.js';
export {
  PROVIDER_TEMPLATES, providerFromTemplate, templateFor, isLocalProvider, buildHeaders, proxyUrl, joinUrl
} from './llm-providers.js';

const DEFAULT_CONFIG = { proxyBase: '/api/proxy', fetchImpl: null, getKey: null, log: null };
let config = { ...DEFAULT_CONFIG };

/**
 * Configure the module. Only the keys you pass change; `configureLLM()` with no argument resets.
 * - proxyBase: launcher proxy prefix (default '/api/proxy')
 * - fetchImpl: fetch replacement (default: globalThis.fetch, resolved at call time)
 * - getKey(providerId) -> string: API key lookup (keys never live on provider objects)
 * - log(event): optional diagnostics callback; never receives keys or message content
 * @param {{ proxyBase?: string, fetchImpl?: Function, getKey?: Function, log?: Function }} [opts]
 * @returns {object} the effective configuration
 */
export function configureLLM(opts) {
  if (opts === undefined) {
    config = { ...DEFAULT_CONFIG };
  } else {
    for (const k of Object.keys(DEFAULT_CONFIG)) if (opts[k] !== undefined) config[k] = opts[k];
  }
  return { ...config };
}

// Never call a stored `globalThis.fetch` as a method: browsers throw "Illegal invocation".
// The configured function is copied to a local first so it is not invoked with `this === config`
// (native fetch passed as fetchImpl would throw the same way).
const doFetch = (...args) => {
  const f = config.fetchImpl;
  return f ? f(...args) : globalThis.fetch(...args);
};

function log(event) {
  if (typeof config.log === 'function') {
    try {
      config.log(event);
    } catch {
      /* a broken logger must not break a request */
    }
  }
}

function keyFor(provider) {
  let k = '';
  if (typeof config.getKey === 'function') k = config.getKey(provider.id) || '';
  return k || provider.apiKey || '';
}

function urlFor(provider, path) {
  const url = joinUrl(provider.baseUrl, path);
  return provider.useProxy ? proxyUrl(url, config.proxyBase) : url;
}

const PARAM_KEYS = ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'frequency_penalty',
  'presence_penalty', 'max_tokens', 'stop', 'seed', 'verbosity', 'logit_bias'];

/**
 * The JSON body chat() sends. Exported for diagnostics ("show request") and tests.
 * Undefined/null params are not sent; an empty model is omitted (the server picks its loaded model).
 * A non-empty `request.models` array is sent as `models` and `model` is omitted (AI Horde).
 * OpenRouter additionally gets `reasoning` (from request.reasoning) and `usage: { include: true }`.
 * `request.extra` is merged last and may override anything.
 * @param {object} request chat() request
 * @param {boolean} stream
 * @returns {object}
 */
export function buildChatBody(request, stream) {
  const body = {};
  const models = Array.isArray(request.models) ? request.models.filter((m) => typeof m === 'string' && m) : [];
  if (models.length) body.models = models; // AI Horde: any of these; `model` is then omitted
  else if (request.model) body.model = request.model;
  body.messages = request.messages || [];
  body.stream = !!stream;
  const params = request.params || {};
  for (const k of PARAM_KEYS) {
    const v = params[k];
    if (v === undefined || v === null) continue;
    if (k === 'seed' && Number(v) < 0) continue; // SillyTavern's -1 means random: send nothing
    if (k === 'stop' && Array.isArray(v) && !v.length) continue;
    body[k] = v;
  }
  // 0.5.0: SillyTavern's extended samplers (DRY, XTC, mirostat, typical, dynamic temperature...),
  // only the ones the preset sets and only to providers that take them (core/samplers.js).
  applyExtendedSamplers(body, params, request.provider ? request.provider.kind : 'openai');
  if (request.responseFormat) body.response_format = request.responseFormat;
  // reasoning_effort (a sampler parameter): OpenRouter takes it as reasoning.effort, other
  // OpenAI-compatible servers as the flat field. An explicit request.reasoning still wins there.
  const effort = params.reasoning_effort;
  if (typeof effort === 'string' && effort && !(request.provider && request.provider.kind === 'openrouter')) {
    body.reasoning_effort = effort;
  }
  if (request.provider && request.provider.kind === 'openrouter') {
    if (request.reasoning) body.reasoning = request.reasoning;
    else if (typeof effort === 'string' && effort) body.reasoning = { effort };
    body.usage = { include: true };
  }
  if (request.extra && typeof request.extra === 'object') Object.assign(body, request.extra);
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
  return body;
}

function normalizeUsage(u) {
  const num = (v) => {
    const n = typeof v === 'string' ? parseFloat(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : 0;
  };
  if (!u || typeof u !== 'object') return { promptTokens: 0, completionTokens: 0, cost: 0 };
  return {
    promptTokens: num(u.prompt_tokens ?? u.input_tokens),
    completionTokens: num(u.completion_tokens ?? u.output_tokens),
    cost: num(u.cost)
  };
}

/** Classify a top-level `error` object found inside a 200 body or a stream chunk. */
function errorFromObject(errObj) {
  const message = messageFromObject({ error: errObj });
  const raw = typeof errObj === 'object' && errObj ? errObj.code ?? errObj.status : undefined;
  const status = Number.isInteger(Number(raw)) && Number(raw) >= 100 ? Number(raw) : 0;
  const body = JSON.stringify({ error: typeof errObj === 'object' ? errObj : { message: String(errObj) } });
  if (status) {
    const e = classifyHttpError(status, body, null);
    if (e.code !== 'unknown') return e;
  }
  let code = 'server';
  if (/context|too many tokens|token limit|too long/i.test(message) || /context_length/.test(String(raw))) code = 'context';
  else if (/moderat|flagged/i.test(message)) code = 'moderation';
  else if (/rate.?limit|too many requests/i.test(message)) code = 'rate_limit';
  else if (/credit|insufficient|balance/i.test(message)) code = 'credits';
  return new LLMError(code, undefined, { status, providerMessage: message });
}

/** Text out of an OpenAI `content` that may be a string or an array of parts. */
function contentText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p && (p.text || ''))).join('');
  return '';
}

/** Reasoning text out of a delta or message (OpenRouter `reasoning`, `reasoning_details`, DeepSeek-style `reasoning_content`). */
function reasoningText(d) {
  if (!d) return '';
  let out = '';
  if (typeof d.reasoning === 'string') out += d.reasoning;
  else if (typeof d.reasoning_content === 'string') out += d.reasoning_content;
  if (Array.isArray(d.reasoning_details) && typeof d.reasoning !== 'string') {
    for (const r of d.reasoning_details) {
      if (!r) continue;
      if (typeof r.text === 'string') out += r.text;
      else if (typeof r.summary === 'string') out += r.summary;
    }
  }
  return out;
}

/** Shared per-call sinks: text goes through the think splitter so onDelta never sees reasoning. */
function makeSinks(request) {
  const st = { raw: '', reasoning: '' };
  const onDelta = typeof request.onDelta === 'function' ? request.onDelta : null;
  const onReasoning = typeof request.onReasoning === 'function' ? request.onReasoning : null;
  const splitter = createThinkSplitter({
    onText: (s) => onDelta && onDelta(s),
    onThink: (s) => onReasoning && onReasoning(s)
  });
  return {
    st,
    text(s) {
      if (!s) return;
      st.raw += s;
      splitter.push(s);
    },
    reasoning(s) {
      if (!s) return;
      st.reasoning += s;
      if (onReasoning) onReasoning(s);
    },
    flush() {
      splitter.end();
    }
  };
}

function abortedError(sinks) {
  return new LLMError('aborted', undefined, { partial: sinks ? stripThinking(sinks.st.raw).text : '' });
}

/** Parse a non-streamed chat.completion body and push its text through the sinks. */
function consumeCompletion(json, sinks, meta) {
  if (!json || typeof json !== 'object') throw new LLMError('server', 'The provider sent an unreadable reply');
  if (json.error) throw errorFromObject(json.error);
  const choice = (json.choices && json.choices[0]) || {};
  const msg = choice.message || choice.delta || {};
  sinks.reasoning(reasoningText(msg));
  sinks.text(contentText(msg.content) || (typeof choice.text === 'string' ? choice.text : ''));
  sinks.flush();
  if (choice.finish_reason) meta.finishReason = choice.finish_reason;
  if (json.model) meta.model = json.model;
  if (json.usage) meta.usage = json.usage;
}

async function readBodyText(res) {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

/**
 * One HTTP attempt. Returns { meta, sawStream } where sawStream is true when SSE events arrived.
 * Throws LLMError on HTTP, provider and network errors.
 */
async function attempt(request, stream, sinks) {
  const { provider, signal } = request;
  const body = buildChatBody(request, stream);
  const init = {
    method: 'POST',
    headers: buildHeaders(provider, keyFor(provider), { json: true, stream }),
    body: JSON.stringify(body),
    signal
  };
  let res;
  try {
    res = await doFetch(urlFor(provider, 'chat/completions'), init);
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw abortedError(sinks);
    throw new LLMError('network', undefined, { providerMessage: err && err.message ? err.message : '', cause: err });
  }
  if (!res.ok) throw classifyHttpError(res.status, await readBodyText(res), res.headers);

  const meta = { model: '', finishReason: '', usage: null };
  const ctype = (res.headers && res.headers.get('content-type')) || '';
  if (!stream || /json/i.test(ctype) || !res.body) {
    const text = await readBodyText(res);
    if (signal && signal.aborted) throw abortedError(sinks);
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new LLMError('server', 'The provider sent a reply that is not JSON', { providerMessage: text.slice(0, 300) });
    }
    consumeCompletion(json, sinks, meta);
    return { meta, sawStream: false };
  }
  return readStream(res, request, sinks, meta);
}

/**
 * Queue status from an AI Horde SSE comment (`horde queue_position=3 wait_time=40`).
 * @param {string} text comment text without the leading colon
 * @returns {{ queuePosition: number, waitTime: number } | null}
 */
export function parseHordeStatus(text) {
  const s = String(text || '');
  const q = /queue_position\s*=\s*(-?\d+(?:\.\d+)?)/i.exec(s);
  const w = /wait_time\s*=\s*(-?\d+(?:\.\d+)?)/i.exec(s);
  if (!q && !w) return null;
  return { queuePosition: q ? Number(q[1]) : 0, waitTime: w ? Number(w[1]) : 0 };
}

async function readStream(res, request, sinks, meta) {
  const { signal } = request;
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let events = 0;
  let rawBody = ''; // kept only until the first SSE event, to detect a plain JSON body
  let done = false;
  let failure = null;

  const onStatus = typeof request.onStatus === 'function' ? request.onStatus : null;
  const onComment = onStatus ? (text) => {
    const st = parseHordeStatus(text);
    if (st) {
      try {
        onStatus(st);
      } catch {
        /* a broken status callback must not break the stream */
      }
    }
  } : null;
  const parser = createSSEParser(({ data }) => {
    events++;
    rawBody = '';
    if (failure || done) return;
    const d = data.trim();
    if (d === '[DONE]') {
      done = true;
      return;
    }
    let json;
    try {
      json = JSON.parse(d);
    } catch {
      log({ type: 'sse-unparsed', size: d.length });
      return;
    }
    if (json.error) {
      failure = errorFromObject(json.error);
      return;
    }
    if (json.model) meta.model = json.model;
    if (json.usage) meta.usage = json.usage;
    const choice = json.choices && json.choices[0];
    if (!choice) return;
    const delta = choice.delta || choice.message || {};
    sinks.reasoning(reasoningText(delta));
    sinks.text(contentText(delta.content) || (typeof choice.text === 'string' ? choice.text : ''));
    if (choice.finish_reason) meta.finishReason = choice.finish_reason;
  }, onComment);

  // Cancel the body on abort even if the fetch implementation ignores the signal for the body.
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      if (signal && signal.aborted) throw abortedError(sinks);
      const r = await reader.read();
      if (signal && signal.aborted) throw abortedError(sinks);
      if (r.done) {
        const tail = decoder.decode();
        if (tail) parser.feed(tail);
        parser.end();
        break;
      }
      const text = decoder.decode(r.value, { stream: true });
      if (events === 0) rawBody += text;
      parser.feed(text);
      if (failure || done) break;
    }
  } catch (err) {
    if (err instanceof LLMError) throw err;
    if ((signal && signal.aborted) || isAbortError(err)) throw abortedError(sinks);
    const e = new LLMError('network', 'The connection dropped during the reply', {
      providerMessage: err && err.message ? err.message : '', partial: stripThinking(sinks.st.raw).text, cause: err
    });
    throw e;
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    if (failure || done) reader.cancel().catch(() => {});
  }
  if (failure) {
    sinks.flush();
    failure.partial = stripThinking(sinks.st.raw).text;
    throw failure;
  }
  if (events === 0 && rawBody.trim().startsWith('{')) {
    // A provider answered the streaming request with a plain completion and a non-JSON type.
    let json = null;
    try {
      json = JSON.parse(rawBody);
    } catch {
      /* fall through: treated as an empty stream */
    }
    if (json) {
      consumeCompletion(json, sinks, meta);
      return { meta, sawStream: false };
    }
  }
  sinks.flush();
  return { meta, sawStream: true };
}

const MOCK_TEXT = 'Rain needled the harbor lanterns as Mara stepped off the ferry, her coat heavy with salt. '
  + 'Somewhere above the fish market a bell began to ring, three slow strokes, and every shutter on Lantern Row '
  + 'closed at once. She smiled. Whoever had sent the letter knew she would come.';

/** Default mock handler: a short fixed paragraph. */
export function defaultMockHandler() {
  return MOCK_TEXT;
}

async function mockChat(request, sinks) {
  const { provider, signal } = request;
  const handler = typeof provider.handler === 'function' ? provider.handler : defaultMockHandler;
  let text;
  try {
    text = await handler(request);
  } catch (err) {
    if (isAbortError(err)) throw abortedError(sinks);
    throw err instanceof LLMError ? err : new LLMError('unknown', undefined, { providerMessage: String(err && err.message || err) });
  }
  text = text === null || text === undefined ? '' : String(text);
  // Deliver in several word-aligned chunks so streaming UI paths get exercised offline.
  const words = text.match(/\S+\s*|\s+/g) || [];
  const per = Math.max(1, Math.ceil(words.length / 5));
  const delay = Number(provider.delayMs) || 0;
  for (let i = 0; i < words.length; i += per) {
    if (signal && signal.aborted) throw abortedError(sinks);
    sinks.text(words.slice(i, i + per).join(''));
    try {
      await sleep(delay, signal);
    } catch {
      throw abortedError(sinks);
    }
  }
  sinks.flush();
  const promptChars = (request.messages || []).map((m) => contentText(m.content)).join('\n');
  return {
    model: request.model || 'mock',
    finishReason: 'stop',
    usage: { prompt_tokens: estimateTokens(promptChars), completion_tokens: estimateTokens(text), cost: 0 }
  };
}

/**
 * Send a chat completion. Streams when `request.stream !== false` and `provider.streaming !== false`.
 * Text deltas go to onDelta (think-tag content is routed to onReasoning instead); the returned
 * `text` is authoritative (thinking stripped) and should replace the streamed preview.
 * `request.models` (array) is sent as `models` instead of `model` (AI Horde picks any of them);
 * `request.onStatus({ queuePosition, waitTime })` receives AI Horde queue comments while streaming.
 * @param {{ provider: object, model?: string, models?: string[], messages: Array, params?: object,
 *   reasoning?: object, stream?: boolean, signal?: AbortSignal, onDelta?: (s: string) => void,
 *   onReasoning?: (s: string) => void, onStatus?: (s: { queuePosition: number, waitTime: number }) => void,
 *   responseFormat?: object, extra?: object, meta?: object }} request
 * @returns {Promise<{ text: string, reasoning: string, usage: { promptTokens: number,
 *   completionTokens: number, cost: number }, model: string, finishReason: string }>}
 */
export async function chat(request) {
  if (!request || !request.provider) throw new LLMError('bad_request', 'No provider selected');
  const { provider, signal } = request;
  if (signal && signal.aborted) throw abortedError(null);
  const sinks = makeSinks(request);
  let meta;
  if (provider.kind === 'mock') {
    meta = await mockChat(request, sinks);
  } else {
    if (!provider.baseUrl) throw new LLMError('bad_request', 'The provider has no base URL');
    const wantStream = request.stream !== false && provider.streaming !== false;
    let r = await attempt(request, wantStream, sinks);
    if (r.sawStream && !sinks.st.raw && !sinks.st.reasoning) {
      log({ type: 'empty-stream-retry', provider: provider.id, meta: request.meta });
      r = await attempt(request, false, sinks);
    }
    meta = r.meta;
  }
  const { text, thinking } = stripThinking(sinks.st.raw);
  const reasoning = [sinks.st.reasoning, thinking].filter(Boolean).join('\n\n');
  if (!text.trim()) {
    throw new LLMError('empty', reasoning
      ? 'The model only produced reasoning and no answer (try a larger max tokens)'
      : 'The model returned an empty reply (try again, a larger reply length, or another model)');
  }
  return {
    text,
    reasoning,
    usage: normalizeUsage(meta.usage),
    model: meta.model || request.model || (Array.isArray(request.models) && request.models[0]) || '',
    finishReason: meta.finishReason || ''
  };
}

function pricePerMillion(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Number((n * 1e6).toFixed(6));
}

function modalities(m) {
  const arch = m.architecture || {};
  let input = Array.isArray(arch.input_modalities) ? arch.input_modalities : null;
  let output = Array.isArray(arch.output_modalities) ? arch.output_modalities : null;
  if ((!input || !output) && typeof arch.modality === 'string' && arch.modality.includes('->')) {
    const [l, r] = arch.modality.split('->');
    input = input || l.split('+');
    output = output || r.split('+');
  }
  return { input: input || [], output: output || [] };
}

/**
 * Map one provider model entry to ModelInfo.
 * @param {object} m raw entry
 * @param {object} provider
 * @returns {object} ModelInfo
 */
export function mapModel(m, provider) {
  if (typeof m === 'string') m = { id: m };
  const id = String(m.id || m.name || m.model || '');
  const top = m.top_provider || {};
  const pricing = m.pricing && typeof m.pricing === 'object' ? m.pricing : null;
  const { input, output } = modalities(m);
  let free;
  if (provider.kind === 'openrouter' || pricing) {
    free = (pricing && (pricing.prompt === '0' || Number(pricing.prompt) === 0) && pricing.prompt !== '' && pricing.prompt !== null) || id.endsWith(':free');
  } else {
    free = provider.kind === 'horde' || isLocalProvider(provider);
  }
  const x = m.x_horde;
  return {
    id,
    name: String(m.name || id),
    context: Number(m.context_length ?? top.context_length ?? m.max_context_length ?? 0) || 0,
    maxOutput: Number(top.max_completion_tokens ?? m.max_completion_tokens ?? 0) || 0,
    free: !!free,
    moderated: typeof top.is_moderated === 'boolean' ? top.is_moderated : null,
    vision: input.includes('image'),
    reasons: Array.isArray(m.supported_parameters) && m.supported_parameters.includes('reasoning'),
    imageOutput: output.includes('image'),
    pricePrompt: pricing ? pricePerMillion(pricing.prompt) : (free ? 0 : null),
    priceCompletion: pricing ? pricePerMillion(pricing.completion) : (free ? 0 : null),
    description: String(m.description || ''),
    queue: x && typeof x === 'object'
      ? { workers: Number(x.workers) || 0, queued: Number(x.queued) || 0, eta: x.eta === undefined ? null : x.eta }
      : null
  };
}

/**
 * List a provider's models (GET {baseUrl}/models). Tolerates `{data:[...]}`, `{models:[...]}` or
 * a bare array. A local provider that is not running resolves to [] (fetch rejection, or a
 * 502/503/504 from the launcher proxy); every other failure rejects with LLMError.
 * @param {object} provider
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<object[]>} ModelInfo[]
 */
export async function listModels(provider, { signal } = {}) {
  if (!provider) throw new LLMError('bad_request', 'No provider selected');
  if (provider.kind === 'mock') {
    return [{
      id: 'mock', name: 'Offline test model', context: 8192, maxOutput: 1024, free: true, moderated: false,
      vision: false, imageOutput: false, pricePrompt: 0, priceCompletion: 0,
      description: 'Canned text, no network.', queue: null
    }];
  }
  if (!provider.baseUrl) throw new LLMError('bad_request', 'The provider has no base URL');
  if (signal && signal.aborted) throw new LLMError('aborted');
  const local = isLocalProvider(provider);
  let res;
  try {
    res = await doFetch(urlFor(provider, 'models'), {
      method: 'GET', headers: buildHeaders(provider, keyFor(provider), { json: false }), signal
    });
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw new LLMError('aborted');
    if (local) return [];
    throw new LLMError('network', undefined, { providerMessage: err && err.message ? err.message : '', cause: err });
  }
  if (!res.ok) {
    if (local && provider.useProxy && [502, 503, 504].includes(res.status)) return [];
    throw classifyHttpError(res.status, await readBodyText(res), res.headers);
  }
  const text = await readBodyText(res);
  if (signal && signal.aborted) throw new LLMError('aborted');
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LLMError('server', 'The model list is not JSON', { status: res.status, providerMessage: text.slice(0, 200) });
  }
  const list = Array.isArray(json) ? json : (json && (json.data || json.models)) || [];
  return Array.isArray(list) ? list.filter(Boolean).map((m) => mapModel(m, provider)).filter((m) => m.id) : [];
}

async function postJson(provider, path, body, signal) {
  let res;
  try {
    res = await doFetch(urlFor(provider, path), {
      method: 'POST', headers: buildHeaders(provider, keyFor(provider), { json: true }), body: JSON.stringify(body), signal
    });
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw new LLMError('aborted');
    throw new LLMError('network', undefined, { providerMessage: err && err.message ? err.message : '', cause: err });
  }
  const text = await readBodyText(res);
  if (signal && signal.aborted) throw new LLMError('aborted');
  if (!res.ok) return { ok: false, status: res.status, error: classifyHttpError(res.status, text, res.headers) };
  try {
    return { ok: true, json: JSON.parse(text) };
  } catch {
    throw new LLMError('server', 'The embeddings answer is not JSON', { status: res.status, providerMessage: text.slice(0, 200) });
  }
}

/**
 * Embedding vectors for texts (POST {baseUrl}/embeddings, OpenAI shape `{ model, input }` ->
 * `data[].embedding`). A local OpenAI-compatible server whose base ends in /v1 and has no
 * /embeddings route is tried once more on its native `api/embed` (Ollama: `{ embeddings }`). A mock
 * provider answers through its `embed(request)` function; a mock without one, and AI Horde, have no
 * embeddings and reject with LLMError('bad_request').
 * @param {{ provider: object, model?: string, input: string[], signal?: AbortSignal }} request
 * @returns {Promise<{ vectors: number[][], model: string }>}
 */
export async function embed({ provider, model = '', input, signal } = {}) {
  if (!provider) throw new LLMError('bad_request', 'No provider selected');
  const texts = (Array.isArray(input) ? input : [input]).map((t) => String(t ?? ''));
  if (signal && signal.aborted) throw new LLMError('aborted');
  if (provider.kind === 'horde') throw new LLMError('bad_request', 'AI Horde has no embeddings route');
  if (provider.kind === 'mock') {
    if (typeof provider.embed !== 'function') throw new LLMError('bad_request', 'This test provider has no embeddings');
    const r = await provider.embed({ model, input: texts, signal });
    const vectors = Array.isArray(r) ? r : (r && r.vectors) || [];
    return { vectors, model: (r && r.model) || model || 'mock' };
  }
  if (!provider.baseUrl) throw new LLMError('bad_request', 'The provider has no base URL');
  const body = model ? { model, input: texts } : { input: texts };
  const r = await postJson(provider, 'embeddings', body, signal);
  if (!r.ok && r.status === 404 && /\/v1\/?$/.test(String(provider.baseUrl))) {
    const native = { ...provider, baseUrl: String(provider.baseUrl).replace(/\/v1\/?$/, '') };
    const n = await postJson(native, 'api/embed', body, signal);
    if (n.ok && Array.isArray(n.json && n.json.embeddings)) {
      return { vectors: n.json.embeddings, model: (n.json && n.json.model) || model };
    }
  }
  if (!r.ok) throw r.error;
  const data = Array.isArray(r.json && r.json.data) ? r.json.data : null;
  if (!data) throw new LLMError('server', 'The embeddings answer has no data list');
  const vectors = new Array(texts.length).fill(null);
  data.forEach((d, i) => {
    const at = Number.isInteger(d && d.index) ? d.index : i;
    if (at >= 0 && at < vectors.length) vectors[at] = d && Array.isArray(d.embedding) ? d.embedding : null;
  });
  if (vectors.some((v) => !v)) throw new LLMError('server', 'The embeddings answer is missing vectors');
  return { vectors, model: String((r.json && r.json.model) || model || '') };
}

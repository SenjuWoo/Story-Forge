// Provider templates, request headers and URL rewriting. Re-exported by llm.js.

import { VERSION } from '../version.js';
import { deepClone } from './util.js';

const LOCAL_NOTE = 'Runs on this PC. Start the server and load a model first. Requests go through the Story Forge launcher (proxy) because local servers often block browser requests.';

function tpl(t) {
  const out = {
    useProxy: false, streaming: true, headers: {},
    keyHint: '', keyUrl: '', note: '', defaultModel: '', needsKey: false,
    ...t
  };
  Object.freeze(out.headers);
  return Object.freeze(out);
}

/**
 * Built-in provider templates (frozen; copy with providerFromTemplate). Each is a Provider
 * ({ id, kind, name, baseUrl, useProxy, streaming, headers }) plus
 * { keyHint, keyUrl, note, defaultModel, needsKey }. `horde` is the default (free, no key).
 * defaultModel values are dated suggestions; the live model list is the source of truth.
 */
export const PROVIDER_TEMPLATES = Object.freeze([
  tpl({
    id: 'horde', kind: 'horde', name: 'AI Horde (free, no key)', baseUrl: 'https://oai.aihorde.net/v1',
    // Streams (probed 2026-12-04): SSE comments report the queue until the text arrives.
    streaming: true, needsKey: false, keyUrl: 'https://aihorde.net/register',
    keyHint: 'Optional. The anonymous key 0000000000 works; a registered key gets queue priority.',
    note: 'Volunteer-run community GPUs. Free and keyless; replies can take a minute when the queue is long.'
  }),
  tpl({
    id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1',
    needsKey: true, keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-v1-...',
    defaultModel: 'openrouter/free',
    note: 'One key for hundreds of models. The free router and ":free" models cost nothing (with daily limits).'
  }),
  tpl({ id: 'lmstudio', kind: 'openai', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', useProxy: true, note: LOCAL_NOTE }),
  tpl({ id: 'ollama', kind: 'openai', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', useProxy: true, note: LOCAL_NOTE }),
  tpl({ id: 'koboldcpp', kind: 'openai', name: 'KoboldCpp', baseUrl: 'http://127.0.0.1:5001/v1', useProxy: true, note: LOCAL_NOTE }),
  tpl({ id: 'llamacpp', kind: 'openai', name: 'llama.cpp server', baseUrl: 'http://127.0.0.1:8080/v1', useProxy: true, note: LOCAL_NOTE }),
  // 0.5.0: the owner forges' llama-servers. Backroom checks replies (the second-opinion critic) and
  // Hermes Vision reads pictures; neither is offered as the writer by Setup.
  tpl({
    id: 'backroom', kind: 'openai', name: 'Backroom (second opinion)', baseUrl: 'http://127.0.0.1:8081/v1', useProxy: true,
    defaultModel: 'backroom-advisor', streaming: false,
    note: 'The Backroom forge\'s local uncensored advisor. Story Forge uses it as the second opinion on replies (Settings > Models > Second opinion); the launcher can start it.'
  }),
  tpl({
    id: 'hermes', kind: 'openai', name: 'Hermes Vision (picture reader)', baseUrl: 'http://127.0.0.1:8080/v1', useProxy: true,
    defaultModel: 'hermes-vision-uncensored', streaming: false,
    note: 'The Hermes Vision forge\'s local picture reader (Qwen3-VL). Used for the look check and reading pictures; it shares the graphics card with Backroom, so the launcher swaps them.'
  }),
  tpl({ id: 'textgen', kind: 'openai', name: 'text-generation-webui', baseUrl: 'http://127.0.0.1:5000/v1', useProxy: true, note: LOCAL_NOTE }),
  tpl({ id: 'tabby', kind: 'openai', name: 'TabbyAPI', baseUrl: 'http://127.0.0.1:5000/v1', useProxy: true, keyHint: 'TabbyAPI admin or API key from api_tokens.yml', note: LOCAL_NOTE }),
  tpl({
    id: 'custom', kind: 'openai', name: 'Custom (OpenAI-compatible)', baseUrl: '',
    keyHint: 'Only if the server needs one.',
    note: 'Any OpenAI-compatible /v1 endpoint. Turn on "Use proxy" for servers that block browser requests.'
  }),
  tpl({ id: 'mock', kind: 'mock', name: 'Offline test model', baseUrl: '', note: 'No network. Returns canned text; for trying the app and for tests.' })
]);

const PROVIDER_FIELDS = ['id', 'kind', 'name', 'baseUrl', 'useProxy', 'streaming', 'headers'];

/**
 * A fresh, mutable Provider from a template id. The provider id defaults to the template id
 * (so the first instance of a template has a stable key slot); pass `partial.id` for more.
 * Template-only fields are dropped; `templateId` records the origin.
 * @param {string} templateId
 * @param {object} [partial]
 * @returns {object|null} Provider, or null for an unknown template id
 */
export function providerFromTemplate(templateId, partial = {}) {
  const t = PROVIDER_TEMPLATES.find((p) => p.id === templateId);
  if (!t) return null;
  const out = { templateId: t.id };
  for (const k of PROVIDER_FIELDS) out[k] = deepClone(t[k]);
  return Object.assign(out, deepClone(partial));
}

/**
 * Template for a provider (by templateId, then id, then kind). Undefined when none matches.
 * @param {object} provider
 */
export function templateFor(provider) {
  if (!provider) return undefined;
  return PROVIDER_TEMPLATES.find((t) => t.id === provider.templateId)
    || PROVIDER_TEMPLATES.find((t) => t.id === provider.id)
    || PROVIDER_TEMPLATES.find((t) => t.kind === provider.kind && t.kind !== 'openai');
}

/**
 * True when the provider's base URL points at this machine (loopback). Proxied local providers
 * count as local.
 * @param {object} provider
 * @returns {boolean}
 */
export function isLocalProvider(provider) {
  if (!provider || !provider.baseUrl) return false;
  try {
    const host = new URL(provider.baseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '::1' || host === '0.0.0.0' || /^127\./.test(host);
  } catch {
    return false;
  }
}

/** `${base}/${path}` with exactly one slash between them. */
export function joinUrl(base, path) {
  return `${String(base || '').replace(/\/+$/, '')}/${String(path || '').replace(/^\/+/, '')}`;
}

/**
 * Rewrite an absolute URL for the local launcher proxy:
 * `http://127.0.0.1:1234/v1/models?x=1` -> `${proxyBase}/http/127.0.0.1:1234/v1/models?x=1`.
 * Non-absolute URLs are returned unchanged.
 * @param {string} url
 * @param {string} [proxyBase='/api/proxy']
 * @returns {string}
 */
export function proxyUrl(url, proxyBase = '/api/proxy') {
  let u;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const scheme = u.protocol.replace(/:$/, '');
  const path = u.pathname.replace(/^\/+/, '');
  return `${String(proxyBase).replace(/\/+$/, '')}/${scheme}/${u.host}/${path}${u.search}`;
}

/** Page origin for OpenRouter's HTTP-Referer; https://github.com/ outside a browser or on file://. */
export function pageOrigin() {
  const o = globalThis.location && globalThis.location.origin;
  return o && o !== 'null' && /^https?:/.test(o) ? o : 'https://github.com/';
}

/**
 * Request headers for a provider kind. Custom `provider.headers` are applied last.
 * - openrouter: Authorization (when a key is set), HTTP-Referer, X-Title
 * - horde: Authorization Bearer key or the anonymous 0000000000, Client-Agent
 * - openai: Authorization only when a key is set
 * @param {object} provider
 * @param {string} key
 * @param {{ json?: boolean, stream?: boolean }} [opts]
 * @returns {Record<string,string>}
 */
export function buildHeaders(provider, key, { json = true, stream = false } = {}) {
  const h = {};
  if (json) h['Content-Type'] = 'application/json';
  h.Accept = stream ? 'text/event-stream' : 'application/json';
  const kind = provider && provider.kind;
  if (kind === 'horde') {
    h.Authorization = `Bearer ${key || '0000000000'}`;
    h['Client-Agent'] = `StoryForge:${VERSION}:github`;
  } else {
    if (key) h.Authorization = `Bearer ${key}`;
    if (kind === 'openrouter') {
      h['HTTP-Referer'] = pageOrigin();
      h['X-Title'] = 'Story Forge';
    }
  }
  const extra = provider && provider.headers;
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '') h[k] = String(v);
  }
  return h;
}

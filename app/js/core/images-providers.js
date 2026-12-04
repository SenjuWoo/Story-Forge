// Image providers (SPEC 6.11): Pollinations, AI Horde, OpenRouter, Automatic1111, SwarmUI.
// Network goes through an injectable fetch; a direct fetch that fails at the network level is
// retried once through the launcher proxy when ctx.proxyBase is set. Every result becomes an Asset.

import { uid, nowIso, sleep, isAbortError } from './util.js';
import { bytesToBase64, base64ToBytes } from './cards.js';
import { proxyUrl } from './llm-providers.js';
import { VERSION } from '../version.js';

/** Image errors with a stable code: none | network | auth | rate_limit | failed | aborted. */
export class ImageError extends Error {
  constructor(code, message, info = {}) {
    super(message || code);
    this.name = code === 'aborted' ? 'AbortError' : 'ImageError';
    this.code = code;
    this.status = info.status || 0;
    this.retryAfter = info.retryAfter === undefined ? null : info.retryAfter;
    if (info.cause !== undefined) this.cause = info.cause;
  }
}

/** Image providers the settings can pick (settings.roles.image.providerId). */
export const IMAGE_PROVIDERS = Object.freeze([
  { id: 'pollinations', name: 'Pollinations', free: true, needsKey: false, local: false, note: 'Free, no key, no account. The default.' },
  { id: 'horde', name: 'AI Horde', free: true, needsKey: false, local: false, note: 'Free volunteer GPUs; anonymous works but queues can be long. A free key gets priority.' },
  { id: 'openrouter', name: 'OpenRouter', free: false, needsKey: true, local: false, note: 'Paid image models through your OpenRouter key.' },
  { id: 'a1111', name: 'Automatic1111 / Forge', free: true, needsKey: false, local: true, note: 'Your own Stable Diffusion WebUI started with --api.' },
  { id: 'swarmui', name: 'SwarmUI', free: true, needsKey: false, local: true, note: 'Your own SwarmUI server.' },
  { id: 'none', name: 'No images', free: true, needsKey: false, local: false, note: 'Image generation turned off.' }
]);

/** Defaults for settings.imageProviders. */
export const IMAGE_PROVIDER_DEFAULTS = Object.freeze({
  a1111: { baseUrl: 'http://127.0.0.1:7860' },
  swarmui: { baseUrl: 'http://127.0.0.1:7801' },
  openrouter: { providerId: 'openrouter' }
});

const HORDE = 'https://aihorde.net/api/v2';
const POLLINATIONS = 'https://image.pollinations.ai/prompt/';
const ANON_HORDE_KEY = '0000000000';

const floorTo = (v, m) => Math.max(64, Math.floor(v / m) * m);

/**
 * Fit a requested size to what a provider accepts. Horde: multiples of 64; anonymous at most 1024
 * on a side and 1024x1024 in area (scaled down proportionally); with a key 2048 a side and
 * 1536x1536 in area. Local and Pollinations: multiples of 8, 64..2048.
 * @returns {{ width: number, height: number }}
 */
export function fitImageSize(providerId, width, height, { keyed = false } = {}) {
  let w = Math.max(64, Number(width) || 1024);
  let h = Math.max(64, Number(height) || 1024);
  const cap = (maxSide, maxArea) => {
    const side = Math.max(w, h);
    if (side > maxSide) {
      w = (w * maxSide) / side;
      h = (h * maxSide) / side;
    }
    if (w * h > maxArea) {
      const k = Math.sqrt(maxArea / (w * h));
      w *= k;
      h *= k;
    }
  };
  if (providerId === 'horde') {
    if (keyed) cap(2048, 1536 * 1536);
    else cap(1024, 1024 * 1024);
    return { width: floorTo(w, 64), height: floorTo(h, 64) };
  }
  cap(2048, 2048 * 2048);
  return { width: floorTo(w, 8), height: floorTo(h, 8) };
}

/** Sniff an image mime type from magic bytes ('' when unknown). */
export function sniffMime(bytes) {
  const b = bytes || [];
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return '';
}

/**
 * Blob (or anything with arrayBuffer() and type) -> data URL. Works in browsers and Node.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
export async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = (blob.type && !/octet-stream/.test(blob.type) ? blob.type.split(';')[0] : '') || sniffMime(bytes) || 'application/octet-stream';
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/**
 * Data URL -> bytes (Uint8Array). Plain base64 is accepted too.
 * @param {string} dataUrl
 */
export function dataUrlToBytes(dataUrl) {
  return base64ToBytes(String(dataUrl || ''));
}

/** Mime type of a data URL ('' when none). */
export function dataUrlMime(dataUrl) {
  const m = /^data:([^;,]+)/.exec(String(dataUrl || ''));
  return m ? m[1] : '';
}

function b64ToDataUrl(b64, fallbackMime) {
  const s = String(b64 || '');
  if (s.startsWith('data:')) return s;
  let mime = fallbackMime;
  try {
    mime = sniffMime(base64ToBytes(s.slice(0, 24))) || fallbackMime;
  } catch {
    mime = fallbackMime;
  }
  return `data:${mime};base64,${s.replace(/\s+/g, '')}`;
}

function aborted(cause) {
  return new ImageError('aborted', 'Image generation was cancelled', { cause });
}

async function send(env, url, init = {}) {
  if (typeof env.fetchImpl !== 'function') throw new ImageError('network', 'No fetch implementation is available');
  if (env.signal && env.signal.aborted) throw aborted();
  const opts = { ...init, signal: init.signal === undefined ? env.signal : init.signal };
  try {
    return await env.fetchImpl(url, opts);
  } catch (err) {
    if ((env.signal && env.signal.aborted) || isAbortError(err)) throw aborted(err);
    if (env.proxyBase) {
      try {
        return await env.fetchImpl(proxyUrl(url, env.proxyBase), opts);
      } catch (err2) {
        if ((env.signal && env.signal.aborted) || isAbortError(err2)) throw aborted(err2);
        throw new ImageError('network', `Could not reach the image service, even through the local proxy (${err2.message || err2})`, { cause: err2 });
      }
    }
    throw new ImageError('network', `Could not reach the image service (${err.message || err}). A local server or the launcher proxy may be needed.`, { cause: err });
  }
}

async function ensureOk(res, label) {
  if (res.ok) return res;
  let body = '';
  try {
    body = await res.text();
  } catch {
    body = '';
  }
  let msg = body.slice(0, 300);
  try {
    const j = JSON.parse(body);
    msg = j.message || j.error?.message || j.error || j.detail || j.rc || msg;
  } catch {
    // keep raw text
  }
  const status = res.status;
  const h = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
  const retryAfter = h && Number.isFinite(Number(h)) ? Number(h) : null;
  if (status === 401 || status === 403) throw new ImageError('auth', `${label} refused the request (HTTP ${status})${msg ? `: ${msg}` : ''}`, { status });
  if (status === 429) throw new ImageError('rate_limit', `${label} is rate limiting${msg ? `: ${msg}` : ''}`, { status, retryAfter });
  throw new ImageError('failed', `${label} failed (HTTP ${status})${msg ? `: ${msg}` : ''}`, { status });
}

async function readJson(res, label) {
  try {
    return await res.json();
  } catch (err) {
    throw new ImageError('failed', `${label} sent an unreadable answer`, { cause: err });
  }
}

async function fetchImageData(env, url, label) {
  const res = await ensureOk(await send(env, url, { method: 'GET' }), label);
  const blob = await res.blob();
  const type = String(blob.type || (res.headers && res.headers.get && res.headers.get('content-type')) || '');
  if (/json|text|html/i.test(type)) {
    let text = '';
    try {
      text = await blob.text();
    } catch {
      text = '';
    }
    throw new ImageError('failed', `${label} sent text instead of an image${text ? `: ${text.slice(0, 200)}` : ''}`);
  }
  return blobToDataUrl(blob);
}

// ---------- providers ----------

async function pollinations(env, req) {
  const q = new URLSearchParams({
    width: String(req.width), height: String(req.height), seed: String(req.seed), nologo: 'true', private: 'true', model: env.model || ''
  });
  const url = `${POLLINATIONS}${encodeURIComponent(req.prompt)}?${q.toString()}`;
  return fetchImageData(env, url, 'Pollinations');
}

async function horde(env, req) {
  const headers = { 'Content-Type': 'application/json', apikey: env.key || ANON_HORDE_KEY, 'Client-Agent': `StoryForge:${VERSION}:github` };
  const body = {
    prompt: req.negative ? `${req.prompt} ### ${req.negative}` : req.prompt,
    params: { width: req.width, height: req.height, steps: 24, n: 1, seed: String(req.seed) },
    nsfw: true, censor_nsfw: false, r2: false, models: env.model ? [env.model] : []
  };
  const res = await ensureOk(await send(env, `${HORDE}/generate/async`, { method: 'POST', headers, body: JSON.stringify(body) }), 'AI Horde');
  const job = await readJson(res, 'AI Horde');
  const id = job && job.id;
  if (!id) throw new ImageError('failed', `AI Horde did not queue the image${job && job.message ? `: ${job.message}` : ''}`);
  const cancel = () => {
    // Best effort, without the aborted signal so the request actually goes out.
    try {
      Promise.resolve(env.fetchImpl(`${HORDE}/generate/status/${id}`, { method: 'DELETE', headers })).catch(() => {});
    } catch {
      // ignore
    }
  };
  const maxPolls = env.maxPolls || 400;
  try {
    for (let i = 0; ; i++) {
      if (i >= maxPolls) {
        cancel();
        throw new ImageError('failed', 'AI Horde took too long; the request was cancelled');
      }
      const st = await readJson(await ensureOk(await send(env, `${HORDE}/generate/check/${id}`, { method: 'GET', headers: { 'Client-Agent': headers['Client-Agent'] } }), 'AI Horde'), 'AI Horde');
      if (st.faulted) throw new ImageError('failed', 'An AI Horde worker failed on this image');
      if (st.is_possible === false) {
        cancel();
        throw new ImageError('failed', 'No AI Horde worker can make this image now (try a smaller size or another model)');
      }
      if (typeof env.onProgress === 'function') {
        env.onProgress({ wait: Number(st.wait_time) || 0, queue: Number(st.queue_position) || 0, done: !!st.done, processing: Number(st.processing) || 0 });
      }
      if (st.done) break;
      await sleep(env.pollMs, env.signal);
    }
  } catch (err) {
    if ((env.signal && env.signal.aborted) || isAbortError(err)) {
      cancel();
      throw aborted(err);
    }
    throw err;
  }
  const done = await readJson(await ensureOk(await send(env, `${HORDE}/generate/status/${id}`, { method: 'GET', headers: { 'Client-Agent': headers['Client-Agent'] } }), 'AI Horde'), 'AI Horde');
  const gen = done && Array.isArray(done.generations) ? done.generations[0] : null;
  if (!gen || !gen.img) throw new ImageError('failed', 'AI Horde finished without an image');
  if (/^https?:/i.test(gen.img)) return fetchImageData(env, gen.img, 'AI Horde');
  return b64ToDataUrl(gen.img, 'image/webp');
}

async function openrouter(env, req) {
  if (!env.key) throw new ImageError('auth', 'OpenRouter image generation needs an API key (Settings -> Providers)');
  const base = String(env.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const res = await ensureOk(await send(env, `${base}/images`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.key}`, 'X-Title': 'Story Forge' },
    body: JSON.stringify({ model: env.model, prompt: req.prompt, size: `${req.width}x${req.height}` })
  }), 'OpenRouter');
  const j = await readJson(res, 'OpenRouter');
  const d = j && Array.isArray(j.data) ? j.data[0] : null;
  if (d && d.b64_json) return b64ToDataUrl(d.b64_json, 'image/png');
  if (d && d.url) return /^data:/.test(d.url) ? d.url : fetchImageData(env, d.url, 'OpenRouter');
  throw new ImageError('failed', 'OpenRouter returned no image');
}

async function a1111(env, req) {
  const base = String(env.baseUrl || IMAGE_PROVIDER_DEFAULTS.a1111.baseUrl).replace(/\/+$/, '');
  const res = await ensureOk(await send(env, `${base}/sdapi/v1/txt2img`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: req.prompt, negative_prompt: req.negative || '', width: req.width, height: req.height, steps: 24, seed: req.seed })
  }), 'Automatic1111');
  const j = await readJson(res, 'Automatic1111');
  const img = j && Array.isArray(j.images) ? j.images[0] : null;
  if (!img) throw new ImageError('failed', 'Automatic1111 returned no image');
  return b64ToDataUrl(img, 'image/png');
}

async function swarmui(env, req) {
  const base = String(env.baseUrl || IMAGE_PROVIDER_DEFAULTS.swarmui.baseUrl).replace(/\/+$/, '');
  const json = { 'Content-Type': 'application/json' };
  const s = await readJson(await ensureOk(await send(env, `${base}/API/GetNewSession`, { method: 'POST', headers: json, body: '{}' }), 'SwarmUI'), 'SwarmUI');
  if (!s || !s.session_id) throw new ImageError('failed', `SwarmUI gave no session${s && s.error ? `: ${s.error}` : ''}`);
  const g = await readJson(await ensureOk(await send(env, `${base}/API/GenerateText2Image`, {
    method: 'POST', headers: json,
    body: JSON.stringify({ session_id: s.session_id, images: 1, prompt: req.prompt, negativeprompt: req.negative || '', width: req.width, height: req.height, model: env.model || undefined, seed: req.seed })
  }), 'SwarmUI'), 'SwarmUI');
  if (g && g.error) throw new ImageError('failed', `SwarmUI: ${g.error}`);
  const path = g && Array.isArray(g.images) ? g.images[0] : null;
  if (!path) throw new ImageError('failed', 'SwarmUI returned no image');
  if (/^data:/.test(path)) return path;
  const url = /^https?:/i.test(path) ? path : `${base}/${String(path).replace(/^\/+/, '')}`;
  return fetchImageData(env, url, 'SwarmUI');
}

const RUNNERS = { pollinations, horde, openrouter, a1111, swarmui };

/**
 * Generate one image with the configured image provider and return it as an Asset.
 * Provider: ctx.settings.roles.image.providerId (null -> pollinations); options from
 * ctx.settings.imageProviders over IMAGE_PROVIDER_DEFAULTS; keys from ctx.getKey(providerId).
 * @param {object} ctx { settings, getKey?, fetchImpl?, proxyBase? }
 * @param {{ prompt: string, negative?: string, width?: number, height?: number, seed?: number,
 *   signal?: AbortSignal, onProgress?: (p: { wait, queue, done, processing }) => void, pollMs?: number }} req
 * @returns {Promise<object>} Asset { id, kind: 'asset', mime, dataUrl, width, height, prompt, provider, createdAt, seed }
 */
export async function generateImage(ctx, { prompt, negative = '', width = 1024, height = 1024, seed, signal, onProgress, pollMs = 4000 } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const role = settings.roles && settings.roles.image;
  const providerId = (role && role.providerId) || 'pollinations';
  if (providerId === 'none') throw new ImageError('none', 'Image generation is turned off in Settings');
  const run = RUNNERS[providerId];
  if (!run) throw new ImageError('none', `Unknown image provider "${providerId}"`);
  const text = String(prompt || '').trim();
  if (!text) throw new ImageError('failed', 'An image needs a prompt');
  const conf = { ...IMAGE_PROVIDER_DEFAULTS, ...(settings.imageProviders || {}) };
  const own = { ...(IMAGE_PROVIDER_DEFAULTS[providerId] || {}), ...(conf[providerId] || {}) };
  const keyId = providerId === 'openrouter' ? own.providerId || 'openrouter' : providerId;
  let key = '';
  try {
    key = (ctx && typeof ctx.getKey === 'function' && ctx.getKey(keyId)) || '';
  } catch {
    key = '';
  }
  let baseUrl = own.baseUrl;
  if (providerId === 'openrouter') {
    const prov = Array.isArray(settings.providers) ? settings.providers.find((p) => p && p.id === keyId) : null;
    baseUrl = own.baseUrl || (prov && prov.baseUrl) || 'https://openrouter.ai/api/v1';
  }
  const size = fitImageSize(providerId, width, height, { keyed: !!key });
  const s = Number.isFinite(Number(seed)) ? Math.abs(Math.floor(Number(seed))) % 2147483647 : 1 + Math.floor((Date.now() % 2147483646));
  const env = {
    fetchImpl: (...a) => ((ctx && ctx.fetchImpl) ? ctx.fetchImpl(...a) : globalThis.fetch(...a)), proxyBase: ctx && ctx.proxyBase, signal, onProgress,
    pollMs: Math.max(0, Number(pollMs) || 0), key, model: (role && role.model) || own.model || '', baseUrl, maxPolls: ctx && ctx.imageMaxPolls
  };
  const req = { prompt: text, negative: String(negative || '').trim(), width: size.width, height: size.height, seed: s };
  const dataUrl = await run(env, req);
  return {
    id: uid('ast_'), kind: 'asset', mime: dataUrlMime(dataUrl) || 'image/png', dataUrl, width: size.width, height: size.height,
    prompt: text, provider: providerId, createdAt: nowIso(), seed: s
  };
}

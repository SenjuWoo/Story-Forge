// Image network plumbing shared by every image provider: the error type, byte helpers, the fetch
// wrapper with the launcher-proxy route, HTTP error mapping and the per-context caches. DOM-free.

import { isAbortError, sleep } from './util.js';
import { bytesToBase64, base64ToBytes } from './cards.js';
import { proxyUrl } from './llm-providers.js';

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

/** Sniff an image mime type from magic bytes ('' when unknown). */
export function sniffMime(bytes) {
  const b = bytes || [];
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  // Videos from picture-to-video routes: Matroska/WebM (EBML header) and MP4 ("ftyp" box).
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'video/mp4';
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

/** Base64 (or a data URL) -> data URL, mime sniffed from the first bytes. */
export function b64ToDataUrl(b64, fallbackMime) {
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

/** The base64 payload of a data URL (plain base64 passes through). */
export function dataUrlBase64(dataUrl) {
  const s = String(dataUrl || '');
  const i = s.indexOf(',');
  return s.startsWith('data:') && i >= 0 ? s.slice(i + 1) : s;
}

export function aborted(cause) {
  return new ImageError('aborted', 'Image generation was cancelled', { cause });
}

export const wasAborted = (env, err) => !!((env.signal && env.signal.aborted) || isAbortError(err) || (err && err.code === 'aborted'));

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/**
 * fetch through env.fetchImpl. Routes, in order:
 * - env.viaProxy (a local server and the launcher is there) or an origin that already needed the
 *   proxy: straight to `${proxyBase}/http/host/path`, one request per call;
 * - otherwise direct, and once more through the proxy when the direct request fails at the network
 *   level (CORS, server not reachable from the page) and env.proxyBase is set.
 * `init.signal === null` sends without the abort signal (used for cancel requests).
 */
export async function send(env, url, init = {}) {
  if (typeof env.fetchImpl !== 'function') throw new ImageError('network', 'No fetch implementation is available');
  const quiet = init.signal === null;
  if (!quiet && env.signal && env.signal.aborted) throw aborted();
  const opts = { ...init };
  if (quiet) delete opts.signal;
  else if (opts.signal === undefined && env.signal) opts.signal = env.signal;
  const proxied = env.state && env.state.proxied;
  const origin = originOf(url);
  const proxyFirst = env.proxyBase && /^https?:/i.test(url) && (env.viaProxy || (proxied && proxied.has(origin)));
  const label = env.label || 'the image service';
  if (proxyFirst) {
    try {
      return await env.fetchImpl(proxyUrl(url, env.proxyBase), opts);
    } catch (err) {
      if ((!quiet && wasAborted(env, err))) throw aborted(err);
      throw new ImageError('network', `Could not reach ${label} through the launcher (${err.message || err}). Is it running at ${origin}?`, { cause: err });
    }
  }
  try {
    return await env.fetchImpl(url, opts);
  } catch (err) {
    if (!quiet && wasAborted(env, err)) throw aborted(err);
    if (env.proxyBase && /^https?:/i.test(url)) {
      try {
        const res = await env.fetchImpl(proxyUrl(url, env.proxyBase), opts);
        if (proxied && origin) proxied.add(origin);
        return res;
      } catch (err2) {
        if (!quiet && wasAborted(env, err2)) throw aborted(err2);
        throw new ImageError('network', `Could not reach ${label}, even through the local proxy (${err2.message || err2})`, { cause: err2 });
      }
    }
    throw new ImageError('network', `Could not reach ${label} (${err.message || err}). A local server or the launcher proxy may be needed.`, { cause: err });
  }
}

/** Fire-and-forget request without the abort signal (cancel, interrupt). Never throws. */
export function sendQuiet(env, url, init = {}) {
  try {
    return Promise.resolve(send(env, url, { ...init, signal: null })).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

/** Response body as text ('' when unreadable). */
export async function readText(res) {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

export async function ensureOk(res, label) {
  if (res.ok) return res;
  const body = await readText(res);
  let msg = body.slice(0, 300);
  try {
    const j = JSON.parse(body);
    const m = j.message || (j.error && j.error.message) || j.error || j.detail || j.rc || msg;
    msg = typeof m === 'string' ? m : JSON.stringify(m).slice(0, 300);
  } catch {
    // keep raw text
  }
  const status = res.status;
  const h = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
  const retryAfter = h && Number.isFinite(Number(h)) ? Number(h) : null;
  if (status === 401 || status === 403) throw new ImageError('auth', `${label} refused the request (HTTP ${status})${msg ? `: ${msg}` : ''}`, { status });
  if (status === 429) throw new ImageError('rate_limit', `${label} is rate limiting${msg ? `: ${msg}` : ''}`, { status, retryAfter });
  if (status === 502 && /upstream_unreachable/.test(body)) throw new ImageError('network', `${label} is not running or not reachable (the launcher could not connect)`, { status });
  throw new ImageError('failed', `${label} failed (HTTP ${status})${msg ? `: ${msg}` : ''}`, { status });
}

export async function readJson(res, label) {
  try {
    return await res.json();
  } catch (err) {
    throw new ImageError('failed', `${label} sent an unreadable answer`, { cause: err });
  }
}

/** GET + ensureOk + JSON. */
export async function getJson(env, url, label, init = {}) {
  return readJson(await ensureOk(await send(env, url, { method: 'GET', ...init }), label), label);
}

/** POST a JSON body + ensureOk + JSON. */
export async function postJson(env, url, body, label, init = {}) {
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  return readJson(await ensureOk(await send(env, url, { method: 'POST', ...init, headers, body: JSON.stringify(body) }), label), label);
}

/** GET an image and return it as a data URL; text answers become a readable error. */
export async function fetchImageData(env, url, label) {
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

// ---------- per-context state ----------

const STATES = new WeakMap();

/**
 * Caches that belong to one app context (sessions, model lists, origins that needed the proxy).
 * Keyed on the ctx object so tests with fresh contexts never share them.
 * @param {object|null} ctx
 */
export function imageState(ctx) {
  const key = ctx && typeof ctx === 'object' ? ctx : null;
  if (!key) return { sessions: new Map(), lists: new Map(), proxied: new Set() };
  let s = STATES.get(key);
  if (!s) {
    s = { sessions: new Map(), lists: new Map(), proxied: new Set() };
    STATES.set(key, s);
  }
  return s;
}

/** Memoise an async list for `ms` milliseconds under `key` (refresh skips the cache). */
export async function cachedList(state, key, ms, refresh, load) {
  const hit = state.lists.get(key);
  if (!refresh && hit && Date.now() - hit.at < ms) return hit.value;
  const value = await load();
  state.lists.set(key, { at: Date.now(), value });
  return value;
}

/**
 * Run `work` while calling `tick` every `ms` (progress polling next to a long request). tick errors
 * are ignored; polling stops when work settles.
 */
export async function whilePolling(work, tick, ms, signal) {
  let done = false;
  // Own controller so a finished request also ends the pending timer (no dangling sleeps).
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  const loop = (async () => {
    while (!done) {
      try {
        await sleep(ms, stop.signal);
      } catch {
        return;
      }
      if (done) return;
      try {
        await tick();
      } catch {
        // progress is optional
      }
    }
  })();
  try {
    return await work;
  } finally {
    done = true;
    stop.abort();
    if (signal) signal.removeEventListener('abort', onAbort);
    loop.catch(() => {});
  }
}

/** Trim a base URL, default when empty. */
export const baseOf = (url, fallback) => String(url || fallback || '').trim().replace(/\/+$/, '');
/** Where a ComfyUI server's API lives: 0.50.0 calls the same routes without /api deprecated, older versions have both. */
export const comfyApi = (base) => (/\/api$/i.test(base) ? base : `${base}/api`);

/** Words of a model name/architecture compared without punctuation. */
/** The words of a model name: split at punctuation, camelCase and letter/digit borders, lowercased. */
export const nameTokens = (...parts) => parts.filter(Boolean).join(' ')
  .split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|(?<=[A-Za-z])(?=[0-9])|(?<=[0-9])(?=[A-Za-z])/)
  .filter(Boolean).map((s) => s.toLowerCase());

export const familyText = (...parts) => parts.filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]/g, '');

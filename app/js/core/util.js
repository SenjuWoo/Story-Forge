// Small DOM-free helpers shared by every core module.
// Importing this module has no side effects.

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Error used when an operation is cancelled through an AbortSignal.
 * Carries `name: 'AbortError'` (so it matches DOM conventions) and `code: 'aborted'`.
 */
export class AbortedError extends Error {
  constructor(message = 'Aborted') {
    super(message);
    this.name = 'AbortError';
    this.code = 'aborted';
  }
}

/**
 * True when `err` represents a cancellation (DOM AbortError, our AbortedError, or code 'aborted').
 * @param {unknown} err
 * @returns {boolean}
 */
export function isAbortError(err) {
  return !!err && (err.name === 'AbortError' || err.code === 'aborted' || err.code === 20);
}

/**
 * Unique id: prefix + 12 chars of [a-z0-9]. Uses crypto.getRandomValues when available.
 * @param {string} [prefix='']
 * @returns {string}
 */
export function uid(prefix = '') {
  const out = [];
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    // Rejection sampling: 252 is the largest multiple of 36 below 256, so values >= 252 would bias.
    while (out.length < 12) {
      const buf = c.getRandomValues(new Uint8Array(16));
      for (const b of buf) {
        if (b < 252 && out.length < 12) out.push(ID_ALPHABET[b % 36]);
      }
    }
  } else {
    for (let i = 0; i < 12; i++) out.push(ID_ALPHABET[Math.floor(Math.random() * 36)]);
  }
  return prefix + out.join('');
}

/**
 * Clamp a number into [min, max]. NaN becomes min.
 * @param {number} n
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(n, min, max) {
  const v = Number(n);
  if (Number.isNaN(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/**
 * Deep copy of plain data. Handles objects, arrays, Date, Map, Set, typed arrays and cycles;
 * functions and class instances other than those are copied by reference (so a provider object
 * carrying a mock `handler` can be cloned, unlike with structuredClone).
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepClone(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (ArrayBuffer.isView(value)) return value.slice();
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (value instanceof Map) {
    const m = new Map();
    seen.set(value, m);
    for (const [k, v] of value) m.set(deepClone(k, seen), deepClone(v, seen));
    return m;
  }
  if (value instanceof Set) {
    const s = new Set();
    seen.set(value, s);
    for (const v of value) s.add(deepClone(v, seen));
    return s;
  }
  if (Array.isArray(value)) {
    const arr = new Array(value.length);
    seen.set(value, arr);
    for (let i = 0; i < value.length; i++) arr[i] = deepClone(value[i], seen);
    return arr;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out = {};
  seen.set(value, out);
  for (const k of Object.keys(value)) out[k] = deepClone(value[k], seen);
  return out;
}

/** FNV-1a hash of a string to uint32; used to turn string seeds into numbers. */
function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Seeded RNG (mulberry32). `state` is a uint32 getter/setter so a simulation can persist and resume.
 * `shuffle(arr)` returns a new shuffled array and leaves the input untouched.
 * @param {number|string} seed
 * @returns {{ next(): number, int(n: number): number, pick<T>(arr: T[]): T|undefined,
 *   chance(p: number): boolean, shuffle<T>(arr: T[]): T[], state: number }}
 */
export function createRng(seed) {
  let s = typeof seed === 'string' ? hashString(seed) : (Number(seed) >>> 0);
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(n) {
      const m = Math.floor(Number(n));
      return m > 0 ? Math.floor(next() * m) : 0;
    },
    pick(arr) {
      if (!arr || !arr.length) return undefined;
      return arr[Math.floor(next() * arr.length)];
    },
    chance(p) {
      return next() < p;
    },
    shuffle(arr) {
      const a = Array.from(arr || []);
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
    get state() {
      return s;
    },
    set state(v) {
      s = Number(v) >>> 0;
    }
  };
}

/**
 * Rough token estimate: Math.ceil(length / 3.6). Empty or missing text -> 0.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (text === null || text === undefined) return 0;
  const s = String(text);
  return s.length ? Math.ceil(s.length / 3.6) : 0;
}

/**
 * Replace `{{name}}` macros from `vars`. Lookup is exact first, then case-insensitive.
 * Function values are called. Unknown macros (or undefined/null values) stay as written.
 * `{{// comment}}` blocks are removed, including multi-line ones.
 * @param {string} text
 * @param {Record<string, unknown>} [vars]
 * @returns {string}
 */
export function renderMacros(text, vars = {}) {
  if (!text) return text === undefined || text === null ? '' : String(text);
  const lower = {};
  for (const k of Object.keys(vars || {})) lower[k.toLowerCase()] = k;
  return String(text)
    .replace(/\{\{\/\/[\s\S]*?\}\}/g, '')
    .replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, name) => {
      let key = Object.prototype.hasOwnProperty.call(vars || {}, name) ? name : lower[name.toLowerCase()];
      if (key === undefined) return whole;
      let v = vars[key];
      if (typeof v === 'function') v = v(name);
      return v === undefined || v === null ? whole : String(v);
    });
}

/** Current time as an ISO string. @returns {string} */
export function nowIso() {
  return new Date().toISOString();
}

/**
 * Resolve after `ms`. Rejects with AbortedError when `signal` aborts (immediately if already aborted).
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new AbortedError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, Number(ms) || 0));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

// Han, Hiragana, Katakana and Hangul are written without spaces; count each character as a word.
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/**
 * Word count. Whitespace-separated words, with each CJK character counted as one word.
 * @param {string} text
 * @returns {number}
 */
export function wordCount(text) {
  if (!text) return 0;
  const s = String(text);
  const cjk = (s.match(CJK_RE) || []).length;
  const rest = s.replace(CJK_RE, ' ').match(/\S+/g);
  return cjk + (rest ? rest.length : 0);
}

/**
 * Trim text to roughly `maxTokens` (estimateTokens scale), cutting on a paragraph, sentence or word
 * edge. `from: 'start'` keeps the beginning of the text (cuts the end); `from: 'end'` keeps the
 * ending (cuts the beginning; use this for chat history and continuity). Text that fits is returned
 * unchanged; maxTokens <= 0 returns ''.
 * @param {string} text
 * @param {number} maxTokens
 * @param {{ from?: 'start'|'end' }} [opts]
 * @returns {string}
 */
export function truncateToTokens(text, maxTokens, { from = 'start' } = {}) {
  const s = text ? String(text) : '';
  if (!s) return '';
  if (!(maxTokens > 0)) return '';
  if (estimateTokens(s) <= maxTokens) return s;
  const budget = Math.max(1, Math.floor(maxTokens * 3.6));
  if (from === 'end') {
    const slice = s.slice(s.length - budget);
    const cut = findLeadingEdge(slice);
    return slice.slice(cut).trimStart();
  }
  const slice = s.slice(0, budget);
  const cut = findTrailingEdge(slice);
  return slice.slice(0, cut).trimEnd();
}

// Last good cut point in `slice` (keeping the start). Only accept edges in the back half so a
// single early paragraph break does not throw most of the budget away.
function findTrailingEdge(slice) {
  const min = Math.floor(slice.length * 0.5);
  const para = slice.lastIndexOf('\n\n');
  if (para >= min) return para;
  let best = -1;
  const re = /[.!?…。！？]["'”’)\]]*(?=\s|$)/g;
  let m;
  while ((m = re.exec(slice))) best = m.index + m[0].length;
  if (best >= min) return best;
  const ws = slice.search(/\s\S*$/);
  if (ws >= min) return ws;
  return slice.length;
}

// First good cut point in `slice` (keeping the end).
function findLeadingEdge(slice) {
  const max = Math.ceil(slice.length * 0.5);
  const para = slice.indexOf('\n\n');
  if (para >= 0 && para <= max) return para + 2;
  const m = /[.!?…。！？]["'”’)\]]*\s+/.exec(slice);
  if (m && m.index + m[0].length <= max) return m.index + m[0].length;
  const ws = slice.search(/\s/);
  if (ws >= 0 && ws <= max) return ws + 1;
  return 0;
}

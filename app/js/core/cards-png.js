// PNG text chunks, CRC32, base64 and UTF-8 helpers. Re-exported by cards.js (import from there).

/** Card/PNG failure. code: bad_png | bad_card | bad_preset. */
export class CardError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CardError';
    this.code = code;
  }
}

let CRC_TABLE = null; // built on first use (no work at import time)

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[n] = c >>> 0;
  }
  return CRC_TABLE;
}

/**
 * CRC-32 (IEEE, as used by PNG and ZIP).
 * @param {Uint8Array} bytes
 * @param {number} [start=0]
 * @param {number} [end=bytes.length]
 * @returns {number} unsigned 32-bit
 */
export function crc32(bytes, start = 0, end = bytes.length) {
  const t = crcTable();
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** UTF-8 encode a string. @returns {Uint8Array} */
export function utf8Encode(str) {
  return new TextEncoder().encode(String(str ?? ''));
}

/** UTF-8 decode bytes (invalid sequences become U+FFFD). @returns {string} */
export function utf8Decode(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 with padding. @param {Uint8Array} bytes @returns {string} */
export function bytesToBase64(bytes) {
  const parts = [];
  let chunk = '';
  const n = bytes.length;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    chunk += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
    if (chunk.length >= 8192) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (i < n) {
    const v = (bytes[i] << 16) | ((i + 1 < n ? bytes[i + 1] : 0) << 8);
    chunk += B64[v >> 18] + B64[(v >> 12) & 63] + (i + 1 < n ? B64[(v >> 6) & 63] : '=') + '=';
  }
  parts.push(chunk);
  return parts.join('');
}

/**
 * Decode base64. Tolerates whitespace, missing padding and the URL-safe alphabet; also accepts a
 * full `data:...;base64,` URL.
 * @param {string} str
 * @returns {Uint8Array}
 */
export function base64ToBytes(str) {
  let s = String(str ?? '');
  const comma = s.startsWith('data:') ? s.indexOf(',') : -1;
  if (comma >= 0) s = s.slice(comma + 1);
  s = s.replace(/[\s=]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (let i = 0; i < s.length; i++) {
    const v = B64.indexOf(s[i]);
    if (v < 0) throw new CardError('bad_card', 'Invalid base64 text');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function asBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  throw new CardError('bad_png', 'Expected PNG bytes');
}

/** Iterate PNG chunks: [{ type, start, dataStart, length, end }]. Throws CardError on damage. */
function chunks(bytes) {
  const b = asBytes(bytes);
  if (b.length < 8 || SIG.some((v, i) => b[i] !== v)) throw new CardError('bad_png', 'Not a PNG file');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  let p = 8;
  while (p + 8 <= b.length) {
    const length = dv.getUint32(p);
    const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const end = p + 12 + length;
    if (end > b.length) throw new CardError('bad_png', `PNG chunk ${type} is cut off`);
    out.push({ type, start: p, dataStart: p + 8, length, end });
    p = end;
    if (type === 'IEND') break;
  }
  return { b, list: out };
}

function latin1(bytes, from, to) {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Parse a tEXt or uncompressed iTXt chunk into [keyword, text], or null. */
function textChunk(b, c) {
  const d0 = c.dataStart;
  const d1 = c.dataStart + c.length;
  const nul = b.indexOf(0, d0);
  if (nul < 0 || nul >= d1) return null;
  const keyword = latin1(b, d0, nul);
  if (c.type === 'tEXt') return [keyword, latin1(b, nul + 1, d1)];
  // iTXt: keyword\0 compressionFlag compressionMethod languageTag\0 translatedKeyword\0 text
  const flag = b[nul + 1];
  if (flag !== 0) return null; // compressed iTXt is not supported (needs inflate)
  const langEnd = b.indexOf(0, nul + 3);
  if (langEnd < 0 || langEnd >= d1) return null;
  const transEnd = b.indexOf(0, langEnd + 1);
  if (transEnd < 0 || transEnd >= d1) return null;
  return [keyword, utf8Decode(b.subarray(transEnd + 1, d1))];
}

/**
 * Text metadata of a PNG: tEXt and uncompressed iTXt chunks as { keyword: text }.
 * Later chunks with the same keyword win. Throws CardError('bad_png') for non-PNG input.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {Record<string,string>}
 */
export function readPngText(bytes) {
  const { b, list } = chunks(bytes);
  const out = {};
  for (const c of list) {
    if (c.type !== 'tEXt' && c.type !== 'iTXt') continue;
    const kv = textChunk(b, c);
    if (kv) out[kv[0]] = kv[1];
  }
  return out;
}

function makeChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/**
 * Build a PNG chunk (length, type, data, CRC). Exported for tests and image tooling.
 * @param {string} type four ASCII letters
 * @param {Uint8Array} data
 * @returns {Uint8Array}
 */
export function pngChunk(type, data) {
  return makeChunk(type, data);
}

/**
 * Set a text chunk: removes tEXt/iTXt chunks with the same keyword and inserts a new one before
 * IEND. Latin-1 text is written as tEXt; anything else as uncompressed iTXt (UTF-8).
 * @param {Uint8Array|ArrayBuffer} bytes
 * @param {string} keyword
 * @param {string} text
 * @returns {Uint8Array} new PNG bytes
 */
export function writePngText(bytes, keyword, text) {
  const { b, list } = chunks(bytes);
  const iend = list.find((c) => c.type === 'IEND');
  if (!iend) throw new CardError('bad_png', 'The PNG has no IEND chunk');
  const str = String(text ?? '');
  const key = String(keyword).slice(0, 79);
  let chunk;
  if (/^[\x00-\xff]*$/.test(str)) {
    const data = new Uint8Array(key.length + 1 + str.length);
    for (let i = 0; i < key.length; i++) data[i] = key.charCodeAt(i) & 0xff;
    for (let i = 0; i < str.length; i++) data[key.length + 1 + i] = str.charCodeAt(i);
    chunk = makeChunk('tEXt', data);
  } else {
    const t = utf8Encode(str);
    const data = new Uint8Array(key.length + 5 + t.length);
    for (let i = 0; i < key.length; i++) data[i] = key.charCodeAt(i) & 0xff;
    // after keyword: \0, flag 0, method 0, empty language \0, empty translated keyword \0
    data.set(t, key.length + 5);
    chunk = makeChunk('iTXt', data);
  }
  const keep = [];
  keep.push(b.subarray(0, 8));
  for (const c of list) {
    if (c.type === 'IEND') break;
    if (c.type === 'tEXt' || c.type === 'iTXt') {
      const kv = textChunk(b, c);
      const kw = kv ? kv[0] : latin1(b, c.dataStart, Math.min(b.indexOf(0, c.dataStart), c.dataStart + c.length));
      if (kw === key) continue;
    }
    keep.push(b.subarray(c.start, c.end));
  }
  keep.push(chunk);
  keep.push(b.subarray(iend.start, iend.end));
  const total = keep.reduce((n, x) => n + x.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const x of keep) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

// Store-only ZIP writer (no compression). Re-exported by exporters.js.

import { crc32, utf8Encode } from './cards-png.js';

function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31),
    date: (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)
  };
}

function cleanName(name) {
  const n = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
  if (!n) throw new Error('A zip entry needs a name');
  return n;
}

/**
 * Build a ZIP archive with every entry stored uncompressed (method 0). Entry order is kept, so
 * an EPUB's `mimetype` can be first. Names are UTF-8 (flag bit 11); no data descriptors and no
 * extra fields. Strings are UTF-8 encoded.
 * @param {{ name: string, bytes: Uint8Array|string }[]} files
 * @param {{ date?: Date }} [opts] timestamp for every entry (default: now)
 * @returns {Uint8Array}
 */
export function zipStore(files, { date } = {}) {
  const { time, date: dday } = dosDateTime(date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date());
  const locals = [];
  const centrals = [];
  let offset = 0;
  const seen = new Set();
  for (const f of files || []) {
    const name = cleanName(f.name);
    if (seen.has(name)) throw new Error(`Duplicate zip entry "${name}"`);
    seen.add(name);
    const data = typeof f.bytes === 'string' ? utf8Encode(f.bytes) : f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes || 0);
    const nameBytes = utf8Encode(name);
    const crc = crc32(data);
    const nonAscii = /[^\x20-\x7e]/.test(name);
    const flags = nonAscii ? 0x0800 : 0;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, flags, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, dday, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, dday, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    // extra len, comment len, disk start, internal attrs, external attrs: all 0
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    locals.push(lh, data);
    centrals.push(ch);
    offset += lh.length + data.length;
  }
  if (offset > 0xffffffff || centrals.length > 0xffff) throw new Error('Archive too large for a plain zip');
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let o = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

// Face maths for talking portraits (ui/talking.js): pure functions over RGBA arrays and numbers. No
// DOM, no clock, no randomness without a seed, so every part runs and is tested in Node.
//
// - diffMask: where a painted blink / talk frame differs from its base picture (thresholded,
//   cleaned, dilated and feathered), so only that region is ever blended in.
// - findFace: a heuristic face finder for portraits and cut-out sprites: the head is the compact
//   skin-coloured mass in the upper middle of the subject, the eyes the pair of dark, aligned holes
//   in its upper half, the mouth the dark or red horizontal feature below them. Returns null when
//   unsure: a wrong face is worse than none.
// - marks: faces placed by hand (project.assetMarks), which beat detection.
// - blinks, the speech level follower and the syllable rhythm.
// See docs/LIVING.md, section "Talking portraits".

import { FACE_MOTION } from '../data/visuals.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/** Seeded PRNG (mulberry32): returns () => [0, 1). */
export function seededRandom(seed = 1) {
  let a = (Math.floor(Number(seed) || 1) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash01(i) {
  let h = Math.imul((i | 0) ^ 0x5bd1e995, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Stable 32-bit hash of a string (FNV-1a). */
export function hashString(s) {
  let a = 2166136261;
  const t = String(s || '');
  for (let i = 0; i < t.length; i++) a = Math.imul(a ^ t.charCodeAt(i), 16777619) >>> 0;
  return a >>> 0;
}

// ---------- pixels ----------

/**
 * Area-average downscale of RGBA so the long edge is at most `maxEdge` (a copy when smaller).
 * @returns {{ data: Uint8ClampedArray, width: number, height: number }}
 */
export function shrinkRGBA(data, width, height, maxEdge = FACE_MOTION.detect.edge) {
  const k = Math.min(1, maxEdge / Math.max(width, height, 1));
  const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
  if (w === width && h === height) return { data: new Uint8ClampedArray(data), width, height };
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = width / w, sy = height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < height; yy++) {
        for (let xx = x0; xx < x1 && xx < width; xx++) {
          const i = (yy * width + xx) * 4;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; n++;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { data: out, width: w, height: h };
}

/** Box blur of a Float32 field (separable, edge-clamped). */
function blur(field, w, h, r) {
  if (r < 1) return field;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) acc += field[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / (2 * r + 1);
      acc += field[row + Math.min(w - 1, x + r + 1)] - field[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Binary max filter (square, radius r) over a Uint8 0/1 field. */
function dilate(bin, w, h, r) {
  if (r < 1) return bin;
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r) && !v; k++) v = bin[y * w + k];
      tmp[y * w + x] = v;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let v = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r) && !v; k++) v = tmp[k * w + x];
      out[y * w + x] = v;
    }
  }
  return out;
}

function erode(bin, w, h, r) {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = bin[i] ? 0 : 1;
  const d = dilate(inv, w, h, r);
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? 0 : 1;
  return d;
}

/** A box { x, y, w, h } (normalised) in pixel bounds [x0, y0, x1, y1) of a w x h grid. */
function boxPx(box, w, h, grow = 0) {
  const gx = box.w * grow, gy = box.h * grow;
  return [
    Math.max(0, Math.floor((box.x - gx) * w)), Math.max(0, Math.floor((box.y - gy) * h)),
    Math.min(w, Math.ceil((box.x + box.w + gx) * w)), Math.min(h, Math.ceil((box.y + box.h + gy) * h))
  ];
}

// ---------- difference mask (painted frames) ----------

/**
 * Where `frame` differs from `base`: a soft mask (0..255 per pixel) that is safe to blend the frame
 * through. Per-pixel perceptual difference (luma, and chroma at 60 %, both on a 1 px blur so a
 * slight drift of the painted frame does not count), thresholded, opened (isolated specks go),
 * dilated and feathered. `regions` (normalised boxes, e.g. the eyes) limit it to where the frame is
 * meant to change; img2img frames drift everywhere a little, so this keeps the rest of the picture
 * from ever shimmering. Transparent-vs-opaque pixels count as different.
 * @param {ArrayLike<number>} base RGBA
 * @param {ArrayLike<number>} frame RGBA of the same size
 * @param {number} w
 * @param {number} h
 * @param {{ threshold?: number, dilate?: number, feather?: number, regions?: Array<{x,y,w,h}>|null, grow?: number }} [opts]
 * @returns {{ mask: Uint8ClampedArray, width: number, height: number, coverage: number, box: {x,y,w,h}|null }}
 *   coverage = share of the region (or the picture) the mask covers at half strength or more
 */
export function diffMask(base, frame, w, h, opts = {}) {
  const cfg = FACE_MOTION.diff;
  const threshold = num(opts.threshold, cfg.threshold);
  const dil = Math.max(0, Math.round(num(opts.dilate, cfg.dilate)));
  const fea = Math.max(0, Math.round(num(opts.feather, cfg.feather)));
  const n = w * h;
  const l1 = new Float32Array(n), l2 = new Float32Array(n);
  const cb1 = new Float32Array(n), cb2 = new Float32Array(n), cr1 = new Float32Array(n), cr2 = new Float32Array(n);
  const alphaDiff = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a1 = base[o + 3] >= 128, a2 = frame[o + 3] >= 128;
    if (a1 !== a2) alphaDiff[i] = 1;
    const ycc = (r, g, b) => [(0.299 * r + 0.587 * g + 0.114 * b) / 255, (-0.1687 * r - 0.3313 * g + 0.5 * b) / 255, (0.5 * r - 0.4187 * g - 0.0813 * b) / 255];
    const [y1, u1, v1] = a1 ? ycc(base[o], base[o + 1], base[o + 2]) : [0, 0, 0];
    const [y2, u2, v2] = a2 ? ycc(frame[o], frame[o + 1], frame[o + 2]) : [0, 0, 0];
    l1[i] = y1; l2[i] = y2; cb1[i] = u1; cb2[i] = u2; cr1[i] = v1; cr2[i] = v2;
  }
  const B = (f) => blur(f, w, h, 1);
  const [L1, L2, U1, U2, V1, V2] = [l1, l2, cb1, cb2, cr1, cr2].map(B);
  let bin = new Uint8Array(n);
  const inRegion = new Uint8Array(n);
  const regions = Array.isArray(opts.regions) ? opts.regions.filter(isObj) : null;
  if (regions && regions.length) {
    for (const r of regions) {
      const [x0, y0, x1, y1] = boxPx(r, w, h, num(opts.grow, 0.35));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) inRegion[y * w + x] = 1;
    }
  } else inRegion.fill(1);
  let regionCount = 0;
  for (let i = 0; i < n; i++) {
    if (!inRegion[i]) continue;
    regionCount++;
    const dl = Math.abs(L1[i] - L2[i]);
    const dc = Math.hypot(U1[i] - U2[i], V1[i] - V2[i]);
    const d = Math.max(dl, 0.6 * dc);
    if (alphaDiff[i] || d > threshold) bin[i] = 1;
  }
  bin = dilate(erode(bin, w, h, 1), w, h, 1); // opening: drift specks and single-pixel edges go
  bin = dilate(bin, w, h, dil);
  for (let i = 0; i < n; i++) if (!inRegion[i]) bin[i] = 0;
  const soft = new Float32Array(n);
  for (let i = 0; i < n; i++) soft[i] = bin[i];
  const fe = blur(soft, w, h, fea);
  const mask = new Uint8ClampedArray(n);
  let covered = 0, minX = w, minY = h, maxX = -1, maxY = -1;
  for (let i = 0; i < n; i++) {
    const v = fea ? fe[i] : soft[i];
    mask[i] = Math.round(v * 255);
    if (v >= 0.5 && inRegion[i]) covered++;
    if (v > 0.02) {
      const x = i % w, y = (i - x) / w;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return {
    mask, width: w, height: h,
    coverage: regionCount ? covered / regionCount : 0,
    box: maxX >= 0 ? { x: minX / w, y: minY / h, w: (maxX - minX + 1) / w, h: (maxY - minY + 1) / h } : null
  };
}

/** True when a diff mask is fit to use: something changed, and not most of the region (a wrong frame). */
export function maskUsable(m, maxCoverage = FACE_MOTION.diff.maxCoverage) {
  return !!(m && m.box && m.coverage > 0 && m.coverage <= maxCoverage);
}

// ---------- face finder ----------

function toYcc(data, n) {
  const Y = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n), A = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4, r = data[o], g = data[o + 1], b = data[o + 2];
    Y[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    Cb[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    Cr[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    A[i] = data[o + 3] / 255;
  }
  return { Y, Cb, Cr, A };
}

/** Skin likelihood 0..1 from YCbCr (soft version of the classic Cb 77-127 / Cr 133-173 box). */
function skinOf(y, cb, cr) {
  if (y < 0.1) return 0;
  const dcb = (cb - 107) / 13, dcr = (cr - 151) / 13;
  const d = dcb * dcb + dcr * dcr;
  const s = Math.exp(-0.5 * d);
  return cr < 134 || cr > 180 || cb > 132 || cb < 72 ? s * 0.2 : s;
}

/** Connected components of a 0/1 field (4-connected): [{ area, x0, y0, x1, y1, sx, sy }]. */
function components(bin, w, h) {
  const label = new Int32Array(w * h).fill(-1);
  const out = [];
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!bin[i] || label[i] >= 0) continue;
    const c = { area: 0, x0: w, y0: h, x1: 0, y1: 0, sx: 0, sy: 0, id: out.length };
    label[i] = c.id;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop();
      const x = j % w, y = (j - x) / w;
      c.area++; c.sx += x; c.sy += y;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const k of nb) if (k >= 0 && bin[k] && label[k] < 0) { label[k] = c.id; stack.push(k); }
    }
    out.push(c);
  }
  return { list: out, label };
}

function median(values) {
  if (!values.length) return 0;
  const s = Float32Array.from(values).sort();
  return s[s.length >> 1];
}

/**
 * The best window of size ww x wh inside [x0,x1) x [y0,y1) by the sum of `field` (summed-area table).
 * @returns {{ x: number, y: number, score: number, mean: number }}
 */
function bestWindow(field, w, h, x0, y0, x1, y1, ww, wh) {
  ww = Math.max(1, Math.min(ww, x1 - x0)); wh = Math.max(1, Math.min(wh, y1 - y0));
  const sat = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += field[y * w + x];
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
    }
  }
  const sum = (ax, ay, bx, by) => sat[by * (w + 1) + bx] - sat[ay * (w + 1) + bx] - sat[by * (w + 1) + ax] + sat[ay * (w + 1) + ax];
  let best = { x: x0, y: y0, score: -1 };
  for (let y = y0; y + wh <= y1; y++) {
    for (let x = x0; x + ww <= x1; x++) {
      const s = sum(x, y, x + ww, y + wh);
      if (s > best.score) best = { x, y, score: s };
    }
  }
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  best.mean = sum(x0, y0, x1, y1) / area * ww * wh; // what an average window would score
  return best;
}

/**
 * Find a face in a portrait or a cut-out sprite. Coordinates are normalised to the picture (0..1).
 * @param {ArrayLike<number>} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {{ minConfidence?: number, maxEdge?: number }} [opts]
 * @returns {{ head: {x,y,w,h}, eyes: [{x,y,w,h},{x,y,w,h}], mouth: {x,y,w,h}, confidence: number,
 *   method: 'heuristic', cutout: boolean }|null} null when no face is found with enough confidence
 */
export function findFace(data, width, height, opts = {}) {
  const minConfidence = num(opts.minConfidence, FACE_MOTION.detect.minConfidence);
  if (!data || !(width > 4 && height > 4)) return null;
  const small = shrinkRGBA(data, width, height, num(opts.maxEdge, FACE_MOTION.detect.edge));
  const { width: w, height: h } = small;
  const n = w * h;
  const { Y, Cb, Cr, A } = toYcc(small.data, n);
  // Subject: alpha when the picture is a cut-out, else the whole frame.
  let transparent = 0;
  for (let i = 0; i < n; i++) if (A[i] < 0.5) transparent++;
  const cutout = transparent > n * 0.04;
  let sx0 = 0, sy0 = 0, sx1 = w, sy1 = h;
  if (cutout) {
    sx0 = w; sy0 = h; sx1 = 0; sy1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (A[y * w + x] >= 0.5) { if (x < sx0) sx0 = x; if (x >= sx1) sx1 = x + 1; if (y < sy0) sy0 = y; if (y >= sy1) sy1 = y + 1; }
    if (sx1 <= sx0 || sy1 <= sy0) return null;
  }
  const sw = sx1 - sx0, sh = sy1 - sy0;
  // Skin map, smoothed, limited to the subject and its upper 75 %.
  const skin = new Float32Array(n);
  const yLimit = sy0 + sh * 0.75;
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i - x) / w;
    if (A[i] < 0.5 || y > yLimit || x < sx0 || x >= sx1) continue;
    skin[i] = skinOf(Y[i], Cb[i], Cr[i]);
  }
  const sm = blur(skin, w, h, 1);
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) bin[i] = sm[i] > 0.42 ? 1 : 0;
  const { list, label } = components(bin, w, h);
  // Head candidates: compact, centred, high skin masses of plausible size (best few are tried).
  const scx = sx0 + sw / 2;
  const cands = [];
  for (const c of list) {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    const frac = c.area / (sw * sh);
    if (frac < 0.003 || frac > 0.35 || bw < 6 || bh < 6) continue;
    const fill = c.area / (bw * bh);
    if (fill < 0.25) continue;
    const cx = c.sx / c.area, cy = c.sy / c.area;
    const centred = 1 - Math.min(1, Math.abs(cx - scx) / (sw * 0.45));
    const high = 1 - Math.min(1, Math.max(0, (cy - sy0) / sh - 0.1) / 0.65);
    const size = Math.min(1, frac / 0.02);
    c.score = 0.35 * centred + 0.35 * high + 0.3 * size;
    cands.push(c);
  }
  // The face is the highest skin mass near the middle: hands, arms, a chest or a skin-coloured coat
  // sit below it, so only the two highest centred candidates are tried.
  const centredCands = cands.filter((c) => Math.abs(c.sx / c.area - scx) < sw * 0.36).sort((a, b) => a.y0 - b.y0).slice(0, 2);
  let best = null;
  for (const c of centredCands) {
    const r = faceInHead(c, { w, h, Y, Cr, A, label });
    if (!r) continue;
    const eyeLine = (r.eyes[0][1] + r.eyes[0][3] / 2 - sy0) / sh;
    if (eyeLine > 0.55) continue; // eyes in the lower half of a figure are not eyes
    if (!best || r.score > best.score) best = r;
  }
  if (!best) return null;
  const confidence = clamp01(best.score);
  if (!(confidence >= minConfidence)) return null;
  const nb = (x, y, bw, bh) => ({ x: clamp01(x / w), y: clamp01(y / h), w: Math.min(1, bw / w), h: Math.min(1, bh / h) });
  return {
    head: nb(...best.head),
    eyes: [nb(...best.eyes[0]), nb(...best.eyes[1])],
    mouth: nb(...best.mouth),
    confidence: +confidence.toFixed(3),
    method: 'heuristic',
    cutout
  };
}

/**
 * Eyes and mouth inside one head candidate (a skin component). The eyes are the pair of "holes" in
 * the skin (pixels inside the face outline that are not skin: eye whites, irises, lashes) that are
 * alike in size, level with each other, symmetric about the face and full of contrast; the mouth
 * is the strongest dark-or-red horizontal window about one eye distance below them.
 * Returns pixel boxes [x, y, w, h] and a score 0..1, or null.
 */
function faceInHead(c, { w, h, Y, Cr, A, label }) {
  const id = c.id;
  const x0 = c.x0, y0 = c.y0, bw = c.x1 - c.x0 + 1;
  // A neck or open collar makes the component tall: the face is about 1.45 x its upper width.
  let maxW = 0;
  const rows = [];
  for (let y = c.y0; y <= c.y1; y++) {
    let l = -1, r = -1;
    for (let x = c.x0; x <= c.x1; x++) if (label[y * w + x] === id) { if (l < 0) l = x; r = x; }
    rows.push([l, r]);
    if (y - c.y0 < (c.y1 - c.y0 + 1) * 0.4 && r - l + 1 > maxW) maxW = r - l + 1;
  }
  const hh = Math.max(6, Math.min(c.y1 - c.y0 + 1, Math.round(maxW * 1.45)));
  // Columns: topmost and bottommost skin row (holes must be enclosed vertically too).
  const top = new Int32Array(bw).fill(-1), bot = new Int32Array(bw).fill(-1);
  for (let y = y0; y < y0 + hh; y++) for (let x = x0; x < x0 + bw; x++) if (label[y * w + x] === id) { if (top[x - x0] < 0) top[x - x0] = y; bot[x - x0] = y; }
  const holes = new Uint8Array(w * h);
  for (let y = y0; y < y0 + hh; y++) {
    const [l, r] = rows[y - y0];
    if (l < 0) continue;
    for (let x = l + 1; x < r; x++) {
      const i = y * w + x;
      // Enclosed by skin left, right and below; not above, since hair or a hood shadow often meets
      // the eyes from above.
      if (label[i] !== id && A[i] >= 0.5 && y < bot[x - x0]) holes[i] = 1;
    }
  }
  // Skin statistics of this face.
  const ls = [], crs = [];
  for (let y = y0; y < y0 + hh; y++) for (let x = x0; x < x0 + bw; x++) { const i = y * w + x; if (label[i] === id) { ls.push(Y[i]); crs.push(Cr[i]); } }
  const skinL = Math.max(0.12, median(ls)), skinCr = median(crs);
  // Blobs of the hole map as it is, and once eroded: an eye that touches hair or a shadow above
  // comes apart from it after one erosion.
  const eroded = erode(holes, w, h, 1);
  const hl = [...components(holes, w, h).list, ...components(eroded, w, h).list.map((b) => ({ ...b, src: eroded }))];
  const area = bw * hh;
  const eyesC = [];
  for (const b of hl) {
    const map = b.src || holes;
    const ww = b.x1 - b.x0 + 1, hb = b.y1 - b.y0 + 1;
    const cy = b.sy / b.area, cx = b.sx / b.area;
    const rel = (cy - y0) / hh;
    if (b.area < 2 || b.area > area * 0.08 || ww < 2 || rel < 0.05 || rel > 0.7 || ww / hb > 6 || hb / ww > 2.2) continue;
    let s = 0, s2 = 0, n = 0;
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) { const i = y * w + x; if (map[i]) { s += Y[i]; s2 += Y[i] * Y[i]; n++; } }
    const mean = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
    const dark = clamp01((skinL - mean) / skinL);
    // An eye holds both dark (iris, lashes) and light (the white, a catch light): contrast counts
    // more than darkness, so a uniformly dark under-eye shadow or brow scores low.
    let lo = 1, hi = 0;
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) { const i = y * w + x; if (map[i]) { if (Y[i] < lo) lo = Y[i]; if (Y[i] > hi) hi = Y[i]; } }
    const range = hi - lo;
    b.eyeness = 0.3 * clamp01(dark * 1.8) + 0.35 * clamp01(sd * 5) + 0.35 * clamp01((range - 0.15) * 2.5);
    b.cx = cx; b.cy = cy; b.ww = ww; b.hb = hb;
    eyesC.push(b);
  }
  let pair = null, ps = 0;
  const hcx = x0 + bw / 2;
  for (let i = 0; i < eyesC.length; i++) {
    for (let j = 0; j < eyesC.length; j++) {
      const a = eyesC[i], b = eyesC[j];
      if (a.cx >= b.cx) continue;
      const align = 1 - Math.min(1, Math.abs(a.cy - b.cy) / (hh * 0.08));
      const sep = (b.cx - a.cx) / bw;
      if (align <= 0 || sep < 0.2 || sep > 0.75) continue;
      const sym = 1 - Math.min(1, Math.abs((a.cx + b.cx) / 2 - hcx) / (bw * 0.2));
      const alike = Math.min(a.area, b.area) / Math.max(a.area, b.area);
      const score = 0.25 * align + 0.2 * sym + 0.15 * alike + 0.4 * Math.min(a.eyeness, b.eyeness);
      if (score > ps) { ps = score; pair = [a, b]; }
    }
  }
  if (!pair || ps < 0.35) return null;
  const [L, R] = pair;
  const D = R.cx - L.cx;
  const eyeY = (L.cy + R.cy) / 2, midX = (L.cx + R.cx) / 2;
  // Skin starts at most a forehead above the eyes (hair, a hood or a hat cover the rest); a pair of
  // "eyes" far below the top of the skin mass is a pocket on a coat, not a face.
  if (eyeY - y0 > 1.7 * D) return null;
  const eyeBox = (b) => {
    const ew = Math.min(D * 0.62, Math.max(b.ww * 1.35, D * 0.4)), eh = Math.min(D * 0.38, Math.max(b.hb * 1.6, D * 0.2));
    return [b.cx - ew / 2, b.cy - eh / 2, ew, eh];
  };
  // Mouth: dark or red, a little below one eye distance under the eye line.
  const mf = new Float32Array(w * h);
  // (from 0.62 D: the shadow under the nose sits higher and must not win)
  const my0 = Math.round(eyeY + 0.62 * D), my1 = Math.min(h, Math.round(eyeY + 1.45 * D));
  const mx0 = Math.max(0, Math.round(midX - 0.6 * D)), mx1 = Math.min(w, Math.round(midX + 0.6 * D));
  for (let y = Math.max(0, my0 - 1); y < Math.min(h, my1 + 1); y++) {
    for (let x = mx0; x < mx1; x++) {
      const i = y * w + x;
      if (A[i] < 0.5) continue;
      const d = clamp01((skinL - Y[i]) / skinL);
      mf[i] = Math.max(d, clamp01((Cr[i] - skinCr - 3) / 16) * 0.9) * (label[i] === id ? 0.5 : 1);
    }
  }
  const mw = Math.max(2, Math.round(D * 0.75)), mh = Math.max(2, Math.round(D * 0.18));
  let mouth = [midX - mw / 2, eyeY + 0.95 * D - mh / 2, mw, mh];
  let mc = 0;
  if (my1 - my0 >= mh && mx1 - mx0 >= mw) {
    const M = bestWindow(mf, w, h, mx0, my0, mx1, my1, mw, mh);
    mc = clamp01((M.score - M.mean) / Math.max(1e-6, mw * mh * 0.15));
    const off = Math.abs(M.x + mw / 2 - midX) / D;
    if (mc > 0.2 && off < 0.3) mouth = [M.x, M.y - mh * 0.25, mw, mh * 1.5];
    else mc *= 0.3;
  }
  const score = 0.2 * Math.min(1, c.score / 0.7) + 0.55 * Math.min(1, ps / 0.8) + 0.25 * mc;
  return { score, head: [x0, y0, bw, hh], eyes: [eyeBox(L), eyeBox(R)], mouth };
}
// ---------- marks (the face placed by hand) ----------

/**
 * Normalise hand-placed face marks: `{ eyes: [[x,y],[x,y]], mouth: [x,y], size }`, all 0..1 of
 * the picture; eyes sorted left to right; size = eye width (default 45 % of the eye distance).
 * @returns {{ eyes: number[][], mouth: number[], size: number }|null} null when incomplete
 */
export function normMarks(m) {
  if (!isObj(m)) return null;
  const pt = (p) => (Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])) ? [clamp01(Number(p[0])), clamp01(Number(p[1]))] : null);
  const eyes = Array.isArray(m.eyes) ? m.eyes.map(pt).filter(Boolean) : [];
  const mouth = pt(m.mouth);
  if (eyes.length < 2 || !mouth) return null;
  const [a, b] = eyes[0][0] <= eyes[1][0] ? [eyes[0], eyes[1]] : [eyes[1], eyes[0]];
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const size = Number.isFinite(Number(m.size)) && Number(m.size) > 0 ? Math.min(0.5, Number(m.size)) : Math.max(0.01, +(dist * 0.45).toFixed(4));
  const r4 = (v) => +v.toFixed(4);
  return { eyes: [a.map(r4), b.map(r4)], mouth: mouth.map(r4), size: r4(size) };
}

/**
 * A face from marks, in the same shape findFace returns (method 'marks', confidence 1). Boxes
 * are sized from `size` and the picture's aspect (eye boxes are 0.6 as tall as wide).
 * @param {object} marks
 * @param {number} [aspect=1] picture width / height
 */
export function faceFromMarks(marks, aspect = 1) {
  const m = normMarks(marks);
  if (!m) return null;
  const a = aspect > 0 ? aspect : 1;
  const ew = m.size, eh = m.size * 0.6 * a;
  const box = (p, bw, bh) => ({ x: clamp01(p[0] - bw / 2), y: clamp01(p[1] - bh / 2), w: bw, h: bh });
  const eyes = [box(m.eyes[0], ew, eh), box(m.eyes[1], ew, eh)];
  const mouth = box(m.mouth, m.size * 1.35, m.size * 0.42 * a);
  const top = Math.min(m.eyes[0][1], m.eyes[1][1]) - m.size * 1.6 * a;
  const span = m.eyes[1][0] - m.eyes[0][0];
  const head = { x: clamp01(m.eyes[0][0] - span * 0.75), y: clamp01(top), w: Math.min(1, span * 2.5), h: Math.min(1, (m.mouth[1] - top) * 1.35) };
  return { head, eyes, mouth, confidence: 1, method: 'marks', cutout: false };
}

/**
 * The face a talking portrait uses: marks placed by hand always win over a detected face; a
 * detected face below `minConfidence` is not used. null when neither is there.
 * @param {object|null} marks
 * @param {object|null} detected findFace / FaceDetector result
 * @param {number} [aspect=1] picture width / height
 * @param {number} [minConfidence] FACE_MOTION.detect.minConfidence
 */
export function chooseFace(marks, detected, aspect = 1, minConfidence = FACE_MOTION.detect.minConfidence) {
  const fromMarks = marks ? faceFromMarks(marks, aspect) : null;
  if (fromMarks) return fromMarks;
  return detected && Number(detected.confidence) >= minConfidence ? detected : null;
}

/** The marks of a picture (project.assetMarks[assetId], normalised) or null. */
export function assetMarksFor(project, assetId) {
  const all = project && isObj(project.assetMarks) ? project.assetMarks : null;
  return all && assetId ? normMarks(all[assetId]) : null;
}

/** Store (or with null, forget) the marks of a picture. Mutates the project; returns what was stored. */
export function setAssetMarks(project, assetId, marks) {
  if (!project || !assetId) return null;
  if (!isObj(project.assetMarks)) project.assetMarks = {};
  const m = marks ? normMarks(marks) : null;
  if (m) project.assetMarks[assetId] = m;
  else delete project.assetMarks[assetId];
  return m;
}

/** Normalise project.assetMarks: entries that are not valid marks are dropped. */
export function normAssetMarks(all) {
  const out = {};
  for (const [id, m] of Object.entries(isObj(all) ? all : {})) {
    const n = normMarks(m);
    if (id && n) out[id] = n;
  }
  return out;
}

/** Marks from a face (to start "Mark the face" where detection put it). */
export function marksFromFace(face) {
  if (!face || !Array.isArray(face.eyes) || face.eyes.length < 2 || !face.mouth) return null;
  const c = (b) => [b.x + b.w / 2, b.y + b.h / 2];
  return normMarks({ eyes: face.eyes.map(c), mouth: c(face.mouth), size: (face.eyes[0].w + face.eyes[1].w) / 2 });
}

// ---------- blinks ----------

/**
 * Blinks between `from` and `to` seconds: [{ start, end }], sorted, never overlapping. Intervals
 * between blinks are min..max seconds; with chance `double` a second blink follows after `doubleGap`.
 * Deterministic for a seed.
 * @param {number} seed
 * @param {number} from
 * @param {number} to
 * @param {object} [cfg] FACE_MOTION.blink
 */
export function planBlinks(seed, from, to, cfg = FACE_MOTION.blink) {
  const rnd = seededRandom(seed);
  const dur = cfg.close + cfg.hold + cfg.open;
  const out = [];
  let t = from + cfg.min * 0.5 + rnd() * (cfg.max - cfg.min) * 0.5;
  while (t < to) {
    out.push({ start: t, end: t + dur });
    let next = t + dur;
    if (rnd() < cfg.double) {
      const s = next + cfg.doubleGap;
      out.push({ start: s, end: s + dur });
      next = s + dur;
    }
    t = next + cfg.min + rnd() * (cfg.max - cfg.min) - dur;
    if (t < next + 0.5) t = next + 0.5;
  }
  return out;
}

/** Lid closure 0..1 of one blink at time t: quick close, a short hold, a slower open (eased). */
export function blinkAmount(blink, t, cfg = FACE_MOTION.blink) {
  if (!blink || t < blink.start || t > blink.end) return 0;
  const u = t - blink.start;
  const ease = (x) => x * x * (3 - 2 * x);
  if (u < cfg.close) return ease(u / cfg.close);
  if (u < cfg.close + cfg.hold) return 1;
  return ease(1 - Math.min(1, (u - cfg.close - cfg.hold) / cfg.open));
}

/**
 * A stateful blinker for a running clock: `amount(t)` (t only grows), `trigger(t)` blinks now
 * unless a blink is running. Seeded, so tests can replay it.
 * @param {number} [seed=1]
 * @param {object} [cfg] FACE_MOTION.blink
 */
export function createBlinker(seed = 1, cfg = FACE_MOTION.blink) {
  const rnd = seededRandom(seed);
  const dur = cfg.close + cfg.hold + cfg.open;
  let cur = null;
  let queued = null; // the second half of a double blink
  let next = cfg.min * 0.5 + rnd() * (cfg.max - cfg.min) * 0.5;
  const schedule = (end) => { next = end + Math.max(0.5, cfg.min + rnd() * (cfg.max - cfg.min) - dur); };
  const start = (t) => {
    cur = { start: t, end: t + dur };
    if (rnd() < cfg.double) queued = t + dur + cfg.doubleGap;
  };
  return {
    amount(t) {
      if (cur && t > cur.end) {
        const end = cur.end;
        cur = null;
        if (queued === null) schedule(end);
      }
      if (!cur && queued !== null && t >= queued) { cur = { start: queued, end: queued + dur }; queued = null; }
      if (!cur && queued === null && t >= next) start(t);
      return cur ? blinkAmount(cur, t, cfg) : 0;
    },
    /** Blink now (ignored while a blink is running). Returns true when it started. */
    trigger(t) {
      if (cur || queued !== null) return false;
      cur = { start: t, end: t + dur };
      return true;
    },
    get busy() { return !!cur || queued !== null; },
    get nextAt() { return next; }
  };
}

// ---------- speech level ----------

/**
 * Follows a level (0..1) with a quick attack and a slower release, so a mouth opens on a syllable
 * and closes smoothly. `step(target, dt)` returns the new value.
 * @param {{ attack?: number, release?: number }} [cfg] rates per second
 */
export function createLevelFollower(cfg = FACE_MOTION.follow) {
  const attack = num(cfg.attack, FACE_MOTION.follow.attack), release = num(cfg.release, FACE_MOTION.follow.release);
  let v = 0;
  return {
    step(target, dt) {
      const t = clamp01(num(target));
      const d = Math.max(0, num(dt));
      const rate = t > v ? attack : release;
      v += (t - v) * (1 - Math.exp(-rate * d));
      v = clamp01(v);
      return v;
    },
    get value() { return v; },
    reset() { v = 0; }
  };
}

/**
 * A plausible syllable rhythm when there is no audio to follow: about `rate` syllables a second,
 * each a rounded pulse with its own strength, and a short pause after roughly every `wordEvery`
 * syllables. A pure function of time and seed (0..1).
 * @param {number} t seconds since speaking began
 * @param {number} [seed=1]
 * @param {object} [cfg] FACE_MOTION.syllable
 */
export function syllableLevel(t, seed = 1, cfg = FACE_MOTION.syllable) {
  if (!(t >= 0)) return 0;
  const k = Math.floor(t * cfg.rate);
  const phase = t * cfg.rate - k;
  const s = (seed | 0) * 7919;
  if (hash01(k * 3 + s) < 1 / cfg.wordEvery && phase < 0.85) return 0; // a gap between words
  const amp = 0.45 + 0.55 * hash01(k * 3 + 1 + s);
  return amp * Math.pow(Math.sin(Math.PI * phase), 1.4);
}

/** Mouth opening from a level with a little jitter so it reads as syllables (0..1). */
export function mouthOpening(level, t, seed = 1, jitter = FACE_MOTION.mouth.jitter) {
  const l = clamp01(num(level));
  if (l <= 0) return 0;
  const k = Math.floor(t * 13), f = t * 13 - k;
  const n = hash01(k + seed * 31) * (1 - f) + hash01(k + 1 + seed * 31) * f; // 0..1, smooth
  return clamp01(l * (1 - jitter + jitter * 2 * n));
}

/** Rough syllable count of a text (vowel groups), for pulsing with streamed text. */
export function syllablesIn(text) {
  const m = String(text || '').toLowerCase().match(/[aeiouyà-ÿ]+/g);
  return m ? m.length : 0;
}

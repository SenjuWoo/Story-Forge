// Pseudo-depth and motion-mask estimation for living images.
//
// Everything here is a pure function over typed arrays: no DOM, no canvas, no globals. The browser
// side (living.js) downsizes the picture to ~256 px on the long edge, reads its ImageData and calls
// `analyzeImage`. Node tests call the same functions on synthetic pictures.
//
// Fields are Float32Array of length w * h, row-major, y = 0 at the top, values nominally 0..1.
// Depth convention: 1 = near the viewer, 0 = far away.

/** Long edge of the analysis picture in pixels. */
export const ANALYSIS_EDGE = 256;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Box-filter downscale of RGBA pixels so the long edge is at most `maxEdge`.
 * @param {Uint8ClampedArray|Uint8Array} data RGBA bytes
 * @param {number} width
 * @param {number} height
 * @param {number} [maxEdge=256]
 * @returns {{ data: Uint8ClampedArray, width: number, height: number }}
 */
export function downscaleRGBA(data, width, height, maxEdge = ANALYSIS_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) {
        let i = (sy * width + x0) * 4;
        for (let sx = x0; sx < x1; sx++, i += 4) {
          r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; n++;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Rec. 709 luma (gamma-encoded) and HSV-style saturation per pixel.
 * @param {Uint8ClampedArray|Uint8Array} data RGBA bytes
 * @param {number} w
 * @param {number} h
 * @returns {{ luma: Float32Array, sat: Float32Array }}
 */
export function lumaSat(data, w, h) {
  const n = w * h;
  const luma = new Float32Array(n);
  const sat = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    luma[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sat[p] = mx > 1e-4 ? (mx - mn) / mx : 0;
  }
  return { luma, sat };
}

/**
 * Separable box blur with clamped edges, repeated `passes` times (3 passes ~ gaussian).
 * @param {Float32Array} field
 * @param {number} w
 * @param {number} h
 * @param {number} radius in pixels (0 returns a copy)
 * @param {number} [passes=1]
 * @returns {Float32Array}
 */
export function boxBlur(field, w, h, radius, passes = 1) {
  let src = Float32Array.from(field);
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return src;
  let dst = new Float32Array(src.length);
  const norm = 1 / (2 * r + 1);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += src[row + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        dst[row + x] = acc * norm;
        acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
    [src, dst] = [dst, src];
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += src[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = acc * norm;
        acc += src[Math.min(h - 1, y + r + 1) * w + x] - src[Math.max(0, y - r) * w + x];
      }
    }
    [src, dst] = [dst, src];
  }
  return src;
}

/**
 * Edge-aware smoothing: domain-transform recursive filter (Gastal & Oliveira 2011) guided by `guide`
 * (usually luma). Smooths strongly inside regions, stops at strong guide edges, O(n) per pass.
 * @param {Float32Array} field
 * @param {Float32Array} guide same size, 0..1
 * @param {number} w
 * @param {number} h
 * @param {{ sigmaS?: number, sigmaR?: number, iterations?: number }} [opts]
 * @returns {Float32Array}
 */
export function edgeAwareSmooth(field, guide, w, h, { sigmaS = 24, sigmaR = 0.25, iterations = 3 } = {}) {
  const out = Float32Array.from(field);
  const ratio = sigmaS / sigmaR;
  // Domain-transform derivatives between neighbours.
  const dH = new Float32Array(w * h);
  const dV = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const p = y * w + x;
      dH[p] = 1 + ratio * Math.abs(guide[p] - guide[p - 1]);
    }
  }
  for (let y = 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      dV[p] = 1 + ratio * Math.abs(guide[p] - guide[p - w]);
    }
  }
  const wH = new Float32Array(w * h), wV = new Float32Array(w * h);
  for (let i = 0; i < iterations; i++) {
    const sigmaH = sigmaS * Math.sqrt(3) * Math.pow(2, iterations - i - 1) / Math.sqrt(Math.pow(4, iterations) - 1);
    const k = -Math.SQRT2 / sigmaH; // a^d = exp(k d)
    for (let p = 0; p < wH.length; p++) { wH[p] = Math.exp(k * dH[p]); wV[p] = Math.exp(k * dV[p]); }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 1; x < w; x++) { const p = row + x; out[p] += wH[p] * (out[p - 1] - out[p]); }
      for (let x = w - 2; x >= 0; x--) { const p = row + x; out[p] += wH[p + 1] * (out[p + 1] - out[p]); }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 1; y < h; y++) { const p = y * w + x; out[p] += wV[p] * (out[p - w] - out[p]); }
      for (let y = h - 2; y >= 0; y--) { const p = y * w + x; out[p] += wV[p + w] * (out[p + w] - out[p]); }
    }
  }
  return out;
}

/**
 * Two percentiles of a field via a 2048-bin histogram (O(n), exact at the ends: 0 and 1 return the
 * true min and max).
 * @param {Float32Array} field
 * @param {number} lo 0..1
 * @param {number} hi 0..1
 * @returns {[number, number]}
 */
export function percentiles(field, lo, hi) {
  const n = field.length;
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n; i++) { const v = field[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
  if (!(mx > mn)) return [mn, mx];
  const BINS = 2048, k = (BINS - 1) / (mx - mn);
  const hist = new Uint32Array(BINS);
  for (let i = 0; i < n; i++) hist[((field[i] - mn) * k) | 0]++;
  const at = (q) => {
    if (q <= 0) return mn;
    if (q >= 1) return mx;
    const target = q * (n - 1);
    let acc = 0;
    for (let b = 0; b < BINS; b++) { acc += hist[b]; if (acc > target) return mn + b / k; }
    return mx;
  };
  return [at(lo), at(hi)];
}

/**
 * Robust normalisation to 0..1 using the given low/high percentiles; flat fields become `flat`.
 * @param {Float32Array} field
 * @param {number} [lo=0.02]
 * @param {number} [hi=0.98]
 * @param {number} [flat=0.5]
 * @returns {Float32Array}
 */
export function normalize(field, lo = 0.02, hi = 0.98, flat = 0.5) {
  const n = field.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  const [a, b] = percentiles(field, lo, hi);
  if (!(b - a > 1e-6)) { out.fill(flat); return out; }
  const k = 1 / (b - a);
  for (let i = 0; i < n; i++) out[i] = clamp01((field[i] - a) * k);
  return out;
}

/**
 * Vertical position cue: lower in the frame reads as nearer (ground plane of a landscape).
 * @param {number} w
 * @param {number} h
 * @returns {Float32Array} 0.1 at the top rising smoothly to 0.9 at the bottom
 */
export function verticalPrior(w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = 0.1 + 0.8 * smoothstep(0.2, 1.0, h > 1 ? y / (h - 1) : 0.5);
    out.fill(v, y * w, y * w + w);
  }
  return out;
}

/**
 * Soft centre prior: subjects tend to sit at or slightly below the centre of a composed picture.
 * @param {number} w
 * @param {number} h
 * @param {{ cx?: number, cy?: number, sx?: number, sy?: number }} [opts] centre and spread in 0..1 units
 * @returns {Float32Array} gaussian 0..1
 */
export function centerPrior(w, h, { cx = 0.5, cy = 0.55, sx = 0.3, sy = 0.38 } = {}) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const dy = ((y + 0.5) / h - cy) / sy;
    for (let x = 0; x < w; x++) {
      const dx = ((x + 0.5) / w - cx) / sx;
      out[y * w + x] = Math.exp(-0.5 * (dx * dx + dy * dy));
    }
  }
  return out;
}

/**
 * Local contrast (detail energy): blurred magnitude of the high-pass luma. In-focus subjects carry
 * detail; skies, bokeh and atmospheric distance are smooth.
 * @param {Float32Array} luma
 * @param {number} w
 * @param {number} h
 * @param {number} [radius=2] high-pass radius
 * @param {number} [spread=4] blur of the energy
 * @returns {Float32Array} 0..1 (normalised)
 */
export function localContrast(luma, w, h, radius = 2, spread = 4) {
  const low = boxBlur(luma, w, h, radius, 2);
  const e = new Float32Array(luma.length);
  for (let i = 0; i < e.length; i++) e[i] = Math.abs(luma[i] - low[i]);
  return normalize(boxBlur(e, w, h, spread, 2), 0.02, 0.98, 0);
}

/**
 * Distinctness from the border colour: how far each pixel's colour is from the mean colour of the
 * outer frame. Figures on plain or dark backgrounds stand out strongly.
 * @param {Uint8ClampedArray|Uint8Array} data RGBA
 * @param {number} w
 * @param {number} h
 * @param {number} [border=0.08] frame thickness as a fraction of each side
 * @returns {Float32Array} 0..1 (normalised)
 */
export function borderDistinctness(data, w, h, border = 0.08) {
  const bx = Math.max(1, Math.round(w * border));
  const by = Math.max(1, Math.round(h * border));
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= bx && x < w - bx && y >= by && y < h - by) continue;
      const i = (y * w + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  }
  r /= n; g /= n; b /= n;
  const out = new Float32Array(w * h);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const dr = data[i] - r, dg = data[i + 1] - g, db = data[i + 2] - b;
    out[p] = Math.sqrt(dr * dr + dg * dg + db * db) / 441.7;
  }
  return normalize(boxBlur(out, w, h, 2, 2), 0.02, 0.98, 0);
}

function weightedMean(field, weight) {
  let s = 0, ws = 0;
  for (let i = 0; i < field.length; i++) { s += field[i] * weight[i]; ws += weight[i]; }
  return ws > 0 ? s / ws : 0.5;
}

/**
 * Estimate a plausible pseudo-depth map from the picture itself.
 *
 * Cues (each a pure function above): vertical position, a saliency term (border distinctness +
 * local contrast, modulated by a soft centre prior) and atmospheric perspective (saturated,
 * contrasty areas are nearer). The balance shifts toward saliency when the centre clearly holds a
 * subject (portraits) and toward the vertical cue when it does not (landscapes). The blend is then
 * smoothed edge-aware (follows object outlines) and blurred again so depth edges are soft and the
 * parallax never tears.
 *
 * @param {Uint8ClampedArray|Uint8Array} data RGBA bytes, already downscaled (~256 px)
 * @param {number} w
 * @param {number} h
 * @returns {{ depth: Float32Array, width: number, height: number, pivot: number,
 *   focus: [number, number], subject: number, saliency: Float32Array, luma: Float32Array }}
 */
export function estimateDepth(data, w, h) {
  const { luma, sat } = lumaSat(data, w, h);
  const vertical = verticalPrior(w, h);
  const centre = centerPrior(w, h);
  const contrast = localContrast(luma, w, h);
  const distinct = borderDistinctness(data, w, h);

  const n = w * h;
  const sal = new Float32Array(n);
  for (let i = 0; i < n; i++) sal[i] = (0.6 * distinct[i] + 0.4 * contrast[i]) * (0.3 + 0.7 * centre[i]);
  const saliency = normalize(boxBlur(sal, w, h, 2, 2), 0.02, 0.98, 0);

  // Subject strength: centre saliency relative to the frame edge, mapped to 0..1.
  const edge = new Float32Array(n);
  for (let i = 0; i < n; i++) edge[i] = 1 - centre[i];
  const ratio = weightedMean(saliency, centre) / (weightedMean(saliency, edge) + 0.05);
  const subject = clamp01((ratio - 1) / 2.5);

  const wV = 0.55 - 0.3 * subject;
  const wS = 0.3 + 0.35 * subject;
  const wA = 0.15;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const atmos = 0.5 * sat[i] + 0.5 * contrast[i];
    raw[i] = wV * vertical[i] + wS * saliency[i] + wA * atmos;
  }
  const sigmaS = Math.max(w, h) * 0.08;
  const smooth = edgeAwareSmooth(raw, luma, w, h, { sigmaS, sigmaR: 0.25, iterations: 3 });
  const soft = boxBlur(smooth, w, h, Math.max(1, Math.round(Math.max(w, h) / 128)), 2);
  const depth = normalize(soft, 0.02, 0.98, 0.5);

  // Focus point = saliency centroid, pulled toward the centre; pivot = centre-weighted mean depth so
  // the subject stays roughly still while the background slides around it.
  let fx = 0, fy = 0, fw = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = saliency[y * w + x] * centre[y * w + x];
      fx += s * (x + 0.5) / w; fy += s * (y + 0.5) / h; fw += s;
    }
  }
  const focus = fw > 1e-6
    ? [0.5 + 0.6 * (fx / fw - 0.5), 0.5 + 0.6 * (fy / fw - 0.5)]
    : [0.5, 0.5];
  focus[0] = Math.min(0.7, Math.max(0.3, focus[0]));
  focus[1] = Math.min(0.7, Math.max(0.3, focus[1]));
  const pivot = weightedMean(depth, centre);
  return { depth, width: w, height: h, pivot, focus, subject, saliency, luma };
}

/**
 * Motion masks: where sway and breathing belong.
 *
 * - sway: fine high-frequency detail (hair, foliage, fabric edges) in the upper two thirds of the
 *   frame, softly blurred so neighbouring pixels move together.
 * - breathe: the large central mass around the focus point, weighted toward near depth, with a very
 *   smooth falloff so the swell never shows a boundary.
 *
 * @param {Float32Array} luma
 * @param {Float32Array} depth
 * @param {number} w
 * @param {number} h
 * @param {[number, number]} [focus=[0.5,0.5]]
 * @returns {{ sway: Float32Array, breathe: Float32Array }} 0..1 each
 */
export function estimateMotionMasks(luma, depth, w, h, focus = [0.5, 0.5]) {
  const n = w * h;
  const low = boxBlur(luma, w, h, 1, 1);
  const fine = new Float32Array(n);
  for (let i = 0; i < n; i++) fine[i] = Math.abs(luma[i] - low[i]);
  // Scale by the 95th percentile only (no offset): uniformly detailed pictures (a forest) sway
  // everywhere, uniformly smooth ones (a studio backdrop) not at all.
  const fineB = boxBlur(fine, w, h, 2, 2);
  const p95 = Math.max(0.02, percentiles(fineB, 0.95, 0.95)[0]);
  const fineN = new Float32Array(n);
  for (let i = 0; i < n; i++) fineN[i] = clamp01(fineB[i] / p95);
  // Gates: bright compact highlights (moon, lamps, lit windows) and far depth (sky, stars) do not
  // sway; hair, foliage and cloth are mid-luminance texture at mid-to-near depth.
  const lumaB = boxBlur(luma, w, h, 1, 2);
  const swayRaw = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const u = 1 - smoothstep(0.5, 0.78, h > 1 ? y / (h - 1) : 0);
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const bright = 1 - 0.85 * smoothstep(0.55, 0.85, lumaB[p]);
      const near = 0.35 + 0.65 * smoothstep(0.12, 0.45, depth[p]);
      swayRaw[p] = Math.pow(fineN[p], 0.8) * u * bright * near;
    }
  }
  // Wide blur: neighbouring features (eyes and skin, a branch and its leaves) move together, so
  // sway reads as rigid drift of a region rather than local warping.
  const sway = boxBlur(swayRaw, w, h, Math.max(1, Math.round(Math.max(w, h) / 40)), 2);
  for (let i = 0; i < n; i++) sway[i] = clamp01(sway[i] * 1.6);

  const g = centerPrior(w, h, { cx: focus[0], cy: focus[1], sx: 0.24, sy: 0.3 });
  const br = new Float32Array(n);
  for (let i = 0; i < n; i++) br[i] = g[i] * (0.4 + 0.6 * depth[i]);
  const brS = boxBlur(br, w, h, Math.max(2, Math.round(Math.max(w, h) / 24)), 3);
  let mx = 0;
  for (let i = 0; i < n; i++) if (brS[i] > mx) mx = brS[i];
  const breathe = new Float32Array(n);
  if (mx > 1e-6) for (let i = 0; i < n; i++) breathe[i] = clamp01(brS[i] / mx);
  return { sway, breathe };
}

/**
 * Pack depth (R), sway (G) and breathe (B) into one RGBA8 texture (A = 255).
 * @param {Float32Array} depth
 * @param {Float32Array} sway
 * @param {Float32Array} breathe
 * @returns {Uint8Array}
 */
export function packMaps(depth, sway, breathe) {
  const out = new Uint8Array(depth.length * 4);
  for (let p = 0, i = 0; p < depth.length; p++, i += 4) {
    out[i] = Math.round(clamp01(depth[p]) * 255);
    out[i + 1] = Math.round(clamp01(sway[p]) * 255);
    out[i + 2] = Math.round(clamp01(breathe[p]) * 255);
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Full analysis of a picture: downscale, depth, masks and the packed texture.
 * @param {Uint8ClampedArray|Uint8Array} data RGBA bytes of the source (any size)
 * @param {number} width
 * @param {number} height
 * @param {number} [maxEdge=256]
 * @returns {{ width: number, height: number, maps: Uint8Array, pivot: number,
 *   focus: [number, number], subject: number, depth: Float32Array, sway: Float32Array,
 *   breathe: Float32Array }}
 */
export function analyzeImage(data, width, height, maxEdge = ANALYSIS_EDGE, opts = {}) {
  const small = (width > maxEdge || height > maxEdge)
    ? downscaleRGBA(data, width, height, maxEdge)
    : { data, width, height };
  const { data: px, width: w, height: h } = small;
  const est = estimateDepth(px, w, h);
  // Sharper depth (0.3.0): a depth map from a depth model (white = near) replaces the estimate;
  // focus, saliency and the motion masks still come from the picture.
  const ext = opts && opts.depth && opts.depth.data ? depthFromMap(opts.depth.data, opts.depth.width, opts.depth.height, w, h) : null;
  const depth = ext || est.depth;
  const pivot = ext ? weightedMean(depth, centerPrior(w, h)) : est.pivot;
  const { sway, breathe } = estimateMotionMasks(est.luma, depth, w, h, est.focus);
  return {
    width: w, height: h, maps: packMaps(depth, sway, breathe), pivot,
    focus: est.focus, subject: est.subject, depth, sway, breathe, external: !!ext
  };
}

/**
 * A depth map picture (RGBA, any size, white = near) resampled to w x h, normalised on its
 * 2nd/98th percentiles and softened a little so the parallax never tears at its edges.
 * @param {ArrayLike<number>} rgba
 * @param {number} dw
 * @param {number} dh
 * @param {number} w
 * @param {number} h
 * @returns {Float32Array|null} null when the map is empty or flat
 */
export function depthFromMap(rgba, dw, dh, w, h) {
  if (!rgba || !(dw > 0 && dh > 0)) return null;
  const out = new Float32Array(w * h);
  let lo = 1, hi = 0;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(dh - 1, Math.floor(((y + 0.5) / h) * dh));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(dw - 1, Math.floor(((x + 0.5) / w) * dw));
      const i = (sy * dw + sx) * 4;
      const v = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) / 255;
      out[y * w + x] = v;
      if (v < lo) lo = v; if (v > hi) hi = v;
    }
  }
  if (hi - lo < 0.02) return null;
  const soft = boxBlur(out, w, h, Math.max(1, Math.round(Math.max(w, h) / 160)), 1);
  return normalize(soft, 0.02, 0.98, 0.5);
}

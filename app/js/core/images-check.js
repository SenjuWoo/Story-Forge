// Look check: does a new picture of a character still look like them? Two judges, both optional:
// - colours: a soft Oklab colour histogram of the head-and-shoulders region (LOOK_CHECK in
//   data/visuals.js), compared with the reference picture by histogram intersection. Pure maths
//   over RGBA arrays, so it runs in Node and in the browser alike (the UI decodes the pixels);
// - model: a vision model answers the 'look.check' task (data/tasks.js) with yes/no per trait.
// `lockLook` repaints a picture that fails, up to N times, closer to the reference each time, and
// keeps the best. Nothing here ever blocks a picture: every failure path returns what it has.
// DOM-free.

import { LOOK_CHECK, LOOK_REFERENCE } from '../data/visuals.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** sRGB channel (0..255) -> linear light (0..1). */
function linear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/**
 * sRGB (0..255 each) -> Oklab [L, a, b] (L 0..1, a/b about -0.4..0.4).
 * @returns {[number, number, number]}
 */
export function oklab(r, g, b) {
  const lr = linear(r);
  const lg = linear(g);
  const lb = linear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}

/** Position of v inside [lo, hi] on a grid of n bins, as a fractional bin index (0..n-1). */
function binPos(v, [lo, hi], n) {
  if (n <= 1) return 0;
  return clamp01((v - lo) / (hi - lo)) * (n - 1);
}

/**
 * Colour signature of a picture: a soft (trilinear) Oklab histogram of the region LOOK_CHECK names
 * (upper centre: hair, face, shoulders), sampled on a grid of about `size` x `size` points. Pixels
 * with alpha under `alphaMin` are skipped, so a cut-out's transparent background does not count.
 * @param {Uint8ClampedArray|Uint8Array|number[]} rgba Row-major RGBA bytes
 * @param {number} width
 * @param {number} height
 * @param {{ region?: object, size?: number, alphaMin?: number, bins?: object, range?: object }} [opts] Over LOOK_CHECK
 * @returns {{ hist: Float64Array, bins: { l: number, a: number, b: number }, count: number, mean: [number, number, number] }}
 */
export function colourSignature(rgba, width, height, opts = {}) {
  const o = { ...LOOK_CHECK, ...opts };
  const region = { ...LOOK_CHECK.region, ...(opts.region || {}) };
  const bins = { ...LOOK_CHECK.bins, ...(opts.bins || {}) };
  const range = { ...LOOK_CHECK.range, ...(opts.range || {}) };
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const h = Math.max(0, Math.floor(Number(height) || 0));
  const hist = new Float64Array(bins.l * bins.a * bins.b);
  const mean = [0, 0, 0];
  let count = 0;
  if (!rgba || !w || !h || rgba.length < w * h * 4) return { hist, bins, count, mean };
  const x0 = Math.floor(clamp01(region.x0) * w);
  const x1 = Math.max(x0 + 1, Math.ceil(clamp01(region.x1) * w));
  const y0 = Math.floor(clamp01(region.y0) * h);
  const y1 = Math.max(y0 + 1, Math.ceil(clamp01(region.y1) * h));
  const size = Math.max(8, Math.floor(Number(o.size) || 96));
  const sx = Math.max(1, (x1 - x0) / size);
  const sy = Math.max(1, (y1 - y0) / size);
  const alphaMin = Number(o.alphaMin) || 0;
  const strideA = bins.b;
  const strideL = bins.a * bins.b;
  for (let fy = y0; fy < y1; fy += sy) {
    const y = Math.min(h - 1, Math.floor(fy));
    for (let fx = x0; fx < x1; fx += sx) {
      const x = Math.min(w - 1, Math.floor(fx));
      const i = (y * w + x) * 4;
      if (rgba[i + 3] < alphaMin) continue;
      const [L, A, B] = oklab(rgba[i], rgba[i + 1], rgba[i + 2]);
      mean[0] += L;
      mean[1] += A;
      mean[2] += B;
      count += 1;
      // Trilinear split over the 8 surrounding bins: nearby colours land in shared bins, so a
      // slightly different shade still overlaps instead of falling off a bin edge.
      const pl = binPos(L, range.l, bins.l);
      const pa = binPos(A, range.a, bins.a);
      const pb = binPos(B, range.b, bins.b);
      const l0 = Math.floor(pl);
      const a0 = Math.floor(pa);
      const b0 = Math.floor(pb);
      const fl = pl - l0;
      const fa = pa - a0;
      const fb = pb - b0;
      for (let dl = 0; dl < 2; dl += 1) {
        const li = Math.min(bins.l - 1, l0 + dl);
        const wl = dl ? fl : 1 - fl;
        if (!wl) continue;
        for (let da = 0; da < 2; da += 1) {
          const ai = Math.min(bins.a - 1, a0 + da);
          const wa = da ? fa : 1 - fa;
          if (!wa) continue;
          for (let db = 0; db < 2; db += 1) {
            const bi = Math.min(bins.b - 1, b0 + db);
            const wb = db ? fb : 1 - fb;
            if (!wb) continue;
            hist[li * strideL + ai * strideA + bi] += wl * wa * wb;
          }
        }
      }
    }
  }
  if (count) {
    for (let k = 0; k < hist.length; k += 1) hist[k] /= count;
    mean[0] /= count;
    mean[1] /= count;
    mean[2] /= count;
  }
  return { hist, bins, count, mean };
}

/**
 * Similarity of two colour signatures, 0 (nothing shared) .. 1 (same colours in the same amounts):
 * histogram intersection. Signatures with no counted pixels compare as 0.
 */
export function signatureSimilarity(a, b) {
  if (!a || !b || !a.count || !b.count || !a.hist || !b.hist || a.hist.length !== b.hist.length) return 0;
  let sum = 0;
  for (let k = 0; k < a.hist.length; k += 1) sum += Math.min(a.hist[k], b.hist[k]);
  return Math.round(clamp01(sum) * 1000) / 1000;
}

/**
 * Colour score of a candidate picture against the reference.
 * @param {{ data, width, height }} ref Decoded reference pixels
 * @param {{ data, width, height }} cand Decoded candidate pixels
 * @param {object} [opts] colourSignature options
 * @returns {number} 0..1
 */
export function compareLook(ref, cand, opts = {}) {
  if (!ref || !cand) return 0;
  return signatureSimilarity(colourSignature(ref.data, ref.width, ref.height, opts), colourSignature(cand.data, cand.width, cand.height, opts));
}

/** A different, repeatable seed for repaint n (n >= 1) of a picture painted with `seed`. */
export function repaintSeed(seed, n) {
  const s = Math.abs(Math.floor(Number(seed) || 0));
  return ((s + Math.max(1, Math.floor(n)) * 7919) % 2147483646) + 1;
}

/**
 * Score a picture. mode 'off' -> null; 'colours' -> histogram score; 'model' (or 'colours+model')
 * -> also asks `ask()` (a vision model, see askLook) and the share of traits it confirms. The model
 * failing, refusing or being absent leaves the colour score alone, with a note.
 * @param {{ refPixels?: object, candPixels?: object, mode?: string, ask?: Function, pass?: number, modelPass?: number, signal?: AbortSignal }} args
 * @returns {Promise<null | { score: number, passed: boolean, colours: number|null, model: number|null, traits: object|null, note: string }>}
 */
export async function scoreLook({ refPixels, candPixels, mode = 'colours', ask = null, pass = LOOK_CHECK.pass, modelPass = LOOK_CHECK.modelPass, signal } = {}) {
  if (mode === 'off') return null;
  const colours = refPixels && candPixels ? compareLook(refPixels, candPixels) : null;
  let model = null;
  let traits = null;
  let note = colours === null ? 'No reference picture to compare colours with.' : '';
  if (/model/.test(mode) && typeof ask === 'function') {
    try {
      const answer = await ask();
      if (answer && typeof answer === 'object') {
        const keys = Object.keys(answer).filter((k) => typeof answer[k] === 'boolean');
        if (keys.length) {
          traits = Object.fromEntries(keys.map((k) => [k, answer[k]]));
          model = Math.round((keys.filter((k) => answer[k]).length / keys.length) * 1000) / 1000;
        }
      }
    } catch (err) {
      if (signal && signal.aborted) throw err;
      note = `The vision model did not answer (${(err && err.message) || err}); colours only.`;
    }
  }
  if (colours === null && model === null) return { score: 0, passed: true, colours, model, traits, note: note || 'Nothing to compare with.' };
  const parts = [colours, model].filter((v) => v !== null);
  const score = Math.round((parts.reduce((s, v) => s + v, 0) / parts.length) * 1000) / 1000;
  const passed = (colours === null || colours >= pass) && (model === null || model >= modelPass);
  return { score, passed, colours, model, traits, note };
}

/**
 * Ask the vision model whether a picture shows the character (task 'look.check').
 * @param {object} ctx App context (ctx.run)
 * @param {{ image: string, reference?: string, identity: string, signal?: AbortSignal }} args Data URLs
 * @returns {Promise<object>} The task's yes/no answer per trait
 */
export async function askLook(ctx, { image, reference = '', identity = '', signal } = {}) {
  if (!ctx || typeof ctx.run !== 'function') throw new Error('No model is set up');
  // The task reads the first picture as the reference, the second as the new one (a real Hermes
  // run in 0.5.0 found them sent the other way round).
  const images = [reference, image].filter((s) => typeof s === 'string' && s);
  const out = await ctx.run('look.check', { images, vars: { identity: String(identity || '') }, signal });
  return out && out.value;
}

/**
 * Can the vision role read pictures? true when the model list says so (or the user ticked "my
 * model can see pictures", `imageLook.writerSees`, for servers that do not report it), false when
 * no model is set up, 'unknown' otherwise (the check then simply tries). Never throws.
 * @returns {Promise<true|false|'unknown'>}
 */
export async function canModelSee(ctx, { signal } = {}) {
  if (!ctx || typeof ctx.resolve !== 'function') return false;
  try {
    const r = await ctx.resolve('vision', { signal });
    if (!r || !r.provider) return false;
    if (r.info && r.info.vision === true) return true;
    const s = ctx.settings && ctx.settings.imageLook;
    return s && s.writerSees === true ? true : 'unknown';
  } catch {
    return false;
  }
}

/**
 * Paint, check, repaint. `paint(request)` returns an asset; `score(asset)` returns a scoreLook
 * result (or null when there is nothing to judge). A picture that fails is repainted up to
 * `repaints` times with a new seed and a starting-picture strength `step` lower each time (never
 * under `floor`), and the best-scoring picture is kept. A stop or a failed repaint keeps the best
 * so far; only a failure of the very first paint is thrown. The kept asset carries
 * meta.look = { score, passed, colours, model, traits, tries: [{ seed, strength, score }] }.
 * @param {{ request: object, paint: Function, score: Function, repaints?: number, step?: number, floor?: number, signal?: AbortSignal, onTry?: Function }} args
 * @returns {Promise<object>} The kept asset
 */
export async function lockLook({ request, paint, score, repaints = 2, step = LOOK_REFERENCE.repaintStep, floor = LOOK_REFERENCE.repaintFloor, signal, onTry } = {}) {
  const first = await paint(request);
  const judge = async (asset) => {
    try {
      return typeof score === 'function' ? await score(asset) : null;
    } catch (err) {
      if (signal && signal.aborted) throw err;
      return null;
    }
  };
  const tries = [];
  const record = (asset, s, n) => {
    tries.push({ seed: asset.seed ?? (asset.meta && asset.meta.seed) ?? null, strength: (asset.meta && asset.meta.strength) ?? null, score: s ? s.score : null, passed: s ? s.passed : null, n });
    if (typeof onTry === 'function') {
      try {
        onTry({ n, asset, score: s });
      } catch {
        // progress is optional
      }
    }
  };
  let best = { asset: first, s: null };
  const finish = () => {
    const asset = best.asset;
    asset.meta = { ...(asset.meta || {}) };
    if (best.s) asset.meta.look = { score: best.s.score, passed: best.s.passed, colours: best.s.colours, model: best.s.model, traits: best.s.traits, note: best.s.note || '', tries };
    return asset;
  };
  try {
    best.s = await judge(first);
  } catch {
    return finish();
  }
  record(first, best.s, 0);
  if (!best.s || best.s.passed) return finish();
  const max = Math.max(0, Math.min(5, Math.floor(Number(repaints) || 0)));
  const baseSeed = Number(first.seed ?? (first.meta && first.meta.seed) ?? request.seed) || 0;
  const baseStrength = request.init && Number.isFinite(Number(request.init.strength)) ? Number(request.init.strength)
    : first.meta && Number.isFinite(Number(first.meta.strength)) ? Number(first.meta.strength) : null;
  for (let n = 1; n <= max; n += 1) {
    if (signal && signal.aborted) break;
    const next = { ...request, seed: repaintSeed(baseSeed, n) };
    const lower = (v) => Math.max(floor, Math.round((v - step * n) * 100) / 100);
    if (request.init && baseStrength !== null) {
      next.init = { ...request.init, strength: lower(baseStrength) };
      if (Number.isFinite(Number(request.init.strengthPlain))) next.init.strengthPlain = lower(Number(request.init.strengthPlain));
    }
    let asset;
    let s;
    try {
      asset = await paint(next);
      s = await judge(asset);
    } catch {
      break;
    }
    record(asset, s, n);
    if (s && (!best.s || s.score > best.s.score)) best = { asset, s };
    if (s && s.passed) break;
  }
  return finish();
}

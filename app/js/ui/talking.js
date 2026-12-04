// Talking portraits (0.3.0): any picture of a person blinks, breathes and moves its mouth while it
// speaks. Three tiers, chosen per picture:
//   A  painted frames (livingFramesFor: blink and/or talk): blended over the picture only where they
//      differ from it (core/face.js diffMask), so the rest of the picture never shimmers;
//   B  a face located (marks placed by hand, else the browser's FaceDetector, else the heuristic
//      finder): the eyelids close over the eye boxes and the mouth box stretches open;
//   C  no face: breathing, a slow head bob and tilt, and a speaking swell and glow.
// One 2D canvas per picture (cut-outs keep their transparency; no WebGL context is used, so a
// visual novel stage with three busts stays far below the browser's context limit). The breathing,
// bob and face motion are drawn in one transform, so the face patches always sit on the face.
// Pauses off-screen and in hidden tabs; 30 fps while the face moves, 15 fps for breathing alone,
// idle when nothing moves. Reduce motion: one still frame. Living images off: no breathing, bob or
// blinks; the mouth still moves while it speaks. docs/LIVING.md, "Talking portraits".
//
// Importing touches nothing: every DOM access happens inside talkingPortrait().

import { h } from './kit.js';
import {
  findFace, faceFromMarks, chooseFace, assetMarksFor, diffMask, maskUsable, createBlinker, createLevelFollower, syllableLevel,
  mouthOpening, syllablesIn, hashString
} from '../core/face.js';
import { livingFramesFor } from '../core/images-sets.js';
import { FACE_MOTION, STARTER_FACE_MARKS } from '../data/visuals.js';
import { artSlug } from '../data/starter-art.js';
import { breathWave, smoothNoise } from './living.js';

const ANALYSIS_EDGE = 640;
const INFO_MAX = 40;
const infoCache = new Map(); // key -> Promise<info|null>
const infoDone = new Map();  // key -> info (settled), in use order
const maskCache = new Map(); // key -> Promise<{ usable, canvas, coverage }>

function remember(map, key, value, max) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!/^(data|blob):/i.test(src)) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('picture failed to load'));
    img.src = src;
  });
}

async function detectorFace(img) {
  const FD = globalThis.FaceDetector;
  if (typeof FD !== 'function') return null;
  try {
    const found = await new FD({ maxDetectedFaces: 1, fastMode: false }).detect(img);
    const f = found && found[0];
    if (!f || !Array.isArray(f.landmarks)) return null;
    const W = img.naturalWidth, H = img.naturalHeight;
    const pts = (type) => f.landmarks.filter((l) => l.type === type).map((l) => {
      const ls = l.locations || [];
      const x = ls.reduce((s, p) => s + p.x, 0) / Math.max(1, ls.length), y = ls.reduce((s, p) => s + p.y, 0) / Math.max(1, ls.length);
      return [x / W, y / H];
    });
    const eyes = pts('eye');
    const mouth = pts('mouth')[0];
    if (eyes.length < 2 || !mouth) return null;
    const face = faceFromMarks({ eyes, mouth }, W / H);
    return face ? { ...face, method: 'detector', confidence: 0.9 } : null;
  } catch {
    return null;
  }
}

/** The settled analysis of a picture when it was made before (sync; null otherwise). */
export function cachedPictureInfo(key) {
  return infoDone.get(key) || null;
}

/**
 * Load and analyse a picture once (cached per asset id or URL): the decoded image, a copy of its
 * pixels at most 640 px on the long edge, whether its corners are opaque (a portrait with its own
 * background, as opposed to a cut-out sprite), and the face found automatically.
 * @param {object} app
 * @param {{ assetId?: string|null, src?: string|null }} which
 * @returns {Promise<{ key, url, img, width, height, small, opaque, cutout, face }|null>}
 */
export function pictureInfo(app, { assetId = null, src = null } = {}) {
  const key = assetId || src;
  if (!key) return Promise.resolve(null);
  if (infoCache.has(key)) return infoCache.get(key);
  const p = (async () => {
    const url = src || (await app.asset(assetId));
    if (!url) return null;
    const img = await loadImg(url);
    const W = img.naturalWidth, H = img.naturalHeight;
    let small = null, opaque = true, cutout = false, face = null;
    try {
      const k = Math.min(1, ANALYSIS_EDGE / Math.max(W, H, 1));
      const w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = hh;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, w, hh);
      const data = g.getImageData(0, 0, w, hh).data;
      small = { data, width: w, height: hh };
      const corner = (x0, y0) => {
        let a = 0, n = 0;
        for (let y = y0; y < Math.min(hh, y0 + 4); y++) for (let x = x0; x < Math.min(w, x0 + 4); x++) { a += data[(y * w + x) * 4 + 3]; n++; }
        return n ? a / n : 255;
      };
      opaque = corner(0, 0) > 250 && corner(Math.max(0, w - 4), 0) > 250;
      let clear = 0;
      for (let i = 3; i < data.length; i += 16) if (data[i] < 128) clear++;
      cutout = clear > (data.length / 16) * 0.04;
      face = (await detectorFace(img)) || findFace(data, w, hh);
    } catch {
      small = null; // a cross-origin picture: no pixels, so no face (tier C)
    }
    return { key, url, img, width: W, height: H, small, opaque, cutout, face };
  })();
  infoCache.set(key, p);
  p.then((info) => { if (info) remember(infoDone, key, info, INFO_MAX); else infoCache.delete(key); }, () => infoCache.delete(key));
  if (infoCache.size > INFO_MAX * 2) infoCache.delete(infoCache.keys().next().value);
  return p;
}

/**
 * A painted frame masked to where it differs from its base (regions: the eye or mouth boxes when
 * the face is known). Cached per pair. Resolves `{ usable, canvas, coverage }`.
 */
function maskedFrame(app, base, frameId, regions) {
  const key = `${base.key}|${frameId}|${regions ? regions.map((r) => `${r.x.toFixed(3)},${r.y.toFixed(3)}`).join(';') : '-'}`;
  if (maskCache.has(key)) return maskCache.get(key);
  const p = (async () => {
    const fr = await pictureInfo(app, { assetId: frameId });
    if (!fr || !base.small) return { usable: false };
    const { width: w, height: hh } = base.small;
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(fr.img, 0, 0, w, hh);
    let data;
    try { data = g.getImageData(0, 0, w, hh).data; } catch { return { usable: false }; }
    const m = diffMask(base.small.data, data, w, hh, { regions });
    if (!maskUsable(m, regions ? FACE_MOTION.diff.maxCoverage : 0.08)) return { usable: false, coverage: m.coverage };
    // Mask as an alpha picture, then the frame at the base's size through it.
    const mc = document.createElement('canvas');
    mc.width = w; mc.height = hh;
    const mg = mc.getContext('2d');
    const id = mg.createImageData(w, hh);
    for (let i = 0; i < m.mask.length; i++) { const o = i * 4; id.data[o] = id.data[o + 1] = id.data[o + 2] = 255; id.data[o + 3] = m.mask[i]; }
    mg.putImageData(id, 0, 0);
    const k = Math.min(1, 1280 / Math.max(base.width, base.height));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(base.width * k)); out.height = Math.max(1, Math.round(base.height * k));
    const og = out.getContext('2d');
    og.drawImage(fr.img, 0, 0, out.width, out.height);
    og.globalCompositeOperation = 'destination-in';
    og.imageSmoothingEnabled = true;
    og.drawImage(mc, 0, 0, out.width, out.height);
    return { usable: true, canvas: out, coverage: m.coverage };
  })();
  remember(maskCache, key, p, 24);
  return p;
}

// Colours for the face patches, from the analysis pixels.
function sampleColour(small, box, pick = 'median') {
  if (!small || !box) return null;
  const { data, width: w, height: hh } = small;
  const x0 = Math.max(0, Math.floor(box.x * w)), x1 = Math.min(w, Math.ceil((box.x + box.w) * w));
  const y0 = Math.max(0, Math.floor(box.y * hh)), y1 = Math.min(hh, Math.ceil((box.y + box.h) * hh));
  const px = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * w + x) * 4; if (data[o + 3] > 128) px.push([data[o], data[o + 1], data[o + 2]]); }
  if (!px.length) return null;
  const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
  px.sort((a, b) => lum(a) - lum(b));
  if (pick === 'dark') {
    const n = Math.max(1, Math.round(px.length * 0.12));
    const s = [0, 0, 0];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) s[k] += px[i][k];
    return s.map((v) => v / n);
  }
  return px[px.length >> 1];
}
const rgb = (c, k = 1) => `rgb(${Math.round(c[0] * k)}, ${Math.round(c[1] * k)}, ${Math.round(c[2] * k)})`;

// The skin colour for an eyelid: the cheek a little below the eye (past the lower lid and any
// glow or reflection in the eye), preferring skin-like pixels; else the median of that patch.
function skinNear(small, e) {
  if (!small) return null;
  const { data, width: w, height: hh } = small;
  const x0 = Math.max(0, Math.floor((e.x + e.w * 0.1) * w)), x1 = Math.min(w, Math.ceil((e.x + e.w * 0.9) * w));
  const y0 = Math.max(0, Math.floor((e.y + e.h * 1.5) * hh)), y1 = Math.min(hh, Math.ceil((e.y + e.h * 2.8) * hh));
  const skin = [], all = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = (y * w + x) * 4;
    if (data[o + 3] < 128) continue;
    const r = data[o], g = data[o + 1], b = data[o + 2];
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    const px = [r, g, b];
    all.push(px);
    if (cr > 133 && cr < 180 && cb > 77 && cb < 130) skin.push(px);
  }
  const pick = skin.length >= 8 ? skin : all;
  if (!pick.length) return null;
  const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
  pick.sort((a, b) => lum(a) - lum(b));
  return pick[pick.length >> 1];
}

function faceColours(small, face) {
  if (!face) return null;
  const skinUnder = (e) => skinNear(small, e) || sampleColour(small, { x: e.x, y: e.y - e.h * 0.5, w: e.w, h: e.h * 0.4 }) || [200, 160, 140];
  const lash = (e) => sampleColour(small, e, 'dark') || [30, 22, 22];
  const cav = sampleColour(small, face.mouth, 'dark') || [70, 25, 25];
  return {
    skin: face.eyes.map(skinUnder),
    lash: face.eyes.map(lash),
    cavity: [Math.min(cav[0] * 0.55, 90), Math.min(cav[1] * 0.45, 40), Math.min(cav[2] * 0.45, 40)]
  };
}

/**
 * A portrait that blinks, breathes and talks.
 * @param {object} app
 * @param {object|null} entry the character (expression sprites, frames); null for any picture
 * @param {{ assetId?: string|null, src?: string|null, expression?: string, size?: number,
 *   fit?: 'contain'|'cover', align?: 'center'|'bottom', cutout?: boolean, project?: object,
 *   frames?: { blink?: string|null, talk?: string|null }, living?: boolean, seed?: number,
 *   marks?: object|null, label?: string, class?: string, onInfo?: (info: object) => void }} [opts]
 *   frames: explicit painted frames (else livingFramesFor). living: false = no breathing, bob or
 *   blinks for this portrait. marks: face marks to use instead of the stored ones (the marking
 *   dialog's preview). onInfo: called with info() whenever the picture or its tier changes.
 * @returns {{ el: HTMLElement, ready: Promise<string>, setExpression(id: string): void, setAsset(assetId: string|null): void,
 *   setSpeaking(on: boolean): void, setLevel(v: number): void, pulse(text: string): void, blink(): void,
 *   step(dt?: number): void, info(): object, readonly tier: string, destroy(): void }}
 */
export function talkingPortrait(app, entry, opts = {}) {
  const { expression = '', size, fit = 'contain', align = 'center', label = '', class: cls = '', onInfo } = opts;
  const project = () => opts.project || (app.project && app.project.peek ? app.project.peek() : null);
  const seed = Number.isFinite(opts.seed) ? opts.seed : (hashString((entry && entry.id) || opts.assetId || opts.src || 'x') % 997) + 1;
  const el = h('div.talking', { class: cls, role: 'img', 'aria-label': label || (entry && entry.name) || 'Portrait', dataset: { tier: '', state: 'loading', fit } });
  if (Number.isFinite(size)) el.style.height = `${size}px`;
  const win = globalThis;
  const doc = globalThis.document;

  // ---- shared state ----
  let destroyed = false, hidden = !!doc.hidden, onScreen = true;
  let clock = 0, rafId = 0, lastNow = 0, lastRender = 0, fpsNow = 0;
  let speaking = false, extLevel = 0, extAt = -1e9, textUntil = -1, speakStart = 0;
  let manualBlink = false;
  const blinker = createBlinker(seed);
  const follower = createLevelFollower();
  let layers = []; // newest last: { el, canvas, ctx, info, face, tier, method, masks, colours, assetId, shown }
  let currentAsset = null;
  let currentExpression = expression;
  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });
  const disposers = [];
  const listen = (t, type, fn, o) => { if (!t || !t.addEventListener) return; t.addEventListener(type, fn, o); disposers.push(() => t.removeEventListener(type, fn, o)); };

  const mql = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = () => !!(app.settings && app.settings.ui && app.settings.ui.reduceMotion) || !!(mql && mql.matches);
  const ambient = () => opts.living !== false && !(app.settings && app.settings.ui && app.settings.ui.livingImages === false);
  const scratch = doc.createElement('canvas');
  const sctx = scratch.getContext('2d');

  const assetFor = (expr) => {
    if (opts.assetId && !expr) return opts.assetId;
    const sprites = entry && entry.fields && entry.fields.expressions && typeof entry.fields.expressions === 'object' ? entry.fields.expressions : {};
    return (expr && sprites[expr]) || opts.assetId || (entry && entry.imageAssetId) || null;
  };

  // ---- layers ----
  function measure(L) {
    const r = el.getBoundingClientRect();
    const dpr = Math.min(2, win.devicePixelRatio || 1);
    let w = Math.max(1, Math.round(r.width * dpr)), hh = Math.max(1, Math.round(r.height * dpr));
    const k = Math.sqrt(1.4e6 / (w * hh));
    if (k < 1) { w = Math.round(w * k); hh = Math.round(hh * k); }
    if (L.canvas.width !== w || L.canvas.height !== hh) { L.canvas.width = w; L.canvas.height = hh; }
    return r.width > 0 && r.height > 0;
  }

  function fitRect(W, H, iw, ih) {
    const s = fit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
    const dw = iw * s, dh = ih * s;
    return [(W - dw) / 2, align === 'bottom' ? H - dh : (H - dh) / 2, dw, dh];
  }

  async function prepare(L) {
    const info = await pictureInfo(app, { assetId: L.assetId, src: L.assetId ? null : opts.src });
    if (destroyed || !L.alive) return;
    if (!info) { L.tier = 'none'; L.failed = true; finishPrepare(L); return; }
    L.info = info;
    let marks = opts.marks || (L.assetId ? assetMarksFor(project(), L.assetId) : null);
    if (!marks && L.assetId && entry) {
      // A starter world opened before marks were stored: its shipped pictures still have known faces.
      const known = STARTER_FACE_MARKS[artSlug(entry.name || '')];
      const doc = known ? await Promise.resolve(app.store && typeof app.store.get === 'function' ? app.store.get('assets', L.assetId) : null).catch(() => null) : null;
      if (destroyed || !L.alive) return;
      if (doc && doc.provider === 'starter') marks = known;
    }
    L.face = chooseFace(marks, info.face, info.width / info.height);
    L.method = L.face ? L.face.method : '';
    L.colours = faceColours(info.small, L.face);
    // Painted frames.
    const frames = opts.frames && L.assetId === assetFor(currentExpression) && opts.assetId === L.assetId
      ? { blink: opts.frames.blink || null, talk: opts.frames.talk || null }
      : (L.assetId ? livingFramesFor(project(), L.assetId) : { blink: null, talk: null });
    L.masks = { blink: null, talk: null };
    const jobs = [];
    if (frames.blink) jobs.push(maskedFrame(app, info, frames.blink, L.face ? L.face.eyes : null).then((m) => { if (m.usable) L.masks.blink = m; }));
    if (frames.talk) jobs.push(maskedFrame(app, info, frames.talk, L.face ? [L.face.mouth] : null).then((m) => { if (m.usable) L.masks.talk = m; }));
    await Promise.all(jobs).catch(() => {});
    if (destroyed || !L.alive) return;
    L.tier = L.masks.blink || L.masks.talk ? 'A' : L.face ? 'B' : 'C';
    finishPrepare(L);
  }

  function finishPrepare(L) {
    L.ready = true;
    measure(L);
    draw(L, false);
    if (layers[layers.length - 1] === L) {
      el.dataset.tier = L.tier === 'none' ? 'C' : L.tier;
      el.dataset.face = L.method || '';
      el.dataset.state = L.failed ? 'error' : 'ready';
      // Cross-fade in, then drop the older layers.
      L.el.classList.add('is-shown');
      const old = layers.slice(0, -1);
      if (old.length) setTimeout(() => { for (const o of old) dropLayer(o); }, reduced() ? 0 : 260);
      resolveReady(el.dataset.tier);
      try { onInfo?.(api.info()); } catch { /* listener */ }
    }
    kick();
  }

  function dropLayer(L) {
    L.alive = false;
    layers = layers.filter((x) => x !== L);
    L.el.remove();
    L.canvas.width = L.canvas.height = 1;
  }

  function addLayer(assetId) {
    const canvas = h('canvas.talking-canvas');
    const lel = h('div.talking-layer', null, canvas);
    const L = { el: lel, canvas, ctx: canvas.getContext('2d'), assetId, alive: true, ready: false, tier: '', method: '', face: null, masks: { blink: null, talk: null } };
    layers.push(L);
    el.appendChild(lel);
    if (layers.length === 1 || reduced()) lel.classList.add('is-instant');
    prepare(L).catch(() => { L.tier = 'none'; L.failed = true; finishPrepare(L); });
    return L;
  }

  // ---- drawing ----
  function eyePatch(ctx, L, box, b, idx, rect) {
    const [dx, dy, dw, dh] = rect;
    const { img, width: iw, height: ih } = L.info;
    const m = FACE_MOTION.eyelid.margin;
    const px = box.x - box.w * m, py = box.y - box.h * m, pw = box.w * (1 + 2 * m), ph = box.h * (1 + 2 * m);
    const X = dx + px * dw, Y = dy + py * dh, Wp = pw * dw, Hp = ph * dh;
    const sw = Math.max(2, Math.ceil(Wp)), sh = Math.max(2, Math.ceil(Hp));
    if (scratch.width < sw || scratch.height < sh) { scratch.width = Math.max(scratch.width, sw); scratch.height = Math.max(scratch.height, sh); }
    const s = sctx;
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalCompositeOperation = 'source-over';
    s.globalAlpha = 1;
    s.clearRect(0, 0, sw, sh);
    s.drawImage(img, px * iw, py * ih, pw * iw, ph * ih, 0, 0, sw, sh);
    const ex = (box.x - px) / pw * sw, ey = (box.y - py) / ph * sh, ew = box.w / pw * sw, eh = box.h / ph * sh;
    const yc = ey + eh * FACE_MOTION.eyelid.closeAt;
    const skin = L.colours.skin[idx], lash = L.colours.lash[idx];
    s.save();
    s.beginPath();
    s.ellipse(ex + ew / 2, ey + eh / 2, ew / 2, eh / 2, 0, 0, Math.PI * 2);
    s.clip();
    s.fillStyle = rgb(skin);
    s.fillRect(ex, ey, ew, eh);
    const shade = s.createLinearGradient(0, ey, 0, yc);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.14)');
    s.fillStyle = shade;
    s.fillRect(ex, ey, ew, eh);
    const top2 = yc - (yc - ey) * (1 - b), bot2 = yc + (ey + eh - yc) * (1 - b);
    if (bot2 - top2 > 0.5) s.drawImage(img, box.x * iw, box.y * ih, box.w * iw, box.h * ih, ex, top2, ew, bot2 - top2);
    s.restore();
    // The lid edge with its lashes.
    s.strokeStyle = rgb(lash, 0.8);
    s.globalAlpha = Math.min(1, b * 1.5) * FACE_MOTION.eyelid.lash + 0.25 * b;
    s.lineWidth = Math.max(1, eh * 0.11);
    s.lineCap = 'round';
    s.beginPath();
    s.moveTo(ex + ew * 0.1, top2 + eh * 0.02);
    s.quadraticCurveTo(ex + ew / 2, top2 + eh * 0.14 * b, ex + ew * 0.9, top2 + eh * 0.02);
    s.stroke();
    s.globalAlpha = 1;
    feather(s, sw, sh, ex + ew / 2, ey + eh / 2, ew / 2, eh / 2);
    ctx.globalAlpha = Math.min(1, b / 0.12);
    ctx.drawImage(scratch, 0, 0, sw, sh, X, Y, Wp, Hp);
    ctx.globalAlpha = 1;
  }

  function mouthPatch(ctx, L, box, o, rect) {
    const [dx, dy, dw, dh] = rect;
    const { img, width: iw, height: ih } = L.info;
    const M = FACE_MOTION.mouth;
    const m = M.margin;
    // The patch reaches from above the lips down to the chin (`reach` mouth heights below the seam).
    const px = box.x - box.w * m, py = box.y - box.h * m, pw = box.w * (1 + 2 * m), ph = box.h * (m + 0.5 + M.reach + 0.1);
    const X = dx + px * dw, Y = dy + py * dh, Wp = pw * dw, Hp = ph * dh;
    const sw = Math.max(2, Math.ceil(Wp)), sh = Math.max(2, Math.ceil(Hp));
    if (scratch.width < sw || scratch.height < sh) { scratch.width = Math.max(scratch.width, sw); scratch.height = Math.max(scratch.height, sh); }
    const s = sctx;
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalCompositeOperation = 'source-over';
    s.globalAlpha = 1;
    s.clearRect(0, 0, sw, sh);
    s.drawImage(img, px * iw, py * ih, pw * iw, ph * ih, 0, 0, sw, sh);
    const mx = (box.x - px) / pw * sw, my = (box.y - py) / ph * sh, mw = box.w / pw * sw, mh = box.h / ph * sh;
    // The mark is the lip seam. The upper lip stays; the lower lip drops along a curve that is
    // zero at the corners, the chin under it is compressed so the patch meets the picture again at
    // `bottom`, and the gap between the lips is the inside of the mouth with a hint of teeth.
    const seam = my + mh * 0.5, bottom = my + mh * (0.5 + M.reach);
    const drop = mh * M.stretch * o;
    const srcSeam = (box.y + box.h * 0.5) * ih, srcSpan = box.h * M.reach * ih;
    const c0 = mx + mw * 0.06, c1 = mx + mw * 0.94;
    const strip = Math.max(1, mw / 28);
    const cav = rgb(L.colours.cavity), cavA = M.cavity * Math.min(1, o * 1.3);
    for (let x = c0; x < c1; x += strip) {
      const w = Math.min(strip, c1 - x);
      const t = (x + w / 2 - c0) / (c1 - c0);
      const off = drop * Math.pow(Math.sin(Math.PI * t), 0.7);
      if (off < 0.25) continue;
      const sx = px * iw + (x / sw) * pw * iw, sW = (w / sw) * pw * iw;
      s.globalAlpha = 1;
      s.drawImage(img, sx, srcSeam, sW, srcSpan, x, seam + off, w + 0.5, bottom - seam - off);
      s.globalAlpha = cavA;
      s.fillStyle = cav;
      s.fillRect(x, seam, w + 0.5, off + 0.5);
      if (M.teeth > 0 && t > 0.2 && t < 0.8 && off > 1.5) {
        s.globalAlpha = cavA * M.teeth * Math.sin(Math.PI * (t - 0.2) / 0.6);
        s.fillStyle = 'rgb(232, 226, 214)';
        s.fillRect(x, seam, w + 0.5, off * 0.26);
      }
    }
    s.globalAlpha = 1;
    feather(s, sw, sh, mx + mw / 2, (seam + bottom) / 2, mw / 2, (bottom - seam) / 2);
    ctx.globalAlpha = Math.min(1, o / 0.1);
    ctx.drawImage(scratch, 0, 0, sw, sh, X, Y, Wp, Hp);
    ctx.globalAlpha = 1;
  }

  // Keep the patch opaque over the feature and fade it out toward its border.
  function feather(s, sw, sh, cx, cy, rx, ry) {
    s.save();
    s.globalCompositeOperation = 'destination-in';
    s.translate(cx, cy);
    const R = Math.max(1, Math.min(cx, sw - cx) * 0.98);
    const ky = Math.max(0.05, Math.min(cy, sh - cy) * 0.98 / R);
    s.scale(1, ky);
    const g = s.createRadialGradient(0, 0, Math.min(R * 0.95, rx * 1.08), 0, 0, R);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    s.fillStyle = g;
    s.fillRect(-R, -R, 2 * R, 2 * R);
    s.restore();
  }

  function state(t) {
    const still = reduced();
    const amb = ambient() && !still;
    let b = 0;
    if (!still && (amb || manualBlink)) {
      b = blinker.amount(t);
      if (!blinker.busy) manualBlink = false;
    }
    let target = 0;
    if (!still) {
      if (t - extAt < 0.3) target = extLevel;
      else if (speaking || t < textUntil) target = syllableLevel(t - speakStart, seed);
    }
    return { still, amb, b, target };
  }

  function draw(L, advance, dt = 0) {
    if (!L || !L.ready || !L.info) return;
    const ctx = L.ctx;
    const W = L.canvas.width, H = L.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const { img, width: iw, height: ih } = L.info;
    const rect = fitRect(W, H, iw, ih);
    const [dx, dy, dw, dh] = rect;
    const st = L.lastState || { still: true, amb: false, b: 0, target: 0 };
    const level = L === layers[layers.length - 1] ? follower.value : 0;
    const open = st.still ? 0 : mouthOpening(level, clock, seed);
    const strong = L.tier === 'C' ? 1.7 : 1;
    const br = st.amb ? breathWave(clock) * FACE_MOTION.breathe : 0;
    const bob = st.amb ? smoothNoise(clock * 0.21 + seed) * FACE_MOTION.bob * strong : 0;
    const tilt = st.amb ? smoothNoise(clock * 0.16 + seed * 3.1) * FACE_MOTION.tilt * strong * Math.PI / 180 : 0;
    const pulse = st.still ? 0 : level * FACE_MOTION.pulse * (L.tier === 'C' ? 1 : 0.2);
    const ax = dx + dw / 2, ay = dy + dh;
    ctx.translate(ax, ay + bob * dh);
    ctx.rotate(tilt);
    ctx.scale(1 + pulse, 1 + br + pulse);
    ctx.translate(-ax, -ay);
    ctx.drawImage(img, dx, dy, dw, dh);
    if (L.tier === 'A' || L.tier === 'B') {
      const b = st.b;
      if (L.masks.blink) { if (b > 0.003) { ctx.globalAlpha = b; ctx.drawImage(L.masks.blink.canvas, dx, dy, dw, dh); ctx.globalAlpha = 1; } }
      else if (L.face && L.colours && b > 0.01) L.face.eyes.forEach((e, i) => eyePatch(ctx, L, e, b, i, rect));
      if (L.masks.talk) { if (open > 0.003) { ctx.globalAlpha = Math.min(1, open * 1.2); ctx.drawImage(L.masks.talk.canvas, dx, dy, dw, dh); ctx.globalAlpha = 1; } }
      else if (L.face && L.colours && open > 0.02) mouthPatch(ctx, L, L.face.mouth, open, rect);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    L.drawn = (L.drawn || 0) + 1;
    el.style.setProperty('--talk-level', (level).toFixed(3));
  }

  function tick(dt) {
    clock += dt;
    const st = state(clock);
    follower.step(st.target, dt);
    for (const L of layers) { L.lastState = st; draw(L, true, dt); }
    return st;
  }

  // ---- loop ----
  const moving = () => {
    if (reduced()) return false;
    return ambient() || speaking || manualBlink || follower.value > 0.01 || clock < textUntil || clock - extAt < 0.3;
  };
  const running = () => !destroyed && !hidden && onScreen && layers.some((L) => L.ready) && moving();
  const fps = () => (speaking || manualBlink || blinker.busy || follower.value > 0.01 || clock < textUntil ? FACE_MOTION.fps : FACE_MOTION.idleFps);

  function frame(now) {
    rafId = 0;
    if (!running()) { lastNow = 0; return; }
    rafId = win.requestAnimationFrame(frame);
    const gap = lastRender ? now - lastRender : 1000 / fps();
    if (lastRender && gap < 1000 / fps() - 3) return;
    lastRender = now;
    fpsNow = Math.round(1000 / Math.max(1, gap));
    tick(Math.min(0.1, gap / 1000));
  }

  function kick() {
    if (destroyed) return;
    if (running()) {
      if (!rafId) { lastRender = 0; rafId = win.requestAnimationFrame(frame); }
    } else {
      if (rafId) { win.cancelAnimationFrame(rafId); rafId = 0; }
      const st = state(clock);
      if (reduced()) { st.b = 0; st.target = 0; follower.reset(); }
      for (const L of layers) { L.lastState = st; draw(L, false); }
    }
  }

  // ---- lifecycle wiring ----
  listen(doc, 'visibilitychange', () => { hidden = !!doc.hidden; kick(); });
  if (mql) listen(mql, 'change', () => kick());
  if (win.ResizeObserver) {
    const ro = new win.ResizeObserver(() => { if (destroyed) return; for (const L of layers) measure(L); kick(); if (!rafId) for (const L of layers) draw(L, false); });
    ro.observe(el);
    disposers.push(() => ro.disconnect());
  }
  if (win.IntersectionObserver) {
    const io = new win.IntersectionObserver((entries) => { const e = entries[entries.length - 1]; onScreen = !!(e && e.isIntersecting); kick(); });
    io.observe(el);
    disposers.push(() => io.disconnect());
  }
  const offMarks = typeof app.on === 'function' ? app.on('marks:changed', (d) => {
    const id = d && d.assetId;
    const top = layers[layers.length - 1];
    if (top && (!id || id === top.assetId)) { const a = top.assetId; dropAllAndShow(a); }
  }) : null;
  const offSettings = typeof app.on === 'function' ? app.on('settings:changed', () => kick()) : null;

  function dropAllAndShow(assetId) {
    for (const L of layers.slice()) dropLayer(L);
    currentAsset = assetId;
    addLayer(assetId);
  }

  currentAsset = assetFor(currentExpression);
  addLayer(currentAsset);

  const api = {
    el,
    ready,
    /** Switch to an expression sprite of the character (cross-fades). */
    setExpression(id) {
      currentExpression = id || '';
      api.setAsset(assetFor(currentExpression));
    },
    /** Show another picture (cross-fades; the face, frames and tier are worked out again). */
    setAsset(assetId) {
      if (destroyed || assetId === currentAsset) return;
      currentAsset = assetId;
      addLayer(assetId);
    },
    /** Speaking on or off: the mouth follows setLevel when levels arrive, else a syllable rhythm. */
    setSpeaking(on) {
      const next = !!on;
      if (next === speaking) return;
      speaking = next;
      if (speaking) speakStart = clock;
      el.classList.toggle('is-speaking', speaking);
      el.dataset.speaking = String(speaking);
      kick();
    },
    /** The speech level now (0..1), from audio or word boundaries. */
    setLevel(v) {
      const n = Number(v);
      extLevel = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
      extAt = clock;
      kick();
    },
    /** Text arrived (streaming without a voice): the mouth moves for about as long as it takes to say it. */
    pulse(text) {
      const n = syllablesIn(text);
      if (!n) return;
      if (clock >= textUntil) speakStart = clock;
      textUntil = Math.max(textUntil, clock) + n / FACE_MOTION.syllable.rate;
      kick();
    },
    /** Blink now (ignored while a blink is running). */
    blink() {
      if (reduced()) return;
      if (blinker.trigger(clock)) { manualBlink = true; kick(); }
    },
    /** Advance by dt seconds and draw now, independent of the frame loop (captures, tests). */
    step(dt = 1 / 30) {
      if (destroyed) return;
      for (const L of layers) measure(L);
      tick(Math.min(0.1, Math.max(0, Number(dt) || 0)));
    },
    get tier() { return el.dataset.tier || ''; },
    info() {
      const L = layers[layers.length - 1] || null;
      return {
        tier: el.dataset.tier || '', face: L ? L.method : '', confidence: L && L.face ? L.face.confidence : 0,
        boxes: L && L.face ? { eyes: L.face.eyes, mouth: L.face.mouth } : null,
        frames: { blink: !!(L && L.masks.blink), talk: !!(L && L.masks.talk) },
        opaque: !!(L && L.info && L.info.opaque), cutout: !!(L && L.info && L.info.cutout),
        assetId: L ? L.assetId : null, speaking, level: +follower.value.toFixed(3), clock: +clock.toFixed(3),
        running: !!rafId, fps: fpsNow, reduced: reduced(), living: ambient()
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (rafId) { win.cancelAnimationFrame(rafId); rafId = 0; }
      while (disposers.length) disposers.pop()();
      offMarks?.();
      offSettings?.();
      for (const L of layers.slice()) dropLayer(L);
      scratch.width = scratch.height = 1;
      el.remove();
      resolveReady(el.dataset.tier || '');
    }
  };
  return api;
}

/** Forget cached analyses (after a picture changed in place; tests). */
export function forgetPicture(key) {
  if (key) { infoCache.delete(key); infoDone.delete(key); } else { infoCache.clear(); infoDone.clear(); maskCache.clear(); }
}

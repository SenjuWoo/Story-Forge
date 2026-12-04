// Pure parts of the living-image engine: depth, motion masks, particles, presets, layout helpers,
// and DOM-free imports of living.js and soundscape.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  downscaleRGBA, boxBlur, edgeAwareSmooth, normalize, verticalPrior, centerPrior, localContrast,
  borderDistinctness, estimateDepth, estimateMotionMasks, packMaps, analyzeImage
} from '../app/js/ui/living-depth.js';
import {
  createParticleState, stepParticles, resizeParticles, particleCount, resolveAmbience, mulberry32
} from '../app/js/ui/living-particles.js';
import { AMBIENCE, LIVING_PRESETS } from '../app/js/data/visuals.js';

// Synthetic picture: dark blue-black background with a bright warm ellipse (a lit figure) in the centre.
function figurePicture(w = 96, h = 72) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = (x - w / 2) / (w * 0.14), dy = (y - h * 0.55) / (h * 0.3);
      const inFig = dx * dx + dy * dy < 1;
      d[i] = inFig ? 235 : 8; d[i + 1] = inFig ? 200 : 10; d[i + 2] = inFig ? 170 : 22; d[i + 3] = 255;
      if (inFig && (x + y) % 3 === 0) { d[i] = 255; d[i + 1] = 240; } // texture on the figure
    }
  }
  return { data: d, w, h };
}

function inRange01(a) {
  for (const v of a) if (!(v >= 0 && v <= 1)) return false;
  return true;
}

test('downscaleRGBA keeps aspect and caps the long edge', () => {
  const src = new Uint8ClampedArray(1000 * 500 * 4).fill(128);
  const out = downscaleRGBA(src, 1000, 500, 256);
  assert.equal(out.width, 256);
  assert.equal(out.height, 128);
  assert.equal(out.data.length, 256 * 128 * 4);
  assert.equal(out.data[0], 128);
});

test('boxBlur preserves constant fields and size', () => {
  const f = new Float32Array(20 * 10).fill(0.4);
  const b = boxBlur(f, 20, 10, 3, 2);
  assert.equal(b.length, 200);
  for (const v of b) assert.ok(Math.abs(v - 0.4) < 1e-6);
});

test('edgeAwareSmooth keeps a hard guide edge sharper than a plain blur', () => {
  const w = 40, h = 4;
  const guide = new Float32Array(w * h), f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = x < 20 ? 0 : 1; guide[y * w + x] = v; f[y * w + x] = v; }
  const ea = edgeAwareSmooth(f, guide, w, h, { sigmaS: 8, sigmaR: 0.1 });
  const bl = boxBlur(f, w, h, 6, 3);
  const stepEA = ea[20] - ea[19], stepBL = bl[20] - bl[19];
  assert.ok(stepEA > stepBL * 3, `edge-aware step ${stepEA} vs blur ${stepBL}`);
});

test('normalize maps to 0..1 and flat fields to the flat value', () => {
  const n = normalize(Float32Array.from([2, 4, 6, 8, 10]), 0, 1);
  assert.deepEqual(Array.from(n), [0, 0.25, 0.5, 0.75, 1]);
  assert.ok(normalize(new Float32Array(9).fill(3)).every((v) => v === 0.5));
});

test('priors: vertical rises downward, centre peaks in the middle', () => {
  const v = verticalPrior(8, 10);
  assert.ok(v[0] < v[9 * 8]);
  assert.ok(inRange01(v));
  const c = centerPrior(21, 21, { cx: 0.5, cy: 0.5 });
  assert.ok(c[10 * 21 + 10] > c[0]);
  assert.ok(inRange01(c));
});

test('cues are 0..1 with correct sizes', () => {
  const { data, w, h } = figurePicture();
  const luma = new Float32Array(w * h).map((_, i) => data[i * 4] / 255);
  const lc = localContrast(luma, w, h);
  const bd = borderDistinctness(data, w, h);
  assert.equal(lc.length, w * h);
  assert.equal(bd.length, w * h);
  assert.ok(inRange01(lc) && inRange01(bd));
  assert.ok(bd[Math.round(h * 0.55) * w + w / 2] > bd[0], 'figure is distinct from the border');
});

test('estimateDepth: range, dimensions, determinism, figure nearer than top corners', () => {
  const { data, w, h } = figurePicture();
  const a = estimateDepth(data, w, h);
  const b = estimateDepth(data, w, h);
  assert.equal(a.depth.length, w * h);
  assert.equal(a.width, w);
  assert.equal(a.height, h);
  assert.ok(inRange01(a.depth));
  assert.deepEqual(Array.from(a.depth), Array.from(b.depth), 'deterministic');
  const fig = a.depth[Math.round(h * 0.55) * w + Math.round(w / 2)];
  const tl = a.depth[0], tr = a.depth[w - 1];
  assert.ok(fig > tl + 0.2 && fig > tr + 0.2, `figure ${fig} vs corners ${tl}, ${tr}`);
  assert.ok(a.pivot > 0 && a.pivot < 1);
  assert.ok(a.focus[0] >= 0.3 && a.focus[0] <= 0.7 && a.focus[1] >= 0.3 && a.focus[1] <= 0.7);
  assert.ok(a.subject > 0.2, `subject strength ${a.subject}`);
});

test('estimateDepth: a plain horizon gradient reads lower = nearer', () => {
  const w = 64, h = 48, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, v = y < h / 2 ? 40 : 90 + ((x * 7 + y * 13) % 30);
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  const { depth } = estimateDepth(d, w, h);
  assert.ok(depth[(h - 2) * w + w / 2] > depth[2 * w + w / 2]);
});

test('estimateDepth handles a flat image and a 1x1 image', () => {
  const flat = new Uint8ClampedArray(16 * 16 * 4).fill(100);
  const r = estimateDepth(flat, 16, 16);
  assert.ok(inRange01(r.depth));
  const one = estimateDepth(new Uint8ClampedArray([10, 20, 30, 255]), 1, 1);
  assert.equal(one.depth.length, 1);
  assert.ok(inRange01(one.depth));
});

test('motion masks: sway lives in the upper detail, breathe on the central mass', () => {
  const w = 80, h = 60, d = new Uint8ClampedArray(w * h * 4);
  // fine checker detail (foliage-like) in the left half, smooth gradient in the right half
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, v = x < w / 2 ? ((x + y) % 2 ? 200 : 40) : 60 + y;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  const est = estimateDepth(d, w, h);
  const { sway, breathe } = estimateMotionMasks(est.luma, est.depth, w, h, [0.5, 0.5]);
  assert.equal(sway.length, w * h);
  assert.equal(breathe.length, w * h);
  assert.ok(inRange01(sway) && inRange01(breathe));
  const row = (fy) => Math.round(h * fy) * w;
  const top = sway[row(0.2) + w / 4], bottom = sway[(h - 2) * w + w / 4], smooth = sway[row(0.2) + Math.round(w * 0.85)];
  assert.ok(top > 0.3 && top > bottom * 4, `sway top ${top} bottom ${bottom}`);
  assert.ok(top > smooth * 4, `sway detail ${top} vs smooth ${smooth}`);
  const c = breathe[Math.round(h / 2) * w + w / 2], corner = breathe[0];
  assert.ok(c > 0.8 && c > corner * 3, `breathe centre ${c} corner ${corner}`);
  // smooth falloff: neighbouring pixels never jump
  let maxStep = 0;
  for (let i = 1; i < w; i++) maxStep = Math.max(maxStep, Math.abs(breathe[(h >> 1) * w + i] - breathe[(h >> 1) * w + i - 1]));
  assert.ok(maxStep < 0.1, `breathe step ${maxStep}`);
});

test('packMaps and analyzeImage produce an RGBA texture of the analysis size', () => {
  const { data, w, h } = figurePicture(400, 300);
  const a = analyzeImage(data, w, h);
  assert.equal(a.width, 256);
  assert.equal(a.height, 192);
  assert.equal(a.maps.length, 256 * 192 * 4);
  assert.ok(a.maps[3] >= 0 && a.maps[3] <= 255);
  const p = packMaps(Float32Array.of(0, 1), Float32Array.of(0.5, 0), Float32Array.of(1, 0));
  assert.deepEqual(Array.from(p), [0, 128, 255, 128, 255, 0, 0, 128], 'no regions: flow code 0.5 (none)');
  const f = packMaps(Float32Array.of(0, 0), Float32Array.of(0, 0), Float32Array.of(0, 0), { sky: Float32Array.of(1, 0), water: Float32Array.of(0, 1) });
  assert.deepEqual([f[3], f[7]], [0, 255], 'full sky 0, full water 255');
});

test('particles: counts follow area, ids resolve, none is empty', () => {
  const amb = AMBIENCE.snow;
  const n1 = particleCount(amb, 1000, 1000);
  const n2 = particleCount(amb, 2000, 1000);
  assert.equal(n1, 120);
  assert.equal(n2, 240);
  assert.equal(resolveAmbience('none'), null);
  assert.equal(resolveAmbience('nope'), null);
  assert.equal(resolveAmbience('rain'), AMBIENCE.rain);
  assert.equal(createParticleState({ ambience: 'none', width: 800, height: 600 }).particles.length, 0);
  const s = createParticleState({ ambience: 'dust', width: 1280, height: 720, seed: 3 });
  assert.equal(s.particles.length, Math.round(40 * 1280 * 720 / 1e6));
  resizeParticles(s, 640, 360);
  assert.equal(s.particles.length, Math.round(40 * 640 * 360 / 1e6));
});

test('particles: deterministic for a seed, different across seeds', () => {
  const run = (seed) => {
    const s = createParticleState({ ambience: 'embers', width: 800, height: 600, seed });
    for (let i = 0; i < 120; i++) stepParticles(s, 1 / 60);
    return s.particles.map((p) => [p.x, p.y]);
  };
  assert.deepEqual(run(7), run(7));
  assert.notDeepEqual(run(7), run(8));
  const r = mulberry32(1), r2 = mulberry32(1);
  assert.equal(r(), r2());
});

test('particles: every ambience stays within bounds and wraps', () => {
  for (const id of Object.keys(AMBIENCE)) {
    if (!AMBIENCE[id]) continue;
    const W = 640, H = 360;
    const s = createParticleState({ ambience: id, width: W, height: H, seed: 11 });
    const n = s.particles.length;
    for (let i = 0; i < 600; i++) stepParticles(s, 1 / 30);
    assert.equal(s.particles.length, n, `${id} count stable`);
    for (const p of s.particles) {
      const m = p.size * 1.5 + 4 + 1e-6;
      assert.ok(p.x >= -m && p.x <= W + m, `${id} x ${p.x}`);
      assert.ok(p.y >= -m && p.y <= H + m, `${id} y ${p.y}`);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    }
  }
  // rain falls fast: one particle must have wrapped (re-entered at the top) within 2 s
  const s = createParticleState({ ambience: 'rain', width: 400, height: 300, seed: 5 });
  const p = s.particles[0];
  let wrapped = false, prev = p.y;
  for (let i = 0; i < 120; i++) { stepParticles(s, 1 / 60); if (p.y < prev - 100) wrapped = true; prev = p.y; }
  assert.ok(wrapped, 'rain particle wrapped to the top');
});

test('living.js and soundscape.js import in Node without touching the DOM', async () => {
  const before = { document: globalThis.document, window: globalThis.window };
  assert.equal(typeof globalThis.document, 'undefined');
  const living = await import('../app/js/ui/living.js');
  const sound = await import('../app/js/ui/soundscape.js');
  assert.equal(typeof living.createLivingImage, 'function');
  assert.equal(typeof sound.createSoundscape, 'function');
  assert.equal(globalThis.document, before.document);
  assert.equal(globalThis.window, before.window);
  // a soundscape without Web Audio is a silent no-op, never a throw
  const s = sound.createSoundscape();
  s.play('rain', { volume: 0.5 });
  s.setVolume(0.2);
  s.stop();
  s.destroy();
  assert.equal(s.current, 'none');
  assert.deepEqual([...sound.SOUNDSCAPE_IDS].sort(), Object.keys(AMBIENCE).sort());
});

test('preset resolution: id, unknown id -> gentle, object merged and clamped', async () => {
  const { resolvePreset, GRADES } = await import('../app/js/ui/living.js');
  for (const p of LIVING_PRESETS) assert.equal(resolvePreset(p.id).id, p.id);
  assert.equal(resolvePreset('does-not-exist').id, 'gentle');
  assert.equal(resolvePreset(undefined).id, 'gentle');
  const custom = resolvePreset({ depth: 5, zoom: 1, grade: 'sepia', particles: 'rain' });
  assert.equal(custom.depth, 1);
  assert.equal(custom.zoom, 0.2);
  assert.equal(custom.sway, 0);
  assert.equal(custom.grade, 'none');
  assert.equal(custom.particles, 'rain');
  for (const p of LIVING_PRESETS) assert.ok(GRADES[p.grade], `grade ${p.grade} defined`);
  // resolving never mutates the shared data
  const g = LIVING_PRESETS.find((p) => p.id === 'gentle');
  resolvePreset('gentle').depth = 99;
  assert.equal(g.depth, 0.35);
});

test('pickLivingPreset follows LIVING_HINTS', async () => {
  const { pickLivingPreset } = await import('../app/js/ui/living.js');
  assert.equal(pickLivingPreset('A knight in the pouring rain, thunder overhead'), 'storm');
  assert.equal(pickLivingPreset('Neon arcade in a cyberpunk alley'), 'neon-night');
  assert.equal(pickLivingPreset('upper body portrait, soft light'), 'portrait');
  assert.equal(pickLivingPreset('candles flicker in the crypt'), 'firelit');
  assert.equal(pickLivingPreset('a quiet kitchen'), 'gentle');
  assert.equal(pickLivingPreset('', 'still'), 'still');
  assert.equal(pickLivingPreset('icebergs'), 'gentle', 'whole words only');
});

test('layout helpers: fit scale, internal size caps, spring, breath, noise', async () => {
  const { fitScale, internalSize, springStep, breathWave, smoothNoise, MAX_PIXELS } = await import('../app/js/ui/living.js');
  const cover = fitScale('cover', 1600, 900, 1000, 1000);
  assert.deepEqual(cover, [1, 900 / 1600]);
  const contain = fitScale('contain', 1600, 900, 1000, 1000);
  assert.deepEqual(contain, [1600 / 900, 1]);
  assert.deepEqual(fitScale('cover', 0, 0, 10, 10), [1, 1]);
  const [w, h] = internalSize(1280, 720, 3);
  assert.ok(w * h <= MAX_PIXELS + 4000);
  assert.ok(Math.abs(w / h - 16 / 9) < 0.01);
  assert.deepEqual(internalSize(640, 360, 1), [640, 360]);
  assert.deepEqual(internalSize(640, 360, 2), [1280, 720]);
  assert.deepEqual(internalSize(0, 0, 1), [1, 1]);
  const s = { x: 0, v: 0 };
  let max = 0;
  for (let i = 0; i < 300; i++) { springStep(s, 1, 5, 1 / 60); max = Math.max(max, s.x); }
  assert.ok(max <= 1 + 1e-9, 'critically damped: no overshoot');
  assert.ok(Math.abs(s.x - 1) < 1e-3);
  assert.ok(Math.abs(breathWave(0) + 1) < 1e-9);
  assert.ok(Math.abs(breathWave(4.6 * 0.42) - 1) < 1e-9);
  let jump = 0;
  for (let t = 0; t < 20; t += 0.01) jump = Math.max(jump, Math.abs(smoothNoise(t + 0.01) - smoothNoise(t)));
  assert.ok(jump < 0.08, `noise is smooth (max step ${jump})`);
  for (let t = 0; t < 50; t += 0.37) assert.ok(Math.abs(smoothNoise(t)) <= 1);
});

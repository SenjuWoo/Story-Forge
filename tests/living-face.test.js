// Talking portraits, the pure parts (core/face.js): the frame difference mask, the face finder on
// synthetic pictures (and nothing on noise), marks and their precedence, the blink scheduler, the
// level follower and syllable rhythm; project.assetMarks normalisation; an external depth map.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  diffMask, maskUsable, findFace, normMarks, faceFromMarks, chooseFace, assetMarksFor, setAssetMarks, normAssetMarks, marksFromFace,
  planBlinks, blinkAmount, createBlinker, createLevelFollower, syllableLevel, mouthOpening, syllablesIn, seededRandom
} from '../app/js/core/face.js';
import { FACE_MOTION, STARTER_FACE_MARKS } from '../app/js/data/visuals.js';
import { STARTERS } from '../app/js/data/index.js';
import { artSlug } from '../app/js/data/starter-art.js';
import { newProject } from '../app/js/core/schema.js';
import { depthFromMap, analyzeImage } from '../app/js/ui/living-depth.js';

// ---------- synthetic pictures ----------

function canvas(w, h, rgb = [24, 30, 52], a = 255) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = a; }
  return d;
}
function ellipse(d, w, h, cx, cy, rx, ry, rgb, a = 255) {
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(h - 1, Math.ceil(cy + ry)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(w - 1, Math.ceil(cx + rx)); x++) {
      const u = (x - cx) / rx, v = (y - cy) / ry;
      if (u * u + v * v > 1) continue;
      const i = (y * w + x) * 4;
      d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = a;
    }
  }
}
const SKIN = [222, 170, 138];

/** A painted head and shoulders: hair, a skin oval, two dark eyes with whites, brows, a mouth. */
function portrait(w = 200, h = 260, { bg = [24, 30, 52], alpha = 255 } = {}) {
  const d = canvas(w, h, bg, alpha);
  const cx = w / 2, cy = h * 0.42, rx = w * 0.2, ry = h * 0.2;
  ellipse(d, w, h, cx, h * 1.02, w * 0.42, h * 0.2, [70, 60, 90]);    // shoulders
  ellipse(d, w, h, cx, cy + ry * 0.9, rx * 0.45, ry * 0.5, SKIN);     // neck
  ellipse(d, w, h, cx, cy - ry * 0.25, rx * 1.15, ry * 0.95, [60, 38, 26]); // hair behind
  ellipse(d, w, h, cx, cy, rx, ry, SKIN);                             // face
  const eyeY = cy - ry * 0.12, ex = rx * 0.42;
  for (const s of [-1, 1]) {
    ellipse(d, w, h, cx + s * ex, eyeY - ry * 0.2, rx * 0.26, ry * 0.035, [70, 45, 35]); // brow
    ellipse(d, w, h, cx + s * ex, eyeY, rx * 0.22, ry * 0.09, [240, 238, 232]);          // white
    ellipse(d, w, h, cx + s * ex, eyeY, rx * 0.1, ry * 0.085, [40, 30, 28]);             // iris
  }
  ellipse(d, w, h, cx, cy + ry * 0.5, rx * 0.3, ry * 0.07, [150, 60, 62]); // mouth
  return { data: d, width: w, height: h, eyeY: eyeY / h, eyes: [(cx - ex) / w, (cx + ex) / w], mouth: [cx / w, (cy + ry * 0.5) / h] };
}

function noise(w, h, seed = 7) {
  const rnd = seededRandom(seed);
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = rnd() * 255; d[i + 1] = rnd() * 255; d[i + 2] = rnd() * 255; d[i + 3] = 255; }
  return d;
}

const centre = (b) => [b.x + b.w / 2, b.y + b.h / 2];

// ---------- diff mask ----------

test('diffMask: covers only where the frame differs, feathered, with its bounding box', () => {
  const w = 80, h = 60;
  const base = canvas(w, h, [120, 110, 100]);
  const frame = base.slice();
  for (let y = 20; y < 30; y++) for (let x = 30; x < 44; x++) { const i = (y * w + x) * 4; frame[i] = 20; frame[i + 1] = 20; frame[i + 2] = 30; }
  const m = diffMask(base, frame, w, h);
  assert.equal(m.width, w);
  assert.equal(m.height, h);
  assert.ok(m.mask[25 * w + 37] > 200, 'inside the change');
  assert.equal(m.mask[5 * w + 5], 0, 'far outside stays 0');
  assert.ok(m.coverage > 0.02 && m.coverage < 0.15, `coverage ${m.coverage}`);
  assert.ok(m.box.x <= 30 / w && m.box.x + m.box.w >= 44 / w, 'box spans the change');
  assert.ok(maskUsable(m));
});

test('diffMask: identical pictures give an empty mask; noise-level changes are ignored', () => {
  const w = 40, h = 40;
  const base = canvas(w, h, [100, 100, 100]);
  const same = diffMask(base, base.slice(), w, h);
  assert.equal(same.coverage, 0);
  assert.equal(maskUsable(same), false, 'nothing to blend');
  const jitter = base.slice();
  for (let i = 0; i < jitter.length; i += 4) jitter[i] += (i / 4) % 2 ? 4 : -4;
  assert.equal(diffMask(base, jitter, w, h).coverage, 0);
});

test('diffMask: regions keep the mask to the eye or mouth boxes; a changed whole picture is not usable', () => {
  const w = 80, h = 60;
  const base = canvas(w, h, [120, 110, 100]);
  const frame = base.slice();
  const paint = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; frame[i] = 10; frame[i + 1] = 10; frame[i + 2] = 10; } };
  paint(10, 10, 20, 16); // inside the region
  paint(60, 40, 72, 52); // elsewhere (a shifted hand)
  const m = diffMask(base, frame, w, h, { regions: [{ x: 0.1, y: 0.15, w: 0.15, h: 0.12 }] });
  assert.ok(m.mask[13 * w + 15] > 200);
  assert.equal(m.mask[46 * w + 66], 0, 'outside the region is dropped');
  const all = diffMask(base, canvas(w, h, [10, 200, 30]), w, h);
  assert.ok(all.coverage > 0.9);
  assert.equal(maskUsable(all), false);
});

// ---------- face finder ----------

test('findFace: finds the eyes and the mouth of a painted portrait', () => {
  const p = portrait();
  const f = findFace(p.data, p.width, p.height);
  assert.ok(f, 'a face');
  assert.equal(f.method, 'heuristic');
  assert.ok(f.confidence >= FACE_MOTION.detect.minConfidence, `confidence ${f.confidence}`);
  const [l, r] = f.eyes.map(centre);
  assert.ok(l[0] < r[0], 'left eye first');
  assert.ok(Math.abs(l[0] - p.eyes[0]) < 0.06 && Math.abs(r[0] - p.eyes[1]) < 0.06, `eyes x ${l[0]} ${r[0]}`);
  assert.ok(Math.abs(l[1] - p.eyeY) < 0.05 && Math.abs(r[1] - p.eyeY) < 0.05, `eyes y ${l[1]} ${r[1]}`);
  const m = centre(f.mouth);
  assert.ok(Math.abs(m[0] - p.mouth[0]) < 0.06 && Math.abs(m[1] - p.mouth[1]) < 0.06, `mouth ${m}`);
});

test('findFace: works on a cut-out sprite (transparent background)', () => {
  const p = portrait(200, 260, { bg: [0, 0, 0], alpha: 0 });
  const f = findFace(p.data, p.width, p.height);
  assert.ok(f, 'a face');
  assert.equal(f.cutout, true);
  const [l, r] = f.eyes.map(centre);
  assert.ok(Math.abs(l[1] - p.eyeY) < 0.05 && Math.abs(r[1] - p.eyeY) < 0.05);
});

test('findFace: null on noise, a flat picture and a skin-coloured blob without features', () => {
  assert.equal(findFace(noise(160, 200), 160, 200), null);
  assert.equal(findFace(canvas(120, 120, [128, 128, 128]), 120, 120), null);
  const blob = canvas(160, 200);
  ellipse(blob, 160, 200, 80, 90, 40, 52, SKIN);
  assert.equal(findFace(blob, 160, 200), null);
  assert.equal(findFace(new Uint8ClampedArray(0), 0, 0), null);
});

// ---------- marks ----------

test('marks: normalised (eyes sorted, clamped, size from the eye distance); incomplete marks are null', () => {
  const m = normMarks({ eyes: [[0.62, 0.4], [0.38, 0.41]], mouth: [0.5, 1.4] });
  assert.deepEqual(m.eyes, [[0.38, 0.41], [0.62, 0.4]]);
  assert.deepEqual(m.mouth, [0.5, 1]);
  assert.ok(Math.abs(m.size - 0.24 * 0.45) < 0.002);
  assert.equal(normMarks({ eyes: [[0.4, 0.4]], mouth: [0.5, 0.6] }), null);
  assert.equal(normMarks(null), null);
  assert.equal(normMarks({ eyes: [[0.4, 'x'], [0.6, 0.4]], mouth: [0.5, 0.6] }), null);
});

test('marks: a face from marks has boxes centred on the marks; marks beat detection', () => {
  const marks = { eyes: [[0.4, 0.35], [0.6, 0.35]], mouth: [0.5, 0.55], size: 0.08 };
  const f = faceFromMarks(marks, 0.75);
  assert.equal(f.method, 'marks');
  assert.equal(f.confidence, 1);
  const [l, r] = f.eyes.map(centre);
  assert.ok(Math.abs(l[0] - 0.4) < 1e-6 && Math.abs(r[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(centre(f.mouth)[1] - 0.55) < 1e-6);
  const detected = findFace(portrait().data, 200, 260);
  assert.equal(chooseFace(marks, detected, 0.75).method, 'marks', 'marks win');
  assert.equal(chooseFace(null, detected, 0.75), detected, 'else detection');
  assert.equal(chooseFace(null, { ...detected, confidence: 0.2 }, 0.75), null, 'a weak detection is not used');
  assert.equal(chooseFace(null, null), null);
  const back = marksFromFace(f);
  assert.ok(Math.abs(back.eyes[0][0] - 0.4) < 0.001 && Math.abs(back.mouth[1] - 0.55) < 0.001);
});

test('marks: stored per picture on the project, removable, normalised by the schema', () => {
  const p = newProject({ title: 'Marks' });
  assert.deepEqual(p.assetMarks, {});
  const saved = setAssetMarks(p, 'ast_1', { eyes: [[0.6, 0.3], [0.4, 0.3]], mouth: [0.5, 0.5] });
  assert.deepEqual(saved.eyes[0], [0.4, 0.3]);
  assert.deepEqual(assetMarksFor(p, 'ast_1'), saved);
  assert.equal(assetMarksFor(p, 'ast_2'), null);
  setAssetMarks(p, 'ast_1', null);
  assert.equal(p.assetMarks.ast_1, undefined);
  assert.deepEqual(normAssetMarks({ a: { eyes: [[0.4, 0.3], [0.6, 0.3]], mouth: [0.5, 0.5] }, b: { eyes: [] }, c: 'x' }), { a: normMarks({ eyes: [[0.4, 0.3], [0.6, 0.3]], mouth: [0.5, 0.5] }) });
  const loaded = newProject({ title: 'Old', assetMarks: { good: { eyes: [[0.4, 0.3], [0.6, 0.3]], mouth: [0.5, 0.5], size: 0.05 }, bad: 7 } });
  assert.deepEqual(Object.keys(loaded.assetMarks), ['good']);
});

test('starter pictures ship with face marks for every character, valid and inside the face area', () => {
  for (const s of STARTERS) {
    if (s.art === false) continue;
    for (const c of s.cast || []) {
      const m = STARTER_FACE_MARKS[artSlug(c.name)];
      assert.ok(m, `marks for ${c.name}`);
      const n = normMarks(m);
      assert.ok(n, `valid marks for ${c.name}`);
      assert.ok(n.eyes[0][1] < n.mouth[1] && n.eyes[1][1] < n.mouth[1], `${c.name}: the mouth is below the eyes`);
      assert.ok(n.eyes[1][0] - n.eyes[0][0] > n.size, `${c.name}: the eyes do not overlap`);
    }
  }
});

// ---------- blinks ----------

test('planBlinks: never overlap, gaps within the configured range (or a quick double), deterministic', () => {
  const cfg = FACE_MOTION.blink;
  const dur = cfg.close + cfg.hold + cfg.open;
  const a = planBlinks(42, 0, 600);
  assert.deepEqual(a, planBlinks(42, 0, 600), 'same seed, same blinks');
  assert.notDeepEqual(a, planBlinks(43, 0, 600));
  assert.ok(a.length > 600 / cfg.max && a.length < (600 / cfg.min) * 2.5, `count ${a.length}`);
  let doubles = 0;
  for (let i = 1; i < a.length; i++) {
    assert.ok(a[i].start >= a[i - 1].end, 'no overlap');
    const gap = a[i].start - a[i - 1].start;
    if (Math.abs(gap - (dur + cfg.doubleGap)) < 1e-9) doubles++;
    else assert.ok(gap >= Math.max(cfg.min, dur + 0.5) - 1e-9 && gap <= cfg.max + 1e-9, `gap ${gap}`);
  }
  assert.ok(doubles > 0, 'an occasional double blink');
});

test('blinkAmount: closes quickly, holds, opens; 0 outside the blink', () => {
  const cfg = FACE_MOTION.blink;
  const b = { start: 1, end: 1 + cfg.close + cfg.hold + cfg.open };
  assert.equal(blinkAmount(b, 0.5), 0);
  assert.equal(blinkAmount(b, 1 + cfg.close + cfg.hold / 2), 1);
  assert.ok(blinkAmount(b, 1 + cfg.close / 2) > 0 && blinkAmount(b, 1 + cfg.close / 2) < 1);
  assert.equal(blinkAmount(b, b.end + 0.01), 0);
});

test('createBlinker: blinks on its own at 2-6 s, trigger blinks now unless one is running', () => {
  const bl = createBlinker(5);
  let firstAt = null, count = 0, was = false;
  for (let t = 0; t < 60; t += 1 / 60) {
    const v = bl.amount(t);
    if (v > 0 && !was) { count++; if (firstAt === null) firstAt = t; }
    was = v > 0;
  }
  assert.ok(firstAt !== null && firstAt <= FACE_MOTION.blink.max, `first blink at ${firstAt}`);
  assert.ok(count >= 60 / FACE_MOTION.blink.max && count <= (60 / FACE_MOTION.blink.min) * 2.2, `blinks ${count}`);
  const b2 = createBlinker(9);
  assert.equal(b2.trigger(0.2), true);
  assert.equal(b2.busy, true);
  assert.equal(b2.trigger(0.25), false, 'no overlapping blink');
  assert.ok(b2.amount(0.2 + FACE_MOTION.blink.close + 0.01) > 0.9);
});

// ---------- speech level ----------

test('createLevelFollower: opens fast, closes slower, stays in 0..1', () => {
  const f = createLevelFollower();
  const up = f.step(1, 0.05);
  assert.ok(up > 0.6 && up <= 1, `attack ${up}`);
  for (let i = 0; i < 20; i++) f.step(1, 0.05);
  const top = f.value;
  const down = f.step(0, 0.05);
  assert.ok(top - down < up && down > 0.4, `release ${down} is slower than attack ${up}`);
  f.step(5, 1);
  assert.ok(f.value <= 1);
  f.reset();
  assert.equal(f.value, 0);
});

test('syllableLevel and mouthOpening: a rhythm in 0..1 with pauses; jitter keeps the mouth near the level', () => {
  let zeros = 0, peaks = 0;
  for (let t = 0; t < 10; t += 0.01) {
    const v = syllableLevel(t, 3);
    assert.ok(v >= 0 && v <= 1);
    if (v === 0) zeros++;
    if (v > 0.5) peaks++;
  }
  assert.ok(zeros > 50 && peaks > 100, `zeros ${zeros} peaks ${peaks}`);
  assert.equal(syllableLevel(-1), 0);
  assert.equal(mouthOpening(0, 1), 0);
  for (let t = 0; t < 2; t += 0.07) {
    const o = mouthOpening(0.6, t, 2);
    assert.ok(o >= 0.6 * (1 - FACE_MOTION.mouth.jitter) - 1e-9 && o <= 0.6 * (1 + FACE_MOTION.mouth.jitter) + 1e-9);
  }
  assert.equal(syllablesIn('Hello there, old friend'), 6);
  assert.equal(syllablesIn(''), 0);
});

// ---------- sharper depth ----------

test('depthFromMap: an external depth map (white = near) replaces the estimate', () => {
  const w = 64, h = 48;
  const map = new Uint8ClampedArray(32 * 24 * 4);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 32; x++) { const i = (y * 32 + x) * 4; const v = x < 16 ? 240 : 20; map[i] = map[i + 1] = map[i + 2] = v; map[i + 3] = 255; }
  const d = depthFromMap(map, 32, 24, w, h);
  assert.equal(d.length, w * h);
  assert.ok(d[24 * w + 5] > d[24 * w + 58], 'left (white) is nearer');
  assert.equal(depthFromMap(canvas(8, 8, [90, 90, 90]), 8, 8, w, h), null, 'a flat map says nothing');
  const pic = canvas(w, h, [100, 120, 140]);
  const a = analyzeImage(pic, w, h, 640, { depth: { data: map, width: 32, height: 24 } });
  assert.equal(a.external, true);
  assert.equal(analyzeImage(pic, w, h, 640).external, false);
});

// Scene beats (docs/LIVING.md "Scene beats") and the wallpaper-style regions of a living picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sceneBeats, mergeBeatState, beatPreset, beatDark } from '../app/js/core/scene-beats.js';
import { narrationRuns } from '../app/js/core/sound-cues.js';
import { estimateRegions, findLights, analyzeImage, lumaSat, estimateDepth } from '../app/js/ui/living-depth.js';
import { normSound } from '../app/js/core/sound-settings.js';
import { BEAT_MAX_SHOTS } from '../app/js/data/visuals.js';

const kinds = (b) => b.shots.map((s) => s.kind);

test('beats: impacts shake, thunder and lightning are one strike, blasts flash', () => {
  assert.deepEqual(kinds(sceneBeats('*The door shuts with a hard —SLAM— behind him.* Get out.')), ['shake']);
  const storm = sceneBeats('*Lightning splits the sky. —KRAKOOM— Rain begins to hammer the windows.*\nWe should go.');
  assert.deepEqual(kinds(storm), ['lightning', 'shake'], 'the phrase and the cue are one strike, plus its rumble');
  assert.equal(storm.state.weather, 'rain');
  const blast = sceneBeats('The storm breaks over the harbour. "Run!" he shouts as the warehouse explodes.', { narrator: true });
  assert.deepEqual(kinds(blast), ['flash', 'shake']);
  assert.equal(blast.state.weather, 'storm');
});

test('beats: soft cues are soft, loud ones full; dialogue and bare speech never fire', () => {
  const soft = sceneBeats('*She hums —hmh— and looks away. A soft —thud— upstairs.*');
  assert.deepEqual(kinds(soft), ['shake']);
  assert.ok(soft.shots[0].strength < 0.5);
  assert.equal(sceneBeats('*A —THUD— upstairs.*').shots[0].strength, 1);
  assert.deepEqual(sceneBeats('Lights go out, she said nothing. I will blow up the city.'), { shots: [], state: {} }, 'a character talking (no asterisks, no quotes)');
  assert.deepEqual(sceneBeats('*She smiles.* The lights go out when I say so.').state, {}, 'speech outside the narration');
  assert.deepEqual(sceneBeats('"The storm breaks tonight," she says.', { narrator: true }).state, {}, 'quoted speech in a narrator reply');
});

test('beats: state changes in reading order, the last one wins; shots capped', () => {
  assert.deepEqual(sceneBeats('*The lights go out.* Who is there?').state, { lights: 'out' });
  assert.deepEqual(sceneBeats('*Dawn breaks over the hills; the rain stops.*').state, { time: 'dawn', weather: 'clear' });
  assert.deepEqual(sceneBeats('*Rain begins to fall. Later the rain stops.*').state, { weather: 'clear' });
  assert.deepEqual(sceneBeats('*The power fails. A moment later the lights come back on.*').state, { lights: 'on' });
  assert.deepEqual(kinds(sceneBeats('*The lights flicker.*')), ['flicker']);
  assert.deepEqual(sceneBeats('*She turns the lights off.*').state, { lights: 'out' });
  assert.deepEqual(sceneBeats('*He flicks the lights on.*').state, { lights: 'on' });
  assert.deepEqual(sceneBeats('*She turns the lights.*').state, {}, 'no direction, no change');
  assert.deepEqual(sceneBeats('*My power fails me, she thinks.*').state, {}, 'an idiom is not a power cut');
  assert.deepEqual(sceneBeats('*She sits by the fire at the hearth.*'), { shots: [], state: {} }, 'a hearth fire is not gunfire');
  assert.deepEqual(kinds(sceneBeats('*He fires at the door.*')), ['flash']);
  assert.deepEqual(sceneBeats('*A tremor runs through her voice.*').shots, [], 'a figurative tremor does not shake');
  const many = sceneBeats('*—BANG— —CRASH— —SLAM— —THUD— —WHAM— —SMASH— everything at once, across a long, long hallway that never seems to end, one after another.*');
  assert.ok(many.shots.length <= BEAT_MAX_SHOTS);
  assert.deepEqual(sceneBeats(''), { shots: [], state: {} });
});

test('beats: merged state, preset and darkness', () => {
  assert.deepEqual(mergeBeatState({ weather: 'rain', lights: 'out' }, { weather: 'clear' }), { lights: 'out' });
  assert.deepEqual(mergeBeatState({ lights: 'out' }, { lights: 'on' }), {});
  assert.deepEqual(mergeBeatState({ weather: 'nope' }, { mood: 'x' }), {}, 'unknown keys and values dropped');
  const base = { id: 'gentle', depth: 0.35, particles: 'dust', grade: 'none', flicker: 0 };
  assert.deepEqual(beatPreset(base, {}), base);
  const still = { id: 'still', depth: 0, breathe: 0, sway: 0, zoom: 0, flicker: 0, particles: 'none', grade: 'none' };
  assert.deepEqual(beatPreset(still, { weather: 'rain' }), still, 'Still stays still');
  const p = beatPreset(base, { weather: 'storm', time: 'dawn' });
  assert.equal(p.particles, 'rain');
  assert.equal(p.grade, 'cold', 'weather after time: rain at dawn is grey');
  assert.equal(p.flicker, 0.35);
  assert.equal(p.depth, 0.35);
  assert.equal(beatDark({ lights: 'out' }), 0.8);
  assert.equal(beatDark({ time: 'night' }), 0.25);
  assert.equal(beatDark({ time: 'night', lights: 'on' }), 0);
  assert.equal(beatDark({}), 0);
});

test('narration runs: asterisks, a narrator\'s prose outside quotes, bare speech is none', () => {
  assert.deepEqual(narrationRuns('Hi. *She waves.* Bye.').map((r) => r.text), ['She waves.']);
  assert.equal(narrationRuns('Hi. *She waves.* Bye.')[0].at, 5);
  assert.deepEqual(narrationRuns('He runs. "Go!" he shouts.', { narrator: true }).map((r) => r.text.trim()), ['He runs.', 'he shouts.']);
  assert.deepEqual(narrationRuns('just talking here'), []);
});

test('animate setting: Living by default, clips only on request', () => {
  assert.equal(normSound(undefined).animate, 'living');
  assert.equal(normSound({ animate: 'video' }).animate, 'video');
});

// ---------- regions ----------

/** A lake at night: dark blue sky with a moon, a textured green shore, a blue lake below. */
function lakePicture(w = 192, h = 128) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r, g, b;
      if (y < h * 0.42) { r = 20; g = 30; b = 70 + Math.round(y * 0.3); }
      else if (y < h * 0.55) { const t = ((x * 7 + y * 13) % 5) * 18; r = 30 + t; g = 80 + t; b = 30; }
      else { r = 25; g = 60; b = 120 + ((y % 3) * 6); }
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
  }
  // the moon: a small bright disc in the sky
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((x - w * 0.75) ** 2 + (y - h * 0.15) ** 2 < 16) { const i = (y * w + x) * 4; d[i] = 255; d[i + 1] = 245; d[i + 2] = 210; }
  }
  return { d, w, h };
}

/** A warm room: an orange wall, a brown floor, a figure, no sky, no water. */
function roomPicture(w = 160, h = 120) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const fig = ((x - w / 2) / (w * 0.15)) ** 2 + ((y - h * 0.55) / (h * 0.35)) ** 2 < 1;
      const floor = y > h * 0.7;
      d[i] = fig ? 220 : floor ? 110 : 190; d[i + 1] = fig ? 180 : floor ? 70 : 110; d[i + 2] = fig ? 160 : floor ? 40 : 60; d[i + 3] = 255;
    }
  }
  return { d, w, h };
}

function regionsOf({ d, w, h }) {
  const { luma } = lumaSat(d, w, h);
  const { depth } = estimateDepth(d, w, h);
  return estimateRegions(d, luma, depth, w, h);
}
const meanRows = (f, w, y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) { s += f[y * w + x]; n++; } return s / n; };

test('regions: a lake under a night sky has sky on top, water below and the moon as a light', () => {
  const pic = lakePicture();
  const r = regionsOf(pic);
  const { w, h } = pic;
  assert.ok(meanRows(r.sky, w, 0, Math.round(h * 0.2)) > 0.6, 'sky along the top');
  assert.ok(meanRows(r.sky, w, Math.round(h * 0.7), h) < 0.05, 'no sky in the lake');
  assert.ok(meanRows(r.water, w, Math.round(h * 0.7), h) > 0.6, 'water in the lake');
  assert.ok(meanRows(r.water, w, 0, Math.round(h * 0.3)) < 0.05, 'no water in the sky');
  assert.ok(r.lights.length >= 1);
  const moon = r.lights[0];
  assert.ok(Math.abs(moon.x - 0.75) < 0.05 && Math.abs(moon.y - 0.15) < 0.05, `moon at ${moon.x},${moon.y}`);
  assert.ok(moon.r > 0 && moon.r <= 0.07 && moon.i > 0 && moon.color.length === 3);
});

test('regions: a warm room has no sky, no water and no false lamps', () => {
  const r = regionsOf(roomPicture());
  assert.equal(r.skyArea, 0);
  assert.equal(r.waterArea, 0);
  assert.equal(r.lights.length, 0);
});

test('regions: lights are capped, spread apart, and big bright areas are not lamps', () => {
  const w = 128, h = 96;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = 15; d[i * 4 + 1] = 15; d[i * 4 + 2] = 20; d[i * 4 + 3] = 255; }
  const dot = (cx, cy, rad) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) { const i = (y * w + x) * 4; d[i] = 255; d[i + 1] = 200; d[i + 2] = 120; } };
  for (let k = 0; k < 10; k++) dot(10 + k * 12, 20 + (k % 2) * 40, 2);
  const { luma } = lumaSat(d, w, h);
  const lights = findLights(d, luma, w, h);
  assert.ok(lights.length <= 6);
  for (let a = 0; a < lights.length; a++) for (let b = a + 1; b < lights.length; b++) {
    assert.ok(Math.hypot((lights[a].x - lights[b].x) * w, (lights[a].y - lights[b].y) * h) >= 128 * 0.08 - 1e-6);
  }
  assert.ok(lights[0].color[0] === 1 && lights[0].color[2] < 0.6, 'a warm lamp keeps its colour');
  // a big bright window filling a fifth of the picture is a light source area, not a lamp dot
  const big = new Uint8ClampedArray(d);
  for (let y = 10; y < 50; y++) for (let x = 20; x < 80; x++) { const i = (y * w + x) * 4; big[i] = big[i + 1] = big[i + 2] = 255; }
  const bl = findLights(big, lumaSat(big, w, h).luma, w, h);
  assert.ok(bl.every((l) => !(l.x > 20 / w && l.x < 80 / w && l.y > 10 / h && l.y < 50 / h)), 'no lamp inside the big window');
});

test('analyzeImage: flow code packed in alpha, sway taken out of sky and water', () => {
  const { d, w, h } = lakePicture();
  const a = analyzeImage(d, w, h);
  assert.ok(a.regions.sky > 0.1 && a.regions.water > 0.1);
  assert.ok(a.lights.length >= 1);
  const top = a.maps[(2 * a.width + 2) * 4 + 3], bottom = a.maps[((a.height - 3) * a.width + 2) * 4 + 3];
  assert.ok(top < 64, `sky code low (${top})`);
  assert.ok(bottom > 192, `water code high (${bottom})`);
  assert.ok(a.sway[(a.height - 3) * a.width + 2] < 0.05, 'water does not sway like hair');
});

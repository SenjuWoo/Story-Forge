// Living images: a still picture made to move. WebGL (2, else 1) fragment-shader pipeline with
// pseudo-depth parallax, sway, breathing, push-in, light flicker, colour grade, vignette and grain,
// plus a 2D particle layer. Falls back to a transform-animated <img> when WebGL is missing, lost or
// the picture taints the canvas. See docs/LIVING.md.
//
// Importing this module touches nothing: every DOM access happens inside createLivingImage().

import { LIVING_PRESETS, LIVING_HINTS } from '../data/visuals.js';
import { analyzeImage, ANALYSIS_EDGE } from './living-depth.js';
import { createParticleState, resizeParticles, stepParticles, drawParticles } from './living-particles.js';

/** Max internal canvas size in pixels (about 1920x1080). */
export const MAX_PIXELS = 2.1e6;
/** Parallax travel in UV units at depth strength 1 and full pointer deflection. */
export const PARALLAX_UV = 0.03;
// Horizontal sway amplitude at sway = 1. With the shader's y-frequencies the peak shear is
// 0.003 * (0.55*4.5 + 0.3*8 + 0.25*2.4) * aspect ~ 1.7 deg on 16:9 (all terms aligned, full gust).
const SWAY_UV = 0.003;
const BREATHE_SCALE = 0.012; // vertical swell (fraction) at breathe = 1
const BREATH_PERIOD = 4.6;   // seconds per breath
const PUSH_PERIOD = 34;      // seconds per push-in / pull-out cycle

/**
 * Colour grades as data. sat/contrast are multipliers, shadow/highlight are additive split-tone
 * tints (zero at pure black, so OLED black stays black), gain is a per-channel multiplier.
 */
export const GRADES = {
  none: { sat: 1, contrast: 1, shadow: [0, 0, 0], highlight: [0, 0, 0], gain: [1, 1, 1], vignette: 0.24, css: 'none' },
  warm: { sat: 1.06, contrast: 1.05, shadow: [0.05, 0.012, -0.025], highlight: [0.05, 0.015, -0.04], gain: [1.04, 0.98, 0.9], vignette: 0.32, css: 'sepia(.18) saturate(1.08) contrast(1.04)' },
  cold: { sat: 0.86, contrast: 1.06, shadow: [-0.02, 0.012, 0.05], highlight: [-0.025, 0.015, 0.045], gain: [0.92, 0.99, 1.06], vignette: 0.32, css: 'saturate(.85) hue-rotate(-8deg) contrast(1.05) brightness(.97)' },
  noir: { sat: 0.1, contrast: 1.2, shadow: [0, 0.004, 0.018], highlight: [0.02, 0.014, 0], gain: [1, 1, 1], vignette: 0.48, css: 'grayscale(.9) contrast(1.18)' },
  neon: { sat: 1.25, contrast: 1.08, shadow: [0.05, -0.02, 0.07], highlight: [-0.03, 0.035, 0.06], gain: [1.02, 0.96, 1.06], vignette: 0.36, css: 'saturate(1.3) contrast(1.08) hue-rotate(-6deg)' },
  dusk: { sat: 0.95, contrast: 1.04, shadow: [0.02, -0.012, 0.06], highlight: [0.07, 0.03, -0.02], gain: [1.02, 0.97, 1], vignette: 0.34, css: 'saturate(.95) sepia(.12) hue-rotate(-14deg)' }
};

const RANGES = { depth: [0, 1], breathe: [0, 1], sway: [0, 1], zoom: [0, 0.2], flicker: [0, 1] };

/**
 * Resolve a preset id or object to a full, clamped preset. Unknown ids fall back to `gentle`;
 * objects are merged over `still` (fields they omit do not move).
 * @param {string|object|null|undefined} presetOrId
 * @returns {{ id: string, name: string, depth: number, breathe: number, sway: number, zoom: number,
 *   flicker: number, particles: string, grade: string }}
 */
export function resolvePreset(presetOrId) {
  const byId = (id) => LIVING_PRESETS.find((p) => p.id === id);
  let out;
  if (presetOrId && typeof presetOrId === 'object') out = { ...byId('still'), id: 'custom', name: 'Custom', ...presetOrId };
  else out = { ...(byId(presetOrId) || byId('gentle')) };
  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    const v = Number(out[k]);
    out[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0;
  }
  if (!Object.prototype.hasOwnProperty.call(GRADES, out.grade)) out.grade = 'none';
  if (typeof out.particles !== 'string' && (out.particles === null || typeof out.particles !== 'object')) out.particles = 'none';
  return out;
}

/**
 * Pick a living preset id from an image prompt or scene text using LIVING_HINTS (whole-word,
 * case-insensitive). The hint with the most matches wins; ties go to the earlier hint.
 * @param {string} text
 * @param {string} [fallback='gentle']
 * @returns {string} preset id
 */
export function pickLivingPreset(text, fallback = 'gentle') {
  const s = ` ${String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  let best = fallback, bestHits = 0;
  for (const hint of LIVING_HINTS) {
    let hits = 0;
    for (const w of hint.words) if (s.includes(` ${w.toLowerCase()} `) || s.includes(` ${w.toLowerCase()}s `)) hits++;
    if (hits > bestHits) { best = hint.preset; bestHits = hits; }
  }
  return best;
}

/**
 * Scale from screen UV (0..1) to image UV around the centre for a fit mode.
 * cover: both components <= 1 (image overflows, cropped). contain: >= 1 (letterboxed).
 * @param {'cover'|'contain'} fit
 * @param {number} cw container width
 * @param {number} ch container height
 * @param {number} iw image width
 * @param {number} ih image height
 * @returns {[number, number]}
 */
export function fitScale(fit, cw, ch, iw, ih) {
  if (!(cw > 0 && ch > 0 && iw > 0 && ih > 0)) return [1, 1];
  const a = cw / ch, i = iw / ih;
  if (fit === 'contain') return a > i ? [a / i, 1] : [1, i / a];
  return a > i ? [1, i / a] : [a / i, 1];
}

/**
 * Internal canvas size: CSS size times devicePixelRatio (capped at 2), then capped at MAX_PIXELS.
 * @param {number} cssW
 * @param {number} cssH
 * @param {number} [dpr=1]
 * @param {number} [maxPixels=MAX_PIXELS]
 * @returns {[number, number]} integer width and height, at least 1
 */
export function internalSize(cssW, cssH, dpr = 1, maxPixels = MAX_PIXELS) {
  const r = Math.min(2, Math.max(0.5, dpr || 1));
  let w = Math.max(1, cssW * r), h = Math.max(1, cssH * r);
  const k = Math.sqrt(maxPixels / (w * h));
  if (k < 1) { w *= k; h *= k; }
  return [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
}

/**
 * One step of a critically damped spring (no overshoot). Mutates and returns `s`.
 * @param {{ x: number, v: number }} s
 * @param {number} target
 * @param {number} omega angular frequency (higher = snappier)
 * @param {number} dt seconds
 * @returns {{ x: number, v: number }}
 */
export function springStep(s, target, omega, dt) {
  // Exact solution of x'' = -w^2 (x - t) - 2 w x' over dt.
  const e = Math.exp(-omega * dt);
  const d = s.x - target;
  const c = s.v + omega * d;
  s.x = target + (d + c * dt) * e;
  s.v = (s.v - omega * c * dt) * e;
  return s;
}

/**
 * Breath waveform: -1..1, quicker inhale (42 %) than exhale, eased at both turns.
 * @param {number} t seconds
 * @param {number} [period=4.6]
 * @returns {number}
 */
export function breathWave(t, period = BREATH_PERIOD) {
  const p = ((t / period) % 1 + 1) % 1;
  return p < 0.42 ? -Math.cos(Math.PI * p / 0.42) : Math.cos(Math.PI * (p - 0.42) / 0.58);
}

function hash1(i) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
/**
 * Smooth 1D value noise, -1..1, C1-continuous (no jumps, so flicker never strobes).
 * @param {number} x
 * @returns {number}
 */
export function smoothNoise(x) {
  const i = Math.floor(x), f = x - i;
  const u = f * f * (3 - 2 * f);
  const n = (k) => hash1(k) * 2 - 1;
  const v = (n(i) * (1 - u) + n(i + 1) * u) * 0.62;
  const x2 = x * 2.13 + 17.1, i2 = Math.floor(x2), f2 = x2 - i2, u2 = f2 * f2 * (3 - 2 * f2);
  const v2 = (n(i2 + 7777) * (1 - u2) + n(i2 + 7778) * u2) * 0.38;
  return v + v2;
}

const VERT = `attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uImage;
uniform sampler2D uMaps;
uniform vec2 uRes, uScale, uFocus, uParallax;
uniform float uTime, uZoom, uPivot, uSway, uBreathe, uBreath, uFlicker, uFlickA, uFlickB;
uniform float uSat, uContrast, uVignette, uGrain, uFade, uDebug;
uniform vec3 uShadow, uHighlight, uGain;
uniform float uWater, uSky, uGlow, uDark, uAspect;
uniform vec2 uShake;
uniform vec3 uFlash;
uniform vec4 uLights[6];
uniform vec3 uLightC[6];
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec2 mirror(vec2 u) { return 1.0 - abs(1.0 - mod(u, 2.0)); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 suv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 buv = (suv - 0.5) * uScale + 0.5;
  vec2 perPx = uScale / uRes;
  vec2 edge = min(buv, 1.0 - buv) / perPx;
  float inside = clamp(min(edge.x, edge.y) + 0.5, 0.0, 1.0);
  vec2 uv = (buv + uShake - uFocus) / uZoom + uFocus;
  float d = texture2D(uMaps, mirror(uv)).r;
  // Steep depth (an outline in front of a far wall) would stretch pixels into rips: the parallax
  // shrinks where the depth changes fast, so edges slide together instead of tearing.
  float gx = texture2D(uMaps, mirror(uv + vec2(0.006, 0.0))).r - texture2D(uMaps, mirror(uv - vec2(0.006, 0.0))).r;
  float gy = texture2D(uMaps, mirror(uv + vec2(0.0, 0.006))).r - texture2D(uMaps, mirror(uv - vec2(0.0, 0.006))).r;
  vec2 par = uParallax / (1.0 + 6.0 * length(vec2(gx, gy)));
  vec2 p = uv + par * (d - uPivot);
  d = texture2D(uMaps, mirror(p)).r;
  p = uv + par * (d - uPivot);
  vec4 m = texture2D(uMaps, mirror(p));
  float t = uTime;
  float wave = 0.55 * sin(t * 1.07 + p.y * 4.5 + p.x * 2.3)
             + 0.30 * sin(t * 1.71 - p.y * 8.0 + p.x * 4.1 + 1.7)
             + 0.25 * sin(t * 0.59 + p.y * 2.4 - p.x * 1.9 + 4.0);
  float gust = 0.62 + 0.38 * sin(t * 0.21 + p.x * 1.3 + 0.8);
  // flow code (alpha): below 0.5 sky, above water
  float sky = clamp((0.5 - m.a) * 2.0 - 0.03, 0.0, 1.0);
  float water = clamp((m.a - 0.5) * 2.0 - 0.03, 0.0, 1.0);
  // sky: clouds slide and churn slowly; the horizon edge stays where it is
  p += sky * uSky * vec2(0.010 * sin(t * 0.045 + p.y * 5.0) + 0.005 * sin(t * 0.11 + p.y * 13.0 + p.x * 3.0),
                         0.0025 * sin(t * 0.08 + p.x * 6.0));
  // water: ripple bands travel toward the viewer
  float rip = sin(p.y * 160.0 - t * 2.2 + sin(p.x * 18.0 + t * 0.7) * 1.4);
  p.x += water * uWater * 0.0022 * rip;
  p.y += water * uWater * 0.0012 * sin(p.y * 90.0 - t * 1.6 + p.x * 11.0);
  p.x += m.g * uSway * wave * gust;
  p.y += m.g * uSway * 0.22 * sin(t * 1.33 + p.x * 9.0 + p.y * 5.0);
  vec2 rel = p - uFocus;
  p -= rel * vec2(0.16, 1.0) * (m.b * uBreathe * uBreath);
  vec3 c = texture2D(uImage, mirror(p)).rgb;
  if (uDebug > 0.5) {
    vec3 dv = uDebug < 1.5 ? vec3(m.r) : uDebug < 2.5 ? vec3(m.g) : uDebug < 3.5 ? vec3(m.b) : vec3(0.0, water, sky);
    gl_FragColor = vec4(dv * inside, 1.0);
    return;
  }
  float l = dot(c, LUMA);
  // glints on water where the picture is already bright (reflections)
  float glint = pow(max(0.0, sin(p.x * 220.0 + t * 1.3) * sin(p.y * 140.0 - t * 2.1)), 12.0);
  c += water * uWater * glint * 0.18 * smoothstep(0.3, 0.9, l);
  // lamps: a soft glow that breathes, each at its own pace
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    vec4 L = uLights[i];
    vec2 dd = (p - L.xy) * vec2(uAspect, 1.0);
    float r2 = dot(dd, dd) / max(1e-5, L.z * L.z);
    float fi = float(i);
    float pulse = 0.82 + 0.18 * sin(t * (1.3 + fi * 0.37) + fi * 2.1) + 0.05 * sin(t * 7.3 + fi);
    glow += uLightC[i] * L.w * exp(-r2 * 1.6) * pulse;
  }
  c += glow * uGlow * 0.22;
  l = dot(c, LUMA);
  float warm = clamp((c.r - c.b) * 2.0 + 0.3, 0.0, 1.0);
  float fw = smoothstep(0.12, 0.8, l) * mix(0.45, 1.0, warm);
  float f = mix(uFlickA, uFlickB, smoothstep(0.0, 1.0, suv.x));
  c *= max(0.8, 1.0 + uFlicker * f * (0.13 * fw + 0.035));
  l = dot(c, LUMA);
  c = mix(vec3(l), c, uSat);
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), (uContrast - 1.0) * 2.0);
  l = clamp(dot(c, LUMA), 0.0, 1.0);
  c += uShadow * (4.0 * l * (1.0 - l) * (1.0 - l)) + uHighlight * (l * l);
  c *= uGain;
  // lights out: darker overall and the highlights fall away first
  c *= mix(1.0, 0.3, uDark);
  c = mix(c, c * c * 1.4, uDark * 0.5);
  // flashes (lightning, a blast, a muzzle): the sky takes more of a lightning flash
  c += uFlash * (0.55 + 0.9 * sky);
  float r = length(suv - 0.5) * 1.4142;
  c *= 1.0 - uVignette * pow(smoothstep(0.3, 1.05, r), 1.4);
  float g = ign(gl_FragCoord.xy + vec2(fract(t * 7.13) * 113.0, fract(t * 3.71) * 71.0)) - 0.5;
  c += g * uGrain * smoothstep(0.0, 0.12, l);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0) * uFade * inside, 1.0);
}`;

const UNIFORMS = ['uImage', 'uMaps', 'uRes', 'uScale', 'uFocus', 'uParallax', 'uTime', 'uZoom', 'uPivot', 'uSway',
  'uBreathe', 'uBreath', 'uFlicker', 'uFlickA', 'uFlickB', 'uSat', 'uContrast', 'uVignette', 'uGrain', 'uFade',
  'uDebug', 'uShadow', 'uHighlight', 'uGain', 'uWater', 'uSky', 'uGlow', 'uDark', 'uAspect', 'uShake', 'uFlash',
  'uLights[0]', 'uLightC[0]'];

// Module-level counters (plain numbers, no DOM) so tests and the demo can prove nothing leaks.
const stats = { created: 0, destroyed: 0, live: 0, listeners: 0, observers: 0, raf: 0, contexts: 0 };

/**
 * Counters across all living images: live instances, attached listeners, observers, pending
 * animation frames and live GL contexts. All should return to 0 after every instance is destroyed.
 * @returns {{ created: number, destroyed: number, live: number, listeners: number, observers: number,
 *   raf: number, contexts: number }}
 */
export function livingStats() {
  return { ...stats };
}

const NUMERIC = ['depth', 'breathe', 'sway', 'zoom', 'flicker'];

function gradeVec(id) {
  const g = GRADES[id] || GRADES.none;
  return [g.sat, g.contrast, ...g.shadow, ...g.highlight, ...g.gain, g.vignette];
}

/**
 * Make a still picture come alive inside `container`.
 * @param {HTMLElement} container element to fill (should be positioned; the root is absolute inset 0)
 * @param {{ src?: string, preset?: string|object, interactive?: boolean, fit?: 'cover'|'contain',
 *   reduceMotion?: boolean, seed?: number, debug?: number, depthSrc?: string|null }} [opts]
 *   depthSrc: a depth map picture (white = near, "Sharper depth") used instead of the estimate.
 * @returns {{ el: HTMLElement, setSource(src: string, o?: { depth?: string|null }): Promise<void>, setPreset(p: string|object): void,
 *   setDepth(src: string|null): Promise<boolean>, pause(): void, resume(): void, destroy(): void,
 *   snapshot(opts?: { particles?: boolean }): string|null,
 *   ready: Promise<string>, step(dt?: number): void, setReduceMotion(on: boolean): void,
 *   setDebugView(mode: number): void, getInfo(): object }}
 *   SPEC 7.5 surface plus extensions: `ready` (resolves with the mode once the first source is
 *   shown or failed), `step`, `setReduceMotion`, `setDebugView`, `getInfo`.
 */
export function createLivingImage(container, opts = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const fit = opts.fit === 'contain' ? 'contain' : 'cover';
  const interactive = opts.interactive !== false;
  const seed = Number.isFinite(opts.seed) ? opts.seed : 1;
  let optReduce = !!opts.reduceMotion;
  let debug = opts.debug | 0;

  stats.created++; stats.live++;
  const el = doc.createElement('div');
  el.className = 'living';
  el.dataset.mode = 'loading';
  el.dataset.fit = fit;
  const img = doc.createElement('img');
  img.className = 'living-img';
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  const glCanvas = doc.createElement('canvas');
  glCanvas.className = 'living-gl';
  const shade = doc.createElement('div');
  shade.className = 'living-shade';
  const fx = doc.createElement('canvas');
  fx.className = 'living-fx';
  el.append(img, glCanvas, shade, fx);
  container.append(el);
  const fxCtx = fx.getContext('2d');

  const disposers = [];
  function listen(target, type, fn, o) {
    if (!target || !target.addEventListener) return;
    target.addEventListener(type, fn, o);
    stats.listeners++;
    let done = false;
    disposers.push(() => { if (!done) { done = true; target.removeEventListener(type, fn, o); stats.listeners--; } });
  }
  function observe(obs, target) {
    obs.observe(target);
    stats.observers++;
    disposers.push(() => { obs.disconnect(); stats.observers--; });
  }

  // ---- state ----
  let destroyed = false, userPaused = false, hidden = !!doc.hidden, onScreen = true;
  let mode = 'loading';           // loading | empty (no src yet) | gl | css | error
  let gl = null, glVersion = 0, prog = null, loc = {}, texImage = null, texMaps = null, buf = null;
  let glLost = false, glFailed = false;
  const logs = [];
  let analysis = null;            // { width, height, maps, pivot, focus, subject }
  let imgW = 0, imgH = 0;
  let cssW = 0, cssH = 0, pxW = 1, pxH = 1, dprUsed = 1;
  let rafId = 0, lastNow = 0, lastRender = 0, clock = 0, frames = 0, rafFrames = 0, renderedLast = false;
  let throttled = false, slowCount = 0, fastCount = 0, throttleSince = 0;
  let fpsAcc = 0, fpsN = 0, fps = 0;
  let preset = resolvePreset(opts.preset);
  const cur = {}; const tgt = {};
  for (const k of NUMERIC) { cur[k] = tgt[k] = preset[k]; }
  let gradeCur = gradeVec(preset.grade), gradeTgt = gradeCur.slice();
  let fade = 0, fadeTarget = 1, pendingSwap = null;
  let particles = null, pAlpha = 1, pendingAmb = undefined;
  // scene beats (docs/LIVING.md "Scene beats"): one-shots and the lights-down level
  const shots = [];               // { kind, strength, t, seed }
  const dark = { cur: 0, tgt: 0 };
  let shotSeed = seed * 7.31;
  let lightPos = new Float32Array(24), lightCol = new Float32Array(18);
  const px = { x: 0, v: 0 }, py = { x: 0, v: 0 };
  let pointerClient = null, lastPointerT = -1e9, idleBlend = 1, orient = null, orientBase = null;
  let loadToken = 0;
  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });

  const mql = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced = () => optReduce || !!(mql && mql.matches);

  function setMode(m) {
    mode = m;
    el.dataset.mode = m;
  }

  // ---- particles ----
  function ensureParticles(snap) {
    const amb = preset.particles;
    if (!particles || snap) {
      particles = createParticleState({ ambience: amb, width: cssW, height: cssH, seed });
      particles.ambId = amb;
      pAlpha = 1; pendingAmb = undefined;
    } else if (particles.ambId !== amb) {
      pendingAmb = amb;
    } else {
      pendingAmb = undefined;
    }
  }

  // ---- WebGL ----
  function compile(type, srcText) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, srcText);
    gl.compileShader(sh);
    const ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS);
    const log = gl.getShaderInfoLog(sh) || '';
    logs.push({ stage: type === gl.VERTEX_SHADER ? 'vertex' : 'fragment', ok: !!ok, log: log.trim() });
    if (!ok) { gl.deleteShader(sh); return null; }
    return sh;
  }

  function initGL() {
    if (glFailed) return false;
    if (gl && !glLost && prog) return true;
    const attrs = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'default' };
    if (!gl) {
      try {
        gl = glCanvas.getContext('webgl2', attrs);
        glVersion = gl ? 2 : 0;
        if (!gl) { gl = glCanvas.getContext('webgl', attrs) || glCanvas.getContext('experimental-webgl', attrs); glVersion = gl ? 1 : 0; }
      } catch { gl = null; glVersion = 0; }
      if (!gl) { glFailed = true; logs.push({ stage: 'context', ok: false, log: 'no WebGL context' }); return false; }
      stats.contexts++;
      disposers.push(() => { stats.contexts--; });
    }
    if (gl.isContextLost()) return false;
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) { glFailed = true; return false; }
    prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    const linked = gl.getProgramParameter(prog, gl.LINK_STATUS);
    logs.push({ stage: 'link', ok: !!linked, log: (gl.getProgramInfoLog(prog) || '').trim() });
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!linked) { glFailed = true; prog = null; return false; }
    loc = {};
    for (const u of UNIFORMS) loc[u] = gl.getUniformLocation(prog, u);
    buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    texImage = gl.createTexture();
    texMaps = gl.createTexture();
    glLost = false;
    return true;
  }

  function texParams(mip) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // Upload the picture and the analysis maps. Throws on a tainted source (caller falls back).
  function uploadTextures() {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, glVersion === 2 ? 4096 : 2048);
    let source = img;
    const long = Math.max(imgW, imgH);
    if (long > maxTex) {
      const k = maxTex / long;
      const c = doc.createElement('canvas');
      c.width = Math.max(1, Math.round(imgW * k)); c.height = Math.max(1, Math.round(imgH * k));
      const cx = c.getContext('2d');
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(img, 0, 0, c.width, c.height);
      source = c;
    }
    const sw = source.width || imgW, sh = source.height || imgH;
    const pot = (n) => (n & (n - 1)) === 0;
    const mip = glVersion === 2 || (pot(sw) && pot(sh));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texImage);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    texParams(mip);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texMaps);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, analysis.width, analysis.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, analysis.maps);
    texParams(false);
  }

  function onContextLost(e) {
    e.preventDefault();
    if (destroyed) return;
    glLost = true; prog = null;
    if (mode === 'gl') setMode('css');
    logs.push({ stage: 'context', ok: false, log: 'context lost' });
    kick();
  }
  function onContextRestored() {
    if (destroyed) return;
    logs.push({ stage: 'context', ok: true, log: 'context restored' });
    glLost = false; prog = null;
    if (analysis && initGL()) {
      try { uploadTextures(); setMode('gl'); } catch { setMode('css'); }
    }
    kick();
  }
  listen(glCanvas, 'webglcontextlost', onContextLost);
  listen(glCanvas, 'webglcontextrestored', onContextRestored);

  // ---- sizing ----
  function measure() {
    const r = el.getBoundingClientRect();
    cssW = Math.round(r.width); cssH = Math.round(r.height);
    if (cssW < 1 || cssH < 1) return false;
    dprUsed = Math.min(2, win.devicePixelRatio || 1);
    [pxW, pxH] = internalSize(cssW, cssH, dprUsed);
    if (glCanvas.width !== pxW || glCanvas.height !== pxH) { glCanvas.width = pxW; glCanvas.height = pxH; }
    const [fw, fh] = internalSize(cssW, cssH, dprUsed);
    if (fx.width !== fw || fx.height !== fh) { fx.width = fw; fx.height = fh; }
    if (particles) resizeParticles(particles, cssW, cssH);
    return true;
  }

  // ---- per-frame values ----
  function overscan() {
    const m = cur.depth * PARALLAX_UV * 0.75 + cur.sway * SWAY_UV * 1.2 + cur.breathe * BREATHE_SCALE * 0.25 + 0.004;
    return 1 / (1 - 2 * Math.min(0.2, m));
  }
  function frameValues(still) {
    const t = clock;
    const push = still ? 0 : 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / PUSH_PERIOD);
    const zoom = overscan() * (1 + cur.zoom * push);
    const pxv = still ? 0 : px.x, pyv = still ? 0 : py.x;
    let fa = 0, fb = 0;
    if (!still && cur.flicker > 0) {
      fa = smoothNoise(t * 3.1); fb = smoothNoise(t * 3.1 + 41.7);
      if (preset.grade === 'neon') {
        const dip = Math.max(0, smoothNoise(t * 0.45 + 90) - 0.35) * 2.2;
        fa -= dip; fb -= dip;
      }
    }
    return {
      zoom, pxv, pyv, fa, fb,
      breath: still ? 0 : breathWave(t),
      parallax: [pxv * cur.depth * PARALLAX_UV, pyv * cur.depth * PARALLAX_UV]
    };
  }

  function packLights(list) {
    lightPos = new Float32Array(24); lightCol = new Float32Array(18);
    (list || []).slice(0, 6).forEach((l, i) => {
      lightPos.set([l.x, l.y, l.r, l.i], i * 4);
      lightCol.set(l.color, i * 3);
    });
  }
  // How much the picture moves at all under the current preset: 0 for "Still".
  const motion = () => Math.min(1, (cur.depth + cur.sway + cur.breathe) * 1.5);

  const SHOT_LIFE = { shake: 0.55, flash: 0.7, lightning: 0.9, flicker: 1.4 };
  function shotValues(still) {
    let sx = 0, sy = 0, fr = 0, fg = 0, fb = 0, dip = 0;
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      const age = clock - s.t;
      if (still || age < 0 || age > SHOT_LIFE[s.kind]) { shots.splice(i, 1); continue; }
      const k = s.strength;
      if (s.kind === 'shake') {
        const env = Math.pow(1 - age / SHOT_LIFE.shake, 2);
        sx += 0.014 * k * env * smoothNoise(clock * 38 + s.seed);
        sy += 0.01 * k * env * smoothNoise(clock * 33 + s.seed + 17.3);
      } else if (s.kind === 'flash') {
        const e = 0.42 * k * Math.exp(-age * 6);
        fr += e; fg += e * 0.72; fb += e * 0.42;
      } else if (s.kind === 'lightning') {
        const pulse = (a, len) => (a >= 0 ? Math.exp(-a / len) : 0);
        const e = 0.8 * k * (pulse(age, 0.05) + 0.75 * pulse(age - 0.16, 0.07) + 0.4 * pulse(age - 0.34, 0.1));
        fr += e * 0.82; fg += e * 0.88; fb += e;
      } else if (s.kind === 'flicker') {
        const on = smoothNoise(clock * 14 + s.seed) > 0.05 ? 0.75 : 0.1;
        dip = Math.max(dip, k * on * (1 - age / SHOT_LIFE.flicker));
      }
    }
    return { shake: [sx, sy], flash: [fr, fg, fb], dip };
  }

  function renderGL(still) {
    if (!gl || !prog || glLost || !analysis) return;
    const v = frameValues(still);
    const g = gradeCur;
    gl.viewport(0, 0, pxW, pxH);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texImage);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texMaps);
    gl.uniform1i(loc.uImage, 0); gl.uniform1i(loc.uMaps, 1);
    const [sx, sy] = fitScale(fit, pxW, pxH, imgW, imgH);
    gl.uniform2f(loc.uRes, pxW, pxH);
    gl.uniform2f(loc.uScale, sx, sy);
    gl.uniform2f(loc.uFocus, analysis.focus[0], analysis.focus[1]);
    gl.uniform2f(loc.uParallax, v.parallax[0], v.parallax[1]);
    gl.uniform1f(loc.uTime, still ? 0 : clock);
    gl.uniform1f(loc.uZoom, v.zoom);
    gl.uniform1f(loc.uPivot, analysis.pivot);
    gl.uniform1f(loc.uSway, still ? 0 : cur.sway * SWAY_UV);
    gl.uniform1f(loc.uBreathe, still ? 0 : cur.breathe * BREATHE_SCALE);
    gl.uniform1f(loc.uBreath, v.breath);
    gl.uniform1f(loc.uFlicker, cur.flicker);
    gl.uniform1f(loc.uFlickA, v.fa); gl.uniform1f(loc.uFlickB, v.fb);
    gl.uniform1f(loc.uSat, g[0]); gl.uniform1f(loc.uContrast, g[1]);
    gl.uniform3f(loc.uShadow, g[2], g[3], g[4]);
    gl.uniform3f(loc.uHighlight, g[5], g[6], g[7]);
    gl.uniform3f(loc.uGain, g[8], g[9], g[10]);
    gl.uniform1f(loc.uVignette, g[11]);
    gl.uniform1f(loc.uGrain, still ? 0 : 0.03);
    gl.uniform1f(loc.uFade, fade);
    gl.uniform1f(loc.uDebug, debug);
    const sv = shotValues(still);
    const dk = Math.min(1, dark.cur + sv.dip);
    const mo = motion();
    gl.uniform1f(loc.uWater, still ? 0 : mo);
    gl.uniform1f(loc.uSky, still ? 0 : mo);
    gl.uniform1f(loc.uGlow, mo * (1 - dk));
    gl.uniform1f(loc.uDark, dk);
    gl.uniform1f(loc.uAspect, imgW / Math.max(1, imgH));
    gl.uniform2f(loc.uShake, sv.shake[0], sv.shake[1]);
    gl.uniform3f(loc.uFlash, sv.flash[0], sv.flash[1], sv.flash[2]);
    gl.uniform4fv(loc['uLights[0]'], lightPos);
    gl.uniform3fv(loc['uLightC[0]'], lightCol);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frames++;
  }

  function renderCSS(still) {
    const v = frameValues(still);
    const tx = -v.pxv * cur.depth * PARALLAX_UV * 0.6 * cssW;
    const ty = -v.pyv * cur.depth * PARALLAX_UV * 0.6 * cssH;
    const s = v.zoom * 1.02;
    const sy = s * (1 + v.breath * cur.breathe * 0.0025);
    const sv = shotValues(still);
    const dk = Math.min(1, dark.cur + sv.dip);
    const shx = tx - sv.shake[0] * cssW, shy = ty - sv.shake[1] * cssH;
    img.style.transform = `translate3d(${shx.toFixed(2)}px, ${shy.toFixed(2)}px, 0) scale(${s.toFixed(4)}, ${sy.toFixed(4)})`;
    const base = GRADES[preset.grade].css;
    const bright = 1 - 0.65 * dk + (sv.flash[0] + sv.flash[1] + sv.flash[2]) / 3;
    img.style.filter = Math.abs(bright - 1) < 0.002 ? base : `${base === 'none' ? '' : `${base} `}brightness(${bright.toFixed(3)})`;
    img.style.opacity = String(fade);
    const f = Math.max(-1, Math.min(1, (v.fa + v.fb) * 0.5));
    shade.style.opacity = (cur.flicker * 0.08 * (1 - f)).toFixed(3);
    frames++;
  }

  function renderParticles(dt, still) {
    if (!fxCtx) return;
    if (still || !particles || !particles.amb) { fxCtx.clearRect(0, 0, fx.width, fx.height); return; }
    if (dt > 0) stepParticles(particles, dt);
    const k = cur.depth * PARALLAX_UV * 1.6;
    drawParticles(fxCtx, particles, { scale: fx.width / Math.max(1, cssW), offsetX: -px.x * k * cssW, offsetY: -py.x * k * cssH, alpha: pAlpha * fade });
  }

  // Redraw without advancing time: a frozen frame when paused / off-screen (no visible jump), or the
  // single static graded frame (no motion, no particles) under reduced motion.
  function renderStatic() {
    if (destroyed || cssW < 1) return;
    const still = reduced();
    fade = fadeTarget; // no animated fades without motion
    if (pendingSwap) { const s = pendingSwap; pendingSwap = null; s(); }
    for (const k of NUMERIC) cur[k] = tgt[k];
    gradeCur = gradeTgt.slice();
    dark.cur = dark.tgt;
    if (pendingAmb !== undefined) {
      particles = createParticleState({ ambience: pendingAmb, width: cssW, height: cssH, seed });
      particles.ambId = pendingAmb; pendingAmb = undefined; pAlpha = 1;
    }
    if (mode === 'gl') renderGL(still);
    else if (mode === 'css') renderCSS(still);
    renderParticles(0, still);
  }

  // ---- animation loop ----
  const running = () => !destroyed && !userPaused && !hidden && onScreen && !reduced() && mode !== 'loading' && cssW > 0;

  function frame(now) {
    rafId = 0; stats.raf--;
    if (!running()) { lastNow = 0; renderedLast = false; return; }
    rafId = win.requestAnimationFrame(frame); stats.raf++;
    // Self-throttle on the raw rAF interval that follows a rendered frame (how long the browser
    // took to come back after our work), never on the gap our own 60 fps cap creates: on 75-144 Hz
    // screens skipped vsyncs must not read as slow frames. > 22 ms on most of 90 -> 30 fps.
    const raw = lastNow ? now - lastNow : 0;
    lastNow = now;
    if (!throttled && renderedLast && raw > 0) {
      if (raw > 22) slowCount++; else fastCount++;
      if (slowCount + fastCount >= 90) {
        if (slowCount > 45) { throttled = true; throttleSince = now; }
        slowCount = fastCount = 0;
      }
    } else if (throttled && now - throttleSince > 20000) { throttled = false; slowCount = fastCount = 0; }
    renderedLast = false;
    const minGap = throttled ? 1000 / 30 - 4 : 1000 / 60 - 4; // 60 fps cap even on 120+ Hz screens
    if (lastRender && now - lastRender < minGap) return;
    const gap = lastRender ? now - lastRender : 1000 / 60;
    lastRender = now;
    renderedLast = true;
    const dt = Math.min(0.1, gap / 1000);
    fpsAcc += gap; fpsN++;
    if (fpsAcc >= 500) { fps = Math.round((1000 * fpsN) / fpsAcc); fpsAcc = 0; fpsN = 0; }
    rafFrames++;
    advance(dt, now);
    if (mode === 'gl') renderGL(false);
    else if (mode === 'css') renderCSS(false);
    renderParticles(dt, false);
  }

  function advance(dt, now) {
    clock += dt;
    // parameter and grade easing toward the active preset
    const a = 1 - Math.exp(-dt * 3);
    for (const k of NUMERIC) cur[k] += (tgt[k] - cur[k]) * a;
    for (let i = 0; i < gradeCur.length; i++) gradeCur[i] += (gradeTgt[i] - gradeCur[i]) * a;
    dark.cur += (dark.tgt - dark.cur) * (1 - Math.exp(-dt * 2));
    // fades
    const fr = fadeTarget > fade ? dt / 0.6 : dt / 0.25;
    fade = fadeTarget > fade ? Math.min(fadeTarget, fade + fr) : Math.max(fadeTarget, fade - fr);
    if (pendingSwap && fade <= 0) { const s = pendingSwap; pendingSwap = null; s(); }
    if (pendingAmb !== undefined) {
      pAlpha = Math.max(0, pAlpha - dt / 0.4);
      if (pAlpha <= 0) {
        particles = createParticleState({ ambience: pendingAmb, width: cssW, height: cssH, seed });
        particles.ambId = pendingAmb; pendingAmb = undefined;
      }
    } else pAlpha = Math.min(1, pAlpha + dt / 0.8);
    // pointer target: live pointer, device tilt, or the idle Lissajous drift
    let tx = 0, ty = 0, live = false;
    if (orient) { tx = orient[0]; ty = orient[1]; live = true; }
    else if (pointerClient && now - lastPointerT < 3000) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        tx = Math.max(-1, Math.min(1, ((pointerClient[0] - r.left) / r.width) * 2 - 1));
        ty = Math.max(-1, Math.min(1, ((pointerClient[1] - r.top) / r.height) * 2 - 1));
        live = true;
      }
    }
    idleBlend += ((live ? 0 : 1) - idleBlend) * (1 - Math.exp(-dt / 1.5));
    const dx = 0.55 * Math.sin((2 * Math.PI * clock) / 23) + 0.12 * Math.sin((2 * Math.PI * clock) / 7.3 + 0.7);
    const dy = 0.4 * Math.sin((2 * Math.PI * clock) / 31 + 1.3) + 0.08 * Math.sin((2 * Math.PI * clock) / 9.1);
    springStep(px, tx * (1 - idleBlend) + dx * idleBlend, 5, dt);
    springStep(py, ty * (1 - idleBlend) + dy * idleBlend, 5, dt);
  }

  function kick() {
    if (destroyed) return;
    if (running()) {
      if (!rafId) { lastRender = 0; lastNow = 0; renderedLast = false; rafId = win.requestAnimationFrame(frame); stats.raf++; }
    } else {
      if (rafId) { win.cancelAnimationFrame(rafId); rafId = 0; stats.raf--; }
      renderStatic();
    }
  }

  // ---- loading ----
  function analyse() {
    const k = Math.min(1, ANALYSIS_EDGE / Math.max(imgW, imgH));
    const w = Math.max(1, Math.round(imgW * k)), h = Math.max(1, Math.round(imgH * k));
    const c = doc.createElement('canvas');
    c.width = w; c.height = h;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(img, 0, 0, w, h);
    const data = cx.getImageData(0, 0, w, h).data; // throws SecurityError when tainted
    let depth = null;
    if (depthImg && depthImg.naturalWidth) {
      // Sharper depth: a depth map made by a depth model replaces the heuristic estimate.
      try {
        const dk = Math.min(1, 512 / Math.max(depthImg.naturalWidth, depthImg.naturalHeight));
        const dc = doc.createElement('canvas');
        dc.width = Math.max(1, Math.round(depthImg.naturalWidth * dk)); dc.height = Math.max(1, Math.round(depthImg.naturalHeight * dk));
        const dx = dc.getContext('2d', { willReadFrequently: true });
        dx.drawImage(depthImg, 0, 0, dc.width, dc.height);
        depth = { data: dx.getImageData(0, 0, dc.width, dc.height).data, width: dc.width, height: dc.height };
      } catch { depth = null; }
    }
    const a = analyzeImage(data, w, h, ANALYSIS_EDGE, { depth });
    depthUsed = !!a.external;
    return { width: a.width, height: a.height, maps: a.maps, pivot: a.pivot, focus: a.focus, subject: a.subject, regions: a.regions, lights: a.lights };
  }

  // Sharper depth: an optional depth map picture (white = near) used instead of the estimate.
  let depthImg = null, depthUsed = false;
  function loadDepth(src) {
    if (!src) { depthImg = null; return Promise.resolve(false); }
    return new Promise((resolve) => {
      const d = new win.Image();
      if (!/^(data|blob):/i.test(src)) d.crossOrigin = 'anonymous';
      d.onload = () => { depthImg = d; resolve(true); };
      d.onerror = () => { depthImg = null; resolve(false); };
      d.src = src;
    });
  }

  function activate() {
    // Called with `img` decoded. Picks gl or css and swaps the new picture in.
    imgW = img.naturalWidth; imgH = img.naturalHeight;
    let next = 'css';
    try {
      analysis = analyse();
      packLights(analysis.lights);
      if (initGL()) { uploadTextures(); next = 'gl'; }
    } catch (err) {
      logs.push({ stage: 'source', ok: false, log: String(err && err.name || err) });
      next = 'css';
    }
    setMode(next);
    ensureParticles(false);
    fadeTarget = 1;
    el.dataset.state = 'ready';
    kick();
    resolveReady(mode);
  }

  function loadSource(src) {
    const token = ++loadToken;
    if (!src) { if (mode === 'loading') setMode('empty'); resolveReady(mode); kick(); return Promise.resolve(); } // black stage + particles until setSource
    return new Promise((resolve) => {
      // Try CORS first (keeps the canvas untainted); a server without CORS headers makes that load
      // fail, so retry with a fresh element without the attribute (tainted -> CSS fallback).
      const attempt = (cors) => {
        const probe = new win.Image();
        if (cors) probe.crossOrigin = 'anonymous';
        probe.decoding = 'async';
        probe.onload = () => {
          if (destroyed || token !== loadToken) return resolve();
          const swap = () => {
            if (destroyed || token !== loadToken) return;
            if (cors) img.crossOrigin = 'anonymous'; else img.removeAttribute('crossorigin');
            img.onload = () => { img.onload = null; if (!destroyed && token === loadToken) activate(); resolve(); };
            img.onerror = () => { img.onerror = null; resolve(); };
            img.src = src;
            if (img.complete && img.naturalWidth) { img.onload = null; activate(); resolve(); }
          };
          if (mode !== 'loading' && running() && fade > 0) { fadeTarget = 0; pendingSwap = swap; }
          else swap();
        };
        probe.onerror = () => {
          if (destroyed || token !== loadToken) return resolve();
          if (cors) { attempt(false); return; }
          logs.push({ stage: 'source', ok: false, log: 'image failed to load' });
          if (mode === 'loading' || mode === 'empty') setMode('error'); // else keep the last good picture
          el.dataset.state = 'error';
          ensureParticles(false);
          fadeTarget = 1;
          kick();
          resolveReady(mode);
          resolve();
        };
        probe.src = src;
      };
      attempt(!/^(data|blob):/i.test(src));
    });
  }

  // ---- input and lifecycle wiring ----
  if (interactive) {
    listen(win, 'pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      pointerClient = [e.clientX, e.clientY];
      lastPointerT = win.performance.now();
    }, { passive: true });
    listen(doc.documentElement, 'pointerleave', () => { lastPointerT = -1e9; }, { passive: true });
    const coarse = win.matchMedia && win.matchMedia('(pointer: coarse)').matches;
    const DOE = win.DeviceOrientationEvent;
    if (coarse && DOE && typeof DOE.requestPermission !== 'function') {
      listen(win, 'deviceorientation', (e) => {
        if (e.gamma == null || e.beta == null) return;
        if (!orientBase) orientBase = [e.gamma, e.beta];
        orient = [Math.max(-1, Math.min(1, (e.gamma - orientBase[0]) / 20)), Math.max(-1, Math.min(1, (e.beta - orientBase[1]) / 20))];
      }, { passive: true });
    }
  }
  listen(doc, 'visibilitychange', () => { hidden = !!doc.hidden; kick(); });
  if (mql) listen(mql, 'change', () => kick());
  if (win.ResizeObserver) {
    observe(new win.ResizeObserver(() => { if (!destroyed && measure()) { if (!particles) ensureParticles(true); kick(); } }), el);
  } else {
    listen(win, 'resize', () => { if (measure()) kick(); });
  }
  if (win.IntersectionObserver) {
    observe(new win.IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      onScreen = !!(e && e.isIntersecting);
      kick();
    }), el);
  }

  measure();
  ensureParticles(true);
  if (opts.depthSrc) loadDepth(opts.depthSrc).then(() => { if (!destroyed) loadSource(opts.src); });
  else loadSource(opts.src);

  return {
    el,
    ready,
    /**
     * Swap the picture (cross-fades through black when animating). `{ depth }` (a depth map URL,
     * or null for the estimate) changes the depth map with it; without it the current map stays.
     */
    setSource(src, o = {}) {
      if (destroyed) return Promise.resolve();
      if (o && 'depth' in o) return loadDepth(o.depth || null).then(() => (destroyed ? undefined : loadSource(src)));
      return loadSource(src);
    },
    /** Switch preset by id or object; numbers and grade ease over ~1 s, particles cross-fade. */
    setPreset(presetOrId) {
      if (destroyed) return;
      preset = resolvePreset(presetOrId);
      for (const k of NUMERIC) tgt[k] = preset[k];
      gradeTgt = gradeVec(preset.grade);
      ensureParticles(false);
      kick();
    },
    /**
     * Use a depth map picture (white = near) instead of the estimated depth, or the estimate again
     * with null. The shown picture is analysed again; resolves true when the map loaded.
     */
    async setDepth(src) {
      if (destroyed) return false;
      const ok = await loadDepth(src || null);
      if (!destroyed && img.naturalWidth && mode !== 'loading' && mode !== 'error') activate();
      return ok;
    },
    pause() { userPaused = true; kick(); },
    resume() { userPaused = false; kick(); },
    /** Reduce-motion override at runtime (QA / settings toggle). */
    setReduceMotion(on) { optReduce = !!on; kick(); },
    /**
     * A one-shot beat: 'shake' (an impact), 'flash' (a blast, a muzzle), 'lightning' (a double
     * flash, strongest on the sky) or 'flicker' (the lights stutter). strength 0..1. Skipped under
     * reduced motion, while hidden or off-screen and on the "Still" preset; returns true when it plays.
     */
    shot(kind, strength = 1) {
      if (destroyed || !SHOT_LIFE[kind]) return false;
      const why = reduced() ? 'reduced' : hidden ? 'hidden' : !onScreen ? 'offscreen' : motion() <= 0 ? 'still' : '';
      const k = Math.min(1, Math.max(0, Number(strength) || 0));
      if (why || !k) { el.dataset.shotSkipped = `${kind}:${why || 'zero'}`; return false; } // self-test, QA
      if (shots.length >= 8) shots.shift();
      shots.push({ kind, strength: k, t: clock, seed: (shotSeed += 13.7) });
      el.dataset.shot = kind; // the last one played (self-test, QA)
      kick();
      return true;
    },
    /** Lights down: 0 = as painted, 1 = lights out. Eases over ~1.5 s (at once under reduced motion). */
    setDark(amount) {
      if (destroyed) return;
      dark.tgt = Math.min(1, Math.max(0, Number(amount) || 0));
      el.dataset.dark = String(+dark.tgt.toFixed(3));
      kick();
    },
    /** 0 = normal, 1 = depth, 2 = sway mask, 3 = breathe mask, 4 = sky (blue) and water (green) (GL mode only). */
    setDebugView(m) { debug = m | 0; kick(); },
    /**
     * Advance the animation by `dt` seconds and draw one frame now, independent of the frame loop
     * (works while paused; deterministic exports, thumbnails and headless tests).
     */
    step(dt = 1 / 60) {
      if (destroyed || cssW < 1 || mode === 'loading') return;
      const d = Math.min(0.1, Math.max(0, Number(dt) || 0));
      const still = reduced();
      if (!still) advance(d, win.performance.now());
      if (mode === 'gl') renderGL(still);
      else if (mode === 'css') renderCSS(still);
      renderParticles(still ? 0 : d, still);
    },
    getInfo() {
      return {
        mode, webgl: glVersion, contextLost: glLost, logs: logs.slice(), size: [pxW, pxH], css: [cssW, cssH],
        pixelRatio: dprUsed, fps, throttled, frames, rafFrames, running: running(), reduced: reduced(),
        preset: preset.id, particles: particles ? particles.particles.length : 0, depth: depthUsed ? 'map' : 'estimate',
        analysis: analysis ? { width: analysis.width, height: analysis.height, pivot: +analysis.pivot.toFixed(3), focus: analysis.focus.map((v) => +v.toFixed(3)), subject: +analysis.subject.toFixed(3),
          sky: +(analysis.regions ? analysis.regions.sky : 0).toFixed(3), water: +(analysis.regions ? analysis.regions.water : 0).toFixed(3), lights: (analysis.lights || []).length } : null,
        dark: +dark.tgt.toFixed(3), shots: shots.length
      };
    },
    /**
     * PNG data URL of the current frame (with particles unless `{ particles: false }`), or null if
     * the source is tainted or the element has no size.
     */
    snapshot({ particles: withParticles = true } = {}) {
      if (destroyed || cssW < 1) return null;
      try {
        const out = doc.createElement('canvas');
        out.width = pxW; out.height = pxH;
        const cx = out.getContext('2d');
        cx.fillStyle = '#000';
        cx.fillRect(0, 0, pxW, pxH);
        if (mode === 'gl') {
          renderGL(reduced()); // same state as on screen: frozen frame when paused, static when reduced
          cx.drawImage(glCanvas, 0, 0, pxW, pxH);
        } else if (mode === 'css' && imgW) {
          const [sx, sy] = fitScale(fit, pxW, pxH, imgW, imgH);
          const dw = pxW / sx, dh = pxH / sy;
          cx.filter = GRADES[preset.grade].css;
          cx.drawImage(img, (pxW - dw) / 2, (pxH - dh) / 2, dw, dh);
          cx.filter = 'none';
        }
        if (withParticles) cx.drawImage(fx, 0, 0, pxW, pxH);
        return out.toDataURL('image/png');
      } catch {
        return null;
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (rafId) { win.cancelAnimationFrame(rafId); rafId = 0; stats.raf--; }
      // Remove listeners (incl. webglcontextlost) before losing the context on purpose.
      while (disposers.length) disposers.pop()();
      if (gl) {
        try {
          if (prog) gl.deleteProgram(prog);
          if (texImage) gl.deleteTexture(texImage);
          if (texMaps) gl.deleteTexture(texMaps);
          if (buf) gl.deleteBuffer(buf);
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        } catch { /* context already gone */ }
      }
      gl = null; prog = null; texImage = texMaps = buf = null;
      glCanvas.width = glCanvas.height = 1;
      fx.width = fx.height = 1;
      img.onload = img.onerror = null;
      img.removeAttribute('src');
      particles = null; analysis = null; pendingSwap = null;
      el.remove();
      stats.live--; stats.destroyed++;
      resolveReady(mode);
    }
  };
}

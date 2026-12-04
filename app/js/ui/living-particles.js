// Particle layer for living images: dust, embers, ash, rain, snow, petals, fireflies, stars, fog and
// neon motes, driven by the AMBIENCE table in data/visuals.js.
//
// The simulation (`createParticleState`, `stepParticles`, `resizeParticles`) is pure and seeded so it
// runs and tests in Node. `drawParticles` takes a 2D context the caller owns; sprites are created
// lazily through the context's canvas, so importing this module touches nothing.
//
// Units: positions and sizes in CSS pixels of the overlay. `count` is per megapixel of CSS-pixel
// area (density does not change with devicePixelRatio). Speeds in canvas heights per second.

import { AMBIENCE } from '../data/visuals.js';

/** Hard cap on live particles regardless of area. */
export const MAX_PARTICLES = 900;

/**
 * Seeded PRNG (mulberry32). Returns a function producing floats in [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Resolve an ambience id or object to its parameters (null for none/unknown).
 * @param {string|object|null|undefined} ambience
 * @returns {object|null}
 */
export function resolveAmbience(ambience) {
  if (!ambience) return null;
  if (typeof ambience === 'object') return ambience;
  return Object.prototype.hasOwnProperty.call(AMBIENCE, ambience) ? AMBIENCE[ambience] : null;
}

/**
 * Number of particles for an ambience on a canvas of the given CSS size.
 * @param {object|null} amb
 * @param {number} width
 * @param {number} height
 * @returns {number}
 */
export function particleCount(amb, width, height) {
  if (!amb || !(width > 0) || !(height > 0)) return 0;
  return Math.min(MAX_PARTICLES, Math.max(1, Math.round((amb.count * width * height) / 1e6)));
}

const lerp = (a, b, t) => a + (b - a) * t;

function spawn(state, p, initial) {
  const { amb, rand, width: W, height: H } = state;
  p.size = lerp(amb.size[0], amb.size[1], rand());
  p.speed = lerp(amb.speed[0], amb.speed[1], rand());
  p.alpha = lerp(amb.alpha[0], amb.alpha[1], rand());
  p.z = rand(); // 0 far .. 1 near: drives parallax shift and size scale
  p.phase = rand() * Math.PI * 2;
  p.rate = 0.4 + rand() * 1.4;
  p.rot = rand() * Math.PI * 2;
  p.spin = (rand() - 0.5) * 2.4;
  const m = margin(p);
  p.x = rand() * (W + 2 * m) - m;
  p.y = rand() * (H + 2 * m) - m;
  if (!initial) {
    // Re-enter from the side the motion comes from.
    if (amb.dir === 'up') p.y = H + m;
    else if (amb.dir === 'down' || amb.dir === 'rain') p.y = -m;
    else if (amb.dir === 'side') p.x = -m;
  }
  const ang = rand() * Math.PI * 2;
  p.wx = Math.cos(ang);
  p.wy = Math.sin(ang);
  p.age = 0;
  return p;
}

function margin(p) {
  return p.size * 1.5 + 4;
}

/**
 * Create a seeded particle simulation.
 * @param {{ ambience: string|object|null, width: number, height: number, seed?: number }} opts
 * @returns {{ amb: object|null, width: number, height: number, time: number, particles: object[],
 *   rand: () => number, seed: number }}
 */
export function createParticleState({ ambience, width, height, seed = 1 }) {
  const amb = resolveAmbience(ambience);
  const state = { amb, width: Math.max(0, width), height: Math.max(0, height), time: 0, particles: [], rand: mulberry32(seed), seed };
  const n = particleCount(amb, state.width, state.height);
  for (let i = 0; i < n; i++) state.particles.push(spawn(state, {}, true));
  return state;
}

/**
 * Change the canvas size: positions scale with the canvas, the count follows the new area.
 * @param {ReturnType<typeof createParticleState>} state
 * @param {number} width
 * @param {number} height
 * @returns {typeof state}
 */
export function resizeParticles(state, width, height) {
  const ow = state.width || 1, oh = state.height || 1;
  state.width = Math.max(0, width);
  state.height = Math.max(0, height);
  for (const p of state.particles) { p.x *= state.width / ow; p.y *= state.height / oh; }
  const n = particleCount(state.amb, state.width, state.height);
  while (state.particles.length > n) state.particles.pop();
  while (state.particles.length < n) state.particles.push(spawn(state, {}, true));
  return state;
}

/**
 * Advance the simulation by `dt` seconds (clamped to 0.1). Particles wrap around the canvas with a
 * margin of their own size so nothing pops at an edge. Deterministic for a given seed and dt sequence.
 * @param {ReturnType<typeof createParticleState>} state
 * @param {number} dt seconds
 * @returns {typeof state}
 */
export function stepParticles(state, dt) {
  const { amb, width: W, height: H } = state;
  if (!amb || !(W > 0) || !(H > 0)) return state;
  const d = Math.min(0.1, Math.max(0, dt));
  state.time += d;
  const t = state.time;
  for (const p of state.particles) {
    const v = p.speed * H * (0.6 + 0.4 * p.z);
    const drift = amb.drift * W;
    switch (amb.dir) {
      case 'up':
        p.y -= v * d;
        p.x += Math.sin(t * p.rate * 1.7 + p.phase) * drift * d + drift * 0.3 * d;
        break;
      case 'down':
        p.y += v * d;
        p.x += Math.sin(t * p.rate + p.phase) * drift * d + drift * 0.25 * d;
        break;
      case 'rain':
        p.y += v * d;
        p.x += amb.drift * H * (0.8 + 0.2 * p.z) * d;
        break;
      case 'side':
        p.x += v * d;
        p.y += Math.sin(t * 0.07 * p.rate + p.phase) * v * 0.15 * d;
        break;
      default: { // float: slow wander with a smoothly turning heading
        const turn = Math.sin(t * 0.3 * p.rate + p.phase) * 0.8 * d;
        const c = Math.cos(turn), s = Math.sin(turn);
        const wx = p.wx * c - p.wy * s;
        p.wy = p.wx * s + p.wy * c;
        p.wx = wx;
        p.x += (p.wx * v + Math.sin(t * 0.21 + p.phase) * drift * 0.3) * d;
        p.y += p.wy * v * d;
      }
    }
    p.rot += p.spin * d;
    p.age += d;
    const m = margin(p);
    const spanX = W + 2 * m, spanY = H + 2 * m;
    if (p.x < -m) p.x += spanX; else if (p.x > W + m) p.x -= spanX;
    if (p.y < -m) {
      if (amb.dir === 'up') spawn(state, p, false); else p.y += spanY;
    } else if (p.y > H + m) {
      if (amb.dir === 'down' || amb.dir === 'rain') spawn(state, p, false); else p.y -= spanY;
    }
  }
  return state;
}

/**
 * Current opacity of a particle: twinkle for glowing motes, flicker for embers, fade for fog.
 * @param {object} amb
 * @param {object} p
 * @param {number} t seconds
 * @returns {number} 0..1
 */
export function particleAlpha(amb, p, t) {
  let a = p.alpha;
  if (amb.dir === 'up') a *= 0.65 + 0.35 * Math.sin(t * 7 * p.rate + p.phase); // embers flicker
  else if (amb.glow && amb.dir === 'float') {
    // fireflies / stars / neon: slow breathing twinkle, occasionally fading out completely
    const s = 0.5 + 0.5 * Math.sin(t * p.rate * 1.3 + p.phase);
    a *= s * s;
  }
  return Math.max(0, Math.min(1, a));
}

// Sprite cache per (2D context, colour, kind). Built on first draw.
const spriteCache = new WeakMap();

function makeCanvas(ref, size) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size, size);
  const c = ref.ownerDocument.createElement('canvas');
  c.width = size; c.height = size;
  return c;
}

function sprite(ctx, kind, color) {
  let map = spriteCache.get(ctx);
  if (!map) { map = new Map(); spriteCache.set(ctx, map); }
  const key = kind + color;
  let s = map.get(key);
  if (s) return s;
  const size = kind === 'fog' ? 128 : 64;
  s = makeCanvas(ctx.canvas, size);
  const g = s.getContext('2d');
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  if (kind === 'glow') {
    grad.addColorStop(0, `rgba(255,255,255,1)`);
    grad.addColorStop(0.12, `rgba(${color},1)`);
    grad.addColorStop(0.35, `rgba(${color},0.35)`);
    grad.addColorStop(1, `rgba(${color},0)`);
  } else if (kind === 'fog') {
    grad.addColorStop(0, `rgba(${color},1)`);
    grad.addColorStop(0.45, `rgba(${color},0.55)`);
    grad.addColorStop(1, `rgba(${color},0)`);
  } else {
    grad.addColorStop(0, `rgba(${color},1)`);
    grad.addColorStop(0.55, `rgba(${color},0.8)`);
    grad.addColorStop(1, `rgba(${color},0)`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  map.set(key, s);
  return s;
}

/**
 * Draw the particles. The context should be cleared by the caller (or pass `clear: true`).
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof createParticleState>} state
 * @param {{ scale?: number, offsetX?: number, offsetY?: number, clear?: boolean, alpha?: number }} [opts]
 *   scale = device pixels per CSS pixel; offsetX/Y = parallax shift in CSS px for the nearest layer;
 *   alpha = layer opacity multiplier (cross-fades between ambiences)
 */
export function drawParticles(ctx, state, { scale = 1, offsetX = 0, offsetY = 0, clear = true, alpha = 1 } = {}) {
  if (clear) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const { amb } = state;
  if (!amb || !state.particles.length || alpha <= 0.002) return;
  const t = state.time;
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (amb.dir === 'rain') {
    ctx.strokeStyle = `rgb(${amb.color})`;
    ctx.lineCap = 'round';
    const H = state.height;
    for (const p of state.particles) {
      const len = p.speed * H * 0.022 * (0.6 + 0.4 * p.z);
      const dx = amb.drift * H * 0.022;
      const ox = offsetX * p.z, oy = offsetY * p.z;
      ctx.globalAlpha = particleAlpha(amb, p, t) * alpha;
      ctx.lineWidth = p.size * (0.6 + 0.6 * p.z);
      ctx.beginPath();
      ctx.moveTo(p.x + ox, p.y + oy);
      ctx.lineTo(p.x + ox - dx, p.y + oy - len);
      ctx.stroke();
    }
  } else {
    const kind = amb.dir === 'side' ? 'fog' : amb.glow ? 'glow' : 'soft';
    const img = sprite(ctx, kind, amb.color);
    if (amb.glow) ctx.globalCompositeOperation = 'lighter';
    const petal = amb.size[1] >= 5 && amb.dir === 'down';
    for (const p of state.particles) {
      const a = particleAlpha(amb, p, t) * alpha;
      if (a < 0.004) continue;
      ctx.globalAlpha = a;
      const zs = kind === 'fog' ? 1 : 0.6 + 0.6 * p.z;
      // glow sprites carry a halo: draw larger than the core size
      const s = p.size * zs * (kind === 'glow' ? 4 : kind === 'fog' ? 1 : 1.6);
      const x = p.x + offsetX * p.z, y = p.y + offsetY * p.z;
      if (petal) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot);
        ctx.scale(1, 0.45 + 0.35 * Math.abs(Math.sin(p.rot * 0.7)));
        ctx.drawImage(img, -s / 2, -s / 2, s, s);
        ctx.restore();
      } else {
        ctx.drawImage(img, x - s / 2, y - s / 2, s, s);
      }
    }
  }
  ctx.restore();
}

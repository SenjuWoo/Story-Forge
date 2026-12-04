// Procedural ambient soundscapes matched to the AMBIENCE ids of living images. Everything is
// synthesised with Web Audio (looped noise buffers, filters, LFOs, scheduled grains); no audio files.
// Output chain: master gain -> compressor/limiter -> tanh soft clipper (|x| < 1, never clips).
//
// Importing this module touches nothing; the AudioContext is created lazily on the first play().

/** Ambience ids that have a soundscape (same keys as AMBIENCE in data/visuals.js). */
export const SOUNDSCAPE_IDS = ['none', 'dust', 'embers', 'ash', 'rain', 'snow', 'petals', 'fireflies', 'stars', 'fog', 'neon'];

const FADE = 1.5;          // cross-fade seconds
const LOOKAHEAD = 1.0;     // grain scheduling window (s); generous so throttled timers do not gap
const TICK_MS = 200;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- shared buffers (per context) ----
const bufferCache = new WeakMap();

function noiseBuffer(ctx, kind) {
  let m = bufferCache.get(ctx);
  if (!m) { m = {}; bufferCache.set(ctx, m); }
  if (m[kind]) return m[kind];
  const len = Math.floor(ctx.sampleRate * 6);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const r = rng(kind.length * 7919 + ch * 104729 + 17);
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = r() * 2 - 1;
      if (kind === 'white') d[i] = w * 0.5;
      else if (kind === 'pink') { // Paul Kellet's refined pink filter
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
      } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } // brown
    }
    // Cross-fade the loop seam (50 ms) so looping never clicks.
    const n = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      d[i] = d[i] * t + d[len - n + i] * (1 - t);
    }
  }
  m[kind] = buf;
  return buf;
}

function softClipCurve() {
  const n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * 1.2) / Math.tanh(1.2) * 0.98; }
  return c;
}

function buildOutput(ctx, volume) {
  const master = ctx.createGain();
  master.gain.value = volume;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 8; comp.ratio.value = 12;
  comp.attack.value = 0.004; comp.release.value = 0.3;
  const clip = ctx.createWaveShaper();
  clip.curve = softClipCurve();
  clip.oversample = '2x';
  master.connect(comp); comp.connect(clip); clip.connect(ctx.destination);
  return { master, nodes: [master, comp, clip] };
}

// ---- voice toolkit ----
function makeEnv(ctx, out, seed) {
  const sources = [];
  const env = {
    ctx, out, rand: rng(seed),
    noise(kind, dest, { rate = 1 } = {}) {
      const s = ctx.createBufferSource();
      s.buffer = noiseBuffer(ctx, kind);
      s.loop = true;
      s.playbackRate.value = rate;
      s.connect(dest);
      s.start(ctx.currentTime, env.rand() * 5);
      sources.push(s);
      return s;
    },
    osc(type, freq, dest, detune = 0) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = freq; o.detune.value = detune;
      o.connect(dest);
      o.start(ctx.currentTime);
      sources.push(o);
      return o;
    },
    filter(type, freq, q = 0.707, dest) {
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      if (dest) f.connect(dest);
      return f;
    },
    gain(v, dest) {
      const g = ctx.createGain();
      g.gain.value = v;
      if (dest) g.connect(dest);
      return g;
    },
    pan(v, dest) {
      if (!ctx.createStereoPanner) return dest;
      const p = ctx.createStereoPanner();
      p.pan.value = v;
      p.connect(dest);
      return p;
    },
    // Slow modulation of an AudioParam: param = base + depth * sin(2 pi f t). Keep base >= depth
    // for gains so they never go negative.
    lfo(param, freq, depth, type = 'sine') {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g); g.connect(param);
      o.start(ctx.currentTime + env.rand() * 0.5);
      sources.push(o);
      return o;
    },
    // A short filtered-noise grain (raindrop, crackle, rustle).
    burst(at, dur, freq, q, peak, pan = 0, type = 'bandpass') {
      const s = ctx.createBufferSource();
      s.buffer = noiseBuffer(ctx, 'white');
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(peak, at + Math.min(0.004, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      s.connect(f); f.connect(g); g.connect(env.pan(pan, out));
      s.start(at, env.rand() * 5, dur + 0.02);
    },
    // A soft enveloped sine (cricket pulse, chime).
    tone(at, freq, attack, hold, release, peak, pan = 0) {
      const o = ctx.createOscillator();
      o.type = 'sine'; o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(peak, at + attack);
      g.gain.setValueAtTime(peak, at + attack + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
      o.connect(g); g.connect(env.pan(pan, out));
      o.start(at); o.stop(at + attack + hold + release + 0.05);
    },
    stopAll(when) {
      for (const s of sources) { try { s.stop(when); } catch { /* already stopped */ } }
    }
  };
  return env;
}

// Poisson-process scheduler: calls fire(t) for events in [from, until).
function poisson(env, rate, fire) {
  let next = env.ctx.currentTime + 0.05;
  return (until) => {
    // A stalled timer (background tab) must not dump a backlog of grains at once.
    if (next < env.ctx.currentTime) next = env.ctx.currentTime + 0.02;
    while (next < until) {
      fire(next);
      next += -Math.log(1 - env.rand() * 0.999) / rate;
    }
  };
}

/**
 * Voice builders keyed by ambience id. Each wires its nodes into env.out and may return a
 * `tick(until)` that schedules grains up to `until` (seconds of ctx time).
 */
const VOICES = {
  rain(e) {
    const bed = e.gain(0.55, e.out);
    e.noise('pink', e.filter('highpass', 380, 0.5, e.filter('lowpass', 5200, 0.5, bed)));
    e.lfo(bed.gain, 0.07, 0.08);
    e.noise('brown', e.filter('lowpass', 420, 0.6, e.gain(0.32, e.out)));
    const tick = poisson(e, 22, (t) => {
      e.burst(t, 0.01 + e.rand() * 0.025, 2200 + e.rand() * 4200, 1.4, 0.05 + e.rand() * 0.11, (e.rand() - 0.5) * 1.4);
    });
    return { tick };
  },
  embers(e) {
    const roar = e.gain(0.7, e.out);
    const lp = e.filter('lowpass', 320, 0.8, roar);
    e.noise('brown', lp);
    e.lfo(lp.frequency, 0.29, 90);
    e.lfo(roar.gain, 0.17, 0.18);
    e.noise('pink', e.filter('bandpass', 1100, 0.7, e.gain(0.05, e.out)));
    const tick = poisson(e, 4.5, (t) => {
      const n = 1 + Math.floor(e.rand() * 4);
      const pan = (e.rand() - 0.5) * 1.0;
      for (let i = 0; i < n; i++) {
        e.burst(t + i * (0.008 + e.rand() * 0.05), 0.003 + e.rand() * 0.01, 1500 + e.rand() * 3800, 0.9, 0.12 + e.rand() * 0.28, pan);
      }
    });
    return { tick };
  },
  snow(e) {
    const g = e.gain(0.7, e.out);
    const lp = e.filter('lowpass', 460, 0.7, g);
    e.noise('pink', lp);
    e.lfo(lp.frequency, 0.05, 200);
    e.lfo(g.gain, 0.08, 0.28);
    e.noise('brown', e.filter('lowpass', 180, 0.7, e.gain(0.35, e.out)));
  },
  dust(e) {
    e.noise('brown', e.filter('lowpass', 240, 0.7, e.gain(0.3, e.out)));
    const air = e.gain(0.035, e.out);
    e.noise('pink', e.filter('lowpass', 1500, 0.5, air));
    e.lfo(air.gain, 0.03, 0.01);
  },
  fog(e) {
    const drone = e.gain(0.05, e.out);
    const lp = e.filter('lowpass', 300, 0.7, drone);
    e.osc('sine', 55, lp); e.osc('sine', 55.3, lp); e.osc('triangle', 82.6, lp, -4);
    e.lfo(drone.gain, 0.04, 0.02);
    const wind = e.gain(0.4, e.out);
    const bp = e.filter('bandpass', 360, 0.8, wind);
    e.noise('pink', bp);
    e.lfo(bp.frequency, 0.06, 150);
    e.lfo(wind.gain, 0.09, 0.18);
  },
  stars(e) {
    const pad = e.filter('lowpass', 2200, 0.5, e.gain(1, e.out));
    const partials = [110, 164.81, 220, 277.18, 329.63, 440, 493.88];
    partials.forEach((f, i) => {
      const g = e.gain(0.016 / (1 + i * 0.35), e.pan(((i % 3) - 1) * 0.5, pad));
      e.osc('sine', f, g, (e.rand() - 0.5) * 8);
      e.lfo(g.gain, 0.02 + e.rand() * 0.07, 0.016 / (1 + i * 0.35));
    });
    const tick = poisson(e, 0.22, (t) => {
      const f = partials[2 + Math.floor(e.rand() * 5)] * 2;
      e.tone(t, f, 1.4, 0.4, 4, 0.01 + e.rand() * 0.008, (e.rand() - 0.5) * 1.2);
    });
    return { tick };
  },
  fireflies(e) {
    e.noise('pink', e.filter('lowpass', 1400, 0.6, e.gain(0.07, e.out)));
    e.noise('brown', e.filter('lowpass', 200, 0.7, e.gain(0.16, e.out)));
    const tick = poisson(e, 1.3, (t) => {
      const f = 4200 + e.rand() * 600;
      const pulses = 2 + Math.floor(e.rand() * 3);
      const pk = 0.008 + e.rand() * 0.012, pan = (e.rand() - 0.5) * 1.6;
      for (let i = 0; i < pulses; i++) e.tone(t + i * 0.036, f, 0.004, 0.012, 0.012, pk, pan);
    });
    return { tick };
  },
  petals(e) {
    const g = e.gain(0.42, e.out);
    const bp = e.filter('bandpass', 720, 0.6, g);
    e.noise('pink', bp);
    e.lfo(bp.frequency, 0.07, 300);
    e.lfo(g.gain, 0.11, 0.16);
    const rustle = e.gain(0.022, e.out);
    e.noise('white', e.filter('highpass', 3500, 0.6, rustle));
    e.lfo(rustle.gain, 0.4, 0.02);
  },
  neon(e) {
    const hum = e.gain(1, e.out);
    e.osc('sawtooth', 50, e.filter('lowpass', 220, 0.7, e.gain(0.022, hum)));
    e.osc('sine', 100, e.gain(0.016, hum));
    e.osc('sine', 150, e.gain(0.006, hum));
    e.lfo(hum.gain, 0.13, 0.1);
    e.noise('brown', e.filter('lowpass', 320, 0.7, e.gain(0.36, e.out)));
    const wash = e.gain(0.035, e.out);
    e.noise('pink', e.filter('bandpass', 900, 0.4, wash));
    e.lfo(wash.gain, 0.05, 0.015);
  },
  ash(e) {
    const g = e.gain(1, e.out);
    const b1 = e.filter('bandpass', 260, 6, e.gain(1.1, g));
    const b2 = e.filter('bandpass', 410, 7, e.gain(0.75, g));
    e.noise('pink', b1); e.noise('pink', b2);
    e.lfo(b1.frequency, 0.05, 80);
    e.lfo(b2.frequency, 0.037, 100);
    e.lfo(g.gain, 0.07, 0.35);
    e.noise('brown', e.filter('lowpass', 150, 0.7, e.gain(0.3, e.out)));
  }
};

/**
 * Per-voice trim so every soundscape sits near -30 dBFS RMS at the default volume 0.35 (room tone
 * and hum a little lower). Calibrated with renderAmbienceOffline in the demo autotest.
 */
const LEVELS = { rain: 0.25, embers: 0.15, snow: 0.17, dust: 0.2, fog: 0.38, stars: 1.2, fireflies: 0.75, petals: 0.55, neon: 0.27, ash: 0.34 };

function startVoice(ctx, dest, id, seed, fadeIn) {
  const build = VOICES[id];
  if (!build) return null;
  const out = ctx.createGain();
  const now = ctx.currentTime;
  const level = LEVELS[id] ?? 1;
  if (fadeIn > 0) {
    out.gain.setValueAtTime(0, now);
    out.gain.linearRampToValueAtTime(level, now + fadeIn);
  } else out.gain.value = level;
  out.connect(dest);
  const env = makeEnv(ctx, out, seed);
  const v = build(env) || {};
  return { id, out, env, tick: v.tick || null, timer: 0, cleanup: 0 };
}

function stopVoice(ctx, v, fadeOut, timers) {
  if (!v) return;
  const now = ctx.currentTime;
  if (v.timer) { timers.clearInterval(v.timer); v.timer = 0; }
  const g = v.out.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(0, now + fadeOut);
  v.env.stopAll(now + fadeOut + 0.05);
  v.cleanup = timers.setTimeout(() => { try { v.out.disconnect(); } catch { /* gone */ } }, (fadeOut + 0.2) * 1000);
}

// One AudioContext shared by every player, reference-counted: created on the first play() of any
// player, closed when the last player that used it is destroyed. (Module-level variables only; no
// context exists until play() is called.)
let shared = null;
let sharedRefs = 0;

function acquireShared() {
  if (!shared) {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return null;
    try { shared = new AC({ latencyHint: 'playback' }); } catch { return null; }
  }
  sharedRefs++;
  return shared;
}

/**
 * QA: whether the shared AudioContext exists and how many players hold it.
 * @returns {{ open: boolean, refs: number, state: string }}
 */
export function soundscapeContextInfo() {
  return { open: !!shared, refs: sharedRefs, state: shared ? shared.state : 'none' };
}

function releaseShared(ctx) {
  if (ctx !== shared) return;
  sharedRefs = Math.max(0, sharedRefs - 1);
  if (sharedRefs === 0) {
    try { const p = shared.close(); if (p && p.catch) p.catch(() => {}); } catch { /* closed */ }
    shared = null;
  }
}

/**
 * Create a soundscape player. All players share one AudioContext, created lazily on the first play()
 * (needs a user gesture in browsers; a rejected resume fails silently and is retried on the next call).
 * @param {{ context?: BaseAudioContext }} [opts] inject a context (tests, offline rendering)
 * @returns {{ play(ambienceId: string, opts?: { volume?: number }): void, stop(): void,
 *   setVolume(v: number): void, destroy(): void, readonly current: string }}
 */
export function createSoundscape(opts = {}) {
  let ctx = opts.context || null;
  const owned = !opts.context;
  let output = null;
  let volume = 0.35;
  let voice = null;
  const fading = new Set();
  let seed = 1;
  let destroyed = false;
  const timers = globalThis;

  function ensure() {
    if (destroyed) return null;
    if (!ctx) {
      ctx = acquireShared();
      if (!ctx) return null;
    }
    if (!output) output = buildOutput(ctx, volume);
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function' && owned) {
      try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch { /* retried next call */ }
    }
    return ctx;
  }

  function release(v, fade) {
    if (!v) return;
    stopVoice(ctx, v, fade, timers);
    fading.add(v);
    timers.setTimeout(() => fading.delete(v), (fade + 0.3) * 1000);
  }

  const api = {
    get current() { return voice ? voice.id : 'none'; },
    /**
     * Cross-fade (~1.5 s) to the soundscape for an ambience id; 'none' or unknown ids stop.
     * @param {string} ambienceId
     * @param {{ volume?: number }} [o] volume 0..1 (kept for later calls when omitted; default 0.35)
     */
    play(ambienceId, o = {}) {
      if (o && Number.isFinite(o.volume)) api.setVolume(o.volume);
      const c = ensure();
      if (!c) return;
      const id = VOICES[ambienceId] ? ambienceId : 'none';
      if (voice && voice.id === id) return;
      release(voice, FADE);
      voice = null;
      if (id === 'none') return;
      voice = startVoice(c, output.master, id, seed++, FADE);
      if (voice.tick) {
        const v = voice;
        v.tick(c.currentTime + LOOKAHEAD);
        v.timer = timers.setInterval(() => v.tick(c.currentTime + LOOKAHEAD), TICK_MS);
      }
    },
    /** Fade out and stop the current soundscape. */
    stop() {
      if (!ctx || !voice) return;
      release(voice, FADE);
      voice = null;
    },
    /** Master volume 0..1 (smoothed). */
    setVolume(v) {
      volume = Math.min(1, Math.max(0, Number(v) || 0));
      if (ctx && output) output.master.gain.setTargetAtTime(volume, ctx.currentTime, 0.08);
    },
    /** Stop everything at once; the shared context closes when its last player is destroyed. */
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (ctx) {
        for (const v of [voice, ...fading]) {
          if (!v) continue;
          if (v.timer) timers.clearInterval(v.timer);
          if (v.cleanup) timers.clearTimeout(v.cleanup);
          try { v.env.stopAll(ctx.currentTime); v.out.disconnect(); } catch { /* gone */ }
        }
        if (output) for (const n of output.nodes) { try { n.disconnect(); } catch { /* gone */ } }
        if (owned) releaseShared(ctx);
      }
      voice = null; fading.clear(); output = null; ctx = null;
    }
  };
  return api;
}

/**
 * Render a soundscape offline and measure it (QA: proves it is quiet and never clips).
 * Runs only where OfflineAudioContext exists (browsers).
 * @param {string} ambienceId
 * @param {{ seconds?: number, sampleRate?: number, volume?: number }} [opts]
 * @returns {Promise<{ id: string, peak: number, rms: number, peakDb: number, rmsDb: number }>}
 */
export async function renderAmbienceOffline(ambienceId, { seconds = 3, sampleRate = 44100, volume = 0.35 } = {}) {
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OAC) throw new Error('OfflineAudioContext unavailable');
  const ctx = new OAC(2, Math.floor(seconds * sampleRate), sampleRate);
  const { master } = buildOutput(ctx, volume);
  const v = startVoice(ctx, master, ambienceId, 1, 0);
  if (v && v.tick) v.tick(seconds);
  const buf = await ctx.startRendering();
  let peak = 0, sum = 0, n = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    // skip the first 0.5 s (filters settling)
    for (let i = Math.floor(0.5 * sampleRate); i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      sum += d[i] * d[i]; n++;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, n));
  const db = (x) => (x > 0 ? +(20 * Math.log10(x)).toFixed(1) : -Infinity);
  return { id: ambienceId, peak: +peak.toFixed(4), rms: +rms.toFixed(5), peakDb: db(peak), rmsDb: db(rms) };
}

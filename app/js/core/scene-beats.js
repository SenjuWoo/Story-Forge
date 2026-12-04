// Scene beats (docs/LIVING.md "Scene beats"): what a reply does to the living scene picture, the
// way a living wallpaper reacts. DOM-free.
//
// A beat is read from the reply's narration and its sound cues, in order:
// - one-shots: lightning (a double flash, strongest on the sky), flash (a blast, a muzzle), shake
//   (an impact), flicker (the lights stutter). `*The door shuts with a hard —SLAM—*` shakes the frame;
//   `*Lightning splits the sky. —KRAKOOM—*` flashes and shakes.
// - a change of scene state that holds (per place, ui/play-beats.js) until the story changes it: weather (rain,
//   storm, snow, fog, fire, smoke, clear), lights (out, dim, on), time (dawn, dusk, night).
// The tables are data (data/visuals.js BEAT_*); the living picture (ui/living.js) plays them.

import { BEAT_CUES, BEAT_TURNS, BEAT_STATES, BEAT_MAX_SHOTS } from '../data/visuals.js';
import { extractCues, narrationRuns } from './sound-cues.js';

const TURNS = BEAT_TURNS.map((t) => ({ ...t, rx: new RegExp(t.re, 'gi') }));

function cueRule(key) {
  const words = key.toLowerCase().split(/[\s-]+/).filter(Boolean);
  for (const rule of BEAT_CUES) {
    if (words.some((w) => rule.words.some((r) => w.startsWith(r)))) return rule;
  }
  return null;
}

/**
 * The beats of one reply.
 * @param {string} text the reply
 * @param {{ narrator?: boolean }} [opts] narrator: plain prose with quoted dialogue (adventure mode)
 * @returns {{ shots: Array<{ kind: string, strength: number, at: number }>, state: { weather?: string, lights?: string, time?: string } }}
 *   shots in reading order (at = character offset), at most BEAT_MAX_SHOTS; state holds only what
 *   this reply changes, the last mention of each winning.
 */
export function sceneBeats(text, { narrator = false } = {}) {
  const s = String(text || '');
  const found = [];
  const changes = [];
  if (!s.trim()) return { shots: [], state: {} };

  for (const c of extractCues(s, { narrator, max: 8 })) {
    const rule = cueRule(c.key);
    if (!rule) continue;
    const at = Math.max(0, s.indexOf(c.cue));
    const strength = c.loud ? 1 : rule.soft;
    for (const kind of rule.shots) found.push({ kind, strength: kind === 'shake' && rule.shots.length > 1 ? strength * 0.7 : strength, at });
  }
  for (const run of narrationRuns(s, { narrator })) {
    for (const t of TURNS) {
      t.rx.lastIndex = 0;
      for (const m of run.text.matchAll(t.rx)) {
        const at = run.at + m.index;
        if (t.shots) for (const kind of t.shots) found.push({ kind, strength: kind === 'shake' && t.shots.length > 1 ? 0.7 : 0.85, at });
        if (t.set) changes.push({ at, set: t.set });
      }
    }
  }

  // One shot of a kind per sentence-ish span: a lightning phrase and its —KRAKOOM— cue are one strike.
  found.sort((a, b) => a.at - b.at);
  const shots = [];
  for (const f of found) {
    const twin = shots.find((x) => x.kind === f.kind && Math.abs(x.at - f.at) < 120);
    if (twin) { twin.strength = Math.max(twin.strength, f.strength); continue; }
    shots.push({ ...f });
  }
  changes.sort((a, b) => a.at - b.at);
  const state = {};
  for (const c of changes) Object.assign(state, c.set);
  return { shots: shots.slice(0, BEAT_MAX_SHOTS), state };
}

/**
 * Scene state after a change (only known keys and values kept).
 * @param {object} prev
 * @param {object} change
 */
export function mergeBeatState(prev, change) {
  const out = {};
  for (const src of [prev || {}, change || {}]) {
    for (const k of Object.keys(BEAT_STATES)) if (src[k] && BEAT_STATES[k][src[k]]) out[k] = src[k];
  }
  if (out.weather === 'clear') delete out.weather;
  if (out.lights === 'on') delete out.lights;
  return out;
}

/**
 * The living preset for a scene state on top of the picture's own preset: time first, then
 * weather, so rain at dawn is still grey. Numbers already in the base are not lowered.
 * @param {object} base a resolved living preset
 * @param {object} state
 * @returns {object}
 */
export function beatPreset(base, state) {
  const out = { ...base };
  // "Still" means no motion: no rain or embers over it either.
  if (!state || !((base.depth || 0) + (base.sway || 0) + (base.breathe || 0) + (base.zoom || 0) + (base.flicker || 0))) return out;
  for (const k of ['time', 'weather']) {
    const look = state[k] ? BEAT_STATES[k][state[k]] : null;
    if (!look) continue;
    if (look.particles) out.particles = look.particles;
    if (look.grade) out.grade = look.grade;
    if (typeof look.flicker === 'number') out.flicker = Math.max(out.flicker || 0, look.flicker);
  }
  if (state.weather || state.time) out.id = `${base.id || 'custom'}+beat`;
  return out;
}

/** How far the lights are down for a scene state, 0..1 (lights win over the time of day). */
export function beatDark(state) {
  if (!state) return 0;
  if (state.lights && BEAT_STATES.lights[state.lights]) return BEAT_STATES.lights[state.lights].dark;
  const t = state.time && BEAT_STATES.time[state.time];
  return t && typeof t.dark === 'number' ? t.dark : 0;
}

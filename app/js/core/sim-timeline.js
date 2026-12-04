// Living world: the timeline. Checkpoints are frozen copies of a world (JSON strings, so a tick's
// rollback copy never deep-copies them) kept in a capped ring on `sim.checkpoints`: at most
// `checkpointMax` entries and `checkpointBytes` characters in total, oldest dropped first. A
// checkpoint keeps the last CHECKPOINT_LOG feed lines, not the whole feed. Rewinding restores a
// checkpoint in place and forgets the checkpoints after it (that future did not happen).

import { uid } from './util.js';
import { SIM_DEFAULTS } from '../data/simrules.js';
import { newSim } from './schema.js';

/** Feed lines a checkpoint keeps. */
export const CHECKPOINT_LOG = 200;

function setting(sim, key) {
  const v = Number(sim && sim.settings && sim.settings[key]);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : SIM_DEFAULTS[key];
}

/** Checkpoint limits of a world: { every, max, bytes } (settings override SIM_DEFAULTS). */
export function checkpointLimits(sim) {
  return { every: setting(sim, 'checkpointEvery'), max: Math.max(1, setting(sim, 'checkpointMax')), bytes: Math.max(10000, setting(sim, 'checkpointBytes')) };
}

/** The world as a JSON string without its checkpoints and with the feed tail only. */
export function freezeSim(sim) {
  const { checkpoints, ...rest } = sim;
  void checkpoints;
  return JSON.stringify({ ...rest, log: Array.isArray(rest.log) ? rest.log.slice(-CHECKPOINT_LOG) : [] });
}

function clockT(sim) {
  return ((Number(sim.clock && sim.clock.day) || 1) - 1) * 1440 + (Number(sim.clock && sim.clock.minute) || 0);
}

/** Drop the oldest checkpoints until the ring fits its count and size caps (the newest always stays). */
export function trimCheckpoints(sim) {
  if (!Array.isArray(sim.checkpoints)) sim.checkpoints = [];
  const { max, bytes } = checkpointLimits(sim);
  const size = () => sim.checkpoints.reduce((s, c) => s + (c.state ? c.state.length : 0), 0);
  while (sim.checkpoints.length > 1 && (sim.checkpoints.length > max || size() > bytes)) sim.checkpoints.shift();
}

/**
 * Save a checkpoint of the world now.
 * @param {object} sim
 * @param {{ label?: string, kind?: 'auto'|'manual'|'skip'|'rewind' }} [opts]
 * @returns {{ id, t, tick, label, kind, bytes }} the checkpoint without its state
 */
export function makeCheckpoint(sim, { label = '', kind = 'manual' } = {}) {
  if (!Array.isArray(sim.checkpoints)) sim.checkpoints = [];
  const state = freezeSim(sim);
  const cp = { id: uid('cp_'), t: clockT(sim), tick: Number(sim.stats && sim.stats.ticks) || 0, label: String(label || '').slice(0, 120), kind, bytes: state.length, state };
  sim.checkpoints.push(cp);
  trimCheckpoints(sim);
  const { state: _s, ...info } = cp;
  void _s;
  return info;
}

/** Checkpoints oldest first, without their states. */
export function listCheckpoints(sim) {
  return (Array.isArray(sim && sim.checkpoints) ? sim.checkpoints : []).map(({ state, ...info }) => { void state; return info; });
}

/**
 * Restore a checkpoint in place. The world keeps its id and name; checkpoints after the restored
 * one are dropped. Returns the restored checkpoint's info, or null when the id is unknown.
 */
export function restoreCheckpoint(sim, checkpointId) {
  const list = Array.isArray(sim.checkpoints) ? sim.checkpoints : [];
  const i = list.findIndex((c) => c.id === checkpointId);
  if (i < 0) return null;
  const cp = list[i];
  const keep = list.slice(0, i + 1);
  const restored = newSim(JSON.parse(cp.state));
  const id = sim.id;
  const name = sim.name;
  for (const k of Object.keys(sim)) delete sim[k];
  Object.assign(sim, restored, { id, name, checkpoints: keep });
  const { state, ...info } = cp;
  void state;
  return info;
}

/** A detached copy of a world for a fork: new id, the given name, no checkpoints. */
export function copySim(sim, { name = '' } = {}) {
  const { checkpoints, ...rest } = sim;
  void checkpoints;
  const copy = newSim({ ...JSON.parse(JSON.stringify(rest)), id: '', checkpoints: [] });
  copy.name = String(name || `${sim.name || 'World'} (copy)`).slice(0, 80);
  return copy;
}

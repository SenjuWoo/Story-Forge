// Living world: several worlds per project. `project.sim` is the active world (what the World view
// shows and tickSim runs); `project.sims` holds the others, parked. Switching swaps them, so every
// world is stored once and code that reads project.sim keeps working. Each world has its own id,
// name, scale, seed, clock, cast subset (`castIds`) and places subset (`placeIds`). People a god
// tool added to one world are tagged with its id (`fields.ext.worldId`) and stay out of the others;
// a fork adds its id to their `fields.ext.worldIds` so they live on in the copy.

import { SimError } from './sim-world.js';
import { createSim } from './sim.js';
import { copySim } from './sim-timeline.js';

function parked(project) {
  if (!Array.isArray(project.sims)) project.sims = [];
  return project.sims;
}

function all(project) {
  return [project.sim, ...parked(project)].filter((s) => s && typeof s === 'object');
}

function find(project, id) {
  const s = all(project).find((x) => x.id === id);
  if (!s) throw new SimError('bad_action', 'Unknown world');
  return s;
}

function defaultName(project) {
  const names = new Set(all(project).map((s) => s.name));
  for (let i = all(project).length + 1; ; i++) if (!names.has(`World ${i}`)) return `World ${i}`;
}

/**
 * Every world of the project, the active one first.
 * @returns {{ id, name, scale, role, active: boolean, ticks: number, day: number, people: number }[]}
 */
export function listWorlds(project) {
  return all(project).map((s) => ({
    id: s.id, name: s.name || 'World', scale: s.scale || 'town', role: s.role || 'god', active: s === project.sim,
    ticks: (s.stats && s.stats.ticks) || 0, day: (s.clock && s.clock.day) || 1, people: Object.values(s.agents || {}).filter((a) => !a.dead).length
  }));
}

/**
 * Make `id` the active world (the previous one is parked). Returns the active sim.
 */
export function switchWorld(project, id) {
  if (project.sim && project.sim.id === id) return project.sim;
  const target = find(project, id);
  const list = parked(project);
  const i = list.indexOf(target);
  list.splice(i, 1);
  if (project.sim) list.unshift(project.sim);
  project.sim = target;
  return target;
}

/**
 * Create a world (createSim options plus `name`) and make it active unless `activate` is false.
 * @param {object} project
 * @param {{ name?: string, seed?: number, mode?: 'llm'|'rules', scale?: string, role?: string, castIds?: string[]|null,
 *   placeIds?: string[]|null, tickMinutes?: number, activate?: boolean }} [opts]
 * @returns {object} the new sim
 */
export function createWorld(project, { activate = true, name, ...opts } = {}) {
  const sim = createSim(project, { ...opts, name: String(name || '').trim() || defaultName(project) });
  if (activate || !project.sim) {
    if (project.sim) parked(project).unshift(project.sim);
    project.sim = sim;
  } else parked(project).push(sim);
  return sim;
}

/** Rename a world. Returns it. */
export function renameWorld(project, id, name) {
  const s = find(project, id);
  const n = String(name || '').trim().slice(0, 80);
  if (!n) throw new SimError('bad_action', 'Give the world a name');
  s.name = n;
  return s;
}

/**
 * Fork a world: an exact copy (clock, people, memories, factions, rng state) with a new id and no
 * checkpoints, parked next to it unless `activate`. Returns the copy.
 */
export function duplicateWorld(project, id, { name = '', activate = false } = {}) {
  const src = find(project, id);
  const copy = copySim(src, { name: name || `${src.name || 'World'} (fork)` });
  for (const e of Array.isArray(project.codex) ? project.codex : []) {
    const ext = e && e.fields && e.fields.ext;
    if (!ext || !ext.worldId) continue;
    if (ext.worldId === src.id || (Array.isArray(ext.worldIds) && ext.worldIds.includes(src.id))) {
      ext.worldIds = [...new Set([...(Array.isArray(ext.worldIds) ? ext.worldIds : []), copy.id])];
    }
  }
  if (activate) {
    if (project.sim) parked(project).unshift(project.sim);
    project.sim = copy;
  } else parked(project).push(copy);
  return copy;
}

/** Fork the active world (the "Play god" tool). */
export function forkWorld(project, { name = '', activate = false } = {}) {
  if (!project.sim) throw new SimError('no_sim', 'Start the living world first');
  return duplicateWorld(project, project.sim.id, { name, activate });
}

/**
 * Delete a world. Deleting the active one activates the first parked world (or none).
 * Returns the active sim afterwards (or null).
 */
export function deleteWorld(project, id) {
  const s = find(project, id);
  if (s === project.sim) {
    const list = parked(project);
    project.sim = list.length ? list.shift() : null;
  } else {
    const list = parked(project);
    list.splice(list.indexOf(s), 1);
  }
  return project.sim;
}

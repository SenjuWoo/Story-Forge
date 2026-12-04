// Living world: detail where the eye is. At scales with `lod` (country, world) only the awake zone
// runs named people tick by tick: the place the user is zoomed into (`sim.focusId`; by default the
// top-level place where most people live) and the surroundings of every main character (the
// player's character and the one being followed). Everyone else is dormant: their needs, plans
// and memories wait while factions and crowds carry the world on cheap rules. When a dormant
// person's place wakes (the user zooms in, a main character arrives) they get one caught-up memory
// of what happened around them meanwhile, and needs that are plausible again.
//
// Budget rule (docs/API-WORLD.md): the director only ever sees awake people (at most 8 a tick),
// so a world of hundreds costs the same per tick as a town.

import { NEEDS } from '../data/simrules.js';
import { addMemory } from './sim-memory.js';
import { clip } from './sim-names.js';
import { stamp } from './sim-world.js';
import { ancestors, isWithin, descendants } from './sim-places.js';
import { calendarLabel } from './sim-scale.js';

/** Characters whose surroundings always run in detail. */
export function mainCharacters(sim) {
  return [sim.playerId, sim.settings && sim.settings.followId].filter((id, i, a) => id && a.indexOf(id) === i && sim.agents[id] && !sim.agents[id].dead);
}

/** The default focus: the top-level place holding the most living people (codex order breaks ties). */
export function defaultFocus(w, sim) {
  let best = null;
  let n = -1;
  for (const root of w.tree.roots) {
    const count = Object.values(sim.agents).filter((a) => !a.dead && a.locationId && isWithin(w, a.locationId, root)).length;
    if (count > n) { n = count; best = root; }
  }
  return best;
}

/**
 * The set of place ids that run in detail, or null when everything does (scales without lod).
 * @returns {Set<string>|null}
 */
export function awakeZone(w, sim, scale) {
  if (!scale.lod) return null;
  const roots = [];
  const focus = sim.focusId && w.locById.has(sim.focusId) ? sim.focusId : defaultFocus(w, sim);
  if (focus) roots.push(focus);
  for (const id of mainCharacters(sim)) {
    const loc = sim.agents[id].locationId;
    if (!loc || !w.locById.has(loc)) continue;
    const chain = ancestors(w, loc);
    roots.push(chain[1] || chain[0]);
  }
  const zone = new Set();
  for (const r of roots) {
    zone.add(r);
    for (const d of descendants(w, r)) zone.add(d);
  }
  return zone;
}

function label(scale, t) {
  return calendarLabel(scale.id, Math.floor(t / 1440) + 1) || stamp(t);
}

/** One caught-up memory for someone waking from dormancy, and plausible needs. */
export function catchUp(tc, id) {
  const { sim, w, scale } = tc;
  const a = sim.agents[id];
  const since = Number(a.dormantSince) || 0;
  const chain = a.locationId ? ancestors(w, a.locationId) : [];
  const region = chain[1] || chain[0] || null;
  const seen = sim.log.filter((e) => e.t >= since && e.type !== 'system' && e.type !== 'reflection'
    && (!e.locationId || !region || isWithin(w, e.locationId, region) || e.actorId === id || e.targetId === id));
  const pick = [...seen.filter((e) => e.type === 'world' || e.type === 'user'), ...seen.filter((e) => e.type !== 'world' && e.type !== 'user')].slice(-24);
  const lines = [...new Set(pick.map((e) => clip(e.text, 120).replace(/\.$/, '')))].slice(-3);
  const text = `While the story looked elsewhere (${label(scale, since)} to ${label(scale, tc.t)}): ${lines.length ? `${lines.join('; ')}.` : 'life went on much as before.'}`;
  addMemory(a, { t: tc.t, kind: 'event', text, importance: 5, count: false });
  for (const n of NEEDS) a.needs[n.id] = n.start;
  a.asleep = false;
  a.activity = 'getting back into things';
  a.activityId = '';
  delete a.dormant;
  delete a.dormantSince;
}

/**
 * Mark people dormant or awake for this tick; wake-ups get their caught-up memory. Returns the
 * ids of the people who run in detail this tick (all living people when the scale has no lod).
 */
export function applyDetail(tc, ids) {
  const { sim, w, scale } = tc;
  const zone = awakeZone(w, sim, scale);
  tc.zone = zone;
  tc.visibleLocs = zone ? w.locs.filter((l) => zone.has(l.id)).map((l) => l.id) : null;
  const out = [];
  for (const id of ids) {
    const a = sim.agents[id];
    if (!a || a.dead) continue;
    const inZone = !zone || (a.locationId && zone.has(a.locationId));
    if (!inZone) {
      if (!a.dormant) {
        a.dormant = true;
        a.dormantSince = tc.t;
      }
      continue;
    }
    if (a.dormant) catchUp(tc, id);
    out.push(id);
  }
  return out;
}

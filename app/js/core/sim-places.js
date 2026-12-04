// Living world: nested places. A location's `fields.parentId` puts it inside another (a house holds
// rooms, a city districts, a country regions, the world countries). This file builds the tree once
// per world view and answers the questions the engine and the map ask about it: who is in a place
// at any level, the route between two places through their parents, one tick of travel along it,
// the breadcrumb and the children of a level. A world where no place has a parent is "flat" and
// every function here reduces to the 0.2.0 behaviour (one linked hop per tick).

import { resolveEntry } from './sim-names.js';

/**
 * The place tree of a set of location entries. parentId may be an id or (not yet linked) a name;
 * links that would make a cycle are dropped.
 * @param {object[]} locs
 * @param {Map<string, object>} locById
 * @returns {{ parent: Map<string, string|null>, children: Map<string, string[]>, depth: Map<string, number>, roots: string[], nested: boolean }}
 */
export function buildTree(locs, locById) {
  const parent = new Map();
  for (const l of locs) {
    const raw = l.fields && l.fields.parentId;
    let p = null;
    if (raw && locById.has(raw)) p = raw;
    else if (raw && typeof raw === 'string') p = (resolveEntry(locs.filter((x) => x.id !== l.id), raw) || {}).id || null;
    parent.set(l.id, p && p !== l.id ? p : null);
  }
  // Break cycles: walk up from each place; a revisit means the link that closed it goes.
  for (const l of locs) {
    const seen = new Set([l.id]);
    let cur = l.id;
    while (parent.get(cur)) {
      const up = parent.get(cur);
      if (seen.has(up)) { parent.set(cur, null); break; }
      seen.add(up);
      cur = up;
    }
  }
  const children = new Map(locs.map((l) => [l.id, []]));
  const roots = [];
  for (const l of locs) {
    const p = parent.get(l.id);
    if (p) children.get(p).push(l.id);
    else roots.push(l.id);
  }
  const depth = new Map();
  const depthOf = (id) => {
    if (depth.has(id)) return depth.get(id);
    const p = parent.get(id);
    const d = p ? depthOf(p) + 1 : 0;
    depth.set(id, d);
    return d;
  };
  for (const l of locs) depthOf(l.id);
  return { parent, children, depth, roots, nested: roots.length < locs.length };
}

/** [id, parent, grandparent, ...] up to the top level. */
export function ancestors(w, id) {
  const out = [];
  let cur = id;
  const guard = new Set();
  while (cur && w.locById.has(cur) && !guard.has(cur)) {
    out.push(cur);
    guard.add(cur);
    cur = w.tree.parent.get(cur) || null;
  }
  return out;
}

/** True when `id` is `placeId` or somewhere inside it. */
export function isWithin(w, id, placeId) {
  if (!placeId) return true;
  return ancestors(w, id).includes(placeId);
}

/** Every place inside `placeId` (not including it), depth first in codex order. */
export function descendants(w, placeId) {
  const out = [];
  const walk = (id) => {
    for (const c of w.tree.children.get(id) || []) {
      out.push(c);
      walk(c);
    }
  };
  walk(placeId);
  return out;
}

/** The places shown at a map level: the children of `levelId`, or the top-level places for null. */
export function levelPlaces(w, levelId) {
  const ids = levelId && w.locById.has(levelId) ? (w.tree.children.get(levelId) || []) : w.tree.roots;
  return ids.map((id) => w.locById.get(id));
}

/** The place at a map level that holds `id` (itself when it is at that level), or null. */
export function placeAtLevel(w, id, levelId) {
  const chain = ancestors(w, id);
  if (!levelId) return chain.length ? chain[chain.length - 1] : null;
  const i = chain.indexOf(levelId);
  if (i <= 0) return null; // not inside the level, or standing on the level itself
  return chain[i - 1];
}

/** Breadcrumb from the top to `levelId`: [{ id, name }]. */
export function breadcrumb(w, levelId) {
  return ancestors(w, levelId).reverse().map((id) => ({ id, name: w.locById.get(id).name }));
}

/**
 * Agents in a place at any level (the place itself and everything inside it). Dead agents are
 * left out; pass `{ awakeOnly: true }` to leave out sleepers too.
 * @returns {string[]} character ids in codex order
 */
export function peopleIn(w, sim, placeId, { awakeOnly = false } = {}) {
  return w.chars.map((c) => c.id).filter((id) => {
    const a = sim.agents[id];
    if (!a || a.dead || !a.locationId) return false;
    if (awakeOnly && a.asleep) return false;
    return isWithin(w, a.locationId, placeId);
  });
}

function siblingsOf(w, id) {
  const p = w.tree.parent.get(id) || null;
  return (p ? w.tree.children.get(p) : w.tree.roots) || [];
}

/** Hop route between two siblings: linked siblings by BFS (codex order breaks ties), else direct. */
function siblingRoute(w, from, to) {
  if (from === to) return [];
  const sibs = new Set(siblingsOf(w, from));
  const linked = (id) => [...(w.adj.get(id) || [])].filter((x) => sibs.has(x));
  if (!linked(from).length || !linked(to).length) return [to];
  const order = new Map(w.locs.map((l, i) => [l.id, i]));
  const prev = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    if (cur === to) break;
    for (const n of linked(cur).sort((a, b) => order.get(a) - order.get(b))) {
      if (!prev.has(n)) { prev.set(n, cur); queue.push(n); }
    }
  }
  if (!prev.has(to)) return [to];
  const path = [];
  for (let s = to; s !== from; s = prev.get(s)) path.unshift(s);
  return path;
}

/**
 * The steps from one place to another through the tree: up out of `from` to the level below the
 * common parent, across siblings there, down into `to`. Each step is { id, cost }: crossing between
 * siblings at depth d costs `travel.cross[d]` (the last value repeats), going in or out costs
 * `travel.exit` (default 0).
 * @returns {{ id: string, cost: number }[]}
 */
export function route(w, from, to, travel = {}) {
  if (!to || from === to || !w.locById.has(to)) return [];
  if (!from || !w.locById.has(from)) return [{ id: to, cost: 0 }];
  const cross = Array.isArray(travel.cross) && travel.cross.length ? travel.cross : [1];
  const exit = Number.isFinite(travel.exit) ? travel.exit : 0;
  const crossCost = (d) => Number(cross[Math.min(d, cross.length - 1)]) || 0;
  const a = ancestors(w, from);
  const b = ancestors(w, to);
  const lca = a.find((x) => b.includes(x)) || null;
  const ai = lca ? a.indexOf(lca) : a.length;
  const bi = lca ? b.indexOf(lca) : b.length;
  const steps = [];
  // Up: from's parents until the level below the common parent (or the common parent itself
  // when `to` is that parent).
  const upTo = lca === to ? ai : ai - 1;
  for (let i = 1; i <= upTo; i++) steps.push({ id: a[i], cost: exit });
  if (lca === to) return steps;
  if (lca === from) {
    for (let i = bi - 1; i >= 0; i--) steps.push({ id: b[i], cost: exit });
    return steps;
  }
  const aSide = a[ai - 1];
  const bSide = b[bi - 1];
  const d = w.tree.depth.get(aSide) || 0;
  for (const id of siblingRoute(w, aSide, bSide)) steps.push({ id, cost: crossCost(d) });
  for (let i = bi - 2; i >= 0; i--) steps.push({ id: b[i], cost: exit });
  return steps;
}

/**
 * Where an agent gets to in one tick of travel toward `to`, and what is left of a long step.
 * `budget` is in cost units. `transit` ({ to, left }) carries progress on a step that takes more
 * than one tick. Flat worlds go one linked hop per whole budget unit (0.2.0 behaviour).
 * @returns {{ at: string, transit: { to: string, left: number } | null, arrived: boolean }}
 */
export function travel(w, from, to, { budget = 1, travel: t = {}, transit = null, nextHop }) {
  if (!to || from === to) return { at: from, transit: null, arrived: true };
  if (!w.tree.nested) {
    let at = from;
    const hops = Math.max(1, Math.floor(budget + 1e-9));
    for (let i = 0; i < hops && at !== to; i++) at = nextHop(w, at, to);
    return { at, transit: null, arrived: at === to };
  }
  let left = budget;
  let at = from;
  const steps = route(w, from, to, t);
  let carried = transit && transit.to === to && Number.isFinite(transit.left) ? transit.left : null;
  for (const s of steps) {
    const need = carried !== null ? carried : s.cost;
    carried = null;
    if (need <= left + 1e-9) {
      left -= need;
      at = s.id;
      continue;
    }
    return { at, transit: { to, left: Math.round((need - left) * 1000) / 1000 }, arrived: false };
  }
  return { at, transit: null, arrived: at === to };
}

/**
 * Places reachable in one wander step: linked places; else in a nested world the siblings, the
 * children and the parent; else every other place (0.2.0 behaviour for flat worlds).
 */
export function wanderOptions(w, from) {
  const linked = [...(w.adj.get(from) || [])];
  if (linked.length) return w.locs.filter((l) => linked.includes(l.id)).map((l) => l.id);
  if (!w.tree.nested) return w.locs.filter((l) => l.id !== from).map((l) => l.id);
  const set = new Set([...siblingsOf(w, from), ...(w.tree.children.get(from) || [])]);
  const p = w.tree.parent.get(from);
  if (p) set.add(p);
  set.delete(from);
  return w.locs.filter((l) => set.has(l.id)).map((l) => l.id);
}

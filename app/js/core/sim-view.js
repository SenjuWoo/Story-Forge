// Living world: read models for the World view. Plain data built from the engine's world view, so
// the UI never walks the place tree, the faction state or the scale table itself. Everything here
// reads; setFocus is the one write (the place the user zooms into, which also decides who is
// detailed at country and world scale).

import { SCALES, SIM_ROLES, CALENDAR, WEATHER, FEELINGS, SIM_DEFAULTS, LEAD_TITLES } from '../data/simrules.js';
import { buildWorld, SimError, stamp } from './sim-world.js';
import { levelPlaces, placeAtLevel, breadcrumb } from './sim-places.js';
import { scaleOf, tickLabel, calendarLabel } from './sim-scale.js';
import { RESOURCES, eventRows } from './sim-society.js';
import { listCheckpoints } from './sim-timeline.js';

const DAY = 1440;

function needSim(project) {
  if (!project || !project.sim) throw new SimError('no_sim', 'Start the living world first');
  return project.sim;
}

/** The scale presets for a picker: [{ id, name, line, ticks: [{ value, label }], tickDefault }]. */
export function scaleChoices() {
  return SCALES.map((s) => ({ id: s.id, name: s.name, line: s.line, tickDefault: s.tickDefault, ticks: s.ticks.map((m) => ({ value: m, label: tickLabel(m) })) }));
}

/**
 * The user's roles for a switch: [{ id, name, line }]. Given a scale (or a sim), the leader is
 * named for it ("CEO" at the company scale, "Mayor" in a town, "Ruler" of a country).
 */
export function roleChoices(scale) {
  const id = scale && typeof scale === 'object' ? scale.scale : scale;
  return SIM_ROLES.map((r) => (r.id === 'lead' && id ? { ...r, name: LEAD_TITLES[id] || r.name } : { ...r }));
}

/**
 * What the map shows now. A flat world shows every place (0.2.0); a nested world shows the
 * children of the level the user zoomed into (`sim.focusId`; a place without children shows its
 * parent's level), with the breadcrumb, how many places each card holds and where each living
 * person appears at this level.
 * @param {object} project
 * @returns {{ nested: boolean, levelId: string|null, focusId: string|null, crumbs: { id, name }[],
 *   places: object[], inner: Record<string, number>, holders: Record<string, string>,
 *   onLevel: string[], elsewhere: number, dormant: string[] }}
 */
export function mapLevel(project) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const nested = w.tree.nested;
  let level = null;
  const focus = sim.focusId && w.locById.has(sim.focusId) ? sim.focusId : null;
  if (nested && focus) level = (w.tree.children.get(focus) || []).length ? focus : (w.tree.parent.get(focus) || null);
  const places = nested ? levelPlaces(w, level) : w.locs.slice();
  const shown = new Set(places.map((l) => l.id));
  const inner = {};
  for (const l of places) inner[l.id] = (w.tree.children.get(l.id) || []).length;
  const holders = {};
  const onLevel = [];
  const dormant = [];
  let elsewhere = 0;
  for (const c of w.chars) {
    const a = sim.agents[c.id];
    if (!a || a.dead || !a.locationId || !w.locById.has(a.locationId)) continue;
    if (a.dormant) dormant.push(c.id);
    if (!nested) { if (shown.has(a.locationId)) holders[c.id] = a.locationId; continue; }
    if (level && a.locationId === level) { onLevel.push(c.id); continue; }
    const at = placeAtLevel(w, a.locationId, level);
    if (at && shown.has(at)) holders[c.id] = at;
    else elsewhere++;
  }
  return { nested, levelId: level, focusId: focus, crumbs: nested && level ? breadcrumb(w, level) : [], places, inner, holders, onLevel, elsewhere, dormant };
}

/**
 * Zoom the map to a place (null = the top level). At country and world scale the place in view is
 * the one that runs named people; it wakes on the next tick with a caught-up memory.
 * @returns {string|null} the focus now
 */
export function setFocus(project, placeId) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  sim.focusId = placeId && w.locById.has(placeId) ? placeId : null;
  return sim.focusId;
}

/**
 * Factions and crowds for the panel (empty below city scale unless a war or a god tool seeded
 * factions).
 * @returns {{ actors: boolean, factions: object[], crowds: object[] }}
 */
export function societyView(project) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const nameOfLoc = (id) => (w.locById.get(id) || {}).name || '';
  // 0.4.0: a scale may name the resources its own way (a company: budget, headcount, talent, clout).
  const resNames = scaleOf(sim).resourceNames || {};
  const factions = w.factions.filter((f) => sim.factions && sim.factions[f.id]).map((f) => {
    const s = sim.factions[f.id];
    const leader = s.leaderId && w.charById.has(s.leaderId) ? { id: s.leaderId, name: w.charById.get(s.leaderId).name } : null;
    const holds = Object.entries(sim.crowds || {}).filter(([id, c]) => c.controllerId === f.id && w.locById.has(id)).map(([id]) => nameOfLoc(id));
    const stances = Object.entries(s.stances || {}).filter(([id]) => w.factionById.has(id)).map(([id, st]) => ({
      id, name: w.factionById.get(id).name, war: !!st.war, treaty: st.treaty || '', affinity: Math.round(st.affinity || 0), tension: Math.round(st.tension || 0),
      label: st.war ? 'at war' : st.treaty || (st.affinity >= 30 ? 'friendly' : st.affinity <= -30 ? 'hostile' : 'wary')
    }));
    const members = w.chars.filter((c) => c.fields && c.fields.factionId === f.id && sim.agents[c.id] && !sim.agents[c.id].dead).length;
    return { id: f.id, name: f.name, goal: s.goal || '', lastAction: s.lastAction || '', leader, holds, stances, members, resources: RESOURCES.map((r) => ({ id: r, value: Math.round(Number(s[r]) || 0), label: resNames[r] || '' })) };
  });
  const crowds = Object.entries(sim.crowds || {}).filter(([id]) => w.locById.has(id)).map(([id, c]) => ({
    id, name: nameOfLoc(id), population: c.population, mood: Math.round(c.mood), wealth: Math.round(c.wealth), loyalty: Math.round(c.loyalty),
    traits: (c.traits || []).slice(), ruler: c.controllerId && w.factionById.has(c.controllerId) ? w.factionById.get(c.controllerId).name : ''
  }));
  const states = (sim.states || []).map((s) => ({ kind: s.kind, place: s.placeId ? nameOfLoc(s.placeId) : '', severity: Math.round(Number(s.severity) || 0) }));
  return { actors: !!scaleOf(sim).actors, factions, crowds, states };
}

/** People, places and factions of the active world for pickers. */
export function worldChoices(project) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  return {
    people: w.chars.filter((c) => sim.agents[c.id]).map((c) => ({ id: c.id, name: c.name, dead: !!sim.agents[c.id].dead, dormant: !!sim.agents[c.id].dormant })),
    places: w.locs.map((l) => ({ id: l.id, name: l.name, depth: w.tree.depth.get(l.id) || 0 })),
    factions: w.factions.map((f) => ({ id: f.id, name: f.name })),
    weather: WEATHER.map((x) => ({ id: x.id, name: x.name })),
    seasons: CALENDAR.seasons.slice(),
    feelings: Object.entries(FEELINGS).map(([id, f]) => ({ id, name: f.name })),
    events: eventRows(sim, sim.scale).map((r) => ({ id: r.id, name: r.name || r.id, subject: r.subject || 'place' })),
    modifiers: (sim.modifiers || []).map((m) => ({ id: m.id, kind: m.kind, target: m.target, note: m.note || '', label: `${m.kind === 'bless' ? 'Blessing' : 'Curse'} on ${targetName(w, m.target)}${m.note ? `: ${m.note}` : ''}` }))
  };
}

function targetName(w, t) {
  if (!t) return 'someone';
  if (t.type === 'character') return (w.charById.get(t.id) || {}).name || 'someone';
  if (t.type === 'place') return (w.locById.get(t.id) || {}).name || 'somewhere';
  return (w.factionById.get(t.id) || {}).name || 'a faction';
}

/**
 * Skip choices at the world's scale. Short spans (`fast: true`) run as quick rules ticks with
 * progress; long spans are a god time skip that ends with a summary line.
 * @returns {{ id, label, ticks, fast: boolean }[]}
 */
export function skipOptions(sim) {
  const step = Math.max(1, Math.floor(Number(sim && sim.tickMinutes) || 30));
  const n = (minutes) => Math.max(1, Math.ceil(minutes / step));
  const out = [];
  if (step < DAY) {
    out.push({ id: 'hour', label: 'One hour', ticks: n(60), fast: true });
    out.push({ id: 'morning', label: 'Until morning', ticks: null, fast: true });
    out.push({ id: 'day', label: 'One day', ticks: n(DAY), fast: true });
  }
  if (step < 7 * DAY) out.push({ id: 'week', label: 'One week', ticks: n(7 * DAY), fast: false });
  if (step < CALENDAR.daysPerMonth * DAY) out.push({ id: 'month', label: 'One month', ticks: n(CALENDAR.daysPerMonth * DAY), fast: false });
  const season = (CALENDAR.daysPerYear / CALENDAR.seasons.length) * DAY;
  if (step < season) out.push({ id: 'season', label: 'One season', ticks: n(season), fast: false });
  out.push({ id: 'year', label: 'One year', ticks: n(CALENDAR.daysPerYear * DAY), fast: false });
  if (step >= CALENDAR.daysPerYear * DAY) out.push({ id: 'decade', label: 'Ten years', ticks: n(10 * CALENDAR.daysPerYear * DAY), fast: false });
  // A skip longer than skipMaxTicks would be cut short: offer only what runs in one go.
  return out.filter((o) => o.ticks === null || o.ticks <= SIM_DEFAULTS.skipMaxTicks);
}

/** The timeline: checkpoints newest first, each with `when` (the time at the world's scale). */
export function timelineView(project) {
  const sim = needSim(project);
  return listCheckpoints(sim).slice().reverse().map((c) => ({ ...c, when: calendarLabel(sim.scale, Math.floor(c.t / DAY) + 1) || stamp(c.t) }));
}

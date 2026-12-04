// Living world: scales. A world's `scale` picks a preset from SCALES (data/simrules.js); any field
// can be overridden per world in `sim.scaleRules`. This file resolves the preset, the calendar for
// day-or-longer ticks and the small per-tick numbers the engine derives from it.

import { SCALES, CALENDAR, DAY_PARTS, SIM_DEFAULTS } from '../data/simrules.js';

const BY_ID = new Map(SCALES.map((s) => [s.id, s]));
const DAILY_PARTS = ['morning', 'afternoon', 'evening'];

/** Scale ids from smallest to largest. */
export const SCALE_IDS = SCALES.map((s) => s.id);

/** True when `id` is a known scale. */
export function isScale(id) {
  return BY_ID.has(id);
}

/**
 * The resolved scale preset of a world: the SCALES row merged with `sim.scaleRules`
 * (`travel` merges one level deeper). Unknown or missing scale -> town.
 * @param {object} sim
 */
export function scaleOf(sim) {
  const id = sim && BY_ID.has(sim.scale) ? sim.scale : SIM_DEFAULTS.scale;
  const base = BY_ID.get(id);
  const over = sim && sim.scaleRules && typeof sim.scaleRules === 'object' ? sim.scaleRules : {};
  const out = { ...base, ...over, id };
  out.travel = { ...base.travel, ...(over.travel && typeof over.travel === 'object' ? over.travel : {}) };
  out.lines = { ...base.lines, ...(over.lines && typeof over.lines === 'object' ? over.lines : {}) };
  if (!Array.isArray(out.needs)) out.needs = base.needs;
  if (!Array.isArray(out.ticks) || !out.ticks.length) out.ticks = base.ticks;
  return out;
}

/** Index of a scale in SCALE_IDS (house 0, town 1, company 2, city 3, country 4, world 5). Compare scales by their preset flags (actors, lod), not by rank. */
export function scaleRank(id) {
  const i = SCALE_IDS.indexOf(id);
  return i < 0 ? SCALE_IDS.indexOf(SIM_DEFAULTS.scale) : i;
}

/** The tick length to use at a scale: `minutes` when it is one of the choices, else the default. */
export function tickFor(scaleId, minutes) {
  const s = BY_ID.get(scaleId) || BY_ID.get(SIM_DEFAULTS.scale);
  const m = Math.floor(Number(minutes));
  return s.ticks.includes(m) ? m : s.tickDefault;
}

/** Minutes of need drift and activity effect one tick applies (capped for big ticks). */
export function needMinutes(scale, tickMin) {
  const cap = Number(scale.needMinutesCap);
  return Number.isFinite(cap) && cap > 0 ? Math.min(tickMin, cap) : tickMin;
}

/** Travel budget for one tick, in route cost units. */
export function travelBudget(scale, tickMin) {
  const t = scale.travel || {};
  const per = Number(t.perTick) > 0 ? Number(t.perTick) : 1;
  if (!t.scaleWithTick) return per;
  return per * (tickMin / Math.max(1, Number(scale.tickDefault) || tickMin));
}

/**
 * The day part decisions use. Clock-driven scales use the clock; daily scales (ticks of a day or
 * more) cycle morning, afternoon, evening by tick so work, leisure and company all happen.
 */
export function decisionPart(scale, minute, ticks) {
  if (scale.daily) {
    const id = DAILY_PARTS[(Number(ticks) || 0) % DAILY_PARTS.length];
    return DAY_PARTS.find((p) => p.id === id);
  }
  const m = ((Math.floor(Number(minute) || 0) % 1440) + 1440) % 1440;
  return DAY_PARTS.find((p) => m >= p.from && m < p.to) || DAY_PARTS[0];
}

/**
 * Calendar of a day number (day 1 = the first day of spring, year 1).
 * @returns {{ year: number, season: string, month: number, dayOfYear: number }}
 */
export function calendar(day) {
  const d = Math.max(1, Math.floor(Number(day) || 1)) - 1;
  const doy = d % CALENDAR.daysPerYear;
  const perSeason = CALENDAR.daysPerYear / CALENDAR.seasons.length;
  return {
    year: Math.floor(d / CALENDAR.daysPerYear) + 1,
    season: CALENDAR.seasons[Math.floor(doy / perSeason)],
    month: Math.floor(doy / CALENDAR.daysPerMonth) + 1,
    dayOfYear: doy + 1
  };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Clock label at a scale. House, town and city keep the 0.2.0 label ("Day 3, 14:30 (afternoon)",
 * built by simTime); country reads "Year 1, spring, day 34"; world "Year 3, autumn (month 8)".
 * @returns {string|null} null when the caller's clock label applies
 */
export function calendarLabel(scaleId, day) {
  if (scaleId !== 'country' && scaleId !== 'world') return null;
  const c = calendar(day);
  return scaleId === 'country' ? `Year ${c.year}, ${c.season}, day ${c.dayOfYear}` : `Year ${c.year}, ${c.season} (month ${c.month})`;
}

/** "a day", "2 days", "a month", "a season", "a year", "30 min", "2 h" for a tick length. */
export function tickLabel(minutes) {
  const m = Math.floor(Number(minutes) || 0);
  if (m >= CALENDAR.daysPerYear * 1440) return m === CALENDAR.daysPerYear * 1440 ? 'a year' : `${Math.round(m / (CALENDAR.daysPerYear * 1440))} years`;
  if (m >= 90 * 1440 && m % (90 * 1440) === 0) return m === 90 * 1440 ? 'a season' : `${m / (90 * 1440)} seasons`;
  if (m >= 30 * 1440 && m % (30 * 1440) === 0) return m === 30 * 1440 ? 'a month' : `${m / (30 * 1440)} months`;
  if (m >= 1440 && m % 10080 === 0) return m === 10080 ? 'a week' : `${m / 10080} weeks`;
  if (m >= 1440) return m === 1440 ? 'a day' : `${Math.round(m / 1440)} days`;
  if (m >= 60) return `${Math.round(m / 6) / 10} h`.replace('.0 h', ' h');
  return `${m} min`;
}

/** Season name, capitalised, for a day. */
export function seasonOf(day) {
  return cap(calendar(day).season);
}

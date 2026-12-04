// Living world 0.4.0: the company block. At the company scale a world carries `sim.company`:
// cash, revenue and burn (money, per month for revenue and burn), morale, reputation and product
// (0..100; product 100 = the next launch is ready) and valuation, plus launches, an open offer to
// buy the company, who leaked, and a short history for trend arrows. Rules only: the step runs
// every tick with no model call; random draws come from tc.wr and only at this scale, so every
// other scale keeps its exact random sequence. Numbers and lines live in data/simlead.js (COMPANY).
// This file imports no other sim module but sim-world and sim-memory, so sim-society can use it.

import { clamp } from './util.js';
import { COMPANY } from '../data/simlead.js';
import { makeEvent, fillLine } from './sim-world.js';
import { addMemory } from './sim-memory.js';
import { isWithin } from './sim-places.js';

const MONEY = new Set(COMPANY.money);
const finite = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** A fresh company block from `project.world.company` (any field) over COMPANY.defaults. */
export function companySeed(project) {
  const d = COMPANY.defaults;
  const world = (project && project.world) || {};
  const src = world.company && typeof world.company === 'object' ? world.company : {};
  const c = {
    name: str(src.name) || str(world.name) || d.name, productName: str(src.productName) || d.productName,
    launches: 0, raises: 0, offer: null, leakerId: null, broke: false, owner: '', history: []
  };
  for (const k of COMPANY.keys) c[k] = finite(src[k], d[k]);
  c.base = c.revenue;
  return normalizeCompany(c);
}

/** Fill missing keys and clamp every number (old or hand-edited blocks load safely). */
export function normalizeCompany(c) {
  const d = COMPANY.defaults;
  for (const k of COMPANY.keys) c[k] = finite(c[k], d[k]);
  for (const k of COMPANY.keys) {
    if (MONEY.has(k)) c[k] = k === 'cash' ? Math.round(c[k]) : Math.max(0, Math.round(c[k]));
    else c[k] = round1(clamp(c[k], 0, 100));
  }
  if (!Number.isFinite(Number(c.base)) || c.base <= 0) c.base = Math.max(1, c.revenue);
  c.launches = Math.max(0, Math.floor(finite(c.launches)));
  c.raises = Math.max(0, Math.floor(finite(c.raises)));
  if (!Array.isArray(c.history)) c.history = [];
  if (c.offer && typeof c.offer !== 'object') c.offer = null;
  if (c.offer === undefined) c.offer = null;
  if (c.leakerId === undefined) c.leakerId = null;
  c.broke = !!c.broke;
  c.name = str(c.name) || d.name;
  c.productName = str(c.productName) || d.productName;
  if (typeof c.owner !== 'string') c.owner = '';
  return c;
}

/** Create the block at a company-scale world that has none yet. Returns it (null at other scales). */
export function ensureCompany(w, sim, scale) {
  if (!scale || !scale.company) return null;
  if (!sim.company || typeof sim.company !== 'object') sim.company = companySeed(w && w.project);
  else normalizeCompany(sim.company);
  return sim.company;
}

/**
 * Change one metric. Money keys take a percent (of the current amount; cash below zero still
 * moves the right way, measured against a month of burn); point keys add, clamped 0..100.
 */
export function addCompany(c, key, v) {
  if (!c || !COMPANY.keys.includes(key) || !Number.isFinite(Number(v))) return;
  const n = Number(v);
  if (MONEY.has(key)) {
    const base = key === 'cash' ? Math.max(Math.abs(finite(c.cash)), finite(c.burn) * 0.5, 1) : Math.max(finite(c[key]), 1);
    c[key] = finite(c[key]) + base * (n / 100);
    if (key !== 'cash') c[key] = Math.max(0, c[key]);
    c[key] = Math.round(c[key]);
  } else c[key] = round1(clamp(finite(c[key]) + n, 0, 100));
}

/** Months of cash left at the current burn (99 when revenue covers the burn). */
export function runwayMonths(c) {
  if (!c) return 99;
  const net = finite(c.burn) - finite(c.revenue);
  if (net <= 0) return 99;
  return round1(Math.max(0, finite(c.cash) / net));
}

/** The company as condition facts: every metric plus `runway`. */
export function companyFacts(c) {
  if (!c) return null;
  const out = { runway: runwayMonths(c), launches: c.launches };
  for (const k of COMPANY.keys) out[k] = finite(c[k]);
  return out;
}

/** The first faction nobody in the world works for (a rival or an investor), by name. */
export function rivalName(w, sim) {
  const members = new Set(w.chars.map((ch) => ch.fields && ch.fields.factionId).filter(Boolean));
  const outsiders = w.factions.filter((f) => !members.has(f.id) && !members.has(f.name) && !(sim.factions && sim.factions[f.id] && sim.factions[f.id].acquired));
  const rival = outsiders.find((f) => !/\b(invest|capital|fund|venture|board|bank)/i.test(`${f.name} ${f.summary}`)) || outsiders[0];
  return rival ? rival.name : 'a rival';
}

/** Line variables for company events: {company}, {product}, {rival}. */
export function companyLineVars(tc) {
  const c = tc.sim.company;
  if (!c) return {};
  return { company: c.name, product: c.productName, rival: rivalName(tc.w, tc.sim) };
}

/** "$4.2M", "$850k", "-$120k", "$1.3B". */
export function money(n) {
  const v = finite(n);
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}k`;
  return `${sign}$${Math.round(a)}`;
}

function logWorld(tc, text, importance, eventId = '') {
  const ev = makeEvent(tc.t, 'world', { text });
  if (!ev.text) return null;
  if (eventId) ev.eventId = eventId;
  tc.sim.log.push(ev);
  tc.events.push(ev);
  for (const id of tc.order) {
    const a = tc.sim.agents[id];
    if (a && !a.dead && !a.asleep) addMemory(a, { t: tc.t, kind: 'event', text: ev.text, importance });
  }
  return ev;
}

/**
 * Launch the product now. Ready (product 100) always lands; early it is a gamble on how far it
 * got and how the company is seen. Returns { ok, event }.
 */
export function launchProduct(tc) {
  const c = tc.sim.company;
  const ready = c.product >= 100;
  const chance = clamp((c.product / 100) * (0.6 + c.reputation / 250), 0.05, 0.95);
  const ok = ready || tc.wr.chance(chance);
  const fx = ok ? COMPANY.launch : COMPANY.flop;
  addCompany(c, 'reputation', fx.reputation);
  addCompany(c, 'revenue', fx.revenue);
  addCompany(c, 'valuation', fx.valuation);
  addCompany(c, 'morale', fx.morale);
  if (ok) {
    c.launches += 1;
    c.product = 0;
  } else c.product = round1(Math.max(0, c.product - 20));
  const line = fillLine(tc.wr.pick(ok ? COMPANY.lines.launch : COMPANY.lines.flop), { product: c.productName, company: c.name });
  const event = logWorld(tc, line, 8, ok ? 'launch' : 'flop');
  return { ok, event };
}

function snapshot(tc, c) {
  const snap = { t: tc.t };
  for (const k of COMPANY.keys) snap[k] = c[k];
  c.history.push(snap);
  if (c.history.length > COMPANY.history) c.history.splice(0, c.history.length - COMPANY.history);
}

function crunching(tc) {
  return (tc.sim.states || []).some((s) => s.kind === 'crunch' && tc.t < finite(s.untilT));
}

/**
 * One tick of the company (rules only): money in and out, work moves the product, morale,
 * revenue and valuation drift toward what the people and the reputation support, a launch when
 * the product is ready, the money running out, offers and leaks set by this tick's events, and
 * the staff crowds take on the company's morale.
 */
export function companyStep(tc) {
  const { sim, w } = tc;
  const c = sim.company;
  if (!c) return;
  const hours = tc.tickMin / 60;
  const month = tc.tickMin / (30 * 1440);
  const k = Math.min(1, hours);
  c.cash = Math.round(finite(c.cash) + (finite(c.revenue) - finite(c.burn)) * month);
  // Work: named people at work, and in office hours on weekdays the unnamed staff of the floors.
  const crunch = crunching(tc);
  const workers = tc.order.filter((id) => sim.agents[id] && !sim.agents[id].asleep && !sim.agents[id].dead && sim.agents[id].activityId === 'work').length;
  const weekday = ((Math.max(1, finite(sim.clock.day, 1)) - 1) % 7) < 5;
  const inHours = weekday && tc.minute >= COMPANY.workFrom && tc.minute < COMPANY.workTo;
  // The unnamed staff: the biggest crowd at a place that holds somebody's workplace (the office).
  const works = [...w.work.values()].filter((id) => id && w.locById.has(id));
  const staff = Object.entries(sim.crowds || {}).filter(([id]) => w.locById.has(id) && works.some((x) => isWithin(w, x, id)))
    .reduce((m, [, cr]) => Math.max(m, finite(cr.population)), 0);
  const unnamed = inHours ? Math.min(20, staff / Math.max(1, COMPANY.staffPerWorker)) : 0;
  const speed = COMPANY.productPerWorkHour * (0.5 + c.morale / 100) * (crunch ? COMPANY.crunchSpeed : 1);
  addCompany(c, 'product', (workers + unnamed) * speed * hours);
  // Morale follows how the named staff feel, the reputation, a crunch and the money.
  const people = tc.order.map((id) => sim.agents[id]).filter((a) => a && !a.dead);
  const feel = people.length ? people.reduce((s, a) => s + (finite(a.needs.fun, 50) + finite(a.needs.social, 50) + finite(a.needs.energy, 50)) / 3, 0) / people.length : 50;
  const runway = runwayMonths(c);
  const target = 0.5 * feel + 0.3 * c.reputation + 10 - (crunch ? 15 : 0) - (c.cash < 0 ? 20 : 0) - (runway < 3 ? 8 : 0);
  addCompany(c, 'morale', (target - c.morale) * COMPANY.moraleDrift * hours);
  addCompany(c, 'reputation', (50 - c.reputation) * COMPANY.reputationDrift * hours);
  // Revenue follows reputation and launches; the valuation follows revenue and the story.
  const revTarget = c.base * (0.6 + c.reputation / 125) * (1 + 0.25 * Math.min(8, c.launches));
  c.revenue = Math.max(0, Math.round(c.revenue + (revTarget - c.revenue) * Math.min(1, COMPANY.revenueDrift * hours)));
  const multiple = 6 + c.reputation / 5 + c.product / 10 + Math.min(5, c.launches) * 2;
  c.valuation = Math.max(0, Math.round(c.valuation + (c.revenue * 12 * multiple - c.valuation) * Math.min(1, COMPANY.valuationDrift * hours)));
  if (c.product >= 100) launchProduct(tc);
  // The money runs out (once, until there is money again).
  if (c.cash < 0 && !c.broke) {
    c.broke = true;
    addCompany(c, 'morale', COMPANY.broke.morale);
    if (sim.lead) sim.lead.approval = round1(clamp(finite(sim.lead.approval, 50) + COMPANY.broke.approval, 0, 100));
    logWorld(tc, fillLine(tc.wr.pick(COMPANY.lines.broke), { company: c.name, product: c.productName }), 9, 'broke');
  } else if (c.cash > 0 && c.broke) c.broke = false;
  // What this tick's events set in motion.
  for (const ev of tc.events) {
    if (ev.eventId === 'offer' && !c.offer) {
      const from = rivalName(w, sim);
      c.offer = { from, amount: Math.round(c.valuation * 1.3), t: tc.t };
      logWorld(tc, fillLine(tc.wr.pick(COMPANY.lines.offer), { rival: from, company: c.name, amount: money(c.offer.amount) }), 6, 'offer-terms');
    }
    if (ev.eventId === 'leak' && !c.leakerId) {
      const pool = tc.order.filter((id) => sim.agents[id] && !sim.agents[id].dead);
      const opinion = (id) => finite(sim.lead && sim.lead.opinions && sim.lead.opinions[id], 0) - (w.charById.get(id) && w.charById.get(id).fields && w.charById.get(id).fields.secrets ? 10 : 0);
      const ranked = pool.slice().sort((a, b) => opinion(a) - opinion(b) || (a < b ? -1 : 1)).slice(0, 3);
      if (ranked.length) c.leakerId = tc.wr.pick(ranked);
    }
  }
  if (c.offer && tc.t - finite(c.offer.t) > 30 * 1440) c.offer = null;
  if (c.leakerId && (!sim.agents[c.leakerId] || sim.agents[c.leakerId].dead || sim.agents[c.leakerId].gone)) c.leakerId = null;
  // The floors take on the company's mood.
  for (const cr of Object.values(sim.crowds || {})) cr.mood = round1(clamp(finite(cr.mood, 50) + (c.morale - finite(cr.mood, 50)) * k, 0, 100));
  normalizeCompany(c);
  snapshot(tc, c);
}

const GOOD_WHEN_DOWN = new Set(['burn']);

/**
 * The company for the dashboard: every metric with its label, hint, display text and trend
 * (-1, 0, 1 against the snapshot COMPANY.trendSpan ticks back; `good` says whether that is good).
 * @param {object} sim
 * @returns {null | { name, productName, launches, owner, offer, broke, crunch, runway, leakKnown: boolean, metrics: object[] }}
 */
export function companyView(sim) {
  const c = sim && sim.company;
  if (!c) return null;
  const hist = Array.isArray(c.history) ? c.history : [];
  const then = hist.length > 1 ? hist[Math.max(0, hist.length - 1 - COMPANY.trendSpan)] : null;
  const metrics = COMPANY.keys.map((k) => {
    const value = finite(c[k]);
    const before = then ? finite(then[k], value) : value;
    const delta = value - before;
    const rel = MONEY.has(k) ? Math.abs(delta) / Math.max(1, Math.abs(before)) : Math.abs(delta) / 100;
    const trend = rel < 0.005 ? 0 : delta > 0 ? 1 : -1;
    return {
      id: k, label: COMPANY.labels[k], hint: COMPANY.hints[k], value, trend, good: trend === 0 ? null : (trend > 0) !== GOOD_WHEN_DOWN.has(k),
      text: MONEY.has(k) ? `${money(value)}${k === 'revenue' || k === 'burn' ? '/mo' : ''}` : String(Math.round(value))
    };
  });
  const now = { t: hist.length ? hist[hist.length - 1].t : 0 };
  const crunch = (sim.states || []).some((s) => s.kind === 'crunch' && now.t < finite(s.untilT));
  return {
    name: c.name, productName: c.productName, launches: c.launches, owner: c.owner || '', broke: !!c.broke, crunch,
    offer: c.offer ? { from: c.offer.from, amount: c.offer.amount, text: money(c.offer.amount) } : null,
    runway: runwayMonths(c), leakKnown: !!c.leakerId, metrics
  };
}

/** A one-line company report for the director (model colour). */
export function companyNote(sim) {
  const c = sim && sim.company;
  if (!c) return '';
  const r = runwayMonths(c);
  return `COMPANY ${c.name}: cash ${money(c.cash)}, revenue ${money(c.revenue)}/month, burn ${money(c.burn)}/month, ${r >= 99 ? 'profitable' : `${r} months of runway`}, morale ${Math.round(c.morale)}, reputation ${Math.round(c.reputation)}, ${c.productName} ${Math.round(c.product)}% to launch, valued at ${money(c.valuation)}.${c.offer ? ` ${c.offer.from} has offered ${money(c.offer.amount)} for the company.` : ''}${c.owner ? ` Owned by ${c.owner}.` : ''}`;
}


// World view, pure helpers (no DOM): the place-graph layout, token slots, map fitting, sim time
// labels, feed grouping and filtering, mood colours, skip-ahead tick counts, novelise ranges and
// the "why did they do that" lookup. Deterministic: nothing reads the clock or Math.random.
// Tested by tests/view-world.test.js.

import { DAY_PARTS, NEEDS, SIM_DEFAULTS } from '../data/index.js';

/** Node geometry in world units (the map stage is drawn 1 unit = 1 px at zoom 1). */
export const NODE = Object.freeze({ w: 184, h: 176, thumb: 74, head: 46, token: 30, tokenGap: 6, perRow: 5, pad: 10, gap: 56 });

/** Smaller cards for narrow maps (phones). `unit` scales stored full-size x/y into this geometry. */
export const NODE_COMPACT = Object.freeze({ w: 132, h: 118, thumb: 40, head: 36, token: 26, tokenGap: 4, perRow: 4, pad: 8, gap: 30, unit: 0.68 });

/** Play speeds: real milliseconds between ticks (after the previous tick finished). */
export const SPEEDS = Object.freeze([
  { id: 'slow', label: 'Slow', ms: Math.round((SIM_DEFAULTS.realSecondsPerTick / 0.5) * 1000) },
  { id: 'normal', label: 'Normal', ms: Math.round(SIM_DEFAULTS.realSecondsPerTick * 1000) },
  { id: 'fast', label: 'Fast', ms: Math.round((SIM_DEFAULTS.realSecondsPerTick / 4) * 1000) }
]);

/**
 * Small stable string hash (FNV-1a, 32 bit).
 * @param {string} s
 * @returns {number}
 */
export function hash32(s) {
  let x = 2166136261;
  for (const ch of String(s)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); }
  return x >>> 0;
}

/**
 * Up to two initials for a token ("Ser Ysolde Vane" -> "YV", skipping honorifics).
 * @param {string} name
 * @returns {string}
 */
export function initials(name) {
  const skip = new Set(['ser', 'sir', 'lady', 'lord', 'dame', 'mr', 'mrs', 'ms', 'dr', 'the', 'old', 'father', 'mother', 'sister', 'brother']);
  const words = String(name || '').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !skip.has(w.toLowerCase().replace(/\.$/, '')));
  const use = kept.length ? kept : words;
  if (!use.length) return '?';
  const first = use[0][0];
  const last = use.length > 1 ? use[use.length - 1][0] : (use[0][1] || '');
  return (first + last).toUpperCase();
}

/**
 * A hue offset (degrees) for a character, so tokens can be told apart without raw colours.
 * @param {string} id
 * @returns {number}
 */
export function hueFor(id) {
  return (hash32(id) % 12) * 30;
}

/**
 * Undirected edges from `fields.links` (both ends must exist; duplicates and self links dropped).
 * @param {Array<{ id: string, fields?: { links?: string[] } }>} locs
 * @returns {Array<[string, string]>}
 */
export function graphEdges(locs) {
  const ids = new Set(locs.map((l) => l.id));
  const seen = new Set();
  const out = [];
  for (const l of locs) {
    const links = Array.isArray(l.fields && l.fields.links) ? l.fields.links : [];
    for (const other of links) {
      if (!ids.has(other) || other === l.id) continue;
      const key = l.id < other ? `${l.id}|${other}` : `${other}|${l.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(l.id < other ? [l.id, other] : [other, l.id]);
    }
  }
  return out;
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Deterministic layout for the place graph. Places with stored `fields.x/y` stay where they are;
 * the rest start on a seeded ellipse and are refined by a small force relaxation (springs along
 * links, repulsion between all places, a gentle pull to the centre so unlinked places stay near),
 * then stretched toward the viewport aspect and pushed apart until no two cards overlap.
 * @param {Array<{ id: string, fields?: object }>} locs location entries
 * @param {{ seed?: number, aspect?: number, node?: { w: number, h: number, gap: number }, iterations?: number }} [opts]
 * @returns {Map<string, { x: number, y: number, fixed: boolean }>} card centres in world units
 */
export function layoutGraph(locs, { seed = 1, aspect = 1.5, node = NODE, iterations = 280 } = {}) {
  const out = new Map();
  const n = locs.length;
  if (!n) return out;
  const edges = graphEdges(locs);
  const L = Math.max(node.w, node.h) + node.gap + 70;
  const order = [...locs].sort((a, b) => (hash32(`${seed}:${a.id}`) - hash32(`${seed}:${b.id}`)) || (a.id < b.id ? -1 : 1));
  const pts = order.map((l, i) => {
    const f = l.fields || {};
    if (finite(f.x) && finite(f.y)) return { id: l.id, x: f.x, y: f.y, fixed: true };
    const jitter = ((hash32(`${l.id}:${seed}`) % 1000) / 1000 - 0.5) * 0.5;
    const ang = (2 * Math.PI * i) / n + jitter;
    const r = L * (0.55 + 0.32 * Math.sqrt(n));
    return { id: l.id, x: Math.cos(ang) * r * Math.sqrt(aspect), y: Math.sin(ang) * r / Math.sqrt(aspect), fixed: false };
  });
  const idx = new Map(pts.map((p, i) => [p.id, i]));
  const anyFixed = pts.some((p) => p.fixed);
  const free = pts.filter((p) => !p.fixed);
  if (free.length) {
    for (let it = 0; it < iterations; it++) {
      const temp = L * 0.35 * (1 - it / iterations) + 1.5;
      const dx = new Float64Array(n);
      const dy = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let vx = pts[i].x - pts[j].x;
          let vy = pts[i].y - pts[j].y;
          let d = Math.hypot(vx, vy);
          if (d < 0.01) {
            const a = (hash32(`${pts[i].id}${pts[j].id}`) % 628) / 100;
            vx = Math.cos(a); vy = Math.sin(a); d = 1;
          }
          const f = (L * L) / d;
          dx[i] += (vx / d) * f; dy[i] += (vy / d) * f;
          dx[j] -= (vx / d) * f; dy[j] -= (vy / d) * f;
        }
      }
      for (const [a, b] of edges) {
        const i = idx.get(a);
        const j = idx.get(b);
        const vx = pts[i].x - pts[j].x;
        const vy = pts[i].y - pts[j].y;
        const d = Math.max(0.01, Math.hypot(vx, vy));
        const f = (d * d) / L;
        dx[i] -= (vx / d) * f; dy[i] -= (vy / d) * f;
        dx[j] += (vx / d) * f; dy[j] += (vy / d) * f;
      }
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        if (p.fixed) continue;
        dx[i] -= p.x * 0.9; dy[i] -= p.y * 0.9 * aspect;
        const d = Math.hypot(dx[i], dy[i]);
        if (d > 0) {
          const step = Math.min(d, temp);
          p.x += (dx[i] / d) * step;
          p.y += (dy[i] / d) * step;
        }
      }
    }
    if (!anyFixed && n > 2) stretchToAspect(pts, aspect);
  }
  separate(pts, node);
  if (!anyFixed) {
    const cx = pts.reduce((s, p) => s + p.x, 0) / n;
    const cy = pts.reduce((s, p) => s + p.y, 0) / n;
    for (const p of pts) { p.x -= cx; p.y -= cy; }
  }
  for (const l of locs) {
    const p = pts[idx.get(l.id)];
    out.set(l.id, { x: Math.round(p.x), y: Math.round(p.y), fixed: p.fixed });
  }
  return out;
}

function stretchToAspect(pts, aspect) {
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  const sx = Math.sqrt(pts.reduce((s, p) => s + (p.x - mx) ** 2, 0) / n) || 1;
  const sy = Math.sqrt(pts.reduce((s, p) => s + (p.y - my) ** 2, 0) / n) || 1;
  const want = Math.max(0.6, Math.min(2.4, aspect));
  const k = Math.sqrt(want / (sx / sy));
  const kk = Math.max(0.55, Math.min(1.8, k));
  for (const p of pts) { p.x = mx + (p.x - mx) * kk; p.y = my + (p.y - my) / kk; }
}

/**
 * Push cards apart until no two overlap (with `node.gap` between them). Fixed cards do not move;
 * a pair of fixed cards is left alone. Mutates `pts`.
 * @param {Array<{ x: number, y: number, fixed?: boolean, id?: string }>} pts
 * @param {{ w: number, h: number, gap: number }} node
 */
export function separate(pts, node = NODE) {
  const W = node.w + node.gap;
  const H = node.h + node.gap;
  for (let pass = 0; pass < 200; pass++) {
    let moved = false;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i];
        const b = pts[j];
        if (a.fixed && b.fixed) continue;
        let vx = b.x - a.x;
        let vy = b.y - a.y;
        const ox = W - Math.abs(vx);
        const oy = H - Math.abs(vy);
        if (ox <= 0.5 || oy <= 0.5) continue;
        if (vx === 0 && vy === 0) { vx = (hash32(`${a.id}|${b.id}`) % 2) ? 1 : -1; }
        moved = true;
        const share = a.fixed || b.fixed ? 1 : 0.5;
        if (ox / W < oy / H) {
          const s = Math.sign(vx) || 1;
          if (!a.fixed) a.x -= s * ox * share;
          if (!b.fixed) b.x += s * ox * share;
        } else {
          const s = Math.sign(vy) || 1;
          if (!a.fixed) a.y -= s * oy * share;
          if (!b.fixed) b.y += s * oy * share;
        }
      }
    }
    if (!moved) return;
  }
}

/**
 * Smallest gap between any two card rectangles (negative = overlap). For tests and QA.
 * @param {Map<string, { x: number, y: number }>} pos
 * @param {{ w: number, h: number }} node
 */
export function minCardGap(pos, node = NODE) {
  const list = [...pos.values()];
  let best = Infinity;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const gx = Math.abs(list[i].x - list[j].x) - node.w;
      const gy = Math.abs(list[i].y - list[j].y) - node.h;
      best = Math.min(best, Math.max(gx, gy));
    }
  }
  return best;
}

/**
 * Bounding box of all cards (world units).
 * @param {Map<string, { x: number, y: number }>} pos
 * @param {{ w: number, h: number }} node
 * @returns {{ x0: number, y0: number, x1: number, y1: number }}
 */
export function graphBounds(pos, node = NODE) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of pos.values()) {
    x0 = Math.min(x0, p.x - node.w / 2); x1 = Math.max(x1, p.x + node.w / 2);
    y0 = Math.min(y0, p.y - node.h / 2); y1 = Math.max(y1, p.y + node.h / 2);
  }
  if (!Number.isFinite(x0)) return { x0: -100, y0: -100, x1: 100, y1: 100 };
  return { x0, y0, x1, y1 };
}

/**
 * Pan and zoom that fit `bounds` into a viewport (screen px), clamped to a sane zoom range.
 * `pad` is a number or `{ left, top, right, bottom }` (room kept free for overlays).
 * @returns {{ scale: number, tx: number, ty: number }}
 */
export function fitView(bounds, viewW, viewH, { pad = 32, min = 0.35, max = 1.25 } = {}) {
  const p = typeof pad === 'number' ? { left: pad, top: pad, right: pad, bottom: pad } : { left: 32, top: 32, right: 32, bottom: 32, ...pad };
  const availW = Math.max(40, viewW - p.left - p.right);
  const availH = Math.max(40, viewH - p.top - p.bottom);
  const bw = Math.max(1, bounds.x1 - bounds.x0);
  const bh = Math.max(1, bounds.y1 - bounds.y0);
  const scale = Math.max(min, Math.min(max, Math.min(availW / bw, availH / bh)));
  const tx = p.left + availW / 2 - ((bounds.x0 + bounds.x1) / 2) * scale;
  const ty = p.top + availH / 2 - ((bounds.y0 + bounds.y1) / 2) * scale;
  return { scale: Math.round(scale * 1000) / 1000, tx: Math.round(tx), ty: Math.round(ty) };
}

/**
 * Zoom around a screen point, keeping that point fixed.
 * @returns {{ scale: number, tx: number, ty: number }}
 */
export function zoomAt(view, factor, px, py, { min = 0.25, max = 2.5 } = {}) {
  const scale = Math.max(min, Math.min(max, view.scale * factor));
  const k = scale / view.scale;
  return { scale, tx: px - (px - view.tx) * k, ty: py - (py - view.ty) * k };
}

/**
 * Rows of tokens a card needs for `count` people (at least one, so an empty place keeps its shape).
 * @param {number} count
 * @param {number} [perRow]
 */
export function tokenRows(count, perRow = NODE.perRow) {
  return Math.max(1, Math.ceil(Math.max(0, count) / perRow));
}

/**
 * Token centres relative to the top-centre of a card's people area, centred per row.
 * @param {number} count
 * @param {{ perRow?: number, size?: number, gap?: number }} [opts]
 * @returns {Array<{ dx: number, dy: number }>}
 */
export function tokenSlots(count, { perRow = NODE.perRow, size = NODE.token, gap = NODE.tokenGap } = {}) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, count - row * perRow);
    const col = i % perRow;
    const width = inRow * size + (inRow - 1) * gap;
    out.push({ dx: -width / 2 + size / 2 + col * (size + gap), dy: size / 2 + row * (size + gap) });
  }
  return out;
}

/**
 * Where a token sits on the stage: card centre `p`, slot `slot` (world units, token centre).
 * @param {{ x: number, y: number }} p
 * @param {{ dx: number, dy: number }} slot
 */
export function tokenPoint(p, slot, node = NODE) {
  return { x: p.x + slot.dx, y: p.y - node.h / 2 + node.thumb + node.head + slot.dy };
}

// ---------- time ----------

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Parts of an absolute sim minute.
 * @param {number} t
 * @returns {{ day: number, minute: number, hh: number, mm: number, part: string }}
 */
export function timeParts(t) {
  const v = Math.max(0, Math.floor(Number(t) || 0));
  const day = Math.floor(v / 1440) + 1;
  const minute = v % 1440;
  const part = (DAY_PARTS.find((p) => minute >= p.from && minute < p.to) || DAY_PARTS[0]).id;
  return { day, minute, hh: Math.floor(minute / 60), mm: minute % 60, part };
}

/** "14:30" for an absolute sim minute. */
export function clockLabel(t) {
  const p = timeParts(t);
  return `${pad2(p.hh)}:${pad2(p.mm)}`;
}

/** "Day 2, 14:30" for an absolute sim minute. */
export function stampLabel(t) {
  const p = timeParts(t);
  return `Day ${p.day}, ${pad2(p.hh)}:${pad2(p.mm)}`;
}

/** The sim hour an event belongs to (absolute hours). */
export function hourKey(t) {
  return Math.floor(Math.max(0, Number(t) || 0) / 60);
}

/** "Day 2 · 14:00" for an hour key. */
export function hourLabel(key) {
  const p = timeParts(key * 60);
  return `Day ${p.day} · ${pad2(p.hh)}:00`;
}

// ---------- events ----------

/**
 * A spoken line: `Name: "text"`, `Name to Other: "text"`, optionally followed by `(action)`.
 * @param {string} text
 * @returns {{ speaker: string, to: string, line: string, action: string } | null}
 */
export function parseTalk(text) {
  const m = /^\s*([^:"\n]{1,80}?)(?:\s+to\s+([^:"\n]{1,80}?))?:\s*"([\s\S]*)"\s*(?:\(([^)]*)\))?\s*$/.exec(String(text || ''));
  if (!m) return null;
  return { speaker: m[1].trim(), to: (m[2] || '').trim(), line: m[3].trim(), action: (m[4] || '').trim() };
}

/**
 * Visual kind of an event for the feed: action | move | speech | world | user | thought | reflection | system.
 * A whisper (a user event that plants a thought) shows as `thought`.
 * @param {{ type: string, text?: string }} ev
 */
export function eventKind(ev) {
  const type = ev && ev.type;
  if (type === 'talk') return 'speech';
  if (type === 'user' && /^A thought takes root in /.test(String(ev.text || ''))) return 'thought';
  if (['action', 'move', 'world', 'user', 'reflection', 'system'].includes(type)) return type;
  return 'action';
}

/**
 * Feed filter: events involving a character (actor or target) and/or at a place.
 * World events for everywhere (no place) pass a place filter.
 * @param {object[]} log
 * @param {{ charId?: string|null, locationId?: string|null }} [f]
 */
export function filterEvents(log, { charId = null, locationId = null } = {}) {
  return (Array.isArray(log) ? log : []).filter((e) => matchesFilter(e, { charId, locationId }));
}

/** True when one event passes the feed filter. */
export function matchesFilter(e, { charId = null, locationId = null } = {}) {
  if (charId && e.actorId !== charId && e.targetId !== charId) return false;
  if (locationId && e.locationId !== locationId && !(e.locationId === null && (e.type === 'world' || e.type === 'user'))) return false;
  return true;
}

/**
 * Group events by sim hour; consecutive `talk` events at the same minute and place become one
 * conversation item.
 * @param {object[]} events oldest first
 * @returns {Array<{ key: number, label: string, items: Array<{ kind: 'event', ev: object } | { kind: 'talk', t: number, locationId: string|null, events: object[] }> }>}
 */
export function groupEvents(events) {
  const groups = [];
  for (const ev of events) {
    const key = hourKey(ev.t);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: hourLabel(key), items: [] };
      groups.push(g);
    }
    const last = g.items[g.items.length - 1];
    if (ev.type === 'talk' && last && last.kind === 'talk' && last.t === ev.t && last.locationId === ev.locationId) last.events.push(ev);
    else if (ev.type === 'talk') g.items.push({ kind: 'talk', t: ev.t, locationId: ev.locationId, events: [ev] });
    else g.items.push({ kind: 'event', ev });
  }
  return groups;
}

// ---------- moods, needs ----------

const MOOD_TONES = [
  ['danger', /\b(irritable|angry|furious|rage|hostile|bitter|cruel|vicious|hateful|livid|resentful)\b/],
  ['warn', /\b(restless|wary|hungry|anxious|nervous|afraid|scared|tense|uneasy|suspicious|jealous|guilty|desperate|worried)\b/],
  ['accent', /\b(smitten|aroused|flirt\w*|lustful|infatuated|eager|hungry for|longing|yearning|giddy)\b/],
  ['ok', /\b(content|cheerful|happy|calm|relaxed|pleased|amused|hopeful|warm|playful|proud|satisfied|glad)\b/],
  ['low', /\b(tired|lonely|wistful|sad|melancholy|bored|sleepy|weary|exhausted|gloomy|grieving|numb)\b/],
  ['dim', /\b(focused|thoughtful|determined|curious|pensive|busy)\b/]
];

/**
 * Colour bucket for a mood (the director writes free text): danger | warn | accent | ok | low | dim.
 * @param {string} mood
 */
export function moodTone(mood) {
  const m = String(mood || '').toLowerCase();
  if (!m) return 'dim';
  for (const [tone, re] of MOOD_TONES) if (re.test(m)) return tone;
  return 'dim';
}

/**
 * Meter tone for a need value: needs that should stay high warn when low, and the reverse.
 * @param {string} needId
 * @param {number} value 0..100
 * @returns {'ok'|'warn'|'danger'}
 */
export function needTone(needId, value) {
  const def = NEEDS.find((n) => n.id === needId);
  const v = Number(value) || 0;
  const bad = def && def.good === 'low' ? v : 100 - v;
  return bad >= 80 ? 'danger' : bad >= 60 ? 'warn' : 'ok';
}

// ---------- skipping, ranges, reasons ----------

/**
 * Ticks for a skip: `hour` (one sim hour), `morning` (until the next 07:00), `day` (24 hours).
 * @param {'hour'|'morning'|'day'} kind
 * @param {{ clock: { minute: number }, tickMinutes: number }} sim
 */
export function skipTicks(kind, sim) {
  const step = Math.max(1, Math.floor(Number(sim && sim.tickMinutes) || SIM_DEFAULTS.tickMinutes));
  const minute = ((Number(sim && sim.clock && sim.clock.minute) || 0) % 1440 + 1440) % 1440;
  let minutes = 60;
  if (kind === 'day') minutes = 1440;
  else if (kind === 'morning') {
    const target = 7 * 60;
    minutes = target > minute ? target - minute : 1440 - minute + target;
  }
  return Math.max(1, Math.ceil(minutes / step));
}

/**
 * Time range for novelise: `hour` (last 60 sim minutes), `today` (since 00:00 of the current day),
 * `since` (since `lastT`, else the default), `all` (the engine default: last 40 events).
 * @returns {{ fromT?: number, toT?: number }}
 */
export function noveliseRange(kind, nowT, { lastT = null, fromT = null, toT = null } = {}) {
  const now = Math.max(0, Number(nowT) || 0);
  if (kind === 'hour') return { fromT: Math.max(0, now - 60), toT: now };
  if (kind === 'today') return { fromT: Math.floor(now / 1440) * 1440, toT: now };
  if (kind === 'since' && finite(lastT)) return { fromT: lastT + 1, toT: now };
  if (kind === 'custom' && finite(fromT)) return { fromT, toT: finite(toT) ? toT : now };
  return {};
}

/**
 * Why an agent did something: the director's thought recorded with the event (same minute), any
 * reflection then, the plan slot for that time and the most pressing need now.
 * @param {object} agent
 * @param {{ t: number }} ev
 * @returns {{ thoughts: string[], plan: object|null, pressing: { id: string, name: string, value: number }|null }}
 */
export function reasonsFor(agent, ev) {
  if (!agent || !ev) return { thoughts: [], plan: null, pressing: null };
  const thoughts = (agent.memories || [])
    .filter((m) => m.t === ev.t && (m.kind === 'thought' || m.kind === 'reflection') && !/^A thought takes root/.test(m.text))
    .map((m) => m.text);
  const minute = timeParts(ev.t).minute;
  const plan = (agent.plan || []).find((s) => minute >= s.start && minute < s.end) || null;
  let pressing = null;
  for (const n of NEEDS) {
    const v = Number(agent.needs && agent.needs[n.id]);
    if (!Number.isFinite(v)) continue;
    const bad = n.good === 'low' ? v : 100 - v;
    if (bad >= 55 && (!pressing || bad > pressing.bad)) pressing = { id: n.id, name: n.name, value: Math.round(v), bad };
  }
  if (pressing) delete pressing.bad;
  return { thoughts: [...new Set(thoughts)], plan, pressing };
}

/** "06:00-12:00" for a plan slot (minutes of the day). */
export function slotLabel(slot) {
  const f = (m) => `${pad2(Math.floor((m % 1440) / 60))}:${pad2(m % 60)}`;
  return `${f(slot.start)}-${slot.end >= 1440 ? '24:00' : f(slot.end)}`;
}

/**
 * The day part tint name for the map (night | morning | afternoon | evening | late).
 * @param {number} minute minute of the day
 */
export function tintFor(minute) {
  const m = ((Number(minute) || 0) % 1440 + 1440) % 1440;
  return (DAY_PARTS.find((p) => m >= p.from && m < p.to) || DAY_PARTS[0]).id;
}

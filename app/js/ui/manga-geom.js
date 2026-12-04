// Manga page geometry shared by the on-screen page and the PNG/CBZ export (DOM-free, tested in
// tests/view-manga.test.js). Everything is in page units: a page is PAGE_W wide and PAGE_H tall
// (PAGE_ASPECT from the engine). Panels come from the 6x6 layout grid with gutters; balloons are
// wrapped, auto-sized and shaped here once, then drawn by SVG on screen and by canvas on export
// from the same numbers, so both wrap identically. Importing does nothing.

import { PAGE_ASPECT, GRID, LONG_BUBBLE, placeBubbles } from '../core/manga.js';
import { pickLivingPreset } from '../core/images.js';
// Sources (generate bar) and export file names live in manga-source.js; re-exported here.
export * from './manga-source.js';
import { LIVING_PRESETS } from '../data/index.js';

/** Page width in page units. */
export const PAGE_W = 1000;
/** Page height in page units. */
export const PAGE_H = PAGE_W / PAGE_ASPECT;
/** Outer page margin (white border around the panels). */
export const PAGE_MARGIN = 44;
/** Gutter between side-by-side panels. */
export const GUTTER_X = 14;
/** Gutter between stacked panels (manga gutters are taller than they are wide). */
export const GUTTER_Y = 22;
/** Panel border width. */
export const FRAME_W = 3;
/** Balloon outline width (drawn twice as wide, then half covered by the fill). */
export const BALLOON_STROKE = 2.4;
/** Balloon width cap as a share of the panel width (API-WORLD: about 45%). */
export const BUBBLE_MAX_W = 0.45;
/** Balloon height cap as a share of the panel height. */
export const BUBBLE_MAX_H = 0.62;
/** Sound effects may spread wider than balloons. */
export const SFX_MAX_W = 0.8;
/** Long balloons (engine `long` flag or text over LONG_BUBBLE) start smaller. */
export const LONG_SCALE = 0.86;
/** Distance kept between a balloon and its panel edge. */
export const EDGE = 6;
/** Pull-in of an inset panel from the page edges it would otherwise touch. */
export const INSET_PULL = 26;
/** Horizontal slant of interior vertical edges on `tilt` layouts. */
export const TILT = 14;

/** Balloon kinds in menu order. */
export const BUBBLE_KINDS = ['speech', 'thought', 'caption', 'sfx'];
/** Panel shots the engine normalises to (manga.js keeps its list private). */
export { SHOTS } from '../core/manga.js';
/** Camera motions the engine normalises `panel.motion` to. */
export { MOTIONS as CAMERA_MOTIONS } from '../core/manga.js';

/** Lettering. Families are system fonts only (no web fonts); sizes in page units. */
export const FONTS = {
  speech: { family: '"Comic Sans MS", "Comic Neue", "Chalkboard SE", "Segoe Print", sans-serif', weight: 700, style: 'normal', upper: true, size: 19, min: 9.5, lh: 1.14 },
  thought: { family: '"Comic Sans MS", "Comic Neue", "Chalkboard SE", "Segoe Print", sans-serif', weight: 700, style: 'italic', upper: true, size: 18, min: 9.5, lh: 1.14 },
  caption: { family: 'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif', weight: 400, style: 'italic', upper: false, size: 18, min: 9.5, lh: 1.24 },
  sfx: { family: 'Impact, Haettenschweiler, "Arial Black", "Segoe UI Black", sans-serif', weight: 400, style: 'normal', upper: true, size: 74, min: 26, lh: 0.96 }
};
/** Pencil-sketch placeholder lettering (panels without art). */
export const SKETCH_FONT = { family: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive', weight: 400, style: 'normal' };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => clamp(Number.isFinite(Number(v)) ? Number(v) : 0.5, 0, 1);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const num = (v) => round(v, 2);

/**
 * CSS / canvas font shorthand for a lettering spec at a size in page units (px on a 1000 px page).
 * @param {{ family: string, weight?: number, style?: string }} spec
 * @param {number} size
 * @returns {string}
 */
export function fontString(spec, size) {
  return `${spec.style || 'normal'} ${spec.weight || 400} ${round(size, 3)}px ${spec.family}`;
}

// ------------------------------------------------------------------------------------------
// Panels
// ------------------------------------------------------------------------------------------

/**
 * Layout cells `[colStart, rowStart, colSpan, rowSpan]`, mirrored left-right for right-to-left
 * reading. Reading order stays the array order, so panel 1 lands top-right in RTL.
 * @param {{ panels: number[][] }} layout
 * @param {{ rtl?: boolean }} [opts]
 * @returns {number[][]}
 */
export function layoutCells(layout, { rtl = false } = {}) {
  const cells = (layout && Array.isArray(layout.panels) ? layout.panels : [[1, 1, GRID, GRID]]);
  return cells.map(([c, r, cs, rs]) => (rtl ? [GRID - (c - 1) - cs + 1, r, cs, rs] : [c, r, cs, rs]));
}

/**
 * Panel rectangles in page units: `{ index, x, y, w, h, poly, inset }`. `poly` is the panel
 * outline (four points; slanted on `tilt` layouts), `x/y/w/h` its bounding box. Inset panels
 * (layout.inset, panel 2+) are pulled in from the page edges and drawn over panel 1.
 * @param {{ panels: number[][], tilt?: boolean, inset?: boolean }} layout
 * @param {{ rtl?: boolean }} [opts]
 */
export function panelRects(layout, { rtl = false } = {}) {
  const cellW = (PAGE_W - 2 * PAGE_MARGIN) / GRID;
  const cellH = (PAGE_H - 2 * PAGE_MARGIN) / GRID;
  const tilt = layout && layout.tilt ? (rtl ? -TILT : TILT) : 0;
  return layoutCells(layout, { rtl }).map(([c, r, cs, rs], index) => {
    const endC = c - 1 + cs;
    const endR = r - 1 + rs;
    let x0 = PAGE_MARGIN + (c - 1) * cellW + (c > 1 ? GUTTER_X / 2 : 0);
    let x1 = PAGE_MARGIN + endC * cellW - (endC < GRID ? GUTTER_X / 2 : 0);
    let y0 = PAGE_MARGIN + (r - 1) * cellH + (r > 1 ? GUTTER_Y / 2 : 0);
    let y1 = PAGE_MARGIN + endR * cellH - (endR < GRID ? GUTTER_Y / 2 : 0);
    const inset = !!(layout && layout.inset && index > 0);
    if (inset) {
      if (c === 1) x0 += INSET_PULL;
      if (endC === GRID) x1 -= INSET_PULL;
      if (r === 1) y0 += INSET_PULL;
      if (endR === GRID) y1 -= INSET_PULL;
    }
    // Interior vertical edges lean on tilt layouts; both neighbours of an edge lean the same way.
    const lt = tilt && c > 1 ? tilt : 0;
    const rt = tilt && endC < GRID ? tilt : 0;
    const poly = [[x0 + lt, y0], [x1 + rt, y0], [x1 - rt, y1], [x0 - lt, y1]].map(([x, y]) => [num(x), num(y)]);
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { index, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, poly, inset };
  });
}

/**
 * Panel outline as a CSS `clip-path: polygon()` relative to its own bounding box.
 * @param {{ x: number, y: number, w: number, h: number, poly: number[][] }} rect
 * @returns {string}
 */
export function clipPolygon(rect) {
  return `polygon(${rect.poly.map(([px, py]) => `${round(((px - rect.x) / rect.w) * 100, 3)}% ${round(((py - rect.y) / rect.h) * 100, 3)}%`).join(', ')})`;
}

/**
 * SVG path data for a polygon.
 * @param {number[][]} poly
 * @returns {string}
 */
export function polyPath(poly) {
  return `${poly.map(([x, y], i) => `${i ? 'L' : 'M'}${num(x)} ${num(y)}`).join(' ')} Z`;
}

// ------------------------------------------------------------------------------------------
// Text wrapping
// ------------------------------------------------------------------------------------------

function breakWord(word, maxW, measure) {
  const out = [];
  let cur = '';
  for (const ch of word) {
    if (cur && measure(cur + ch) > maxW) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Greedy word wrap that honours explicit newlines. A word wider than `maxW` is split by
 * characters and reported through `overflow`.
 * @param {string} text
 * @param {number} maxW
 * @param {(s: string) => number} measure width of a string in the current font
 * @returns {{ lines: string[], overflow: boolean }}
 */
export function wrapText(text, maxW, measure) {
  const lines = [];
  let overflow = false;
  for (const para of String(text || '').split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      if (lines.length) lines.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (measure(next) <= maxW) {
        cur = next;
        continue;
      }
      if (cur) lines.push(cur);
      if (measure(w) > maxW) {
        overflow = true;
        const parts = breakWord(w, maxW, measure);
        lines.push(...parts.slice(0, -1));
        cur = parts[parts.length - 1] || '';
      } else cur = w;
    }
    if (cur) lines.push(cur);
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return { lines: lines.length ? lines : [''], overflow };
}

/**
 * Word wrap with even line lengths: the narrowest width that keeps the greedy line count, so a
 * balloon gets a centred block instead of one long line and a stub.
 * @param {string} text
 * @param {number} maxW
 * @param {(s: string) => number} measure
 * @returns {{ lines: string[], overflow: boolean }}
 */
export function balancedWrap(text, maxW, measure) {
  const first = wrapText(text, maxW, measure);
  if (first.lines.length < 2 || first.overflow) return first;
  const n = first.lines.length;
  let lo = Math.max(...String(text).split(/\s+/).filter(Boolean).map(measure));
  let hi = maxW;
  if (lo >= hi) return first;
  let best = first;
  for (let i = 0; i < 14 && hi - lo > 0.5; i++) {
    const mid = (lo + hi) / 2;
    const r = wrapText(text, mid, measure);
    if (r.lines.length <= n && !r.overflow) {
      best = r;
      hi = mid;
    } else lo = mid;
  }
  return best;
}

// ------------------------------------------------------------------------------------------
// Balloons
// ------------------------------------------------------------------------------------------

const PADS = { caption: [0.55, 0.42], speech: [0.72, 0.6], thought: [0.95, 0.85], sfx: [0.14, 0.06] };

/** Captions and sound effects: an evenly wrapped block in a box (or no box). */
function boxShape(kind, text, size, spec, maxW, measure) {
  const font = fontString(spec, size);
  const m = (s) => measure(s, font);
  const lh = size * spec.lh;
  const padX = size * PADS[kind][0];
  const padY = size * PADS[kind][1];
  const { lines, overflow } = balancedWrap(text, Math.max(size * 2.2, maxW - 2 * padX), m);
  const widths = lines.map(m);
  const w = Math.max(0, ...widths) + 2 * padX + (kind === 'sfx' ? size * 0.2 : 0);
  return { font, size, lh, lines, widths, w, h: lines.length * lh + 2 * padY, rx: 0, ry: 0, bump: 0, padX, padY, overflow };
}

/** Line glyph-box half extent from the block centre (uppercase glyphs sit about 0.4 em around the line centre). */
const lineEdge = (i, n, lh, size) => Math.abs(i + 0.5 - n / 2) * lh + size * 0.45;

/** The smallest oval (for this line count) whose interior holds every non-empty line. */
function ovalFromLines(kind, lines, widths, size, lh, padX, padY) {
  const n = lines.length;
  const ry = (n * lh) / 2 + padY;
  let rx = 0;
  widths.forEach((lw, i) => {
    if (!lw) return;
    const k = Math.sqrt(Math.max(0.08, 1 - (lineEdge(i, n, lh, size) / ry) ** 2));
    rx = Math.max(rx, (lw / 2 + padX) / k);
  });
  rx = Math.max(rx, ry * 1.08, size * 1.6);
  const bump = kind === 'thought' ? clamp(size / ((rx + ry) / 2), 0.1, 0.24) : 0;
  return { rx, ry, bump, w: 2 * rx * (1 + bump * 0.6), h: 2 * ry * (1 + bump * 0.6) };
}

/**
 * Speech and thought: lozenge wrapping. Each line gets the width the oval has at its height, so
 * the middle lines run longest and the balloon stays round instead of wide and flat. `share`
 * narrows the widest oval allowed (the caller tries several and keeps the best).
 */
function ovalShape(kind, text, size, spec, maxW, maxH, measure, share) {
  const font = fontString(spec, size);
  const m = (s) => measure(s, font);
  const lh = size * spec.lh;
  const padX = size * PADS[kind][0];
  const padY = size * PADS[kind][1];
  const rxMax = ((maxW / 2) / (kind === 'thought' ? 1.11 : 1)) * share;
  const maxCap = Math.max(size * 1.5, 2 * (rxMax - padX));
  let overflow = false;
  const tokens = [];
  String(text || '').split('\n').forEach((para, pi) => {
    if (pi) tokens.push('\n');
    for (const w of para.split(/\s+/).filter(Boolean)) {
      if (m(w) > maxCap) { overflow = true; tokens.push(...breakWord(w, maxCap, m)); } else tokens.push(w);
    }
  });
  const fill = (caps) => {
    const lines = [];
    let i = 0;
    let cur = '';
    for (const t of tokens) {
      if (t === '\n') {
        lines.push(cur);
        cur = '';
        if (++i >= caps.length) return null;
        continue;
      }
      for (;;) {
        const next = cur ? `${cur} ${t}` : t;
        if (m(next) <= caps[i]) { cur = next; break; }
        lines.push(cur); // a full line, or an edge line too narrow for this word (left empty)
        cur = '';
        if (++i >= caps.length) return null;
      }
    }
    lines.push(cur);
    while (lines.length < caps.length) lines.push('');
    return lines;
  };
  const build = (lines) => {
    const widths = lines.map((l) => (l ? m(l) : 0));
    return { font, size, lh, lines, widths, padX, padY, overflow, ...ovalFromLines(kind, lines, widths, size, lh, padX, padY) };
  };
  if (!tokens.some((t) => t !== '\n')) return build(['']);
  let last = null;
  for (let n = 1; n <= 40; n++) {
    const ry = (n * lh) / 2 + padY;
    const caps = Array.from({ length: n }, (_, i) => 2 * (rxMax * Math.sqrt(Math.max(0, 1 - (lineEdge(i, n, lh, size) / ry) ** 2)) - padX));
    let lines = fill(caps);
    if (!lines) {
      if (2 * ry > maxH) break;
      continue;
    }
    // Spread the text over every line: the smallest uniform scale of the line widths that still fits.
    let lo = 0.3;
    let hi = 1;
    for (let k = 0; k < 10; k++) {
      const mid = (lo + hi) / 2;
      const tryLines = fill(caps.map((c) => c * mid));
      if (tryLines) { lines = tryLines; hi = mid; } else lo = mid;
    }
    const full = build(lines);
    let a = 0;
    let b = lines.length;
    while (a < b && !lines[a]) a++;
    while (b > a && !lines[b - 1]) b--;
    const trimmed = a > 0 || b < lines.length ? build(lines.slice(a, b)) : null;
    last = trimmed && trimmed.w <= full.w + 0.5 ? trimmed : full;
    return last;
  }
  return last || build(tokens.filter((t) => t !== '\n'));
}

function hash(s) {
  let x = 2166136261;
  for (const ch of String(s || '')) {
    x ^= ch.codePointAt(0);
    x = Math.imul(x, 16777619);
  }
  return x >>> 0;
}

function rotatedBox(w, h, deg) {
  const a = (Math.abs(deg) * Math.PI) / 180;
  return { w: w * Math.cos(a) + h * Math.sin(a), h: w * Math.sin(a) + h * Math.cos(a) };
}

/**
 * Keep a balloon box of size w x h (centred at cx, cy) inside its panel.
 * @returns {{ cx: number, cy: number }}
 */
export function clampCentre(rect, w, h, cx, cy) {
  const fit = (c, lo, size, span) => {
    const min = lo + size / 2 + EDGE;
    const max = lo + span - size / 2 - EDGE;
    return min > max ? lo + span / 2 : clamp(c, min, max);
  };
  return { cx: fit(cx, rect.x, w, rect.w), cy: fit(cy, rect.y, h, rect.h) };
}

const ellipsePath = (cx, cy, rx, ry) =>
  `M${num(cx - rx)} ${num(cy)} A${num(rx)} ${num(ry)} 0 1 0 ${num(cx + rx)} ${num(cy)} A${num(rx)} ${num(ry)} 0 1 0 ${num(cx - rx)} ${num(cy)} Z`;

function cloudPath(cx, cy, rx, ry, bump, size, seed) {
  const per = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const n = clamp(Math.round(per / (size * 2.1)), 8, 24);
  const phase = ((seed % 100) / 100) * ((2 * Math.PI) / n);
  const pt = (t, k = 1) => [cx + rx * k * Math.cos(t), cy + ry * k * Math.sin(t)];
  let d = '';
  for (let i = 0; i <= n; i++) {
    const t = phase + (2 * Math.PI * i) / n;
    const [x, y] = pt(t);
    if (i === 0) {
      d = `M${num(x)} ${num(y)}`;
      continue;
    }
    const [qx, qy] = pt(t - Math.PI / n, 1 + bump * 1.15);
    d += ` Q${num(qx)} ${num(qy)} ${num(x)} ${num(y)}`;
  }
  return `${d} Z`;
}

/**
 * Lay out one balloon in page units: font size (shrunk until it fits the caps), wrapped lines,
 * centre (clamped inside the panel), outline paths, text baselines and bounds. The renderer draws
 * every `paths` entry stroked at `stroke * 2`, then every entry filled white (that unions the
 * balloon with its tail), then the lines centred on `cx` at `baselines`.
 * @param {{ id?: string, kind?: string, text?: string, x?: number, y?: number, long?: boolean }} bubble
 * @param {{ x: number, y: number, w: number, h: number }} rect panel rectangle in page units
 * @param {(text: string, font: string) => number} measure text width in page units
 * @returns {object} geometry
 */
export function bubbleLayout(bubble, rect, measure) {
  const b = bubble || {};
  const kind = BUBBLE_KINDS.includes(b.kind) ? b.kind : 'speech';
  const spec = FONTS[kind];
  const raw = String(b.text ?? '').replace(/\r/g, '').trim();
  const text = spec.upper ? raw.toUpperCase() : raw;
  const long = !!b.long || raw.length > LONG_BUBBLE;
  const maxW = rect.w * (kind === 'sfx' ? SFX_MAX_W : BUBBLE_MAX_W);
  const maxH = rect.h * (kind === 'sfx' ? 0.5 : BUBBLE_MAX_H);
  let size = spec.size * (long ? LONG_SCALE : 1);
  // Ovals: try a few widths and keep the best-proportioned balloon that fits; shrink the
  // lettering only when none fits.
  const oval = kind === 'speech' || kind === 'thought';
  const shares = oval ? [1, 0.84, 0.7, 0.58] : [1];
  const fits = (f) => f.w <= maxW + 0.5 && f.h <= maxH + 0.5 && !f.overflow;
  const score = (f) => f.w * f.h * (1 + 0.3 * Math.abs(Math.log((f.w / f.h) / 1.4)));
  let fit = null;
  for (let i = 0; i < 40; i++) {
    const tries = shares.map((k) => (oval ? ovalShape(kind, text, size, spec, maxW, maxH, measure, k) : boxShape(kind, text, size, spec, maxW, measure)));
    const ok = tries.filter(fits).sort((a, b) => score(a) - score(b));
    fit = ok[0] || tries[0];
    if (ok.length || size <= spec.min + 1e-6) break;
    size = Math.max(spec.min, size * 0.92);
  }
  const seed = hash(b.id || text);
  const rotate = kind === 'sfx' ? (seed % 2 ? -8 : 6) : 0;
  const box = rotate ? rotatedBox(fit.w, fit.h, rotate) : { w: fit.w, h: fit.h };
  let { cx, cy } = clampCentre(rect, box.w, box.h, rect.x + clamp01(b.x) * rect.w, rect.y + clamp01(b.y) * rect.h);
  cx = num(cx);
  cy = num(cy);
  const paths = [];
  const extra = [];
  const lean = (cx - rect.x) / rect.w < 0.5 ? -1 : 1;
  if (kind === 'caption') {
    const x = cx - fit.w / 2;
    const y = cy - fit.h / 2;
    paths.push(`M${num(x)} ${num(y)} H${num(x + fit.w)} V${num(y + fit.h)} H${num(x)} Z`);
  } else if (kind === 'speech' || kind === 'thought') {
    const outer = kind === 'thought' ? 1 + fit.bump * 0.6 : 1;
    const below = rect.y + rect.h - EDGE - (cy + fit.ry * outer);
    const above = cy - fit.ry * outer - (rect.y + EDGE);
    const want = Math.min(fit.ry * 0.95, fit.size * 2.3);
    let dir = (cy - rect.y) / rect.h > 0.62 ? -1 : 1;
    let room = dir > 0 ? below : above;
    if (room < fit.size * 0.7) {
      dir = -dir;
      room = dir > 0 ? below : above;
    }
    const len = room >= fit.size * 0.7 ? Math.min(want, room) : 0;
    if (kind === 'speech') {
      paths.push(ellipsePath(cx, cy, fit.rx, fit.ry));
      if (len > 0) {
        const a0 = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        const mid = a0 + (dir > 0 ? -lean : lean) * 0.22;
        const da = clamp((fit.size * 0.95) / fit.rx, 0.12, 0.42);
        const at = (a) => [cx + fit.rx * 0.9 * Math.cos(a), cy + fit.ry * 0.9 * Math.sin(a)];
        const [b1x, b1y] = at(mid - da);
        const [b2x, b2y] = at(mid + da);
        const tx = cx + lean * fit.rx * 0.32;
        const ty = cy + dir * (fit.ry + len);
        const c1 = [(b1x + tx) / 2 - lean * fit.size * 0.35, (b1y + ty) / 2];
        const c2 = [(b2x + tx) / 2 - lean * fit.size * 0.12, (b2y + ty) / 2];
        paths.push(`M${num(b1x)} ${num(b1y)} Q${num(c1[0])} ${num(c1[1])} ${num(tx)} ${num(ty)} Q${num(c2[0])} ${num(c2[1])} ${num(b2x)} ${num(b2y)} Z`);
        extra.push([tx, ty]);
      }
    } else {
      paths.push(cloudPath(cx, cy, fit.rx, fit.ry, fit.bump, fit.size, seed));
      if (len > fit.size * 0.9) {
        const sx = cx + lean * fit.rx * 0.3;
        const sy = cy + dir * fit.ry * outer;
        const radii = [0.42, 0.3, 0.2].map((k) => k * fit.size);
        let off = radii[0] * 1.1;
        radii.forEach((r, i) => {
          const t = Math.min(off, len - r);
          const x = sx + lean * t * 0.45;
          const y = sy + dir * t;
          paths.push(ellipsePath(x, y, r, r));
          extra.push([x - r, y - r], [x + r, y + r]);
          off += r + (radii[i + 1] || 0) + fit.size * 0.18;
        });
      }
    }
  }
  const textH = fit.lines.length * fit.lh;
  const top = cy - textH / 2;
  const baselines = fit.lines.map((_, i) => num(top + i * fit.lh + fit.lh / 2 + fit.size * 0.35));
  const pad = BALLOON_STROKE * 2 + (kind === 'sfx' ? fit.size * 0.14 : 2);
  const xs = [cx - box.w / 2, cx + box.w / 2, ...extra.map((p) => p[0])];
  const ys = [cy - box.h / 2, cy + box.h / 2, ...extra.map((p) => p[1])];
  const bx = Math.min(...xs) - pad;
  const by = Math.min(...ys) - pad;
  return {
    id: b.id || '', kind, text: raw, lines: fit.lines, size: round(fit.size, 3), lh: fit.lh, font: fit.font,
    family: spec.family, weight: spec.weight, style: spec.style,
    cx, cy, w: fit.w, h: fit.h, rx: fit.rx, ry: fit.ry, rotate,
    paths, stroke: kind === 'caption' ? BALLOON_STROKE * 0.85 : BALLOON_STROKE,
    sfxStroke: kind === 'sfx' ? round(fit.size * 0.16, 2) : 0,
    baselines, overflow: fit.overflow, long,
    bounds: { x: num(bx), y: num(by), w: num(Math.max(...xs) + pad - bx), h: num(Math.max(...ys) + pad - by) }
  };
}

/**
 * Panel fractions (0..1, 3 decimals) for a balloon centre in page units, after clamping the
 * balloon inside the panel.
 * @param {object} bubble
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {(text: string, font: string) => number} measure
 * @param {number} cx centre x in page units
 * @param {number} cy centre y in page units
 * @returns {{ x: number, y: number }}
 */
export function bubbleFractions(bubble, rect, measure, cx, cy) {
  const fx = (cx - rect.x) / rect.w;
  const fy = (cy - rect.y) / rect.h;
  const g = bubbleLayout({ ...bubble, x: clamp(fx, 0, 1), y: clamp(fy, 0, 1) }, rect, measure);
  return { x: round(clamp((g.cx - rect.x) / rect.w, 0, 1), 3), y: round(clamp((g.cy - rect.y) / rect.h, 0, 1), 3) };
}

/**
 * Anchor for a new balloon of `kind` added to a panel, chosen by the engine's placement rules
 * without moving the balloons already there (placement runs on a copy).
 * @param {object} panel
 * @param {string} kind
 * @returns {{ x: number, y: number }}
 */
export function anchorForNew(panel, kind) {
  const copy = { bubbles: [...(panel && Array.isArray(panel.bubbles) ? panel.bubbles : []).map((b) => ({ kind: b.kind })), { kind }] };
  placeBubbles(copy);
  const last = copy.bubbles[copy.bubbles.length - 1];
  return { x: last.x, y: last.y };
}

// ------------------------------------------------------------------------------------------
// Living panels
// ------------------------------------------------------------------------------------------

/**
 * Living preset for a panel. `panel.motion` may be a living preset id (chosen in the script
 * editor); otherwise the engine's camera motion tunes the preset picked from the visual text.
 * @param {{ motion?: string, visual?: string }} panel
 * @param {object[]} [presets] LIVING_PRESETS-shaped list
 * @returns {string|object} preset id or object preset
 */
export function panelLivingPreset(panel, presets = LIVING_PRESETS) {
  const motion = String((panel && panel.motion) || '').trim();
  if (motion && presets.some((p) => p.id === motion)) return motion;
  const baseId = pickLivingPreset((panel && panel.visual) || '');
  const base = presets.find((p) => p.id === baseId) || presets.find((p) => p.id === 'gentle') || {};
  const tune = {
    'zoom-in': { zoom: Math.max(base.zoom || 0, 0.12) },
    'pan-left': { depth: Math.max(base.depth || 0, 0.6) },
    'pan-right': { depth: Math.max(base.depth || 0, 0.6) },
    drift: { depth: Math.max(base.depth || 0, 0.5), sway: Math.max(base.sway || 0, 0.3) },
    shake: { flicker: Math.max(base.flicker || 0, 0.45), sway: Math.max(base.sway || 0, 0.55), breathe: Math.max(base.breathe || 0, 0.4) }
  }[motion];
  return tune ? { ...base, ...tune, id: `${base.id || 'gentle'}-${motion}` } : (base.id || 'gentle');
}

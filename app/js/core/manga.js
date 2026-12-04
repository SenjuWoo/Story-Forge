// Manga pages (SPEC 6.10): a model-directed page validated against the layouts, panel-count
// fitting, bubble kinds and placement, and per-panel image requests sized to the grid.

import { newMangaPage } from './schema.js';
import { truncateToTokens } from './util.js';
import { MANGA_LAYOUTS, IMAGE_FRAMES } from '../data/visuals.js';
import { namedIn, resolveEntry, normalizeName, clip, firstSentences } from './sim-names.js';
import { artStyleFor, characterVisual, locationVisual, seedFor, styleParts, composePrompt, mergeTags, subjectsBy } from './images-prompts.js';

/** Page width / height the 6x6 layout grid is drawn on (B5-like portrait). Renderers should match. */
export const PAGE_ASPECT = 0.7;
/** Grid size of MANGA_LAYOUTS. */
export const GRID = 6;
/** Bubble text longer than this is flagged `long: true` (never cut). */
export const LONG_BUBBLE = 140;
/** Minimum distance between two bubble anchors, in at least one axis. */
export const BUBBLE_GAP = 0.18;

/** Shot names a panel may carry. */
export const SHOTS = ['establishing', 'wide', 'medium', 'close-up', 'insert', 'reaction'];
/** Camera motions a panel may carry. */
export const MOTIONS = ['none', 'zoom-in', 'pan-left', 'pan-right', 'shake', 'drift'];
const DEFAULT_FOR_COUNT = { 1: 'splash', 2: 'two-tier', 3: 'three-tier', 4: 'four-grid', 5: 'action-five', 6: 'six-grid' };

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : v === null || v === undefined || typeof v === 'object' ? '' : String(v));

/**
 * Layout by id (also tolerates the display name or a slug), or null.
 * @param {string} id
 */
export function layoutById(id) {
  const q = normalizeName(id).replace(/\s+/g, '-');
  if (!q) return null;
  return MANGA_LAYOUTS.find((l) => l.id === q) || MANGA_LAYOUTS.find((l) => normalizeName(l.name).replace(/\s+/g, '-') === q)
    || MANGA_LAYOUTS.find((l) => q.includes(l.id)) || null;
}

/**
 * Best layout for a panel count: the usual layout for 1..6 panels; more than 6 -> six-grid;
 * 0 or less -> splash.
 * @param {number} n
 */
export function layoutForCount(n) {
  const k = Math.max(1, Math.min(6, Math.floor(Number(n) || 1)));
  return layoutById(DEFAULT_FOR_COUNT[k]) || MANGA_LAYOUTS[0];
}

function normShot(s) {
  const t = str(s).toLowerCase();
  if (/close/.test(t)) return 'close-up';
  return SHOTS.find((x) => t.includes(x)) || (/estab/.test(t) ? 'establishing' : t.includes('long') ? 'wide' : 'medium');
}

function normMotion(m) {
  const t = str(m).toLowerCase().trim();
  if (MOTIONS.includes(t)) return t;
  if (/zoom|push/.test(t)) return 'zoom-in';
  if (/left/.test(t)) return 'pan-left';
  if (/right|pan/.test(t)) return 'pan-right';
  if (/shake|impact|tremble/.test(t)) return 'shake';
  if (/drift|float|slow/.test(t)) return 'drift';
  return 'none';
}

/** Normalise a bubble kind: speech | thought | caption | sfx. */
export function normBubbleKind(kind, speaker) {
  const t = str(kind).toLowerCase().trim();
  if (['speech', 'thought', 'caption', 'sfx'].includes(t)) return t;
  if (/sfx|sound|onomat|effect|fx/.test(t)) return 'sfx';
  if (/thought|think|monolog|inner/.test(t)) return 'thought';
  if (/caption|narrat|box|text|title/.test(t)) return 'caption';
  if (/speech|say|talk|dialog|shout|whisper|yell|balloon/.test(t)) return 'speech';
  return str(speaker).trim() ? 'speech' : 'caption';
}

function near(a, b) {
  return Math.abs(a.x - b.x) < BUBBLE_GAP - 1e-9 && Math.abs(a.y - b.y) < BUBBLE_GAP - 1e-9;
}

const GRID_STEPS = [0.1, 0.28, 0.46, 0.64, 0.82];

function placeOne(placed, pref) {
  if (!placed.some((p) => near(p, pref))) return pref;
  const cells = [];
  for (const y of GRID_STEPS) for (const x of GRID_STEPS) cells.push({ x, y });
  cells.sort((a, b) => Math.hypot(a.x - pref.x, a.y - pref.y) - Math.hypot(b.x - pref.x, b.y - pref.y));
  return cells.find((c) => !placed.some((p) => near(p, c))) || pref;
}

/**
 * Give every bubble an anchor (x, y) in 0..1 panel coordinates (the bubble's centre). Speech and
 * thought alternate left/right from the top in reading order; captions sit top-left, then
 * bottom-left; sfx sit lower-centre with a slight alternating offset. No two anchors are closer
 * than BUBBLE_GAP in both axes (up to 25 bubbles). Mutates and returns the panel.
 * @param {object} panel
 */
export function placeBubbles(panel) {
  if (!panel || typeof panel !== 'object') return panel;
  const bubbles = arr(panel.bubbles).filter((b) => b && typeof b === 'object');
  const placed = [];
  let side = 0;
  let row = 0;
  let caps = 0;
  let fx = 0;
  const hasTopCaption = bubbles.some((b) => b.kind === 'caption');
  for (const b of bubbles) {
    let pref;
    if (b.kind === 'caption') {
      pref = caps === 0 ? { x: 0.2, y: 0.08 } : caps === 1 ? { x: 0.2, y: 0.92 } : { x: 0.2, y: Math.min(0.92, 0.08 + caps * 0.2) };
      caps++;
    } else if (b.kind === 'sfx') {
      pref = { x: 0.5 + (fx % 2 === 0 ? 0.06 : -0.06), y: Math.max(0.5, 0.74 - Math.floor(fx / 2) * 0.2) };
      fx++;
    } else {
      const top = hasTopCaption ? 0.3 : 0.14;
      pref = { x: side % 2 === 0 ? 0.28 : 0.72, y: Math.min(0.9, top + row * 0.2) };
      side++;
      row++;
    }
    const at = placeOne(placed, pref);
    b.x = Math.round(at.x * 1000) / 1000;
    b.y = Math.round(at.y * 1000) / 1000;
    placed.push({ x: b.x, y: b.y });
  }
  return panel;
}

function cleanBubble(chars, b) {
  const text = str(b && (b.text || b.line)).trim().replace(/^["“]+|["”]+$/g, '').trim();
  if (!text) return null;
  const sp = str(b.speaker || b.name).trim();
  const who = sp ? resolveEntry(chars, sp) : null;
  const kind = normBubbleKind(b.kind || b.type, sp);
  const out = { kind, speaker: kind === 'caption' || kind === 'sfx' ? '' : who ? who.name : clip(sp, 40), text };
  if (text.length > LONG_BUBBLE) out.long = true;
  return out;
}

function establishing(project, sourceText) {
  const locs = arr(project && project.codex).filter((e) => e && e.type === 'location');
  const loc = namedIn(locs, sourceText)[0];
  const visual = loc ? locationVisual(loc) : clip(firstSentences(sourceText, 1), 200) || 'quiet establishing view of the setting';
  return { shot: 'establishing', visual: `${visual}, no people, quiet moment`, motion: 'drift', bubbles: [] };
}

/**
 * Fit raw panels to a layout's panel count: surplus panels' bubbles merge into the last kept
 * panel; missing panels are padded with a quiet establishing panel from the source. Exported for tests.
 */
export function fitPanels(project, layout, panels, sourceText = '') {
  const n = layout.panels.length;
  const out = panels.slice(0, n);
  if (panels.length > n && out.length) {
    const last = out[out.length - 1];
    for (const extra of panels.slice(n)) last.bubbles.push(...extra.bubbles);
  }
  while (out.length < n) out.push(establishing(project, sourceText));
  return out;
}

/**
 * Normalise a raw manga.page value into a MangaPage (layout validated, panels fitted, bubbles
 * cleaned and placed). Exported for tests and for imports.
 */
export function normalizePage(project, raw, { sourceText = '' } = {}) {
  const v = raw && typeof raw === 'object' ? raw : {};
  const chars = arr(project && project.codex).filter((e) => e && e.type === 'character');
  const rawPanels = arr(v.panels).filter((p) => p && typeof p === 'object').map((p) => ({
    shot: normShot(p.shot), visual: clip(str(p.visual || p.description).trim(), 600), motion: normMotion(p.motion),
    bubbles: arr(p.bubbles || p.dialogue).map((b) => cleanBubble(chars, b)).filter(Boolean)
  })).filter((p) => p.visual || p.bubbles.length);
  const layout = layoutById(v.layout) || layoutForCount(rawPanels.length);
  const panels = fitPanels(project, layout, rawPanels, sourceText);
  for (const p of panels) if (!p.visual) p.visual = establishing(project, sourceText).visual;
  const page = newMangaPage({ title: clip(str(v.title).trim(), 120), layout: layout.id, panels });
  if (str(v.purpose).trim()) page.purpose = clip(str(v.purpose).trim(), 200);
  for (const p of page.panels) placeBubbles(p);
  return page;
}

/**
 * Generate a page with the manga.page task and append it to project.manga.pages.
 * @param {object} ctx
 * @param {object} project
 * @param {{ sourceText?: string, direction?: string, artStyleId?: string, signal?: AbortSignal }} [opts]
 * @returns {Promise<object>} MangaPage
 */
export async function generatePage(ctx, project, { sourceText = '', direction = '', artStyleId, signal } = {}) {
  const presets = ctx && ctx.presets;
  const style = artStyleFor(presets, project, artStyleId);
  const chars = arr(project && project.codex).filter((e) => e && e.type === 'character' && e.enabled !== false);
  const named = namedIn(chars, sourceText);
  const extra = project && project.manga && str(project.manga.style).trim();
  const vars = {
    source: sourceText ? truncateToTokens(String(sourceText).trim(), 1500, { from: 'end' }) : '',
    direction: direction ? `Direction: ${String(direction).trim()}` : '',
    layouts: MANGA_LAYOUTS.map((l) => `${l.id} (${l.panels.length} panel${l.panels.length > 1 ? 's' : ''}, ${l.use})`).join('; '),
    castVisuals: named.map((c) => `${c.name}: ${characterVisual(c)}`).join('\n') || '(none named)',
    style: `${style.name}: ${style.prompt}${extra ? `; ${extra}` : ''}`
  };
  const res = await ctx.run('manga.page', { project, vars, signal, tail: sourceText || undefined });
  const page = normalizePage(project, res && res.value, { sourceText });
  page.artStyleId = style.id;
  if (!project.manga || typeof project.manga !== 'object') project.manga = { pages: [], style: '' };
  if (!Array.isArray(project.manga.pages)) project.manga.pages = [];
  project.manga.pages.push(page);
  return page;
}

function sizeFor(layout, index) {
  const cell = layout && layout.panels[index];
  if (!cell) return { width: IMAGE_FRAMES.panel.width, height: IMAGE_FRAMES.panel.height };
  const aspect = (cell[2] / cell[3]) * PAGE_ASPECT; // width / height of the panel on the page
  const long = 1024;
  const short = (v) => Math.max(256, Math.round(v / 64) * 64);
  return aspect >= 1 ? { width: long, height: Math.min(long, short(long / aspect)) } : { width: Math.min(long, short(long * aspect)), height: long };
}

/**
 * Image request for one panel: panel visual + the visual line of every character named in the
 * visual or the bubbles + the look of the place the panel or its page names + art style + panel
 * frame, with a negative that asks for one picture (no grid, no lettering). Size follows the
 * panel's grid cell on a PAGE_ASPECT page (long side 1024, multiples of 64); seed stable per page
 * and panel.
 * @returns {{ prompt, parts, dialect, negative, width, height, seed }}
 */
export function panelImageRequest(project, presets, page, panel, { artStyleId, dialect = 'natural', outfits = null } = {}) {
  const explicit = artStyleId || (page && page.artStyleId);
  const style = artStyleFor(presets, project, explicit);
  const codex = arr(project && project.codex);
  const chars = codex.filter((e) => e && e.type === 'character');
  const locs = codex.filter((e) => e && e.type === 'location');
  const visual = str(panel && panel.visual).trim();
  const scan = [visual, ...arr(panel && panel.bubbles).flatMap((b) => [b.speaker, b.text])].filter(Boolean).join(' \n ');
  const cast = namedIn(chars, scan);
  // The place: the one this panel names, else the one the page names (a page is one scene).
  const pageText = [page && page.title, ...arr(page && page.panels).map((pn) => pn && pn.visual)].filter(Boolean).join(' \n ');
  const where = namedIn(locs, visual)[0] || namedIn(locs, pageText)[0] || null;
  const place = where ? locationVisual(where).split(',').slice(0, 5).map((t) => t.trim()).filter(Boolean).join(', ') : '';
  const layout = layoutById(page && page.layout) || layoutForCount(arr(page && page.panels).length);
  const index = Math.max(0, arr(page && page.panels).indexOf(panel));
  const fr = IMAGE_FRAMES.panel;
  // Outfits chosen for the page (or passed in) dress the cast the same way in every panel.
  const by = subjectsBy(cast, { outfits: outfits || (page && page.outfits) || null });
  const parts = {
    moment: visual, subjects: by[dialect === 'tags' ? 'tags' : 'natural'], subjectsBy: by, place,
    framing: fr.prompt, framingTags: fr.tags || fr.prompt, ...styleParts(project, style, explicit)
  };
  return {
    prompt: composePrompt(parts, dialect), parts, dialect, negative: mergeTags(style.negative || '', fr.negative || ''),
    ...sizeFor(layout, index), seed: seedFor(`${page && page.id}:${(panel && panel.id) || index}`)
  };
}

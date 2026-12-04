// Manga export renderer: draws a page onto a canvas from the same geometry the screen uses
// (manga-geom.js): white page, gutters, panel art cover-fit inside each panel outline, pencil
// sketch placeholders for panels without art, frames, balloons and lettering wrapped exactly as on
// screen. Also the shared text measurer and the CBZ builder. No downloads happen here, so the
// self-test can call every function. Importing does nothing.

import {
  PAGE_W, PAGE_H, FRAME_W, SKETCH_FONT, panelRects, bubbleLayout, fontString, wrapText, pageEntryName, comicInfoXml
} from './manga-geom.js';
import { layoutById, layoutForCount } from '../core/manga.js';
import { makeCbz } from '../core/exporters.js';
import { dataUrlToBytes } from '../core/images.js';

/** Export width of a page in pixels. */
export const EXPORT_WIDTH = 1400;

const INK = '#111111';
const PAPER = '#ffffff';
const SKETCH_PAPER = '#f1efea';

let measureCtx = null;
const widthCache = new Map();

/**
 * Text measurer shared by the page and the export: `(text, font) => width` in page units, via a
 * canvas 2D context (fonts are system fonts, so nothing needs to load). Cached.
 * @returns {(text: string, font: string) => number}
 */
export function createMeasure() {
  return (text, font) => {
    const key = `${font}\u0000${text}`;
    const hit = widthCache.get(key);
    if (hit !== undefined) return hit;
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = font;
    const w = measureCtx.measureText(String(text)).width;
    if (widthCache.size > 4000) widthCache.clear();
    widthCache.set(key, w);
    return w;
  };
}

/**
 * The layout object of a page (unknown ids fall back to the usual layout for its panel count).
 * @param {{ layout?: string, panels?: object[] }} page
 */
export function pageLayout(page) {
  return layoutById(page && page.layout) || layoutForCount(((page && page.panels) || []).length);
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function tracePoly(ctx, poly) {
  ctx.beginPath();
  poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function drawCover(ctx, img, rect) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const s = Math.max(rect.w / iw, rect.h / ih);
  const w = iw * s;
  const h = ih * s;
  ctx.drawImage(img, rect.x + (rect.w - w) / 2, rect.y + (rect.h - h) / 2, w, h);
}

/** Pencil-sketch placeholder: pale paper, light hatching, the shot and the visual in graphite. */
function drawSketch(ctx, panel, rect, measure) {
  ctx.fillStyle = SKETCH_PAPER;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = 'rgba(40, 38, 34, 0.07)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let d = -rect.h; d < rect.w; d += 13) {
    ctx.moveTo(rect.x + d, rect.y + rect.h);
    ctx.lineTo(rect.x + d + rect.h, rect.y);
  }
  ctx.stroke();
  // Same layout as the on-screen .manga-sketch: notes anchored to the bottom of the panel so a
  // caption or balloon near the top stays readable.
  const padX = Math.min(26, rect.w * 0.08);
  const padY = Math.min(24, rect.h * 0.08);
  const shot = String((panel && panel.shot) || '').toUpperCase();
  const shotSize = 15;
  const size = 22;
  const lh = size * 1.4;
  const font = fontString(SKETCH_FONT, size);
  const { lines } = wrapText(String((panel && panel.visual) || ''), rect.w - padX * 2, (s) => measure(s, font));
  const shotRoom = shot ? shotSize + 9 : 0;
  const room = Math.max(0, Math.min(6, Math.floor((rect.h - padY * 2 - shotRoom) / lh)));
  const shown = lines.slice(0, room);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const bottom = rect.y + rect.h - padY;
  let y = bottom - shown.length * lh - shotRoom;
  if (shot) {
    ctx.font = `normal 600 ${shotSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = '#8c887f';
    ctx.fillText(shot, rect.x + padX, y + shotSize);
    y += shotRoom;
  }
  ctx.font = font;
  ctx.fillStyle = '#6f6b63';
  shown.forEach((line, i) => {
    const text = i === shown.length - 1 && lines.length > shown.length ? `${line.replace(/\s+\S*$/, '')}...` : line;
    ctx.fillText(text, rect.x + padX, y + i * lh + size);
  });
}

/**
 * Draw one balloon from its geometry: outlines stroked double width, then filled white (unions
 * the balloon and its tail), then the lettering. Sound effects: white outline, black fill, tilted.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} g bubbleLayout() result
 */
export function drawBubble(ctx, g) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (g.kind === 'sfx') {
    ctx.translate(g.cx, g.cy);
    ctx.rotate((g.rotate * Math.PI) / 180);
    ctx.translate(-g.cx, -g.cy);
    ctx.font = g.font;
    ctx.lineWidth = g.sfxStroke * 2;
    ctx.strokeStyle = PAPER;
    g.lines.forEach((l, i) => ctx.strokeText(l, g.cx, g.baselines[i]));
    ctx.fillStyle = INK;
    g.lines.forEach((l, i) => ctx.fillText(l, g.cx, g.baselines[i]));
  } else {
    const paths = g.paths.map((d) => new Path2D(d));
    ctx.lineWidth = g.stroke * 2;
    ctx.strokeStyle = INK;
    paths.forEach((p) => ctx.stroke(p));
    ctx.fillStyle = PAPER;
    paths.forEach((p) => ctx.fill(p));
    ctx.font = g.font;
    ctx.fillStyle = INK;
    g.lines.forEach((l, i) => ctx.fillText(l, g.cx, g.baselines[i]));
  }
  ctx.restore();
}

/**
 * Render a page to a new canvas (default 1400 px wide, PAGE_ASPECT tall).
 * @param {object} app
 * @param {object} project
 * @param {object} page MangaPage
 * @param {{ width?: number, rtl?: boolean, measure?: Function }} [opts]
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function renderPageCanvas(app, project, page, { width = EXPORT_WIDTH, rtl = !!(project && project.settings && project.settings.mangaRtl), measure = createMeasure() } = {}) {
  const scale = width / PAGE_W;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(PAGE_H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  const rects = panelRects(pageLayout(page), { rtl });
  const panels = (page && page.panels) || [];
  const images = await Promise.all(rects.map(async (_, i) => {
    const id = panels[i] && panels[i].assetId;
    return id ? loadImage(await app.asset(id)) : null;
  }));
  rects.forEach((rect, i) => {
    const panel = panels[i] || null;
    ctx.save();
    tracePoly(ctx, rect.poly);
    if (rect.inset) {
      ctx.lineWidth = 14;
      ctx.strokeStyle = PAPER;
      ctx.stroke();
    }
    ctx.clip();
    if (images[i]) drawCover(ctx, images[i], rect);
    else drawSketch(ctx, panel, rect, measure);
    ctx.restore();
    tracePoly(ctx, rect.poly);
    ctx.lineWidth = FRAME_W;
    ctx.strokeStyle = INK;
    ctx.lineJoin = 'miter';
    ctx.stroke();
    for (const b of (panel && panel.bubbles) || []) {
      if (!String(b.text || '').trim()) continue;
      drawBubble(ctx, bubbleLayout(b, rect, measure));
    }
  });
  return canvas;
}

/**
 * Render a page to a PNG data URL (no download).
 * @returns {Promise<string>}
 */
export async function renderPagePng(app, project, page, opts = {}) {
  const canvas = await renderPageCanvas(app, project, page, opts);
  return canvas.toDataURL('image/png');
}

/**
 * Build the whole book as CBZ bytes: every page rendered at 1400 px (page-001.png, ...), plus a
 * ComicInfo.xml with the title and the reading direction. Resolves `undefined` when `signal`
 * aborts between pages.
 * @param {object} app
 * @param {object} project
 * @param {{ rtl?: boolean, signal?: AbortSignal, onProgress?: (done: number, total: number) => void }} [opts]
 * @returns {Promise<Uint8Array|undefined>}
 */
export async function buildCbz(app, project, { rtl = !!(project && project.settings && project.settings.mangaRtl), signal, onProgress } = {}) {
  const pages = (project && project.manga && project.manga.pages) || [];
  const measure = createMeasure();
  const files = [];
  for (let i = 0; i < pages.length; i++) {
    if (signal && signal.aborted) return undefined;
    if (onProgress) onProgress(i, pages.length);
    const url = await renderPagePng(app, project, pages[i], { rtl, measure });
    files.push({ name: pageEntryName(i), bytes: dataUrlToBytes(url) });
  }
  if (onProgress) onProgress(pages.length, pages.length);
  files.push({ name: 'ComicInfo.xml', bytes: comicInfoXml(project, pages.length, rtl) });
  return makeCbz(files);
}

// The lettered manga page on screen: panels from the layout grid (art, or a pencil sketch of the
// shot and visual), living panels on hover or focus (one LivingFrame per page at most), frames,
// and balloons drawn as SVG from manga-geom.js. Balloons drag with the pointer (clamped inside the
// panel, saved on drop), move with the arrow keys, edit in place on double-click / Enter, and
// carry a small handle for kind and delete. Importing does nothing.

import { h, IconButton, Menu, toast, onCleanup } from './kit.js';
import { LivingFrame } from './media.js';
import {
  PAGE_W, PAGE_H, FRAME_W, FONTS, BUBBLE_KINDS, panelRects, clipPolygon, polyPath, bubbleLayout, bubbleFractions, panelLivingPreset
} from './manga-geom.js';
import { LONG_BUBBLE } from '../core/manga.js';
import { createMeasure, pageLayout } from './manga-render.js';

const SVG = 'http://www.w3.org/2000/svg';
const KIND_LABELS = { speech: 'Speech balloon', thought: 'Thought balloon', caption: 'Caption box', sfx: 'Sound effect' };
const pct = (v, of) => `${(v / of) * 100}%`;

/** True when living panels may move (setting on, no reduced motion). */
export function livingAllowed(app) {
  const ui = app.settings.ui || {};
  if (ui.livingImages === false || ui.reduceMotion) return false;
  return !(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Set a balloon's text (trimmed) and keep the engine's `long` flag in step.
 * @param {object} bubble
 * @param {string} text
 */
export function setBubbleText(bubble, text) {
  bubble.text = String(text || '').trim();
  if (bubble.text.length > LONG_BUBBLE) bubble.long = true;
  else delete bubble.long;
}

/**
 * Move a balloon so its centre sits at panel fractions (x, y), clamped so the whole balloon stays
 * inside the panel. Saves the project. Returns the stored fractions.
 * @param {object} app
 * @param {object} project
 * @param {object} page
 * @param {object} panel
 * @param {object} bubble
 * @param {number} x 0..1 of the panel width
 * @param {number} y 0..1 of the panel height
 * @param {{ measure?: Function }} [opts]
 * @returns {{ x: number, y: number }}
 */
export function moveBubble(app, project, page, panel, bubble, x, y, { measure = createMeasure() } = {}) {
  const index = page.panels.indexOf(panel);
  const rect = panelRects(pageLayout(page), { rtl: !!project.settings.mangaRtl })[Math.max(0, index)];
  const f = bubbleFractions(bubble, rect, measure, rect.x + x * rect.w, rect.y + y * rect.h);
  bubble.x = f.x;
  bubble.y = f.y;
  app.saveProject();
  return f;
}

/**
 * SVG for one balloon from its geometry (viewBox = its bounds in page units).
 * @param {object} g bubbleLayout() result
 * @returns {SVGSVGElement}
 */
export function bubbleSvg(g) {
  const s = (tag, attrs, ...kids) => h(tag, { ns: SVG, ...attrs }, ...kids);
  const text = (extra) => g.lines.map((line, i) => s('text', {
    x: g.cx, y: g.baselines[i], 'text-anchor': 'middle', 'font-family': g.family, 'font-size': g.size,
    'font-weight': g.weight, 'font-style': g.style, ...extra
  }, line));
  const b = g.bounds;
  const body = g.kind === 'sfx'
    ? [s('g', { transform: `rotate(${g.rotate} ${g.cx} ${g.cy})` },
      text({ fill: '#111', stroke: '#fff', 'stroke-width': g.sfxStroke * 2, 'stroke-linejoin': 'round', 'paint-order': 'stroke' }))]
    : [
      s('g', { fill: 'none', stroke: '#111', 'stroke-width': g.stroke * 2, 'stroke-linejoin': 'round' }, g.paths.map((d) => s('path', { d }))),
      s('g', { fill: '#fff' }, g.paths.map((d) => s('path', { d }))),
      s('g', { fill: '#111' }, text({}))
    ];
  return s('svg', { class: 'manga-bubble-art', viewBox: `${b.x} ${b.y} ${b.w} ${b.h}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' }, ...body);
}

/**
 * The page element.
 * @param {object} app
 * @param {{ project: object, page: object, interactive?: boolean, measure?: Function,
 *   busy?: Set<string>, onChange?: () => void, panelMenu?: (anchor: HTMLElement, panel: object, index: number) => void,
 *   onEditEnd?: () => void }} opts  onEditEnd runs after every in-place edit (changed or not)
 * @returns {{ el: HTMLElement, edit(bubbleId: string): boolean, isEditing(): boolean, destroy(): void }}
 */
export function MangaPageView(app, { project, page, interactive = true, measure = createMeasure(), busy = new Set(), onChange = () => {}, onEditEnd = () => {}, panelMenu } = {}) {
  const rtl = !!(project.settings && project.settings.mangaRtl);
  const layout = pageLayout(page);
  const rects = panelRects(layout, { rtl });
  const panels = page.panels || [];
  let live = null;
  let liveTimer = 0;
  let editing = null;
  const save = () => app.saveProject();
  const changed = () => { save(); onChange(); };

  const stopLive = () => {
    clearTimeout(liveTimer);
    if (live) {
      live.frame.destroy();
      live.box.classList.remove('is-living');
      live = null;
    }
  };
  const startLive = (box, panel) => {
    if (!interactive || !panel.assetId || !livingAllowed(app)) return;
    if (live && live.box === box) return;
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      stopLive();
      const frame = LivingFrame(app, { assetId: panel.assetId, preset: panelPreset(app, panel), interactive: true, living: true, label: panel.visual, class: 'manga-live' });
      box.appendChild(frame.el);
      box.classList.add('is-living');
      live = { box, frame };
    }, 120);
  };

  const pageEl = h('div.manga-page', {
    class: { 'is-mini': !interactive, 'is-rtl': rtl },
    dataset: { pageId: page.id, layout: layout.id },
    style: { '--page-ratio': `${PAGE_W} / ${PAGE_H}` },
    role: interactive ? 'region' : null,
    'aria-label': interactive ? `Page: ${page.title || 'untitled'}` : null,
    'aria-hidden': interactive ? null : 'true'
  });

  const frameSvg = (rect, halo) => h('svg', {
    class: halo ? 'manga-frame manga-frame--halo' : 'manga-frame', viewBox: `0 0 ${PAGE_W} ${PAGE_H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false'
  }, h('path', { ns: SVG, d: polyPath(rect.poly), fill: 'none', stroke: halo ? '#fff' : '#111', 'stroke-width': halo ? 14 : FRAME_W, 'stroke-linejoin': 'miter' }));

  rects.forEach((rect, index) => {
    const panel = panels[index] || { id: `empty-${index}`, shot: '', visual: '', bubbles: [] };
    const box = h('div.manga-panel', {
      class: { 'is-busy': busy.has(panel.id), 'has-art': !!panel.assetId },
      dataset: { panelId: panel.id, index: String(index) },
      style: { left: pct(rect.x, PAGE_W), top: pct(rect.y, PAGE_H), width: pct(rect.w, PAGE_W), height: pct(rect.h, PAGE_H), clipPath: clipPolygon(rect) },
      tabindex: interactive ? '0' : null,
      'aria-label': interactive ? `Panel ${index + 1}${panel.shot ? `, ${panel.shot}` : ''}${panel.visual ? `: ${panel.visual}` : ''}` : null,
      onPointerenter: () => startLive(box, panel),
      onPointerleave: () => { if (!box.contains(document.activeElement)) stopLive(); },
      onFocus: () => startLive(box, panel),
      onBlur: (e) => { if (!box.contains(e.relatedTarget)) stopLive(); }
    });
    if (panel.assetId) {
      const img = h('img.manga-art', { alt: '', draggable: 'false', decoding: 'async', loading: interactive ? null : 'lazy' });
      box.appendChild(img);
      app.asset(panel.assetId).then((url) => { if (url) img.src = url; else box.classList.remove('has-art'); });
    } else {
      box.appendChild(h('div.manga-sketch', null,
        panel.shot ? h('span.manga-sketch-shot', null, panel.shot) : null,
        h('p.manga-sketch-visual', null, panel.visual || '')));
    }
    if (busy.has(panel.id)) box.appendChild(h('div.manga-panel-busy', null, h('span.manga-panel-busy-dot'), 'Painting'));

    const layer = h('div.manga-layer', { style: { zIndex: String(index + 1) } });
    if (rect.inset) layer.appendChild(frameSvg(rect, true));
    layer.appendChild(box);
    layer.appendChild(frameSvg(rect, false));
    for (const bubble of panel.bubbles || []) {
      if (!interactive && !String(bubble.text || '').trim()) continue;
      layer.appendChild(bubbleEl(panel, bubble, rect));
    }
    if (interactive) {
      layer.appendChild(h('div.manga-panel-tools', {
        style: { left: pct(rect.x, PAGE_W), top: pct(rect.y, PAGE_H), width: pct(rect.w, PAGE_W) }
      },
      h('span.manga-panel-num', { 'aria-hidden': 'true' }, String(index + 1)),
      panelMenu && panels[index] ? IconButton({
        icon: 'more', title: `Panel ${index + 1} actions`, size: 'sm', tipPos: 'left', class: 'manga-panel-menu',
        onClick: (e) => panelMenu(e.currentTarget, panel, index)
      }) : null));
    }
    pageEl.appendChild(layer);
  });

  function bubbleEl(panel, bubble, rect) {
    const g = bubbleLayout(bubble, rect, measure);
    const el = h('div.manga-bubble', {
      class: `manga-bubble--${g.kind}`,
      dataset: { bubbleId: bubble.id || '', kind: g.kind },
      style: { left: pct(g.bounds.x, PAGE_W), top: pct(g.bounds.y, PAGE_H), width: pct(g.bounds.w, PAGE_W), height: pct(g.bounds.h, PAGE_H) },
      tabindex: interactive ? '0' : null,
      role: interactive ? 'group' : null,
      'aria-label': interactive ? `${KIND_LABELS[g.kind]}${bubble.speaker ? ` (${bubble.speaker})` : ''}: ${bubble.text || 'empty'}` : null
    }, bubbleSvg(g));
    if (!interactive) return el;
    if (!String(bubble.text || '').trim()) el.classList.add('is-empty');

    let drag = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || editing || e.target.closest('button')) return;
      const r = pageEl.getBoundingClientRect();
      if (!r.width) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      el.setPointerCapture?.(e.pointerId);
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, k: PAGE_W / r.width, cx: g.cx, cy: g.cy, moved: false };
      el.classList.add('is-dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = (e.clientX - drag.sx) * drag.k;
      const dy = (e.clientY - drag.sy) * drag.k;
      if (!drag.moved && Math.hypot(dx, dy) < 2) return;
      drag.moved = true;
      const f = bubbleFractions(bubble, rect, measure, drag.cx + dx, drag.cy + dy);
      const ncx = rect.x + f.x * rect.w;
      const ncy = rect.y + f.y * rect.h;
      el.style.left = pct(g.bounds.x + (ncx - g.cx), PAGE_W);
      el.style.top = pct(g.bounds.y + (ncy - g.cy), PAGE_H);
      drag.f = f;
    });
    const endDrag = (e) => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      const d = drag;
      drag = null;
      el.classList.remove('is-dragging');
      if (d.moved && d.f) {
        bubble.x = d.f.x;
        bubble.y = d.f.y;
        changed();
      }
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('dblclick', (e) => { e.preventDefault(); startEdit(panel, bubble, g); });
    el.addEventListener('keydown', (e) => {
      if (editing || e.target !== el) return;
      const step = e.shiftKey ? 0.05 : 0.01;
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) {
        e.preventDefault();
        const f = bubbleFractions(bubble, rect, measure, g.cx + moves[e.key][0] * rect.w, g.cy + moves[e.key][1] * rect.h);
        bubble.x = f.x;
        bubble.y = f.y;
        changed();
        requestFocus(bubble.id);
      } else if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault();
        startEdit(panel, bubble, g);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeBubble(panel, bubble);
      }
    });
    el.appendChild(IconButton({
      icon: 'more', title: 'Balloon: kind, edit, delete', size: 'sm', tipPos: 'left', class: 'manga-bubble-handle',
      onClick: (e) => Menu(e.currentTarget, [
        ...BUBBLE_KINDS.map((k) => ({ label: KIND_LABELS[k], checked: g.kind === k, onClick: () => { if (bubble.kind !== k) { bubble.kind = k; changed(); } } })),
        { divider: true },
        { label: 'Edit text', icon: 'edit', kbd: 'enter', onClick: () => startEdit(panel, bubble, g) },
        { label: 'Delete balloon', icon: 'trash', danger: true, onClick: () => removeBubble(panel, bubble) }
      ], { label: 'Balloon', align: 'end' })
    }));
    return el;
  }

  function requestFocus(id) {
    // The page re-renders after a change; focus the same balloon in the new page.
    setTimeout(() => {
      const next = document.querySelector(`.manga-page:not(.is-mini) .manga-bubble[data-bubble-id="${CSS.escape(id || '')}"]`);
      if (next) next.focus({ preventScroll: true });
    }, 0);
  }

  function removeBubble(panel, bubble) {
    const i = panel.bubbles.indexOf(bubble);
    if (i < 0) return;
    panel.bubbles.splice(i, 1);
    changed();
    toast('Balloon deleted', { action: { label: 'Undo', onClick: () => { panel.bubbles.splice(Math.min(i, panel.bubbles.length), 0, bubble); changed(); } } });
  }

  function startEdit(panel, bubble, g) {
    if (editing) return;
    const spec = FONTS[g.kind];
    const input = h('textarea.manga-edit', {
      'aria-label': `${KIND_LABELS[g.kind]} text`,
      value: bubble.text || '',
      style: {
        left: pct(g.cx - Math.max(g.w, 160) / 2, PAGE_W), top: pct(g.cy - Math.max(g.h, 60) / 2, PAGE_H),
        width: pct(Math.max(g.w, 160), PAGE_W), minHeight: pct(Math.max(g.h, 60), PAGE_H),
        fontFamily: spec.family, fontWeight: String(spec.weight), fontStyle: spec.style,
        fontSize: `${Math.max(g.size, 12) / 10}cqw`, textTransform: spec.upper ? 'uppercase' : 'none'
      }
    });
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      editing = null;
      const value = input.value;
      input.remove();
      if (commit === 'silent') {
        if (value.trim()) { setBubbleText(bubble, value); save(); }
        return;
      }
      if (commit && !value.trim()) removeBubble(panel, bubble);
      else if (commit && value.trim() !== String(bubble.text || '').trim()) { setBubbleText(bubble, value); changed(); }
      if (commit !== 'silent') { requestFocus(bubble.id); onEditEnd(); }
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); finish(true); }
    });
    input.addEventListener('blur', () => finish(true));
    pageEl.appendChild(input);
    editing = { bubble, input, finish };
    input.focus();
    input.select();
  }

  onCleanup(pageEl, () => stopLive());
  return {
    el: pageEl,
    /** Open the in-place editor for a balloon (used by "Add balloon"). */
    edit(bubbleId) {
      for (let i = 0; i < rects.length; i++) {
        const panel = panels[i];
        const bubble = panel && (panel.bubbles || []).find((b) => b.id === bubbleId);
        if (bubble) { startEdit(panel, bubble, bubbleLayout(bubble, rects[i], measure)); return true; }
      }
      return false;
    },
    isEditing: () => !!editing,
    /** Stop the living panel; an open edit is kept without re-rendering. */
    destroy() {
      stopLive();
      if (editing) editing.finish('silent');
    }
  };
}

/** The living preset for a panel (read at use time so user presets count). */
function panelPreset(app, panel) {
  const list = app.presets && typeof app.presets.list === 'function' ? app.presets.list('livingPreset') : undefined;
  return panelLivingPreset(panel, list && list.length ? list : undefined);
}

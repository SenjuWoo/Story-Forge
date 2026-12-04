// World view: the map. Places are cards on a pannable, zoomable stage laid out from their links
// (or their stored x/y), edges are soft curves in one SVG, and every character is a persistent
// token node that glides between places with a CSS transform transition (instant under reduce
// motion). Cards can be dragged; the new position is saved back to the place's fields.x/y.

import { h, clear, icon } from './kit.js';
import { LivingFrame } from './media.js';
import {
  NODE, NODE_COMPACT, layoutGraph, graphEdges, graphBounds, fitView, zoomAt, tokenSlots, tokenRows, tokenPoint,
  initials, hueFor, moodTone, hash32
} from './world-model.js';
import { mapLevel } from '../core/sim-view.js';

const SVG = 'http://www.w3.org/2000/svg';
const DRAG_PX = 5;

const allLocs = (p) => (p.codex || []).filter((e) => e && e.type === 'location' && e.enabled !== false);
const charsOf = (p) => (p.codex || []).filter((e) => e && e.type === 'character' && e.enabled !== false);
const signature = (locs, levelId) => `${levelId || ''}|${locs.map((l) => `${l.id}:${(l.fields.links || []).join(',')}`).join(';')}`;

/**
 * The map level for a project: the engine's view of nested places when a world runs, else every
 * place (a flat world and the 0.2.0 map are the same thing).
 */
function levelOf(project) {
  if (project && project.sim) {
    try { return mapLevel(project); } catch { /* fall through to the flat view */ }
  }
  return { nested: false, levelId: null, crumbs: [], places: allLocs(project || {}), inner: {}, holders: null, onLevel: [], elsewhere: 0, dormant: [] };
}

/**
 * Build the map.
 * @param {object} app
 * @param {{ getProject: () => object, onPlace: (id: string) => void, onAgent: (id: string) => void,
 *   onZoom?: (placeId: string|null) => void,
 *   insets?: () => ({ left: number, top: number, right: number, bottom: number }) }} opts  insets: room kept free for overlays;
 *   onZoom: open a place's inside (nested worlds) or go back up the breadcrumb (null = the top level)
 * @returns {{ el: HTMLElement, update(): void, rebuild(): void, fit(): void, select(sel: { place?: string|null, agent?: string|null }): void, destroy(): void }}
 */
export function createWorldMap(app, { getProject, onPlace, onAgent, onZoom = () => {}, insets = null }) {
  let level = levelOf(getProject());
  const locsOf = () => level.places;
  const frames = [];
  const nodes = new Map();   // locId -> { el, frame, countEl }
  const tokens = new Map();  // charId -> { el, frame, key }
  let pos = new Map();
  let sig = '';
  let view = { scale: 1, tx: 0, ty: 0 };
  let userMoved = false;
  let selected = { place: null, agent: null };
  let suppressClick = 0;
  let G = NODE; // card geometry: NODE, or NODE_COMPACT on narrow maps

  const edgesSvg = document.createElementNS(SVG, 'svg');
  edgesSvg.setAttribute('class', 'world-edges');
  edgesSvg.setAttribute('aria-hidden', 'true');
  // A large fixed box in world units: an outer <svg> with overflow: visible is not drawn reliably.
  edgesSvg.setAttribute('viewBox', '-6000 -6000 12000 12000');
  edgesSvg.setAttribute('width', '12000');
  edgesSvg.setAttribute('height', '12000');
  const nodeLayer = h('div.world-nodes');
  const tokenLayer = h('div.world-tokens');
  const stage = h('div.world-stage', null, edgesSvg, nodeLayer, tokenLayer);
  const empty = h('div.world-map-empty', { hidden: true });
  const zoomBtn = (glyph, title, fn) => h('button.world-zoom', { type: 'button', 'aria-label': title, 'data-tip': title, 'data-tip-pos': 'left', onClick: fn },
    typeof glyph === 'string' && glyph.length > 1 ? icon(glyph, { size: 16 }) : h('span.world-zoom-glyph', { 'aria-hidden': 'true' }, glyph));
  const controls = h('div.world-zoombar', { role: 'group', 'aria-label': 'Map zoom' },
    zoomBtn('plus', 'Zoom in', () => zoomBy(1.2)),
    zoomBtn('−', 'Zoom out', () => zoomBy(1 / 1.2)),
    zoomBtn('maximize', 'Fit the map', () => { userMoved = false; fit(); }));
  // Breadcrumb of a nested world: the top level, then each place zoomed into.
  const crumbs = h('nav.world-crumbs', { 'aria-label': 'Where the map is', hidden: true });
  const el = h('div.world-map', { tabindex: '-1', 'aria-label': 'Map of the world' }, h('div.world-tint', { 'aria-hidden': 'true' }), stage, empty, crumbs, controls);

  const drawCrumbs = () => {
    clear(crumbs);
    crumbs.hidden = !level.nested;
    if (!level.nested) return;
    const project = getProject();
    const names = (ids) => ids.map((id) => ((project.codex || []).find((e) => e.id === id) || {}).name).filter(Boolean);
    const crumb = (id, label, current) => h('button.world-crumb', {
      type: 'button', dataset: { id: id || '' }, 'aria-current': current ? 'location' : null, disabled: current,
      onClick: () => onZoom(id || null)
    }, label);
    const list = [crumb(null, 'Everywhere', !level.levelId)];
    for (const [i, c] of level.crumbs.entries()) {
      list.push(h('span.world-crumb-sep', { 'aria-hidden': 'true' }, icon('chevron-right', { size: 12 })));
      list.push(crumb(c.id, c.name, i === level.crumbs.length - 1));
    }
    crumbs.append(...list);
    const bits = [];
    if (level.onLevel.length) bits.push(`${names(level.onLevel).join(', ')} ${level.onLevel.length === 1 ? 'is' : 'are'} here`);
    if (level.elsewhere) bits.push(`${level.elsewhere} elsewhere`);
    if (bits.length) crumbs.appendChild(h('span.world-crumb-note', null, bits.join(' · ')));
  };

  const applyView = () => {
    stage.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`;
    el.style.setProperty('--zoom', String(view.scale));
    el.classList.toggle('is-far', view.scale < 0.62);
  };

  const zoomBy = (f) => {
    userMoved = true;
    view = zoomAt(view, f, el.clientWidth / 2, el.clientHeight / 2);
    applyView();
  };

  function fit() {
    const w = el.clientWidth || 800;
    const hgt = el.clientHeight || 500;
    const b = graphBounds(pos, G);
    b.y1 += G.token + G.tokenGap; // room for a second row of people
    view = fitView(b, w, hgt, { pad: insets ? insets() : 32, min: 0.3, max: 1.15 });
    applyView();
  }

  const aspect = () => {
    const w = el.clientWidth || 1000;
    const hgt = el.clientHeight || 640;
    const r = w / Math.max(1, hgt);
    return r > 1.3 ? 1.6 : r < 0.85 ? 0.75 : 1;
  };

  // ---------- edges ----------
  const drawEdges = () => {
    while (edgesSvg.firstChild) edgesSvg.firstChild.remove();
    const project = getProject();
    for (const [a, b] of graphEdges(locsOf(project))) {
      const pa = pos.get(a);
      const pb = pos.get(b);
      if (!pa || !pb) continue;
      const ya = pa.y - G.h / 2 + G.thumb / 2;
      const yb = pb.y - G.h / 2 + G.thumb / 2;
      const mx = (pa.x + pb.x) / 2;
      const my = (ya + yb) / 2;
      const len = Math.hypot(pb.x - pa.x, yb - ya) || 1;
      const bend = (hash32(`${a}${b}`) % 2 ? 1 : -1) * Math.min(48, len * 0.12);
      const cx = mx + (-(yb - ya) / len) * bend;
      const cy = my + ((pb.x - pa.x) / len) * bend;
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', `M ${pa.x} ${ya} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${pb.x} ${yb}`);
      path.setAttribute('class', 'world-edge');
      path.dataset.a = a;
      path.dataset.b = b;
      edgesSvg.appendChild(path);
    }
    markEdges();
  };

  const markEdges = () => {
    for (const p of edgesSvg.children) {
      const on = selected.place && (p.dataset.a === selected.place || p.dataset.b === selected.place);
      p.classList.toggle('is-lit', !!on);
    }
  };

  // ---------- nodes ----------
  const placeNode = (id) => {
    const n = nodes.get(id);
    const p = pos.get(id);
    if (!n || !p) return;
    n.el.style.transform = `translate(${p.x - G.w / 2}px, ${p.y - G.h / 2}px)`;
  };

  const buildNode = (loc) => {
    // Without a picture the card gets an abstract cover: a hue from the place id and its initial.
    const letter = (String(loc.name || '?').replace(/^(the|a|an)\s+(?=\S)/i, '').match(/\p{L}|\p{N}/u) || ['?'])[0].toUpperCase();
    const thumb = h('div.world-node-thumb', null,
      h('span.world-node-letter', { 'aria-hidden': 'true' }, letter));
    let frame = null;
    if (loc.imageAssetId) {
      frame = LivingFrame(app, { assetId: loc.imageAssetId, living: false, interactive: false, label: loc.name, class: 'world-node-img' });
      frames.push(frame);
      thumb.appendChild(frame.el);
    }
    const countEl = h('span.world-node-count');
    const hit = h('button.world-node-hit', { type: 'button', 'aria-label': `Open ${loc.name}` });
    const inner = level.inner[loc.id] || 0;
    // A place with places inside it gets a zoom-in: the map opens its inside (and, at country and
    // world scale, that is where named people are detailed).
    const zoomIn = inner ? h('button.world-node-zoom', {
      type: 'button', dataset: { locId: loc.id }, 'aria-label': `Go inside ${loc.name} (${inner} place${inner === 1 ? '' : 's'})`, 'data-tip': `Go inside: ${inner} place${inner === 1 ? '' : 's'}`,
      onClick: (e) => { e.stopPropagation(); onZoom(loc.id); }
    }, icon('layers', { size: 14 }), h('span', null, String(inner))) : null;
    const node = h('div.world-node', {
      dataset: { locId: loc.id, inner: String(inner) },
      style: { '--hue': String(hueFor(loc.id)), width: `${G.w}px` }
    },
    thumb,
    h('div.world-node-head', null,
      h('div.world-node-name', null, loc.name || 'Unnamed place'),
      h('div.world-node-kind', null, (loc.fields && loc.fields.kind) || 'place', countEl)),
    h('div.world-node-people', { 'aria-hidden': 'true' }),
    hit, zoomIn);
    wireNodeDrag(node, hit, loc.id);
    hit.addEventListener('click', () => {
      if (Date.now() - suppressClick < 350) return;
      onPlace(loc.id);
    });
    nodes.set(loc.id, { el: node, frame, countEl });
    nodeLayer.appendChild(node);
    placeNode(loc.id);
  };

  // ---------- tokens ----------
  const buildToken = (c) => {
    const face = h('span.world-token-face', null, h('span.world-token-initials', null, initials(c.name)));
    let frame = null;
    if (c.imageAssetId) {
      frame = LivingFrame(app, { assetId: c.imageAssetId, living: false, interactive: false, label: c.name, class: 'world-token-img' });
      frames.push(frame);
      face.appendChild(frame.el);
    }
    const tok = h('button.world-token', {
      type: 'button', dataset: { charId: c.id }, style: { '--hue': String(hueFor(c.id)) },
      onClick: (e) => { e.stopPropagation(); onAgent(c.id); }
    }, face, h('span.world-token-zz', { 'aria-hidden': 'true' }, icon('moon', { size: 10 })));
    tokens.set(c.id, { el: tok, frame });
    tokenLayer.appendChild(tok);
    return tokens.get(c.id);
  };

  /** Move tokens and refresh moods, sleep and counts from the sim. */
  const update = () => {
    const project = getProject();
    const sim = project && project.sim;
    if (!sim) return;
    const chars = charsOf(project);
    const byLoc = new Map();
    const dormant = new Set(level.dormant || []);
    for (const c of chars) {
      const a = sim.agents[c.id];
      if (!a || a.dead || !a.locationId) continue;
      // Nested worlds: a person shows on the card at this level that holds where they are.
      const at = level.holders ? level.holders[c.id] : a.locationId;
      if (!at || !pos.has(at)) continue;
      if (!byLoc.has(at)) byLoc.set(at, []);
      byLoc.get(at).push(c);
    }
    const seen = new Set();
    for (const [locId, list] of byLoc) {
      list.sort((x, y) => (sim.agents[x.id].asleep - sim.agents[y.id].asleep) || (x.name < y.name ? -1 : 1));
      const slots = tokenSlots(list.length, { perRow: G.perRow, size: G.token, gap: G.tokenGap });
      const p = pos.get(locId);
      list.forEach((c, i) => {
        const a = sim.agents[c.id];
        const t = tokens.get(c.id) || buildToken(c);
        const pt = tokenPoint(p, slots[i], G);
        t.el.style.transform = `translate(${pt.x - G.token / 2}px, ${pt.y - G.token / 2}px)`;
        t.el.hidden = false;
        t.el.dataset.mood = moodTone(a.mood);
        t.el.dataset.loc = locId;
        t.el.classList.toggle('is-asleep', !!a.asleep);
        t.el.classList.toggle('is-dormant', dormant.has(c.id));
        t.el.classList.toggle('is-player', sim.role === 'live' && sim.playerId === c.id);
        t.el.setAttribute('aria-pressed', String(selected.agent === c.id));
        const where = locId !== a.locationId ? ` (${((project.codex || []).find((e) => e.id === a.locationId) || {}).name || 'inside'})` : '';
        const label = `${c.name}: ${a.asleep ? 'asleep' : dormant.has(c.id) ? 'living out of view' : (a.activity || 'here')}${a.mood ? `, ${a.mood}` : ''}${where}`;
        t.el.setAttribute('aria-label', label);
        t.el.dataset.tip = label;
        seen.add(c.id);
      });
      const n = nodes.get(locId);
      if (n) {
        n.el.style.setProperty('--rows', String(tokenRows(list.length, G.perRow)));
        n.countEl.textContent = ` · ${list.length}`;
      }
    }
    for (const [id, n] of nodes) {
      if (!byLoc.has(id)) {
        n.el.style.setProperty('--rows', '1');
        n.countEl.textContent = '';
      }
      n.el.classList.toggle('is-empty', !byLoc.has(id));
      n.el.setAttribute('aria-current', selected.place === id ? 'true' : 'false');
    }
    for (const [id, t] of tokens) if (!seen.has(id)) t.el.hidden = true;
  };

  /** (Re)build cards, edges and the layout from the codex. */
  const rebuild = () => {
    const project = getProject();
    level = levelOf(project);
    const locs = locsOf();
    for (const f of frames.splice(0)) f.destroy();
    for (const n of nodes.values()) n.el.remove();
    for (const t of tokens.values()) t.el.remove();
    nodes.clear();
    tokens.clear();
    clear(nodeLayer);
    clear(tokenLayer);
    sig = signature(locs, level.levelId);
    drawCrumbs();
    G = (el.clientWidth || 1000) < 560 ? NODE_COMPACT : NODE;
    el.classList.toggle('is-compact', G === NODE_COMPACT);
    el.style.setProperty('--node-thumb', `${G.thumb}px`);
    el.style.setProperty('--node-head', `${G.head}px`);
    el.style.setProperty('--node-pad', `${G.pad}px`);
    el.style.setProperty('--tok', `${G.token}px`);
    el.style.setProperty('--tok-row', `${G.token + G.tokenGap}px`);
    // Stored x/y are in full-size card units; compact cards use a scaled copy.
    const k = G.unit || 1;
    const scaled = k === 1 ? locs : locs.map((l) => ({ id: l.id, fields: { links: l.fields.links, x: l.fields.x == null ? null : l.fields.x * k, y: l.fields.y == null ? null : l.fields.y * k } }));
    pos = layoutGraph(scaled, { seed: (project.sim && project.sim.seed) || 1, aspect: aspect(), node: G });
    empty.hidden = locs.length > 0;
    if (!locs.length) empty.textContent = level.nested ? 'Nothing inside this place.' : 'No places in the codex yet.';
    for (const loc of locs) buildNode(loc);
    drawEdges();
    update();
    if (!userMoved) fit();
  };

  const maybeRebuild = () => {
    const was = level.levelId;
    level = levelOf(getProject());
    if (signature(locsOf(), level.levelId) !== sig) {
      if (was !== level.levelId) userMoved = false; // a new level is fitted to the view
      rebuild();
      return;
    }
    drawCrumbs();
    update();
  };

  // ---------- drag a card ----------
  function wireNodeDrag(node, hit, id) {
    let start = null;
    hit.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const p = pos.get(id);
      start = { x: e.clientX, y: e.clientY, px: p.x, py: p.y, moved: false, pid: e.pointerId };
      e.stopPropagation();
    });
    hit.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.pid) return;
      const dx = (e.clientX - start.x) / view.scale;
      const dy = (e.clientY - start.y) / view.scale;
      if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_PX) return;
      if (!start.moved) {
        start.moved = true;
        try { hit.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        el.classList.add('is-dragging');
        node.classList.add('is-dragged');
      }
      pos.set(id, { x: Math.round(start.px + dx), y: Math.round(start.py + dy), fixed: true });
      placeNode(id);
      drawEdges();
      update();
    });
    const end = (e) => {
      if (!start || (e && e.pointerId !== start.pid)) return;
      const moved = start.moved;
      start = null;
      el.classList.remove('is-dragging');
      node.classList.remove('is-dragged');
      if (!moved) return;
      suppressClick = Date.now();
      const loc = locsOf(getProject()).find((l) => l.id === id);
      const p = pos.get(id);
      if (loc && p) {
        // Pin every place where it is now, so the others do not rearrange on the next layout.
        for (const l of locsOf(getProject())) {
          const q = pos.get(l.id);
          if (q && (l.fields.x == null || l.fields.y == null || l.id === id)) {
            l.fields.x = Math.round(q.x / (G.unit || 1));
            l.fields.y = Math.round(q.y / (G.unit || 1));
          }
        }
        app.saveProject();
      }
    };
    hit.addEventListener('pointerup', end);
    hit.addEventListener('pointercancel', end);
  }

  // ---------- pan and pinch ----------
  const pointers = new Map();
  let pan = null;
  let pinch = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.world-node-hit, .world-node-zoom, .world-token, .world-zoombar, .world-crumbs')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (pointers.size === 1) pan = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, view: { ...view }, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      pan = null;
    }
  });
  el.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = el.getBoundingClientRect();
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      view = zoomAt(pinch.view, d / pinch.d, pinch.cx - r.left, pinch.cy - r.top);
      userMoved = true;
      applyView();
    } else if (pan) {
      view = { ...view, tx: pan.tx + (e.clientX - pan.x), ty: pan.ty + (e.clientY - pan.y) };
      if (Math.abs(e.clientX - pan.x) + Math.abs(e.clientY - pan.y) > 3) userMoved = true;
      applyView();
    }
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) pan = null;
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = el.getBoundingClientRect();
    userMoved = true;
    view = zoomAt(view, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    applyView();
  }, { passive: false });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    let lastAspect = 0;
    ro = new ResizeObserver(() => {
      const a = aspect();
      const project = getProject();
      const anyStored = locsOf(project).some((l) => l.fields.x != null && l.fields.y != null);
      const wantG = (el.clientWidth || 1000) < 560 ? NODE_COMPACT : NODE;
      if (wantG !== G) { lastAspect = a; rebuild(); return; }
      if (lastAspect && a !== lastAspect && !anyStored && !userMoved) { lastAspect = a; rebuild(); return; }
      lastAspect = a;
      if (!userMoved) fit();
    });
    ro.observe(el);
  }

  return {
    el,
    update: maybeRebuild,
    rebuild,
    fit: () => { userMoved = false; fit(); },
    /** Highlight a place and/or a character. */
    select(next = {}) {
      selected = { place: next.place === undefined ? selected.place : next.place, agent: next.agent === undefined ? selected.agent : next.agent };
      markEdges();
      update();
    },
    /** Pan so a place is in view (keeps the zoom). */
    reveal(locId) {
      const p = pos.get(locId);
      if (!p) return;
      const w = el.clientWidth;
      const hh = el.clientHeight;
      const sx = p.x * view.scale + view.tx;
      const sy = p.y * view.scale + view.ty;
      if (sx > 40 && sx < w - 40 && sy > 40 && sy < hh - 40) return;
      view = { ...view, tx: w / 2 - p.x * view.scale, ty: hh / 2 - p.y * view.scale };
      userMoved = true;
      applyView();
    },
    destroy() {
      if (ro) ro.disconnect();
      for (const f of frames.splice(0)) f.destroy();
    }
  };
}

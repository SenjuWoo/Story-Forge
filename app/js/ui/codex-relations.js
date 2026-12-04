// "Who is who": a radial SVG of the cast with one line per linked pair (labelled with what they
// are to each other) and a readable list of every relation. Clicking a name opens that sheet.

import { h, Modal, icon } from './kit.js';
import { relationGraph, relationRows, initials } from './codex-data.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, props, ...children) => h(tag, { ns: NS, ...props }, ...children);

function shortLabel(kinds) {
  const t = kinds.join(' / ');
  return t.length > 26 ? `${t.slice(0, 24)}...` : t;
}

/**
 * Open the relations view.
 * @param {object} app
 * @param {object} project
 * @param {{ onOpen: (id: string) => void, focusId?: string|null }} opts
 * @returns {{ close(): void, el: HTMLElement }}
 */
export function openRelations(app, project, { onOpen, focusId = null }) {
  const size = 560;
  const g = relationGraph(project, { size, focusId });
  const rows = relationRows(project);
  let modal = null;
  const open = (id) => { modal.close(); onOpen(id); };

  const svg = s('svg', { class: 'cx-graph', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': 'Relations between the characters' });
  const edgeEls = [];
  const nodeEls = [];
  const highlight = (id) => {
    svg.classList.toggle('has-focus', !!id);
    for (const { el, a, b } of edgeEls) el.classList.toggle('is-on', !!id && (a === id || b === id));
    for (const { el, nid, near } of nodeEls) el.classList.toggle('is-on', !!id && (nid === id || near.has(id)));
  };
  for (const e of g.edges) {
    const el = s('g', { class: 'cx-edge' },
      s('line', { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 }),
      s('text', { x: e.mx, y: e.my, 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, shortLabel(e.kinds)));
    edgeEls.push({ el, a: e.a, b: e.b });
    svg.appendChild(el);
  }
  for (const n of g.nodes) {
    const near = new Set(g.edges.filter((e) => e.a === n.id || e.b === n.id).map((e) => (e.a === n.id ? e.b : e.a)));
    const r = Math.min(30, 18 + n.degree * 2);
    const below = n.y >= size / 2 - 1;
    const el = s('g', {
      class: 'cx-node', tabindex: '0', role: 'button', 'aria-label': `Open ${n.name}`, dataset: { id: n.id },
      onClick: () => open(n.id),
      onKeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(n.id); } },
      onMouseenter: () => highlight(n.id), onMouseleave: () => highlight(null), onFocus: () => highlight(n.id), onBlur: () => highlight(null)
    },
    s('circle', { cx: n.x, cy: n.y, r }),
    s('text', { class: 'cx-node-initials', x: n.x, y: n.y, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, initials(n.name)),
    s('text', { class: 'cx-node-name', x: n.x, y: below ? n.y + r + 16 : n.y - r - 9, 'text-anchor': 'middle' }, n.name));
    nodeEls.push({ el, nid: n.id, near });
    svg.appendChild(el);
  }

  const byChar = new Map();
  for (const r of rows) {
    if (!byChar.has(r.fromId)) byChar.set(r.fromId, []);
    byChar.get(r.fromId).push(r);
  }
  const list = rows.length
    ? h('div.cx-rel-list', null, [...byChar.entries()].map(([id, rs]) => h('section.cx-rel-group', null,
      h('button.cx-rel-from', { type: 'button', onClick: () => open(id) }, rs[0].fromName),
      h('ul', null, rs.map((r) => h('li', null,
        h('span.cx-rel-kind', null, r.kind || 'knows'),
        r.toId ? h('button.cx-rel-to', { type: 'button', onClick: () => open(r.toId) }, r.toName) : h('span.cx-rel-free', { title: 'Not in the codex' }, r.toName),
        r.note ? h('span.cx-rel-note', null, r.note) : null))))))
    : h('p.cx-sub', null, 'No relations yet. Add them on a character sheet (Relations), or forge a story and they come with the cast.');

  const chars = g.nodes.length;
  modal = Modal({
    title: 'Who is who', size: 'xl', class: 'cx-relations-modal',
    body: h('div.cx-relmap', null,
      h('div.cx-graph-wrap', null, chars ? svg : h('p.cx-sub', null, 'No characters yet.'),
        chars ? h('p.cx-faint.cx-graph-hint', null, icon('info', { size: 13 }), ' Point at a name to light up its ties. Click to open the sheet.') : null),
      list)
  });
  return modal;
}

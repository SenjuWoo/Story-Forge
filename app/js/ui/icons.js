// Story Forge icon set: simple geometric stroke icons drawn on a 24x24 grid.
// 1.6 stroke, round caps and joins, currentColor. Importing this module touches no DOM.
//
// Shape syntax (one string per shape):
//   'M...'            stroked path
//   'c cx cy r'       stroked circle
//   'r x y w h rx'    stroked rounded rect
//   'C cx cy r'       filled circle (noted: dots in more/drag/list/dice/info/warn)
//   'F M...'          filled path

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Gear outline with `teeth` teeth (computed once, cached). */
function gearPath(teeth = 8, outer = 9.2, inner = 7, cx = 12, cy = 12) {
  const pts = [];
  const step = (Math.PI * 2) / teeth;
  const half = step / 4;
  for (let i = 0; i < teeth; i++) {
    const a = i * step - Math.PI / 2;
    const seq = [[inner, a - half * 1.15], [outer, a - half * .6], [outer, a + half * .6], [inner, a + half * 1.15]];
    for (const [r, t] of seq) pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return 'M' + pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L') + 'Z';
}

const SPEAKER = 'M4 9.5h3.5L12 5.5v13l-4.5-4H4v-5Z';

/** @type {Record<string, (string|(() => string))[]>} */
const DEFS = {
  home: ['M3.5 11 12 4l8.5 7', 'M6 9.5V19.5h12V9.5', 'M10 19.5v-5h4v5'],
  forge: ['M3 8.5h14.5v1a2.5 2.5 0 0 1-2.5 2.5h-1.5l1 4H9.5l1-4H8C5.2 12 3.4 10.6 3 8.5Z', 'M8 16h8.5l1.5 4H6.5L8 16Z', 'M20.5 3v3', 'M19 4.5h3'],
  pen: ['M15.5 4.5l4 4L9 19l-5 1 1-5L15.5 4.5Z', 'M13.5 6.5l4 4'],
  play: ['M8 5.5v13l10.5-6.5L8 5.5Z'],
  theater: ['r 3 4.5 18 15 2', 'M3 14.5h18', 'M6.5 17h8', 'c 15.5 9.2 2.2'],
  panels: ['r 3 3 18 18 2', 'M3 11h18', 'M11 3v8', 'M14.5 11l-3 10'],
  globe: ['c 12 12 9', 'M3 12h18', 'M12 3c2.4 2.5 3.7 5.5 3.7 9s-1.3 6.5-3.7 9c-2.4-2.5-3.7-5.5-3.7-9S9.6 5.5 12 3Z'],
  book: ['M12 6.5C10.5 5 8 4.5 4 4.5v13c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-13c-4 0-6.5.5-8 2Z', 'M12 6.5v13'],
  image: ['r 3.5 4.5 17 15 2', 'c 9 9.5 1.6', 'M20.5 16l-5-5-9 8.5'],
  sliders: ['M4 7h9', 'M17 7h3', 'c 15 7 2', 'M4 17h3', 'M11 17h9', 'c 9 17 2'],
  settings: [() => gearPath(), 'c 12 12 3'],
  plus: ['M12 5v14', 'M5 12h14'],
  x: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  'chevron-left': ['M14.5 6l-6 6 6 6'],
  'chevron-right': ['M9.5 6l6 6-6 6'],
  'chevron-down': ['M6 9.5l6 6 6-6'],
  'chevron-up': ['M6 14.5l6-6 6 6'],
  'arrow-left': ['M19 12H5', 'M11 6l-6 6 6 6'],
  'arrow-right': ['M5 12h14', 'M13 6l6 6-6 6'],
  'arrow-up': ['M12 19V5', 'M6 11l6-6 6 6'],
  'arrow-down': ['M12 5v14', 'M6 13l6 6 6-6'],
  more: ['C 6 12 1.5', 'C 12 12 1.5', 'C 18 12 1.5'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  search: ['c 11 11 6.5', 'M16 16l4.5 4.5'],
  stop: ['r 6 6 12 12 2'],
  refresh: ['M20 12a8 8 0 1 1-2.34-5.66', 'M20 4v4h-4'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  trash: ['M4 7h16', 'M9 7V4.5h6V7', 'M6 7l1 13h10l1-13', 'M10 11v5.5', 'M14 11v5.5'],
  copy: ['r 8 8 12 12 2', 'M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8'],
  download: ['M12 4v11', 'M7 10.5l5 5 5-5', 'M5 20h14'],
  upload: ['M12 16V5', 'M7 9.5l5-5 5 5', 'M5 20h14'],
  edit: ['M11 4.5H6A1.5 1.5 0 0 0 4.5 6v12A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-5', 'M17.5 3.5l3 3-8 8-4 1 1-4 8-8Z'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z', 'c 12 12 3'],
  'eye-off': ['M3.5 3.5l17 17', 'M10.6 5.6c.5-.1.9-.1 1.4-.1 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4', 'M6.6 6.6C4 8.3 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.5-.6 4.9-1.5', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
  lock: ['r 5 10.5 14 10 2', 'M8 10.5V7.5a4 4 0 0 1 8 0v3'],
  unlock: ['r 5 10.5 14 10 2', 'M8 10.5V7.5a4 4 0 0 1 7.7-1.5'],
  star: ['M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8L12 3.5Z'],
  sparkles: ['M10 3.5l1.6 4.4L16 9.5l-4.4 1.6L10 15.5l-1.6-4.4L4 9.5l4.4-1.6L10 3.5Z', 'M18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14Z'],
  wand: ['M4 20 15 9', 'M13.5 7.5l3 3', 'M18.5 3v3', 'M17 4.5h3', 'M20 10v2', 'M19 11h2', 'M9.5 3.5v2', 'M8.5 4.5h2'],
  dice: ['r 4 4 16 16 3', 'C 8.5 8.5 1.2', 'C 15.5 8.5 1.2', 'C 12 12 1.2', 'C 8.5 15.5 1.2', 'C 15.5 15.5 1.2'],
  send: ['M20.5 3.5 10 14', 'M20.5 3.5 14 20.5l-4-6.5-6.5-4 17-6.5Z'],
  mic: ['r 9 3 6 11 3', 'M5.5 11a6.5 6.5 0 0 0 13 0', 'M12 17.5V21', 'M9 21h6'],
  volume: [SPEAKER, 'M15.5 9a4 4 0 0 1 0 6', 'M18 6.5a7.5 7.5 0 0 1 0 11'],
  'volume-off': [SPEAKER, 'M16 9.5l5 5', 'M21 9.5l-5 5'],
  pause: ['r 6.5 5 3.5 14 1', 'r 14 5 3.5 14 1'],
  skip: ['M5.5 5.5v13l9-6.5-9-6.5Z', 'M18.5 5.5v13'],
  clock: ['c 12 12 8.5', 'M12 7.5V12l3 2'],
  map: ['M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5-5.5 2.5v-13.5Z', 'M9 4v13.5', 'M15 6.5V20'],
  user: ['c 12 8 3.8', 'M4.5 20c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6'],
  users: ['c 9 8.5 3.3', 'M3 19.5c.6-3.3 3-5.3 6-5.3s5.4 2 6 5.3', 'M15.5 5.4a3.2 3.2 0 0 1 0 6.2', 'M17.5 14.5c1.9.6 3.1 2.4 3.5 5'],
  heart: ['M12 19.5S4 14.8 4 9.2A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 8 2.2c0 5.6-8 10.3-8 10.3Z'],
  flame: ['M12 21c3.6 0 6.5-2.6 6.5-6.2 0-4.3-3.6-6.3-4.3-10.3-2.6 1.6-3.7 4.1-3.6 6.4-1.3-.7-2-2-2.1-3.3C7 9.6 5.5 11.9 5.5 14.8 5.5 18.4 8.4 21 12 21Z', 'M12 21c-1.6 0-2.8-1.2-2.8-2.8 0-1.9 1.6-2.7 2.3-4.4 1.6 1 3.3 2.4 3.3 4.4 0 1.6-1.2 2.8-2.8 2.8Z'],
  message: ['M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8.5l-5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5Z'],
  list: ['M9 6.5h11', 'M9 12h11', 'M9 17.5h11', 'C 4.8 6.5 1.1', 'C 4.8 12 1.1', 'C 4.8 17.5 1.1'],
  grid: ['r 4 4 6.5 6.5 1.5', 'r 13.5 4 6.5 6.5 1.5', 'r 4 13.5 6.5 6.5 1.5', 'r 13.5 13.5 6.5 6.5 1.5'],
  expand: ['M14.5 4H20v5.5', 'M20 4l-6 6', 'M9.5 20H4v-5.5', 'M4 20l6-6'],
  shrink: ['M20 4l-6 6', 'M14 4.5V10h5.5', 'M4 20l6-6', 'M10 19.5V14H4.5'],
  link: ['M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.2 1.2', 'M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.2-1.2'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10'],
  info: ['c 12 12 8.5', 'M12 11v5.5', 'C 12 7.9 1.1'],
  warn: ['M12 4 2.8 19.5h18.4L12 4Z', 'M12 10v4.5', 'C 12 17 1.05'],
  key: ['c 8 15 4', 'M10.8 12.2 19 4', 'M16 7l2.5 2.5', 'M13.8 9.2l1.8 1.8'],
  cpu: ['r 6 6 12 12 2', 'r 9.5 9.5 5 5 1', 'M9 3v3', 'M15 3v3', 'M9 18v3', 'M15 18v3', 'M3 9h3', 'M3 15h3', 'M18 9h3', 'M18 15h3'],
  cloud: ['M7.5 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6 3.7 3.7 0 0 1-.9 7.4H7.5Z'],
  'wifi-off': ['M3.5 3.5l17 17', 'M8.5 16.2a5 5 0 0 1 7 0', 'M5 12.6a10 10 0 0 1 4.2-2.4', 'M14.5 10.1a10 10 0 0 1 4.5 2.5', 'M2 9a15 15 0 0 1 4.3-2.7', 'M11 5.6A15 15 0 0 1 22 9', 'C 12 19.6 1.1'],
  drag: ['C 9 6 1.3', 'C 15 6 1.3', 'C 9 12 1.3', 'C 15 12 1.3', 'C 9 18 1.3', 'C 15 18 1.3'],
  pin: ['M12 15.5V21', 'M8 4h8', 'M9.5 4v5l-3 4.5h11l-3-4.5V4'],
  filter: ['M4 5h16l-6 7.5V19l-4-2v-4.5L4 5Z'],
  sort: ['M7 4v16', 'M3.5 16.5 7 20l3.5-3.5', 'M17 20V4', 'M13.5 7.5 17 4l3.5 3.5'],
  moon: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z'],
  sun: ['c 12 12 4', 'M12 2.5v2', 'M12 19.5v2', 'M2.5 12h2', 'M19.5 12h2', 'M5.3 5.3l1.4 1.4', 'M17.3 17.3l1.4 1.4', 'M5.3 18.7l1.4-1.4', 'M17.3 6.7l1.4-1.4'],
  maximize: ['M4 9V4h5', 'M15 4h5v5', 'M20 15v5h-5', 'M9 20H4v-5'],
  minimize: ['M9 4v5H4', 'M15 4v5h5', 'M15 20v-5h5', 'M9 20v-5H4'],
  layers: ['M12 3.5 21 8.5l-9 5-9-5 9-5Z', 'M3 12.5l9 5 9-5', 'M3 16.5l9 5 9-5'],
  feather: ['M20 4c-8 0-13.5 5.2-13.5 13.5H11c5.6 0 9-5.2 9-13.5Z', 'M4 20 15 9', 'M9 15h5'],
  scroll: ['M8 4h10.5a2 2 0 0 1 0 4H16', 'M8 4a2 2 0 0 0-2 2v10', 'M16 6v12a2 2 0 0 1-2 2H5.5a2 2 0 0 1 0-4H13v2a2 2 0 0 0 1 1.7', 'M9 9h4', 'M9 12.5h4'],
  swords: ['M4 4l12.5 12.5', 'M20 4 7.5 16.5', 'M13.5 19l5.5-5.5', 'M5 13.5l5.5 5.5', 'M17.5 17.5 20 20', 'M6.5 17.5 4 20', 'M4 4h3', 'M4 4v3', 'M20 4h-3', 'M20 4v3'],
  music: ['M9 18V5.5l11-2V16', 'c 6.5 18 2.5', 'c 17.5 16 2.5'],
  camera: ['M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z', 'c 12 13.5 3.5'],
  'speech-bubble': ['M12 4.5c4.7 0 8.5 3 8.5 6.8s-3.8 6.7-8.5 6.7c-.9 0-1.8-.1-2.6-.3L5 19.5l1.2-3.5C4.5 14.7 3.5 13.1 3.5 11.3 3.5 7.5 7.3 4.5 12 4.5Z'],
  zap: ['M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z'],
  folder: ['M3.5 7A1.5 1.5 0 0 1 5 5.5h4.5l2 2.5H19A1.5 1.5 0 0 1 20.5 9.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5V7Z'],
  save: ['M5 4h11.5L20 7.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z', 'M8 4v5h7V4', 'r 7.5 13 9 7 1'],
  bookmark: ['M6.5 4h11v16.5L12 16.5l-5.5 4V4Z'],
  quote: ['M5 17c2.5-1 4-3 4-6V7H5v4h4', 'M14 17c2.5-1 4-3 4-6V7h-4v4h4'],
  palette: ['M12 3.5a8.5 8.5 0 0 0 0 17c1.4 0 2-1 1.5-2.2-.6-1.4.3-2.8 1.8-2.8H17a3.5 3.5 0 0 0 3.5-3.5c0-4.7-3.8-8.5-8.5-8.5Z', 'C 7.8 11 1.1', 'C 10.5 7.5 1.1', 'C 15 7.8 1.1'],
  type: ['M5 7V5h14v2', 'M12 5v14', 'M9 19h6'],
  circle: ['c 12 12 8'],
  dot: ['C 12 12 3'],
};

const PLACEHOLDER = ['r 5 5 14 14 3'];

/** Every icon name, sorted. */
export const ICON_NAMES = Object.freeze(Object.keys(DEFS).sort());

/**
 * True when `name` is a known icon.
 * @param {string} name
 * @returns {boolean}
 */
export function hasIcon(name) {
  return Object.prototype.hasOwnProperty.call(DEFS, name);
}

const cache = new Map();

function shapesOf(name) {
  if (cache.has(name)) return cache.get(name);
  const list = (hasIcon(name) ? DEFS[name] : PLACEHOLDER).map((s) => (typeof s === 'function' ? s() : s));
  cache.set(name, list);
  return list;
}

function shapeEl(d, spec) {
  const kind = spec.slice(0, 2);
  const nums = () => spec.slice(2).trim().split(/\s+/).map(Number);
  let el;
  if (kind === 'c ' || kind === 'C ') {
    const [cx, cy, r] = nums();
    el = d.createElementNS(SVG_NS, 'circle');
    el.setAttribute('cx', String(cx));
    el.setAttribute('cy', String(cy));
    el.setAttribute('r', String(r));
    if (kind === 'C ') { el.setAttribute('fill', 'currentColor'); el.setAttribute('stroke', 'none'); }
  } else if (kind === 'r ') {
    const [x, y, w, hgt, rx] = nums();
    el = d.createElementNS(SVG_NS, 'rect');
    el.setAttribute('x', String(x));
    el.setAttribute('y', String(y));
    el.setAttribute('width', String(w));
    el.setAttribute('height', String(hgt));
    if (rx) el.setAttribute('rx', String(rx));
  } else if (kind === 'F ') {
    el = d.createElementNS(SVG_NS, 'path');
    el.setAttribute('d', spec.slice(2));
    el.setAttribute('fill', 'currentColor');
    el.setAttribute('stroke', 'none');
  } else {
    el = d.createElementNS(SVG_NS, 'path');
    el.setAttribute('d', spec);
  }
  return el;
}

/**
 * Build an inline SVG icon. Unknown names give a neutral placeholder square (never throws for a
 * bad name). Decorative by default (`aria-hidden`); pass `title` to make it an image with a name.
 * @param {string} name icon name (see ICON_NAMES)
 * @param {{ size?: number, title?: string, class?: string, stroke?: number }} [opts]
 * @returns {SVGElement}
 */
export function icon(name, { size = 18, title, class: cls, stroke = 1.6 } = {}) {
  const d = globalThis.document;
  if (!d) throw new Error('icon(): no document available');
  const svg = d.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(stroke));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const known = hasIcon(String(name));
  svg.setAttribute('class', ['sf-icon', known ? `sf-icon-${name}` : 'sf-icon-missing', cls].filter(Boolean).join(' '));
  svg.setAttribute('data-icon', known ? String(name) : 'missing');
  if (!known) svg.setAttribute('stroke-dasharray', '2.5 2.5');
  if (title) {
    svg.setAttribute('role', 'img');
    const t = d.createElementNS(SVG_NS, 'title');
    t.appendChild(d.createTextNode(String(title)));
    svg.appendChild(t);
  } else {
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
  }
  for (const spec of shapesOf(known ? String(name) : '')) svg.appendChild(shapeEl(d, spec));
  return svg;
}

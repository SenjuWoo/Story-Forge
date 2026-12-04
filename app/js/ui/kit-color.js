// Story Forge UI kit, colour helpers: parsing, WCAG contrast and the runtime accent.
// Pure functions except setAccent (which writes to a root element when called).

/**
 * Parse `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` into `{ r, g, b, a }`
 * (r/g/b 0-255, a 0-1). Returns null for anything else.
 * @param {string} input
 * @returns {{ r: number, g: number, b: number, a: number } | null}
 */
export function parseColor(input) {
  const s = String(input || '').trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
    if (hex.length !== 6 && hex.length !== 8) return null;
    const n = (i) => parseInt(hex.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }
  m = s.match(/^rgba?\(\s*([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const ch = (v) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    const a = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    const out = { r: ch(parts[0]), g: ch(parts[1]), b: ch(parts[2]), a };
    return [out.r, out.g, out.b, out.a].some((x) => Number.isNaN(x)) ? null : out;
  }
  return null;
}

/**
 * Composite a (possibly translucent) colour over an opaque background.
 * @param {{ r: number, g: number, b: number, a: number }} fg
 * @param {{ r: number, g: number, b: number }} bg
 */
export function composite(fg, bg) {
  const a = fg.a ?? 1;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

/**
 * WCAG 2.x relative luminance of a colour (string or parsed).
 * @param {string|{ r: number, g: number, b: number }} c
 * @returns {number}
 */
export function luminance(c) {
  const col = typeof c === 'string' ? parseColor(c) : c;
  if (!col) return 0;
  const lin = (v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(col.r) + 0.7152 * lin(col.g) + 0.0722 * lin(col.b);
}

/**
 * WCAG contrast ratio (1-21) between two colours. A translucent foreground is composited over
 * the background first.
 * @param {string|object} fg
 * @param {string|object} bg
 * @returns {number}
 */
export function contrastRatio(fg, bg) {
  const b = typeof bg === 'string' ? parseColor(bg) : bg;
  let f = typeof fg === 'string' ? parseColor(fg) : fg;
  if (!f || !b) return 1;
  if ((f.a ?? 1) < 1) f = composite(f, b);
  const l1 = luminance(f);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Readable ink for text on `accent`: '#000000' or '#ffffff', whichever contrasts more (the same
 * rule tokens.css applies in CSS with relative colour syntax).
 * @param {string} accent
 * @returns {'#000000'|'#ffffff'}
 */
export function accentInk(accent) {
  return luminance(accent) > 0.179 ? '#000000' : '#ffffff';
}

/**
 * Set the runtime accent on `root` (default `<html>`). Writes `--accent`; where the browser
 * cannot derive tokens in CSS it also writes `--accent-ink` and `--accent-soft`. Pass a falsy
 * colour to return to the theme default.
 * @param {string|null} color hex colour
 * @param {HTMLElement} [root]
 */
export function setAccent(color, root = globalThis.document?.documentElement) {
  if (!root) return;
  const props = ['--accent', '--accent-ink', '--accent-soft'];
  if (!color) { for (const p of props) root.style.removeProperty(p); return; }
  root.style.setProperty('--accent', color);
  const css = globalThis.CSS;
  const derived = !!css?.supports?.('color', 'color(from red xyz-d65 x y z)');
  const parsed = parseColor(color);
  if (!derived && parsed) {
    root.style.setProperty('--accent-ink', accentInk(color));
    root.style.setProperty('--accent-soft', `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, .14)`);
  } else {
    root.style.removeProperty('--accent-ink');
    root.style.removeProperty('--accent-soft');
  }
}

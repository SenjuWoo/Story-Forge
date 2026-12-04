// Keeps kit tooltips ([data-tip], CSS ::after boxes) inside the visible area. A tip opens above its
// element by default; next to the window top (or under a clipping panel's top edge) it would be cut
// off, so on hover or focus this flips it below, and near a side edge it aligns the tip to the
// element's edge instead of centring it. The choice is written to data-tip-auto ("below", "start",
// "end"); explicit left/right tips keep their side. DOM only, installed once by the shell.

const GAP = 10; // the tip's 7px offset plus a little air

/** Top/left/right limits for an element: the window, narrowed by any clipping ancestor. */
function bounds(el) {
  const vw = globalThis.innerWidth || document.documentElement.clientWidth;
  const vh = globalThis.innerHeight || document.documentElement.clientHeight;
  const b = { top: 0, left: 0, right: vw, bottom: vh };
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    const clipY = cs.overflowY !== 'visible';
    const clipX = cs.overflowX !== 'visible';
    if (!clipY && !clipX) continue;
    const r = p.getBoundingClientRect();
    if (clipY) { b.top = Math.max(b.top, r.top); b.bottom = Math.min(b.bottom, r.bottom); }
    if (clipX) { b.left = Math.max(b.left, r.left); b.right = Math.min(b.right, r.right); }
  }
  return b;
}

/**
 * Where a tip fits: pure, so it is unit-tested.
 * @param {{top:number,bottom:number,left:number,right:number}} rect the element
 * @param {{w:number,h:number}} tip the tip box
 * @param {{top:number,bottom:number,left:number,right:number}} box the visible area
 * @param {string} [pos] the element's data-tip-pos
 * @returns {string} space-separated flags for data-tip-auto ('' when the default fits)
 */
export function tipPlacement(rect, tip, box, pos = '') {
  const flags = [];
  if (pos === 'left' || pos === 'right') return '';
  const wantsBelow = pos === 'bottom';
  const roomAbove = rect.top - box.top;
  const roomBelow = box.bottom - rect.bottom;
  const need = tip.h + GAP;
  if (!wantsBelow && roomAbove < need && roomBelow > roomAbove) flags.push('below');
  if (wantsBelow && roomBelow < need && roomAbove > roomBelow) flags.push('above');
  const mid = (rect.left + rect.right) / 2;
  if (mid - tip.w / 2 < box.left + 4) flags.push('start');
  else if (mid + tip.w / 2 > box.right - 4) flags.push('end');
  return flags.join(' ');
}

function place(el) {
  if (!el?.getAttribute?.('data-tip')) return;
  const after = getComputedStyle(el, '::after');
  const tip = { w: parseFloat(after.width) || 0, h: parseFloat(after.height) || 20 };
  const flags = tipPlacement(el.getBoundingClientRect(), tip, bounds(el), el.getAttribute('data-tip-pos') || '');
  if (flags) el.setAttribute('data-tip-auto', flags);
  else el.removeAttribute('data-tip-auto');
}

let installed = false;
/** Listen once at the document for hover and keyboard focus on tipped elements. */
export function installTipPlacement(doc = globalThis.document) {
  if (installed || !doc) return;
  installed = true;
  const on = (e) => place(e.target?.closest?.('[data-tip]'));
  doc.addEventListener('pointerover', on, { passive: true });
  doc.addEventListener('focusin', on);
}

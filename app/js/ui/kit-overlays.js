// Story Forge UI kit, overlays: Modal, Drawer, Menu, confirm/prompt dialogs and toasts.
// Modals and drawers trap focus, restore it on close, close on Esc and on a scrim click (unless
// `dismissable: false`). Menus are keyboard navigable. Toasts live in an aria-live region.

import { h, doc, dispose, uid } from './kit-core.js';
import { icon } from './icons.js';
import { Button, IconButton, TextInput, TextArea, Field } from './kit-controls.js';
import { Kbd } from './kit-display.js';

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]', 'summary',
].join(',');

/** Open layers (modals and drawers), topmost last. */
const layers = [];
let scrollLocks = 0;
let savedOverflow = '';

/** True when the user (OS) or the app (`<html data-reduce-motion="true">`) asked for less motion. */
export function prefersReducedMotion() {
  const d = globalThis.document;
  const flag = d?.documentElement?.getAttribute?.('data-reduce-motion');
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  try { return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Number of open modal/drawer layers (shortcut scoping uses it). */
export function openLayerCount() {
  return layers.length;
}

/**
 * Close every open modal, drawer and menu, topmost first (0.5.0: the shell calls it when the view
 * changes, so a dialog opened in one view never lingers over the next). Each layer's onClose runs
 * with no result, exactly as if the user pressed Esc. Returns how many layers were closed.
 * @returns {number}
 */
export function closeAllLayers() {
  let n = 0;
  if (openMenu) { openMenu.close(); n++; }
  for (const layer of [...layers].reverse()) {
    if (typeof layer.close === 'function') { layer.close(); n++; }
  }
  return n;
}

function lockScroll() {
  const body = doc().body;
  if (scrollLocks++ === 0 && body) {
    savedOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
  }
}

function unlockScroll() {
  const body = doc().body;
  if (--scrollLocks <= 0) {
    scrollLocks = 0;
    if (body) body.style.overflow = savedOverflow;
  }
}

function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden], [inert]') &&
    (el.offsetParent !== null || el.getClientRects().length > 0));
}

function removeAfter(el, ms) {
  const done = () => { dispose(el); el.remove(); };
  if (prefersReducedMotion() || ms <= 0) { done(); return; }
  setTimeout(done, ms);
}

function toNodes(body) {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return body.split(/\n{2,}/).map((p) => h('p', null, p));
  return body;
}

/**
 * Shared layer machinery for Modal and Drawer.
 * @param {{ scrim: HTMLElement, panel: HTMLElement, dismissable: boolean, onClose?: Function, initialFocus?: string|HTMLElement }} cfg
 */
function openLayer({ scrim, panel, dismissable, onClose, initialFocus }) {
  const d = doc();
  const previous = d.activeElement;
  let closed = false;
  let downOnScrim = false;
  const layer = { scrim, panel, close: null };

  const close = (result) => {
    if (closed) return;
    closed = true;
    const i = layers.indexOf(layer);
    if (i >= 0) layers.splice(i, 1);
    d.removeEventListener('focusin', onFocusIn, true);
    scrim.classList.add('is-closing');
    removeAfter(scrim, 180);
    unlockScroll();
    if (previous && previous.isConnected && typeof previous.focus === 'function') {
      try { previous.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    try { onClose?.(result); } catch (err) { globalThis.console?.error?.(err); }
  };
  layer.close = close;

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      if (dismissable) close();
      return;
    }
    if (e.key === 'Tab') {
      const list = focusables(panel);
      if (!list.length) { e.preventDefault(); panel.focus(); return; }
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && (d.activeElement === first || d.activeElement === panel)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && d.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  const onFocusIn = (e) => {
    if (layers[layers.length - 1] !== layer) return;
    if (scrim.contains(e.target)) return;
    if (e.target.closest?.('.sf-menu, .sf-toasts')) return;
    const list = focusables(panel);
    (list[0] || panel).focus();
  };

  scrim.addEventListener('keydown', onKey);
  scrim.addEventListener('pointerdown', (e) => { downOnScrim = e.target === scrim; });
  scrim.addEventListener('click', (e) => {
    if (e.target === scrim && downOnScrim && dismissable) close();
    downOnScrim = false;
  });

  layers.push(layer);
  lockScroll();
  d.body.appendChild(scrim);
  d.addEventListener('focusin', onFocusIn, true);

  let target = null;
  if (typeof initialFocus === 'string') target = panel.querySelector(initialFocus);
  else if (initialFocus && initialFocus.nodeType) target = initialFocus;
  if (!target) target = panel.querySelector('[autofocus]');
  if (!target) {
    const list = focusables(panel).filter((el) => !el.classList.contains('sf-layer-close'));
    target = list.find((el) => /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) || null;
  }
  try { (target || panel).focus({ preventScroll: true }); } catch { /* ignore */ }
  return close;
}

function actionButtons(actions, api) {
  if (!actions) return null;
  const list = Array.isArray(actions) ? actions : [actions];
  return list.map((a) => {
    if (!a || a.nodeType) return a;
    const btn = Button({
      label: a.label, icon: a.icon, variant: a.variant || 'ghost', disabled: a.disabled, kbd: a.kbd,
      onClick: () => {
        const out = a.onClick?.(api);
        if (out && typeof out.then === 'function') {
          return out.then((v) => { if (v !== false) api.close(v); });
        }
        if (out !== false) api.close(out);
        return undefined;
      },
    });
    if (a.autofocus) btn.setAttribute('autofocus', '');
    return btn;
  });
}

/**
 * Centred glass dialog over a blurred black scrim. Opens immediately.
 * `body`: node, array or string (blank lines -> paragraphs). `actions`: nodes or
 * `{ label, variant, icon, onClick(api), autofocus, disabled, kbd }`; an action closes the modal
 * unless its `onClick` returns (or resolves to) `false`. `size`: sm | md | lg | xl | full.
 * @param {{ title?: string, body?: any, actions?: any[], size?: 'sm'|'md'|'lg'|'xl'|'full', onClose?: (result?: any) => void, dismissable?: boolean, initialFocus?: string|HTMLElement, icon?: string, class?: any }} opts
 * @returns {{ el: HTMLElement, panel: HTMLElement, body: HTMLElement, close(result?: any): void }}
 */
export function Modal({ title, body, actions, size = 'md', onClose, dismissable = true, initialFocus, icon: iconName, class: cls } = {}) {
  const titleId = uid('dlg');
  const api = { el: null, panel: null, body: null, close: () => {} };
  const bodyEl = h('div', { class: 'sf-modal-body' }, toNodes(body));
  const head = title || dismissable
    ? h('header', { class: 'sf-modal-head' },
      iconName ? h('span', { class: 'sf-modal-icon', 'aria-hidden': 'true' }, icon(iconName, { size: 18 })) : null,
      title ? h('h2', { class: 'sf-modal-title', id: titleId }, title) : h('span', { class: 'grow' }),
      dismissable ? IconButton({ icon: 'x', title: 'Close', size: 'sm', class: 'sf-layer-close', tipPos: 'left', onClick: () => api.close() }) : null)
    : null;
  const foot = actions && (!Array.isArray(actions) || actions.length)
    ? h('footer', { class: 'sf-modal-foot' }, actionButtons(actions, api))
    : null;
  const panel = h('div', {
    class: ['sf-modal', `sf-modal--${size}`, cls], role: 'dialog', 'aria-modal': 'true',
    'aria-labelledby': title ? titleId : null, 'aria-label': title ? null : 'Dialog', tabindex: '-1',
  }, head, bodyEl, foot);
  const scrim = h('div', { class: 'sf-scrim sf-scrim--modal' }, panel);
  api.el = scrim;
  api.panel = panel;
  api.body = bodyEl;
  api.close = openLayer({ scrim, panel, dismissable, onClose, initialFocus });
  return api;
}

/**
 * Side sheet (right, left or bottom) over a light scrim. Same focus/Esc/scrim rules as Modal.
 * @param {{ side?: 'right'|'left'|'bottom', title?: string, body?: any, actions?: any[], onClose?: (result?: any) => void, dismissable?: boolean, size?: string, initialFocus?: string|HTMLElement, class?: any }} opts
 * @returns {{ el: HTMLElement, panel: HTMLElement, body: HTMLElement, close(result?: any): void }}
 */
export function Drawer({ side = 'right', title, body, actions, onClose, dismissable = true, size, initialFocus, class: cls } = {}) {
  const titleId = uid('drw');
  const api = { el: null, panel: null, body: null, close: () => {} };
  const bodyEl = h('div', { class: 'sf-drawer-body scroll' }, toNodes(body));
  const panel = h('aside', {
    class: ['sf-drawer', `sf-drawer--${side}`, cls], role: 'dialog', 'aria-modal': 'true',
    'aria-labelledby': title ? titleId : null, 'aria-label': title ? null : 'Panel', tabindex: '-1',
    style: size ? { '--drawer-size': size } : null,
  },
  side === 'bottom' ? h('div', { class: 'sf-drawer-grip', 'aria-hidden': 'true' }) : null,
  h('header', { class: 'sf-drawer-head' },
    title ? h('h2', { class: 'sf-drawer-title', id: titleId }, title) : h('span', { class: 'grow' }),
    dismissable ? IconButton({ icon: 'x', title: 'Close', size: 'sm', class: 'sf-layer-close', tipPos: 'left', onClick: () => api.close() }) : null),
  bodyEl,
  actions && actions.length ? h('footer', { class: 'sf-drawer-foot' }, actionButtons(actions, api)) : null);
  const scrim = h('div', { class: `sf-scrim sf-scrim--drawer sf-scrim--${side}` }, panel);
  api.el = scrim;
  api.panel = panel;
  api.body = bodyEl;
  api.close = openLayer({ scrim, panel, dismissable, onClose, initialFocus });
  return api;
}

// ---------------------------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------------------------

let openMenu = null;
/** Anchors whose menu was just closed by a press on the anchor itself (so the click toggles). */
const closedByAnchor = new WeakMap();

/**
 * Small dense popup menu anchored to an element (or a `{ x, y }` point for context menus).
 * Items: `{ label, icon, onClick, danger, divider, checked, disabled, kbd, hint }`; `divider: true`
 * alone draws a separator. Arrow keys / Home / End move, Enter/Space activate, Esc/Tab close,
 * typing jumps to the next item starting with that letter. Focus returns to the anchor.
 * Only one menu is open at a time.
 * @param {HTMLElement|{x: number, y: number}} anchor
 * @param {Array<{ label?: string, icon?: string, onClick?: Function, danger?: boolean, divider?: boolean, checked?: boolean, disabled?: boolean, kbd?: string, hint?: string }>} items
 * @param {{ align?: 'start'|'end', minWidth?: number, onClose?: Function, label?: string }} [opts]
 * @returns {{ el: HTMLElement, close(): void }}
 */
export function Menu(anchor, items = [], { align = 'start', minWidth, onClose, label } = {}) {
  const anchorEl = anchor && anchor.nodeType ? anchor : null;
  if (anchorEl && Date.now() - (closedByAnchor.get(anchorEl) || 0) < 400) {
    closedByAnchor.delete(anchorEl);
    return { el: null, close() {} };
  }
  if (openMenu) openMenu.close();
  const d = doc();
  const win = globalThis;
  const previous = anchorEl || d.activeElement;
  const hasChecks = items.some((it) => it && typeof it.checked === 'boolean');
  const buttons = [];
  const el = h('div', { class: 'sf-menu', role: 'menu', 'aria-label': label || null, tabindex: '-1', style: minWidth ? { minWidth: minWidth + 'px' } : null });
  for (const it of items) {
    if (!it) continue;
    if (it.divider && !it.label) { el.appendChild(h('div', { class: 'sf-menu-sep', role: 'separator' })); continue; }
    const checkable = typeof it.checked === 'boolean';
    const b = h('button', {
      type: 'button',
      class: ['sf-menu-item', it.danger && 'is-danger'],
      role: checkable ? 'menuitemcheckbox' : 'menuitem',
      'aria-checked': checkable ? String(it.checked) : null,
      tabindex: '-1',
      disabled: it.disabled || null,
    },
    hasChecks ? h('span', { class: 'sf-menu-check', 'aria-hidden': 'true' }, it.checked ? icon('check', { size: 14 }) : null) : null,
    it.icon ? icon(it.icon, { size: 15, class: 'sf-menu-icon' }) : null,
    h('span', { class: 'sf-menu-label' }, it.label ?? ''),
    it.hint ? h('span', { class: 'sf-menu-hint' }, it.hint) : null,
    it.kbd ? Kbd(it.kbd) : null);
    b.addEventListener('click', () => {
      if (b.disabled) return;
      close();
      try { it.onClick?.(); } catch (err) { globalThis.console?.error?.(err); }
    });
    b.addEventListener('pointermove', () => { if (d.activeElement !== b) b.focus({ preventScroll: true }); });
    if (it.divider) el.appendChild(h('div', { class: 'sf-menu-sep', role: 'separator' }));
    el.appendChild(b);
    buttons.push(b);
  }

  let closed = false;
  let typed = '';
  let typedAt = 0;
  const enabled = () => buttons.filter((b) => !b.disabled);
  const move = (dir) => {
    const list = enabled();
    if (!list.length) return;
    let i = list.indexOf(d.activeElement);
    if (dir === 'first') i = 0;
    else if (dir === 'last') i = list.length - 1;
    else i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    list[i].focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Home') { e.preventDefault(); move('first'); }
    else if (e.key === 'End') { e.preventDefault(); move('last'); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') { e.preventDefault(); close(); }
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed = now - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
      typedAt = now;
      const list = enabled();
      const start = Math.max(0, list.indexOf(d.activeElement));
      const order = [...list.slice(start + (typed.length === 1 ? 1 : 0)), ...list.slice(0, start + (typed.length === 1 ? 1 : 0))];
      const hit = order.find((b) => (b.querySelector('.sf-menu-label')?.textContent || '').toLowerCase().startsWith(typed));
      if (hit) hit.focus({ preventScroll: true });
    }
  };
  const onDown = (e) => {
    if (el.contains(e.target)) return;
    if (anchorEl && anchorEl.contains(e.target)) { closedByAnchor.set(anchorEl, Date.now()); close(); return; }
    close(false);
  };
  const onWin = () => place();

  const close = (restore = true) => {
    if (closed) return;
    closed = true;
    if (openMenu === api) openMenu = null;
    d.removeEventListener('pointerdown', onDown, true);
    win.removeEventListener?.('resize', onWin);
    el.classList.add('is-closing');
    removeAfter(el, 120);
    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'false');
    if (restore && previous && previous.isConnected && previous.focus) {
      try { previous.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    try { onClose?.(); } catch (err) { globalThis.console?.error?.(err); }
  };
  const api = { el, close: () => close() };

  el.addEventListener('keydown', onKey);
  d.body.appendChild(el);

  // Position: below the anchor (or at the point), flipped above / clamped into the viewport.
  // Re-run on window resize so the menu follows its anchor instead of closing.
  const place = () => {
    const vw = win.innerWidth || 1280;
    const vh = win.innerHeight || 720;
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : { left: anchor?.x || 0, right: anchor?.x || 0, top: anchor?.y || 0, bottom: anchor?.y || 0 };
    const mw = el.offsetWidth || 200;
    const mh = el.offsetHeight || 200;
    let left = align === 'end' ? rect.right - mw : rect.left;
    let top = rect.bottom + 4;
    const above = top + mh > vh - 8 && rect.top - mh - 4 > 8;
    if (above) top = rect.top - mh - 4;
    el.classList.toggle('is-above', above);
    left = Math.max(8, Math.min(left, vw - mw - 8));
    top = Math.max(8, Math.min(top, vh - mh - 8));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  };
  place();
  if (anchorEl) { anchorEl.setAttribute('aria-haspopup', 'menu'); anchorEl.setAttribute('aria-expanded', 'true'); }

  d.addEventListener('pointerdown', onDown, true);
  win.addEventListener?.('resize', onWin);
  const first = enabled()[0];
  try { (first || el).focus({ preventScroll: true }); } catch { /* ignore */ }
  openMenu = api;
  return api;
}

// ---------------------------------------------------------------------------------------------
// Dialog helpers
// ---------------------------------------------------------------------------------------------

/**
 * Ask yes/no. Resolves `true` on confirm, `false` on cancel, Esc or scrim click.
 * @param {{ title?: string, body?: any, confirmLabel?: string, cancelLabel?: string, danger?: boolean }} [opts]
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title = 'Are you sure?', body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    let result = false;
    Modal({
      title, body, size: 'sm', icon: danger ? 'warn' : undefined, class: danger ? 'is-danger' : null,
      actions: [
        { label: cancelLabel, variant: 'quiet', onClick: () => { result = false; } },
        { label: confirmLabel, variant: danger ? 'danger' : 'primary', autofocus: true, onClick: () => { result = true; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

/**
 * Ask for a line (or block, with `multiline`) of text. Resolves the text on OK (Enter, or
 * Ctrl+Enter when multiline) and `null` on cancel, Esc or scrim click.
 * @param {{ title?: string, label?: string, value?: string, multiline?: boolean, placeholder?: string, confirmLabel?: string, hint?: string }} [opts]
 * @returns {Promise<string|null>}
 */
export function promptDialog({ title = 'Enter a value', label, value = '', multiline = false, placeholder, confirmLabel = 'OK', hint } = {}) {
  return new Promise((resolve) => {
    let result = null;
    let modal = null;
    const submit = () => { result = control.getValue(); modal?.close(); };
    const control = multiline
      ? TextArea({ value, placeholder, rows: 5, autosize: true, maxRows: 14, autofocus: true, onSubmit: submit })
      : TextInput({ value, placeholder, autofocus: true, onEnter: submit });
    const field = Field({ label, hint: hint || (multiline ? null : null) }, control);
    modal = Modal({
      title, size: multiline ? 'md' : 'sm', body: field,
      actions: [
        { label: 'Cancel', variant: 'quiet', onClick: () => { result = null; } },
        { label: confirmLabel, variant: 'primary', kbd: multiline ? 'ctrl+enter' : undefined, onClick: () => { result = control.getValue(); } },
      ],
      onClose: () => resolve(result),
      initialFocus: control,
    });
    if (!multiline && control.select) { try { control.select(); } catch { /* ignore */ } }
  });
}

// ---------------------------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------------------------

const TOAST_ICONS = { info: 'info', ok: 'check', warn: 'warn', danger: 'warn' };
const MAX_TOASTS = 4;

function toastRegion() {
  const d = doc();
  let region = d.querySelector('.sf-toasts');
  if (!region) {
    region = h('div', { class: 'sf-toasts', role: 'region', 'aria-label': 'Notifications' },
      h('div', { class: 'sf-toasts-polite', 'aria-live': 'polite', 'aria-relevant': 'additions' }),
      h('div', { class: 'sf-toasts-alert', 'aria-live': 'assertive', 'aria-relevant': 'additions' }));
    d.body.appendChild(region);
  }
  return region;
}

/**
 * Show a toast at the bottom centre. `ms: 0` keeps it until closed; hovering pauses the timer.
 * Danger toasts go to an assertive live region, others to a polite one.
 * @param {string|Node} message
 * @param {{ tone?: 'info'|'ok'|'warn'|'danger', action?: { label: string, onClick: Function }, ms?: number, icon?: string }} [opts]
 * @returns {{ el: HTMLElement, close(): void }}
 */
export function toast(message, { tone = 'info', action, ms = 4500, icon: iconName } = {}) {
  const region = toastRegion();
  const lane = region.querySelector(tone === 'danger' ? '.sf-toasts-alert' : '.sf-toasts-polite');
  let timer = null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    el.classList.add('is-closing');
    removeAfter(el, 180);
  };
  const el = h('div', { class: ['sf-toast', `sf-toast--${tone}`], role: tone === 'danger' ? 'alert' : 'status' },
    h('span', { class: 'sf-toast-icon', 'aria-hidden': 'true' }, icon(iconName || TOAST_ICONS[tone] || 'info', { size: 16 })),
    h('div', { class: 'sf-toast-msg' }, message),
    action ? Button({ label: action.label, variant: 'quiet', size: 'sm', class: 'sf-toast-action', onClick: () => { close(); action.onClick?.(); } }) : null,
    IconButton({ icon: 'x', title: 'Dismiss', size: 'sm', onClick: close }));
  const arm = () => { if (ms > 0) timer = setTimeout(close, ms); };
  el.addEventListener('pointerenter', () => clearTimeout(timer));
  el.addEventListener('pointerleave', () => { if (!closed) arm(); });
  el.addEventListener('focusin', () => clearTimeout(timer));
  lane.appendChild(el);
  const all = region.querySelectorAll('.sf-toast:not(.is-closing)');
  if (all.length > MAX_TOASTS) {
    for (let i = 0; i < all.length - MAX_TOASTS; i++) {
      all[i].classList.add('is-closing');
      removeAfter(all[i], 180);
    }
  }
  arm();
  return { el, close };
}

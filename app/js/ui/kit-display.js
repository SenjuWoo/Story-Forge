// Story Forge UI kit, display: indicators (Spinner, Kbd, Badge, Meter) and surfaces (Card,
// EmptyState). Importing this module touches no DOM.

import { h, effect, isSignal, onCleanup } from './kit-core.js';
import { icon } from './icons.js';
import { Button } from './kit-controls.js';

let macCache = null;

/** True on Apple platforms (used for shortcut display and Ctrl/Meta matching). */
export function isMac() {
  if (macCache !== null) return macCache;
  const nav = globalThis.navigator;
  const p = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '';
  macCache = /mac|iphone|ipad|ipod/i.test(p);
  return macCache;
}

// ---------------------------------------------------------------------------------------------
// Indicators
// ---------------------------------------------------------------------------------------------

/**
 * Small activity spinner (role="status").
 * @param {{ size?: number, label?: string }} [opts]
 * @returns {HTMLElement}
 */
export function Spinner({ size = 16, label = 'Loading' } = {}) {
  const svg = h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', 'aria-hidden': 'true', class: 'sf-spinner-svg' },
    h('circle', { ns: 'http://www.w3.org/2000/svg', cx: 12, cy: 12, r: 9, class: 'sf-spinner-track' }),
    h('circle', { ns: 'http://www.w3.org/2000/svg', cx: 12, cy: 12, r: 9, class: 'sf-spinner-arc', pathLength: 100 }));
  return h('span', { class: 'sf-spinner', role: 'status', 'aria-label': label, style: { '--size': size + 'px' } }, svg);
}

const KEY_LABELS = {
  ctrl: 'Ctrl', control: 'Ctrl', mod: 'Ctrl', meta: 'Win', cmd: '⌘', alt: 'Alt', option: 'Alt', shift: 'Shift',
  enter: 'Enter', return: 'Enter', esc: 'Esc', escape: 'Esc', space: 'Space', tab: 'Tab',
  backspace: '⌫', delete: 'Del', up: '↑', down: '↓', left: '←', right: '→',
  arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
};
const MAC_LABELS = { ctrl: '⌘', control: '⌘', mod: '⌘', meta: '⌘', alt: '⌥', option: '⌥', shift: '⇧', enter: '↩', return: '↩' };

/**
 * Keyboard shortcut display. `keys`: `'ctrl+enter'`, `['ctrl', 'k']` or `'ctrl+k, esc'`.
 * Ctrl shows as ⌘ on Apple platforms.
 * @param {string|string[]} keys
 * @returns {HTMLElement}
 */
export function Kbd(keys) {
  const combos = Array.isArray(keys) ? [keys] : String(keys || '').split(/\s*,\s*/).map((c) => c.split('+'));
  const mac = isMac();
  const out = h('span', { class: 'sf-kbd' });
  combos.forEach((parts, i) => {
    if (i > 0) out.appendChild(h('span', { class: 'sf-kbd-or' }, '/'));
    for (const raw of parts) {
      const k = String(raw).trim().toLowerCase();
      if (!k && raw !== ' ') continue;
      const label = (mac && MAC_LABELS[k]) || KEY_LABELS[k] || (k.length === 1 ? k.toUpperCase() : raw);
      out.appendChild(h('kbd', null, label));
    }
  });
  return out;
}

/**
 * Small status label.
 * @param {{ label: string, tone?: 'neutral'|'accent'|'ok'|'warn'|'danger', icon?: string, dot?: boolean, title?: string }} opts
 * @returns {HTMLElement}
 */
export function Badge({ label, tone = 'neutral', icon: iconName, dot = false, title } = {}) {
  return h('span', { class: ['sf-badge', `sf-badge--${tone}`], 'data-tip': title || null },
    dot ? h('span', { class: 'sf-badge-dot', 'aria-hidden': 'true' }) : null,
    iconName ? icon(iconName, { size: 12 }) : null,
    h('span', null, label));
}

/**
 * Thin progress/level meter (role="meter"). `tone: 'auto'` turns warn at 75% and danger at 90%.
 * Returns the element with `setValue(value, max?)`.
 * @param {{ value?: number, max?: number, label?: string, tone?: 'accent'|'ok'|'warn'|'danger'|'auto', format?: (v: number, max: number) => string, showValue?: boolean }} opts
 * @returns {HTMLElement & { setValue(v: number, max?: number): void }}
 */
export function Meter({ value = 0, max = 100, label, tone = 'accent', format, showValue = true } = {}) {
  const fill = h('span', { class: 'sf-meter-fill' });
  const valueEl = h('span', { class: 'sf-meter-value mono' });
  const el = h('div', { class: 'sf-meter', role: 'meter', 'aria-valuemin': 0, 'aria-label': label || null },
    label || showValue ? h('div', { class: 'sf-meter-head' }, label ? h('span', { class: 'sf-meter-label' }, label) : null, showValue ? valueEl : null) : null,
    h('div', { class: 'sf-meter-track' }, fill));
  let curMax = max;
  const apply = (v) => {
    const m = curMax > 0 ? curMax : 1;
    const ratio = Math.max(0, Math.min(1, (Number(v) || 0) / m));
    fill.style.setProperty('width', (ratio * 100).toFixed(2) + '%');
    let t = tone;
    if (tone === 'auto') t = ratio >= 0.9 ? 'danger' : ratio >= 0.75 ? 'warn' : 'ok';
    el.setAttribute('data-tone', t);
    el.setAttribute('aria-valuenow', String(v));
    el.setAttribute('aria-valuemax', String(m));
    const txt = format ? format(Number(v) || 0, m) : `${Math.round(ratio * 100)}%`;
    valueEl.textContent = txt;
    el.setAttribute('aria-valuetext', txt);
  };
  el.setValue = (v, newMax) => { if (newMax !== undefined) curMax = newMax; apply(v); };
  if (isSignal(value)) onCleanup(el, effect(() => apply(value.get()))); else apply(value);
  return el;
}

// ---------------------------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------------------------

/**
 * Card. `media` is a node or an image URL (cover, lazy). With `onClick` the title becomes a button
 * stretched over the whole card (actions stay clickable above it). `accent` draws a thin top line.
 * @param {{ title?: string, subtitle?: string, media?: Node|string, actions?: Node|Node[], onClick?: (e: Event) => void, accent?: string, body?: any, ratio?: string, class?: any }} opts
 * @returns {HTMLElement}
 */
export function Card({ title, subtitle, media, actions, onClick, accent, body, ratio, class: cls } = {}) {
  const mediaEl = media
    ? h('div', { class: 'sf-card-media', style: ratio ? { '--card-ratio': ratio } : null },
      typeof media === 'string' ? h('img', { src: media, alt: '', loading: 'lazy', decoding: 'async' }) : media)
    : null;
  const titleInner = onClick
    ? h('button', { type: 'button', class: 'sf-card-hit', onClick }, title || 'Open')
    : title;
  const el = h('article', {
    class: ['sf-card', onClick && 'sf-card--click', accent && 'sf-card--accent', cls],
    style: accent ? { '--card-accent': accent } : null,
  },
  mediaEl,
  h('div', { class: 'sf-card-body' },
    title || onClick ? h('h3', { class: ['sf-card-title', !title && 'sr-only'] }, titleInner) : null,
    subtitle ? h('p', { class: 'sf-card-sub' }, subtitle) : null,
    body ?? null),
  actions ? h('div', { class: 'sf-card-actions' }, actions) : null);
  return el;
}

/**
 * Empty state with one primary action. `action` is a node or `{ label, icon, onClick }`;
 * `secondary` likewise (rendered as a quiet button).
 * @param {{ icon?: string, title: string, body?: string, action?: any, secondary?: any, class?: any }} opts
 * @returns {HTMLElement}
 */
export function EmptyState({ icon: iconName = 'feather', title, body, action, secondary, class: cls } = {}) {
  const toBtn = (a, variant) => (a && !a.nodeType ? Button({ variant, ...a }) : a || null);
  return h('div', { class: ['sf-empty', cls] },
    h('div', { class: 'sf-empty-icon', 'aria-hidden': 'true' }, icon(iconName, { size: 22 })),
    h('h3', { class: 'sf-empty-title' }, title),
    body ? h('p', { class: 'sf-empty-body' }, body) : null,
    action || secondary ? h('div', { class: 'sf-empty-actions' }, toBtn(action, 'primary'), toBtn(secondary, 'quiet')) : null);
}

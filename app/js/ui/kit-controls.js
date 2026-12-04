// Story Forge UI kit, controls: buttons, form fields, choice groups and tabs.
// Every value control returns its root element with `getValue()` / `setValue(v)` attached; a
// `value` / `checked` option may be a signal, which binds both ways.

import { h, effect, isSignal, onCleanup, uid } from './kit-core.js';
import { icon } from './icons.js';
import { Spinner, Kbd } from './kit-display.js';

function isThenable(v) {
  return !!v && typeof v.then === 'function';
}

/** Two-way binding helper: returns [initialValue, writeBack(v)] and calls `apply` on signal changes. */
function bindValue(el, source, apply) {
  if (!isSignal(source)) return [source, () => {}];
  const stop = effect(() => { apply(source.get()); });
  onCleanup(el, stop);
  return [source.peek ? source.peek() : source.get(), (v) => source.set(v)];
}

function bindFlag(el, source, apply) {
  if (isSignal(source) || typeof source === 'function') {
    const stop = effect(() => { apply(!!(isSignal(source) ? source.get() : source())); });
    onCleanup(el, stop);
  } else {
    apply(!!source);
  }
}

function normOptions(options) {
  return (options || []).map((o) => (o !== null && typeof o === 'object' ? o : { value: o, label: String(o) }));
}

// ---------------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------------

/**
 * Button. Variants: primary (accent fill), ghost (hairline, default), quiet (text until hover),
 * danger. Sizes sm 28 px, md 32 px, lg 38 px. `disabled` and `busy` may be signals. When
 * `onClick` returns a promise the button is busy until it settles. `title` becomes a CSS tooltip
 * (and the accessible name when there is no label). `kbd` shows a shortcut hint.
 * Returns the <button> with `setBusy(b)`, `setDisabled(b)`, `setLabel(text)`.
 * @param {{ label?: string, icon?: string, iconRight?: string, variant?: 'primary'|'ghost'|'quiet'|'danger', size?: 'sm'|'md'|'lg', onClick?: (e: Event) => any, disabled?: any, busy?: any, title?: string, kbd?: string, type?: string, class?: any, tipPos?: string }} opts
 * @returns {HTMLButtonElement & { setBusy(b: boolean): void, setDisabled(b: boolean): void, setLabel(t: string): void }}
 */
export function Button({ label = '', icon: iconName, iconRight, variant = 'ghost', size = 'md', onClick, disabled = false,
  busy = false, title, kbd, type = 'button', class: cls, tipPos } = {}) {
  const iconSize = size === 'sm' ? 14 : size === 'lg' ? 18 : 16;
  const labelEl = h('span', { class: 'sf-btn-label' }, label);
  const hasLabel = isSignal(label) || typeof label === 'function' || (label !== '' && label !== null && label !== undefined);
  let spin = null;
  let isBusy = false;
  const btn = h('button', {
    type,
    class: ['sf-btn', `sf-btn--${variant}`, `sf-btn--${size}`, !hasLabel && 'sf-btn--icon-only', cls],
    'data-tip': title || null,
    'data-tip-pos': tipPos || null,
    'aria-label': !hasLabel && title ? title : null,
    onClick: (e) => {
      if (btn.disabled || isBusy) { e.preventDefault(); return; }
      const out = onClick?.(e);
      if (isThenable(out) && !isSignal(busy)) {
        btn.setBusy(true);
        out.then(() => btn.setBusy(false), () => btn.setBusy(false));
      }
    },
  },
  iconName ? icon(iconName, { size: iconSize, class: 'sf-btn-icon' }) : null,
  hasLabel ? labelEl : null,
  iconRight ? icon(iconRight, { size: iconSize, class: 'sf-btn-icon-r' }) : null,
  kbd ? Kbd(kbd) : null);

  btn.setBusy = (b) => {
    isBusy = !!b;
    btn.setAttribute('aria-busy', isBusy ? 'true' : 'false');
    btn.classList.toggle('is-busy', isBusy);
    if (isBusy && !spin) {
      spin = Spinner({ size: iconSize, label: 'Working' });
      spin.classList.add('sf-btn-spin');
      btn.insertBefore(spin, btn.firstChild);
    } else if (!isBusy && spin) {
      spin.remove();
      spin = null;
    }
  };
  btn.setDisabled = (b) => { btn.disabled = !!b; };
  btn.setLabel = (t) => { labelEl.textContent = String(t); };
  bindFlag(btn, disabled, (b) => { btn.disabled = b; });
  bindFlag(btn, busy, (b) => btn.setBusy(b));
  return btn;
}

/**
 * Square icon-only button with a CSS tooltip and `aria-label` from `title`. `active` (boolean or
 * signal) sets `aria-pressed`, making it a toggle. Returns the <button> with `setActive(b)`.
 * @param {{ icon: string, title: string, onClick?: (e: Event) => any, active?: any, variant?: 'quiet'|'ghost'|'primary'|'danger', size?: 'sm'|'md'|'lg', disabled?: any, tipPos?: 'top'|'bottom'|'left'|'right', badge?: string|number, class?: any }} opts
 * @returns {HTMLButtonElement & { setActive(b: boolean): void }}
 */
export function IconButton({ icon: iconName, title, onClick, active, variant = 'quiet', size = 'md', disabled = false,
  tipPos, badge, class: cls } = {}) {
  const btn = h('button', {
    type: 'button',
    class: ['sf-iconbtn', `sf-iconbtn--${variant}`, `sf-iconbtn--${size}`, cls],
    'aria-label': title || iconName,
    'data-tip': title || null,
    'data-tip-pos': tipPos || null,
    onClick: (e) => { if (!btn.disabled) onClick?.(e); },
  }, icon(iconName, { size: size === 'sm' ? 16 : size === 'lg' ? 20 : 18 }),
  badge !== undefined && badge !== null && badge !== '' ? h('span', { class: 'sf-iconbtn-badge' }, String(badge)) : null);
  btn.setActive = (b) => { btn.setAttribute('aria-pressed', b ? 'true' : 'false'); };
  if (active !== undefined) bindFlag(btn, active, (b) => btn.setActive(b));
  bindFlag(btn, disabled, (b) => { btn.disabled = b; });
  return btn;
}

// ---------------------------------------------------------------------------------------------
// Form fields
// ---------------------------------------------------------------------------------------------

const GROUP_ROLES = new Set(['radiogroup', 'group', 'tablist', 'listbox', 'toolbar']);

function findControl(control) {
  if (!control || !control.getAttribute) return null;
  if (GROUP_ROLES.has(control.getAttribute('role'))) return { el: control, group: true };
  const tag = (control.tagName || '').toLowerCase();
  if (['input', 'select', 'textarea', 'button'].includes(tag)) return { el: control, group: false };
  const inner = control.querySelector?.('input, select, textarea, [role="switch"], button');
  return inner ? { el: inner, group: false } : { el: control, group: true };
}

/**
 * Labelled form row. Wires `<label for>` to the control (or `aria-labelledby` for groups such as
 * Chips/Segmented), the hint and error via `aria-describedby`, and `aria-invalid` on error.
 * `error` may be a string or a signal. Returns the wrapper with `setError(msg|null)`.
 * @param {{ label?: string, hint?: string, error?: any, inline?: boolean, class?: any }} opts
 * @param {HTMLElement} control
 * @returns {HTMLElement & { setError(msg: string|null): void }}
 */
export function Field({ label, hint, error, inline = false, class: cls } = {}, control) {
  const found = findControl(control);
  const target = found?.el;
  let cid = target?.getAttribute?.('id');
  if (target && !cid) { cid = uid('field'); target.setAttribute('id', cid); }
  const labelId = uid('lbl');
  const hintId = hint ? uid('hint') : null;
  const errId = uid('err');
  let labelEl = null;
  if (label) {
    labelEl = found?.group
      ? h('span', { class: 'sf-label', id: labelId }, label)
      : h('label', { class: 'sf-label', for: cid, id: labelId }, label);
    if (found?.group && target) target.setAttribute('aria-labelledby', labelId);
  }
  const errText = h('span', null);
  const errEl = h('div', { class: 'sf-error', id: errId, hidden: true }, icon('warn', { size: 13 }), errText);
  const hintEl = hint ? h('div', { class: 'sf-hint', id: hintId }, hint) : null;
  const el = h('div', { class: ['sf-field', inline && 'sf-field--inline', cls] },
    inline ? null : labelEl,
    inline ? h('div', { class: 'sf-field-inline' }, labelEl, h('div', { class: 'sf-field-control' }, control)) : control,
    hintEl, errEl);
  const describe = (hasErr) => {
    if (!target) return;
    const ids = [hintId, hasErr ? errId : null].filter(Boolean).join(' ');
    if (ids) target.setAttribute('aria-describedby', ids); else target.removeAttribute('aria-describedby');
    if (hasErr) target.setAttribute('aria-invalid', 'true'); else target.removeAttribute('aria-invalid');
  };
  el.setError = (msg) => {
    const has = msg !== null && msg !== undefined && msg !== '' && msg !== false;
    errText.textContent = has ? String(msg) : '';
    errEl.hidden = !has;
    el.classList.toggle('is-invalid', has);
    describe(has);
  };
  if (isSignal(error)) {
    onCleanup(el, effect(() => el.setError(error.get())));
  } else {
    el.setError(error);
  }
  return el;
}

/**
 * Single-line text input. `value` may be a signal (two-way). `onEnter` fires on Enter (not while
 * composing). Returns the <input> with `getValue()` / `setValue(v)`.
 * @param {{ value?: any, placeholder?: string, type?: string, onInput?: (v: string, e: Event) => void, onChange?: (v: string, e: Event) => void, onEnter?: (v: string, e: KeyboardEvent) => void, id?: string, name?: string, disabled?: any, autofocus?: boolean, maxlength?: number, mono?: boolean, size?: 'sm'|'md', autocomplete?: string, spellcheck?: boolean, class?: any, ariaLabel?: string }} opts
 * @returns {HTMLInputElement & { getValue(): string, setValue(v: string): void }}
 */
export function TextInput({ value = '', placeholder, type = 'text', onInput, onChange, onEnter, id, name, disabled = false,
  autofocus = false, maxlength, mono = false, size = 'md', autocomplete = 'off', spellcheck, class: cls, ariaLabel } = {}) {
  const el = h('input', {
    type, id, name, placeholder, maxlength, autocomplete,
    spellcheck: spellcheck === undefined ? null : String(spellcheck),
    autofocus: autofocus || null,
    'aria-label': ariaLabel || null,
    class: ['sf-input', `sf-input--${size}`, mono && 'mono', cls],
  });
  const [initial, write] = bindValue(el, value, (v) => { if (el.value !== String(v ?? '')) el.value = String(v ?? ''); });
  el.value = String(initial ?? '');
  el.addEventListener('input', (e) => { write(el.value); onInput?.(el.value, e); });
  el.addEventListener('change', (e) => onChange?.(el.value, e));
  if (onEnter) {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) { e.preventDefault(); onEnter(el.value, e); }
    });
  }
  bindFlag(el, disabled, (b) => { el.disabled = b; });
  el.getValue = () => el.value;
  el.setValue = (v) => { el.value = String(v ?? ''); write(el.value); };
  return el;
}

/**
 * Multi-line text area. `autosize` grows it with its content up to `maxRows`. `onSubmit` fires on
 * Ctrl/Cmd+Enter. `value` may be a signal. Returns the <textarea> with `getValue()` / `setValue(v)`
 * / `resize()`.
 * @param {{ value?: any, placeholder?: string, rows?: number, maxRows?: number, autosize?: boolean, onInput?: (v: string, e: Event) => void, onChange?: (v: string, e: Event) => void, onSubmit?: (v: string, e: KeyboardEvent) => void, id?: string, name?: string, disabled?: any, autofocus?: boolean, mono?: boolean, read?: boolean, spellcheck?: boolean, maxlength?: number, class?: any, ariaLabel?: string }} opts
 * @returns {HTMLTextAreaElement & { getValue(): string, setValue(v: string): void, resize(): void }}
 */
export function TextArea({ value = '', placeholder, rows = 3, maxRows = 16, autosize = false, onInput, onChange, onSubmit,
  id, name, disabled = false, autofocus = false, mono = false, read = false, spellcheck, maxlength, class: cls, ariaLabel } = {}) {
  const el = h('textarea', {
    id, name, placeholder, rows, maxlength,
    spellcheck: spellcheck === undefined ? null : String(spellcheck),
    autofocus: autofocus || null,
    'aria-label': ariaLabel || null,
    class: ['sf-textarea', mono && 'mono', read && 'sf-textarea--read', autosize && 'sf-textarea--auto', cls],
  });
  const resize = () => {
    if (!autosize || !el.isConnected || !globalThis.getComputedStyle) return;
    const cs = globalThis.getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || 20;
    const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) +
      (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    el.style.height = 'auto';
    const max = line * maxRows + pad;
    const next = Math.min(el.scrollHeight + (parseFloat(cs.borderTopWidth) || 0) * 2, max);
    el.style.height = `${Math.max(next, line * rows + pad)}px`;
    el.style.overflowY = el.scrollHeight + 2 > max ? 'auto' : 'hidden';
  };
  const [initial, write] = bindValue(el, value, (v) => {
    if (el.value !== String(v ?? '')) { el.value = String(v ?? ''); resize(); }
  });
  el.value = String(initial ?? '');
  el.addEventListener('input', (e) => { write(el.value); resize(); onInput?.(el.value, e); });
  el.addEventListener('change', (e) => onChange?.(el.value, e));
  if (onSubmit) {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); onSubmit(el.value, e); }
    });
  }
  if (autosize) {
    el.addEventListener('focus', resize);
    const raf = globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    let tries = 0;
    const settle = () => { if (el.isConnected) resize(); else if (++tries < 60) raf(settle); };
    raf(settle);
  }
  bindFlag(el, disabled, (b) => { el.disabled = b; });
  el.getValue = () => el.value;
  el.setValue = (v) => { el.value = String(v ?? ''); write(el.value); resize(); };
  el.resize = resize;
  return el;
}

/**
 * Native select with a styled shell. Option values may be any type (mapped by index). `hint` is
 * appended to the option text. `options` and `value` may be signals. Returns the wrapper with
 * `getValue()` / `setValue(v)` / `setOptions(list)` and `.select` (the <select>).
 * @param {{ value?: any, options: Array<{ value: any, label: string, hint?: string, disabled?: boolean }|string>, onChange?: (v: any, e: Event) => void, id?: string, disabled?: any, size?: 'sm'|'md', class?: any, ariaLabel?: string }} opts
 * @returns {HTMLElement & { getValue(): any, setValue(v: any): void, setOptions(list: any[]): void, select: HTMLSelectElement }}
 */
export function Select({ value, options = [], onChange, id, disabled = false, size = 'md', class: cls, ariaLabel } = {}) {
  const select = h('select', { id, class: 'sf-select-el', 'aria-label': ariaLabel || null });
  const el = h('span', { class: ['sf-select', `sf-select--${size}`, cls] }, select, icon('chevron-down', { size: 14, class: 'sf-select-chev' }));
  let opts = [];
  let current = isSignal(value) ? value.peek?.() ?? value.get() : value;
  const sync = () => {
    const i = opts.findIndex((o) => Object.is(o.value, current) || o.value === current);
    select.selectedIndex = i;
  };
  const setOptions = (list) => {
    opts = normOptions(list);
    while (select.firstChild) select.removeChild(select.firstChild);
    opts.forEach((o, i) => {
      select.appendChild(h('option', { value: String(i), disabled: o.disabled || null }, o.hint ? `${o.label}  ·  ${o.hint}` : o.label));
    });
    sync();
  };
  if (isSignal(options)) onCleanup(el, effect(() => setOptions(options.get()))); else setOptions(options);
  const [, write] = bindValue(el, value, (v) => { current = v; sync(); });
  select.addEventListener('change', (e) => {
    const o = opts[select.selectedIndex];
    current = o ? o.value : undefined;
    write(current);
    onChange?.(current, e);
  });
  bindFlag(el, disabled, (b) => { select.disabled = b; el.classList.toggle('is-disabled', b); });
  el.select = select;
  el.getValue = () => current;
  el.setValue = (v) => { current = v; sync(); write(v); };
  el.setOptions = setOptions;
  return el;
}

/**
 * On/off switch (`<button role="switch" aria-checked>`) with an optional clickable label.
 * `checked` may be a signal. Returns the wrapper with `getValue()` / `setValue(b)`.
 * @param {{ checked?: any, label?: string, onChange?: (b: boolean) => void, disabled?: any, id?: string, class?: any }} opts
 * @returns {HTMLElement & { getValue(): boolean, setValue(b: boolean): void }}
 */
export function Toggle({ checked = false, label, onChange, disabled = false, id, class: cls } = {}) {
  const sid = id || uid('switch');
  let on = false;
  const sw = h('button', { type: 'button', role: 'switch', id: sid, class: 'sf-switch', 'aria-checked': 'false' },
    h('span', { class: 'sf-switch-knob', 'aria-hidden': 'true' }));
  const el = h('span', { class: ['sf-toggle', cls] }, sw, label ? h('label', { class: 'sf-toggle-label', for: sid }, label) : null);
  const apply = (b) => { on = !!b; sw.setAttribute('aria-checked', on ? 'true' : 'false'); };
  const [initial, write] = bindValue(el, checked, apply);
  apply(initial);
  sw.addEventListener('click', () => {
    if (sw.disabled) return;
    apply(!on);
    write(on);
    onChange?.(on);
  });
  bindFlag(el, disabled, (b) => { sw.disabled = b; el.classList.toggle('is-disabled', b); });
  el.getValue = () => on;
  el.setValue = (b) => { apply(b); write(on); };
  return el;
}

/**
 * Range slider with a live value readout. `onChange` fires continuously while dragging;
 * `onCommit` fires on release. `format(v)` formats the readout. `value` may be a signal.
 * Returns the wrapper with `getValue()` / `setValue(v)` and `.input`.
 * @param {{ value?: any, min?: number, max?: number, step?: number, onChange?: (v: number) => void, onCommit?: (v: number) => void, format?: (v: number) => string, id?: string, disabled?: any, showValue?: boolean, class?: any, ariaLabel?: string }} opts
 * @returns {HTMLElement & { getValue(): number, setValue(v: number): void, input: HTMLInputElement }}
 */
export function Slider({ value = 0, min = 0, max = 100, step = 1, onChange, onCommit, format, id, disabled = false,
  showValue = true, class: cls, ariaLabel } = {}) {
  const input = h('input', { type: 'range', id, min, max, step, class: 'sf-range', 'aria-label': ariaLabel || null });
  const out = h('output', { class: 'sf-slider-value mono', for: id || null });
  const el = h('div', { class: ['sf-slider', cls] }, input, showValue ? out : null);
  const paint = (v) => {
    const n = Number(v);
    const p = max > min ? ((n - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--p', `${Math.max(0, Math.min(100, p)).toFixed(2)}%`);
    const txt = format ? format(n) : String(n);
    out.textContent = txt;
    input.setAttribute('aria-valuetext', txt);
  };
  const [initial, write] = bindValue(el, value, (v) => { if (Number(input.value) !== Number(v)) input.value = String(v); paint(v); });
  input.value = String(initial);
  paint(initial);
  input.addEventListener('input', () => { const v = Number(input.value); paint(v); write(v); onChange?.(v); });
  input.addEventListener('change', () => onCommit?.(Number(input.value)));
  bindFlag(el, disabled, (b) => { input.disabled = b; el.classList.toggle('is-disabled', b); });
  el.input = input;
  el.getValue = () => Number(input.value);
  el.setValue = (v) => { input.value = String(v); paint(v); write(Number(v)); };
  return el;
}

// ---------------------------------------------------------------------------------------------
// Choice groups
// ---------------------------------------------------------------------------------------------

/**
 * Tactile chips (toggle buttons with `aria-pressed`). Single choice by default; `multiple: true`
 * uses an array value. With `required: true` a single choice cannot be cleared. `value` may be a
 * signal. Returns the group with `getValue()` / `setValue(v)`.
 * @param {{ options: Array<{ value: any, label: string, icon?: string, hint?: string, accent?: string }|string>, value?: any, multiple?: boolean, required?: boolean, onChange?: (v: any) => void, size?: 'sm'|'md', class?: any, ariaLabel?: string }} opts
 * @returns {HTMLElement & { getValue(): any, setValue(v: any): void }}
 */
export function Chips({ options = [], value, multiple = false, required = false, onChange, size = 'md', class: cls, ariaLabel } = {}) {
  const opts = normOptions(options);
  const el = h('div', { class: ['sf-chips', `sf-chips--${size}`, cls], role: 'group', 'aria-label': ariaLabel || null });
  let current = multiple ? [] : null;
  const has = (v) => (multiple ? current.some((x) => Object.is(x, v)) : Object.is(current, v));
  const buttons = opts.map((o) => {
    const b = h('button', {
      type: 'button',
      class: 'sf-chip',
      'aria-pressed': 'false',
      'data-tip': o.hint || null,
      style: o.accent ? { '--chip-accent': o.accent } : null,
    }, o.accent ? h('span', { class: 'sf-chip-dot', 'aria-hidden': 'true' }) : null,
    o.icon ? icon(o.icon, { size: 14 }) : null, h('span', null, o.label));
    b.addEventListener('click', () => {
      if (multiple) {
        current = has(o.value) ? current.filter((x) => !Object.is(x, o.value)) : [...current, o.value];
      } else if (has(o.value)) {
        if (required) return;
        current = null;
      } else {
        current = o.value;
      }
      paint();
      write(multiple ? [...current] : current);
      onChange?.(multiple ? [...current] : current);
    });
    el.appendChild(b);
    return b;
  });
  const paint = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', has(opts[i].value) ? 'true' : 'false'));
  const apply = (v) => { current = multiple ? (Array.isArray(v) ? [...v] : []) : (v === undefined ? null : v); paint(); };
  const [initial, write] = bindValue(el, value, apply);
  apply(initial);
  el.getValue = () => (multiple ? [...current] : current);
  el.setValue = (v) => { apply(v); write(multiple ? [...current] : current); };
  return el;
}

function rovingKeys(el, items, onMove) {
  el.addEventListener('keydown', (e) => {
    const idx = items.indexOf(e.target);
    if (idx < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return;
    let guard = items.length;
    while (items[next].disabled && guard-- > 0) next = (next + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 + items.length : 1)) % items.length;
    e.preventDefault();
    items[next].focus();
    onMove(next);
  });
}

/**
 * Segmented control (radiogroup, roving tabindex, arrow keys select). `value` may be a signal.
 * Returns the group with `getValue()` / `setValue(v)`.
 * @param {{ options: Array<{ value: any, label?: string, icon?: string, title?: string, disabled?: boolean }|string>, value?: any, onChange?: (v: any) => void, size?: 'sm'|'md', class?: any, ariaLabel?: string }} opts
 * @returns {HTMLElement & { getValue(): any, setValue(v: any): void }}
 */
export function Segmented({ options = [], value, onChange, size = 'md', class: cls, ariaLabel } = {}) {
  const opts = normOptions(options);
  const el = h('div', { class: ['sf-seg', `sf-seg--${size}`, cls], role: 'radiogroup', 'aria-label': ariaLabel || null });
  let current;
  const items = opts.map((o) => {
    const b = h('button', {
      type: 'button', role: 'radio', class: 'sf-seg-item', 'aria-checked': 'false', tabindex: '-1',
      disabled: o.disabled || null,
      'aria-label': o.label ? null : (o.title || null),
      'data-tip': o.title || null,
    }, o.icon ? icon(o.icon, { size: 15 }) : null, o.label ? h('span', null, o.label) : null);
    b.addEventListener('click', () => choose(o.value, true));
    el.appendChild(b);
    return b;
  });
  const paint = () => {
    let any = false;
    items.forEach((b, i) => {
      const on = Object.is(opts[i].value, current);
      any = any || on;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    if (!any && items[0]) items[0].setAttribute('tabindex', '0');
  };
  const [initial, write] = bindValue(el, value, (v) => { current = v; paint(); });
  const choose = (v, user) => {
    if (Object.is(v, current)) return;
    current = v;
    paint();
    if (user) { write(v); onChange?.(v); }
  };
  current = initial;
  paint();
  rovingKeys(el, items, (i) => choose(opts[i].value, true));
  el.getValue = () => current;
  el.setValue = (v) => { current = v; paint(); write(v); };
  return el;
}

/**
 * Tab strip (role="tablist", roving tabindex, arrow keys / Home / End activate). Each tab gets id
 * `<prefix>-tab-<id>` and `aria-controls="<prefix>-panel-<id>"`; give your panel that id via
 * `el.panelId(id)` and `role="tabpanel"`. `active` may be a signal. Returns the strip with
 * `getValue()` / `setValue(id)` / `panelId(id)` / `tabId(id)`.
 * @param {{ tabs: Array<{ id: string, label: string, icon?: string, badge?: string|number, disabled?: boolean }>, active?: any, onChange?: (id: string) => void, prefix?: string, size?: 'sm'|'md', class?: any, ariaLabel?: string }} opts
 * @returns {HTMLElement & { getValue(): string, setValue(id: string): void, panelId(id: string): string, tabId(id: string): string }}
 */
export function Tabs({ tabs = [], active, onChange, prefix, size = 'md', class: cls, ariaLabel } = {}) {
  const pre = prefix || uid('tabs');
  const el = h('div', { class: ['sf-tabs', `sf-tabs--${size}`, cls], role: 'tablist', 'aria-label': ariaLabel || null });
  let current;
  const items = tabs.map((t) => {
    const b = h('button', {
      type: 'button', role: 'tab', class: 'sf-tab', id: `${pre}-tab-${t.id}`, 'aria-controls': `${pre}-panel-${t.id}`,
      'aria-selected': 'false', tabindex: '-1', disabled: t.disabled || null,
    }, t.icon ? icon(t.icon, { size: 15 }) : null, h('span', null, t.label),
    t.badge !== undefined && t.badge !== null && t.badge !== '' ? h('span', { class: 'sf-tab-badge' }, String(t.badge)) : null);
    b.addEventListener('click', () => choose(t.id, true));
    el.appendChild(b);
    return b;
  });
  const paint = () => {
    let any = false;
    items.forEach((b, i) => {
      const on = tabs[i].id === current;
      any = any || on;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    if (!any && items[0]) items[0].setAttribute('tabindex', '0');
  };
  const [initial, write] = bindValue(el, active, (v) => { current = v; paint(); });
  const choose = (id, user) => {
    if (id === current) return;
    current = id;
    paint();
    if (user) { write(id); onChange?.(id); }
  };
  current = initial ?? tabs[0]?.id;
  paint();
  rovingKeys(el, items, (i) => choose(tabs[i].id, true));
  el.getValue = () => current;
  el.setValue = (id) => { current = id; paint(); write(id); };
  el.panelId = (id) => `${pre}-panel-${id}`;
  el.tabId = (id) => `${pre}-tab-${id}`;
  return el;
}

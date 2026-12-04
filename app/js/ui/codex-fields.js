// Small form builders for the codex sheet: text fields bound to an entry path, comma lists,
// list editors (speech samples, goals, greetings, features), sheet sections and grids. Every
// builder writes straight into the entry and calls `onChange(path)`; the sheet decides whether
// that saves (a stored entry) or not (a draft shown before Keep).

import { h, Field, TextInput, TextArea, IconButton, Button, Select, icon } from './kit.js';
import { getField, setField, splitList, joinList, moveItem } from './codex-data.js';

const str = (v) => (v === null || v === undefined ? '' : String(v));

/**
 * A labelled text input or auto-growing text area bound to `entry[path]`.
 * @param {object} entry
 * @param {string} path dotted path ('summary', 'fields.age')
 * @param {{ label: string, hint?: string, multiline?: boolean, rows?: number, maxRows?: number, placeholder?: string,
 *   read?: boolean, mono?: boolean, wide?: boolean, onChange: (path: string) => void }} opts
 * @returns {HTMLElement}
 */
export function textField(entry, path, { label, hint, multiline = false, rows = 2, maxRows = 14, placeholder, read = false, mono = false, wide = false, onChange }) {
  const write = (v) => { setField(entry, path, v); onChange(path); };
  const value = str(getField(entry, path));
  const ctl = multiline
    ? TextArea({ value, rows, maxRows, autosize: true, placeholder, read, mono, onInput: write })
    : TextInput({ value, placeholder, mono, onInput: write });
  ctl.dataset.field = path;
  return Field({ label, hint, class: ['cx-field', wide && 'cx-field--wide', multiline && 'cx-field--multi'] }, ctl);
}

/**
 * A comma-separated list (aliases, keys, tags) bound to an array at `entry[path]`.
 * @param {object} entry
 * @param {string} path
 * @param {{ label: string, hint?: string, placeholder?: string, wide?: boolean, onChange: (path: string) => void }} opts
 * @returns {HTMLElement}
 */
export function listField(entry, path, { label, hint, placeholder, wide = false, onChange }) {
  const ctl = TextInput({
    value: joinList(getField(entry, path)), placeholder,
    onInput: (v) => { setField(entry, path, splitList(v)); onChange(path); }
  });
  ctl.dataset.field = path;
  return Field({ label, hint, class: ['cx-field', wide && 'cx-field--wide'] }, ctl);
}

/**
 * Editor for a list of strings: one auto-growing row each, reorder, remove, add.
 * @param {object} entry
 * @param {string} path
 * @param {{ label: string, hint?: string, addLabel?: string, placeholder?: string, read?: boolean, onChange: (path: string) => void }} opts
 * @returns {HTMLElement}
 */
export function listEditor(entry, path, { label, hint, addLabel = 'Add', placeholder = '', read = false, onChange }) {
  const list = () => {
    const v = getField(entry, path);
    if (Array.isArray(v)) return v;
    setField(entry, path, []);
    return getField(entry, path);
  };
  const rowsEl = h('ol.cx-list');
  const commit = (next) => { setField(entry, path, next); onChange(path); render(); };
  const render = (focusIndex = -1) => {
    rowsEl.replaceChildren();
    list().forEach((text, i, all) => {
      const ta = TextArea({
        value: str(text), rows: 1, maxRows: 10, autosize: true, placeholder, read, ariaLabel: `${label} ${i + 1}`,
        onInput: (v) => { const arr = list(); arr[i] = v; setField(entry, path, arr); onChange(path); }
      });
      rowsEl.appendChild(h('li.cx-list-row', null,
        h('span.cx-list-n', { 'aria-hidden': 'true' }, String(i + 1)),
        ta,
        h('span.cx-list-tools', null,
          IconButton({ icon: 'arrow-up', title: 'Move up', size: 'sm', disabled: i === 0, onClick: () => commit(moveItem(list(), i, i - 1)) }),
          IconButton({ icon: 'arrow-down', title: 'Move down', size: 'sm', disabled: i === all.length - 1, onClick: () => commit(moveItem(list(), i, i + 1)) }),
          IconButton({ icon: 'x', title: 'Remove', size: 'sm', tipPos: 'left', onClick: () => commit(list().filter((_, j) => j !== i)) }))));
      if (i === focusIndex) setTimeout(() => ta.focus(), 0);
    });
  };
  render();
  const wrap = h('div.cx-field.cx-field--wide.cx-listfield', { dataset: { field: path } },
    h('div.cx-listfield-head', null, h('span.sf-label', null, label), hint ? h('span.sf-hint', null, hint) : null),
    rowsEl,
    Button({
      label: addLabel, icon: 'plus', size: 'sm', variant: 'quiet', class: 'cx-list-add',
      onClick: () => { const arr = list(); arr.push(''); setField(entry, path, arr); onChange(path); render(arr.length - 1); }
    }));
  return wrap;
}

/**
 * A select bound to `entry[path]` (null for the empty option).
 * @param {object} entry
 * @param {string} path
 * @param {{ label: string, hint?: string, options: { value: any, label: string }[], empty?: string, onChange: (path: string) => void }} opts
 * @returns {HTMLElement}
 */
export function selectField(entry, path, { label, hint, options, empty = 'None', onChange }) {
  const opts = [{ value: null, label: empty }, ...options];
  const cur = getField(entry, path);
  const sel = Select({
    value: opts.some((o) => o.value === cur) ? cur : null, options: opts, ariaLabel: label,
    onChange: (v) => { setField(entry, path, v ?? null); onChange(path); }
  });
  sel.dataset.field = path;
  return Field({ label, hint, class: 'cx-field' }, sel);
}

/**
 * A sheet section: an anchor id for the section nav, a heading, an optional line and content.
 * @param {string} id
 * @param {string} title
 * @param {string|null} sub
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function section(id, title, sub, ...children) {
  return h('section.cx-section', { id: `cx-sec-${id}`, dataset: { section: id } },
    h('header.cx-section-head', null, h('h3.cx-h', null, title), sub ? h('p.cx-sub', null, sub) : null),
    h('div.cx-section-body', null, ...children));
}

/**
 * Two-column grid for short fields (one column on phones).
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function grid(...children) {
  return h('div.cx-grid', null, ...children);
}

/**
 * Small "where this goes" note with an icon.
 * @param {string} text
 * @param {string} [iconName='info']
 * @returns {HTMLElement}
 */
export function note(text, iconName = 'info') {
  return h('p.cx-note', null, icon(iconName, { size: 14 }), h('span', null, text));
}

// Inline-editable fields for the Bible: the value reads as plain text (or reading type); a click
// swaps in a kit TextArea, Enter (or Ctrl+Enter for long fields) or leaving the field saves through
// app.saveProject(), Esc cancels. Styles in css/view-bible.css.

import { h, signal, TextArea } from './kit.js';

/**
 * One inline field.
 * @param {object} app
 * @param {{ id: string, label?: string, get: () => string, set: (v: string) => void, multiline?: boolean,
 *   placeholder?: string, kind?: 'text'|'read'|'title'|'logline', maxLength?: number, onSaved?: (v: string) => void }} opts
 *   multiline: Enter adds a line and Ctrl+Enter saves; otherwise Enter saves.
 * @returns {HTMLElement}
 */
export function InlineField(app, { id, label, get, set, multiline = false, placeholder = 'Add…', kind = 'text', maxLength = 4000, onSaved } = {}) {
  const editing = signal(false);
  const rev = signal(0);

  const commit = (value, keep = true) => {
    if (!editing.peek()) return;
    editing.set(false);
    if (!keep) return;
    const v = String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, maxLength);
    if (v === String(get() ?? '').trim()) return;
    set(v);
    app.saveProject();
    rev.update((n) => n + 1);
    onSaved?.(v);
  };

  const editor = () => {
    const ta = TextArea({
      value: get() || '', rows: multiline ? 3 : 1, maxRows: multiline ? 30 : 6, autosize: true, read: kind === 'read' || kind === 'logline',
      ariaLabel: label || id, placeholder, maxlength: maxLength, class: ['bible-input', `bible-input--${kind}`]
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); commit(ta.value, false); return; }
      if (e.key === 'Enter' && !e.isComposing && (multiline ? (e.ctrlKey || e.metaKey) : !e.shiftKey)) {
        e.preventDefault();
        commit(ta.value);
      }
    });
    ta.addEventListener('blur', () => commit(ta.value));
    setTimeout(() => {
      try {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(ta.value.length, ta.value.length);
        ta.resize();
      } catch { /* ignore */ }
    }, 0);
    return h('div.bible-editing', null, ta,
      h('span.bible-edit-hint', null, multiline ? 'Ctrl+Enter or click away to save · Esc cancels' : 'Enter to save · Esc cancels'));
  };

  return h('div.bible-field', { dataset: { field: id }, class: [`bible-field--${kind}`] },
    label ? h('span.bible-label', null, label) : null,
    () => {
      rev.get();
      if (editing.get()) return editor();
      const v = String(get() ?? '').trim();
      return h('button.bible-value', {
        type: 'button', class: { 'is-empty': !v, 'read': kind === 'read' }, 'aria-label': label ? `Edit ${label.toLowerCase()}` : 'Edit',
        onClick: () => editing.set(true)
      }, v || placeholder);
    });
}

/**
 * A titled Bible section with optional header actions.
 * @param {{ id: string, title: string, lede?: string, actions?: any[] }} opts
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function Section({ id, title, lede, actions } = {}, ...children) {
  return h('section.bible-section', { dataset: { section: id }, id: `bible-${id}` },
    h('header.bible-section-head', null,
      h('div.bible-section-titles', null, h('h2.bible-h', null, title), lede ? h('p.bible-lede', null, lede) : null),
      actions && actions.length ? h('div.bible-section-actions', null, actions) : null),
    ...children);
}

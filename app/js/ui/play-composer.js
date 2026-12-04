// Play view, composer helpers: the quick replies row (one tap sends or fills in a line; a "/"
// line runs a command) with its editor, and the slash command autocomplete. SPEC 6.20.

import { h, Modal, TextInput, Toggle, Select, Button, IconButton } from './kit.js';
import { quickRepliesFor, setQuickReplies, resolveQuickReply, commandSuggestions } from '../core/play.js';
import { uid } from '../core/util.js';

/**
 * The quick replies row above the input.
 * @param {object} project
 * @param {object} session
 * @param {{ onUse: (resolved: { label: string, text: string, send: boolean, mode: string, command: boolean }) => void, onEdit: () => void, disabled: () => boolean }} opts
 * @returns {HTMLElement}
 */
export function quickReplyRow(project, session, { onUse, onEdit, disabled }) {
  const list = quickRepliesFor(project, session);
  return h('div.play-qr', { role: 'toolbar', 'aria-label': 'Quick replies' },
    list.map((qr) => {
      const r = resolveQuickReply(project, session, qr);
      return h('button', {
        type: 'button', class: 'play-qr-btn', title: r.send ? `Sends: ${r.text}` : `Fills in: ${r.text}`, disabled,
        onClick: () => onUse(resolveQuickReply(project, session, qr))
      }, r.label || r.text);
    }),
    IconButton({ icon: 'edit', title: 'Edit the quick replies', size: 'sm', class: 'play-qr-edit', onClick: onEdit }));
}

/**
 * Edit the quick replies of this kind of session (chat or adventure). Changes are saved with the
 * project; "Built-in set" goes back to the defaults.
 * @param {object} app
 * @param {object} project
 * @param {object} session
 * @param {() => void} onChange
 */
export function quickReplyEditor(app, project, session, onChange) {
  const kind = session.mode === 'chat' ? 'chat' : 'adventure';
  let items = quickRepliesFor(project, session).map((q) => ({ ...q }));
  const rows = h('div.play-qr-rows');
  const commit = () => { setQuickReplies(project, kind, items); app.saveProject(); onChange(); };
  const paint = () => {
    rows.replaceChildren(...items.map((q, i) => h('div.play-qr-row', null,
      TextInput({ value: q.label, size: 'sm', placeholder: 'Button label', ariaLabel: 'Label', onChange: (v) => { q.label = v; commit(); } }),
      TextInput({ value: q.text, size: 'sm', placeholder: 'Text, or /command', ariaLabel: 'Text', onChange: (v) => { q.text = v; commit(); } }),
      Select({
        value: q.mode || 'do', size: 'sm', ariaLabel: 'Sent as',
        options: [{ value: 'do', label: 'Do' }, { value: 'say', label: 'Say' }, { value: 'story', label: 'Story' }],
        onChange: (v) => { q.mode = v; commit(); }
      }),
      Toggle({ checked: q.send !== false, label: 'sends', onChange: (v) => { q.send = v; commit(); } }),
      IconButton({ icon: 'x', title: 'Remove', size: 'sm', onClick: () => { items.splice(i, 1); commit(); paint(); } }))));
  };
  paint();
  const body = h('div.play-qr-editor', null,
    h('p.play-set-hint', null, `The buttons above the input in ${kind === 'chat' ? 'chats' : 'adventures'}. {{char}} is whoever spoke last, {{user}} is you; a text starting with "/" runs that command. "sends" off puts the text in the box instead.`),
    rows,
    h('div.play-qr-editor-foot', null,
      Button({ label: 'Add', icon: 'plus', size: 'sm', onClick: () => { items.push({ id: uid('qr_'), label: 'New', text: '', send: true, mode: 'do' }); commit(); paint(); } }),
      Button({ label: 'Built-in set', icon: 'undo', size: 'sm', variant: 'quiet', onClick: () => { setQuickReplies(project, kind, null); items = quickRepliesFor(project, session).map((q) => ({ ...q })); app.saveProject(); onChange(); paint(); } })));
  return Modal({ title: 'Quick replies', icon: 'zap', size: 'lg', body, actions: [{ label: 'Done', variant: 'primary' }] });
}

/**
 * Slash command autocomplete for the input box: a list above it while a command name is typed.
 * The view calls `keydown(e)` first in its own key handler (true = handled) and `update()` on input.
 * @param {HTMLTextAreaElement} input
 * @returns {{ el: HTMLElement, update(): void, keydown(e: KeyboardEvent): boolean, close(): void }}
 */
export function slashAutocomplete(input) {
  const el = h('div.play-slash', { role: 'listbox', 'aria-label': 'Commands', hidden: true });
  let items = [];
  let at = 0;
  const choose = (c) => {
    input.setValue(`/${c.name}${c.args ? ' ' : ''}`);
    close();
    input.focus();
  };
  const paint = () => {
    el.replaceChildren(...items.map((c, i) => h('button', {
      type: 'button', role: 'option', class: ['play-slash-item', i === at && 'is-on'], 'aria-selected': i === at ? 'true' : 'false',
      onMousedown: (e) => { e.preventDefault(); choose(c); }
    }, h('span.play-slash-name', null, `/${c.name}`), c.args ? h('span.play-slash-args', null, c.args) : null, h('span.play-slash-help', null, c.help))));
    el.hidden = !items.length;
  };
  function update() {
    items = commandSuggestions(input.value);
    at = Math.min(at, Math.max(0, items.length - 1));
    paint();
  }
  function close() { items = []; paint(); }
  function keydown(e) {
    if (!items.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      paint();
      return true;
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && items.length && `/${items[at].name}` !== input.value.trim())) {
      e.preventDefault();
      choose(items[at]);
      return true;
    }
    if (e.key === 'Escape') { e.preventDefault(); close(); return true; }
    return false;
  }
  input.addEventListener('blur', () => setTimeout(close, 120));
  return { el, update, keydown, close };
}

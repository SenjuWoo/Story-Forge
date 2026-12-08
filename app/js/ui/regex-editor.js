// The regex scripts editor (0.5.0, core/regex.js): a list with on/off, order, edit, import and
// export as SillyTavern files, and an edit dialog with a live test box. Used by Settings > Chat
// (global), a world's chat settings, a character sheet and a prompt stack.

import { h, signal, Button, IconButton, Toggle, TextInput, TextArea, Field, Segmented, Chips, Modal, toast, confirmDialog, icon } from './kit.js';
import { pickFile, readFileAsText, downloadBlob } from './kit-io.js';
import { normalizeScript, scriptsFrom, mergeScripts, tryScript, PLACEMENT_LABELS, SUBSTITUTE } from '../core/regex.js';
import { uid } from '../core/util.js';

const LANES = [
  { value: 'store', label: 'Change the text' },
  { value: 'display', label: 'Only what is shown' },
  { value: 'prompt', label: 'Only what the model sees' }
];
const laneOf = (s) => (s.markdownOnly ? 'display' : s.promptOnly ? 'prompt' : 'store');
const placementName = (id) => (PLACEMENT_LABELS.find((p) => p.id === id) || {}).label || String(id);
const slug = (s) => String(s || 'regex').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'regex';

/**
 * Edit one script in a dialog. Resolves with the saved script, or null when cancelled.
 * @param {object} script
 * @param {{ macros?: Function, charName?: string }} [opts]
 * @returns {Promise<object|null>}
 */
export function editScript(script, { macros, charName } = {}) {
  const d = normalizeScript(script) || normalizeScript({ scriptName: 'New script', placement: [2] });
  const draft = { ...d, trimStrings: [...d.trimStrings], placement: [...d.placement] };
  const sample = signal('Mara smiles. *She sets the hammer down.* "Hello, traveller."');
  const result = signal({ ok: false, out: '', error: '' });
  const refresh = () => result.set(tryScript(draft, sample.peek(), { macros, charName }));
  const set = (k) => (v) => { draft[k] = v; refresh(); };
  const depthInput = (k, label) => Field({ label, hint: 'Empty: no limit. 0 is the newest message.' }, TextInput({
    value: draft[k] === null ? '' : String(draft[k]), size: 'sm', mono: true, class: `rx-${k}`, ariaLabel: label,
    onInput: (v) => { const n = String(v).trim(); draft[k] = n === '' || !Number.isFinite(Number(n)) ? null : Math.floor(Number(n)); }
  }));
  const body = h('div.rx-edit', null,
    Field({ label: 'Name' }, TextInput({ value: draft.scriptName, size: 'sm', class: 'rx-name', ariaLabel: 'Script name', onInput: set('scriptName') })),
    Field({ label: 'Find', hint: '/pattern/flags as in JavaScript, or plain text. Add g to replace every match.' },
      TextInput({ value: draft.findRegex, size: 'sm', mono: true, class: 'rx-find', ariaLabel: 'Find pattern', placeholder: '/\\(OOC:[^)]*\\)/g', onInput: set('findRegex') })),
    Field({ label: 'Replace with', hint: '$1, $<name> and {{match}} paste what was found; macros such as {{char}} and {{user}} work.' },
      TextArea({ value: draft.replaceString, rows: 2, maxRows: 8, autosize: true, mono: true, class: 'rx-replace', ariaLabel: 'Replacement', onInput: set('replaceString') })),
    Field({ label: 'Trim from the found text', hint: 'One per line; removed from $1-style pastes.' },
      TextArea({ value: draft.trimStrings.join('\n'), rows: 1, maxRows: 6, autosize: true, mono: true, class: 'rx-trim', ariaLabel: 'Trim strings',
        onInput: (v) => { draft.trimStrings = String(v).split('\n').map((x) => x.trim()).filter(Boolean); refresh(); } })),
    Field({ label: 'Runs on' }, Chips({
      options: PLACEMENT_LABELS.map((p) => ({ value: p.id, label: p.label })), value: draft.placement, multiple: true, size: 'sm', class: 'rx-placement',
      ariaLabel: 'Runs on', onChange: (v) => { draft.placement = Array.isArray(v) ? v : []; }
    })),
    Field({ label: 'What it changes' }, Segmented({
      options: LANES, value: laneOf(draft), size: 'sm', class: 'rx-lane', ariaLabel: 'What it changes',
      onChange: (v) => { draft.markdownOnly = v === 'display'; draft.promptOnly = v === 'prompt'; }
    })),
    h('div.rx-row', null,
      Toggle({ checked: draft.runOnEdit, label: 'Also when a message is edited', class: 'rx-onedit', onChange: (v) => { draft.runOnEdit = v; } }),
      Field({ label: 'Macros in Find' }, Segmented({
        options: [{ value: SUBSTITUTE.NONE, label: 'No' }, { value: SUBSTITUTE.RAW, label: 'Raw' }, { value: SUBSTITUTE.ESCAPED, label: 'Escaped' }],
        value: draft.substituteRegex, size: 'sm', class: 'rx-subst', ariaLabel: 'Macros in the find pattern', onChange: set('substituteRegex')
      }))),
    h('div.rx-row', null, depthInput('minDepth', 'From depth'), depthInput('maxDepth', 'To depth')),
    h('div.rx-test', null,
      Field({ label: 'Try it' }, TextArea({ value: sample.peek(), rows: 2, maxRows: 8, autosize: true, class: 'rx-sample', ariaLabel: 'Sample text',
        onInput: (v) => { sample.set(v); refresh(); } })),
      h('div.rx-out', { 'aria-live': 'polite' }, () => {
        const r = result.get();
        return r.ok ? h('pre.rx-out-text.mono', null, r.out || '(empty)') : h('p.rx-err', null, icon('warn', { size: 14 }), h('span', null, r.error));
      })));
  refresh();
  return new Promise((resolve) => {
    Modal({
      title: 'Regex script', size: 'lg', body, class: 'rx-modal', onClose: (v) => resolve(v || null),
      actions: [
        { label: 'Cancel', variant: 'quiet', onClick: () => null },
        { label: 'Save', variant: 'primary', class: 'rx-save', onClick: () => normalizeScript(draft) }
      ]
    });
  });
}

/**
 * The list editor.
 * @param {object} app
 * @param {{ get: () => object[], set: (list: object[]) => any, title: string, sub?: string, empty?: string,
 *   allow?: { get: () => boolean, set: (on: boolean) => any, label: string, note?: string },
 *   macros?: Function, charName?: string, exportName?: string, class?: string }} opts
 * @returns {HTMLElement}
 */
export function RegexScripts(app, { get, set, title, sub, empty, allow, macros, charName, exportName, class: cls } = {}) {
  const list = signal((get() || []).map(normalizeScript).filter(Boolean));
  const commit = async (next) => {
    list.set(next);
    try { await set(next); } catch (e) { app.showError ? app.showError(e) : toast(String(e && e.message || e), { tone: 'danger' }); }
  };
  const replace = (i, s) => commit(list.peek().map((x, j) => (j === i ? s : x)));
  const move = (i, by) => {
    const next = list.peek().slice();
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  };
  const add = async () => {
    const s = await editScript({ id: uid('rx-'), scriptName: 'New script', placement: [2] }, { macros, charName });
    if (s) commit([...list.peek(), s]);
  };
  const importFile = async () => {
    const files = await pickFile({ accept: '.json,application/json', multiple: true });
    let incoming = [];
    for (const f of files || []) {
      try { incoming = incoming.concat(scriptsFrom(JSON.parse(await readFileAsText(f)))); } catch { toast(`${f.name} is not a regex script file.`, { tone: 'warn' }); }
    }
    if (!incoming.length) return;
    const m = mergeScripts(list.peek(), incoming);
    await commit(m.list);
    toast(`${m.added} added${m.replaced ? `, ${m.replaced} replaced` : ''}.`);
  };
  const exportAll = () => downloadBlob(`${slug(exportName || title)}.json`, list.peek());
  const row = (s, i) => h('li.rx-item', { dataset: { id: s.id }, class: s.disabled ? 'is-off' : '' },
    Toggle({ checked: !s.disabled, class: 'rx-on', label: '', onChange: (v) => replace(i, { ...s, disabled: !v }) }),
    h('div.rx-item-main', null,
      h('span.rx-item-name', null, s.scriptName),
      h('span.rx-item-meta.faint', null,
        [s.placement.map(placementName).join(', ') || 'runs nowhere yet', LANES.find((l) => l.value === laneOf(s)).label.toLowerCase()].join(' · '))),
    h('div.rx-item-tools', null,
      IconButton({ icon: 'chevron-up', title: 'Earlier', size: 'sm', disabled: i === 0, onClick: () => move(i, -1) }),
      IconButton({ icon: 'chevron-down', title: 'Later', size: 'sm', disabled: i === list.peek().length - 1, onClick: () => move(i, 1) }),
      IconButton({ icon: 'edit', title: 'Edit', size: 'sm', class: 'rx-edit-btn', onClick: async () => { const out = await editScript(s, { macros, charName }); if (out) replace(i, out); } }),
      IconButton({ icon: 'download', title: 'Export this script', size: 'sm', onClick: () => downloadBlob(`${slug(s.scriptName)}.json`, s) }),
      IconButton({ icon: 'trash', title: 'Delete', size: 'sm', onClick: async () => {
        if (await confirmDialog({ title: `Delete "${s.scriptName}"?`, confirmLabel: 'Delete', danger: true })) commit(list.peek().filter((_, j) => j !== i));
      } })));
  return h('section.rx-scripts', { class: cls || '' },
    h('header.rx-head', null, h('h3.rx-title', null, title), sub ? h('p.rx-sub.dim', null, sub) : null),
    allow ? h('div.rx-allow', null,
      Toggle({ checked: !!allow.get(), label: allow.label, class: 'rx-allow-toggle', onChange: (v) => allow.set(v) }),
      allow.note ? h('p.faint', null, allow.note) : null) : null,
    () => {
      const items = list.get();
      return items.length
        ? h('ol.rx-list', null, items.map(row))
        : h('p.rx-empty.faint', null, empty || 'No scripts yet.');
    },
    h('div.rx-actions', null,
      Button({ label: 'Add a script', icon: 'plus', size: 'sm', variant: 'ghost', class: 'rx-add', onClick: add }),
      Button({ label: 'Import', icon: 'upload', size: 'sm', variant: 'quiet', class: 'rx-import', onClick: importFile }),
      Button({ label: 'Export all', icon: 'download', size: 'sm', variant: 'quiet', class: 'rx-export', disabled: () => !list.get().length, onClick: exportAll })));
}

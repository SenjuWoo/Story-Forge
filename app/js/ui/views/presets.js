// Presets (#/presets?kind=&id=): every rating, prose style, genre, prompt stack, sampler, art
// style, living-image preset, task prompt and custom tool. Left: kinds with counts and the presets
// of the chosen kind (built-in, modified, yours). Right: the editor of the chosen preset with
// Save (a built-in saved in place becomes an override under the same id), Duplicate, Reset to
// built-in, Delete, JSON export/import, the SillyTavern import for stacks, "Use for new stories"
// and "Use in this story". Unsaved edits survive leaving the view for the rest of the session.

import {
  h, mount as mountNodes, clear, signal, effect, Button, IconButton, Menu, Modal, confirmDialog, toast, shortcut,
  pickFile, readFileAsText, downloadBlob, icon
} from '../kit.js';
import { deepClone } from '../../core/util.js';
import { KIND_INFO, KIND_ORDER, samePreset, presetName, projectSettingKey, defaultSettingKey } from '../presets-data.js';
import {
  builtinPreset, presetStatus, savePreset, resetPreset, deletePreset, duplicatePreset, newPreset, presetFile,
  importPresetJson, importSillyTavern, useForNewStories, isDefault, useInStory, inStory
} from '../presets-io.js';
import { PresetForm } from '../presets-editors.js';
import { StackEditor } from '../presets-stack.js';

const MOBILE = '(max-width: 859.98px)';

// replaceChildren turns null into the text "null": pass only real nodes.
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter(Boolean));

// Unsaved drafts kept for the session, so leaving the view does not lose edits ("kind:id" -> draft).
const stash = new Map();

function readQuery() {
  const hash = globalThis.location.hash || '';
  const q = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  return Object.fromEntries(new URLSearchParams(q));
}

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-presets');
  const query = { ...readQuery(), ...(params.query || {}) };
  const disposers = [];
  const mq = globalThis.matchMedia ? globalThis.matchMedia(MOBILE) : { matches: false, addEventListener() {}, removeEventListener() {} };

  const kind = signal(KIND_INFO[query.kind] ? query.kind : 'rating');
  const selected = signal(null);
  const version = signal(0);
  const dirty = signal(false);
  let draft = null;
  let baseline = null;
  let editor = null;
  const reg = () => app.presets;

  // ----- URL: selection rewrites the hash without a hashchange (a hashchange remounts) -------
  const setHash = () => {
    const loc = globalThis.location;
    const id = selected.peek();
    const q = new URLSearchParams({ kind: kind.peek(), ...(id ? { id } : {}) });
    const hash = `#/presets?${q.toString()}`;
    if (loc.hash !== hash) globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${loc.search}${hash}`);
  };

  // ----- Left: kinds and items ---------------------------------------------------------------
  const kindsEl = h('nav.ps-kinds', { 'aria-label': 'Preset kinds' });
  const itemsEl = h('div.ps-items', { role: 'list' });
  const listTitle = h('h2.ps-list-title');
  const listNew = h('span.ps-list-new');
  const renderKinds = () => {
    kindsEl.replaceChildren(...KIND_ORDER.map((k) => {
      const info = KIND_INFO[k];
      const n = reg().list(k).length;
      const mod = reg().list(k).filter((p) => reg().isOverridden(k, p.id)).length;
      return h('button.ps-kind', {
        type: 'button', dataset: { kind: k }, 'aria-current': kind.peek() === k ? 'true' : 'false',
        onClick: () => pick(k, null)
      }, icon(info.icon, { size: 15 }), h('span.ps-kind-label', null, info.label),
      mod ? h('span.ps-kind-mod', { title: `${mod} built-in${mod === 1 ? '' : 's'} modified` }) : null,
      h('span.ps-kind-count', null, String(n)));
    }));
  };
  const renderItems = () => {
    const k = kind.peek();
    const info = KIND_INFO[k];
    listTitle.textContent = info.label;
    fill(listNew, k === 'tool' || k === 'stack'
      ? Button({ label: k === 'tool' ? 'New tool' : 'New stack', icon: 'plus', size: 'sm', variant: 'quiet', class: 'ps-new', onClick: createNew })
      : null);
    const list = reg().list(k);
    const project = app.project.peek();
    itemsEl.replaceChildren(...list.map((p) => {
      const st = presetStatus(app, k, p.id);
      const cur = selected.peek() === p.id;
      const name = cur && draft ? presetName(k, draft) : presetName(k, p);
      return h('div.ps-item-wrap', { role: 'listitem' }, h('button.ps-item', {
        type: 'button', dataset: { id: p.id, kind: k }, 'aria-current': cur ? 'true' : 'false', onClick: () => pick(k, p.id)
      },
      h('span.ps-item-name', null, name, cur && dirty.peek() ? h('span.ps-item-dirty', { title: 'Unsaved changes' }, ' •') : null),
      h('span.ps-item-marks', null,
        isDefault(app, k, p.id) ? h('span.ps-mark.ps-mark--default', { title: 'Default for new stories' }, icon('star', { size: 11 })) : null,
        project && inStory(project, k, p.id) ? h('span.ps-mark.ps-mark--story', { title: `Used in ${project.title || 'the open story'}` }, icon('book', { size: 11 })) : null,
        st.modified ? h('span.ps-mark.ps-mark--modified', null, 'modified') : null,
        st.builtIn ? (st.modified ? null : h('span.ps-mark', null, 'built-in')) : h('span.ps-mark.ps-mark--yours', null, 'yours'))));
    }));
    if (!list.length) {
      itemsEl.appendChild(h('div.ps-items-empty', null,
        h('p', null, k === 'tool' ? 'No custom tools yet. A tool is your own instruction that shows up in the Write view next to Rewrite and Expand.' : 'Nothing here yet.'),
        k === 'tool' ? Button({ label: 'Make a tool', icon: 'wand', size: 'sm', variant: 'primary', onClick: createNew }) : null));
    }
  };

  // ----- Right: head and editor --------------------------------------------------------------
  const main = h('section.ps-main', { 'aria-label': 'Preset editor' });
  const headName = h('h1.ps-name');
  const headMarks = h('span.ps-head-marks');
  const actionsEl = h('div.ps-actions');
  const useEl = h('div.ps-use');
  const bodyEl = h('div.ps-body');

  const status = () => (draft ? presetStatus(app, kind.peek(), draft.id) : { builtIn: false, modified: false, user: false });

  const renderHead = () => {
    const k = kind.peek();
    const st = status();
    headName.textContent = draft ? presetName(k, draft) : KIND_INFO[k].label;
    if (!draft) {
      fill(headMarks);
      fill(actionsEl, IconButton({ icon: 'more', title: 'Import', size: 'sm', tipPos: 'left', class: 'ps-more', onClick: (e) => moreMenu(e.currentTarget) }));
      renderUse();
      return;
    }
    fill(headMarks,
      st.builtIn ? h('span.ps-chip', null, 'Built-in') : h('span.ps-chip.ps-chip--yours', null, 'Yours'),
      st.modified ? h('span.ps-chip.ps-chip--modified', null, 'Modified') : null,
      dirty.peek() ? h('span.ps-chip.ps-chip--dirty', null, 'Unsaved') : null);
    const d = dirty.peek();
    fill(actionsEl,
      Button({ label: 'Save', icon: 'save', variant: 'primary', size: 'sm', class: 'ps-save', disabled: !d, kbd: 'Ctrl S', onClick: save }),
      d ? Button({ label: 'Undo changes', icon: 'undo', size: 'sm', variant: 'quiet', class: 'ps-revert', onClick: revert }) : null,
      k === 'task' ? null : Button({ label: 'Duplicate', icon: 'copy', size: 'sm', class: 'ps-dup', onClick: duplicate }),
      st.builtIn && (st.modified || d) ? Button({ label: 'Reset to built-in', icon: 'refresh', size: 'sm', class: 'ps-reset', onClick: reset }) : null,
      st.user ? Button({ label: 'Delete', icon: 'trash', size: 'sm', variant: 'quiet', class: 'ps-del', onClick: remove }) : null,
      IconButton({ icon: 'more', title: 'Export, import', size: 'sm', tipPos: 'left', class: 'ps-more', onClick: (e) => moreMenu(e.currentTarget) }));
    renderUse();
  };

  const renderUse = () => {
    const k = kind.peek();
    const project = app.project.peek();
    const parts = [];
    if (draft && defaultSettingKey(k)) {
      const on = isDefault(app, k, draft.id);
      parts.push(Button({
        label: on ? 'Default for new stories' : 'Use for new stories', icon: on ? 'check' : 'star', size: 'sm', variant: on ? 'quiet' : 'ghost',
        class: ['ps-use-default', on && 'is-on'], disabled: on, onClick: useDefault
      }));
    }
    if (draft && project && projectSettingKey(k)) {
      const on = inStory(project, k, draft.id);
      const title = project.title || 'this story';
      parts.push(Button({
        label: k === 'genre' ? (on ? `In ${title}` : `Add to ${title}`) : (on ? `Used in ${title}` : `Use in ${title}`),
        icon: on ? 'check' : 'book', size: 'sm', variant: on ? 'quiet' : 'ghost', class: ['ps-use-story', on && 'is-on'],
        disabled: on && k !== 'genre', onClick: useStory
      }));
    }
    useEl.replaceChildren(...parts);
    useEl.hidden = !parts.length;
  };

  const onDirty = () => {
    const d = !!draft && !!baseline && !samePreset(draft, baseline);
    const was = dirty.peek();
    dirty.set(d);
    const name = draft ? presetName(kind.peek(), draft) : '';
    if (headName.textContent !== name) headName.textContent = name;
    const cur = itemsEl.querySelector('.ps-item[aria-current="true"] .ps-item-name');
    if (cur && cur.firstChild && cur.firstChild.nodeType === 3 && cur.firstChild.textContent !== name) cur.firstChild.textContent = name;
    if (was !== d) { renderHead(); renderItems(); }
  };

  const buildEditor = () => {
    if (editor) editor.destroy();
    editor = null;
    const k = kind.peek();
    if (!draft) {
      bodyEl.replaceChildren(h('div.ps-pick', null, icon(KIND_INFO[k].icon, { size: 28 }), h('p', null, 'Pick a preset on the left.')));
      return;
    }
    const builtin = builtinPreset(k, draft.id);
    editor = k === 'stack' ? StackEditor(app, { draft, onDirty }) : PresetForm(app, { kind: k, draft, builtin, onDirty });
    bodyEl.replaceChildren(editor.el);
  };

  const load = (k, id, { keepStash = true } = {}) => {
    const list = reg().list(k);
    const target = id && reg().has(k, id) ? id : (list[0] && list[0].id) || null;
    selected.set(target);
    if (target) {
      baseline = deepClone(reg().get(k, target));
      delete baseline.updatedAt;
      const key = `${k}:${target}`;
      const kept = keepStash ? stash.get(key) : null;
      stash.delete(key);
      draft = kept ? deepClone(kept) : deepClone(baseline);
      if (kept) setTimeout(() => toast('Your unsaved edits are back.', { tone: 'info', ms: 2600 }), 0);
    } else {
      draft = null;
      baseline = null;
    }
    dirty.set(!!draft && !samePreset(draft, baseline));
    setHash();
    renderKinds();
    renderItems();
    renderHead();
    buildEditor();
    root.dataset.pane = 'editor';
  };

  const pick = async (k, id) => {
    if (draft && k === kind.peek() && id === selected.peek()) { root.dataset.pane = 'editor'; return true; }
    if (draft && dirty.peek()) {
      const ok = await confirmDialog({
        title: 'Leave without saving?', body: `Your changes to ${presetName(kind.peek(), draft)} are not saved.`,
        confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true
      });
      if (!ok) return false;
    }
    kind.set(k);
    load(k, id, { keepStash: false });
    return true;
  };

  // ----- Actions ----------------------------------------------------------------------------
  async function save() {
    if (!draft) return null;
    const k = kind.peek();
    try {
      const stored = await savePreset(app, k, draft);
      stash.delete(`${k}:${stored.id}`);
      load(k, stored.id, { keepStash: false });
      toast(`Saved ${presetName(k, stored)}.`, { tone: 'ok', ms: 2200 });
      return stored;
    } catch (err) {
      app.showError(err);
      return null;
    }
  }
  function revert() {
    if (!draft) return;
    stash.delete(`${kind.peek()}:${draft.id}`);
    load(kind.peek(), draft.id, { keepStash: false });
  }
  async function duplicate() {
    if (!draft) return null;
    const k = kind.peek();
    try {
      const copy = await duplicatePreset(app, k, draft);
      toast(`Copied to ${presetName(k, copy)}.`, { tone: 'ok', ms: 2400 });
      load(k, copy.id, { keepStash: false });
      return copy;
    } catch (err) {
      app.showError(err);
      return null;
    }
  }
  async function reset() {
    if (!draft) return null;
    const k = kind.peek();
    const ok = await confirmDialog({
      title: 'Reset to built-in?', body: `${presetName(k, draft)} goes back to the text it shipped with. Your changes to it are removed.`,
      confirmLabel: 'Reset', danger: true
    });
    if (!ok) return null;
    const p = await resetPreset(app, k, draft.id);
    stash.delete(`${k}:${p.id}`);
    load(k, p.id, { keepStash: false });
    toast(`${presetName(k, p)} is the built-in again.`, { tone: 'ok', ms: 2400 });
    return p;
  }
  async function remove() {
    if (!draft) return false;
    const k = kind.peek();
    const name = presetName(k, draft);
    const ok = await confirmDialog({ title: `Delete ${name}?`, body: 'Stories that use it fall back to the default.', confirmLabel: 'Delete', danger: true });
    if (!ok) return false;
    const id = draft.id;
    await deletePreset(app, k, id);
    stash.delete(`${k}:${id}`);
    load(k, null, { keepStash: false });
    toast(`Deleted ${name}.`, { tone: 'ok', ms: 2200 });
    return true;
  }
  async function createNew() {
    const k = kind.peek();
    if (draft && dirty.peek()) {
      const ok = await confirmDialog({
        title: 'Leave without saving?', body: `Your changes to ${presetName(k, draft)} are not saved.`,
        confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true
      });
      if (!ok) return null;
    }
    const p = await newPreset(app, k);
    load(k, p.id, { keepStash: false });
    setTimeout(() => main.querySelector('[data-field="name"]')?.focus(), 0);
    return p;
  }
  async function useDefault() {
    if (!draft) return;
    const k = kind.peek();
    if (dirty.peek()) await save();
    await useForNewStories(app, k, draft.id);
    toast(`New stories start with ${presetName(k, draft)}.`, { tone: 'ok', ms: 2400 });
    renderUse();
    renderItems();
  }
  async function useStory() {
    const project = app.project.peek();
    if (!draft || !project) return;
    const k = kind.peek();
    if (dirty.peek()) await save();
    const on = useInStory(project, k, draft.id);
    app.saveProject();
    toast(k === 'genre' && !on ? `Removed ${presetName(k, draft)} from ${project.title || 'the story'}.` : `${project.title || 'The story'} now uses ${presetName(k, draft)}.`, { tone: 'ok', ms: 2400 });
    renderUse();
    renderItems();
  }
  function exportJson() {
    if (!draft) return;
    const f = presetFile(kind.peek(), draft);
    downloadBlob(f.name, f.blob);
  }
  async function importJson(k = kind.peek()) {
    const [file] = await pickFile({ accept: '.json,application/json' });
    if (!file) return null;
    try {
      const r = await importPresetJson(app, await readFileAsText(file), k);
      kind.set(r.kind);
      load(r.kind, r.preset.id, { keepStash: false });
      toast(r.kind === 'task' ? `Imported your version of ${presetName(r.kind, r.preset)}.` : `Imported ${presetName(r.kind, r.preset)}${r.renamed ? ' as a new preset' : ''}.`, { tone: 'ok' });
      return r;
    } catch (err) {
      app.showError(err);
      return null;
    }
  }
  async function importST(json = null) {
    let text = json;
    if (text === null) {
      const [file] = await pickFile({ accept: '.json,application/json' });
      if (!file) return null;
      text = await readFileAsText(file);
    }
    try {
      const r = await importSillyTavern(app, text);
      kind.set('stack');
      load('stack', r.stack.id, { keepStash: false });
      showStReport(r);
      return r;
    } catch (err) {
      app.showError(err);
      return null;
    }
  }
  function showStReport({ stack, sampler, report }) {
    const li = (t) => h('li', null, t);
    const useForMode = (mode) => {
      const project = app.project.peek();
      if (!project) return;
      if (mode === 'chat') project.settings.chatStackId = stack.id;
      else project.settings.stackId = stack.id;
      if (sampler) {
        if (mode === 'chat') project.settings.chatSamplerId = sampler.id;
        else project.settings.samplerId = sampler.id;
      }
      app.saveProject();
      toast(`${stack.name} now drives ${mode === 'chat' ? 'chat' : 'writing'} in ${project.title || 'this story'}.`, { tone: 'ok' });
    };
    Modal({
      title: 'SillyTavern preset imported', size: 'md', icon: 'check', class: 'ps-st-report',
      body: h('div.ps-report', null,
        h('p', null, `New stack `, h('strong', null, stack.name), `: ${report.blocks} blocks, ${report.enabled} switched on.`),
        report.slots.length ? h('p.ps-sub', null, `Filled by the app: ${report.slots.join(', ')}.`) : null,
        sampler ? h('p', null, 'New sampler ', h('strong', null, sampler.name), `: ${report.sampler.join(', ')}.`) : h('p.ps-sub', null, 'No sampler values in the file.'),
        report.ignoredPrompts.length ? h('div.ps-report-sec', null, h('h4.ps-prev-h', null, 'Prompts left out'), h('ul', null, report.ignoredPrompts.map(li))) : null,
        report.ignoredSettings.length ? h('div.ps-report-sec', null, h('h4.ps-prev-h', null, 'Settings with no equivalent here'),
          h('p.ps-sub.ps-report-keys', null, report.ignoredSettings.slice(0, 40).join(', ') + (report.ignoredSettings.length > 40 ? ` and ${report.ignoredSettings.length - 40} more` : ''))) : null,
        app.project.peek() ? h('p.ps-sub', null,
          Button({ label: 'Use for chat in this story', icon: 'message', size: 'sm', variant: 'quiet', onClick: () => useForMode('chat') }),
          ' ',
          Button({ label: 'Use for writing in this story', icon: 'feather', size: 'sm', variant: 'quiet', onClick: () => useForMode('write') })) : null,
        h('p.ps-sub', null, 'Pick the stack per mode in the story Bible (writing, chat, adventure, RPG, living world, visual novel), or here with Use in this story for writing.')),
      actions: [{ label: 'Done', variant: 'primary' }]
    });
  }
  function moreMenu(anchor) {
    const k = kind.peek();
    const info = KIND_INFO[k];
    Menu(anchor, [
      { label: `Export this ${info.one} (JSON)`, icon: 'download', disabled: !draft, onClick: exportJson },
      { label: `Import a ${info.one} (JSON)`, icon: 'upload', onClick: () => importJson(k) },
      k === 'stack' ? { label: 'Import a SillyTavern preset', icon: 'upload', onClick: () => importST() } : null,
      { label: 'Import any preset file', icon: 'upload', divider: true, onClick: () => importJson('') }
    ].filter(Boolean), { align: 'end', label: 'Export and import' });
  }

  // ----- Layout ------------------------------------------------------------------------------
  const side = h('aside.ps-side', { 'aria-label': 'Presets' },
    h('header.ps-side-head', null,
      h('h1.ps-title', null, 'Presets'),
      IconButton({ icon: 'upload', title: 'Import a preset or a SillyTavern preset', size: 'sm', variant: 'ghost', tipPos: 'left', class: 'ps-import-btn',
        onClick: (e) => Menu(e.currentTarget, [
          { label: 'Import a preset file (JSON)', icon: 'upload', onClick: () => importJson('') },
          { label: 'Import a SillyTavern preset', icon: 'layers', onClick: () => importST() }
        ], { align: 'end', label: 'Import' }) })),
    h('div.ps-side-scroll.scroll', null,
      kindsEl,
      h('div.ps-list-head', null, listTitle, listNew),
      itemsEl));
  const backBtn = Button({ label: 'All presets', icon: 'chevron-left', size: 'sm', variant: 'quiet', class: 'ps-back', onClick: () => { root.dataset.pane = 'list'; } });
  main.append(
    h('header.ps-head', null,
      backBtn,
      h('div.ps-head-top', null,
        h('span.ps-kicker', null, () => (version.get(), KIND_INFO[kind.get()].one)),
        headMarks),
      h('div.ps-head-row', null, headName, actionsEl),
      h('p.ps-blurb', null, () => KIND_INFO[kind.get()].blurb),
      useEl),
    bodyEl);
  const root = h('div.presets', { dataset: { pane: 'list' } }, side, main);
  mountNodes(el, root);

  // Another view or an import changed the presets: refresh the lists (the open draft is kept).
  disposers.push(app.on('presets:changed', () => { version.update((n) => n + 1); renderKinds(); renderItems(); renderHead(); }));
  disposers.push(app.on('settings:changed', () => { renderUse(); renderItems(); }));
  disposers.push(effect(() => { dirty.get(); root.classList.toggle('is-dirty', dirty.peek()); }));

  // ----- Commands and keys -----------------------------------------------------------------
  const cmd = (id, title, run, iconName) => disposers.push(app.commands.register({ id, title, hint: 'Presets', icon: iconName, run }));
  for (const k of KIND_ORDER) cmd(`presets.kind.${k}`, `Presets: ${KIND_INFO[k].label}`, () => pick(k, null), KIND_INFO[k].icon);
  cmd('presets.save', 'Save this preset', save, 'save');
  cmd('presets.import', 'Import a preset file', () => importJson(''), 'upload');
  cmd('presets.import.st', 'Import a SillyTavern preset', () => importST(), 'layers');
  cmd('presets.tool.new', 'New custom tool', () => pick('tool', null).then((ok) => ok && createNew()), 'wand');
  disposers.push(shortcut('ctrl+s', (e) => { e.preventDefault(); if (dirty.peek()) save(); }, { scope: root }));

  // ----- Initial selection --------------------------------------------------------------------
  load(kind.peek(), query.id || null);
  root.dataset.pane = mq.matches && !query.id ? 'list' : 'editor';

  const api = { pick, save, duplicate, reset, remove, createNew, importST, importJson, useDefault, useStory, draft: () => draft, editor: () => editor, dirty: () => dirty.peek(), onDirty };
  el.__presets = api;
  const shot = app.flags && app.flags.demo ? new URLSearchParams(globalThis.location.search).get('shot') : null;
  if (shot) setTimeout(() => runShot(shot, api), 0);

  return () => {
    if (draft && dirty.peek()) stash.set(`${kind.peek()}:${draft.id}`, deepClone(draft));
    disposers.splice(0).forEach((d) => { try { d(); } catch { /* ignore */ } });
    if (editor) editor.destroy();
    delete el.__presets;
    clear(el);
  };
}

// Screenshot states for visual QA (?demo=1&shot=<state>, demo only).
async function runShot(shot, api) {
  const map = {
    rating: ['rating', 'unbound'], style: ['style', null], stack: ['stack', null], preview: ['stack', null],
    living: ['livingPreset', 'firelit'], task: ['task', 'write.continue'], sampler: ['sampler', 'creative'], genre: ['genre', null], tool: ['tool', null]
  };
  const [k, id] = map[shot] || map.rating;
  await api.pick(k, id);
  if (shot === 'preview' && api.editor() && api.editor().openPreview) await api.editor().openPreview();
}

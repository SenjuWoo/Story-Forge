// Prompt stack editor: the ordered blocks (text or engine slot) with position, depth, role and an
// on/off switch; reorder by drag handle, by the up/down buttons or by arrow keys on the handle;
// add, duplicate and delete. The preview drawer runs the draft through the engine (buildProse)
// for the open story (or the first one in the library) and shows the messages and the token
// report. The view never assembles prompts itself.

import { h, Field, TextInput, TextArea, Toggle, Select, IconButton, Button, Menu, Drawer, icon } from './kit.js';
import { buildProse } from '../core/prompt.js';
import { createPresets } from '../core/presets.js';
import { projectFromStarter } from '../core/forge.js';
import { STARTERS, TASKS } from '../data/index.js';
import { deepClone } from '../core/util.js';
import { SLOT_LABELS, SLOT_IDS, POSITIONS, PREVIEW_VARS, newTextBlock, newSlotBlock, duplicateBlock, moveItem } from './presets-data.js';
import { textField, block as formBlock, note } from './presets-editors.js';
import { RegexScripts } from './regex-editor.js';

const str = (v) => (v === null || v === undefined ? '' : String(v));
const ROLES = [{ value: 'system', label: 'System' }, { value: 'user', label: 'User' }, { value: 'assistant', label: 'Assistant' }];
const CONTEXTS = [4096, 8192, 16384, 32768, 131072].map((n) => ({ value: n, label: `${n >= 1024 ? `${Math.round(n / 1024)}k` : n} tokens` }));
const PROSE_TASKS = Object.entries(TASKS).filter(([, t]) => t.kind === 'prose').map(([id]) => id);

/**
 * The story a preview runs against: the open one, else the first in the library, else a starter
 * built in memory (never saved).
 * @param {object} app
 * @returns {Promise<{ project: object, source: 'open'|'library'|'starter' }>}
 */
export async function previewProject(app) {
  const open = app.project.peek();
  if (open) return { project: open, source: 'open' };
  try {
    const rows = await app.store.list('projects');
    for (const row of rows || []) {
      const doc = await app.store.get('projects', row.id);
      if (doc && Array.isArray(doc.codex)) return { project: doc, source: 'library' };
    }
  } catch { /* fall through to a starter */ }
  return { project: projectFromStarter(STARTERS[0]), source: 'starter' };
}

/**
 * Run a stack draft through the engine for a story (the draft replaces the stored stack of the
 * same id in a throwaway registry).
 * @param {object} app
 * @param {object} draft stack
 * @param {object} project
 * @param {{ contextTokens?: number, taskId?: string }} [opts]
 * @returns {{ messages: object[], report: object }}
 */
export function previewStack(app, draft, project, { contextTokens = 8192, taskId = 'write.continue' } = {}) {
  const reg = createPresets(app.presets.docs());
  reg.upsert('stack', deepClone(draft));
  return buildProse({ project, presets: reg, taskId, vars: { ...PREVIEW_VARS }, stackId: draft.id, contextTokens, maxOutputTokens: 600 });
}

function firstLine(text) {
  const t = str(text).trim().split('\n').find((l) => l.trim()) || '';
  return t.length > 110 ? `${t.slice(0, 108)}...` : t;
}

/**
 * The stack editor.
 * @param {object} app
 * @param {{ draft: object, onDirty: () => void }} opts
 * @returns {{ el: HTMLElement, openPreview(): Promise<object>, destroy(): void }}
 */
export function StackEditor(app, { draft, onDirty }) {
  if (!Array.isArray(draft.blocks)) draft.blocks = [];
  const open = new Set();
  const listEl = h('ol.ps-blocks', { 'aria-label': 'Blocks, in the order they are sent' });
  const countEl = h('span.ps-count');
  let dragId = null;

  const changed = (rerender = false, focus = null) => {
    onDirty();
    if (rerender) render(focus);
  };
  const move = (from, to, focus) => {
    if (to < 0 || to >= draft.blocks.length || from === to) return;
    draft.blocks = moveItem(draft.blocks, from, to);
    changed(true, focus);
  };

  const row = (b, i, all) => {
    const nameIn = TextInput({ value: str(b.name), size: 'sm', ariaLabel: 'Block name', class: 'ps-blk-name', onInput: (v) => { b.name = v; changed(); } });
    const depthIn = h('input.sf-input.sf-input--sm.mono.ps-blk-depth', {
      type: 'number', min: 0, max: 99, step: 1, value: String(Number(b.depth) || 0), 'aria-label': 'Depth: messages from the end',
      title: 'Messages from the end of the story so far'
    });
    depthIn.hidden = b.position !== 'depth';
    depthIn.addEventListener('input', () => { b.depth = Math.max(0, Math.min(99, Math.round(Number(depthIn.value) || 0))); changed(); });
    const pos = Select({
      value: b.position || 'system', size: 'sm', ariaLabel: 'Position', class: 'ps-blk-pos', options: POSITIONS,
      onChange: (v) => { b.position = v; depthIn.hidden = v !== 'depth'; li.dataset.position = v; changed(); }
    });
    const onSw = Toggle({ checked: b.enabled !== false, class: 'ps-blk-on', onChange: (on) => { b.enabled = on; li.classList.toggle('is-off', !on); changed(); } });
    onSw.querySelector('.sf-switch').setAttribute('aria-label', `Send ${b.name || 'this block'}`);
    const handle = h('button.ps-blk-handle', {
      type: 'button', title: 'Drag to reorder, or use the arrow keys', 'aria-label': `Move ${b.name || 'block'} (arrow keys)`,
      onKeydown: (e) => {
        if (e.key === 'ArrowUp') { e.preventDefault(); move(i, i - 1, b.id); }
        if (e.key === 'ArrowDown') { e.preventDefault(); move(i, i + 1, b.id); }
      },
      onPointerdown: () => { li.draggable = true; }
    }, icon('drag', { size: 15 }));
    const isOpen = open.has(b.id);
    const toggleOpen = () => { if (open.has(b.id)) open.delete(b.id); else open.add(b.id); render(null, b.id); };
    const more = (anchor) => Menu(anchor, [
      { label: 'Duplicate', icon: 'copy', onClick: () => { draft.blocks.splice(i + 1, 0, duplicateBlock(b)); changed(true); } },
      { label: 'Delete', icon: 'trash', danger: true, divider: true, onClick: () => { draft.blocks.splice(i, 1); open.delete(b.id); changed(true); } }
    ], { align: 'end', label: 'Block actions' });

    const body = !isOpen ? null : b.kind === 'slot'
      ? h('div.ps-blk-body', null,
        h('div.ps-row', null,
          Field({ label: 'Slot', hint: 'What the engine puts here.', class: 'ps-field' }, Select({
            value: b.slot, size: 'sm', ariaLabel: 'Slot', options: SLOT_IDS.map((s) => ({ value: s, label: SLOT_LABELS[s] || s })),
            onChange: (v) => { b.slot = v; if (!b.name || Object.values(SLOT_LABELS).includes(b.name)) { b.name = SLOT_LABELS[v] || v; nameIn.value = b.name; } kindEl.textContent = slotTag(b); changed(); }
          })),
          Field({ label: 'Sent as', class: 'ps-field' }, Select({ value: b.role || 'system', size: 'sm', ariaLabel: 'Role', options: ROLES, onChange: (v) => { b.role = v; changed(); } }))),
        Field({ label: 'Wrapper (optional)', hint: 'Leave empty for the default heading. Otherwise write {{content}} where the slot text goes.', class: ['ps-field', 'ps-field--wide'] },
          TextArea({ value: str(b.content), rows: 2, maxRows: 10, autosize: true, mono: true, ariaLabel: 'Wrapper', placeholder: '{{content}}', onInput: (v) => { b.content = v; changed(); } })))
      : h('div.ps-blk-body', null,
        h('div.ps-row', null,
          Field({ label: 'Sent as', class: 'ps-field' }, Select({ value: b.role || 'system', size: 'sm', ariaLabel: 'Role', options: ROLES, onChange: (v) => { b.role = v; changed(); } }))),
        Field({ label: 'Text', hint: 'Sent as written. {{player}}, {{char}}, {{language}}, {{title}} and {{world}} are filled in.', class: ['ps-field', 'ps-field--wide'] },
          TextArea({ value: str(b.content), rows: 4, maxRows: 24, autosize: true, mono: true, ariaLabel: 'Block text', class: 'ps-blk-text', onInput: (v) => { b.content = v; peek.textContent = firstLine(v); changed(); } })));

    const slotTag = (x) => (x.kind === 'slot' ? `Slot · ${x.slot}` : 'Text');
    const kindEl = h('span.ps-blk-kind', null, slotTag(b));
    const peek = h('span.ps-blk-peek', null, b.kind === 'slot' ? (SLOT_LABELS[b.slot] ? `Filled by the app: ${SLOT_LABELS[b.slot].toLowerCase()}` : '') : firstLine(b.content));
    const li = h('li.ps-blk', {
      class: [b.enabled === false && 'is-off', isOpen && 'is-open'], dataset: { blockId: b.id, kind: b.kind, position: b.position || 'system' },
      onDragstart: (e) => { dragId = b.id; li.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.id); },
      onDragend: () => { li.draggable = false; li.classList.remove('is-dragging'); dragId = null; for (const x of listEl.querySelectorAll('.is-drop-before, .is-drop-after')) x.classList.remove('is-drop-before', 'is-drop-after'); },
      onDragover: (e) => {
        if (!dragId || dragId === b.id) return;
        e.preventDefault();
        const r = li.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        li.classList.toggle('is-drop-after', after);
        li.classList.toggle('is-drop-before', !after);
      },
      onDragleave: () => li.classList.remove('is-drop-before', 'is-drop-after'),
      onDrop: (e) => {
        e.preventDefault();
        const from = draft.blocks.findIndex((x) => x.id === dragId);
        const r = li.getBoundingClientRect();
        let to = i + (e.clientY > r.top + r.height / 2 ? 1 : 0);
        if (from < to) to -= 1;
        li.classList.remove('is-drop-before', 'is-drop-after');
        if (from >= 0) move(from, to, null);
      }
    },
    h('div.ps-blk-head', null,
      h('span.ps-blk-n', { 'aria-hidden': 'true' }, String(i + 1)),
      handle,
      h('div.ps-blk-id', null, h('div.ps-blk-line', null, kindEl, nameIn), peek),
      h('div.ps-blk-ctl', null, pos, depthIn, onSw,
        IconButton({ icon: 'arrow-up', title: 'Move up', size: 'sm', class: 'ps-blk-up', disabled: i === 0, onClick: () => move(i, i - 1, null) }),
        IconButton({ icon: 'arrow-down', title: 'Move down', size: 'sm', class: 'ps-blk-down', disabled: i === all.length - 1, onClick: () => move(i, i + 1, null) }),
        IconButton({ icon: isOpen ? 'chevron-up' : 'chevron-down', title: isOpen ? 'Fold' : 'Edit the text', size: 'sm', class: 'ps-blk-open', onClick: toggleOpen }),
        IconButton({ icon: 'more', title: 'More', size: 'sm', class: 'ps-blk-more', tipPos: 'left', onClick: (e) => more(e.currentTarget) }))),
    body);
    return li;
  };

  function render(focusHandleOf = null, keepOpenOf = null) {
    const all = draft.blocks;
    listEl.replaceChildren(...all.map((b, i) => row(b, i, all)));
    if (!all.length) listEl.appendChild(h('li.ps-blocks-empty', null, 'No blocks yet. Add a text block for your own instructions, or a slot for something the app fills in.'));
    const on = all.filter((b) => b.enabled !== false).length;
    countEl.textContent = `${all.length} block${all.length === 1 ? '' : 's'} · ${on} on`;
    if (focusHandleOf) listEl.querySelector(`.ps-blk[data-block-id="${CSS.escape(focusHandleOf)}"] .ps-blk-handle`)?.focus();
    if (keepOpenOf) listEl.querySelector(`.ps-blk[data-block-id="${CSS.escape(keepOpenOf)}"] .ps-blk-open`)?.focus();
  }

  const addText = () => {
    const b = newTextBlock({ name: 'My instructions' });
    draft.blocks.push(b);
    open.add(b.id);
    changed(true);
    setTimeout(() => listEl.querySelector(`.ps-blk[data-block-id="${CSS.escape(b.id)}"] .ps-blk-text`)?.focus(), 0);
    return b;
  };
  const addSlot = (anchor) => {
    const present = new Set(draft.blocks.filter((b) => b.kind === 'slot').map((b) => b.slot));
    Menu(anchor, SLOT_IDS.map((s) => ({
      label: SLOT_LABELS[s] || s, hint: present.has(s) ? 'in the stack' : '',
      onClick: () => { draft.blocks.push(newSlotBlock(s)); changed(true); }
    })), { label: 'Add a slot' });
  };

  render();
  const el = h('div.ps-form.ps-stack', { dataset: { kind: 'stack' } },
    formBlock('About','The blocks below become the model\'s instructions for story prose (Write and Play), top to bottom.',
      textField(draft, 'name', { label: 'Name', wide: false }, onDirty),
      textField(draft, 'summary', { label: 'Summary', wide: false, multiline: true, rows: 1, maxRows: 4 }, onDirty)),
    h('section.ps-block.ps-blocks-block', null,
      h('header.ps-block-head.ps-blocks-head', null,
        h('div', null, h('h3.ps-h', null, 'Blocks ', countEl),
          h('p.ps-sub', null, 'System blocks join into the system message. After the story goes last, the strongest place for format rules. At depth slips in that many messages from the end.')),
        h('div.ps-blocks-actions', null,
          Button({ label: 'Text block', icon: 'plus', size: 'sm', class: 'ps-stack-add-text', onClick: addText }),
          Button({ label: 'Slot', icon: 'plus', size: 'sm', class: 'ps-stack-add-slot', onClick: (e) => addSlot(e.currentTarget) }),
          Button({ label: 'Preview', icon: 'eye', size: 'sm', variant: 'primary', class: 'ps-preview-btn', onClick: () => openPreview() }))),
      listEl,
      note('A slot with nothing to say this turn is skipped. Off blocks are kept but never sent.', 'info')),
    // 0.5.0: the stack's own regex scripts, SillyTavern's preset scope (imported with a preset).
    h('section.ps-block.ps-regex-block', null, RegexScripts(app, {
      title: 'Regex scripts of this stack', exportName: `${str(draft.name) || 'stack'}-regex`,
      sub: 'Run in chats that use this stack, after the global and world scripts.',
      empty: 'None. A SillyTavern preset brings its own here when it has any.',
      allow: {
        label: 'Let these scripts run', note: 'Imported presets start with this off, as in SillyTavern; read the scripts first.',
        get: () => !!draft.regexAllowed, set: (on) => { draft.regexAllowed = on; onDirty(); }
      },
      get: () => draft.regexScripts || [],
      set: (list) => { draft.regexScripts = list; onDirty(); }
    })));

  // ----- Preview ---------------------------------------------------------------------------
  let ctxTokens = 8192;
  let taskId = 'write.continue';
  async function openPreview() {
    const { project, source } = await previewProject(app);
    const out = h('div.ps-prev-out');
    const run = () => {
      let res;
      try {
        res = previewStack(app, draft, project, { contextTokens: ctxTokens, taskId });
      } catch (err) {
        out.replaceChildren(note(`The engine could not assemble this stack: ${err && err.message ? err.message : err}`, 'info', 'warn'));
        return null;
      }
      out.replaceChildren(...renderReport(res).filter(Boolean));
      return res;
    };
    const head = h('div.ps-prev-head', null,
      h('p.ps-prev-src', null, icon('book', { size: 13 }),
        source === 'starter' ? ' No story in the library yet: a starter story stands in.' : ` ${source === 'open' ? 'The open story' : 'Your first story'}: `,
        source === 'starter' ? null : h('strong', null, str(project.title) || 'Untitled')),
      h('div.ps-row', null,
        Field({ label: 'Context size', class: 'ps-field' }, Select({ value: ctxTokens, size: 'sm', ariaLabel: 'Context size', options: CONTEXTS, onChange: (v) => { ctxTokens = v; run(); } })),
        Field({ label: 'Task', class: 'ps-field' }, Select({ value: taskId, size: 'sm', ariaLabel: 'Task', options: PROSE_TASKS.map((id) => ({ value: id, label: id })), onChange: (v) => { taskId = v; run(); } }))));
    const drawer = Drawer({ side: 'right', title: `Preview · ${str(draft.name) || 'Stack'}`, size: 'min(680px, 100vw)', class: 'ps-preview', body: h('div.ps-prev', null, head, out) });
    const res = run();
    return { drawer, result: res };
  }

  return { el, openPreview, destroy() {} };
}

function renderReport({ messages, report }) {
  const t = report.tokens || {};
  const budget = Number(report.budget) || 1;
  const pct = (n) => `${Math.max(0, Math.min(100, ((Number(n) || 0) / budget) * 100)).toFixed(2)}%`;
  const stat = (label, n, cls) => h('div.ps-stat', { class: cls }, h('span.ps-stat-n', null, String(Number(n) || 0)), h('span.ps-stat-l', null, label));
  const sections = Array.isArray(report.sections) ? report.sections : [];
  return [
    h('div.ps-stats', null,
      stat('System', t.system, 'is-sys'), stat('Story so far', t.history, 'is-hist'), stat('After the story', t.post, 'is-post'),
      stat(`Total of ${budget}`, t.total, 'is-total')),
    h('div.ps-bar', { role: 'img', 'aria-label': `${t.total || 0} of ${budget} tokens used` },
      h('span.ps-bar-seg.is-sys', { style: { width: pct(t.system) } }),
      h('span.ps-bar-seg.is-hist', { style: { width: pct(t.history) } }),
      h('span.ps-bar-seg.is-post', { style: { width: pct(t.post) } })),
    sections.length ? h('div.ps-prev-sec', null,
      h('h4.ps-prev-h', null, 'Blocks'),
      h('ul.ps-sections', null, sections.map((s) => h('li.ps-section', { class: s.included ? '' : 'is-skipped', dataset: { blockId: s.id || '' } },
        h('span.ps-section-name', null, str(s.name) || str(s.slot) || 'Block'),
        h('span.ps-section-pos', null, str(s.position).replace('_', ' ')),
        h('span.ps-section-tok', null, s.included ? `${s.tokens} tok` : 'empty'))))) : null,
    report.cuts && report.cuts.length ? h('div.ps-prev-sec', null, h('h4.ps-prev-h', null, 'Cut to fit'), h('ul.ps-cuts', null, report.cuts.map((c) => h('li', null, c)))) : null,
    h('div.ps-prev-sec', null,
      h('h4.ps-prev-h', null, `Messages (${messages.length})`),
      h('div.ps-msgs', null, messages.map((m) => h('article.ps-msg', { dataset: { role: m.role } },
        h('header.ps-msg-role', null, m.role),
        h('pre.ps-msg-text', null, typeof m.content === 'string' ? m.content : JSON.stringify(m.content, null, 2))))))
  ];
}

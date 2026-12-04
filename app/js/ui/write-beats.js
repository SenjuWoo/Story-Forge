// Outline (beats) editor shared by Write's Beats panel and the Bible: done state, inline title and
// summary editing, add, reorder, delete, assign to a chapter and (in Write) "Write this beat".
// Styles live in css/view-write.css (the Bible loads it too).

import { h, signal, Button, IconButton, TextInput, TextArea, Menu, confirmDialog, EmptyState } from './kit.js';
import { newBeat } from '../core/schema.js';
import { moveItem } from './write-model.js';

/**
 * Beats editor. Mutates `project.story.outline` in place and saves through `app.saveProject()`.
 * @param {object} app
 * @param {{ project: object, onWrite?: (beat: object) => any, writing?: { get(): string|null },
 *   chapterTitle?: (chapterId: string) => string, onChange?: () => void, emptyAction?: object }} opts
 *   onWrite: shows "Write this beat"; writing: signal holding the id of the beat being written;
 *   emptyAction: EmptyState action when there are no beats.
 * @returns {HTMLElement & { refresh(): void }}
 */
export function BeatsEditor(app, { project, onWrite, writing, chapterTitle, onChange, emptyAction } = {}) {
  const rev = signal(0);
  const editing = signal(null); // { id, field }
  const outline = () => project.story.outline;
  const changed = () => {
    rev.update((n) => n + 1);
    app.saveProject();
    onChange?.();
  };

  const commit = (beat, field, value) => {
    const v = String(value ?? '').trim();
    editing.set(null);
    if (field === 'title' && !v) { rev.update((n) => n + 1); return; }
    if (beat[field] === v) { rev.update((n) => n + 1); return; }
    beat[field] = v;
    changed();
  };

  const editor = (beat, field) => {
    const el = field === 'title'
      ? TextInput({ value: beat.title, size: 'sm', ariaLabel: 'Beat title', onEnter: (v) => commit(beat, field, v), class: 'write-beat-input' })
      : TextArea({ value: beat.summary, rows: 2, maxRows: 40, autosize: true, ariaLabel: 'Beat summary', placeholder: 'What happens in this beat', class: 'write-beat-input' });
    el.addEventListener('blur', () => { if (editing.peek()?.id === beat.id) commit(beat, field, el.value); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); editing.set(null); rev.update((n) => n + 1); }
    });
    setTimeout(() => { el.focus(); if (el.resize) el.resize(); }, 0);
    return el;
  };

  const menu = (beat, i) => (e) => Menu(e.currentTarget, [
    { label: 'Edit title', icon: 'edit', onClick: () => editing.set({ id: beat.id, field: 'title' }) },
    { label: 'Edit summary', icon: 'type', onClick: () => editing.set({ id: beat.id, field: 'summary' }) },
    { label: beat.done ? 'Mark not done' : 'Mark done', icon: 'check', onClick: () => { beat.done = !beat.done; changed(); } },
    { divider: true },
    { label: 'Move up', icon: 'arrow-up', disabled: i === 0, onClick: () => { if (moveItem(outline(), i, i - 1)) changed(); } },
    { label: 'Move down', icon: 'arrow-down', disabled: i === outline().length - 1, onClick: () => { if (moveItem(outline(), i, i + 1)) changed(); } },
    { label: 'Add a beat after', icon: 'plus', onClick: () => addAt(i + 1) },
    { divider: true },
    {
      label: 'Delete beat', icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog({ title: 'Delete this beat?', body: beat.title || 'Untitled beat', confirmLabel: 'Delete', danger: true }))) return;
        const at = outline().indexOf(beat);
        if (at >= 0) outline().splice(at, 1);
        changed();
      }
    }
  ], { align: 'end', label: beat.title || 'Beat' });

  const addAt = (index) => {
    const beat = newBeat({ title: 'New beat' });
    outline().splice(Math.max(0, Math.min(outline().length, index)), 0, beat);
    changed();
    editing.set({ id: beat.id, field: 'title' });
  };

  const row = (beat, i) => {
    const ed = editing.get();
    const busy = writing && writing.get() === beat.id;
    const where = beat.chapterId && chapterTitle ? chapterTitle(beat.chapterId) : '';
    return h('li.write-beat', { dataset: { beatId: beat.id, done: String(!!beat.done) } },
      IconButton({
        icon: beat.done ? 'check' : 'circle', size: 'sm', active: !!beat.done, class: 'write-beat-check',
        title: beat.done ? 'Written. Click to mark not done' : 'Mark done',
        onClick: () => { beat.done = !beat.done; changed(); }
      }),
      h('div.write-beat-main', null,
        h('span.write-beat-num', null, String(i + 1).padStart(2, '0')),
        ed && ed.id === beat.id && ed.field === 'title'
          ? editor(beat, 'title')
          : h('button.write-beat-title', { type: 'button', onClick: () => editing.set({ id: beat.id, field: 'title' }) }, beat.title || 'Untitled beat'),
        ed && ed.id === beat.id && ed.field === 'summary'
          ? editor(beat, 'summary')
          : h('button.write-beat-summary', { type: 'button', class: { 'is-empty': !beat.summary }, onClick: () => editing.set({ id: beat.id, field: 'summary' }) },
            beat.summary || 'Add what happens'),
        where ? h('span.write-beat-where', null, where) : null,
        // Under the text, so a narrow panel keeps the full width for the beat itself.
        onWrite && !beat.done ? Button({
          label: busy ? 'Writing' : 'Write this beat', icon: 'feather', size: 'sm', variant: 'ghost', busy, class: 'write-beat-write',
          disabled: () => !!(writing && writing.get()), onClick: () => onWrite(beat)
        }) : null),
      h('div.write-beat-actions', null,
        IconButton({ icon: 'more', title: 'Beat actions', size: 'sm', tipPos: 'left', onClick: menu(beat, i) })));
  };

  const el = h('div.write-beats', null,
    () => {
      rev.get();
      const list = outline();
      if (!list.length) {
        return EmptyState({
          icon: 'list', title: 'No outline yet',
          body: 'Beats are the moments your story moves through. Add them one by one or let the model sketch them.',
          action: emptyAction || { label: 'Add a beat', icon: 'plus', onClick: () => addAt(0) },
          secondary: emptyAction ? { label: 'Add a beat', icon: 'plus', onClick: () => addAt(0) } : undefined,
          class: 'write-beats-empty'
        });
      }
      const done = list.filter((b) => b.done).length;
      return [
        h('div.write-beats-meta', null, h('span', null, `${done} of ${list.length} written`),
          h('span.write-beats-bar', { style: { '--p': `${Math.round((done / list.length) * 100)}%` }, 'aria-hidden': 'true' })),
        h('ol.write-beat-list', null, list.map(row)),
        Button({ label: 'Add a beat', icon: 'plus', size: 'sm', variant: 'quiet', class: 'write-beat-add', onClick: () => addAt(list.length) })
      ];
    });
  el.refresh = () => rev.update((n) => n + 1);
  return el;
}

// Top bar: project title (click to rename inline, menu with Bible / Export / Duplicate / Close),
// accent dot, running-task chip with Stop, save state, context meter and the writer-model chip.

import { h, signal, effect, onCleanup, icon, IconButton, Menu, Spinner, Badge, toast } from './kit.js';
import { formatRoute } from './router.js';

/** "1234" -> "1.2k". */
export function compactNumber(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return String(Math.round(v));
}

/** Seconds -> "0:07", "1:05". */
export function elapsedLabel(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function titleArea(app) {
  const editing = signal(false);
  const startEdit = () => { if (app.project.peek()) editing.set(true); };
  const commit = (value) => {
    const p = app.project.peek();
    editing.set(false);
    const v = String(value || '').trim();
    if (!p || !v || v === p.title) return;
    p.title = v.slice(0, 160);
    app.saveProject();
  };
  const menu = (e) => {
    const p = app.project.peek();
    if (!p) return;
    Menu(e.currentTarget, [
      { label: 'Rename', icon: 'edit', onClick: startEdit },
      { label: 'Story bible', icon: 'scroll', onClick: () => app.navigate(formatRoute('bible', p.id)) },
      { label: 'Export JSON', icon: 'download', hint: '.json', onClick: () => app.exportProject(p.id) },
      { label: 'Duplicate', icon: 'copy', onClick: async () => { const c = await app.duplicateProject(p.id); if (c) app.navigate(formatRoute('write', c.id)); } },
      { divider: true },
      { label: 'Close story', icon: 'x', onClick: async () => { await app.closeProject(); app.navigate('#/home'); } }
    ], { label: 'Story' });
  };

  return h('div.shell-title-area', null,
    () => {
      const p = app.project.get();
      app.revision.get();
      if (!p) {
        return h('a.shell-brand', { href: '#/home', 'aria-label': 'Story Forge home' },
          h('span.shell-brand-dot', { 'aria-hidden': 'true' }), h('span', null, 'Story Forge'));
      }
      if (editing.get()) {
        const input = h('input.shell-title-input', {
          value: p.title, 'aria-label': 'Story title', maxlength: '160',
          onKeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(input.value); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing.set(false); }
          },
          onBlur: () => { if (editing.peek()) commit(input.value); }
        });
        setTimeout(() => { input.focus(); input.select(); }, 0);
        return input;
      }
      return h('div.shell-title-wrap', null,
        h('span.shell-accent-dot', { 'aria-hidden': 'true' }),
        h('button.shell-title', { type: 'button', title: 'Rename', 'data-tip': 'Click to rename', 'data-tip-pos': 'bottom', onClick: startEdit }, p.title || 'Untitled story'),
        IconButton({ icon: 'chevron-down', title: 'Story menu', size: 'sm', tipPos: 'bottom', onClick: menu, class: 'shell-title-menu' }));
    });
}

function taskChip(app) {
  const now = signal(Date.now());
  let timer = null;
  const chip = h('div.shell-tasks', { role: 'status', 'aria-live': 'polite' },
    () => {
      const list = app.tasks.get();
      if (!list.length) return null;
      const t = list[list.length - 1];
      const openList = (e) => Menu(e.currentTarget, list.map((x) => ({
        label: `Stop: ${x.label}`, icon: 'stop', onClick: () => x.stop()
      })), { label: 'Running' });
      return h('div.shell-task', null,
        Spinner({ size: 14, label: 'Working' }),
        h('button.shell-task-label', { type: 'button', onClick: openList, title: 'Running tasks' },
          h('span.shell-task-name', null, t.label),
          h('span.shell-task-status', null, () => t.status.get()),
          h('span.shell-task-time.mono', null, () => elapsedLabel(now.get() - t.started)),
          list.length > 1 ? Badge({ label: String(list.length), tone: 'accent' }) : null),
        h('button.shell-task-stop', { type: 'button', title: 'Stop (Esc)', 'data-tip': 'Stop (Esc)', 'data-tip-pos': 'bottom', onClick: () => t.stop() },
          icon('stop', { size: 14 }), h('span', null, 'Stop')));
    });
  const off = effect(() => {
    const running = app.tasks.get().length > 0;
    clearInterval(timer);
    if (running) timer = setInterval(() => now.set(Date.now()), 1000);
  });
  onCleanup(chip, () => { off(); clearInterval(timer); });
  return chip;
}

const SAVE_TEXT = { saved: 'Saved', dirty: 'Edited', saving: 'Saving', error: 'Not saved' };

function saveState(app) {
  return h('span.shell-save', {
    'data-state': () => app.saveState.get(),
    hidden: () => !app.project.get(),
    title: () => (app.saveState.get() === 'error' ? 'The last save failed; it retries on the next change' : 'Saved to your library')
  }, () => SAVE_TEXT[app.saveState.get()] || '');
}

function contextMeter(app) {
  return h('button.shell-context', {
    type: 'button', title: 'Context inspector', 'data-tip': 'What the last request sent', 'data-tip-pos': 'bottom',
    // Nothing to inspect on Home before any request: hide instead of showing an empty meter.
    class: () => ({ 'is-idle': !app.lastReport.get() && !app.project.get() }),
    onClick: () => app.openContextInspector()
  },
  () => {
    const r = app.lastReport.get();
    const total = r && r.tokens ? Number(r.tokens.total) || 0 : 0;
    const budget = r ? Number(r.budget) || Number(r.contextTokens) || 0 : 0;
    const pct = budget ? Math.min(100, Math.round((total / budget) * 100)) : 0;
    const tone = pct >= 90 ? 'danger' : pct >= 75 ? 'warn' : 'ok';
    return [
      h('span.shell-context-bar', { 'aria-hidden': 'true', 'data-tone': tone }, h('i', { style: { width: `${pct}%` } })),
      h('span.shell-context-text.mono', null, r ? `${compactNumber(total)}/${compactNumber(budget)}` : 'ctx')
    ];
  });
}

function modelChip(app) {
  const label = signal('');
  const refresh = () => {
    app.modelLabel('writer').then((t) => label.set(t), () => label.set('Model'));
  };
  const chip = h('button.shell-model', {
    type: 'button', title: 'Switch model', 'data-tip': 'Switch the writing model', 'data-tip-pos': 'bottom',
    onClick: () => app.openModelSwitch({ role: 'writer' })
  }, icon('cpu', { size: 14 }), h('span.shell-model-label', null, () => label.get() || '...'), icon('chevron-down', { size: 12 }));
  const off = app.on('settings:changed', refresh);
  onCleanup(chip, off);
  refresh();
  return chip;
}

/**
 * The top bar element.
 * @param {object} app
 * @returns {HTMLElement}
 */
export function buildTopBar(app) {
  return h('header.shell-topbar', null,
    titleArea(app),
    h('div.grow'),
    taskChip(app),
    saveState(app),
    contextMeter(app),
    modelChip(app),
    IconButton({ icon: 'search', title: 'Command palette (Ctrl+K)', size: 'sm', tipPos: 'left', class: 'shell-palette-btn', onClick: () => app.openPalette ? app.openPalette() : toast('Press Ctrl+K') }));
}

// Command palette (Ctrl+K): fuzzy list of navigation targets, projects and commands registered by
// views through app.commands.register({ id, title, hint, run, when }). fuzzyScore is pure.

import { h, signal, effect, icon, Modal, Kbd } from './kit.js';
import { formatRoute, PROJECT_VIEWS, TOP_VIEWS } from './router.js';

const LABELS = {
  home: ['Home', 'home'], chats: ['Chats', 'message'], forge: ['Forge a new story', 'forge'], settings: ['Settings', 'settings'], presets: ['Presets', 'sliders'],
  write: ['Write', 'pen'], bible: ['Story bible', 'scroll'], play: ['Play', 'play'], vn: ['Visual novel', 'theater'],
  manga: ['Manga', 'panels'], world: ['World', 'globe'], codex: ['Codex', 'book'], gallery: ['Gallery', 'image']
};

/**
 * Fuzzy match score of `query` in `text` (0 = no match; higher is better). Subsequence match with
 * bonuses for word starts, consecutive runs and a prefix. Pure.
 * @param {string} query
 * @param {string} text
 * @returns {number}
 */
export function fuzzyScore(query, text) {
  const q = String(query || '').toLowerCase().trim();
  const t = String(text || '').toLowerCase();
  if (!q) return 1;
  if (!t) return 0;
  const idx = t.indexOf(q);
  if (idx >= 0) return 1000 - idx * 2 - (t.length - q.length) * 0.1 + (idx === 0 ? 200 : 0) + (/[\s\-/:]/.test(t[idx - 1] || ' ') ? 100 : 0);
  let score = 0;
  let ti = 0;
  let run = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return 0;
    const wordStart = found === 0 || /[\s\-/:_.]/.test(t[found - 1]);
    run = found === ti ? run + 1 : 0;
    score += 10 + (wordStart ? 15 : 0) + run * 6 - Math.min(8, found - ti);
    ti = found + 1;
  }
  return Math.max(1, score);
}

/**
 * Rank palette items for a query.
 * @param {{ title: string, hint?: string, group?: string }[]} items
 * @param {string} query
 * @returns {object[]}
 */
export function rankItems(items, query) {
  if (!String(query || '').trim()) return items.slice();
  return items.map((it, i) => ({ it, i, s: Math.max(fuzzyScore(query, it.title), fuzzyScore(query, `${it.group || ''} ${it.hint || ''}`) * 0.5) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.it);
}

/** Built-in commands every page has. Returns a disposer. */
export function registerBuiltinCommands(app) {
  const offs = [
    app.commands.register({ id: 'shell.new', title: 'New story', hint: 'Forge', icon: 'plus', run: () => app.navigate('#/forge') }),
    app.commands.register({ id: 'shell.model', title: 'Switch model', hint: 'Writer model', icon: 'cpu', run: () => app.openModelSwitch({ role: 'writer' }) }),
    app.commands.register({ id: 'shell.context', title: 'Context inspector', hint: 'What the last request sent', icon: 'layers', run: () => app.openContextInspector() }),
    app.commands.register({ id: 'shell.immersive', title: 'Toggle immersive mode', hint: 'Ctrl+.', icon: 'maximize', run: () => app.setImmersive(!app.immersive.peek()) }),
    app.commands.register({ id: 'shell.demo', title: 'Use the offline demo', hint: 'No model needed', icon: 'wifi-off', run: () => app.useDemo() }),
    app.commands.register({ id: 'shell.import', title: 'Import a story or character card', hint: 'JSON or PNG', icon: 'upload', run: () => app.navigate('#/home?import=1') }),
    app.commands.register({
      id: 'shell.export', title: 'Export this story', hint: 'JSON bundle', icon: 'download',
      when: () => !!app.project.peek(), run: () => app.exportProject(app.project.peek().id)
    }),
    app.commands.register({
      id: 'shell.close', title: 'Close this story', icon: 'x', when: () => !!app.project.peek(),
      run: async () => { await app.closeProject(); app.navigate('#/home'); }
    }),
    ...['oled', 'dusk', 'ember', 'paper'].map((t) => app.commands.register({
      id: `shell.theme.${t}`, title: `Theme: ${t[0].toUpperCase()}${t.slice(1)}`, hint: 'Interface', icon: t === 'paper' ? 'sun' : 'moon',
      when: () => app.settings.ui.themeId !== t, run: () => app.theme(t)
    }))
  ];
  return () => offs.forEach((off) => off());
}

async function collectItems(app) {
  const items = [];
  const p = app.project.peek();
  for (const name of TOP_VIEWS) {
    const [title, ic] = LABELS[name];
    items.push({ group: 'Go to', title, icon: ic, run: () => app.navigate(formatRoute(name)) });
  }
  if (p) {
    for (const name of PROJECT_VIEWS) {
      const [title, ic] = LABELS[name];
      items.push({ group: p.title, title, icon: ic, run: () => app.navigate(formatRoute(name, p.id)) });
    }
  }
  // Stories sit above commands: opening one is the most common jump after the views.
  try {
    for (const s of await app.listProjects()) {
      if (p && s.id === p.id) continue;
      items.push({ group: 'Stories', title: s.title, hint: 'Open', icon: 'book', run: () => app.navigate(formatRoute('write', s.id)) });
    }
  } catch { /* the library is optional here */ }
  for (const c of app.commands.list()) {
    items.push({ group: 'Commands', title: c.title, hint: c.hint || '', icon: c.icon || 'zap', run: c.run, id: c.id });
  }
  return items;
}

/**
 * Open the palette (one at a time). Returns the modal api.
 * @param {object} app
 */
let openOne = null;
export function openPalette(app) {
  if (openOne) { openOne.panel.querySelector('input')?.focus(); return openOne; }
  const query = signal('');
  const all = signal([]);
  const active = signal(0);
  const ranked = () => rankItems(all.get(), query.get()).slice(0, 60);

  const run = (it) => {
    if (!it) return;
    m.close();
    setTimeout(() => {
      try {
        const out = it.run();
        if (out && typeof out.catch === 'function') out.catch((err) => app.showError(err));
      } catch (err) { app.showError(err); }
    }, 0);
  };

  const input = h('input.shell-palette-input', {
    type: 'text', placeholder: 'Go to, open a story, run a command...', 'aria-label': 'Command', autocomplete: 'off', spellcheck: 'false',
    onInput: (e) => { query.set(e.target.value); active.set(0); },
    onKeydown: (e) => {
      const list = ranked();
      if (e.key === 'ArrowDown') { e.preventDefault(); active.set(Math.min(list.length - 1, active.peek() + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active.set(Math.max(0, active.peek() - 1)); }
      else if (e.key === 'Enter') { e.preventDefault(); run(list[active.peek()]); }
    }
  });
  const listEl = h('div.shell-palette-list', { role: 'listbox', 'aria-label': 'Results' }, () => {
    const list = ranked();
    if (!list.length) return h('div.shell-palette-empty', null, all.get().length ? 'Nothing matches.' : 'Loading...');
    let group = null;
    const out = [];
    list.forEach((it, i) => {
      if (!query.get() && it.group !== group) { group = it.group; out.push(h('div.shell-palette-group', { role: 'presentation' }, group)); }
      out.push(h('button.shell-palette-item', {
        type: 'button', role: 'option', 'aria-selected': () => String(active.get() === i), dataset: { index: String(i) },
        onClick: () => run(it), onPointermove: () => { if (active.peek() !== i) active.set(i); }
      }, icon(it.icon || 'arrow-right', { size: 16 }), h('span.shell-palette-title', null, it.title),
      query.get() && it.group ? h('span.shell-palette-hint', null, it.group) : it.hint ? h('span.shell-palette-hint', null, it.hint) : null));
    });
    return out;
  });
  const offScroll = effect(() => {
    const i = active.get();
    const el = listEl.querySelector(`[data-index="${i}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  });
  const m = Modal({
    title: 'Command palette', size: 'md', class: 'shell-palette', initialFocus: input,
    body: [h('div.shell-palette-field', null, icon('search', { size: 16 }), input, Kbd('esc')), listEl],
    onClose: () => { openOne = null; offScroll(); }
  });
  openOne = m;
  collectItems(app).then((items) => all.set(items));
  return m;
}

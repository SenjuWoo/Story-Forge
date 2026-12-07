// Home: "what do you want to do" first (Chat, Group chat, Adventure, Write, Simulate; each opens
// a start sheet from ui/home-start.js), then the characters in the library's worlds (0.4.5: every
// cast entry in one shelf, separate from the worlds that hold it, so SillyTavern imports surface
// as characters), then the worlds in the library (cover, genres, counts,
// last used; a card reopens the view it was last used in, its menu starts any mode in it),
// search and sort, import (button or drop a file anywhere), the starter worlds and the engine.

import {
  h, mount as mountNodes, clear, signal, onCleanup, Button, IconButton, TextInput, Segmented, Card, EmptyState,
  Menu, pickFile, icon, toast, confirmDialog
} from '../kit.js';
import { STARTERS } from '../../data/index.js';
import { starterArt } from '../../data/starter-art.js';
import { illustratedStarter } from '../starter-art.js';
import { createLivingImage } from '../living.js';
import { formatRoute, PROJECT_VIEWS } from '../router.js';
import { openStart, START_MODES } from '../home-start.js';

const LIVING_MAX = 8;

/**
 * "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", or a date. Pure.
 * @param {string} iso
 * @param {number} [now=Date.now()]
 * @returns {string}
 */
export function relativeTime(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 172800) return 'yesterday';
  if (s < 86400 * 14) return `${Math.round(s / 86400)} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

/** Small stable hash (cover layout). */
export function hash32(s) {
  let x = 2166136261;
  for (const ch of String(s)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); }
  return x >>> 0;
}

/**
 * Count line for a library card from `index`. Pure.
 * @param {object} index
 * @returns {string}
 */
export function countsLine(index = {}) {
  const parts = [];
  const n = (v, one, many) => (v ? `${Number(v).toLocaleString('en-US')} ${v === 1 ? one : many}` : null);
  parts.push(n(index.chapters, 'chapter', 'chapters'));
  parts.push(n(index.words, 'word', 'words'));
  parts.push(n(index.characters, 'character', 'characters'));
  if (index.sessions) parts.push(n(index.sessions, 'session', 'sessions'));
  if (index.pages) parts.push(n(index.pages, 'page', 'pages'));
  return parts.filter(Boolean).join(' · ');
}

/** Toggle one id in a selection list. Pure. */
export function toggleSelected(list, id) {
  const out = [...(list || [])];
  const i = out.indexOf(id);
  if (i >= 0) out.splice(i, 1); else out.push(id);
  return out;
}

/**
 * The summaries that are worlds (stories), as opposed to library projects such as the
 * characters library (0.4.5), which Home never lists as a world. Pure.
 * @param {object[]} list project summaries
 * @returns {object[]}
 */
export function visibleWorlds(list = []) {
  return (list || []).filter((s) => s && !(s.index && s.index.libraryKind === 'characters'));
}

/** How many character cards the Home shelf shows before pointing into the worlds. */
export const CHARACTERS_SHOWN = 24;

/**
 * Every character in the given project documents, flattened for the Home shelf (0.4.5):
 * characters are their own library citizen, separate from the worlds (projects) that hold
 * them, so SillyTavern imports surface here however the import was shaped. Player personas
 * and switched-off entries stay out. Pure.
 * @param {object[]} docs project documents
 * @param {number} [cap] cards shown on the shelf (the total is always reported)
 * @returns {{ shown: object[], total: number }}
 */
export function libraryCharacters(docs = [], cap = CHARACTERS_SHOWN) {
  const out = [];
  for (const d of docs || []) {
    if (!d || !Array.isArray(d.codex)) continue;
    for (const e of d.codex) {
      if (!e || e.type !== 'character' || e.enabled === false) continue;
      if (e.fields && e.fields.isPlayer) continue;
      out.push({
        projectId: d.id, projectTitle: d.title || 'Untitled', id: e.id,
        name: e.name || 'Unnamed', line: String(e.summary || '').split('\n')[0].trim(),
        assetId: e.imageAssetId || null
      });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { shown: out.slice(0, cap), total: out.length };
}

function genreInfo(app, ids = []) {
  return (ids || []).map((id) => app.presets.get('genre', id)).filter((g) => g && ids.includes(g.id));
}

/**
 * The cover letter for a title: the first letter after a leading article, so "The Ninth Ward"
 * gets N rather than a shelf full of T.
 * @param {string} title
 * @returns {string}
 */
export function coverLetter(title) {
  const t = String(title || '').trim().replace(/^(the|a|an)\s+(?=\S)/i, '');
  const m = t.match(/\p{L}|\p{N}/u);
  return m ? m[0].toUpperCase() : '?';
}

/** Abstract generated cover from the genre accents (no image needed). */
function abstractCover(seed, accents, letter) {
  const x = hash32(seed);
  const a = accents[0] || '#ff7a3d';
  const b = accents[1] || accents[0] || '#6c5ce7';
  return h('div.home-cover', {
    style: {
      '--c1': a, '--c2': b,
      '--x1': `${20 + (x % 60)}%`, '--y1': `${10 + ((x >>> 8) % 40)}%`,
      '--x2': `${10 + ((x >>> 16) % 80)}%`, '--y2': `${55 + ((x >>> 4) % 40)}%`,
      '--rot': `${(x >>> 12) % 360}deg`
    },
    'aria-hidden': 'true'
  }, h('span.home-cover-letter', null, letter || ''));
}

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-home');
  const disposers = [];
  const living = [];
  const projects = signal(null);
  const characters = signal(null);
  const selectMode = signal(false);
  const selected = signal([]);
  const search = signal('');
  const sort = signal('recent');
  const engine = signal('');
  const dragging = signal(false);

  const refresh = async () => {
    try { projects.set(await app.listProjects()); } catch (err) { projects.set([]); app.showError(err); }
    refreshCharacters();
  };
  // The character shelf (0.4.5): cast entries from the newest worlds, flattened. Loading whole
  // documents is bounded like characterSources (ui/home-start.js): 16 worlds, cards capped —
  // but library projects (the characters library) always load first, however old they are.
  const refreshCharacters = async () => {
    const all = projects.get() || [];
    const libs = all.filter((s) => s.index && s.index.libraryKind === 'characters');
    const rest = all.filter((s) => !(s.index && s.index.libraryKind === 'characters'));
    const docs = await Promise.all([...libs, ...rest].slice(0, 16).map((s) => app.store.get('projects', s.id).catch(() => null)));
    characters.set(libraryCharacters(docs));
  };
  const refreshEngine = () => app.modelLabel('writer').then((t) => engine.set(t), () => engine.set(''));

  const lastView = (id) => {
    try { const v = globalThis.localStorage.getItem(`sf.lastView.${id}`); return PROJECT_VIEWS.includes(v) ? v : null; } catch { return null; }
  };
  const openProject = (id) => app.navigate(formatRoute(lastView(id) || 'write', id));
  const startMode = (id) => (id === 'write' ? app.navigate('#/forge') : openStart(app, id));

  const importFiles = async (files) => {
    for (const f of files || []) {
      const p = await app.importProjectFile(f);
      if (p && files.length === 1) { openProject(p.id); return; }
    }
    refresh();
  };
  const doImport = async () => importFiles(await pickFile({ accept: '.json,.png,application/json,image/png', multiple: true }));
  const openSillyTavern = async () => (await import('../setup.js')).openStImport(app, { onDone: () => refresh() });

  let starting = false; // opening a starter loads its pictures: a second click must not open a second copy
  const startStarter = async (starter) => {
    if (starting) return;
    starting = true;
    let p;
    try {
      p = await illustratedStarter(app, starter);
    } finally {
      starting = false;
    }
    const d = app.settings.defaults || {};
    if (d.artStyleId && !p.settings.artStyleId) p.settings.artStyleId = d.artStyleId;
    const saved = await app.addProject(p);
    openProject(saved.id);
  };

  // "New chat with ..." (0.3.0): the story's characters, one tap starts a chat in Play.
  const chatMenu = async (anchor, s) => {
    const doc = await app.store.get('projects', s.id).catch(() => null);
    const chars = ((doc && doc.codex) || []).filter((e) => e.type === 'character' && e.enabled !== false).slice(0, 16);
    if (!chars.length) { toast('This story has no characters yet.', { tone: 'info' }); return; }
    Menu(anchor, chars.map((c) => ({ label: c.name, icon: 'user', onClick: () => app.navigate(formatRoute('play', s.id, { query: { chatWith: c.id } })) })), { label: 'New chat with', align: 'end' });
  };

  const cardMenu = (s) => (e) => Menu(e.currentTarget, [
    { label: 'Open', icon: 'book', onClick: () => openProject(s.id) },
    { label: 'New chat with…', icon: 'message', onClick: ((anchor) => () => setTimeout(() => chatMenu(anchor, s), 0))(e.currentTarget) },
    { label: 'Group chat', icon: 'users', onClick: () => openStart(app, 'group') },
    { label: 'Adventure', icon: 'swords', onClick: () => app.navigate(formatRoute('play', s.id, { query: { new: 'rpg', scenario: 'this' } })) },
    { label: 'Write', icon: 'feather', onClick: () => app.navigate(formatRoute('write', s.id)) },
    { label: 'Simulate', icon: 'globe', onClick: () => app.navigate(formatRoute('world', s.id)) },
    { label: 'Export JSON', icon: 'download', hint: '.json', onClick: () => app.exportProject(s.id) },
    { label: 'Duplicate', icon: 'copy', onClick: async () => { await app.duplicateProject(s.id); refresh(); } },
    { divider: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: async () => { if (await app.deleteProject(s.id)) refresh(); } }
  ], { label: s.title, align: 'end' });

  const coverFor = (s, accents, index) => {
    const idx = s.index || {};
    const letter = coverLetter(s.title);
    const media = h('div.home-media', null, abstractCover(s.id, accents, letter));
    if (idx.coverAssetId) {
      app.asset(idx.coverAssetId).then((url) => {
        if (!url || !media.isConnected) return;
        if (app.settings.ui.livingImages && index < LIVING_MAX) {
          const live = createLivingImage(media, { src: url, preset: 'gentle', interactive: false, reduceMotion: !!app.settings.ui.reduceMotion });
          living.push(live);
        } else {
          media.appendChild(h('img.home-cover-img', { src: url, alt: '', loading: 'lazy' }));
        }
      });
    }
    return media;
  };

  const deleteSelected = async () => {
    const ids = [...selected.get()];
    if (!ids.length) return;
    const ok = await confirmDialog({
      title: `Delete ${ids.length} ${ids.length === 1 ? 'world' : 'worlds'}?`,
      body: 'The selected worlds are removed from your library. Their pictures stay in the asset library.',
      confirmLabel: 'Delete', cancelLabel: 'Keep them', danger: true
    });
    if (!ok) return;
    for (const id of ids) await app.deleteProject(id, { confirm: false });
    selected.set([]);
    selectMode.set(false);
    refresh();
    toast(ids.length === 1 ? 'World deleted.' : `${ids.length} worlds deleted.`, { tone: 'ok' });
  };
  const toggleSelectMode = () => {
    const on = !selectMode.get();
    selectMode.set(on);
    if (!on) selected.set([]);
  };

  const projectCard = (s, i) => {
    const idx = s.index || {};
    const genres = genreInfo(app, idx.genreIds);
    const accents = genres.map((g) => g.accent);
    const sub = [genres.map((g) => g.name).join(' · '), relativeTime(s.updatedAt) && `edited ${relativeTime(s.updatedAt)}`].filter(Boolean).join(' · ');
    const card = Card({
      title: s.title || 'Untitled',
      subtitle: sub,
      media: coverFor(s, accents, i),
      accent: accents[0],
      ratio: '16 / 10',
      onClick: () => { if (selectMode.get()) selected.set(toggleSelected(selected.get(), s.id)); else openProject(s.id); },
      body: h('div.home-card-body', null,
        idx.premise ? h('p.home-card-premise', null, idx.premise) : null,
        countsLine(idx) ? h('p.home-card-counts', null, countsLine(idx)) : null),
      actions: [IconButton({ icon: 'more', title: 'Chat, adventure, write or simulate in this world', size: 'sm', onClick: cardMenu(s) })]
    });
    card.classList.add('home-card');
    card.appendChild(h('span.home-card-check', {
      hidden: () => !selectMode.get(),
      class: () => (selected.get().includes(s.id) ? 'home-card-check is-on' : 'home-card-check'),
      'aria-hidden': 'true'
    }, () => (selected.get().includes(s.id) ? icon('check', { size: 14 }) : null)));
    const menuBtn = card.querySelector('.sf-card-actions [data-tip]');
    if (menuBtn) menuBtn.dataset.tipPos = 'left'; // the button sits on the card's right edge
    card.dataset.projectId = s.id;
    return card;
  };

  const charMenu = (c) => (e) => Menu(e.currentTarget, [
    { label: `New chat with ${c.name || 'them'}`, icon: 'message', onClick: () => app.navigate(formatRoute('play', c.projectId, { query: { chatWith: c.id } })) },
    { label: 'Open character card', icon: 'user', onClick: () => app.navigate(`#/p/${c.projectId}/codex/${c.id}`) },
    { label: `Open ${c.projectTitle}`, icon: 'book', onClick: () => openProject(c.projectId) }
  ], { label: c.name });

  const characterCard = (c) => {
    const media = h('div.home-media', null, abstractCover(`${c.projectId}:${c.id}`, [], coverLetter(c.name)));
    if (c.assetId) {
      app.asset(c.assetId).then((url) => {
        if (url && media.isConnected) media.appendChild(h('img.home-cover-img', { src: url, alt: '', loading: 'lazy' }));
      }, () => {});
    }
    const card = Card({
      title: c.name || 'Unnamed',
      subtitle: [c.line, c.projectTitle].filter(Boolean).join(' · '),
      media,
      ratio: '4 / 5',
      onClick: () => app.navigate(`#/p/${c.projectId}/codex/${c.id}`),
      actions: [IconButton({ icon: 'more', title: `Chat with ${c.name || 'this character'}, or open the card`, size: 'sm', onClick: charMenu(c) })]
    });
    card.classList.add('home-card', 'home-char-card');
    card.dataset.characterId = c.id;
    return card;
  };

  const starterCard = (st) => {
    const genres = genreInfo(app, st.genreIds);
    const accents = genres.map((g) => g.accent);
    const card = Card({
      title: st.title,
      subtitle: genres.map((g) => g.name).join(' · '),
      media: h('div.home-media', null, abstractCover(st.id, accents, coverLetter(st.title)),
        starterArt(st).cover ? h('img.home-cover-img', { src: starterArt(st).cover, alt: '', loading: 'lazy', onerror: (e) => e.currentTarget.remove() }) : null),
      accent: accents[0],
      ratio: '21 / 9',
      onClick: () => startStarter(st),
      body: h('p.home-card-premise', null, st.premise)
    });
    card.classList.add('home-starter');
    card.dataset.starter = st.id;
    return card;
  };

  const visible = () => {
    const list = visibleWorlds(projects.get());
    const q = search.get().trim().toLowerCase();
    const out = q ? list.filter((s) => `${s.title} ${(s.index && s.index.premise) || ''}`.toLowerCase().includes(q)) : list.slice();
    if (sort.get() === 'title') out.sort((a, b) => String(a.title).localeCompare(String(b.title)));
    return out;
  };

  const library = () => {
    const list = projects.get();
    if (list === null) return h('div.home-loading.faint', null, 'Opening your library...');
    if (!list.length) {
      return EmptyState({
        icon: 'feather',
        title: 'No worlds yet',
        body: 'Pick something to do above, or step into one of the starter worlds below. Everything you make lands here. The free route needs no key.',
        action: { label: 'Chat with someone', icon: 'message', onClick: () => startMode('chat') },
        secondary: { label: 'Open a starter world', onClick: () => startStarter(STARTERS[0]) },
        class: 'home-empty'
      });
    }
    const shown = visible();
    living.splice(0).forEach((l) => l.destroy());
    return shown.length
      ? h('div.home-grid', null, shown.map(projectCard))
      : h('p.home-none.dim', null, 'No world matches that search.');
  };

  const root = h('div.home', {
    class: () => ({ 'is-dragging': dragging.get() }),
    onDragover: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dragging.set(true); } },
    onDragleave: (e) => { if (e.target === root || !root.contains(e.relatedTarget)) dragging.set(false); },
    onDrop: (e) => { e.preventDefault(); dragging.set(false); importFiles([...(e.dataTransfer?.files || [])]); }
  },
  h('section.home-hero', null,
    h('p.home-kicker', null, 'Story Forge'),
    h('h1.home-title', null, 'What do you want to ', h('em', null, 'do'), ' tonight?'),
    h('div.home-modes', { role: 'list' }, START_MODES.map((m) => h('button', {
      type: 'button', role: 'listitem', class: ['home-mode', `home-mode--${m.id}`], dataset: { mode: m.id }, onClick: () => startMode(m.id)
    }, h('span.home-mode-icon', { 'aria-hidden': 'true' }, icon(m.icon, { size: 22 })),
    h('span.home-mode-title', null, m.title),
    h('span.home-mode-line', null, m.line)))),
    h('p.home-lede', null, 'Every world you make or open can do all of it: chat with its people, play it, write it, watch it as a visual novel or a manga, or let it live on its own.'),
    h('div.home-actions', null,
      Button({ label: 'Import', icon: 'upload', variant: 'ghost', size: 'md', onClick: doImport, title: 'Story Forge JSON or a character card (PNG/JSON)', class: 'home-import' }),
      // 0.3.0 (SPEC 6.21): the whole SillyTavern library in one go (ui/setup.js).
      Button({ label: 'Bring my SillyTavern', icon: 'users', variant: 'quiet', size: 'md', onClick: () => openSillyTavern(), title: 'Characters, lorebooks, personas, groups, presets and chats', class: 'home-st' })),
    h('p.home-engine', null, icon('cpu', { size: 14 }), h('span', null, 'Writing with: '),
      h('strong', null, () => engine.get() || '...'),
      h('a', { href: '#/settings?tab=models' }, 'Change'))),
  h('section.home-section.home-characters', { hidden: () => { const c = characters.get(); return !c || !c.total; } },
    h('header.home-head', null,
      h('h2.home-h', null, 'Characters', h('span.home-count', null, () => { const c = characters.get(); return c && c.total ? String(c.total) : ''; })),
      h('p.home-sub.dim', null, 'Everyone in your worlds, in one place — imported SillyTavern characters included.')),
    () => { const c = characters.get(); return c ? h('div.home-grid.home-char-grid', null, c.shown.map(characterCard)) : null; },
    () => { const c = characters.get(); return c && c.total > c.shown.length
      ? h('p.home-sub.dim', null, `Showing ${c.shown.length} of ${c.total} characters. Open a world below to see the rest.`) : null; }),
  h('section.home-section', null,
    h('header.home-head', null,
      h('h2.home-h', null, 'Your worlds', h('span.home-count', null, () => {
        const n = (projects.get() || []).length;
        return n ? String(n) : '';
      })),
      h('div.home-tools', { hidden: () => !(projects.get() || []).length },
        TextInput({ value: search, type: 'search', placeholder: 'Search worlds', ariaLabel: 'Search worlds', size: 'sm' }),
        Segmented({ value: sort, size: 'sm', ariaLabel: 'Sort', options: [{ value: 'recent', label: 'Recent' }, { value: 'title', label: 'Title' }] }),
        h('span', { hidden: () => !selectMode.get() },
          Button({
            label: () => `Delete ${selected.get().length}`, icon: 'trash', size: 'sm', variant: 'danger',
            class: 'home-select-delete', disabled: () => !selected.get().length, onClick: deleteSelected
          })),
        Button({
          label: () => (selectMode.get() ? 'Done' : 'Select'), icon: 'check', size: 'sm',
          variant: 'ghost', class: 'home-select-toggle', onClick: toggleSelectMode
        }))),
    h('div.home-library', null, library)),
  h('section.home-section', null,
    h('header.home-head', null,
      h('h2.home-h', null, 'Starter worlds'),
      h('p.home-sub.dim', null, 'Complete casts, places and pictures. Open one, then chat, play, write or simulate in it.')),
    h('div.home-starters', null, STARTERS.map(starterCard))),
  h('div.home-drop', { 'aria-hidden': 'true' }, icon('upload', { size: 28 }), h('span', null, 'Drop a story file or character card to import it')));

  mountNodes(el, root);
  disposers.push(app.on('settings:changed', refreshEngine));
  disposers.push(app.on('project:saved', refresh));
  disposers.push(app.on('project:deleted', refresh));
  onCleanup(root, () => living.splice(0).forEach((l) => l.destroy()));
  refresh();
  refreshEngine();
  if (params.query && params.query.import === '1') setTimeout(doImport, 0);
  if (params.query && params.query.import === 'sillytavern') setTimeout(openSillyTavern, 0);
  if (params.query && params.query.start) setTimeout(() => startMode(String(params.query.start)), 0);
  return () => { disposers.forEach((d) => d()); clear(el); };
}


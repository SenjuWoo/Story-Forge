// Home: hero with one primary action, the library (cover, genres, counts, last edited; open,
// export, duplicate, delete), search and sort, import (button or drop a file anywhere), the
// starter worlds row and the active writing engine.

import {
  h, mount as mountNodes, clear, signal, onCleanup, Button, IconButton, TextInput, Segmented, Card, EmptyState,
  Menu, pickFile, icon, toast
} from '../kit.js';
import { STARTERS } from '../../data/index.js';
import { starterArt } from '../../data/starter-art.js';
import { illustratedStarter } from '../starter-art.js';
import { createLivingImage } from '../living.js';
import { formatRoute } from '../router.js';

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
  const search = signal('');
  const sort = signal('recent');
  const engine = signal('');
  const dragging = signal(false);

  const refresh = async () => {
    try { projects.set(await app.listProjects()); } catch (err) { projects.set([]); app.showError(err); }
  };
  const refreshEngine = () => app.modelLabel('writer').then((t) => engine.set(t), () => engine.set(''));

  const openProject = (id) => app.navigate(formatRoute('write', id));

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

  const projectCard = (s, i) => {
    const idx = s.index || {};
    const genres = genreInfo(app, idx.genreIds);
    const accents = genres.map((g) => g.accent);
    const sub = [genres.map((g) => g.name).join(' · '), relativeTime(s.updatedAt) && `edited ${relativeTime(s.updatedAt)}`].filter(Boolean).join(' · ');
    const card = Card({
      title: s.title || 'Untitled story',
      subtitle: sub,
      media: coverFor(s, accents, i),
      accent: accents[0],
      ratio: '16 / 10',
      onClick: () => openProject(s.id),
      body: h('div.home-card-body', null,
        idx.premise ? h('p.home-card-premise', null, idx.premise) : null,
        countsLine(idx) ? h('p.home-card-counts', null, countsLine(idx)) : null),
      actions: [IconButton({ icon: 'more', title: 'Story actions', size: 'sm', onClick: cardMenu(s) })]
    });
    card.classList.add('home-card');
    const menuBtn = card.querySelector('.sf-card-actions [data-tip]');
    if (menuBtn) menuBtn.dataset.tipPos = 'left'; // the button sits on the card's right edge
    card.dataset.projectId = s.id;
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
    const list = projects.get() || [];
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
        title: 'Your library is empty',
        body: 'Start from an idea, a picture or nothing at all, or step into one of the starter worlds below. The free route needs no key.',
        action: { label: 'Forge a story', icon: 'forge', onClick: () => app.navigate('#/forge') },
        secondary: { label: 'Open a starter world', onClick: () => startStarter(STARTERS[0]) },
        class: 'home-empty'
      });
    }
    const shown = visible();
    living.splice(0).forEach((l) => l.destroy());
    return shown.length
      ? h('div.home-grid', null, shown.map(projectCard))
      : h('p.home-none.dim', null, 'No story matches that search.');
  };

  const root = h('div.home', {
    class: () => ({ 'is-dragging': dragging.get() }),
    onDragover: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dragging.set(true); } },
    onDragleave: (e) => { if (e.target === root || !root.contains(e.relatedTarget)) dragging.set(false); },
    onDrop: (e) => { e.preventDefault(); dragging.set(false); importFiles([...(e.dataTransfer?.files || [])]); }
  },
  h('section.home-hero', null,
    h('p.home-kicker', null, 'Story Forge'),
    h('h1.home-title', null, 'A dark room with ', h('em', null, 'one lit page'), ' in it.'),
    h('p.home-lede', null, 'Forge a world from a single line, then write it, play it, watch it as a visual novel or a manga, or let its people live on their own.'),
    h('div.home-actions', null,
      Button({ label: 'Forge a story', icon: 'forge', variant: 'primary', size: 'lg', onClick: () => app.navigate('#/forge'), class: 'home-forge' }),
      Button({ label: 'Import', icon: 'upload', variant: 'ghost', size: 'lg', onClick: doImport, title: 'Story Forge JSON or a character card (PNG/JSON)', class: 'home-import' }),
      // 0.3.0 (SPEC 6.21): the whole SillyTavern library in one go (ui/setup.js).
      Button({ label: 'Bring my SillyTavern', icon: 'users', variant: 'quiet', size: 'lg', onClick: () => openSillyTavern(), title: 'Characters, lorebooks, personas, groups, presets and chats', class: 'home-st' })),
    h('p.home-engine', null, icon('cpu', { size: 14 }), h('span', null, 'Writing with: '),
      h('strong', null, () => engine.get() || '...'),
      h('a', { href: '#/settings?tab=models' }, 'Change'))),
  h('section.home-section', null,
    h('header.home-head', null,
      h('h2.home-h', null, 'Your library', h('span.home-count', null, () => {
        const n = (projects.get() || []).length;
        return n ? String(n) : '';
      })),
      h('div.home-tools', { hidden: () => !(projects.get() || []).length },
        TextInput({ value: search, type: 'search', placeholder: 'Search stories', ariaLabel: 'Search stories', size: 'sm' }),
        Segmented({ value: sort, size: 'sm', ariaLabel: 'Sort', options: [{ value: 'recent', label: 'Recent' }, { value: 'title', label: 'Title' }] }))),
    h('div.home-library', null, library)),
  h('section.home-section', null,
    h('header.home-head', null,
      h('h2.home-h', null, 'Starter worlds'),
      h('p.home-sub.dim', null, 'Complete casts, places and an opening. One click and you are writing.')),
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
  return () => { disposers.forEach((d) => d()); clear(el); };
}


// Chats (0.5.0, SPEC 6.36): the chat home, apart from the story tools. Recent chats across every
// world (from the listing index, so no world is loaded just to list its chats), the characters of
// the whole library with search, favourites and tags, and one tap to chat: a character opens the
// newest one-on-one chat with them, else a new one. Starting a chat, a group chat, importing a card
// or the SillyTavern library are one button each. Chat data stays in its world.

import {
  h, mount as mountNodes, clear, signal, Button, IconButton, TextInput, Segmented, Chips, Card, EmptyState,
  Menu, pickFile, icon, toast
} from '../kit.js';
import { formatRoute } from '../router.js';
import { openStart } from '../home-start.js';
import { relativeTime, coverLetter, abstractCover } from './home.js';
import {
  chatSummaries, recentChats, libraryCharacters, filterCharacters, characterTags, chatTarget, setFavourite
} from '../../core/chats.js';

/** Worlds whose documents are loaded for the characters shelf (library projects always first). */
export const CHAT_WORLDS_LOADED = 40;
const CHATS_SHOWN = 12;
const CARDS_SHOWN = 60;

/**
 * Filter recent chats by words over title, cast, world and the last line. Pure.
 * @param {object[]} chats recentChats() items
 * @param {string} q
 */
export function filterChats(chats = [], q = '') {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return chats;
  return chats.filter((c) => {
    const hay = `${c.title} ${(c.castNames || []).join(' ')} ${c.projectTitle} ${c.last}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await Promise.all([app.css('view-home'), app.css('view-chats')]);
  const disposers = [];
  const chats = signal(null); // recentChats() items
  const chars = signal(null); // libraryCharacters() result
  const worlds = signal({ loaded: 0, total: 0 });
  const search = signal(String((params.query && params.query.q) || ''));
  const show = signal(params.query && params.query.fav === '1' ? 'fav' : 'all');
  const tag = signal(null);
  const allChats = signal(false);
  const allCards = signal(false);
  let docs = new Map(); // projectId -> loaded document (this view's own copies)

  const refresh = async () => {
    let list = [];
    try { list = await app.listProjects(); } catch (err) { app.showError(err); }
    const libs = list.filter((s) => s.index && s.index.libraryKind === 'characters');
    const rest = list.filter((s) => !(s.index && s.index.libraryKind === 'characters'));
    const wanted = [...libs, ...rest].slice(0, CHAT_WORLDS_LOADED);
    // Worlds saved before 0.5.0 have no chat summary in their index yet: those with sessions are
    // loaded (they are loaded for the characters shelf anyway) and summarised here.
    const extra = rest.filter((s) => s.index && s.index.sessions && !Array.isArray(s.index.chats) && !wanted.includes(s)).slice(0, CHAT_WORLDS_LOADED);
    const loaded = await Promise.all([...wanted, ...extra].map((s) => app.store.get('projects', s.id).catch(() => null)));
    docs = new Map(loaded.filter(Boolean).map((d) => [d.id, d]));
    const listing = list.map((s) => {
      if (s.index && Array.isArray(s.index.chats)) return s;
      const d = docs.get(s.id);
      return d ? { ...s, index: { ...(s.index || {}), chats: chatSummaries(d) } } : s;
    });
    chats.set(recentChats(listing, { cap: 200 }));
    chars.set(libraryCharacters(wanted.map((s) => docs.get(s.id)).filter(Boolean), CARDS_SHOWN));
    worlds.set({ loaded: wanted.length, total: list.length });
  };

  const openChat = (c) => app.navigate(formatRoute('play', c.projectId, { query: { session: c.id } }));
  const tapCharacter = (c) => {
    const t = chatTarget(c, chats.get() || []);
    app.navigate(formatRoute('play', t.projectId, { query: t.query }));
  };
  const newChatWith = (c) => app.navigate(formatRoute('play', c.projectId, { query: { chatWith: c.id } }));

  // Favourites live on the codex entry (and the card's own `fav`), so they travel with the world.
  const toggleFav = async (c) => {
    const open = app.project.peek();
    const doc = open && open.id === c.projectId ? open : (docs.get(c.projectId) || await app.store.get('projects', c.projectId).catch(() => null));
    const entry = doc && (doc.codex || []).find((e) => e.id === c.id);
    if (!entry) { toast('That character is no longer there.', { tone: 'warn' }); return; }
    setFavourite(entry, !c.fav);
    try {
      if (open && open.id === doc.id) await app.saveProject({ now: true });
      else await app.writeProjectDoc(doc);
    } catch (err) { app.showError(err); return; }
    const r = chars.get();
    const all = r.all.map((x) => (x.projectId === c.projectId && x.id === c.id ? { ...x, fav: !c.fav } : x))
      .sort((a, b) => (Number(b.fav) - Number(a.fav)) || a.name.localeCompare(b.name));
    chars.set({ ...r, all, shown: all.slice(0, CARDS_SHOWN) });
  };

  const importCard = async () => {
    const files = await pickFile({ accept: '.json,.png,application/json,image/png', multiple: true });
    for (const f of files || []) await app.importProjectFile(f);
    refresh();
  };
  const openSillyTavern = async () => (await import('../setup.js')).openStImport(app, { onDone: () => refresh() });

  const avatar = (seed, name, assetId, cls = 'chats-avatar') => {
    const box = h(`span.${cls}`, { 'aria-hidden': 'true' }, abstractCover(seed, [], coverLetter(name)));
    if (assetId) {
      app.asset(assetId).then((url) => {
        if (url && box.isConnected) box.appendChild(h('img', { src: url, alt: '', loading: 'lazy' }));
      }, () => {});
    }
    return box;
  };

  const chatRow = (c) => h('li.chats-row', { dataset: { sessionId: c.id, projectId: c.projectId } },
    h('button.chats-row-main', { type: 'button', onClick: () => openChat(c), title: `Open ${c.title}` },
      avatar(`${c.projectId}:${(c.castIds || [])[0] || c.id}`, (c.castNames || [])[0] || c.title, c.avatarId),
      h('span.chats-row-text', null,
        h('span.chats-row-top', null,
          h('strong.chats-row-title', null, c.title),
          c.group ? h('span.chats-row-tag', null, icon('users', { size: 12 }), 'group') : null,
          c.mode !== 'chat' ? h('span.chats-row-tag', null, icon('swords', { size: 12 }), 'adventure') : null,
          h('span.chats-row-time.faint', null, relativeTime(c.updatedAt))),
        h('span.chats-row-last.dim', null, c.last ? `${c.lastRole === 'player' ? 'You: ' : ''}${c.last}` : 'No messages yet'),
        h('span.chats-row-world.faint', null, [c.projectTitle, c.messages ? `${c.messages} messages` : ''].filter(Boolean).join(' · ')))),
    IconButton({
      icon: 'more', title: 'More', size: 'sm', tipPos: 'left',
      onClick: (e) => Menu(e.currentTarget, [
        { label: 'Open chat', icon: 'message', onClick: () => openChat(c) },
        { label: `Open ${c.projectTitle}`, icon: 'book', onClick: () => app.navigate(formatRoute('play', c.projectId)) }
      ], { label: c.title, align: 'end' })
    }));

  const charMenu = (c) => (e) => Menu(e.currentTarget, [
    { label: `New chat with ${c.name}`, icon: 'plus', onClick: () => newChatWith(c) },
    { label: c.fav ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onClick: () => toggleFav(c) },
    { label: 'Open character card', icon: 'user', onClick: () => app.navigate(`#/p/${c.projectId}/codex/${c.id}`) },
    { label: `Open ${c.projectTitle}`, icon: 'book', onClick: () => app.navigate(formatRoute('play', c.projectId)) }
  ], { label: c.name, align: 'end' });

  const characterCard = (c) => {
    const card = Card({
      title: c.name,
      subtitle: [c.line, c.library ? '' : c.projectTitle].filter(Boolean).join(' · '),
      media: h('div.home-media', null, avatar(`${c.projectId}:${c.id}`, c.name, c.assetId, 'chats-card-face')),
      ratio: '4 / 5',
      onClick: () => tapCharacter(c),
      body: c.tags.length ? h('p.chats-card-tags', null, c.tags.slice(0, 4).map((t) => h('span.chats-tag', null, t))) : null,
      actions: [
        IconButton({ icon: 'star', title: c.fav ? 'Favourite (tap to remove)' : 'Add to favourites', size: 'sm', active: c.fav, class: 'chats-fav', onClick: (e) => { e.stopPropagation(); toggleFav(c); } }),
        IconButton({ icon: 'more', title: `New chat with ${c.name}, or open the card`, size: 'sm', tipPos: 'left', onClick: charMenu(c) })
      ]
    });
    card.classList.add('home-card', 'home-char-card', 'chats-card');
    if (c.fav) card.classList.add('is-fav');
    card.dataset.characterId = c.id;
    card.dataset.projectId = c.projectId;
    return card;
  };

  const chatList = () => {
    const list = chats.get();
    if (list === null) return h('p.faint', null, 'Opening your chats...');
    if (!list.length) {
      return EmptyState({
        icon: 'message', title: 'No chats yet',
        body: 'Pick a character below, or start a chat with anyone. Every chat you have lands here, newest first.',
        action: { label: 'New chat', icon: 'message', onClick: () => openStart(app, 'chat') },
        class: 'chats-empty'
      });
    }
    const shown = filterChats(list, search.get());
    if (!shown.length) return h('p.dim', null, 'No chat matches that search.');
    const cut = allChats.get() ? shown : shown.slice(0, CHATS_SHOWN);
    return [
      h('ul.chats-list', { role: 'list' }, cut.map(chatRow)),
      shown.length > cut.length ? Button({ label: `Show all ${shown.length} chats`, variant: 'ghost', size: 'sm', class: 'chats-more', onClick: () => allChats.set(true) }) : null
    ];
  };

  const filtered = () => {
    const r = chars.get();
    return r ? filterCharacters(r.all, { q: search.get(), tag: tag.get() || '', favOnly: show.get() === 'fav' }) : [];
  };

  const charGrid = () => {
    const r = chars.get();
    if (r === null) return h('p.faint', null, 'Gathering your characters...');
    if (!r.total) {
      return EmptyState({
        icon: 'users', title: 'No characters yet',
        body: 'Import a character card, bring your SillyTavern library, or open a starter world from Home.',
        action: { label: 'Import a card', icon: 'upload', onClick: importCard },
        secondary: { label: 'Bring my SillyTavern', onClick: openSillyTavern },
        class: 'chats-empty'
      });
    }
    const list = filtered();
    if (!list.length) return h('p.dim', null, show.get() === 'fav' && !search.get() && !tag.get() ? 'No favourites yet: tap the star on a character.' : 'No character matches.');
    const cut = allCards.get() ? list : list.slice(0, CARDS_SHOWN);
    return [
      h('div.home-grid.home-char-grid', null, cut.map(characterCard)),
      list.length > cut.length ? Button({ label: `Show all ${list.length} characters`, variant: 'ghost', size: 'sm', class: 'chats-more', onClick: () => allCards.set(true) }) : null
    ];
  };

  const tagChips = () => {
    const r = chars.get();
    const tags = r ? characterTags(r.all, 16) : [];
    if (tags.length < 2) return null;
    return Chips({ value: tag, size: 'sm', ariaLabel: 'Filter by tag', class: 'chats-tags', options: tags.map((t) => ({ value: t.tag, label: t.tag, hint: `${t.count}` })) });
  };

  const root = h('div.home.chats',
    null,
    h('section.home-hero.chats-hero', null,
      h('p.home-kicker', null, 'Chats'),
      h('h1.home-title', null, 'Who do you want to ', h('em', null, 'talk'), ' to?'),
      h('p.home-lede', null, 'Every chat across your worlds, and everyone you can chat with. Tap a character to pick up where you left off.'),
      h('div.home-actions', null,
        Button({ label: 'New chat', icon: 'message', variant: 'primary', size: 'md', class: 'chats-new', onClick: () => openStart(app, 'chat') }),
        Button({ label: 'Group chat', icon: 'users', variant: 'ghost', size: 'md', class: 'chats-group', onClick: () => openStart(app, 'group') }),
        Button({ label: 'Import a card', icon: 'upload', variant: 'quiet', size: 'md', class: 'chats-import', title: 'Character card PNG or JSON', onClick: importCard }),
        Button({ label: 'Bring my SillyTavern', icon: 'users', variant: 'quiet', size: 'md', class: 'chats-st', onClick: openSillyTavern })),
      h('div.chats-search', null,
        TextInput({ value: search, type: 'search', placeholder: 'Search chats and characters', ariaLabel: 'Search chats and characters', size: 'md' }))),
    h('section.home-section.chats-recent', null,
      h('header.home-head', null,
        h('h2.home-h', null, 'Recent chats', h('span.home-count', null, () => { const c = chats.get(); return c && c.length ? String(c.length) : ''; })),
        h('p.home-sub.dim', null, 'Newest first, from every world.')),
      h('div.chats-recent-body', null, chatList)),
    h('section.home-section.chats-characters', null,
      h('header.home-head', null,
        h('h2.home-h', null, 'Characters', h('span.home-count', null, () => { const r = chars.get(); return r && r.total ? String(r.total) : ''; })),
        h('div.home-tools', null,
          Segmented({ value: show, size: 'sm', ariaLabel: 'Show', class: 'chats-show', options: [{ value: 'all', label: 'All' }, { value: 'fav', label: 'Favourites', icon: 'star' }] }))),
      h('div.chats-tag-row', null, tagChips),
      h('div.chats-char-body', null, charGrid),
      () => { const w = worlds.get(); return w.total > w.loaded ? h('p.home-sub.dim', null, `Characters from the ${w.loaded} newest of ${w.total} worlds. Open an older world to chat there.`) : null; }));

  mountNodes(el, root);
  disposers.push(app.on('project:saved', refresh));
  disposers.push(app.on('project:deleted', refresh));
  refresh();
  return () => { disposers.forEach((d) => d()); clear(el); };
}


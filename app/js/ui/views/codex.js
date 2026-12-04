// Codex (#/p/<id>/codex): every character, place, faction, item and lore entry of a story.
// Left: type tabs with counts, search, sort and the entry list. Right: the entry sheet, edited in
// place. Create blank, from one line or from a picture; import and export SillyTavern cards and
// world info; the relations view. `rest[0]` opens an entry, `?new=<type>` opens the create flow,
// `?view=relations` opens the relations view.

import {
  h, mount as mountNodes, clear, signal, effect, Button, IconButton, TextInput, Select, Menu, confirmDialog,
  toast, shortcut, icon
} from '../kit.js';
import { getEntry } from '../../core/schema.js';
import { addEntry } from '../../core/forge.js';
import { LivingFrame } from '../media.js';
import { EntrySheet, entryMenu } from '../codex-sheet.js';
import { openCreate } from '../codex-create.js';
import { openRelations } from '../codex-relations.js';
import { exportCard, pickAndImportCard, pickAndImportWorldInfo, exportWorldInfoFile } from '../codex-io.js';
import { openLoreRules, openDataBank } from '../codex-lore.js';
import {
  ENTRY_TYPES_UI, TYPE_TABS, SORTS, typeCounts, filterEntries, entryKindLine, entryBlurb, duplicateEntry, removeEntryRefs,
  typeInfo, initials
} from '../codex-data.js';
import { runShot } from '../codex-shot.js';

const MOBILE = '(max-width: 719.98px)';

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ rest?: string[], query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-codex');
  const project = app.project.get();
  if (!project) return undefined;
  const query = params.query || {};
  const disposers = [];
  const mq = globalThis.matchMedia ? globalThis.matchMedia(MOBILE) : { matches: false, addEventListener() {}, removeEventListener() {} };
  const mobile = signal(mq.matches);
  const onMq = () => mobile.set(mq.matches);
  mq.addEventListener?.('change', onMq);
  disposers.push(() => mq.removeEventListener?.('change', onMq));

  const tab = signal(ENTRY_TYPES_UI.some((t) => t.id === query.type) ? query.type : 'all');
  const search = signal('');
  const sort = signal('name');
  const selected = signal(null);
  const prefs = { withLore: false };
  let sheet = null;

  // ----- URL ------------------------------------------------------------------------------
  // Selection changes rewrite the hash without a hashchange (a hashchange remounts the view).
  const setHash = (id) => {
    const loc = globalThis.location;
    const hash = `#/p/${project.id}/codex${id ? `/${id}` : ''}`;
    if (loc.hash !== hash) globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${loc.search}${hash}`);
  };

  // ----- List -----------------------------------------------------------------------------
  const rows = new Map();
  const listEl = h('div.cx-rows', { role: 'list' });
  const makeRow = (entry) => {
    const frame = LivingFrame(app, { assetId: entry.imageAssetId, living: false, interactive: false, label: entry.name });
    const nameEl = h('span.cx-row-name');
    const kindEl = h('span.cx-row-kind');
    const blurbEl = h('span.cx-row-blurb');
    const badges = h('span.cx-row-badges');
    const mono = h('span.cx-row-initials', { 'aria-hidden': 'true' });
    const btn = h('button.cx-row', { type: 'button', dataset: { entryId: entry.id }, onClick: () => select(entry.id, { user: true }) },
      h('span.cx-row-thumb', null, frame.el, mono),
      h('span.cx-row-text', null, h('span.cx-row-top', null, nameEl, badges), kindEl, blurbEl));
    let asset = entry.imageAssetId;
    const r = {
      el: h('div.cx-row-wrap', { role: 'listitem' }, btn),
      update(e) {
        nameEl.textContent = e.name || 'Unnamed';
        kindEl.textContent = entryKindLine(e);
        const b = entryBlurb(e);
        blurbEl.textContent = b;
        blurbEl.hidden = !b;
        mono.textContent = initials(e.name);
        btn.dataset.type = e.type;
        btn.classList.toggle('has-picture', !!e.imageAssetId);
        btn.classList.toggle('is-disabled', e.enabled === false);
        btn.setAttribute('aria-current', selected.peek() === e.id ? 'true' : 'false');
        // replaceChildren turns null into the text "null": pass only real nodes.
        badges.replaceChildren(...[
          e.always ? h('span.cx-badge', { title: 'Always in context' }, icon('pin', { size: 12 })) : null,
          e.enabled === false ? h('span.cx-badge.cx-badge--off', { title: 'Disabled: never sent' }, icon('eye-off', { size: 12 })) : null,
          e.type === 'character' && e.fields.isPlayer ? h('span.cx-badge', { title: 'Player character' }, icon('user', { size: 12 })) : null
        ].filter(Boolean));
        if (e.imageAssetId !== asset) { asset = e.imageAssetId; frame.set({ assetId: asset || null }); }
      },
      destroy: () => frame.destroy()
    };
    return r;
  };
  const visible = () => filterEntries(project.codex, { type: tab.peek(), query: search.peek(), sort: sort.peek() });
  const renderList = () => {
    const list = visible();
    const seen = new Set();
    const nodes = [];
    for (const e of list) {
      let r = rows.get(e.id);
      if (!r) { r = makeRow(e); rows.set(e.id, r); }
      r.update(e);
      nodes.push(r.el);
      seen.add(e.id);
    }
    for (const [id, r] of rows) if (!seen.has(id) && !getEntry(project, id)) { r.destroy(); rows.delete(id); }
    if (!nodes.length) {
      nodes.push(h('p.cx-none', null, project.codex.length
        ? (search.peek() ? 'Nothing matches that search.' : `No ${typeInfo(tab.peek()).plural.toLowerCase()} yet.`)
        : 'The codex is empty.'));
    }
    listEl.replaceChildren(...nodes);
  };

  // ----- Type tabs with counts (a 3 x 2 grid; counts follow every save) --------------------
  const tabButtons = new Map();
  const tabsHost = h('div.cx-tabs', {
    role: 'tablist', 'aria-label': 'Entry types',
    onKeydown: (e) => {
      const ids = TYPE_TABS.map((t) => t.id);
      const i = ids.indexOf(tab.peek());
      const next = { ArrowRight: i + 1, ArrowDown: i + 3, ArrowLeft: i - 1, ArrowUp: i - 3, Home: 0, End: ids.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const id = ids[Math.max(0, Math.min(ids.length - 1, next))];
      tab.set(id);
      tabButtons.get(id).btn.focus();
    }
  }, TYPE_TABS.map((t) => {
    const count = h('span.cx-tab-count');
    const btn = h('button.cx-tab', {
      type: 'button', role: 'tab', dataset: { type: t.id },
      'aria-selected': () => String(tab.get() === t.id), tabindex: () => (tab.get() === t.id ? '0' : '-1'),
      onClick: () => tab.set(t.id)
    }, h('span.cx-tab-label', null, t.label), count);
    tabButtons.set(t.id, { btn, count });
    return btn;
  }));
  const renderTabs = () => {
    const counts = typeCounts(project.codex);
    for (const [id, { count }] of tabButtons) count.textContent = String(counts[id] || 0);
  };

  // ----- Sheet ----------------------------------------------------------------------------
  const main = h('section.cx-main', { 'aria-label': 'Entry' });
  const welcome = () => {
    const route = (type, r, iconName, title, body) => h('button.cx-route', { type: 'button', dataset: { route: r }, onClick: () => create(type, r) },
      h('span.cx-route-icon', null, icon(iconName, { size: 20 })), h('strong', null, title), h('span', null, body));
    if (!project.codex.length) {
      return h('div.cx-welcome', null,
        h('p.cx-kicker', null, 'Codex'),
        h('h2.cx-welcome-title', null, 'Everyone and everything in ', h('em', null, project.title || 'this story'), '.'),
        h('p.cx-welcome-lede', null, 'Characters, places, factions, items and lore. The writer reads them whenever they come up, the living world runs on them, and the visual novel wears their faces.'),
        h('div.cx-routes', null,
          route('character', 'blank', 'pen', 'Write one by hand', 'An empty sheet. Fill in what you know.'),
          route('character', 'line', 'sparkles', 'From one line', 'A name and a sentence; the model writes the full sheet.'),
          route('character', 'picture', 'image', 'From a picture', 'Drop a portrait; the figure in it becomes a character.')),
        h('p.cx-welcome-more', null,
          Button({ label: 'Import a character card', icon: 'upload', variant: 'quiet', size: 'sm', onClick: importCard }),
          Button({ label: 'Import world info', icon: 'upload', variant: 'quiet', size: 'sm', onClick: importWorld })));
    }
    return h('div.cx-pick', null, icon('book', { size: 22 }), h('p', null, 'Pick an entry on the left, or make a new one.'),
      Button({ label: 'New character', icon: 'plus', variant: 'primary', onClick: () => create('character', 'blank') }));
  };
  const renderSheet = () => {
    if (sheet) { sheet.destroy(); sheet = null; }
    const id = selected.peek();
    const entry = id ? getEntry(project, id) : null;
    if (!entry) {
      mountNodes(main, welcome());
      return;
    }
    sheet = EntrySheet(app, { project, entry, onOpen: (tid) => select(tid, { user: true }), onAction: (a, e, anchor) => openEntryMenu(anchor, e) });
    mountNodes(main,
      h('div.cx-back', null, Button({ label: 'All entries', icon: 'chevron-left', size: 'sm', variant: 'quiet', onClick: () => select(null, { user: true }) })),
      sheet.el);
  };

  function select(id, { user = false } = {}) {
    const same = selected.peek() === id;
    selected.set(id || null);
    setHash(id);
    if (!same || !sheet) renderSheet();
    if (user && main.isConnected) main.scrollIntoView?.({ block: 'start' });
    root.dataset.pane = id ? 'sheet' : 'list';
  }

  // ----- Actions --------------------------------------------------------------------------
  function create(type, route = 'blank') {
    openCreate(app, { project, type, route, onCreated: (e) => select(e.id, { user: true }) });
  }
  async function importCard() {
    const c = await pickAndImportCard(app, project);
    if (c) select(c.id, { user: true });
  }
  async function importWorld() {
    const list = await pickAndImportWorldInfo(app, project);
    if (list.length) { tab.set('lore'); select(list[0].id, { user: true }); }
  }
  const removeEntry = async (entry) => {
    const ok = await confirmDialog({
      title: `Delete ${entry.name || 'this entry'}?`, danger: true, confirmLabel: 'Delete',
      body: 'Relations, place links, homes, owners and members that point at it are removed too. Its pictures stay in the gallery.'
    });
    if (!ok) return false;
    const list = visible();
    const at = list.findIndex((e) => e.id === entry.id);
    const i = project.codex.findIndex((e) => e.id === entry.id);
    if (i >= 0) project.codex.splice(i, 1);
    const refs = removeEntryRefs(project, entry.id);
    app.saveProject();
    const next = list[at + 1] || list[at - 1] || null;
    select(mobile.peek() ? null : next && next.id);
    toast(`${entry.name || 'Entry'} deleted${refs ? `, with ${refs} reference${refs === 1 ? '' : 's'} to it` : ''}.`, { tone: 'ok' });
    return true;
  };
  const openEntryMenu = (anchor, entry) => entryMenu(anchor, entry, {
    duplicate: () => { const copy = addEntry(project, duplicateEntry(entry)); app.saveProject(); select(copy.id, { user: true }); },
    export: (fmt) => exportCard(app, project, entry, fmt, { withLore: prefs.withLore }),
    toggleLore: () => { prefs.withLore = !prefs.withLore; toast(prefs.withLore ? 'Card exports now carry the world lore as a character book.' : 'Card exports carry the character only.'); },
    world: () => app.navigate(`#/p/${project.id}/world?agent=${entry.id}`),
    play: () => app.navigate(`#/p/${project.id}/play?chatWith=${entry.id}`),
    gallery: () => app.navigate(`#/p/${project.id}/gallery?asset=${entry.imageAssetId}`),
    remove: () => removeEntry(entry)
  }, prefs);
  const relations = () => openRelations(app, project, { onOpen: (id) => { tab.set('all'); select(id, { user: true }); }, focusId: null });
  const newMenu = (anchor) => Menu(anchor, [
    ...ENTRY_TYPES_UI.map((t) => ({ label: t.label, icon: t.icon, onClick: () => create(t.id, 'blank') })),
    { divider: true, label: 'Character from one line', icon: 'sparkles', onClick: () => create('character', 'line') },
    { label: 'Character from a picture', icon: 'image', onClick: () => create('character', 'picture') },
    { label: 'Lore from one line', icon: 'scroll', onClick: () => create('lore', 'line') }
  ], { label: 'New entry' });
  const moreMenu = (anchor) => Menu(anchor, [
    { label: 'Who is who', icon: 'users', onClick: relations },
    { label: 'Lore rules', icon: 'sliders', onClick: () => openLoreRules(app, project) },
    { label: 'Data bank', icon: 'folder', onClick: () => openDataBank(app, project) },
    { divider: true, label: 'Import a character card', icon: 'upload', hint: '.png .json', onClick: importCard },
    { label: 'Import world info / lorebook', icon: 'upload', hint: '.json', onClick: importWorld },
    { label: 'Export world info', icon: 'download', hint: '.json', onClick: () => exportWorldInfoFile(app, project) }
  ], { align: 'end', label: 'Codex actions' });

  // ----- Layout ---------------------------------------------------------------------------
  const searchInput = TextInput({ value: search, type: 'search', placeholder: 'Search names, aliases, keys, tags', ariaLabel: 'Search the codex', size: 'sm', class: 'cx-search' });
  const side = h('aside.cx-side', { 'aria-label': 'Entries' },
    h('header.cx-side-head', null,
      h('h1.cx-title', null, 'Codex', h('span.cx-count', null, () => (app.revision.get(), String(project.codex.length)))),
      h('div.cx-side-actions', null,
        Button({ label: 'New', icon: 'plus', variant: 'primary', size: 'sm', class: 'cx-new', onClick: (e) => newMenu(e.currentTarget) }),
        IconButton({ icon: 'users', title: 'Who is who', variant: 'ghost', size: 'sm', class: 'cx-relations-btn', onClick: relations }),
        IconButton({ icon: 'more', title: 'Import and export', variant: 'ghost', size: 'sm', tipPos: 'left', class: 'cx-more-btn', onClick: (e) => moreMenu(e.currentTarget) }))),
    tabsHost,
    h('div.cx-filter', null, searchInput,
      Select({ value: sort, size: 'sm', ariaLabel: 'Sort', options: SORTS })),
    h('div.cx-list-scroll.scroll', null, listEl));
  const root = h('div.codex', { dataset: { pane: 'list' } }, side, main);
  mountNodes(el, root);

  disposers.push(effect(() => {
    app.revision.get();
    tab.get();
    search.get();
    sort.get();
    selected.get();
    renderTabs();
    renderList();
  }));
  // A project-wide change (import, another view) can remove the open entry.
  disposers.push(app.on('project:saved', () => {
    const id = selected.peek();
    if (id && !getEntry(project, id)) select(null);
  }));

  // ----- Commands and keys ----------------------------------------------------------------
  const cmd = (id, title, run, iconName) => disposers.push(app.commands.register({ id, title, hint: 'Codex', icon: iconName, run }));
  for (const t of ENTRY_TYPES_UI) cmd(`codex.new.${t.id}`, `New ${t.label.toLowerCase()}`, () => create(t.id, 'blank'), t.icon);
  cmd('codex.line.character', 'New character from one line', () => create('character', 'line'), 'sparkles');
  cmd('codex.picture.character', 'New character from a picture', () => create('character', 'picture'), 'image');
  cmd('codex.relations', 'Who is who (relations)', relations, 'users');
  cmd('codex.lore.rules', 'Lore rules (world info, card instructions, recall)', () => openLoreRules(app, project), 'sliders');
  cmd('codex.databank', 'Data bank (notes for recall)', () => openDataBank(app, project), 'folder');
  cmd('codex.import.card', 'Import a character card', importCard, 'upload');
  cmd('codex.import.world', 'Import world info', importWorld, 'upload');
  cmd('codex.export.world', 'Export world info', () => exportWorldInfoFile(app, project), 'download');
  cmd('codex.search', 'Search the codex', () => searchInput.focus(), 'search');
  disposers.push(shortcut('/', () => { searchInput.focus(); searchInput.select(); }, { scope: root }));
  const step = (dir) => {
    const list = visible();
    if (!list.length) return;
    const i = list.findIndex((e) => e.id === selected.peek());
    const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + dir))];
    select(next.id);
    const row = rows.get(next.id);
    if (row) row.el.querySelector('button')?.focus({ preventScroll: false });
  };
  disposers.push(shortcut('alt+arrowdown', () => step(1), { scope: root }));
  disposers.push(shortcut('alt+arrowup', () => step(-1), { scope: root }));

  // ----- Initial selection ----------------------------------------------------------------
  const wanted = params.rest && params.rest[0];
  if (wanted && getEntry(project, wanted)) select(wanted);
  else {
    if (wanted) toast('That codex entry no longer exists.', { tone: 'warn' });
    const first = !mobile.peek() && visible()[0];
    select(first ? first.id : null);
  }
  if (query.new) {
    setHash(selected.peek());
    setTimeout(() => create(ENTRY_TYPES_UI.some((t) => t.id === query.new) ? query.new : 'character', query.route || 'blank'), 0);
  }
  if (query.view === 'relations') setTimeout(relations, 0);
  const shot = app.flags && app.flags.demo ? new URLSearchParams(globalThis.location.search).get('shot') : null;
  if (shot) setTimeout(() => runShot(app, project, shot, { select, create, relations, sheet: () => sheet, tab }), 0);

  return () => {
    disposers.splice(0).forEach((d) => { try { d(); } catch { /* ignore */ } });
    if (sheet) sheet.destroy();
    for (const r of rows.values()) r.destroy();
    rows.clear();
    clear(el);
  };
}

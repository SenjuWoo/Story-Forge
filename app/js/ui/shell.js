// The application frame (SPEC 7.4): left rail (bottom bar under 720 px), top bar, the view outlet,
// immersive mode, and the global shortcuts. Views are loaded with dynamic import() from
// views/<name>.js; a missing or throwing module shows views/placeholder.js and never breaks the
// rail. Importing this module does nothing; main.js calls mountShell().

import { h, mount, clear, effect, shortcut, IconButton, toast, closeAllLayers } from './kit.js';
import { parseRoute, formatRoute, PROJECT_VIEWS } from './router.js';
import { buildTopBar } from './shell-topbar.js';
import { openPalette, registerBuiltinCommands } from './shell-palette.js';
import { openModelSwitch } from './shell-models.js';
import { openContextInspector } from './shell-inspector.js';
import { installTipPlacement } from './tip-place.js';
import * as placeholder from './views/placeholder.js';

/** Rail entries: [view name, icon, label]. Project views show only while a project is open. */
export const RAIL_TOP = [['home', 'home', 'Home'], ['chats', 'message', 'Chats'], ['forge', 'forge', 'Forge']];
/**
 * The open world's views in three captioned groups (0.5.0): chatting apart from the story tools,
 * and the world's own data (simulation, codex, pictures) shared by both.
 */
export const RAIL_GROUPS = [
  { id: 'chat', label: 'Chat', items: [['play', 'play', 'Chat and play']] },
  { id: 'story', label: 'Story', items: [['write', 'pen', 'Write'], ['vn', 'theater', 'Visual novel'], ['manga', 'panels', 'Manga']] },
  { id: 'world', label: 'World', items: [['world', 'globe', 'Simulate'], ['codex', 'book', 'Codex'], ['gallery', 'image', 'Gallery']] }
];
export const RAIL_PROJECT = RAIL_GROUPS.flatMap((g) => g.items);
export const RAIL_BOTTOM = [['presets', 'sliders', 'Presets'], ['settings', 'settings', 'Settings']];

/** Human names of every view (palette, placeholders). */
export const VIEW_LABELS = {
  home: 'Home', chats: 'Chats', forge: 'Forge', settings: 'Settings', presets: 'Presets', write: 'Write', bible: 'Story bible',
  play: 'Play', vn: 'Visual novel', manga: 'Manga', world: 'World', codex: 'Codex', gallery: 'Gallery'
};

const IDLE_MS = 3000;
const EDGE_PX = 28;

/**
 * Load a view module. Missing file (404) -> { missing: true }; a module that fails to evaluate ->
 * { error }. Results are cached per name.
 * @param {string} name
 * @returns {Promise<{ mod?: object, missing?: boolean, error?: unknown }>}
 */
const viewCache = new Map();
export function loadView(name) {
  if (viewCache.has(name)) return viewCache.get(name);
  const url = new URL(`./views/${name}.js`, import.meta.url).href;
  const p = (async () => {
    try {
      const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (head.status === 404) return { missing: true };
    } catch { /* offline or file:// - let import() decide */ }
    try {
      const mod = await import(url);
      if (typeof mod.mount !== 'function') return { error: new Error(`views/${name}.js does not export mount(el, app, params)`) };
      return { mod };
    } catch (error) {
      return { error };
    }
  })();
  viewCache.set(name, p);
  // A failed load may be a typo being fixed during development: retry on the next visit.
  p.then((r) => { if (!r.mod) viewCache.delete(name); });
  return p;
}

/**
 * Build the shell into `root` and start routing.
 * @param {HTMLElement} root
 * @param {object} app
 * @returns {{ dispose(): void, outlet: HTMLElement }}
 */
export function mountShell(root, app) {
  installTipPlacement();
  const outlet = h('main.shell-outlet', { id: 'view', 'data-view': '', 'data-view-state': 'loading', tabindex: '-1' });
  const peek = { on: false, timer: null };

  const railButton = ([name, ic, label]) => {
    const btn = IconButton({
      icon: ic, title: label, tipPos: 'right',
      active: () => {
        const r = app.route.get();
        return r.name === name || (name === 'write' && r.name === 'bible');
      },
      onClick: () => {
        const pid = app.project.peek()?.id;
        app.navigate(PROJECT_VIEWS.includes(name) ? formatRoute(name, pid) : formatRoute(name));
      }
    });
    btn.dataset.rail = name;
    return btn;
  };

  const rail = h('nav.shell-rail.sf-rail', { 'aria-label': 'Main' },
    h('div.shell-rail-group', null, RAIL_TOP.map(railButton)),
    () => (app.project.get()
      ? h('div.shell-rail-group.shell-rail-project', null, RAIL_GROUPS.map((g) => h('div.shell-rail-sub', { role: 'group', 'aria-label': g.label, dataset: { group: g.id } },
        h('span.shell-rail-cap', { 'aria-hidden': 'true' }, g.label), g.items.map(railButton))))
      : null),
    h('div.shell-rail-spacer'),
    h('div.shell-rail-group', null, RAIL_BOTTOM.map(railButton)));

  const topbar = buildTopBar(app);
  const shell = h('div.shell', {
    class: () => ({ 'is-immersive': app.immersive.get(), 'has-project': !!app.project.get() })
  }, rail, topbar, outlet);
  mount(root, shell);

  // Shell hooks on the app object.
  app.openModelSwitch = (opts) => openModelSwitch(app, opts);
  app.openContextInspector = () => openContextInspector(app);
  app.openPalette = () => openPalette(app);
  app.setImmersive = (on) => {
    app.immersive.set(!!on);
    if (app.settings.ui.immersive !== !!on) app.settings.ui.immersive = !!on;
    shell.classList.remove('is-peek');
  };

  // Immersive: chrome slides away, reappears near the edges, fades again after 3 s idle.
  const onPointer = (e) => {
    if (!app.immersive.peek()) return;
    const near = e.clientX < EDGE_PX || e.clientY < EDGE_PX || e.clientY > globalThis.innerHeight - EDGE_PX;
    if (near || e.target?.closest?.('.shell-rail, .shell-topbar')) {
      shell.classList.add('is-peek');
      clearTimeout(peek.timer);
      peek.timer = setTimeout(() => shell.classList.remove('is-peek'), IDLE_MS);
    }
  };
  globalThis.addEventListener('pointermove', onPointer, { passive: true });

  // Global shortcuts. Views' scoped shortcuts outrank these; Esc passes on when nothing runs.
  const offs = [
    shortcut('ctrl+k', () => { openPalette(app); }),
    shortcut('ctrl+.', () => { app.setImmersive(!app.immersive.peek()); }),
    shortcut('esc', () => {
      if (app.stopTask()) return undefined;
      if (app.immersive.peek()) { app.setImmersive(false); return undefined; }
      return false;
    })
  ];
  const offCommands = registerBuiltinCommands(app);

  // Routing with a navigation token so a slow import or mount never lands on the wrong route.
  let token = 0;
  let current = null; // { name, el, unmount }

  const unmountCurrent = async () => {
    const c = current;
    current = null;
    if (!c) return;
    try {
      const out = typeof c.unmount === 'function' ? c.unmount() : null;
      if (out && typeof out.then === 'function') await out;
    } catch (err) {
      globalThis.console?.error?.(`[storyforge] unmount of ${c.name} failed`, err);
    }
    clear(c.el);
    c.el.remove();
  };

  const showPlaceholder = (el, name, params, extra) => {
    const un = placeholder.mount(el, app, { ...params, view: name, label: VIEW_LABELS[name] || name, ...extra });
    return un;
  };

  const show = async (route) => {
    const my = ++token;
    if (route.projectId) {
      const open = app.project.peek();
      if (!open || open.id !== route.projectId) {
        outlet.dataset.viewState = 'loading';
        const p = await app.openProject(route.projectId);
        if (my !== token) return;
        if (!p) { app.navigate('#/home', { replace: true }); return; }
      }
    }
    app.route.set(route);
    // Home reopens a world where it was last used (a chat opens in Play, a sim in World).
    if (route.projectId) { try { globalThis.localStorage.setItem(`sf.lastView.${route.projectId}`, route.name); } catch { /* storage off */ } }
    app.emit('route', route);
    // A dialog, drawer or menu belongs to the view mount that opened it: the view is about to be
    // unmounted (even for the same view with a new address), so never leave one over the next.
    closeAllLayers();
    await unmountCurrent();
    if (my !== token) return;
    outlet.dataset.view = route.name;
    outlet.dataset.viewState = 'loading';
    const el = h('div.shell-view', { dataset: { view: route.name } });
    outlet.appendChild(el);
    const params = { ...route.params, projectId: route.projectId, name: route.name };
    const loaded = await loadView(route.name);
    if (my !== token) { el.remove(); return; }
    let unmount = null;
    let state = 'ready';
    if (loaded.mod) {
      try {
        unmount = await loaded.mod.mount(el, app, params);
      } catch (error) {
        globalThis.console?.error?.(`[storyforge] view ${route.name} failed to mount`, error);
        clear(el);
        unmount = showPlaceholder(el, route.name, params, { error });
        state = 'error';
      }
    } else {
      if (loaded.error) globalThis.console?.error?.(`[storyforge] view ${route.name} failed to load`, loaded.error);
      unmount = showPlaceholder(el, route.name, params, loaded.missing ? { missing: true } : { error: loaded.error });
      state = loaded.missing ? 'placeholder' : 'error';
    }
    if (my !== token) {
      // The route changed while mounting: release what we just built.
      try { const out = typeof unmount === 'function' ? unmount() : null; if (out?.then) await out; } catch { /* ignore */ }
      clear(el);
      el.remove();
      return;
    }
    current = { name: route.name, el, unmount };
    outlet.dataset.viewState = state;
    app.emit('view:ready', { name: route.name, state });
  };

  const onHash = () => {
    show(parseRoute(globalThis.location.hash)).catch((err) => {
      globalThis.console?.error?.('[storyforge] navigation failed', err);
      toast('That page could not be opened.', { tone: 'danger' });
    });
  };
  globalThis.addEventListener('hashchange', onHash);

  // Accent follows the open project's genre (unless overridden) and any genre change on save.
  const offAccent = effect(() => { app.project.get(); app.revision.get(); app.accent(null); });

  const flush = () => { app.flushSave(); };
  const onVis = () => { if (globalThis.document.visibilityState === 'hidden') flush(); };
  globalThis.document.addEventListener('visibilitychange', onVis);
  globalThis.addEventListener('pagehide', flush);

  onHash();

  return {
    outlet,
    dispose() {
      for (const off of offs) off();
      offCommands();
      offAccent();
      globalThis.removeEventListener('hashchange', onHash);
      globalThis.removeEventListener('pointermove', onPointer);
      globalThis.document.removeEventListener('visibilitychange', onVis);
      globalThis.removeEventListener('pagehide', flush);
      unmountCurrent();
      clear(root);
    }
  };
}

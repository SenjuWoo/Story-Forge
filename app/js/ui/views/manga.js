// Manga: story text becomes lettered pages. A page rail (add, reorder, duplicate, delete), the
// current page large on a true-black desk, a generate bar (current chapter, a chapter, the last
// play session or a direction -> generatePage), panel art (paint one, paint all as one stoppable
// sequence, upload, clear), the page script editor, reading direction, and PNG / CBZ export.
// Routes: ?page=<pageId> opens a page, ?from=chapter:<chapterId> makes a page from that chapter.

import {
  h, mount as mountNodes, clear, signal, Button, IconButton, Select, TextInput, TextArea, Segmented, EmptyState, Menu, Modal, Field,
  toast, confirmDialog, pickFile, downloadBlob, shortcut
} from '../kit.js';
import { generatePage, panelImageRequest } from '../../core/manga.js';
import { newMangaPage } from '../../core/schema.js';
import { uid, deepClone } from '../../core/util.js';
import { dataUrlToBytes } from '../../core/images.js';
import { makeImage, importImage } from '../media.js';
import { MangaPageView } from '../manga-page.js';
import { openScriptEditor } from '../manga-editor.js';
import { renderPagePng, buildCbz, createMeasure } from '../manga-render.js';
import { sourceOptions, sourceTextFor, pagePngName, cbzName, anchorForNew, SHOTS } from '../manga-geom.js';
import { shotState, paintDemoArt } from '../manga-demo.js';
import { formatRoute } from '../router.js';

const KIND_ADD = [['speech', 'Add speech balloon'], ['thought', 'Add thought balloon'], ['caption', 'Add caption'], ['sfx', 'Add sound effect']];

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-manga');
  const project = app.project.get();
  if (!project.manga || typeof project.manga !== 'object') project.manga = { pages: [], style: '' };
  if (!Array.isArray(project.manga.pages)) project.manga.pages = [];
  if (!project.settings || typeof project.settings !== 'object') project.settings = {};
  const query = params.query || {};
  const pages = () => project.manga.pages;
  const measure = createMeasure();
  const disposers = [];

  const currentId = signal(pages().some((p) => p.id === query.page) ? query.page : (pages()[0] ? pages()[0].id : null));
  const tick = signal(0);
  const rtl = signal(!!project.settings.mangaRtl);
  const zoom = signal('fit');
  const source = signal(sourceOptions(project)[0].value);
  const direction = signal('');
  const generating = signal(false);
  const painting = signal(null); // { done, total } while "Paint all" runs
  const busy = new Set();
  let stopAll = false;
  let pageApi = null;
  let pendingRefresh = false;

  const current = () => pages().find((p) => p.id === currentId.get()) || pages()[0] || null;
  const currentPeek = () => pages().find((p) => p.id === currentId.peek()) || pages()[0] || null;
  const refresh = () => {
    if (pageApi && pageApi.isEditing && pageApi.isEditing()) { pendingRefresh = true; return; }
    tick.update((n) => n + 1);
  };
  const select = (id) => { currentId.set(id); refresh(); };
  const indexOf = (page) => pages().indexOf(page);

  // ---- Pages --------------------------------------------------------------------------------
  const generate = async ({ src = source.peek(), dir = direction.peek() } = {}) => {
    if (generating.peek()) return null;
    const sourceText = sourceTextFor(project, src);
    const steer = String(dir || '').trim();
    if (!sourceText.trim() && !steer) {
      toast(src === 'direction' ? 'Write a direction first: what happens on this page?' : 'That source has no text yet. Write a direction or pick another source.', { tone: 'warn' });
      return null;
    }
    generating.set(true);
    const page = await app.task('Drawing a manga page', (signal) => generatePage(app.ctx, project, {
      sourceText, direction: steer, artStyleId: project.settings.artStyleId || undefined, signal
    })).catch(() => null);
    generating.set(false);
    if (!page) return null;
    app.saveProject();
    select(page.id);
    return page;
  };

  const addBlank = () => {
    const page = newMangaPage({
      title: '', layout: 'three-tier',
      panels: [0, 1, 2].map(() => ({ shot: 'medium', visual: '', motion: '', bubbles: [] }))
    });
    page.artStyleId = project.settings.artStyleId || undefined;
    pages().push(page);
    app.saveProject();
    select(page.id);
  };

  const duplicatePage = (page) => {
    const copy = deepClone(page);
    copy.id = uid('pg_');
    copy.createdAt = new Date().toISOString();
    copy.title = page.title ? `${page.title} (copy)` : '';
    for (const pn of copy.panels || []) {
      pn.id = uid('pnl_');
      for (const b of pn.bubbles || []) b.id = uid('bub_');
    }
    pages().splice(indexOf(page) + 1, 0, copy);
    app.saveProject();
    select(copy.id);
  };

  const deletePage = async (page) => {
    const n = indexOf(page) + 1;
    const ok = await confirmDialog({ title: `Delete page ${n}?`, body: 'Its panel art stays in the gallery.', confirmLabel: 'Delete page', danger: true });
    if (!ok) return;
    const i = indexOf(page);
    if (i < 0) return;
    pages().splice(i, 1);
    app.saveProject();
    const next = pages()[Math.min(i, pages().length - 1)];
    select(next ? next.id : null);
  };

  const movePage = (page, to) => {
    const from = indexOf(page);
    const dest = Math.max(0, Math.min(pages().length - 1, to));
    if (from < 0 || from === dest) return;
    pages().splice(dest, 0, ...pages().splice(from, 1));
    app.saveProject();
    refresh();
  };

  // ---- Panels -------------------------------------------------------------------------------
  const paintPanel = async (page, panel, { fresh = false } = {}) => {
    const i = page.panels.indexOf(panel);
    const req = panelImageRequest(project, app.presets, page, panel, { artStyleId: project.settings.artStyleId || undefined });
    if (fresh) req.seed = Math.floor(Math.random() * 2147483646) + 1;
    busy.add(panel.id);
    refresh();
    const id = await makeImage(app, req, {
      label: painting.peek() ? `Painting panel ${i + 1} (${painting.peek().done + 1} of ${painting.peek().total})` : `Painting panel ${i + 1}`,
      caption: `${page.title || `Page ${indexOf(page) + 1}`}, panel ${i + 1}`,
      link: { type: 'panel', id: panel.id }, project
    });
    busy.delete(panel.id);
    if (id) {
      panel.assetId = id;
      app.saveProject();
    }
    refresh();
    return id;
  };

  const paintAll = async (page = currentPeek()) => {
    if (!page || painting.peek()) return;
    let targets = page.panels.filter((p) => !p.assetId);
    let fresh = false;
    if (!targets.length) {
      const ok = await confirmDialog({ title: 'Repaint every panel?', body: 'Every panel already has art. New pictures replace them on the page; the old ones stay in the gallery.', confirmLabel: 'Repaint all' });
      if (!ok) return;
      targets = page.panels.slice();
      fresh = true;
    }
    stopAll = false;
    for (let k = 0; k < targets.length; k++) {
      painting.set({ done: k, total: targets.length });
      const id = await paintPanel(page, targets[k], { fresh });
      if (!id || stopAll) break; // undefined: stopped; null: failed (already explained)
    }
    painting.set(null);
  };

  const stopPainting = () => {
    stopAll = true;
    app.stopTask();
  };

  const uploadArt = async (page, panel) => {
    const [file] = await pickFile({ accept: 'image/*' });
    if (!file) return;
    try {
      const i = page.panels.indexOf(panel);
      const res = await importImage(app, file, { caption: `${page.title || `Page ${indexOf(page) + 1}`}, panel ${i + 1}`, link: { type: 'panel', id: panel.id }, project });
      panel.assetId = res.id;
      app.saveProject();
      refresh();
    } catch (err) {
      app.showError(err);
    }
  };

  const editPanelText = (page, panel) => {
    let shot = panel.shot || 'medium';
    let visual = panel.visual || '';
    const shots = [...SHOTS, ...(SHOTS.includes(shot) ? [] : [shot])];
    Modal({
      title: `Panel ${page.panels.indexOf(panel) + 1}`, size: 'md',
      body: h('div.manga-modal-fields', null,
        Field({ label: 'Shot' }, Select({ value: shot, options: shots.map((s) => ({ value: s, label: s })), onChange: (v) => { shot = v; } })),
        Field({ label: 'Visual', hint: 'What the picture shows. Painting uses this text.' },
          TextArea({ value: visual, rows: 4, autosize: true, maxRows: 12, onInput: (v) => { visual = v; } }))),
      actions: [
        { label: 'Cancel', variant: 'quiet' },
        { label: 'Save', variant: 'primary', onClick: () => { panel.shot = shot; panel.visual = visual.trim(); app.saveProject(); refresh(); } }
      ]
    });
  };

  const addBalloon = (page, panel, kind) => {
    const at = anchorForNew(panel, kind);
    const b = { id: uid('bub_'), kind, speaker: '', text: '', x: at.x, y: at.y };
    panel.bubbles.push(b);
    app.saveProject();
    refresh();
    setTimeout(() => { if (pageApi) pageApi.edit(b.id); }, 0);
  };

  const panelMenu = (anchor, panel, index) => {
    const page = currentPeek();
    if (!page) return;
    Menu(anchor, [
      panel.assetId
        ? { label: 'Regenerate art', icon: 'refresh', onClick: () => paintPanel(page, panel, { fresh: true }) }
        : { label: 'Paint this panel', icon: 'image', onClick: () => paintPanel(page, panel) },
      { label: 'Upload art', icon: 'upload', onClick: () => uploadArt(page, panel) },
      panel.assetId ? { label: 'Clear art', icon: 'x', onClick: () => { panel.assetId = null; app.saveProject(); refresh(); } } : null,
      panel.assetId ? { label: 'Open in the gallery', icon: 'grid', onClick: () => app.navigate(formatRoute('gallery', project.id, { query: { asset: panel.assetId } })) } : null,
      { divider: true },
      { label: 'Edit shot and visual', icon: 'edit', onClick: () => editPanelText(page, panel) },
      ...KIND_ADD.map(([kind, label]) => ({ label, icon: kind === 'sfx' ? 'zap' : 'speech-bubble', onClick: () => addBalloon(page, panel, kind) }))
    ].filter(Boolean), { label: `Panel ${index + 1}`, align: 'end' });
  };

  // ---- Direction, style, export -------------------------------------------------------------
  const toggleRtl = () => {
    project.settings.mangaRtl = !project.settings.mangaRtl;
    rtl.set(!!project.settings.mangaRtl);
    app.saveProject();
    refresh();
  };

  const openScript = () => {
    const page = currentPeek();
    if (!page) { toast('Make or add a page first.'); return null; }
    return openScriptEditor(app, { project, page, onChange: refresh });
  };

  const exportPng = async () => {
    const page = currentPeek();
    if (!page) return;
    try {
      const url = await renderPagePng(app, project, page, { measure });
      await downloadBlob(pagePngName(project, indexOf(page)), new Blob([dataUrlToBytes(url)], { type: 'image/png' }));
    } catch (err) {
      app.showError(err);
    }
  };

  const exportCbz = async () => {
    if (!pages().length) { toast('There are no pages to export yet.'); return; }
    const bytes = await app.task('Building the CBZ book', (signal, task) => buildCbz(app, project, {
      signal, onProgress: (done, total) => task.setStatus(`Page ${Math.min(done + 1, total)} of ${total}`)
    })).catch(() => null);
    if (!bytes) return;
    await downloadBlob(cbzName(project), new Blob([bytes], { type: 'application/vnd.comicbook+zip' }));
    toast(`Saved ${pages().length} page${pages().length > 1 ? 's' : ''} as ${cbzName(project)}`, { tone: 'ok' });
  };

  const artStyles = () => app.presets.list('artStyle').map((s) => ({ value: s.id, label: s.name }));
  const artStyle = signal(project.settings.artStyleId || (artStyles()[0] && artStyles()[0].value));

  // ---- Rail ---------------------------------------------------------------------------------
  let dragFrom = -1;
  const thumb = (page, i) => {
    const active = page.id === currentId.get();
    const mini = MangaPageView(app, { project, page, interactive: false, measure });
    return h('li.manga-thumb', {
      class: { 'is-active': active },
      draggable: 'true',
      dataset: { pageId: page.id },
      onDragstart: (e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', page.id); },
      onDragover: (e) => { if (dragFrom >= 0) e.preventDefault(); },
      onDrop: (e) => { e.preventDefault(); if (dragFrom >= 0) movePage(pages()[dragFrom], i); dragFrom = -1; },
      onDragend: () => { dragFrom = -1; }
    },
    h('button.manga-thumb-hit', {
      type: 'button', 'aria-current': active ? 'page' : null, 'aria-label': `Page ${i + 1}${page.title ? `: ${page.title}` : ''}`,
      onClick: () => select(page.id),
      onKeydown: (e) => {
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) { e.preventDefault(); movePage(page, i - 1); }
        if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) { e.preventDefault(); movePage(page, i + 1); }
      }
    }, mini.el),
    h('div.manga-thumb-foot', null,
      h('span.manga-thumb-num', null, String(i + 1)),
      IconButton({
        icon: 'more', title: `Page ${i + 1} actions`, size: 'sm', class: 'manga-thumb-menu',
        onClick: (e) => Menu(e.currentTarget, [
          { label: 'Duplicate', icon: 'copy', onClick: () => duplicatePage(page) },
          { label: 'Move earlier', icon: 'arrow-up', kbd: 'alt+arrowup', disabled: i === 0, onClick: () => movePage(page, i - 1) },
          { label: 'Move later', icon: 'arrow-down', kbd: 'alt+arrowdown', disabled: i === pages().length - 1, onClick: () => movePage(page, i + 1) },
          { label: 'Page as PNG', icon: 'download', onClick: () => { select(page.id); exportPng(); } },
          { divider: true },
          { label: 'Delete page', icon: 'trash', danger: true, onClick: () => deletePage(page) }
        ], { label: `Page ${i + 1}`, align: 'end' })
      })));
  };

  const rail = h('nav.manga-rail', { 'aria-label': 'Pages' },
    () => {
      tick.get(); currentId.get(); rtl.get();
      return h('ol.manga-rail-list', null, pages().map(thumb));
    },
    Button({ label: 'Add page', icon: 'plus', size: 'sm', variant: 'quiet', class: 'manga-add-page', onClick: addBlank, title: 'Add a blank three-tier page' }));

  // ---- Desk ---------------------------------------------------------------------------------
  const desk = h('div.manga-desk', { class: () => `is-zoom-${zoom.get()}` }, () => {
    tick.get(); rtl.get();
    const page = current();
    if (pageApi) { pageApi.destroy(); pageApi = null; }
    if (!page) {
      return EmptyState({
        icon: 'panels',
        title: 'Turn the story into manga pages',
        body: 'Each page comes laid out and lettered from the text you pick; paint the panels when you like.',
        action: { label: 'Make a page from the current chapter', icon: 'sparkles', onClick: () => generate({ src: 'current', dir: direction.peek() }) },
        secondary: { label: 'Add a blank page', onClick: addBlank },
        class: 'manga-empty'
      });
    }
    pageApi = MangaPageView(app, {
      project, page, measure, busy, panelMenu,
      onChange: () => { pendingRefresh = false; refresh(); },
      onEditEnd: () => { if (pendingRefresh) { pendingRefresh = false; refresh(); } }
    });
    const n = indexOf(page) + 1;
    return h('div.manga-sheet', null,
      pageApi.el,
      h('p.manga-caption', null,
        h('span', null, `Page ${n} of ${pages().length}`),
        page.title ? h('span.manga-caption-title', null, page.title) : null,
        h('span.faint', null, 'Drag balloons to move them; double-click to edit.')));
  });

  // ---- Bar ----------------------------------------------------------------------------------
  const sourceSelect = Select({ value: source, size: 'sm', ariaLabel: 'Make the page from', options: sourceOptions(project), class: 'manga-source' });
  const bar = h('header.manga-bar', null,
    h('div.manga-gen', null,
      sourceSelect,
      TextInput({
        value: direction, size: 'sm', class: 'manga-direction', ariaLabel: 'Direction',
        placeholder: 'Direction (optional): the confession on the pier, a chase over rooftops...',
        onEnter: () => generate()
      }),
      Select({
        value: artStyle, size: 'sm', ariaLabel: 'Art style for the book', options: artStyles(), class: 'manga-style',
        onChange: (v) => { project.settings.artStyleId = v; app.saveProject(); }
      }),
      Button({
        label: () => (generating.get() ? 'Drawing...' : 'Make page'), icon: 'sparkles', variant: 'primary', size: 'sm', title: 'Make a page (Ctrl+Enter)',
        class: 'manga-make', busy: generating, onClick: () => generate()
      })),
    h('div.manga-tools', null,
      () => {
        const p = painting.get();
        return p
          ? h('div.manga-progress', { role: 'status' },
            h('span', null, `Painting ${p.done + 1} of ${p.total}`),
            h('span.manga-progress-bar', { style: { '--done': `${(p.done / p.total) * 100}%` } }),
            Button({ label: 'Stop', icon: 'stop', size: 'sm', variant: 'quiet', onClick: stopPainting, class: 'manga-stop' }))
          : Button({ label: 'Paint all panels', icon: 'image', size: 'sm', class: 'manga-paint-all', disabled: () => (tick.get(), currentId.get(), !current()), onClick: () => paintAll() });
      },
      Button({ label: 'Script', icon: 'list', size: 'sm', class: 'manga-script', title: 'Page script: layout, panels, balloons', disabled: () => (tick.get(), currentId.get(), !current()), onClick: openScript }),
      Button({
        label: () => (rtl.get() ? 'Right to left' : 'Left to right'), icon: 'arrow-right', size: 'sm', class: 'manga-rtl',
        title: 'Reading direction (mirrors the panels and the page rail)', onClick: toggleRtl
      }),
      Segmented({
        value: zoom, size: 'sm', ariaLabel: 'Zoom', class: 'manga-zoom',
        options: [{ value: 'fit', icon: 'minimize', title: 'Fit the page' }, { value: 'width', icon: 'maximize', title: 'Fit the width' }]
      }),
      Button({
        label: 'Export', icon: 'download', size: 'sm', class: 'manga-export', tipPos: 'left',
        onClick: (e) => Menu(e.currentTarget, [
          { label: 'Page as PNG', icon: 'image', hint: '1400 px', disabled: !currentPeek(), onClick: exportPng },
          { label: 'Book as CBZ', icon: 'book', hint: `${pages().length} page${pages().length === 1 ? '' : 's'}`, disabled: !pages().length, onClick: exportCbz }
        ], { label: 'Export', align: 'end' })
      })));

  const root = h('section.manga', { class: () => ({ 'is-rtl': rtl.get() }) },
    bar,
    h('div.manga-body', null, rail, desk));
  el.classList.add('manga-host');
  mountNodes(el, root);
  disposers.push(app.on('presets:changed', () => { /* art styles are read at use time */ }));

  // ---- Keyboard and commands ----------------------------------------------------------------
  const step = (d) => {
    const i = indexOf(currentPeek());
    const next = pages()[i + d];
    if (next) select(next.id);
  };
  disposers.push(shortcut('ctrl+enter', () => { generate(); }, { scope: root }));
  disposers.push(shortcut('[', () => step(-1), { scope: root }));
  disposers.push(shortcut(']', () => step(1), { scope: root }));
  const cmd = (id, title, run, when) => disposers.push(app.commands.register({ id, title, hint: 'Manga', icon: 'panels', run, when }));
  cmd('manga.make', 'Make a manga page from the current chapter', () => generate({ src: 'current', dir: direction.peek() }));
  cmd('manga.add', 'Add a blank manga page', addBlank);
  cmd('manga.paintAll', 'Paint all panels on this page', () => paintAll(), () => !!currentPeek());
  cmd('manga.script', 'Open the page script', openScript, () => !!currentPeek());
  cmd('manga.rtl', 'Toggle manga reading direction', toggleRtl);
  cmd('manga.png', 'Export this manga page as PNG', exportPng, () => !!currentPeek());
  cmd('manga.cbz', 'Export the manga book as CBZ', exportCbz, () => pages().length > 0);

  // ---- Route hooks ---------------------------------------------------------------------------
  if (typeof query.from === 'string' && query.from.startsWith('chapter:')) {
    const chapterId = query.from.slice(8);
    // One shot: drop the parameter so a reload or a remount does not draw the page again.
    try { globalThis.history.replaceState(globalThis.history.state, '', `${globalThis.location.pathname}${globalThis.location.search}${formatRoute('manga', project.id)}`); } catch { /* ignore */ }
    const chapter = ((project.story && project.story.chapters) || []).find((c) => c.id === chapterId);
    if (chapter) {
      source.set(`chapter:${chapterId}`);
      setTimeout(() => { generate({ src: `chapter:${chapterId}`, dir: '' }); }, 0);
    } else {
      toast('That chapter is not in this story any more.', { tone: 'warn' });
    }
  }

  const shot = shotState(app);
  if (shot) setTimeout(() => runShot(shot), 0);

  /** Visual QA states (offline demo only); see manga-demo.js. */
  async function runShot(state) {
    if (state === 'empty') return;
    const sketchOnly = state === 'sketch' || state === 'export-sketch';
    if (!pages().length) {
      await generate({ src: 'current', dir: '' });
      if (!sketchOnly) await generate({ src: 'current', dir: 'the stranger is found out' });
    }
    const page = pages()[0];
    if (!page) return;
    select(page.id);
    if (!sketchOnly) {
      page.panels.forEach((panel, i) => {
        if (panel.assetId) return;
        const req = panelImageRequest(project, app.presets, page, panel, {});
        panel.assetId = app.saveAsset({
          id: uid('ast_'), kind: 'asset', mime: 'image/jpeg', dataUrl: paintDemoArt(i + 3, Math.round(req.width / 2), Math.round(req.height / 2), { ink: project.settings.artStyleId === 'manga-ink' }),
          width: Math.round(req.width / 2), height: Math.round(req.height / 2), prompt: req.prompt, provider: 'demo', createdAt: new Date().toISOString()
        });
      });
      const last = page.panels[page.panels.length - 1];
      const first = page.panels[0];
      if (first && !first.bubbles.some((b) => b.kind === 'thought')) {
        const at = anchorForNew(first, 'thought');
        first.bubbles.push({ id: uid('bub_'), kind: 'thought', speaker: '', text: 'She knows. She has always known.', x: at.x, y: at.y });
      }
      if (last && !last.bubbles.some((b) => b.kind === 'sfx')) last.bubbles.push({ id: uid('bub_'), kind: 'sfx', speaker: '', text: 'Krrak', x: 0.62, y: 0.72 });
      if (last) last.bubbles.push({ id: uid('bub_'), kind: 'speech', speaker: '', text: 'If you knew, why did you let me walk in there alone with nothing but a lantern and a lie?', x: 0.72, y: 0.3 });
    }
    if (state === 'rtl' && !project.settings.mangaRtl) toggleRtl();
    app.saveProject();
    refresh();
    if (state === 'editor') setTimeout(openScript, 50);
    if (state === 'export' || state === 'export-sketch') {
      const url = await renderPagePng(app, project, page, { measure });
      root.appendChild(h('pre#manga-shot-export', { hidden: true }, url));
    }
  }

  return () => {
    stopAll = true;
    if (pageApi) pageApi.destroy();
    disposers.forEach((d) => d());
    clear(el);
    el.classList.remove('manga-host');
  };
}

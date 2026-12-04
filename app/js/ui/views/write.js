// Write: the manuscript centred in a reading measure, chapters on the left, tools on the right
// (drawers under 900 px), the Continue bar with directions, lengths and suggestions, selection
// tools, illustrations, exports and the immersive reader. Route: #/p/<id>/write[/<chapterId>]
// [?read=1]. All model work goes through app.task; the engine (core/write.js) does the writing.

import {
  h, mount as mountNodes, clear, signal, shortcut, Button, IconButton, TextArea, Segmented, Menu, Drawer, EmptyState, StreamText, toast
} from '../kit.js';
import { continueStory, suggestNext, ensureChapter } from '../../core/write.js';
import { newBlock } from '../../core/schema.js';
import { sceneImageRequest } from '../../core/images.js';
import { LENGTHS } from '../../data/index.js';
import { makeImage } from '../media.js';
import { createManuscript } from '../write-blocks.js';
import { createSelection } from '../write-select.js';
import { ChaptersPanel, chapterMenuItems, addChapter, renameChapter } from '../write-chapters.js';
import { ToolsPanel, writeBeatTask, feedbackTask, sceneExcerpt } from '../write-tools.js';
import { EXPORT_FORMATS, downloadExport } from '../write-export.js';
import { openReader } from '../reader-view.js';
import { pickChapter, chapterWords, storyWords, wordsLabel, readingTime } from '../write-model.js';

const PANELS_KEY = 'storyforge.write.panels';
const NARROW = '(max-width: 899.98px)';

function loadPanels() {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(PANELS_KEY) || 'null');
    return { left: v ? v.left !== false : true, right: v ? v.right !== false : true };
  } catch {
    return { left: true, right: true };
  }
}

/** Demo-only screenshot state (?shot=...), never honoured outside the offline demo. */
function shotState(app) {
  if (!app.flags || !app.flags.demo) return '';
  try { return new URLSearchParams(globalThis.location.search).get('shot') || ''; } catch { return ''; }
}

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ rest?: string[], query?: object, projectId?: string }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-write');
  const project = app.project.get();
  if (!project) return () => {};
  let chapter = pickChapter(project, (params.rest || [])[0]);
  const created = !chapter;
  if (!chapter) chapter = ensureChapter(project);
  project.story.activeChapterId = chapter.id;
  if (created) app.saveProject();

  const panels = loadPanels();
  const mql = globalThis.matchMedia ? globalThis.matchMedia(NARROW) : null;
  const disposers = [];
  let reader = null;
  let drawer = null;

  // ------------------------------------------------------------------------------------------
  // Controller shared by the panels, the manuscript and the selection tools
  // ------------------------------------------------------------------------------------------
  const W = {
    app, project,
    chapterSig: signal(chapter),
    tick: signal(0),
    selection: signal(null),
    current: signal(null),
    ideas: signal(null),
    twists: signal(null),
    writingBeat: signal(null),
    toolTab: signal('beats'),
    suggestions: signal(null),
    direction: signal(''),
    streaming: signal(0),
    length: signal(project.settings.responseLength || 'medium'),
    narrow: signal(!!(mql && mql.matches)),
    leftOpen: signal(panels.left),
    rightOpen: signal(panels.right)
  };
  W.chapter = () => W.chapterSig.peek();
  W.save = () => app.saveProject();
  W.typewriter = () => app.settings.ui.typewriter !== false && !app.settings.ui.reduceMotion;
  W.words = () => (LENGTHS.find((l) => l.id === W.length.peek()) || {}).words;
  W.queueText = (q) => (q && Number.isFinite(q.queuePosition) ? `Queue position ${q.queuePosition}${Number.isFinite(q.waitTime) && q.waitTime > 0 ? `, about ${Math.ceil(q.waitTime)} s` : ''}` : '');

  const ghosts = h('div.write-ghosts');
  /** A streaming placeholder at the end of the manuscript; replaced by the real block. */
  W.ghost = (direction = '') => {
    const st = StreamText({ typewriter: W.typewriter(), className: 'read no-lead write-stream' });
    const g = h('div.write-ghost', { 'aria-live': 'polite' }, direction ? h('div.write-direction.is-ghost', null, h('span.write-direction-mark', null, 'Steer'), h('span.write-direction-text', null, direction)) : null, st.el);
    ghosts.appendChild(g);
    W.streaming.update((n) => n + 1);
    let gone = false;
    return {
      push: (d) => st.push(d),
      remove: () => {
        if (gone) return;
        gone = true;
        st.done();
        clear(g);
        g.remove();
        W.streaming.update((n) => n - 1);
      }
    };
  };

  const page = h('div.write-page');
  const manuscript = createManuscript(W);
  const selection = createSelection(W, manuscript, page);
  W.watchTextarea = (ta, id) => selection.watchTextarea(ta, id);
  W.refresh = (force) => {
    manuscript.render(force);
    W.tick.update((n) => n + 1);
  };

  const closeDrawer = () => { if (drawer) { drawer.close(); drawer = null; } };

  W.setChapter = (id) => {
    const ch = project.story.chapters.find((c) => c.id === id);
    closeDrawer();
    if (!ch) return;
    if (manuscript.editingId()) manuscript.commitEdit();
    selection.hide();
    selection.closePreview();
    project.story.activeChapterId = ch.id;
    W.chapterSig.set(ch);
    W.suggestions.set(null);
    manuscript.reset();
    W.tick.update((n) => n + 1);
    W.save();
    main.scrollTop = 0;
    try {
      const loc = globalThis.location;
      globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${loc.search}#/p/${project.id}/write/${ch.id}`);
    } catch { /* cosmetic */ }
  };

  W.steer = (text) => {
    closeDrawer();
    W.direction.set(String(text || ''));
    setTimeout(() => { input.focus(); input.resize(); }, 0);
  };

  W.addBlock = (kind, text) => {
    const blocks = W.chapter().blocks;
    const after = W.current.peek();
    const at = after ? blocks.findIndex((b) => b.id === after) : -1;
    const block = newBlock(kind, String(text || '').trim());
    blocks.splice(at < 0 ? blocks.length : at + 1, 0, block);
    W.save();
    W.refresh();
    toast(kind === 'note' ? 'Added as a note' : 'Added to the manuscript', { tone: 'ok', ms: 1800 });
    return block;
  };

  W.illustrate = (text, afterId) => {
    const sel = W.selection.peek();
    const ch = W.chapter();
    const src = String(text || (sel && sel.text) || sceneExcerpt(ch) || project.logline || project.premise || '').trim();
    if (!src) { toast('Write a little first, then illustrate it.', { tone: 'warn' }); return Promise.resolve(null); }
    const after = afterId || (sel && sel.blockId) || W.current.peek() || (ch.blocks[ch.blocks.length - 1] || {}).id || null;
    return (async () => {
      const req = await app.task('Imagining the scene', (signal) => sceneImageRequest(app.ctx, project, { text: src, signal })).catch(() => null);
      if (!req) return req;
      const id = await makeImage(app, req, { label: 'Painting the scene', caption: src.slice(0, 120), link: { type: 'chapter', id: ch.id }, project, save: false });
      if (!id) return id;
      const block = newBlock('image', '', { assetId: id });
      block.livingPresetId = req.livingPresetId || null;
      const at = after ? ch.blocks.findIndex((b) => b.id === after) : -1;
      ch.blocks.splice(at < 0 ? ch.blocks.length : at + 1, 0, block);
      W.save();
      if (W.chapter() === ch) W.refresh();
      return id;
    })();
  };

  // ------------------------------------------------------------------------------------------
  // Continue
  // ------------------------------------------------------------------------------------------
  const busy = signal(false);
  const runContinue = () => {
    if (busy.peek()) return null;
    if (manuscript.editingId()) manuscript.commitEdit();
    const dir = W.direction.peek().trim();
    const ch = W.chapter();
    busy.set(true);
    return app.task(dir ? 'Writing what you asked for' : 'Continuing the story', async (signal, task) => {
      const ghost = W.ghost(dir);
      try {
        const block = await continueStory(app.ctx, project, {
          chapterId: ch.id, direction: dir, words: W.words(), signal,
          onDelta: (d) => ghost.push(d), onStatus: (q) => task.setStatus(W.queueText(q))
        });
        W.save();
        if (W.direction.peek().trim() === dir) W.direction.set('');
        W.suggestions.set(null);
        return block;
      } finally {
        ghost.remove();
        if (W.chapter() === ch) W.refresh();
      }
    }).catch(() => null).finally(() => busy.set(false));
  };
  W.continue = runContinue;

  const suggest = () => app.task('Thinking of directions', async (signal) => {
    const list = await suggestNext(app.ctx, project, { chapterId: W.chapter().id, signal });
    W.suggestions.set(list.slice(0, 3));
    return list;
  }).catch(() => null);

  const input = TextArea({
    value: W.direction, rows: 1, maxRows: 6, autosize: true, read: false, class: 'write-continue-input',
    ariaLabel: 'Direction for the next passage', placeholder: 'Optional: what should happen next? Ctrl+Enter to continue'
  });

  const dock = h('div.write-dock', null,
    () => {
      const list = W.suggestions.get();
      if (!list || !list.length) return null;
      return h('div.write-suggest', { role: 'list', 'aria-label': 'Suggested directions' },
        list.map((s) => h('button.write-suggestion', { type: 'button', role: 'listitem', onClick: () => W.steer(s) }, s)),
        IconButton({ icon: 'x', title: 'Hide suggestions', size: 'sm', tipPos: 'left', onClick: () => W.suggestions.set(null) }));
    },
    h('div.write-continue', null,
      input,
      h('div.write-continue-row', null,
        Segmented({
          value: W.length, size: 'sm', ariaLabel: 'Length', class: 'write-length',
          options: LENGTHS.map((l) => ({ value: l.id, label: l.name, title: `About ${l.words} words` })),
          onChange: (v) => { project.settings.responseLength = v; W.save(); }
        }),
        h('span.grow'),
        Button({ label: 'Suggest', icon: 'sparkles', size: 'sm', variant: 'quiet', class: 'write-suggest-go', title: 'Three directions for the next scene', onClick: suggest }),
        Button({ label: 'Continue', icon: 'feather', variant: 'primary', class: 'write-continue-go', kbd: 'ctrl+enter', busy, onClick: runContinue }))),
    h('div.write-foot', null, () => {
      W.tick.get();
      const ch = W.chapterSig.get();
      const w = chapterWords(ch);
      const total = storyWords(project);
      return [
        h('span', null, `${ch.title || 'This chapter'} · ${wordsLabel(w)}${w ? ` · ${readingTime(w)}` : ''}`),
        h('span.faint', null, `Story ${wordsLabel(total)}`)
      ];
    }));

  // ------------------------------------------------------------------------------------------
  // Page
  // ------------------------------------------------------------------------------------------
  const empty = () => {
    W.tick.get();
    const ch = W.chapterSig.get();
    if (ch.blocks.length || W.streaming.get()) return null;
    const beat = project.story.outline.find((b) => !b.done);
    const first = project.story.chapters.indexOf(ch) === 0;
    return EmptyState({
      icon: 'feather',
      title: first ? 'The first page is waiting' : 'A fresh chapter',
      body: first && project.premise ? `From your premise: “${project.premise.length > 220 ? `${project.premise.slice(0, 218)}…` : project.premise}”` : 'Start it with a direction below, or let the story carry on from where it stands.',
      action: { label: first ? 'Begin from the premise' : 'Continue the story', icon: 'feather', onClick: runContinue },
      secondary: beat ? { label: `Write “${beat.title || 'the next beat'}”`, onClick: () => writeBeatTask(W, beat) } : undefined,
      class: 'write-empty'
    });
  };

  mountNodes(page,
    h('header.write-chapter-head', null,
      h('p.write-kicker', null, () => {
        W.tick.get();
        const i = project.story.chapters.indexOf(W.chapterSig.get());
        return `Chapter ${i + 1} of ${project.story.chapters.length}`;
      }),
      h('h1.write-chapter-h', null, h('button.write-chapter-rename', { type: 'button', title: 'Rename chapter', onClick: () => renameChapter(W, W.chapter()) },
        () => { W.tick.get(); const ch = W.chapterSig.get(); return ch.title || `Chapter ${project.story.chapters.indexOf(ch) + 1}`; }))),
    manuscript.el, ghosts, empty, selection.toolbar);

  const openReaderNow = () => {
    if (reader && reader.isOpen()) return reader;
    if (manuscript.editingId()) manuscript.commitEdit();
    selection.hide();
    reader = openReader(W, {
      host: root,
      onClose: (chId) => { reader = null; if (chId && chId !== W.chapter().id) W.setChapter(chId); }
    });
    return reader;
  };

  const panelToggle = (side) => () => {
    if (W.narrow.peek()) {
      closeDrawer();
      drawer = Drawer({
        side, title: side === 'left' ? 'Chapters' : 'Tools', size: 'min(360px, 92vw)', class: `write-drawer write-drawer--${side}`,
        body: side === 'left' ? ChaptersPanel(W) : ToolsPanel(W), onClose: () => { drawer = null; }
      });
      return;
    }
    const s = side === 'left' ? W.leftOpen : W.rightOpen;
    s.set(!s.peek());
    try { globalThis.localStorage?.setItem(PANELS_KEY, JSON.stringify({ left: W.leftOpen.peek(), right: W.rightOpen.peek() })); } catch { /* ignore */ }
  };

  const exportMenu = (e) => Menu(e.currentTarget, EXPORT_FORMATS.map((f) => ({
    label: f.label, icon: f.icon, hint: f.hint, onClick: () => downloadExport(app, project, f.id)
  })), { align: 'end', label: 'Export' });

  const bar = h('header.write-bar', null,
    IconButton({ icon: 'panels', title: 'Chapters', class: 'write-toggle-left', active: () => !W.narrow.get() && W.leftOpen.get(), onClick: panelToggle('left') }),
    h('button.write-bar-chapter', {
      type: 'button', title: 'Chapter actions',
      onClick: (e) => Menu(e.currentTarget, chapterMenuItems(W, W.chapter()), { label: 'Chapter' })
    }, () => { W.tick.get(); return W.chapterSig.get().title || 'Chapter'; }),
    h('span.grow'),
    Button({ label: 'Bible', icon: 'book', size: 'sm', variant: 'quiet', class: 'write-bar-bible', title: 'Story bible: premise, world, cast, outline', onClick: () => app.navigate(`#/p/${project.id}/bible`) }),
    IconButton({ icon: 'image', title: 'Illustrate the scene', size: 'sm', class: 'write-bar-illustrate', onClick: () => W.illustrate() }),
    IconButton({ icon: 'download', title: 'Export', size: 'sm', class: 'write-bar-export', onClick: exportMenu }),
    Button({ label: 'Read', icon: 'eye', size: 'sm', variant: 'ghost', class: 'write-bar-read', title: 'Immersive reader', onClick: openReaderNow }),
    IconButton({ icon: 'sliders', title: 'Tools', tipPos: 'left', class: 'write-toggle-right', active: () => !W.narrow.get() && W.rightOpen.get(), onClick: panelToggle('right') }));

  const main = h('section.write-main', null, bar, page, dock);
  const root = h('div.write', {
    class: () => ({ 'is-narrow': W.narrow.get(), 'no-left': !W.leftOpen.get(), 'no-right': !W.rightOpen.get() })
  },
  () => (!W.narrow.get() && W.leftOpen.get() ? h('aside.write-left', { 'aria-label': 'Chapters' }, ChaptersPanel(W)) : null),
  main,
  () => (!W.narrow.get() && W.rightOpen.get() ? h('aside.write-right', { 'aria-label': 'Writing tools' }, ToolsPanel(W)) : null));

  mountNodes(el, root);
  manuscript.render();

  if (mql) {
    const onMq = () => { W.narrow.set(mql.matches); closeDrawer(); };
    mql.addEventListener('change', onMq);
    disposers.push(() => mql.removeEventListener('change', onMq));
  }

  // ------------------------------------------------------------------------------------------
  // Keys and commands
  // ------------------------------------------------------------------------------------------
  disposers.push(
    shortcut('ctrl+enter', () => { runContinue(); }, { scope: root }),
    shortcut('esc', () => {
      if (app.tasks.peek().length) return false; // the shell stops the task
      if (selection.hasPreview()) { selection.closePreview(); return undefined; }
      if (selection.isOpen()) { selection.hide(); return undefined; }
      return false;
    }, { scope: root }));

  const cmd = (id, title, run, icon) => disposers.push(app.commands.register({ id, title, hint: 'Write', icon, run }));
  cmd('write.continue', 'Continue the story', runContinue, 'feather');
  cmd('write.reader', 'Open the immersive reader', openReaderNow, 'eye');
  cmd('write.chapter.new', 'New chapter', () => addChapter(W), 'plus');
  cmd('write.suggest', 'Suggest three directions', suggest, 'sparkles');
  cmd('write.brainstorm', 'Brainstorm', () => { W.toolTab.set('brainstorm'); if (W.narrow.peek()) panelToggle('right')(); else W.rightOpen.set(true); }, 'sparkles');
  cmd('write.twists', 'Find plot twists', () => { W.toolTab.set('twists'); if (W.narrow.peek()) panelToggle('right')(); else W.rightOpen.set(true); }, 'zap');
  cmd('write.feedback', 'Feedback on this chapter', () => feedbackTask(W), 'message');
  cmd('write.illustrate', 'Illustrate the scene', () => W.illustrate(), 'image');
  cmd('write.bible', 'Open the story bible', () => app.navigate(`#/p/${project.id}/bible`), 'book');
  cmd('write.vn', 'Turn this chapter into a visual novel', () => app.navigate(`#/p/${project.id}/vn?from=chapter:${W.chapter().id}`), 'theater');
  cmd('write.manga', 'Turn this chapter into a manga page', () => app.navigate(`#/p/${project.id}/manga?from=chapter:${W.chapter().id}`), 'grid');
  for (const f of EXPORT_FORMATS) cmd(`write.export.${f.id}`, `Export as ${f.label}`, () => downloadExport(app, project, f.id), 'download');

  // Expose a little of the controller for the self-test and devtools.
  root.__write = { W, manuscript, selection, openReader: openReaderNow, continue: runContinue };

  if (params.query && params.query.read === '1') openReaderNow();
  const shot = shotState(app);
  if (shot) setTimeout(() => runShot(shot), 0);

  async function runShot(what) {
    if (what === 'reader') { openReaderNow(); return; }
    const first = W.chapter().blocks.find((b) => b.kind === 'prose');
    if (!first) return;
    const ta = manuscript.beginEdit(first.id, 0);
    if (!ta) return;
    const text = ta.value;
    const end = Math.min(text.length, (text.search(/[.!?]\s/) + 1) || 160);
    ta.setSelectionRange(0, end);
    ta.dispatchEvent(new Event('select'));
    if (what === 'preview') selection.rewrite('vivid');
    if (what === 'describe') root.querySelector('.write-sel-describe')?.click();
  }

  return () => {
    if (reader && reader.isOpen()) reader.close();
    for (const d of disposers) d();
    closeDrawer();
    selection.destroy();
    manuscript.destroy();
    clear(el);
  };
}

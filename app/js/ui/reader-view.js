// Immersive reader: the chapter in a centred column over a full-bleed living illustration (the
// nearest picture above the reading position, else the cover, else a soft accent glow). Quick
// controls fade when idle: chapters, text size, theme, narration (paragraph by paragraph with the
// paragraph highlighted) and the genre soundscape. Arrows and space page, Esc leaves.

import { h, clear, signal, effect, prose, IconButton, Select, Menu, shortcut, toast, prefersReducedMotion } from './kit.js';
import { LivingFrame, ambience } from './media.js';
import { backdropAssetId, chapterWords, readingTime, wordsLabel } from './write-model.js';

const IDLE_MS = 3000;
const THEMES = [{ id: 'oled', label: 'OLED black' }, { id: 'dusk', label: 'Dusk' }, { id: 'ember', label: 'Ember' }, { id: 'paper', label: 'Paper' }];

/**
 * Open the reader over the Write view.
 * @param {object} W Write controller
 * @param {{ host: HTMLElement, onClose?: (chapterId: string) => void }} opts
 * @returns {{ el: HTMLElement, close(): void, isOpen(): boolean }}
 */
export function openReader(W, { host, onClose } = {}) {
  const { app, project } = W;
  const chapters = () => project.story.chapters;
  let chapter = W.chapter();
  let open = true;
  let idleTimer = null;
  let scrollTimer = null;
  let backdropId = undefined;
  const offs = [];
  const amb = ambience(app);
  const genre = app.presets.get('genre', project.settings.genreIds[0] || '');
  const ambienceId = genre && genre.id === project.settings.genreIds[0] ? genre.ambience : 'none';
  const sound = signal(amb.on);
  const narrating = signal('off'); // off | on | paused
  const idle = signal(false);
  const chapterId = signal(chapter.id);
  let narrateIndex = 0;
  let narrateRun = 0;

  const backdrop = LivingFrame(app, { assetId: null, interactive: false, label: 'Scene', class: 'reader-backdrop-frame' });
  const page = h('article.reader-page');
  const scroller = h('div.reader-scroll', { tabindex: '-1' }, page);

  // ------------------------------------------------------------------------------------------
  // Page
  // ------------------------------------------------------------------------------------------
  const render = () => {
    clear(page);
    const i = chapters().indexOf(chapter);
    const words = chapterWords(chapter);
    page.append(
      h('header.reader-head', null,
        h('p.reader-kicker', null, `Chapter ${i + 1}${words ? ` · ${readingTime(words)}` : ''}`),
        h('h1.reader-title', null, chapter.title || `Chapter ${i + 1}`)));
    const body = h('div.reader-body.read', null);
    let any = false;
    chapter.blocks.forEach((b, idx) => {
      if (b.kind === 'prose') {
        const text = (b.versions[b.active] || b.versions[b.versions.length - 1] || {}).text || '';
        if (!text.trim()) return;
        body.appendChild(h('div.reader-block', { dataset: { index: String(idx) } }, prose(text)));
        any = true;
      } else if (b.kind === 'image' && b.assetId) {
        body.appendChild(h('div.reader-anchor', { dataset: { index: String(idx) }, 'aria-hidden': 'true' }, h('span.reader-ornament', null, '◆')));
      }
    });
    if (!any) body.appendChild(h('p.reader-empty', null, 'Nothing written in this chapter yet.'));
    page.append(body, footer(i, words));
    scroller.scrollTop = 0;
    narrateIndex = 0;
    updateBackdrop();
  };

  const footer = (i, words) => {
    const next = chapters()[i + 1];
    return h('footer.reader-foot', null,
      h('span.reader-foot-meta', null, words ? wordsLabel(words) : ''),
      next
        ? h('button.reader-next', { type: 'button', onClick: () => go(1) }, h('span', null, 'Next chapter'), h('strong', null, next.title || `Chapter ${i + 2}`))
        : h('span.reader-end', null, 'The end, for now.'));
  };

  // The block at 40% of the viewport decides the backdrop.
  const readingIndex = () => {
    const top = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.4;
    let idx = 0;
    for (const el of page.querySelectorAll('[data-index]')) {
      if (el.getBoundingClientRect().top <= top) idx = Number(el.dataset.index);
      else break;
    }
    return idx;
  };

  const updateBackdrop = () => {
    const id = backdropAssetId(project, chapter, readingIndex());
    if (id === backdropId) return;
    backdropId = id;
    const b = chapter.blocks.find((x) => x.assetId === id);
    backdrop.set({ assetId: id, preset: b && b.livingPresetId ? b.livingPresetId : undefined, hint: b ? (b.versions[0] || {}).text || '' : project.logline || '' });
  };

  const onScroll = () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(updateBackdrop, 120);
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });

  // ------------------------------------------------------------------------------------------
  // Controls
  // ------------------------------------------------------------------------------------------
  const go = (dir) => {
    const list = chapters();
    const next = list[list.indexOf(chapter) + dir];
    if (!next) return false;
    stopNarration();
    chapter = next;
    chapterId.set(next.id);
    render();
    return true;
  };

  const setSize = (delta) => {
    const ui = app.settings.ui;
    const n = Math.max(14, Math.min(28, (Number(ui.textSize) || 18) + delta));
    if (n === ui.textSize) return;
    ui.textSize = n;
    app.applyUi();
    clearTimeout(setSize.t);
    setSize.t = setTimeout(() => app.saveSettings(), 600);
  };

  const themeMenu = (e) => Menu(e.currentTarget, THEMES.map((t) => ({
    label: t.label, checked: app.theme() === t.id, onClick: () => app.theme(t.id)
  })), { align: 'end', label: 'Theme' });

  const paragraphs = () => [...page.querySelectorAll('.reader-block p')];

  const highlight = (p) => {
    for (const x of page.querySelectorAll('.is-speaking')) x.classList.remove('is-speaking');
    if (!p) return;
    p.classList.add('is-speaking');
    p.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };

  const firstVisible = () => {
    const list = paragraphs();
    const top = scroller.getBoundingClientRect().top;
    const i = list.findIndex((p) => p.getBoundingClientRect().bottom > top + 8);
    return i < 0 ? 0 : i;
  };

  const narrate = async () => {
    if (!globalThis.speechSynthesis) {
      toast('Narration needs a voice from the browser, and this one has none.', { tone: 'warn' });
      return;
    }
    const run = ++narrateRun;
    narrating.set('on');
    const list = paragraphs();
    for (let i = narrateIndex; i < list.length; i++) {
      if (run !== narrateRun || !open) return;
      narrateIndex = i;
      highlight(list[i]);
      const ok = await app.speak(list[i].textContent);
      if (!ok || run !== narrateRun) return;
    }
    if (run === narrateRun) {
      narrating.set('off');
      narrateIndex = 0;
      highlight(null);
    }
  };

  const toggleNarration = () => {
    const s = narrating.peek();
    if (s === 'on') {
      narrateRun++;
      app.stopSpeaking();
      narrating.set('paused');
    } else {
      if (s === 'off') narrateIndex = firstVisible();
      narrate();
    }
  };

  function stopNarration() {
    narrateRun++;
    app.stopSpeaking();
    narrating.set('off');
    narrateIndex = 0;
    highlight(null);
  }

  const toggleSound = () => {
    if (!ambienceId || ambienceId === 'none') {
      toast('This story’s genre has no soundscape. Pick a genre in the Bible to hear one.', { tone: 'warn' });
      return;
    }
    sound.set(amb.toggle(ambienceId));
  };

  const close = () => {
    if (!open) return;
    open = false;
    narrateRun++;
    app.stopSpeaking();
    amb.stop();
    clearTimeout(idleTimer);
    clearTimeout(scrollTimer);
    for (const off of offs) off();
    backdrop.destroy();
    clear(layer);
    layer.remove();
    app.setImmersive(false);
    // Drop ?read=1 from the address without remounting the view.
    try {
      const loc = globalThis.location;
      if (/[?&]read=1/.test(loc.hash)) {
        const hash = loc.hash.replace(/([?&])read=1(&|$)/, (m, a, b) => (b ? a : '')).replace(/[?&]$/, '');
        globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${loc.search}${hash}`);
      }
    } catch { /* address bar is cosmetic */ }
    onClose?.(chapter.id);
  };

  const controls = h('div.reader-controls', { role: 'toolbar', 'aria-label': 'Reader controls' },
    h('div.reader-controls-group', null,
      IconButton({ icon: 'x', title: 'Leave the reader (Esc)', class: 'reader-close', tipPos: 'bottom', onClick: close }),
      IconButton({ icon: 'chevron-left', title: 'Previous chapter', tipPos: 'bottom', disabled: () => (chapterId.get(), chapters().indexOf(chapter) <= 0), onClick: () => go(-1) }),
      Select({
        value: chapterId, size: 'sm', ariaLabel: 'Chapter', class: 'reader-chapter',
        options: chapters().map((c, i) => ({ value: c.id, label: c.title || `Chapter ${i + 1}` })),
        onChange: (id) => {
          const next = chapters().find((c) => c.id === id);
          if (next && next !== chapter) { stopNarration(); chapter = next; render(); }
        }
      }),
      IconButton({ icon: 'chevron-right', title: 'Next chapter', tipPos: 'bottom', disabled: () => (chapterId.get(), chapters().indexOf(chapter) >= chapters().length - 1), onClick: () => go(1) })),
    h('div.reader-controls-group', null,
      IconButton({ icon: 'minimize', title: 'Smaller text', tipPos: 'bottom', onClick: () => setSize(-1) }),
      IconButton({ icon: 'type', title: 'Larger text', tipPos: 'bottom', onClick: () => setSize(1) }),
      IconButton({ icon: 'palette', title: 'Theme', tipPos: 'bottom', onClick: themeMenu }),
      IconButton({
        icon: 'mic', title: 'Narrate', tipPos: 'bottom', class: 'reader-narrate',
        active: () => narrating.get() === 'on', onClick: toggleNarration
      }),
      () => (narrating.get() !== 'off' ? IconButton({ icon: 'stop', title: 'Stop narration', tipPos: 'bottom', onClick: stopNarration }) : null),
      IconButton({
        icon: 'music', title: 'Soundscape', tipPos: 'left', class: 'reader-sound',
        active: sound, onClick: toggleSound
      })));

  const status = h('div.reader-status', { 'aria-live': 'polite' }, () => {
    const s = narrating.get();
    return s === 'on' ? 'Narrating' : s === 'paused' ? 'Narration paused' : '';
  });

  const layer = h('div.reader', {
    role: 'region', 'aria-label': 'Reader', tabindex: '-1',
    class: () => ({ 'is-idle': idle.get() })
  },
  h('div.reader-backdrop', { 'aria-hidden': 'true' }, backdrop.el, h('div.reader-dim')),
  scroller, controls, status);

  // Idle fade of the controls.
  const wake = () => {
    idle.set(false);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (open && !controls.contains(globalThis.document.activeElement)) idle.set(true); }, IDLE_MS);
  };
  layer.addEventListener('pointermove', wake, { passive: true });
  layer.addEventListener('pointerdown', wake, { passive: true });
  layer.addEventListener('focusin', wake);

  // Keys (scoped to the reader, so they outrank the view's own shortcuts).
  const pageBy = (dir) => {
    wake();
    scroller.scrollBy({ top: dir * scroller.clientHeight * 0.88, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };
  offs.push(
    shortcut(['arrowdown', 'pagedown', 'space'], () => pageBy(1), { scope: layer }),
    shortcut(['arrowup', 'pageup', 'shift+space'], () => pageBy(-1), { scope: layer }),
    shortcut('arrowright', () => { go(1); }, { scope: layer }),
    shortcut('arrowleft', () => { go(-1); }, { scope: layer }),
    shortcut('esc', () => {
      if (app.tasks.peek().length) return false; // let the shell stop the running task first
      close();
      return undefined;
    }, { scope: layer }));
  // Leaving immersive some other way (Ctrl+.) closes the reader too.
  offs.push(effect(() => { if (!app.immersive.get() && open && layer.isConnected) setTimeout(() => { if (!app.immersive.peek()) close(); }, 0); }));

  host.appendChild(layer);
  app.setImmersive(true);
  render();
  if (amb.on && ambienceId && ambienceId !== 'none') amb.play(ambienceId);
  wake();
  try { layer.focus({ preventScroll: true }); } catch { /* ignore */ }

  return { el: layer, close, isOpen: () => open };
}

// Visual novel stage: a 16:9 picture box with the living background, character busts at left /
// center / right (speaker bright, others dimmed), a full-stage CG layer, a cue caption, the glass
// text box with name plate and a timer-based typewriter, the choice list and the "What happens
// next?" panel. CSS transitions only; no animation-frame waits (headless self-test runs on timers).

import { h, clear, onCleanup, Button, TextInput, Spinner } from './kit.js';
import { stageAt } from '../core/vn.js';
import { getEntry } from '../core/schema.js';
import { LivingFrame } from './media.js';
import { spriteFor } from './vn-logic.js';

/**
 * True when a picture has no see-through corners: a portrait with its own background, which the
 * stage shows with soft edges. A cut-out sprite (transparent background) is shown as it is.
 */
function isOpaque(url) {
  return new Promise((resolve) => {
    if (!url) { resolve(false); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 8; c.height = 8;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 8, 8);
        const d = g.getImageData(0, 0, 8, 8).data;
        resolve(d[3] > 250 && d[7 * 4 + 3] > 250);
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => resolve(false);
    img.src = url;
  });
}
import { initialOf } from './play-logic.js';

const FADE_MS = 220;

/**
 * Build the stage.
 * @param {object} app
 * @param {{ project: object, scene: () => object|null, onNext: () => void, onChoose: (i: number) => void,
 *   onContinue: (direction: string) => void, onShown?: (line: object|null) => void }} ctl
 * @returns {{ el: HTMLElement, render(opts?: { instant?: boolean }): void, complete(): void, typing(): boolean,
 *   loading(on: boolean, label?: string): void, cue(text: string): void, focusEnd(): void, destroy(): void }}
 */
export function createStage(app, ctl) {
  const { project } = ctl;
  const bg = LivingFrame(app, { label: 'Background', class: 'vn-bg-frame' });
  const bgEmpty = h('div.vn-bg-empty', null, h('span.vn-bg-place'));
  const cg = LivingFrame(app, { label: 'Illustration', class: 'vn-cg-frame' });
  const cgWrap = h('div.vn-cg', { hidden: true }, cg.el, h('p.vn-cg-visual'));
  const cast = h('div.vn-cast');
  const cueEl = h('div.vn-cue', { hidden: true, 'aria-live': 'polite' });
  const nameEl = h('div.vn-name');
  const textEl = h('div.vn-text');
  const hint = h('span.vn-more', { 'aria-hidden': 'true' });
  const box = h('div.vn-box', { 'aria-live': 'polite' }, nameEl, textEl, hint);
  const choices = h('div.vn-choices', { hidden: true, role: 'group', 'aria-label': 'Choices' });
  const direction = TextInput({ placeholder: 'Optional: steer it (a twist, a mood, who walks in)', class: 'vn-direction', ariaLabel: 'Direction for the next segment',
    onEnter: () => ctl.onContinue(direction.getValue()) });
  const endPanel = h('div.vn-end', { hidden: true },
    h('p.vn-end-title', null, 'What happens next?'),
    h('div.vn-end-row', null, direction,
      Button({ label: 'Continue', icon: 'play', variant: 'primary', class: 'vn-continue', onClick: () => ctl.onContinue(direction.getValue()) })));
  const loadingLabel = h('span');
  const loadingEl = h('div.vn-loading', { hidden: true }, Spinner({ size: 16 }), loadingLabel);
  const el = h('div.vn-stage', {
    onClick: (e) => {
      if (e.target.closest('button, input, textarea, select, a, .vn-end, .vn-choices')) return;
      ctl.onNext();
    }
  }, h('div.vn-bg', null, bgEmpty, bg.el), h('div.vn-shade'), cast, cgWrap, cueEl, box, choices, endPanel, loadingEl);

  const busts = new Map(); // key -> { el, frame, assetId, name }
  let bgKey = null;
  let cgKey = null;
  let timer = null;
  let full = '';
  let shown = 0;
  let cueTimer = null;
  let lastLineId = null;

  const instantText = () => app.settings.ui.typewriter === false || !!app.settings.ui.reduceMotion;
  const reduce = () => !!app.settings.ui.reduceMotion;

  function stopTyping() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function finishLine() {
    stopTyping();
    shown = full.length;
    textEl.textContent = full;
    box.classList.add('is-done');
    ctl.onShown?.(currentLine());
  }

  function typeText(text, instant) {
    stopTyping();
    full = text;
    box.classList.remove('is-done');
    if (instant || instantText() || !text) { finishLine(); return; }
    shown = 0;
    textEl.textContent = '';
    const cps = 48;
    const started = Date.now();
    timer = setInterval(() => {
      const n = Math.min(full.length, Math.floor(((Date.now() - started) / 1000) * cps) + 1);
      if (n !== shown) { shown = n; textEl.textContent = full.slice(0, n); }
      if (shown >= full.length) finishLine();
    }, 24);
  }

  let current = null;
  const currentLine = () => current;

  function setBackground(st) {
    const loc = st.bg.locationId ? getEntry(project, st.bg.locationId) : null;
    const place = (loc && loc.name) || st.bg.visual || '';
    const key = `${st.bg.assetId || ''}|${place}`;
    if (key === bgKey) return;
    bgKey = key;
    bgEmpty.querySelector('.vn-bg-place').textContent = place;
    bgEmpty.hidden = !!st.bg.assetId;
    bg.el.hidden = !st.bg.assetId;
    bg.set({ assetId: st.bg.assetId, hint: [place, st.bg.visual, loc && loc.fields && loc.fields.atmosphere].filter(Boolean).join(' ') });
  }

  function buildBust(c) {
    const entry = c.charId ? getEntry(project, c.charId) : null;
    const wrap = h('div.vn-bust', { dataset: { pos: c.position || 'center' } });
    const rec = { el: wrap, frame: null, assetId: null, name: c.name };
    const fill = (assetId) => {
      if (rec.assetId === assetId && wrap.firstChild) return;
      rec.assetId = assetId;
      if (rec.frame) { rec.frame.destroy(); rec.frame = null; }
      clear(wrap);
      if (assetId) {
        rec.frame = LivingFrame(app, { assetId, living: false, interactive: false, fit: 'contain', label: c.name, class: 'vn-bust-img' });
        wrap.appendChild(rec.frame.el);
        wrap.classList.remove('is-framed');
        Promise.resolve(app.asset(assetId)).then(isOpaque).then((opaque) => { if (rec.assetId === assetId) wrap.classList.toggle('is-framed', opaque); }, () => {});
      } else {
        wrap.classList.remove('is-framed');
        wrap.appendChild(h('div.vn-sil', null, h('span.vn-sil-initial', null, initialOf(c.name)), h('span.vn-sil-name', null, c.name)));
      }
    };
    rec.fill = fill;
    rec.entry = entry;
    onCleanup(wrap, () => rec.frame && rec.frame.destroy());
    return rec;
  }

  function setCast(st, line) {
    const sayLine = line && line.type === 'say';
    const seen = new Set();
    for (const c of st.cast) {
      const key = c.charId || `name:${c.name}`;
      seen.add(key);
      let rec = busts.get(key);
      if (!rec) {
        rec = buildBust(c);
        busts.set(key, rec);
        if (!reduce()) {
          rec.el.classList.add('is-entering');
          setTimeout(() => rec.el.classList.remove('is-entering'), 30);
        }
        cast.appendChild(rec.el);
      }
      rec.fill(c.assetId || spriteFor(rec.entry, c.expression));
      rec.el.dataset.pos = c.position || 'center';
      rec.el.dataset.expression = c.expression || 'neutral';
      rec.el.classList.toggle('is-speaking', !!c.speaking);
      rec.el.classList.toggle('is-dim', sayLine && !c.speaking);
    }
    for (const [key, rec] of busts) {
      if (seen.has(key)) continue;
      busts.delete(key);
      const gone = rec.el;
      if (reduce()) { clear(gone); gone.remove(); continue; }
      gone.classList.add('is-leaving');
      setTimeout(() => { clear(gone); gone.remove(); }, FADE_MS);
    }
  }

  function setCg(line) {
    const on = !!line && line.type === 'cg';
    cgWrap.hidden = !on;
    if (!on) return;
    const key = `${line.assetId || ''}|${line.visual || ''}`;
    cgWrap.querySelector('.vn-cg-visual').textContent = line.assetId ? '' : (line.visual || '');
    cgWrap.classList.toggle('is-empty', !line.assetId);
    if (key !== cgKey) { cgKey = key; cg.set({ assetId: line.assetId, hint: line.visual || '' }); }
  }

  function render({ instant = false } = {}) {
    const scene = ctl.scene();
    if (!scene) return;
    const st = stageAt(project, scene, scene.cursor);
    const line = scene.lines.length ? st.line : null;
    current = line;
    setBackground(st);
    setCast(st, line);
    setCg(line);
    const isChoice = !!line && line.type === 'choice';
    const open = isChoice && !Number.isInteger(line.chosen);
    const hasText = !!line && ['say', 'narrate'].includes(line.type) || (!!line && line.type === 'cg' && !!line.text);
    // Name plate and text box.
    const speaker = line && line.type === 'say' ? ((line.charId && (getEntry(project, line.charId) || {}).name) || line.name || '') : '';
    nameEl.textContent = speaker;
    nameEl.hidden = !speaker;
    box.classList.toggle('is-narration', !!line && line.type !== 'say');
    box.hidden = !hasText && !(isChoice && !open);
    const sameLine = line && line.id === lastLineId;
    lastLineId = line ? line.id : null;
    if (isChoice && !open) typeText(`You chose: ${line.text}`, true);
    else if (hasText) { if (!sameLine || instant) typeText(line.text, instant || sameLine); }
    else { stopTyping(); full = ''; textEl.textContent = ''; ctl.onShown?.(line); }
    // Choices.
    clear(choices);
    choices.hidden = !open;
    if (open) {
      line.options.forEach((o, i) => choices.appendChild(h('button', { type: 'button', class: 'vn-choice', onClick: () => ctl.onChoose(i) }, o.text)));
    }
    // End of the lines (or nothing yet).
    const atEnd = !scene.lines.length || (st.atEnd && !open);
    endPanel.hidden = !atEnd;
    el.classList.toggle('is-end', atEnd);
  }

  function cue(text) {
    if (!text) return;
    cueEl.textContent = text;
    cueEl.hidden = false;
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => { cueEl.hidden = true; }, 3200);
  }

  function loading(on, label = 'Writing the next scene') {
    loadingLabel.textContent = label;
    loadingEl.hidden = !on;
    el.classList.toggle('is-busy', !!on);
  }

  return {
    el,
    render,
    complete: () => { if (timer) finishLine(); },
    typing: () => !!timer,
    loading,
    cue,
    focusEnd: () => { if (!endPanel.hidden) direction.focus(); },
    clearDirection: () => direction.setValue(''),
    destroy: () => {
      stopTyping();
      clearTimeout(cueTimer);
      bg.destroy();
      cg.destroy();
      for (const rec of busts.values()) clear(rec.el);
      busts.clear();
    }
  };
}

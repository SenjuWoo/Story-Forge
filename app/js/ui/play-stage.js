// Play view, "Stage" layout: the chat as a visual novel. The scene picture fills the back, the
// members stand in front as sprites (the speaker lit, the others dimmed, each in the expression of
// their last line), and one line at a time sits in a text box: tap (or Space / Enter / Right) to go
// on, Left to step back. New replies stream straight into the box. SPEC 6.20.

import { h, clear, IconButton, StreamText, prose } from './kit.js';
import { msgText, getEntry } from '../core/schema.js';
import { LivingFrame } from './media.js';
import { speakerName, sceneBannerAsset } from './play-logic.js';
import { speakerPortrait, setSpeakingFor } from './play-portrait.js';
import { sessionBeat } from './play-beats.js';

const MAX_ACTORS = 5;

/**
 * @param {object} app
 * @param {{ project: () => object, session: () => object|null }} ctl
 * @returns {{ el: HTMLElement, render(): void, reset(): void, pending(opts: { role: string, entry?: object, name?: string }): object,
 *   clearPending(): void, toEnd(): void, destroy(): void }}
 */
export function createStage(app, ctl) {
  const bg = LivingFrame(app, { ratio: '', label: 'The scene', class: 'play-theatre-bg' });
  const actorsEl = h('div.play-theatre-actors', { 'aria-hidden': 'true' });
  const nameEl = h('div.play-theatre-name');
  const textEl = h('div.play-theatre-text.read.no-lead');
  const countEl = h('span.play-theatre-count');
  const box = h('div.play-theatre-box', {
    role: 'button', tabindex: '0', 'aria-label': 'The current line. Tap or press Space for the next one.',
    onClick: () => step(1),
    onKeydown: (e) => {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    }
  }, nameEl, textEl, h('div.play-theatre-foot', null,
    IconButton({ icon: 'chevron-left', title: 'Previous line', size: 'sm', class: 'play-theatre-back', onClick: (e) => { e.stopPropagation(); step(-1); } }),
    countEl,
    h('span.play-theatre-tap', null, 'tap to go on')));
  const el = h('div.play-theatre', null, bg.el, actorsEl, box);

  let cursor = -1;
  let follow = true;
  let actors = new Map(); // charId -> portrait
  let castKey = '';
  let bgKey = '';
  let streaming = null; // { st, speakerId }

  const lines = () => {
    const s = ctl.session();
    return s ? s.messages.filter((m) => m.role !== 'system' && !m.hidden) : [];
  };

  function buildActors(s) {
    const project = ctl.project();
    const ids = (s.castIds || []).filter((id) => getEntry(project, id)).slice(0, MAX_ACTORS);
    const key = ids.join(',');
    if (key === castKey) return;
    castKey = key;
    for (const p of actors.values()) p.destroy();
    clear(actorsEl);
    actors = new Map();
    for (const id of ids) {
      const p = speakerPortrait(app, getEntry(project, id), { size: 'stage' });
      actors.set(id, p);
      actorsEl.appendChild(h('div.play-theatre-actor', { dataset: { speaker: id } }, p.el));
    }
    actorsEl.style.setProperty('--actors', String(Math.max(1, ids.length)));
  }

  function light(speakerId) {
    for (const node of actorsEl.children) node.classList.toggle('is-on', !!speakerId && node.dataset.speaker === speakerId);
    actorsEl.classList.toggle('has-speaker', !!speakerId && actors.has(speakerId));
  }

  function show() {
    if (streaming) return;
    const all = lines();
    const s = ctl.session();
    if (!all.length || !s) {
      nameEl.textContent = '';
      clear(textEl);
      textEl.appendChild(h('p.dim', null, 'Nothing said yet.'));
      countEl.textContent = '';
      light(null);
      return;
    }
    cursor = Math.max(0, Math.min(all.length - 1, cursor));
    const m = all[cursor];
    const entry = m.charId ? getEntry(ctl.project(), m.charId) : null;
    nameEl.textContent = m.role === 'narrator' ? '' : m.role === 'player' ? speakerName(ctl.project(), s, m) : (entry ? entry.name : m.name || '');
    clear(textEl);
    textEl.appendChild(prose(msgText(m)));
    textEl.classList.toggle('is-player', m.role === 'player');
    countEl.textContent = `${cursor + 1} / ${all.length}`;
    box.classList.toggle('at-end', cursor >= all.length - 1);
    // Each actor wears the expression of their latest line up to here.
    for (const [id, p] of actors) {
      const last = all.slice(0, cursor + 1).reverse().find((x) => x.charId === id && x.expression);
      p.setExpression(last ? last.expression : 'neutral');
    }
    light(m.role === 'character' ? m.charId : null);
  }

  function step(d) {
    const all = lines();
    if (!all.length || streaming) return;
    cursor = Math.max(0, Math.min(all.length - 1, cursor + d));
    follow = cursor >= all.length - 1;
    show();
  }

  function render() {
    const s = ctl.session();
    if (!s) { reset(); return; }
    buildActors(s);
    const id = sceneBannerAsset(ctl.project(), s);
    const key = `${id}|${s.id}|${s.locationId || ''}`;
    if (key !== bgKey) {
      bgKey = key;
      const loc = s.locationId ? getEntry(ctl.project(), s.locationId) : null;
      bg.set({ assetId: id, hint: loc ? `${loc.name} ${loc.summary || ''}` : '', beat: sessionBeat(app, s) });
      el.classList.toggle('has-bg', !!id);
    }
    if (follow) cursor = lines().length - 1;
    show();
  }

  function reset() {
    clearPending();
    cursor = -1;
    follow = true;
    castKey = '';
    for (const p of actors.values()) p.destroy();
    actors = new Map();
    clear(actorsEl);
  }

  function pending({ role, entry = null, name = '' }) {
    clearPending();
    const st = StreamText({ typewriter: app.settings.ui.typewriter !== false, className: ['read', 'no-lead'] });
    streaming = { st, speakerId: entry ? entry.id : null };
    nameEl.textContent = role === 'character' ? ((entry && entry.name) || name) : '';
    clear(textEl);
    textEl.classList.remove('is-player');
    textEl.appendChild(st.el);
    countEl.textContent = '';
    light(entry ? entry.id : null);
    setSpeakingFor(streaming.speakerId, true);
    return st;
  }

  function clearPending() {
    if (!streaming) return;
    setSpeakingFor(streaming.speakerId, false);
    streaming = null;
    follow = true;
  }

  return {
    el, render, reset, pending, clearPending,
    beat: (b) => bg.beat(b),
    toEnd: () => { follow = true; cursor = lines().length - 1; show(); },
    destroy: () => { reset(); bg.destroy(); }
  };
}

// Play view: the one face of a speaker. Every portrait in Play (message avatars, the writing
// bubble, the member bar, the stage sprites) is made here, so an expression change or "is speaking"
// shows the same way everywhere. Faces blink and move their mouths while they speak
// (ui/talking.js: painted frames, a found or marked face, or a soft pulse). SPEC 6.20.

import { h, onCleanup } from './kit.js';
import { expressionAsset } from '../core/play-live.js';
import { LivingFrame } from './media.js';
import { talkingPortrait } from './talking.js';
import { initialOf } from './play-logic.js';
import { voiceFor as characterVoice } from './voice.js';

const live = new Set();

/**
 * A speaker's face. `entry` is a codex character (null: the narrator or a plain name, shown as
 * its initial). Sizes: sm 22 px, md 38 px, lg 46 px (round), stage (a tall sprite that fills its
 * box). `expression` picks the sprite (`fields.expressions[id]`, else neutral, else the portrait).
 * @param {object} app
 * @param {object|null} entry
 * @param {{ expression?: string, speaking?: boolean, size?: 'sm'|'md'|'lg'|'stage', name?: string }} [opts]
 * @returns {{ el: HTMLElement, id: string|null, setExpression(id: string): void, setSpeaking(on: boolean): void, destroy(): void }}
 */
export function speakerPortrait(app, entry, { expression = 'neutral', speaking = false, size = 'md', name = '' } = {}) {
  const label = (entry && entry.name) || name || '';
  const stage = size === 'stage';
  const el = h('span', {
    class: ['play-avatar', `play-avatar--${size}`, stage && 'play-sprite'],
    'aria-hidden': 'true', dataset: { speaker: entry ? entry.id : '' }
  }, stage ? null : h('span.play-avatar-initial', null, initialOf(label)));
  let current = null;
  let shownAsset = null;
  let talking = false;
  let alive = true;

  // peek, not get: a face built inside a reactive region must not re-run it when the project changes.
  const project = () => (app.project && typeof app.project.peek === 'function' ? app.project.peek() : app.project && app.project.get ? app.project.get() : null);
  const show = (exprId) => {
    const assetId = expressionAsset(entry, exprId);
    if (assetId === shownAsset && current) return;
    shownAsset = assetId;
    if (current) { current.destroy(); current.el.remove(); current = null; }
    if (!assetId) return;
    if (size === 'sm') {
      // Tiny faces (lists, the member bar) stay still: a canvas each would cost more than it shows.
      const frame = LivingFrame(app, { assetId, living: false, interactive: false, fit: 'cover', label });
      current = { el: frame.el, destroy: frame.destroy, talk: null };
    } else {
      // Painted blink / talk frames when the character has them, else the face is found (or was
      // marked) and warped, else the picture breathes and pulses: every face is alive.
      const tp = talkingPortrait(app, entry, { assetId, project: project() || undefined, fit: stage ? 'contain' : 'cover', align: stage ? 'bottom' : 'center', label });
      current = { el: tp.el, destroy: tp.destroy, talk: (on) => tp.setSpeaking(on) };
    }
    el.appendChild(current.el);
    if (talking && current.talk) current.talk(true);
  };

  const api = {
    el,
    id: entry ? entry.id : null,
    setExpression(id) {
      if (!alive) return;
      el.dataset.expression = id || 'neutral';
      show(id || 'neutral');
    },
    setSpeaking(on) {
      if (!alive) return;
      talking = !!on;
      el.classList.toggle('is-speaking', talking);
      if (current && current.talk) current.talk(talking);
    },
    destroy() {
      if (!alive) return;
      alive = false;
      live.delete(api);
      if (current) { current.destroy(); current = null; }
    }
  };
  api.setExpression(expression);
  if (speaking) api.setSpeaking(true);
  live.add(api);
  onCleanup(el, () => api.destroy());
  return api;
}

/**
 * Every face of one speaker that is on screen starts or stops speaking (a reply streaming, a line
 * being read aloud). `id` null: the narrator / plain-name faces.
 * @param {string|null} id
 * @param {boolean} on
 */
export function setSpeakingFor(id, on) {
  for (const p of [...live]) if ((p.id || null) === (id || null)) p.setSpeaking(on);
}

/** Stop every face from speaking (a stop, a session switch). */
export function quietAll() {
  for (const p of live) p.setSpeaking(false);
}

/**
 * The voice a speaker reads aloud with: the character's own voice (or one picked for them), the
 * narrator's for null. Thin wrapper over the voices module so Play has one place to ask.
 * @param {object} app
 * @param {object|null} entry
 * @returns {{ engine: string, voiceId: string, rate: number, pitch: number, style?: string }}
 */
export function voiceFor(app, entry) {
  try {
    return characterVoice(app, entry || null);
  } catch {
    return { engine: 'browser', voiceId: (app.settings && app.settings.ui && app.settings.ui.ttsVoice) || '', rate: 1, pitch: 1 };
  }
}

/**
 * Read a message aloud in its speaker's voice; every face of the speaker moves while it plays.
 * Resolves true when it finished.
 * @param {object} app
 * @param {string} text
 * @param {object|null} entry
 * @returns {Promise<boolean>}
 */
export function readAloud(app, text, entry) {
  const id = entry ? entry.id : null;
  if (typeof app.speak !== 'function') return Promise.resolve(false);
  setSpeakingFor(id, true);
  let ended = false;
  const end = () => { if (!ended) { ended = true; setSpeakingFor(id, false); } };
  // app.speak picks the voice from the entry (quoted dialogue in theirs, the rest the narrator's).
  return Promise.resolve(app.speak(text, { entry: entry || null, onEnd: end }))
    .then((ok) => { end(); return !!ok; }, () => { end(); return false; });
}

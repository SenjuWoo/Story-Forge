// Pictures and sound shared by every view: make a picture with the image engine and file it in the
// project gallery, take a picture from the user, show any asset as a living image, and one
// soundscape for the whole app. Views call these instead of talking to images.js, living.js and
// soundscape.js on their own, so a picture made anywhere behaves the same everywhere.

import { h, toast, readFileAsDataUrl } from './kit.js';
import { generateImage, pickLivingPreset } from '../core/images.js';
import { uid, nowIso } from '../core/util.js';
import { createLivingImage, resolvePreset } from './living.js';
import { createSoundscape } from './soundscape.js';

const MAX_UPLOAD_SIDE = 1600;

/**
 * Add a picture to the project's gallery (newest first) and return the gallery item.
 * @param {object} project
 * @param {{ assetId: string, caption?: string, prompt?: string, link?: { type: string, id: string }|null }} item
 * @returns {object}
 */
export function addToGallery(project, { assetId, caption = '', prompt = '', link = null }) {
  if (!Array.isArray(project.gallery)) project.gallery = [];
  const item = { id: uid('img_'), assetId, caption, prompt, link, createdAt: nowIso() };
  project.gallery.unshift(item);
  return item;
}

function progressText(p) {
  if (!p) return '';
  if (p.processing) return 'Painting now';
  if (Number.isFinite(p.queue) && p.queue > 0) return `Queue position ${p.queue}${Number.isFinite(p.wait) && p.wait > 0 ? `, about ${Math.ceil(p.wait)} s` : ''}`;
  if (Number.isFinite(p.wait) && p.wait > 0) return `About ${Math.ceil(p.wait)} s`;
  return '';
}

/**
 * Make a picture from an image request (`characterImageRequest`, `expressionImageRequest`,
 * `locationImageRequest`, `sceneImageRequest`, `panelImageRequest` all return one), store it and
 * file it in the gallery. Runs as an `app.task`, so it shows in the top bar with Stop and explains
 * its own errors. A request with `init: { assetId, strength }` (a look reference) is painted from
 * that stored picture where the image provider can; the asset's `meta.init` says whether it was.
 * @param {object} app
 * @param {{ prompt: string, negative?: string, width?: number, height?: number, seed?: number,
 *   init?: { assetId?: string, dataUrl?: string, strength?: number }, raw?: boolean }} request
 * @param {{ label?: string, caption?: string, link?: { type: string, id: string }|null, project?: object,
 *   gallery?: boolean, save?: boolean }} [opts]
 * @returns {Promise<string|null|undefined>} asset id; `undefined` when stopped, `null` when it failed
 */
export async function makeImage(app, request, { label = 'Painting a picture', caption = '', link = null, project = app.project.get(), gallery = true, save = true } = {}) {
  if (app.settings.roles && app.settings.roles.image && app.settings.roles.image.providerId === 'none') {
    toast('Pictures are turned off. Pick an image source in Settings to illustrate your story.', {
      tone: 'warn', action: { label: 'Open settings', onClick: () => app.navigate('#/settings?tab=models') }
    });
    return null;
  }
  let req = request;
  // The reference picture comes from the asset cache (a just-painted portrait may still be writing).
  if (request && request.init && request.init.assetId && !request.init.dataUrl) {
    const dataUrl = await app.asset(request.init.assetId);
    req = { ...request, init: dataUrl ? { ...request.init, dataUrl } : request.init };
  }
  let asset;
  try {
    asset = await app.task(label, (signal, task) => generateImage(app.ctx, {
      ...req, signal, onProgress: (p) => task.setStatus(progressText(p))
    }));
  } catch {
    return null; // already explained by app.task
  }
  if (!asset) return undefined;
  const note = asset.meta && asset.meta.initNote;
  if (note && !noted.has(note)) {
    noted.add(note); // once per kind of note, so a batch of sprites does not stack toasts
    toast(note, { tone: 'info' });
  }
  const id = app.saveAsset(asset);
  if (project && gallery) addToGallery(project, { assetId: id, caption, prompt: asset.prompt || request.prompt || '', link });
  if (project && save) app.saveProject();
  return id;
}

const noted = new Set();

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That file is not a picture this browser can read'));
    img.src = src;
  });
}

/**
 * Turn a picture the user supplied (a File, a Blob or a data URL) into a stored asset. Large
 * pictures are scaled down to 1600 px on the long side so libraries stay small.
 * @param {object} app
 * @param {File|Blob|string} source
 * @param {{ caption?: string, link?: object|null, project?: object, gallery?: boolean, maxSide?: number }} [opts]
 * @returns {Promise<{ id: string, dataUrl: string, width: number, height: number }>}
 */
export async function importImage(app, source, { caption = '', link = null, project = app.project.get(), gallery = true, maxSide = MAX_UPLOAD_SIDE } = {}) {
  let dataUrl = typeof source === 'string' ? source : await readFileAsDataUrl(source);
  const img = await loadImage(dataUrl);
  let { naturalWidth: width, naturalHeight: height } = img;
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  if (scale < 1) {
    width = Math.round(width * scale);
    height = Math.round(height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(img, 0, 0, width, height);
    dataUrl = canvas.toDataURL('image/webp', 0.9);
    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  }
  const mime = (/^data:([^;,]+)/.exec(dataUrl) || [])[1] || 'image/png';
  const id = app.saveAsset({ id: uid('ast_'), kind: 'asset', mime, dataUrl, width, height, prompt: '', provider: 'upload', createdAt: nowIso() });
  if (project && gallery) {
    addToGallery(project, { assetId: id, caption, prompt: '', link });
    app.saveProject();
  }
  return { id, dataUrl, width, height };
}

/**
 * Show an asset (or any image URL) as a living image: parallax, breathing, particles and grade
 * when living images are on, a plain picture when they are off or motion is reduced, and a quiet
 * placeholder while there is nothing to show. The element fills its parent box: give the parent a
 * size (or pass `ratio`) and it does the rest.
 * @param {object} app
 * @param {{ assetId?: string|null, src?: string|null, preset?: string|object, hint?: string,
 *   fit?: 'cover'|'contain', interactive?: boolean, ratio?: string, label?: string, class?: string,
 *   living?: boolean }} [opts]
 *   hint: text (a prompt, a scene) used to pick a living preset when none is given.
 * @returns {{ el: HTMLElement, set(next: { assetId?: string|null, src?: string|null, preset?: string|object, hint?: string }): Promise<void>,
 *   snapshot(): string|null, pause(): void, resume(): void, destroy(): void }}
 */
export function LivingFrame(app, { assetId = null, src = null, preset, hint = '', fit = 'cover', interactive = true, ratio = '', label = '', class: cls = '', living } = {}) {
  const el = h('div.media-frame', { class: cls, role: 'img', 'aria-label': label || 'Illustration', 'data-state': 'empty' });
  if (ratio) el.style.aspectRatio = ratio;
  let live = null;
  let img = null;
  let token = 0;
  let current = '';
  const wantsLiving = () => (living === undefined ? app.settings.ui.livingImages !== false : living);
  const presetFor = (p, text) => resolvePreset(p || pickLivingPreset(text || ''));

  const clear = () => {
    if (live) {
      live.destroy();
      live = null;
    }
    if (img) {
      img.remove();
      img = null;
    }
  };

  const show = (url, p, text) => {
    current = url || '';
    if (!url) {
      clear();
      el.dataset.state = 'empty';
      return;
    }
    if (wantsLiving()) {
      if (img) {
        img.remove();
        img = null;
      }
      if (live) {
        live.setSource(url);
        live.setPreset(presetFor(p, text));
      } else {
        live = createLivingImage(el, { src: url, preset: presetFor(p, text), interactive, fit, reduceMotion: !!app.settings.ui.reduceMotion });
      }
    } else {
      if (live) {
        live.destroy();
        live = null;
      }
      if (!img) {
        img = h('img.media-still', { alt: '', draggable: false });
        img.style.objectFit = fit;
        el.appendChild(img);
      }
      img.src = url;
    }
    el.dataset.state = 'ready';
  };

  const set = async (next = {}) => {
    const mine = ++token;
    let url = next.src || null;
    if (!url && next.assetId) {
      el.dataset.state = current ? el.dataset.state : 'loading';
      url = await app.asset(next.assetId);
    }
    if (mine !== token) return;
    show(url, next.preset, next.hint);
  };

  set({ assetId, src, preset, hint });
  const off = app.on('settings:changed', () => {
    if (!current) return;
    if (live) live.setReduceMotion(!!app.settings.ui.reduceMotion);
    if (!!live !== wantsLiving()) show(current, preset, hint);
  });

  return {
    el,
    set,
    snapshot: () => (live ? live.snapshot() : current || null),
    pause: () => live && live.pause(),
    resume: () => live && live.resume(),
    destroy: () => {
      token++;
      off();
      clear();
    }
  };
}

let sound = null;
let playing = 'none';

/**
 * The app's one soundscape (synthesised ambience; no audio files). `play` is a no-op while the
 * setting is off; call it from a user gesture the first time (browsers require one for audio).
 * @param {object} app
 * @returns {{ play(ambienceId: string): void, stop(): void, toggle(ambienceId: string): boolean, readonly on: boolean, readonly current: string }}
 */
export function ambience(app) {
  const enabled = () => !!app.settings.ui.soundscape;
  const volume = () => (Number.isFinite(app.settings.ui.soundscapeVolume) ? app.settings.ui.soundscapeVolume : 0.35);
  return {
    play(id) {
      if (!enabled() || !id || id === 'none') return this.stop();
      if (!sound) sound = createSoundscape();
      if (playing !== id) sound.play(id, { volume: volume() });
      playing = id;
      return undefined;
    },
    stop() {
      if (sound && playing !== 'none') sound.stop();
      playing = 'none';
    },
    /** Flip the setting; returns the new state. Starts `id` when turned on. */
    toggle(id) {
      app.settings.ui.soundscape = !enabled();
      app.saveSettings();
      if (enabled()) this.play(id);
      else this.stop();
      return enabled();
    },
    get on() {
      return enabled();
    },
    get current() {
      return playing;
    }
  };
}

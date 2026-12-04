// Pictures and sound shared by every view: make a picture with the image engine and file it in the
// project gallery, take a picture from the user, show any asset as a living image, and one
// soundscape for the whole app. Views call these instead of talking to images.js, living.js and
// soundscape.js on their own, so a picture made anywhere behaves the same everywhere.

import { h, toast, readFileAsDataUrl, Menu } from './kit.js';
import {
  generateImage, pickLivingPreset, lockLook, scoreLook, askLook, lookSettings, generateVideo, linkAsset, linkedAsset, livingFramesRequest, lookOf, currentOutfit
} from '../core/images.js';
import { talkingPortrait } from './talking.js';
import { LOOK_NONE_OUTFIT } from '../data/index.js';
import { uid, nowIso } from '../core/util.js';
import { createLivingImage, resolvePreset } from './living.js';
import { beatPreset, beatDark } from '../core/scene-beats.js';
import { BEAT_GAP_MS } from '../data/visuals.js';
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
 *
 * Look check: a request with `lookCheck: { referenceAssetId, identity }` (character pictures painted
 * from their portrait) is compared with that picture as Settings > Pictures says (colours, colours
 * and a vision model, or off) and repainted up to the set number of times, closer to the reference
 * each time; the best picture is kept and its score lands in `asset.meta.look`. It never blocks:
 * anything that goes wrong in the check keeps the picture.
 * @param {{ label?: string, caption?: string, link?: { type: string, id: string }|null, project?: object,
 *   gallery?: boolean, save?: boolean, meta?: object }} [opts] meta: remembered on the asset (role, frame, of...)
 * @returns {Promise<string|null|undefined>} asset id; `undefined` when stopped, `null` when it failed
 */
export async function makeImage(app, request, { label = 'Painting a picture', caption = '', link = null, project = app.project.get(), gallery = true, save = true, meta = null } = {}) {
  if (app.settings.roles && app.settings.roles.image && app.settings.roles.image.providerId === 'none') {
    toast('Pictures are turned off. Pick an image source in Settings to illustrate your story.', {
      tone: 'warn', action: { label: 'Open settings', onClick: () => app.navigate('#/settings?tab=models') }
    });
    return null;
  }
  let req = meta ? { ...request, meta: { ...(request.meta || {}), ...meta } } : request;
  // The reference picture comes from the asset cache (a just-painted portrait may still be writing).
  if (request && request.init && request.init.assetId && !request.init.dataUrl) {
    const dataUrl = await app.asset(request.init.assetId);
    req = { ...req, init: dataUrl ? { ...request.init, dataUrl } : request.init };
  }
  let asset;
  try {
    asset = await app.task(label, (signal, task) => {
      const paint = (r) => generateImage(app.ctx, { ...r, signal, onProgress: (p) => task.setStatus(progressText(p)) });
      return req.lookCheck ? paintChecked(app, req, paint, signal, task) : paint(req);
    });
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

/** The stored asset record (meta, seed, mime) without its picture in memory twice; null when missing. */
export async function assetDoc(app, id) {
  if (!id || !app.store || typeof app.store.get !== 'function') return null;
  try {
    if (typeof app.assetWritten === 'function') await app.assetWritten(id);
    return (await app.store.get('assets', id)) || null;
  } catch {
    return null;
  }
}

/**
 * Decode a picture to RGBA pixels for the look check, scaled to at most `maxSide` (the colour
 * signature samples a 96 x 96 grid, so a small copy is enough). null when it cannot be decoded.
 * @param {string} dataUrl
 * @returns {Promise<{ data: Uint8ClampedArray, width: number, height: number }|null>}
 */
export async function decodePixels(dataUrl, maxSide = 256) {
  if (!dataUrl || !/^data:image\//.test(dataUrl)) return null;
  try {
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, width, height);
    return { data: g.getImageData(0, 0, width, height).data, width, height };
  } catch {
    return null;
  }
}

/** Paint with the look check and automatic repaint (lockLook); the check never costs the picture. */
async function paintChecked(app, req, paint, signal, task) {
  const ls = lookSettings(app.settings);
  if (ls.lookCheck === 'off') return paint(req);
  const check = req.lookCheck || {};
  const refUrl = check.referenceAssetId ? await app.asset(check.referenceAssetId) : null;
  const refPixels = refUrl ? await decodePixels(refUrl) : null;
  if (!refPixels) return paint(req);
  const score = async (asset) => {
    if (task) task.setStatus('Checking the look');
    const candPixels = await decodePixels(asset.dataUrl);
    return scoreLook({
      refPixels, candPixels, mode: ls.lookCheck, signal,
      ask: () => askLook(app.ctx, { image: asset.dataUrl, reference: refUrl, identity: check.identity || '', signal })
    });
  };
  return lockLook({
    request: req, paint, score, repaints: ls.repaints, signal,
    onTry: ({ n }) => { if (task && n < ls.repaints) task.setStatus(`Repainting to keep the look (${n + 1} of ${ls.repaints})`); }
  });
}

/**
 * Make the blink and talk frames of a character picture (living sprites): both are painted from
 * the picture, kept out of the gallery and linked to it (`project.assetLinks`).
 * @param {object} app
 * @param {object} project
 * @param {object} entry character entry
 * @param {{ assetId?: string, expression?: string, seed?: number }} [opts]
 * @returns {Promise<{ base: string|null, blink: string|null, talk: string|null }|null>} null when stopped or failed
 */
export async function makeLivingFrames(app, project, entry, { assetId = '', expression = '', seed } = {}) {
  let set = livingFramesRequest(project, app.presets, entry, { assetId, expression, seed });
  if (!set.baseAssetId) {
    toast('Paint a picture first; the frames are made from it.', { tone: 'info' });
    return null;
  }
  if (!Number.isFinite(Number(seed)) || seed === null || seed === '') {
    // The frames use the base picture's own seed, so only the eyes and the mouth move.
    const doc = await assetDoc(app, set.baseAssetId);
    const s = doc && (doc.seed ?? (doc.meta && doc.meta.seed));
    if (Number.isFinite(Number(s))) set = livingFramesRequest(project, app.presets, entry, { assetId: set.baseAssetId, expression, seed: Number(s) });
  }
  const out = { base: set.baseAssetId, blink: null, talk: null };
  for (const kind of ['blink', 'talk']) {
    const id = await makeImage(app, set[kind], { label: `${entry.name || 'Character'}: ${kind === 'blink' ? 'blink' : 'talk'} frame`, project, gallery: false, save: false });
    if (!id) return null;
    out[kind] = id;
    linkAsset(project, set.baseAssetId, kind, id);
  }
  app.saveProject();
  return out;
}

/**
 * Bring a still to life as a short video where the image source can (`videoSupport`). The video
 * is linked to the still (`project.assetLinks[stillId].video`) and stays out of the gallery list.
 * @param {object} app
 * @param {object} project
 * @param {string} assetId the still
 * @param {{ prompt?: string, label?: string }} [opts]
 * @returns {Promise<string|null|undefined>} video asset id; undefined when stopped, null when failed
 */
export async function makeVideo(app, project, assetId, { prompt = '', label = 'Bringing the picture to life' } = {}) {
  const dataUrl = await app.asset(assetId);
  if (!dataUrl) {
    toast('That picture was not found.', { tone: 'warn' });
    return null;
  }
  let asset;
  try {
    asset = await app.task(label, (signal, task) => generateVideo(app.ctx, {
      init: { assetId, dataUrl }, prompt, signal, onProgress: (p) => task.setStatus(progressText(p))
    }));
  } catch {
    return null;
  }
  if (!asset) return undefined;
  const id = app.saveAsset(asset);
  linkAsset(project, assetId, 'video', id);
  app.saveProject();
  return id;
}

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
 *   set(...).beat: the scene state (core/scene-beats.js) the picture opens in; without it, none.
 * @returns {{ el: HTMLElement, set(next: { assetId?: string|null, src?: string|null, preset?: string|object, hint?: string, beat?: object }): Promise<void>,
 *   beat(b: { shots?: Array<{ kind: string, strength: number }>, state?: object }): void,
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
  let beatState = {};
  const beatTimers = new Set();
  const presetFor = (p, text) => resolvePreset(beatPreset(resolvePreset(p || pickLivingPreset(text || '')), beatState));
  let lastP, lastText;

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

  let depthUrl = null; // "Sharper depth": the picture's linked depth map (0.3.0)
  const show = (url, p, text) => {
    current = url || '';
    lastP = p; lastText = text;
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
        live.setSource(url, { depth: depthUrl });
        live.setPreset(presetFor(p, text));
      } else {
        live = createLivingImage(el, { src: url, depthSrc: depthUrl, preset: presetFor(p, text), interactive, fit, reduceMotion: !!app.settings.ui.reduceMotion });
      }
      live.setDark(beatDark(beatState));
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
    let depth = null;
    if (!url && next.assetId) {
      el.dataset.state = current ? el.dataset.state : 'loading';
      url = await app.asset(next.assetId);
      const proj = app.project && typeof app.project.peek === 'function' ? app.project.peek() : null;
      const depthId = proj ? linkedAsset(proj, next.assetId, 'depth') : null;
      depth = depthId ? (await app.asset(depthId)) || null : null;
    }
    if (mine !== token) return;
    depthUrl = depth;
    beatState = next.beat && typeof next.beat === 'object' ? next.beat : {};
    show(url, next.preset, next.hint);
  };

  set({ assetId, src, preset, hint });

  /** Scene beats: a new scene state (eased in) and one-shots, one after another. */
  const beat = ({ shots = [], state } = {}) => {
    if (state && typeof state === 'object') {
      beatState = state;
      if (live) { live.setPreset(presetFor(lastP, lastText)); live.setDark(beatDark(beatState)); }
    }
    shots.forEach((sh, i) => {
      const fire = () => { beatTimers.delete(t); if (live) live.shot(sh.kind, sh.strength); };
      const t = setTimeout(fire, i * BEAT_GAP_MS);
      beatTimers.add(t);
    });
  };
  const off = app.on('settings:changed', () => {
    if (!current) return;
    if (live) live.setReduceMotion(!!app.settings.ui.reduceMotion);
    if (!!live !== wantsLiving()) show(current, preset, hint);
  });

  return {
    el,
    set,
    beat,
    snapshot: () => (live ? live.snapshot() : current || null),
    pause: () => live && live.pause(),
    resume: () => live && live.resume(),
    destroy: () => {
      token++;
      off();
      for (const t of beatTimers) clearTimeout(t);
      beatTimers.clear();
      clear();
    }
  };
}

/**
 * "What they wear" menu for a play session or a visual novel scene: every character in `cast`
 * with their outfits (and "Nothing on"); the pick is stored in `container.outfits[charId]` and
 * every picture of that scene paints them in it. '' = the usual clothes.
 * @param {HTMLElement} anchor
 * @param {object[]} cast character entries
 * @param {object} container session or VN scene (gets `outfits`)
 * @param {() => void} onChange
 */
export function outfitMenu(anchor, cast, container, onChange) {
  if (!container.outfits || typeof container.outfits !== 'object') container.outfits = {};
  const items = [];
  for (const c of cast.filter(Boolean)) {
    const look = lookOf(c);
    const now = currentOutfit(container, c.id) || look.defaultOutfitId;
    const choices = [...look.outfits, LOOK_NONE_OUTFIT];
    for (const o of choices) {
      items.push({
        label: `${c.name}: ${o.name}`, icon: 'user', checked: now === o.id,
        onClick: () => {
          if (o.id === look.defaultOutfitId) delete container.outfits[c.id];
          else container.outfits[c.id] = o.id;
          onChange();
        }
      });
    }
  }
  if (!items.length) return null;
  return Menu(anchor, items, { label: 'What they wear' });
}

/**
 * A picture with its living frames (`livingFramesFor`): blinks every few seconds and, while
 * `talk(true)`, moves its mouth. Since 0.3.0 a thin wrapper over the talking portrait
 * (ui/talking.js): the frames blend in only where they differ from the picture, and a picture
 * without frames still blinks and talks when its face is found or marked. Reduced motion: still.
 * @param {object} app
 * @param {{ base: string, blink?: string|null, talk?: string|null, fit?: 'cover'|'contain', label?: string, class?: string,
 *   entry?: object|null }} opts asset ids
 * @returns {{ el: HTMLElement, talk(on: boolean): void, setLevel(v: number): void, pulse(text: string): void,
 *   portrait: object, destroy(): void }}
 */
export function FramePlayer(app, { base, blink = null, talk = null, fit = 'contain', label = '', class: cls = '', entry = null } = {}) {
  const portrait = talkingPortrait(app, entry, {
    assetId: base, frames: { blink, talk }, fit, label: label || 'Living picture', class: ['media-frames', cls].filter(Boolean).join(' ')
  });
  return {
    el: portrait.el,
    portrait,
    talk: (on) => portrait.setSpeaking(!!on),
    setLevel: (v) => portrait.setLevel(v),
    pulse: (text) => portrait.pulse(text),
    destroy: () => portrait.destroy()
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

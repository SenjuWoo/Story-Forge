// Pictures on a codex sheet: the portrait (paint, upload, choose from the gallery, drop, remove)
// and a character's expression sheet (visual novel sprites: paint one, paint every missing one
// as one stoppable run, upload, clear; painted from the portrait when there is one). Every picture
// goes through media.js.

import { h, signal, Button, IconButton, Modal, Meter, pickFile, toast, icon, confirmDialog } from './kit.js';
import { makeImage, importImage, LivingFrame } from './media.js';
import { characterImageRequest, expressionImageRequest, locationImageRequest, ruleSceneRequest } from '../core/images.js';
import { EXPRESSIONS } from '../data/index.js';
import { missingExpressions, initials } from './codex-data.js';
import { nowIso } from '../core/util.js';

/**
 * The image request for an entry's main picture: portrait (character), background (location),
 * or a rule-built scene from the name and summary (faction, item, lore).
 * @param {object} app
 * @param {object} project
 * @param {object} entry
 * @returns {object}
 */
export function pictureRequest(app, project, entry) {
  if (entry.type === 'character') return characterImageRequest(project, app.presets, entry, { frame: 'portrait' });
  if (entry.type === 'location') return locationImageRequest(project, app.presets, entry);
  const text = [entry.name, entry.summary || (entry.fields && entry.fields.description) || entry.body].filter(Boolean).join('. ');
  return ruleSceneRequest(project, app.presets, { text });
}

/** Let the user pick one picture file. Resolves the File or null. */
async function pickPicture() {
  const [file] = await pickFile({ accept: 'image/*' });
  return file || null;
}

/**
 * Choose a picture from the project's gallery. Resolves the asset id, or null.
 * @param {object} app
 * @param {object} project
 * @param {{ title?: string }} [opts]
 * @returns {Promise<string|null>}
 */
export function chooseFromGallery(app, project, { title = 'Choose from the gallery' } = {}) {
  return new Promise((resolve) => {
    const frames = [];
    let picked = null;
    const items = (project.gallery || []).filter((g) => g && g.assetId);
    const body = items.length
      ? h('div.cx-gallery-grid', null, items.map((g) => {
        const f = LivingFrame(app, { assetId: g.assetId, living: false, interactive: false, ratio: '1', label: g.caption || 'Picture' });
        frames.push(f);
        return h('button.cx-gallery-pick', { type: 'button', title: g.caption || g.prompt || 'Picture', onClick: () => { picked = g.assetId; modal.close(); } },
          f.el, h('span.cx-gallery-cap', null, g.caption || ''));
      }))
      : h('p.cx-sub', null, 'This story has no pictures yet. Paint one or upload one first.');
    const modal = Modal({
      title, body, size: 'lg', class: 'cx-gallery-modal',
      onClose: () => { frames.forEach((f) => f.destroy()); resolve(picked); }
    });
  });
}

/**
 * The portrait panel of a sheet.
 * @param {object} app
 * @param {{ project: object, entry: object, draft?: boolean, onChange: () => void }} opts
 * @returns {{ el: HTMLElement, set(assetId: string|null): void, paint(): Promise<string|null|undefined>, destroy(): void }}
 */
export function PortraitBlock(app, { project, entry, draft = false, onChange }) {
  const wide = entry.type === 'location';
  const has = signal(!!entry.imageAssetId);
  const frame = LivingFrame(app, {
    assetId: entry.imageAssetId, ratio: wide ? '16 / 9' : '3 / 4', fit: 'cover',
    hint: (entry.fields && entry.fields.visual) || '', label: `Picture of ${entry.name || 'this entry'}`,
    preset: entry.type === 'character' ? 'portrait' : undefined
  });
  const set = (id) => {
    entry.imageAssetId = id || null;
    entry.updatedAt = nowIso();
    has.set(!!id);
    frame.set({ assetId: id || null, hint: (entry.fields && entry.fields.visual) || '' });
    onChange();
  };
  const link = () => ({ type: entry.type, id: entry.id });
  const paint = async () => {
    const id = await makeImage(app, pictureRequest(app, project, entry), {
      label: `Painting ${entry.name || 'a picture'}`, caption: entry.name, link: link(), project
    });
    if (id) set(id);
    return id;
  };
  const upload = async (file) => {
    const f = file || await pickPicture();
    if (!f) return;
    try {
      const r = await importImage(app, f, { caption: entry.name, link: link(), project });
      set(r.id);
    } catch (err) {
      app.showError(err);
    }
  };
  const choose = async () => {
    const id = await chooseFromGallery(app, project, { title: `Picture for ${entry.name || 'this entry'}` });
    if (id) set(id);
  };
  const remove = async () => {
    if (await confirmDialog({ title: 'Remove this picture?', body: 'It stays in the gallery.', confirmLabel: 'Remove' })) set(null);
  };

  const empty = h('div.cx-portrait-empty', { 'aria-hidden': 'true' },
    h('span.cx-portrait-initials', null, initials(entry.name)),
    h('span.cx-portrait-hint', null, draft ? '' : 'Paint, upload or drop a picture'));
  const box = h('div.cx-portrait', {
    class: () => ({ 'is-empty': !has.get(), 'cx-portrait--wide': wide }),
    onDragover: (e) => { if (!draft && [...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); box.classList.add('is-drop'); } },
    onDragleave: () => box.classList.remove('is-drop'),
    onDrop: (e) => {
      box.classList.remove('is-drop');
      const f = [...(e.dataTransfer?.files || [])].find((x) => /^image\//.test(x.type));
      if (draft || !f) return;
      e.preventDefault();
      upload(f);
    }
  }, frame.el, () => (has.get() ? null : empty));

  const actions = draft ? null : h('div.cx-portrait-actions', null,
    Button({ label: entry.type === 'character' ? 'Paint portrait' : 'Paint', icon: 'wand', size: 'sm', variant: 'primary', class: 'cx-paint', onClick: paint }),
    IconButton({ icon: 'upload', title: 'Upload a picture', size: 'sm', variant: 'ghost', onClick: () => upload() }),
    IconButton({ icon: 'image', title: 'Choose from the gallery', size: 'sm', variant: 'ghost', onClick: choose }),
    IconButton({ icon: 'trash', title: 'Remove the picture', size: 'sm', variant: 'ghost', tipPos: 'left', disabled: () => !has.get(), onClick: remove }));

  return {
    el: h('div.cx-portrait-wrap', null, box, actions),
    set,
    paint,
    destroy: () => frame.destroy()
  };
}

/**
 * A character's expression sheet: one tile per EXPRESSIONS id with its sprite.
 * @param {object} app
 * @param {{ project: object, entry: object, onChange: () => void }} opts
 * @returns {{ el: HTMLElement, paintMissing(): Promise<number>, destroy(): void }}
 */
export function ExpressionSheet(app, { project, entry, onChange }) {
  const frames = new Map();
  const tick = signal(0);
  const running = signal(false);
  const progress = signal({ done: 0, total: 0, label: '' });
  let cancelled = false;
  const sprites = () => {
    if (!entry.fields.expressions || typeof entry.fields.expressions !== 'object') entry.fields.expressions = {};
    return entry.fields.expressions;
  };
  const setSprite = (id, assetId) => {
    if (assetId) sprites()[id] = assetId;
    else delete sprites()[id];
    entry.updatedAt = nowIso();
    const f = frames.get(id);
    if (f) f.set({ assetId: assetId || null });
    tick.update((n) => n + 1);
    onChange();
  };
  const link = () => ({ type: 'character', id: entry.id });
  // The portrait is the look reference: each sprite is painted from it (image to image, same seed,
  // same visual tags) so face, hair and clothes hold. Without a portrait it is painted fresh.
  const paintOne = async (ex, label) => {
    const req = expressionImageRequest(project, app.presets, entry, ex.id);
    const id = await makeImage(app, req, { label: label || `Painting ${entry.name}: ${ex.name}`, caption: `${entry.name} - ${ex.name}`, link: link(), project });
    if (id) setSprite(ex.id, id);
    return id;
  };
  const upload = async (ex) => {
    const f = await pickPicture();
    if (!f) return;
    try {
      const r = await importImage(app, f, { caption: `${entry.name} - ${ex.name}`, link: link(), project });
      setSprite(ex.id, r.id);
    } catch (err) {
      app.showError(err);
    }
  };
  const paintMissing = async () => {
    const todo = missingExpressions(entry, EXPRESSIONS.map((x) => x.id)).map((id) => EXPRESSIONS.find((x) => x.id === id));
    if (!todo.length) { toast('Every expression already has a sprite.', { tone: 'ok' }); return 0; }
    cancelled = false;
    running.set(true);
    let done = 0;
    try {
      for (const ex of todo) {
        if (cancelled) break;
        progress.set({ done, total: todo.length, label: ex.name });
        const id = await paintOne(ex, `Painting sprites: ${ex.name} (${done + 1} of ${todo.length})`);
        // Stopped (undefined) or failed (null, already explained once): end the run here.
        if (!id) break;
        done++;
      }
    } finally {
      running.set(false);
      progress.set({ done, total: todo.length, label: '' });
    }
    if (done && done === todo.length) toast(`Painted ${done} sprite${done === 1 ? '' : 's'} for ${entry.name}.`, { tone: 'ok' });
    return done;
  };
  const stop = () => { cancelled = true; app.stopTask(); };

  const tile = (ex) => {
    const f = LivingFrame(app, { assetId: sprites()[ex.id] || null, living: false, interactive: false, ratio: '3 / 4', label: `${entry.name}: ${ex.name}` });
    frames.set(ex.id, f);
    return h('figure.cx-sprite', { dataset: { expression: ex.id }, class: () => (tick.get(), { 'is-empty': !sprites()[ex.id] }) },
      h('div.cx-sprite-media', null, f.el, () => (tick.get(), sprites()[ex.id] ? null : h('span.cx-sprite-empty', { 'aria-hidden': 'true' }, icon('user', { size: 26 })))),
      h('figcaption.cx-sprite-cap', null,
        h('span.cx-sprite-name', null, ex.name),
        h('span.cx-sprite-tools', null,
          IconButton({ icon: 'wand', title: `Paint ${ex.name}`, size: 'sm', disabled: running, onClick: () => paintOne(ex) }),
          IconButton({ icon: 'upload', title: `Upload ${ex.name}`, size: 'sm', onClick: () => upload(ex) }),
          IconButton({ icon: 'x', title: `Clear ${ex.name}`, size: 'sm', tipPos: 'left', disabled: () => (tick.get(), !sprites()[ex.id]), onClick: () => setSprite(ex.id, null) }))));
  };

  const missingCount = () => (tick.get(), missingExpressions(entry, EXPRESSIONS.map((x) => x.id)).length);
  const el = h('div.cx-sprites', null,
    h('div.cx-sprites-bar', null,
      h('p.cx-sub', null, () => {
        const n = missingCount();
        const ref = entry.imageAssetId ? ' Sprites are painted from the portrait, so they keep its look.' : ' Paint the portrait first and every sprite keeps its look.';
        return (n ? `${EXPRESSIONS.length - n} of ${EXPRESSIONS.length} painted. The visual novel falls back to neutral, then the portrait.` : 'Every expression is painted.') + ref;
      }),
      h('div.cx-sprites-actions', null,
        () => (running.get()
          ? h('div.cx-sprites-run', null,
            Meter({ value: progress.get().done, max: Math.max(1, progress.get().total), label: progress.get().label ? `Painting ${progress.get().label}` : 'Sprites', format: (v, m) => `${v} / ${m}` }),
            Button({ label: 'Stop', icon: 'stop', size: 'sm', variant: 'ghost', class: 'cx-sprites-stop', onClick: stop }))
          : Button({
            label: () => `Paint missing (${missingCount()})`, icon: 'sparkles', size: 'sm', variant: 'ghost', class: 'cx-sprites-all',
            disabled: () => missingCount() === 0, onClick: () => { paintMissing(); }
          })))),
    h('div.cx-sprite-grid', null, EXPRESSIONS.map(tile)));
  return {
    el,
    paintMissing,
    destroy: () => { for (const f of frames.values()) f.destroy(); frames.clear(); }
  };
}

/**
 * A placeholder portrait painted on a canvas (screenshot mode only, and tests): a dark gradient
 * with a soft figure and the initials. Returns a PNG data URL.
 * @param {string} name
 * @param {{ hue?: number, width?: number, height?: number, mood?: number }} [opts]
 * @returns {string}
 */
export function placeholderPortrait(name, { hue = 24, width = 384, height = 512, mood = 0 } = {}) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, `hsl(${hue} 38% 16%)`);
  bg.addColorStop(1, `hsl(${(hue + 40) % 360} 30% 5%)`);
  g.fillStyle = bg;
  g.fillRect(0, 0, width, height);
  const glow = g.createRadialGradient(width * 0.5, height * 0.38, 10, width * 0.5, height * 0.4, width * 0.7);
  glow.addColorStop(0, `hsla(${hue} 80% 60% / .35)`);
  glow.addColorStop(1, 'hsla(0 0% 0% / 0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, width, height);
  g.fillStyle = `hsl(${hue} 22% ${10 + mood * 2}%)`;
  g.beginPath();
  g.ellipse(width * 0.5, height * 0.36, width * 0.17, width * 0.21, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(width * 0.5, height * 0.98, width * 0.42, height * 0.36, 0, Math.PI, 0);
  g.fill();
  g.fillStyle = `hsla(${hue} 60% 80% / .55)`;
  g.font = `italic ${Math.round(width * 0.16)}px Georgia, serif`;
  g.textAlign = 'center';
  g.fillText(initials(name), width * 0.5, height * 0.4);
  return c.toDataURL('image/png');
}

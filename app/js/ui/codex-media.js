// Pictures on a codex sheet: the portrait (paint, upload, choose from the gallery, drop, remove)
// and a character's expression sheet (visual novel sprites: paint one, paint every missing one
// as one stoppable run, upload, clear; painted from the portrait when there is one). Look lock
// (0.3.0): the "Keeping the look" editor (identity, outfits, negative, LoRAs, trigger words,
// reference sheet), blink and talk frames, the look score of each sprite with Repaint, and a
// place's times of day and weather. Every picture goes through media.js.

import { h, signal, Button, IconButton, Modal, Meter, pickFile, toast, icon, confirmDialog, Field, TextInput, TextArea, Select } from './kit.js';
import { makeImage, importImage, LivingFrame, makeLivingFrames, assetDoc } from './media.js';
import {
  characterImageRequest, expressionImageRequest, locationImageRequest, ruleSceneRequest, lookOf, setLook, setReference,
  referenceSheetRequests, livingFramesFor, placeVariantRequest, setPlaceVariant, listImageLoras, imageCaps
} from '../core/images.js';
import { EXPRESSIONS, REFERENCE_VIEWS, PLACE_VARIANTS, LOOK_NONE_OUTFIT } from '../data/index.js';
import { missingExpressions, initials } from './codex-data.js';
import { nowIso, uid } from '../core/util.js';
import { markFace } from './living-marks.js';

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

  // Look lock: the look editor and living frames for characters, times and weather for places.
  const framesTick = signal(0);
  const hasFrames = () => (framesTick.get(), has.get(), !!(entry.imageAssetId && livingFramesFor(project, entry.imageAssetId).blink));
  const makeFrames = async () => {
    const out = await makeLivingFrames(app, project, entry, { assetId: entry.imageAssetId });
    if (out) {
      framesTick.update((n) => n + 1);
      toast(`${entry.name || 'The portrait'} can blink and talk now. See it in the gallery viewer.`, { tone: 'ok' });
    }
  };
  let lookMore = null;
  if (!draft && entry.type === 'character') {
    lookMore = h('div.cx-look-actions', null,
      Button({ label: 'Keeping the look', icon: 'lock', size: 'sm', variant: 'ghost', class: 'cx-look-open', onClick: () => openLookEditor(app, { project, entry, onChange }) }),
      Button({
        label: () => (hasFrames() ? 'Blinks and talks: paint again' : 'Make it able to blink and talk'), icon: 'eye', size: 'sm', variant: 'ghost', class: 'cx-frames',
        disabled: () => !has.get(), title: 'Paints the portrait with closed eyes and with an open mouth, from the portrait itself', onClick: makeFrames
      }),
      // 0.3.0: show where the eyes and mouth are, so any portrait blinks and talks (ui/living-marks.js).
      Button({
        label: 'Mark the face', icon: 'user', size: 'sm', variant: 'ghost', class: 'cx-mark', disabled: () => !has.get(),
        title: 'Show where the eyes and the mouth are, so the portrait blinks and talks', onClick: () => markFace(app, { assetId: entry.imageAssetId, project, entry })
      }));
  } else if (!draft && entry.type === 'location') {
    lookMore = h('div.cx-look-actions', null,
      Button({ label: 'Times and weather', icon: 'sun', size: 'sm', variant: 'ghost', class: 'cx-variants-open', disabled: () => !has.get(), title: 'Dawn, day, dusk, night, rain and snow, painted from this picture', onClick: () => openPlaceVariants(app, { project, entry, onChange }) }));
  }

  return {
    el: h('div.cx-portrait-wrap', null, box, actions, lookMore),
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

  // The look check score of each sprite (asset.meta.look), read from the stored record.
  const looks = new Map();
  const lookOfSprite = (exId) => {
    const id = sprites()[exId];
    if (!id) return null;
    if (!looks.has(id)) {
      looks.set(id, null);
      assetDoc(app, id).then((doc) => {
        looks.set(id, (doc && doc.meta && doc.meta.look) || null);
        tick.update((n) => n + 1);
      });
    }
    return looks.get(id);
  };
  const lookBadge = (ex) => {
    const l = lookOfSprite(ex.id);
    if (!l || !Number.isFinite(Number(l.score))) return null;
    return h('span.cx-sprite-look', { class: { 'is-low': !l.passed }, title: `Look check: ${Math.round(l.score * 100)}% like the portrait${l.passed ? '' : ', below the bar'}` },
      `${Math.round(l.score * 100)}%`);
  };

  const tile = (ex) => {
    const f = LivingFrame(app, { assetId: sprites()[ex.id] || null, living: false, interactive: false, ratio: '3 / 4', label: `${entry.name}: ${ex.name}` });
    frames.set(ex.id, f);
    return h('figure.cx-sprite', { dataset: { expression: ex.id }, class: () => (tick.get(), { 'is-empty': !sprites()[ex.id] }) },
      h('div.cx-sprite-media', null, f.el, () => (tick.get(), sprites()[ex.id] ? lookBadge(ex) : h('span.cx-sprite-empty', { 'aria-hidden': 'true' }, icon('user', { size: 26 })))),
      h('figcaption.cx-sprite-cap', null,
        h('span.cx-sprite-name', null, ex.name),
        h('span.cx-sprite-tools', null,
          () => (tick.get(), (lookOfSprite(ex.id) && !lookOfSprite(ex.id).passed)
            ? IconButton({ icon: 'refresh', title: `Repaint ${ex.name} to match the portrait`, size: 'sm', class: 'cx-sprite-repaint', disabled: running, onClick: () => paintOne(ex) })
            : IconButton({ icon: 'wand', title: `Paint ${ex.name}`, size: 'sm', disabled: running, onClick: () => paintOne(ex) })),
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

/** Keep the sheet's "Visual tags" box in step after the look editor composed a new line. */
function syncVisualField(entry) {
  if (typeof document === 'undefined') return;
  for (const el of document.querySelectorAll('.cx-sheet:not(.is-draft) [data-field="fields.visual"]')) {
    if (typeof el.setValue === 'function' && el.getValue() !== entry.fields.visual) el.setValue(entry.fields.visual);
  }
}

/**
 * "Keeping the look": who the character is in every picture (identity), what they can wear
 * (outfits, one of them the usual clothes), what must never appear (negative), their LoRAs and
 * trigger words, and the reference sheet. Saved as `fields.look`; `fields.visual` is composed from
 * identity + the usual clothes, so everything that reads the visual line keeps working.
 * @param {object} app
 * @param {{ project: object, entry: object, onChange?: () => void }} opts
 * @returns {{ close(): void }}
 */
export function openLookEditor(app, { project, entry, onChange = () => {} }) {
  const cur = lookOf(entry);
  const draft = {
    identity: cur.identity, outfits: cur.outfits.map((o) => ({ ...o })), defaultOutfitId: cur.defaultOutfitId,
    negative: cur.negative, loras: cur.loras.map((l) => ({ ...l })), triggerWords: cur.triggerWords
  };
  const tick = signal(0);
  const refresh = () => tick.update((n) => n + 1);
  let dirty = false;
  const commit = () => {
    dirty = false;
    setLook(entry, draft);
    syncVisualField(entry);
    onChange();
  };
  const edit = () => { dirty = true; };
  const frames = [];
  const providerId = (app.settings.roles && app.settings.roles.image && app.settings.roles.image.providerId) || 'pollinations';

  // ----- outfits
  const outfitRow = (o) => h('div.cx-outfit', { dataset: { outfit: o.id } },
    TextInput({ value: o.name, size: 'sm', ariaLabel: 'Outfit name', placeholder: 'Outfit name', onInput: (v) => { o.name = v; edit(); }, onChange: commit }),
    TextArea({ value: o.tags, rows: 1, maxRows: 4, autosize: true, mono: true, ariaLabel: `Tags of ${o.name || 'this outfit'}`, placeholder: 'black evening dress, pearl necklace', onInput: (v) => { o.tags = v; edit(); }, onChange: commit }),
    IconButton({
      icon: 'star', title: draft.defaultOutfitId === o.id ? 'The usual clothes' : 'Make these the usual clothes', size: 'sm', active: draft.defaultOutfitId === o.id,
      onClick: () => { draft.defaultOutfitId = o.id; commit(); refresh(); }
    }),
    IconButton({
      icon: 'trash', title: 'Remove this outfit', size: 'sm', tipPos: 'left', disabled: draft.outfits.length < 2,
      onClick: () => {
        draft.outfits = draft.outfits.filter((x) => x !== o);
        if (draft.defaultOutfitId === o.id) draft.defaultOutfitId = draft.outfits[0].id;
        commit();
        refresh();
      }
    }));
  const addOutfit = () => {
    draft.outfits.push({ id: uid('of_'), name: `Outfit ${draft.outfits.length + 1}`, tags: '', note: '' });
    commit();
    refresh();
  };

  // ----- LoRAs
  const loraList = signal(null); // null: not asked; [] or list after "From the server"
  const loraRow = (l) => h('div.cx-lora', null,
    TextInput({ value: l.name, size: 'sm', mono: true, ariaLabel: 'LoRA file', placeholder: 'Characters/name.safetensors', onInput: (v) => { l.name = v; edit(); }, onChange: commit }),
    TextInput({ value: String(l.weight), type: 'number', size: 'sm', ariaLabel: 'LoRA weight', class: 'cx-lora-weight', onInput: (v) => { l.weight = Number(v); edit(); }, onChange: commit }),
    IconButton({ icon: 'trash', title: 'Remove this LoRA', size: 'sm', tipPos: 'left', onClick: () => { draft.loras = draft.loras.filter((x) => x !== l); commit(); refresh(); } }));
  const addLora = (name = '') => {
    if (name && draft.loras.some((l) => l.name === name)) return;
    draft.loras.push({ name, weight: 0.8 });
    if (name) commit();
    refresh();
  };
  const fetchLoras = async () => {
    try {
      loraList.set(await listImageLoras(app.ctx, providerId, { refresh: true }));
    } catch (err) {
      loraList.set([]);
      toast(`Could not list LoRAs: ${(err && err.message) || err}`, { tone: 'warn' });
    }
  };

  // ----- reference sheet
  const refs = () => lookOf(entry).references;
  const paintView = async (view) => {
    if (dirty) commit();
    const [{ request, waits }] = referenceSheetRequests(project, app.presets, entry, { views: [view.id] });
    if (waits) {
      toast('Paint the portrait (or the front view) first: this view is painted from it.', { tone: 'info' });
      return null;
    }
    const id = await makeImage(app, request, { label: `Painting ${entry.name || 'the character'}: ${view.name.toLowerCase()} view`, caption: `${entry.name} - ${view.name}`, link: { type: 'character', id: entry.id }, project });
    if (id) {
      setReference(entry, view.id, id);
      onChange();
      refresh();
    }
    return id;
  };
  const paintSheet = async () => {
    for (const view of REFERENCE_VIEWS) {
      if (refs()[view.id]) continue;
      const id = await paintView(view);
      if (!id) break;
    }
  };
  const viewTile = (view) => {
    const f = LivingFrame(app, { assetId: refs()[view.id] || null, living: false, interactive: false, ratio: view.frame === 'sprite' ? '2 / 3' : '3 / 4', label: `${entry.name}: ${view.name}` });
    frames.push(f);
    return h('figure.cx-ref', { dataset: { view: view.id } },
      h('div.cx-sprite-media', null, f.el),
      h('figcaption.cx-sprite-cap', null,
        h('span.cx-sprite-name', null, view.name),
        h('span.cx-sprite-tools', null,
          IconButton({ icon: 'wand', title: `Paint the ${view.name.toLowerCase()} view`, size: 'sm', onClick: () => paintView(view) }),
          refs()[view.id] ? IconButton({ icon: 'x', title: 'Forget this view', size: 'sm', tipPos: 'left', onClick: () => { setReference(entry, view.id, null); onChange(); refresh(); } }) : null)));
  };

  const body = h('div.cx-look', null,
    h('p.cx-sub', null, 'Local models drift from picture to picture. What you set here goes into every portrait, sprite, scene and panel of this character: identity tags are leaned on, their opposites and your never-list go into the negative, LoRAs and trigger words are added where the image source takes them.'),
    Field({ label: 'Identity', hint: 'Never changes: body, face, hair, eyes, skin, marks. One tag per comma.' }, TextArea({
      value: draft.identity, rows: 2, maxRows: 6, autosize: true, mono: true, ariaLabel: 'Identity tags', placeholder: '1girl, adult woman, dark auburn hair, grey eyes, freckles',
      onInput: (v) => { draft.identity = v; edit(); }, onChange: commit
    })),
    h('div.cx-look-sec', null,
      h('div.cx-look-head', null, h('span.cx-h', null, 'Outfits'), h('span.cx-sub', null, `The star marks the usual clothes. "${LOOK_NONE_OUTFIT.name}" is always there too.`)),
      () => (tick.get(), h('div.cx-outfits', null, draft.outfits.map(outfitRow))),
      Button({ label: 'Add an outfit', icon: 'plus', size: 'sm', variant: 'quiet', class: 'cx-outfit-add', onClick: addOutfit })),
    Field({ label: 'Never in a picture of them', hint: 'Added to the negative prompt of their pictures only.' }, TextInput({
      value: draft.negative, mono: true, ariaLabel: 'Negative tags', placeholder: 'glasses, beard', onInput: (v) => { draft.negative = v; edit(); }, onChange: commit
    })),
    h('div.cx-look-sec', null,
      h('div.cx-look-head', null, h('span.cx-h', null, 'LoRAs'),
        h('span.cx-sub', null, imageCaps(providerId).lora ? 'Loaded with every picture of this character (SwarmUI and Automatic1111 in the prompt, ComfyUI as LoraLoader nodes).' : 'The current image source cannot load LoRAs; they are kept for when you switch to a local server.')),
      () => (tick.get(), h('div.cx-loras', null, draft.loras.map(loraRow))),
      h('div.cx-row-actions', null,
        Button({ label: 'Add a LoRA', icon: 'plus', size: 'sm', variant: 'quiet', onClick: () => addLora('') }),
        imageCaps(providerId).lora ? Button({ label: 'From the server', icon: 'list', size: 'sm', variant: 'quiet', class: 'cx-lora-fetch', onClick: fetchLoras }) : null,
        () => {
          const list = loraList.get();
          if (!list) return null;
          if (!list.length) return h('span.cx-sub', null, 'The server lists no LoRAs.');
          return Select({ value: '', size: 'sm', ariaLabel: 'Pick a LoRA', options: [{ value: '', label: `Pick one of ${list.length}` }, ...list.map((l) => ({ value: l.id, label: l.name, hint: l.hint || '' }))], onChange: (v) => { if (v) addLora(v); } });
        }),
      Field({ label: 'Trigger words', hint: 'Words the LoRA was trained on. They go first in the prompt.' }, TextInput({
        value: draft.triggerWords, mono: true, ariaLabel: 'Trigger words', placeholder: 'islachar', onInput: (v) => { draft.triggerWords = v; edit(); }, onChange: commit
      }))),
    h('div.cx-look-sec', null,
      h('div.cx-look-head', null, h('span.cx-h', null, 'Reference sheet'),
        h('span.cx-sub', null, 'Front, three-quarter and profile are painted from the portrait; full body and back fresh with the same seed. Full-body scenes and panels start from the full-body view.')),
      () => (tick.get(), frames.splice(0).forEach((f) => f.destroy()), h('div.cx-ref-grid', null, REFERENCE_VIEWS.map(viewTile))),
      Button({ label: 'Paint the missing views', icon: 'sparkles', size: 'sm', variant: 'ghost', class: 'cx-ref-all', onClick: paintSheet })));

  const modal = Modal({
    title: `Keeping ${entry.name || 'the character'}'s look`, body, size: 'lg', class: 'cx-look-modal',
    actions: [Button({ label: 'Done', variant: 'primary', onClick: () => modal.close() })],
    onClose: () => { if (dirty) commit(); frames.forEach((f) => f.destroy()); }
  });
  return { close: () => modal.close() };
}

/**
 * A place's times of day and weather (PLACE_VARIANTS), each painted from the place picture with its
 * seed so it stays the same place. Stored in `fields.variants`.
 * @param {object} app
 * @param {{ project: object, entry: object, onChange?: () => void }} opts
 * @returns {{ close(): void }}
 */
export function openPlaceVariants(app, { project, entry, onChange = () => {} }) {
  const tick = signal(0);
  const frames = [];
  const variants = () => (entry.fields && entry.fields.variants) || {};
  const paint = async (v) => {
    const req = placeVariantRequest(project, app.presets, entry, v.id);
    const id = await makeImage(app, req, { label: `Painting ${entry.name}: ${v.name.toLowerCase()}`, caption: `${entry.name} - ${v.name}`, link: { type: 'location', id: entry.id }, project });
    if (id) {
      setPlaceVariant(entry, v.id, id);
      entry.updatedAt = nowIso();
      onChange();
      tick.update((n) => n + 1);
    }
    return id;
  };
  const paintAll = async () => {
    for (const v of PLACE_VARIANTS.list) {
      if (variants()[v.id]) continue;
      if (!await paint(v)) break;
    }
  };
  const tile = (v) => {
    const f = LivingFrame(app, { assetId: variants()[v.id] || null, living: false, interactive: false, ratio: '16 / 9', label: `${entry.name}: ${v.name}` });
    frames.push(f);
    return h('figure.cx-ref', { dataset: { variant: v.id } },
      h('div.cx-sprite-media', null, f.el),
      h('figcaption.cx-sprite-cap', null,
        h('span.cx-sprite-name', null, v.name),
        h('span.cx-sprite-tools', null,
          IconButton({ icon: 'wand', title: `Paint ${v.name.toLowerCase()}`, size: 'sm', onClick: () => paint(v) }),
          variants()[v.id] ? IconButton({ icon: 'x', title: 'Forget this one', size: 'sm', tipPos: 'left', onClick: () => { setPlaceVariant(entry, v.id, null); onChange(); tick.update((n) => n + 1); } }) : null)));
  };
  const body = h('div.cx-look', null,
    h('p.cx-sub', null, 'Each one is painted from the place picture with the same seed, so it stays the same place. A scene with nobody in it starts from the place picture too.'),
    () => (tick.get(), frames.splice(0).forEach((f) => f.destroy()), h('div.cx-variant-grid', null, PLACE_VARIANTS.list.map(tile))),
    Button({ label: 'Paint the missing ones', icon: 'sparkles', size: 'sm', variant: 'ghost', class: 'cx-variants-all', onClick: paintAll }));
  const modal = Modal({
    title: `${entry.name || 'The place'}: times and weather`, body, size: 'lg', class: 'cx-variants-modal',
    actions: [Button({ label: 'Done', variant: 'primary', onClick: () => modal.close() })],
    onClose: () => frames.forEach((f) => f.destroy())
  });
  return { close: () => modal.close() };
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

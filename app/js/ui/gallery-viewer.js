// Gallery viewer: one picture large as a living image with a motion preset picker and intensity,
// its prompt (copyable), how it was made (size, source, model, seed, steps, CFG, sampler, starting
// picture, time, date), an editable caption, and the actions: set as cover, same again (same seed
// and settings), variation (new seed, painted from this picture where the image source can; keeps
// the old one), download the original or a living snapshot, open what it belongs to, delete.
// Arrow keys step through the current list. Importing does nothing.

import { h, signal, Modal, Button, IconButton, TextInput, Select, Slider, Field, Badge, Menu, toast, confirmDialog, copyText, downloadBlob } from './kit.js';
import { LivingFrame, makeImage } from './media.js';
import { lifePanel } from './living-panel.js';
import {
  pickLivingPreset, dataUrlToBytes, artStyleFor, imageCaps, IMAGE_PROVIDERS, repeatImageRequest
} from '../core/images.js';
import { LOOK_REFERENCE } from '../data/index.js';
import { GALLERY_FILTERS, linkCategory, linkTarget, intensityPreset, removeGalleryItem, referencesAsset, sizeLine, extFor } from './gallery-data.js';
import { slugify } from './manga-geom.js';

const CATEGORY = Object.fromEntries(GALLERY_FILTERS.map((f) => [f.id, f.label]));
const providerName = (id) => (IMAGE_PROVIDERS.find((p) => p.id === id) || {}).name || id;
const fileName = (s) => String(s || '').split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|gguf|pt|sft)$/i, '');

/** "How it was made" rows from an asset's meta record (empty for uploads and older pictures). */
function madeWith(asset) {
  const m = (asset && asset.meta) || null;
  if (!m) return asset && Number.isFinite(Number(asset.seed)) ? [['Seed', String(asset.seed)]] : [];
  const rows = [];
  if (m.model) rows.push(['Model', fileName(m.model)]);
  if (Number.isFinite(Number(m.seed))) rows.push(['Seed', String(m.seed)]);
  const nums = [m.steps !== null && m.steps !== undefined ? `${m.steps} steps` : '', m.cfg !== null && m.cfg !== undefined ? `CFG ${m.cfg}` : ''].filter(Boolean).join(', ');
  if (nums) rows.push(['Sampling', nums]);
  const samp = [m.sampler, m.scheduler].filter(Boolean).join(' / ');
  if (samp) rows.push(['Sampler', samp]);
  if (m.init) rows.push(['Painted from', `another picture (strength ${m.strength})`]);
  else if (m.initNote) rows.push(['Painted from', 'the prompt (the image source cannot use a starting picture)']);
  // Look lock: outfit, LoRAs, face pass and the look check score.
  if (m.outfitId && m.outfitId !== 'default') rows.push(['Outfit', m.outfitId === 'none' ? 'nothing on' : m.outfitId]);
  if (Array.isArray(m.loras) && m.loras.length) rows.push(['LoRAs', m.loras.map((l) => `${fileName(l.name)} ${l.weight}`).join(', ')]);
  if (m.face) rows.push(['Face', 'sharpened in a second pass']);
  if (m.look && Number.isFinite(Number(m.look.score))) {
    const tries = Array.isArray(m.look.tries) ? m.look.tries.length : 1;
    rows.push(['Look check', `${Math.round(m.look.score * 100)}% ${m.look.passed ? 'like the portrait' : 'like the portrait (below the bar)'}${tries > 1 ? `, best of ${tries}` : ''}`]);
  }
  if (Number.isFinite(Number(m.seconds)) && m.seconds > 0) rows.push(['Took', `${m.seconds} s`]);
  return rows;
}

/** Delete an asset from the store unless another project in the library still uses it. */
async function deleteAssetIfUnused(app, project, assetId) {
  try {
    const others = (await app.listProjects()).filter((s) => s.id !== project.id);
    for (const s of others) {
      const doc = await app.store.get('projects', s.id).catch(() => null);
      if (doc && referencesAsset(doc, assetId)) return false;
    }
  } catch {
    return false; // cannot tell: keep the picture
  }
  return app.deleteAsset(assetId); // waits for a late background write, clears the cache too
}

/**
 * Open the viewer.
 * @param {object} app
 * @param {{ project: object, items: () => object[], startId: string, onChange: () => void }} opts
 *   items: the list the arrows step through (the grid's current filter), read at use time
 * @returns {{ close(): void, show(itemId: string): void }}
 */
export function openGalleryViewer(app, { project, items, startId, onChange }) {
  const cur = signal(startId);
  const rev = signal(0);
  const metas = new Map();
  const item = () => (project.gallery || []).find((it) => it.id === cur.get()) || null;
  const itemPeek = () => (project.gallery || []).find((it) => it.id === cur.peek()) || null;
  const changed = () => { app.saveProject(); onChange(); rev.update((n) => n + 1); };
  const presets = () => app.presets.list('livingPreset');

  const frame = LivingFrame(app, { fit: 'contain', interactive: true, label: 'Picture', class: 'gv-frame' });

  // Brought to life (ui/living-panel.js): 'picture' (the living image), 'frames' (the talking
  // portrait: blink and talk on any picture), 'video'. The overlay covers the living image.
  const over = h('div.gv-over');
  const charOf = (it, meta) => {
    const id = (meta.meta && meta.meta.charId) || (it.link && it.link.type === 'character' ? it.link.id : null);
    return id ? (project.codex || []).find((e) => e.id === id && e.type === 'character') || null : null;
  };
  const life = lifePanel(app, {
    project, over, item: () => itemPeek(), charOf, metaOf: (it) => metas.get(it.assetId) || {},
    refresh: () => rev.update((n) => n + 1), reapply: () => applyFrame()
  });
  const clearOver = () => life.reset();

  const presetFor = (it) => {
    const id = it.livingPresetId || pickLivingPreset(`${it.prompt || ''} ${it.caption || ''}`);
    const k = Number.isFinite(Number(it.livingIntensity)) ? Number(it.livingIntensity) : 1;
    const base = presets().find((p) => p.id === id);
    return base && k !== 1 ? intensityPreset(base, k) : id;
  };
  const applyFrame = () => {
    const it = itemPeek();
    if (it) frame.set({ assetId: it.assetId, preset: presetFor(it) });
  };

  const loadMeta = async (it) => {
    if (!it || metas.has(it.assetId)) return;
    const doc = await app.store.get('assets', it.assetId).catch(() => null);
    metas.set(it.assetId, doc || {});
    rev.update((n) => n + 1);
  };

  const step = (d) => {
    const list = items();
    const i = list.findIndex((it) => it.id === cur.peek());
    const next = list[(i + d + list.length) % list.length];
    if (next && next.id !== cur.peek()) show(next.id);
  };

  const show = (id) => {
    cur.set(id);
    clearOver();
    applyFrame();
    loadMeta(itemPeek());
  };

  const setCover = () => {
    const it = itemPeek();
    if (!it) return;
    project.coverAssetId = it.assetId;
    changed();
    toast('Set as the story cover', { tone: 'ok' });
  };

  /**
   * The request that paints this picture again from its record. Pictures made before records
   * existed fall back to their prompt and the art style's negative.
   */
  // The same model and numbers only make sense on the image source that painted it (core decides).
  const repeatRequest = (it, meta) => repeatImageRequest(meta, {
    providerId: (app.settings.roles && app.settings.roles.image && app.settings.roles.image.providerId) || 'pollinations',
    prompt: it.prompt || '', negative: artStyleFor(app.presets, project).negative || ''
  });

  const paintFrom = async (kind) => {
    const it = itemPeek();
    if (!it) return;
    const meta = metas.get(it.assetId) || {};
    const base = repeatRequest(it, meta);
    if (!base) { toast('This picture has no prompt to paint from. Paint something new instead.', { tone: 'warn' }); return; }
    const req = { ...base };
    if (kind === 'variation') {
      req.seed = Math.floor(Math.random() * 2147483646) + 1;
      const current = (app.settings.roles && app.settings.roles.image && app.settings.roles.image.providerId) || 'pollinations';
      if (imageCaps(current).img2img) req.init = { assetId: it.assetId, strength: LOOK_REFERENCE.variation };
      else delete req.init;
    }
    const id = await makeImage(app, req, { label: kind === 'variation' ? 'Painting a variation' : 'Painting it again', caption: it.caption || '', link: it.link || null, project });
    if (!id) return;
    const fresh = (project.gallery || []).find((x) => x.assetId === id);
    if (fresh) {
      if (it.livingPresetId) fresh.livingPresetId = it.livingPresetId;
      if (it.livingIntensity !== undefined) fresh.livingIntensity = it.livingIntensity;
      changed();
      show(fresh.id);
    }
  };

  const download = async (kind) => {
    const it = itemPeek();
    if (!it) return;
    const base = `${slugify(project.title)}-${slugify(it.caption || it.id).slice(0, 40)}`;
    if (kind === 'snapshot') {
      const shot = frame.snapshot();
      if (!shot || !shot.startsWith('data:image')) { toast('No snapshot available for this picture.', { tone: 'warn' }); return; }
      await downloadBlob(`${base}-living.png`, new Blob([dataUrlToBytes(shot)], { type: shot.startsWith('data:image/png') ? 'image/png' : 'image/jpeg' }));
      return;
    }
    const url = await app.asset(it.assetId);
    if (!url) { toast('That picture is missing from the library.', { tone: 'warn' }); return; }
    const mime = (/^data:([^;,]+)/.exec(url) || [])[1] || 'image/png';
    await downloadBlob(`${base}.${extFor(mime)}`, new Blob([dataUrlToBytes(url)], { type: mime }));
  };

  const remove = async () => {
    const it = itemPeek();
    if (!it) return;
    const ok = await confirmDialog({
      title: 'Delete this picture?',
      body: 'It leaves the gallery, and the cover is cleared if it was the cover. A panel, portrait or scene that uses it keeps it.',
      confirmLabel: 'Delete picture', danger: true
    });
    if (!ok) return;
    const list = items();
    const at = list.findIndex((x) => x.id === it.id);
    const { stillUsed } = removeGalleryItem(project, it.id);
    const gone = stillUsed ? false : await deleteAssetIfUnused(app, project, it.assetId);
    app.saveProject();
    onChange();
    toast(gone ? 'Picture deleted' : 'Removed from the gallery (still used in a story)', { tone: 'ok' });
    const rest = items();
    const next = rest[Math.min(Math.max(0, at), rest.length - 1)];
    if (next) show(next.id);
    else modal.close();
  };

  const side = () => {
    rev.get();
    const it = item();
    if (!it) return h('p.dim', null, 'This picture is no longer in the gallery.');
    const meta = metas.get(it.assetId) || {};
    const target = linkTarget(project, it.link);
    const isCover = project.coverAssetId === it.assetId;
    const list = items();
    const pos = list.findIndex((x) => x.id === it.id);
    const presetValue = it.livingPresetId || '';
    const auto = pickLivingPreset(`${it.prompt || ''} ${it.caption || ''}`);
    const autoName = (presets().find((p) => p.id === auto) || {}).name || auto;
    const date = meta.createdAt || it.createdAt;
    return h('div.gv-side-inner', null,
      h('div.gv-head', null,
        Badge({ label: CATEGORY[linkCategory(project, it.link)] || 'Picture', tone: 'neutral' }),
        isCover ? Badge({ label: 'Cover', tone: 'accent', icon: 'star' }) : null,
        h('span.gv-count.faint', null, pos >= 0 ? `${pos + 1} of ${list.length}` : '')),
      Field({ label: 'Caption', class: 'gv-caption' }, TextInput({
        value: it.caption || '', placeholder: 'Say what this is', ariaLabel: 'Caption',
        onInput: (v) => { it.caption = v; app.saveProject(); },
        onChange: () => onChange()
      })),
      Field({ label: 'Motion', hint: 'How the picture moves when living images are on.', class: 'gv-preset' }, Select({
        value: presetValue, size: 'sm', ariaLabel: 'Motion preset',
        options: [{ value: '', label: `Automatic (${autoName})` }, ...presets().map((p) => ({ value: p.id, label: p.name }))],
        onChange: (v) => { if (v) it.livingPresetId = v; else delete it.livingPresetId; app.saveProject(); applyFrame(); rev.update((n) => n + 1); }
      })),
      Field({ label: 'Intensity', class: 'gv-intensity' }, Slider({
        value: Number.isFinite(Number(it.livingIntensity)) ? Number(it.livingIntensity) : 1, min: 0, max: 2, step: 0.1, ariaLabel: 'Motion intensity',
        format: (v) => (v === 0 ? 'still' : `${Math.round(v * 100)}%`),
        onChange: (v) => { it.livingIntensity = v; applyFrame(); },
        onCommit: (v) => { it.livingIntensity = v; if (v === 1) delete it.livingIntensity; app.saveProject(); }
      })),
      h('div.gv-prompt', null,
        h('div.gv-prompt-head', null,
          h('span.gv-label', null, 'Prompt'),
          (it.prompt || meta.prompt) ? IconButton({ icon: 'copy', title: 'Copy the prompt', size: 'sm', tipPos: 'left', onClick: async () => { if (await copyText(it.prompt || meta.prompt)) toast('Prompt copied', { tone: 'ok', ms: 1800 }); } }) : null),
        h('p.gv-prompt-text', null, it.prompt || meta.prompt || (meta.provider === 'starter' ? 'No prompt: this picture came with the starter world.' : 'No prompt: this picture was uploaded.'))),
      h('dl.gv-meta', null,
        sizeLine(meta) ? [h('dt', null, 'Size'), h('dd', null, sizeLine(meta))] : null,
        meta.provider ? [h('dt', null, 'Source'), h('dd', null, providerName(meta.provider))] : null,
        madeWith(meta).map(([k, v]) => [h('dt', null, k), h('dd', { class: k === 'Model' ? 'gv-meta-model' : null }, v)]),
        date ? [h('dt', null, 'Made'), h('dd', null, new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))] : null),
      (meta.meta && meta.meta.negative) ? h('details.gv-negative', null, h('summary', null, 'Negative prompt'), h('p.gv-prompt-text', null, meta.meta.negative)) : null,
      life.render(it, meta),
      h('div.gv-actions', null,
        Button({ label: isCover ? 'This is the cover' : 'Set as cover', icon: 'star', variant: isCover ? 'ghost' : 'primary', size: 'sm', class: 'gv-cover', disabled: isCover, onClick: setCover }),
        Button({ label: 'Same again', icon: 'refresh', size: 'sm', class: 'gv-again', title: 'Same prompt, seed and settings. The old picture stays.', onClick: () => paintFrom('again') }),
        Button({ label: 'Variation', icon: 'sparkles', size: 'sm', class: 'gv-variation', title: 'A new seed, painted from this picture where the image source can. The old picture stays.', onClick: () => paintFrom('variation') }),
        Button({
          label: 'Download', icon: 'download', size: 'sm', class: 'gv-download',
          onClick: (e) => Menu(e.currentTarget, [
            { label: 'Original picture', icon: 'image', onClick: () => download('original') },
            { label: 'Living snapshot', icon: 'camera', hint: 'current frame', onClick: () => download('snapshot') }
          ], { label: 'Download' })
        }),
        target ? Button({ label: target.label, icon: 'external', size: 'sm', class: 'gv-open', onClick: () => { modal.close(); app.navigate(target.hash); } }) : null,
        Button({ label: 'Delete', icon: 'trash', variant: 'danger', size: 'sm', class: 'gv-delete', onClick: remove })));
  };

  over.hidden = true;
  const stage = h('div.gv-stage', null,
    frame.el,
    over,
    IconButton({ icon: 'chevron-left', title: 'Previous (Left arrow)', class: 'gv-nav gv-prev', onClick: () => step(-1) }),
    IconButton({ icon: 'chevron-right', title: 'Next (Right arrow)', tipPos: 'left', class: 'gv-nav gv-next', onClick: () => step(1) }));

  const modal = Modal({
    title: 'Picture', size: 'full', class: 'gallery-viewer',
    body: h('div.gv', null, stage, h('aside.gv-side', null, side)),
    onClose: () => { life.destroy(); frame.destroy(); onChange(); }
  });
  modal.panel.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t && (t.closest('input, textarea, select, [contenteditable="true"], [role="slider"], .sf-menu'))) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });
  show(startId);
  return { close: () => modal.close(), show };
}

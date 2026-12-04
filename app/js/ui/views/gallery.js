// Gallery: every picture of the project, newest first, in a masonry of stills that come alive on
// hover (one living image at a time), filters by what a picture belongs to, search over captions
// and prompts, upload / drop / paste, "Paint something" with frame sizes and the story's art style,
// and the viewer. Route: ?asset=<assetId> opens that picture.

import {
  h, mount as mountNodes, clear, signal, effect, Button, TextInput, TextArea, Select, Chips, Field, EmptyState, Modal, toast, pickFile, shortcut, icon
} from '../kit.js';
import { sceneImageRequest } from '../../core/images.js';
import { IMAGE_FRAMES } from '../../data/index.js';
import { makeImage, importImage, LivingFrame } from '../media.js';
import { GALLERY_FILTERS, filterGallery, galleryCounts, linkCategory } from '../gallery-data.js';
import { openGalleryViewer } from '../gallery-viewer.js';
import { livingAllowed } from '../manga-page.js';
import { shotState, paintDemoArt } from '../manga-demo.js';

const CATEGORY = Object.fromEntries(GALLERY_FILTERS.map((f) => [f.id, f.label]));
const FRAME_NAMES = { portrait: 'Portrait', sprite: 'Full figure', background: 'Background', scene: 'Scene', cover: 'Cover', panel: 'Square panel' };

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-gallery');
  const project = app.project.get();
  if (!Array.isArray(project.gallery)) project.gallery = [];
  const query = params.query || {};
  const filter = signal('all');
  const search = signal('');
  const tick = signal(0);
  const dragging = signal(false);
  const disposers = [];
  let hover = null;
  let hoverTimer = 0;
  let viewer = null;

  const refresh = () => tick.update((n) => n + 1);
  const shown = () => filterGallery(project, { filter: filter.peek(), query: search.peek() });

  // Pictures made elsewhere (makeImage from another view, an import) arrive through saves.
  let signature = '';
  const sig = () => (project.gallery || []).map((it) => `${it.id}:${it.caption || ''}`).join('|') + (project.coverAssetId || '');
  signature = sig();
  disposers.push(effect(() => {
    app.revision.get();
    const next = sig();
    if (next !== signature) { signature = next; refresh(); }
  }));

  const stopHover = () => {
    clearTimeout(hoverTimer);
    if (hover) { hover.frame.destroy(); hover.tile.classList.remove('is-living'); hover = null; }
  };
  const startHover = (tile, item) => {
    if (!livingAllowed(app) || (hover && hover.tile === tile)) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      stopHover();
      const frame = LivingFrame(app, { assetId: item.assetId, preset: item.livingPresetId || undefined, hint: `${item.prompt || ''} ${item.caption || ''}`, interactive: true, living: true, class: 'gallery-live' });
      tile.querySelector('.gallery-media').appendChild(frame.el);
      tile.classList.add('is-living');
      hover = { tile, frame };
    }, 140);
  };

  const openViewer = (itemId) => {
    stopHover();
    if (viewer) viewer.close();
    viewer = openGalleryViewer(app, { project, items: shown, startId: itemId, onChange: () => { signature = sig(); refresh(); } });
  };

  // ---- Adding pictures ----------------------------------------------------------------------
  const addFiles = async (files) => {
    const pics = [...(files || [])].filter((f) => f && /^image\//.test(f.type || ''));
    if (!pics.length) { if (files && files.length) toast('Those files are not pictures.', { tone: 'warn' }); return []; }
    const added = [];
    for (const f of pics) {
      try {
        const res = await importImage(app, f, { caption: String(f.name || '').replace(/\.[a-z0-9]+$/i, ''), link: null, project });
        added.push(res.id);
      } catch (err) {
        app.showError(err);
      }
    }
    signature = sig();
    refresh();
    if (added.length) toast(`Added ${added.length} picture${added.length > 1 ? 's' : ''}`, { tone: 'ok' });
    return added;
  };
  const upload = async () => addFiles(await pickFile({ accept: 'image/*', multiple: true }));

  const paintSomething = () => {
    let text = '';
    let frameId = 'scene';
    let styleId = project.settings.artStyleId || (app.presets.list('artStyle')[0] || {}).id;
    const frames = Object.entries(IMAGE_FRAMES).map(([id, f]) => ({ value: id, label: FRAME_NAMES[id] || id, hint: `${f.width} x ${f.height}` }));
    const paint = async () => {
      if (!text.trim()) { toast('Describe the picture first.', { tone: 'warn' }); return false; }
      const req = await sceneImageRequest(app.ctx, project, { text, artStyleId: styleId, useModel: false });
      const fr = IMAGE_FRAMES[frameId] || IMAGE_FRAMES.scene;
      const id = await makeImage(app, {
        prompt: req.prompt, negative: req.negative, width: fr.width, height: fr.height, seed: Math.floor(Math.random() * 2147483646) + 1
      }, { label: 'Painting a picture', caption: text.trim().slice(0, 90), link: null, project });
      if (!id) return undefined;
      signature = sig();
      refresh();
      const item = project.gallery.find((it) => it.assetId === id);
      if (item) openViewer(item.id);
      return undefined;
    };
    const dialog = Modal({
      title: 'Paint something', icon: 'wand', size: 'md',
      body: h('div.gallery-paint', null,
        Field({ label: 'What should it show?' }, TextArea({
          rows: 4, autosize: true, maxRows: 10, autofocus: true, placeholder: 'Maren behind the bar at closing time, lantern light, fog pressing at the windows',
          onInput: (v) => { text = v; }, onSubmit: () => { if (text.trim()) { paint(); dialog.close(); } else paint(); }
        })),
        h('div.gallery-paint-row', null,
          Field({ label: 'Size' }, Select({ value: frameId, options: frames, onChange: (v) => { frameId = v; } })),
          Field({ label: 'Art style' }, Select({ value: styleId, options: app.presets.list('artStyle').map((s) => ({ value: s.id, label: s.name })), onChange: (v) => { styleId = v; } })))),
      actions: [
        { label: 'Cancel', variant: 'quiet' },
        { label: 'Paint', icon: 'wand', variant: 'primary', kbd: 'ctrl+enter', onClick: () => { const ok = text.trim().length > 0; paint(); return ok ? undefined : false; } }
      ]
    });
  };

  // ---- Grid ---------------------------------------------------------------------------------
  const tile = (item) => {
    const cat = linkCategory(project, item.link);
    const img = h('img.gallery-img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
    const media = h('div.gallery-media', null, img);
    app.asset(item.assetId).then((url) => {
      if (url) img.src = url;
      else media.classList.add('is-missing');
    });
    img.addEventListener('load', () => { media.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`; media.classList.add('is-loaded'); });
    const node = h('li.gallery-item', {
      class: { 'is-cover': project.coverAssetId === item.assetId },
      dataset: { assetId: item.assetId, itemId: item.id, category: cat }
    },
    h('button.gallery-tile', {
      type: 'button', 'aria-label': `${item.caption || 'Picture'} (${CATEGORY[cat]})`,
      onClick: () => openViewer(item.id),
      onPointerenter: () => startHover(node, item),
      onPointerleave: () => stopHover(),
      onFocus: () => startHover(node, item),
      onBlur: () => stopHover()
    },
    media,
    h('span.gallery-tag', null, project.coverAssetId === item.assetId ? 'Cover' : CATEGORY[cat]),
    item.caption ? h('span.gallery-caption', null, item.caption) : null));
    return node;
  };

  const grid = () => {
    tick.get();
    const f = filter.get();
    const q = search.get();
    stopHover();
    if (!(project.gallery || []).length) {
      return EmptyState({
        icon: 'image', class: 'gallery-empty',
        title: 'No pictures yet',
        body: 'Paint something, or drop or paste a picture here. Portraits, scenes and manga panels you make anywhere in the story collect here too.',
        action: { label: 'Paint something', icon: 'wand', onClick: paintSomething },
        secondary: { label: 'Upload a picture', onClick: upload }
      });
    }
    const list = filterGallery(project, { filter: f, query: q });
    if (!list.length) return h('p.gallery-none.dim', null, q ? 'No picture matches that search.' : 'Nothing in this group yet.');
    return h('ul.gallery-grid', null, list.map(tile));
  };

  const chips = () => {
    tick.get();
    const counts = galleryCounts(project);
    return Chips({
      value: filter, required: true, size: 'sm', ariaLabel: 'Show',
      options: GALLERY_FILTERS.filter((g) => g.id === 'all' || counts[g.id]).map((g) => ({ value: g.id, label: `${g.label}${counts[g.id] ? ` ${counts[g.id]}` : ''}` }))
    });
  };

  const searchInput = TextInput({ value: search, type: 'search', size: 'sm', placeholder: 'Search captions and prompts', ariaLabel: 'Search pictures', class: 'gallery-search' });
  const root = h('section.gallery', {
    class: () => ({ 'is-dragging': dragging.get() }),
    onDragover: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dragging.set(true); } },
    onDragleave: (e) => { if (e.target === root || !root.contains(e.relatedTarget)) dragging.set(false); },
    onDrop: (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); dragging.set(false); addFiles([...e.dataTransfer.files]); }
  },
  h('header.gallery-head', null,
    h('div.gallery-titles', null,
      h('h1.gallery-title', null, 'Gallery', h('span.gallery-count', null, () => (tick.get(), (project.gallery || []).length ? String(project.gallery.length) : ''))),
      h('p.gallery-sub.dim', null, 'Every picture in this story. Hover one to see it move.')),
    h('div.gallery-actions', null,
      Button({ label: 'Upload', icon: 'upload', size: 'sm', class: 'gallery-upload', title: 'Or drop or paste pictures anywhere here', onClick: upload }),
      Button({ label: 'Paint something', icon: 'wand', variant: 'primary', size: 'sm', class: 'gallery-paint-btn', onClick: paintSomething }))),
  h('div.gallery-tools', { hidden: () => (tick.get(), !(project.gallery || []).length) }, () => chips(), searchInput),
  h('div.gallery-body', null, grid),
  h('div.gallery-drop', { 'aria-hidden': 'true' }, icon('upload', { size: 28 }), h('span', null, 'Drop pictures to add them to the gallery')));

  mountNodes(el, root);

  const onPaste = (e) => {
    const t = e.target;
    if (t && t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
    if (document.querySelector('.sf-scrim:not(.is-closing)')) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type || ''));
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };
  document.addEventListener('paste', onPaste);
  disposers.push(() => document.removeEventListener('paste', onPaste));
  disposers.push(shortcut('/', () => { searchInput.focus(); }, { scope: root }));
  const cmd = (id, title, run) => disposers.push(app.commands.register({ id, title, hint: 'Gallery', icon: 'image', run }));
  cmd('gallery.paint', 'Paint something for the gallery', paintSomething);
  cmd('gallery.upload', 'Upload pictures to the gallery', upload);
  cmd('gallery.search', 'Search the gallery', () => searchInput.focus());

  if (query.asset) {
    const item = (project.gallery || []).find((it) => it.assetId === query.asset);
    if (item) setTimeout(() => openViewer(item.id), 0);
    else toast('That picture is not in this gallery any more.', { tone: 'warn' });
  }

  const shot = shotState(app);
  if (shot) setTimeout(() => runShot(shot), 0);

  /** Visual QA states (offline demo only): a dozen painted pictures, optionally the viewer. */
  async function runShot(state) {
    if (state === 'empty') return;
    const chars = project.codex.filter((e) => e.type === 'character');
    const locs = project.codex.filter((e) => e.type === 'location');
    const sizes = [[512, 683], [768, 432], [600, 600], [512, 768], [800, 450], [640, 640]];
    const plan = [
      ...chars.map((c) => ({ caption: c.name, link: { type: 'character', id: c.id }, prompt: `${c.name}, portrait, ${c.fields.visual || ''}` })),
      ...locs.map((l) => ({ caption: l.name, link: { type: 'location', id: l.id }, prompt: `${l.name}, ${l.fields.visual || 'establishing shot'}` })),
      { caption: 'The door opens on the fog', link: { type: 'scene', id: 'scene-1' }, prompt: 'doorway, fog rolling in, lantern light, rain' },
      { caption: 'Panel: the stranger', link: { type: 'panel', id: 'pnl_demo' }, prompt: 'close-up, hooded stranger, harbour at night' },
      { caption: 'Cover', link: { type: 'cover', id: project.id }, prompt: 'book cover illustration, harbour town in fog' },
      { caption: 'Sketch I dropped in', link: null, prompt: '' }
    ];
    while (plan.length < 12) plan.push({ caption: `Study ${plan.length + 1}`, link: { type: 'scene', id: `s${plan.length}` }, prompt: 'moonlit glade, fireflies, dreamy' });
    for (let i = 0; i < plan.length; i++) {
      const [w, hh] = sizes[i % sizes.length];
      const res = await importImage(app, paintDemoArt(i + 11, w, hh), { caption: plan[i].caption, link: plan[i].link, project });
      const item = project.gallery.find((it) => it.assetId === res.id);
      if (item) item.prompt = plan[i].prompt;
    }
    signature = sig();
    refresh();
    if (state === 'viewer') {
      const pick = filterGallery(project).find((it) => it.prompt) || project.gallery[0];
      setTimeout(() => openViewer(pick.id), 50);
    }
  }

  return () => {
    stopHover();
    if (viewer) viewer.close();
    disposers.forEach((d) => d());
    clear(el);
  };
}

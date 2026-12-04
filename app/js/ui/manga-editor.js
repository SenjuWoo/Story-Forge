// Page script editor (a drawer): title, a visual layout picker (every MANGA_LAYOUTS entry drawn
// as a thumbnail; changing layout re-fits the panels with the engine helpers), and per panel the
// shot, visual, motion and balloons (kind, speaker, text; add, delete, reorder). Edits save as you
// type; the page behind follows. Importing does nothing.

import { h, signal, Drawer, Button, IconButton, TextInput, TextArea, Select, Field, toast } from './kit.js';
import { MANGA_LAYOUTS } from '../data/index.js';
import { fitPanels, layoutById } from '../core/manga.js';
import { newMangaPage } from '../core/schema.js';
import { uid } from '../core/util.js';
import { PAGE_W, PAGE_H, SHOTS, CAMERA_MOTIONS, BUBBLE_KINDS, panelRects, polyPath, anchorForNew } from './manga-geom.js';
import { setBubbleText } from './manga-page.js';

const SVG = 'http://www.w3.org/2000/svg';
const KIND_NAMES = { speech: 'Speech', thought: 'Thought', caption: 'Caption', sfx: 'Sound effect' };
const MOTION_NAMES = { 'zoom-in': 'Camera: slow zoom in', 'pan-left': 'Camera: pan left', 'pan-right': 'Camera: pan right', shake: 'Camera: shake', drift: 'Camera: drift' };

/**
 * Change a page's layout. Panels keep their order, art and balloons; surplus panels' balloons
 * move into the last kept panel (placed by the engine rules without moving the others) and their
 * art is dropped; missing panels are padded with a quiet establishing panel (`fitPanels`).
 * @param {object} project
 * @param {object} page
 * @param {string} layoutId
 * @returns {{ layout: object, merged: number, droppedArt: number }|null} null when nothing changed
 */
export function changeLayout(project, page, layoutId) {
  const layout = layoutById(layoutId);
  if (!layout) return null;
  const old = Array.isArray(page.panels) ? page.panels : [];
  if (layout.id === page.layout && old.length === layout.panels.length) return null;
  const n = layout.panels.length;
  const kept = old.slice(0, n);
  const surplus = old.slice(n);
  const moved = surplus.flatMap((p) => p.bubbles || []);
  const droppedArt = surplus.filter((p) => p.assetId).length;
  const last = kept[kept.length - 1];
  if (last && moved.length) {
    for (const b of moved) {
      const at = anchorForNew(last, b.kind);
      last.bubbles.push({ ...b, x: at.x, y: at.y });
    }
  }
  const fitted = fitPanels(project, layout, kept, '');
  page.panels = newMangaPage({ panels: fitted }).panels;
  page.layout = layout.id;
  return { layout, merged: moved.length, droppedArt };
}

/**
 * Small SVG thumbnail of a layout (panel outlines on a page).
 * @param {object} layout
 * @param {{ rtl?: boolean }} [opts]
 * @returns {SVGSVGElement}
 */
export function layoutThumb(layout, { rtl = false } = {}) {
  return h('svg', { class: 'manga-layout-thumb', viewBox: `0 0 ${PAGE_W} ${PAGE_H}`, 'aria-hidden': 'true', focusable: 'false' },
    h('rect', { ns: SVG, x: 0, y: 0, width: PAGE_W, height: PAGE_H, class: 'manga-layout-paper' }),
    panelRects(layout, { rtl }).map((r, i) => h('path', { ns: SVG, d: polyPath(r.poly), class: r.inset ? 'manga-layout-cell is-inset' : 'manga-layout-cell' },
      h('title', { ns: SVG }, `Panel ${i + 1}`))));
}

/**
 * Open the script editor for a page.
 * @param {object} app
 * @param {{ project: object, page: object, onChange: () => void }} opts
 * @returns {{ el: HTMLElement, close(): void }}
 */
export function openScriptEditor(app, { project, page, onChange }) {
  const rev = signal(0);
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = setTimeout(onChange, 220); };
  const edited = () => { app.saveProject(); later(); };
  const restructured = () => { app.saveProject(); clearTimeout(timer); onChange(); rev.update((n) => n + 1); };
  const rtl = !!(project.settings && project.settings.mangaRtl);

  const motionOptions = () => [
    { value: '', label: 'Automatic (from the visual)' },
    ...CAMERA_MOTIONS.filter((m) => m !== 'none').map((m) => ({ value: m, label: MOTION_NAMES[m] || m })),
    ...app.presets.list('livingPreset').map((p) => ({ value: p.id, label: `Living: ${p.name}` }))
  ];

  const layoutPicker = () => h('div.manga-layouts', { role: 'radiogroup', 'aria-label': 'Page layout' },
    MANGA_LAYOUTS.map((l) => h('button.manga-layout', {
      type: 'button', role: 'radio', 'aria-checked': String(l.id === page.layout), dataset: { layout: l.id },
      'data-tip': `${l.name}: ${l.use}`, title: null,
      onClick: () => {
        const r = changeLayout(project, page, l.id);
        if (!r) return;
        if (r.merged || r.droppedArt) {
          toast(`${r.layout.name}: ${r.merged ? `${r.merged} balloon${r.merged > 1 ? 's' : ''} moved into panel ${r.layout.panels.length}` : ''}${r.merged && r.droppedArt ? '; ' : ''}${r.droppedArt ? `art of ${r.droppedArt} panel${r.droppedArt > 1 ? 's' : ''} left out (still in the gallery)` : ''}.`);
        }
        restructured();
      }
    }, layoutThumb(l, { rtl }), h('span.manga-layout-name', null, l.name), h('span.manga-layout-count', null, String(l.panels.length)))));

  const bubbleRow = (panel, b, i) => {
    const speakerless = b.kind === 'caption' || b.kind === 'sfx';
    return h('div.manga-ed-bubble', { dataset: { bubbleId: b.id } },
      h('div.manga-ed-bubble-head', null,
        Select({
          value: b.kind, size: 'sm', ariaLabel: 'Balloon kind', options: BUBBLE_KINDS.map((k) => ({ value: k, label: KIND_NAMES[k] })),
          onChange: (v) => { b.kind = v; if (v === 'caption' || v === 'sfx') b.speaker = ''; restructured(); }
        }),
        speakerless ? h('span.manga-ed-grow') : TextInput({
          value: b.speaker || '', size: 'sm', placeholder: 'Speaker', ariaLabel: 'Speaker', class: 'manga-ed-speaker',
          onInput: (v) => { b.speaker = v; edited(); }
        }),
        IconButton({ icon: 'arrow-up', title: 'Move up', size: 'sm', disabled: i === 0, onClick: () => { panel.bubbles.splice(i - 1, 0, ...panel.bubbles.splice(i, 1)); restructured(); } }),
        IconButton({ icon: 'arrow-down', title: 'Move down', size: 'sm', disabled: i === panel.bubbles.length - 1, onClick: () => { panel.bubbles.splice(i + 1, 0, ...panel.bubbles.splice(i, 1)); restructured(); } }),
        IconButton({ icon: 'trash', title: 'Delete balloon', size: 'sm', tipPos: 'left', onClick: () => { panel.bubbles.splice(i, 1); restructured(); } })),
      TextArea({
        value: b.text || '', rows: 1, maxRows: 8, autosize: true, ariaLabel: 'Balloon text', placeholder: 'What is said, thought or heard',
        onInput: (v) => { setBubbleText(b, v); edited(); }
      }));
  };

  const panelCard = (panel, index) => {
    const motion = panel.motion === 'none' ? '' : (panel.motion || '');
    const motions = motionOptions();
    if (motion && !motions.some((o) => o.value === motion)) motions.push({ value: motion, label: motion });
    return h('section.manga-ed-panel', { dataset: { panelId: panel.id } },
      h('header.manga-ed-panel-head', null,
        h('h3', null, `Panel ${index + 1}`),
        panel.assetId ? h('span.manga-ed-art', null, 'has art') : h('span.manga-ed-art.faint', null, 'no art yet')),
      h('div.manga-ed-row', null,
        Field({ label: 'Shot' }, Select({
          value: SHOTS.includes(panel.shot) ? panel.shot : (panel.shot || 'medium'), size: 'sm',
          options: [...SHOTS, ...(panel.shot && !SHOTS.includes(panel.shot) ? [panel.shot] : [])].map((s) => ({ value: s, label: s })),
          onChange: (v) => { panel.shot = v; edited(); }
        })),
        Field({ label: 'Motion' }, Select({ value: motion, size: 'sm', options: motions, onChange: (v) => { panel.motion = v; edited(); } }))),
      Field({ label: 'Visual', hint: 'What the picture shows. Painting a panel uses this.' }, TextArea({
        value: panel.visual || '', rows: 2, maxRows: 10, autosize: true,
        onInput: (v) => { panel.visual = v; edited(); }
      })),
      h('div.manga-ed-bubbles', null,
        h('p.manga-ed-label', null, `Balloons (${(panel.bubbles || []).length})`),
        (panel.bubbles || []).map((b, i) => bubbleRow(panel, b, i)),
        Button({
          label: 'Add balloon', icon: 'plus', size: 'sm', variant: 'quiet',
          onClick: () => {
            const kind = 'speech';
            const at = anchorForNew(panel, kind);
            panel.bubbles.push({ id: uid('bub_'), kind, speaker: '', text: '...', x: at.x, y: at.y });
            restructured();
          }
        })));
  };

  const body = h('div.manga-ed', null,
    Field({ label: 'Page title' }, TextInput({ value: page.title || '', placeholder: 'Untitled page', onInput: (v) => { page.title = v; edited(); } })),
    h('div.manga-ed-section', null,
      h('p.manga-ed-label', null, 'Layout'),
      () => (rev.get(), layoutPicker())),
    h('div.manga-ed-panels', null, () => (rev.get(), page.panels.map(panelCard))));

  return Drawer({
    side: 'right', title: 'Page script', body, size: 'min(520px, 100vw)', class: 'manga-ed-drawer',
    onClose: () => { clearTimeout(timer); onChange(); }
  });
}

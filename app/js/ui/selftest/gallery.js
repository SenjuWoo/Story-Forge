// Self-test steps for the Gallery view (V3). Pictures are canvas-made; the image engine is never
// called.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { tinyPicture } from '../manga-demo.js';

const state = {};

export const steps = [
  {
    name: 'gallery shows a picture added through importImage',
    async run(app, { go, waitFor, expect }) {
      const saved = await app.addProject(projectFromStarter(STARTERS[0]));
      state.id = saved.id;
      await go(`#/p/${saved.id}/gallery`);
      await waitFor('.gallery .gallery-empty');
      const { importImage } = await import('../media.js');
      const res = await importImage(app, tinyPicture(5, 64), { caption: 'Self-test picture', link: null });
      state.assetId = res.id;
      expect(app.project.get().gallery.length === 1, 'filed in project.gallery');
      await waitFor(`.gallery-grid .gallery-item[data-asset-id="${res.id}"]`);
      expect(document.querySelector('.gallery-item .gallery-caption')?.textContent === 'Self-test picture', 'caption shows on the tile');
      expect(await app.assetWritten(res.id), 'asset written to the store');
    }
  },
  {
    name: 'gallery viewer: caption, cover, motion preset',
    async run(app, { go, waitFor, expect, type }) {
      await go(`#/p/${state.id}/gallery?asset=${state.assetId}`);
      await waitFor('.gallery-viewer .gv-caption input');
      const project = app.project.get();
      const item = project.gallery[0];
      await type('.gallery-viewer .gv-caption input', 'Renamed in the viewer');
      expect(item.caption === 'Renamed in the viewer', 'caption updated');
      document.querySelector('.gallery-viewer .gv-cover').click();
      await waitFor(() => project.coverAssetId === state.assetId);
      const select = await waitFor('.gallery-viewer .gv-preset select');
      const idx = [...select.options].findIndex((o) => o.textContent.trim() === 'Storm');
      expect(idx > 0, 'every living preset is offered');
      select.selectedIndex = idx;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(() => item.livingPresetId === 'storm');
      expect(document.querySelector('.gallery-viewer .gv-intensity input[type="range"]'), 'intensity slider');
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', project.id);
      expect(doc.coverAssetId === state.assetId && doc.gallery[0].caption === 'Renamed in the viewer' && doc.gallery[0].livingPresetId === 'storm', 'stored');
    }
  },
  {
    name: 'gallery deletes the picture and its asset',
    async run(app, { waitFor, expect, click }) {
      const project = app.project.get();
      // The runner closes layers after each step: open the viewer again from the grid.
      await click(`.gallery-item[data-asset-id="${state.assetId}"] .gallery-tile`);
      await waitFor('.gallery-viewer .gv-delete');
      document.querySelector('.gallery-viewer .gv-delete').click();
      const confirm = await waitFor(() => [...document.querySelectorAll('.sf-modal button')].find((b) => b.textContent.trim() === 'Delete picture'));
      confirm.click();
      await waitFor(() => project.gallery.length === 0).catch(() => { throw new Error(`gallery still has ${project.gallery.length}`); });
      await waitFor(async () => (await app.store.get('assets', state.assetId)) === null).catch(() => { throw new Error('the asset is still in the store'); });
      expect(project.coverAssetId === null, 'cover cleared with the picture');
      await waitFor(() => !document.querySelector('.gallery-viewer'));
      await waitFor('.gallery .gallery-empty');
      expect(await app.saveProject({ now: true }), 'saved');
      expect((await app.store.get('projects', project.id)).gallery.length === 0, 'stored gallery is empty');
    }
  },
  // Look lock (0.3.0): the look editor and the living frames, without the image engine.
  {
    name: 'look lock: "Keeping the look" composes the visual line from identity and the usual clothes',
    async run(app, { go, waitFor, expect, type, click }) {
      const project = app.project.get();
      const c = (project.codex || []).find((e) => e.type === 'character');
      expect(c, 'the starter has a character');
      state.charId = c.id;
      await go(`#/p/${project.id}/codex/${c.id}`);
      await click('.cx-look-open');
      await type('.cx-look-modal textarea[aria-label="Identity tags"]', '1girl, adult woman, silver hair, green eyes');
      await click('.cx-look-modal .cx-outfit-add');
      const { lookOf } = await import('../../core/images.js');
      await waitFor(() => lookOf(c).outfits.length >= 2);
      expect(c.fields.visual.startsWith('1girl, adult woman, silver hair, green eyes'), 'visual starts with the identity');
      expect(c.fields.look && c.fields.look.composed === c.fields.visual, 'the saved look composed the visual line');
      expect(lookOf(c).saved, 'the look counts as saved');
      expect(document.querySelector('.cx-look-modal .cx-ref-grid .cx-ref'), 'the reference sheet tiles show');
      expect(await app.saveProject({ now: true }), 'saved');
    }
  },
  {
    name: 'look lock: a picture with blink and talk frames plays them in the gallery viewer',
    async run(app, { go, waitFor, expect, click }) {
      const project = app.project.get();
      const { importImage } = await import('../media.js');
      const { linkAsset } = await import('../../core/images.js');
      const base = await importImage(app, tinyPicture(3, 64), { caption: 'Frames base', link: { type: 'character', id: state.charId } });
      const blink = await importImage(app, tinyPicture(4, 64), { gallery: false });
      const talk = await importImage(app, tinyPicture(6, 64), { gallery: false });
      linkAsset(project, base.id, 'blink', blink.id);
      linkAsset(project, base.id, 'talk', talk.id);
      expect(project.gallery.length === 1, 'frames stay out of the gallery');
      await app.saveProject({ now: true });
      await go(`#/p/${project.id}/gallery?asset=${base.id}`);
      await waitFor('.gallery-viewer .gv-life');
      expect(document.querySelector('.gallery-viewer .gv-mark'), 'any picture offers "Mark the face"');
      await click('.gallery-viewer .gv-life-frames');
      // 0.3.0: blink and talk is a talking portrait (frames blended where they differ, else the face).
      const portrait = await waitFor('.gallery-viewer .gv-over:not([hidden]) .media-frames.talking');
      await waitFor(() => portrait.dataset.tier).catch(() => { throw new Error('the portrait never reported a tier'); });
      expect(['A', 'B', 'C'].includes(portrait.dataset.tier), `the portrait reports a tier (${portrait.dataset.tier})`);
      expect(portrait.querySelector('canvas.talking-canvas'), 'drawn on its own 2D canvas');
      await click('.gallery-viewer .gv-life-talk');
      expect(portrait.classList.contains('is-speaking'), 'Talk on: the portrait speaks');
      await click('.gallery-viewer .gv-life-talk');
      expect(!portrait.classList.contains('is-speaking'), 'Talk off: it stops');
      await click('.gallery-viewer .gv-life-picture');
      await waitFor('.gallery-viewer .gv-over[hidden]');
      const doc = await app.store.get('projects', project.id);
      expect(doc.assetLinks && doc.assetLinks[base.id] && doc.assetLinks[base.id].blink === blink.id, 'links stored with the project');
      state.frameBase = base.id;
    }
  },
  {
    name: 'talking portrait: marks on a picture beat face finding (tier B or A, face "marks")',
    async run(app, { go, waitFor, expect, click }) {
      const project = app.project.get();
      const { importImage } = await import('../media.js');
      const { setAssetMarks } = await import('../../core/face.js');
      const pic = await importImage(app, tinyPicture(8, 96), { caption: 'Marked picture' });
      await go(`#/p/${project.id}/gallery?asset=${pic.id}`);
      await click('.gallery-viewer .gv-life-frames');
      const portrait = await waitFor('.gallery-viewer .gv-over:not([hidden]) .talking');
      await waitFor(() => portrait.dataset.tier);
      expect(portrait.dataset.face !== 'marks', 'no marks yet');
      setAssetMarks(project, pic.id, { eyes: [[0.4, 0.38], [0.6, 0.38]], mouth: [0.5, 0.62], size: 0.1 });
      app.emit('marks:changed', { assetId: pic.id });
      await waitFor(() => portrait.dataset.face === 'marks').catch(() => { throw new Error(`face is "${portrait.dataset.face}", tier ${portrait.dataset.tier}`); });
      expect(['A', 'B'].includes(portrait.dataset.tier), `marked: tier ${portrait.dataset.tier}`);
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', project.id);
      expect(doc.assetMarks && doc.assetMarks[pic.id] && doc.assetMarks[pic.id].eyes.length === 2, 'marks stored with the project');
    }
  }
];

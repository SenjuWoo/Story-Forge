// Self-test steps for the Manga view (V3). Run by ../selftest.js under ?selftest=1 against the
// offline demo writer and a memory store. No image provider is called: pictures are canvas-made.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { uid } from '../../core/util.js';
import { tinyPicture } from '../manga-demo.js';

const bigPage = () => document.querySelector('.manga-desk .manga-page:not(.is-mini)');
const bigPanels = () => [...document.querySelectorAll('.manga-desk .manga-page:not(.is-mini) .manga-panel')];
const state = {};

export const steps = [
  {
    name: 'manga makes a page from a chapter (?from=chapter:)',
    async run(app, { go, waitFor, expect }) {
      const saved = await app.addProject(projectFromStarter(STARTERS[0]));
      state.id = saved.id;
      const chapterId = saved.story.chapters[0].id;
      await go(`#/p/${saved.id}/manga?from=chapter:${chapterId}`);
      await waitFor('.manga');
      expect(!location.hash.includes('from='), 'the from parameter is consumed (one shot)');
      await waitFor(() => (app.project.get().manga.pages || []).length === 1, 15000);
      const page = app.project.get().manga.pages[0];
      expect(page.panels.length >= 1, 'the page has panels');
      await waitFor(() => bigPage() && bigPage().dataset.pageId === page.id && bigPanels().length === page.panels.length);
      expect(page.panels.some((pn) => pn.bubbles.length), 'the engine lettered at least one balloon');
      await waitFor(() => document.querySelectorAll('.manga-desk .manga-page:not(.is-mini) .manga-bubble').length >= 1);
      expect(document.querySelector('.manga-desk .manga-bubble svg text'), 'balloon lettering is drawn');
      expect(document.querySelectorAll('.manga-rail .manga-thumb').length === 1, 'one page in the rail');
      expect(!document.querySelector('#view[data-view-state="error"]'), 'view did not fail');
    }
  },
  {
    name: 'manga edits a balloon in place and moves it; both persist',
    async run(app, { waitFor, expect, press }) {
      const project = app.project.get();
      const page = project.manga.pages[0];
      const pi = page.panels.findIndex((pn) => pn.bubbles.length);
      const panel = page.panels[pi];
      const b = panel.bubbles[0];
      const el = await waitFor(`.manga-desk .manga-page:not(.is-mini) .manga-bubble[data-bubble-id="${b.id}"]`);
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      const ta = await waitFor('.manga-edit');
      ta.value = 'Edited by the self-test.';
      await press('Enter', {}, ta);
      await waitFor(() => b.text === 'Edited by the self-test.');
      await waitFor(() => !document.querySelector('.manga-edit'));
      const { moveBubble } = await import('../manga-page.js');
      const f = moveBubble(app, project, page, panel, b, 0.5, 0.55);
      expect(b.x === f.x && b.y === f.y && f.x > 0 && f.x < 1, `moved to ${f.x}, ${f.y}`);
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', project.id);
      const sb = doc.manga.pages[0].panels[pi].bubbles[0];
      expect(sb.text === 'Edited by the self-test.', `stored text (${sb.text})`);
      expect(sb.x === f.x && sb.y === f.y, `stored position (${sb.x}, ${sb.y})`);
      state.bubbleId = b.id;
    }
  },
  {
    name: 'manga script editor changes the layout',
    async run(app, { click, waitFor, expect, closeLayers }) {
      const page = app.project.get().manga.pages[0];
      const target = page.layout === 'four-grid' ? 'six-grid' : 'four-grid';
      const n = target === 'four-grid' ? 4 : 6;
      await click('.manga-script');
      await waitFor('.manga-ed .manga-layout');
      expect(document.querySelectorAll('.manga-ed .manga-layout').length >= 10, 'every layout is offered');
      await click(`.manga-ed .manga-layout[data-layout="${target}"]`);
      await waitFor(() => page.layout === target && page.panels.length === n);
      expect(page.panels.every((pn) => pn.id), 'every panel has an id after the re-fit');
      expect(page.panels.some((pn) => pn.bubbles.some((x) => x.id === state.bubbleId)), 'the edited balloon survived the re-fit');
      await waitFor(() => document.querySelectorAll('.manga-ed .manga-ed-panel').length === n);
      await closeLayers();
      await waitFor(() => bigPanels().length === n && bigPage().dataset.layout === target);
    }
  },
  {
    name: 'manga toggles the reading direction',
    async run(app, { click, waitFor, expect }) {
      const project = app.project.get();
      const left = () => parseFloat(bigPanels()[0].style.left);
      const before = left();
      await click('.manga-rtl');
      await waitFor(() => project.settings.mangaRtl === true && document.querySelector('.manga.is-rtl'));
      await waitFor(() => left() > before + 20);
      expect(bigPage().classList.contains('is-rtl'), 'the page is mirrored');
      await click('.manga-rtl');
      await waitFor(() => project.settings.mangaRtl === false && Math.abs(left() - before) < 0.01);
    }
  },
  {
    name: 'manga renders a page with art to PNG and builds the CBZ',
    async run(app, { expect, waitFor }) {
      const project = app.project.get();
      const page = project.manga.pages[0];
      const id = app.saveAsset({ id: uid('ast_'), kind: 'asset', mime: 'image/png', dataUrl: tinyPicture(3, 64), width: 64, height: 64, prompt: 'self-test', provider: 'selftest', createdAt: new Date().toISOString() });
      page.panels[0].assetId = id;
      app.saveProject();
      const { renderPagePng, buildCbz } = await import('../manga-render.js');
      const png = await renderPagePng(app, project, page);
      expect(typeof png === 'string' && png.startsWith('data:image/png') && png.length > 1000, `page PNG (${png.length} chars)`);
      const bytes = await buildCbz(app, project);
      expect(bytes instanceof Uint8Array && bytes.length > 1000, 'CBZ bytes');
      expect(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4, 'ZIP signature');
      expect(await app.saveProject({ now: true }), 'saved');
      await waitFor(async () => (await app.store.get('projects', project.id)).manga.pages[0].panels[0].assetId === id);
    }
  }
];

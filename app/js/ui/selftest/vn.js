// Self-test steps for the Visual Novel view (V2). Run by ../selftest.js under ?selftest=1 with the
// offline demo writer and a memory store. Steps share one project and scene from the first step.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { buildVnPlayerHtml } from '../../core/vn-export.js';

let pid = null;
let sid = null;
const scene = (app) => app.project.get()?.vn.scenes.find((s) => s.id === sid);
const visible = (sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && !e.closest('[hidden]'); };

async function openScene(app, go, waitFor) {
  await go(`#/p/${pid}/vn?scene=${sid}`);
  await waitFor(() => document.querySelector('.vn-stage') && scene(app));
}

export const steps = [
  {
    name: 'a scene built from the first chapter shows lines and a text box',
    async run(app, { go, waitFor, expect, text }) {
      const p = await app.addProject(projectFromStarter(STARTERS[0]));
      pid = p.id;
      const chapter = p.story.chapters[0];
      expect(chapter, 'the starter has a chapter');
      await go(`#/p/${pid}/vn?from=chapter:${chapter.id}`);
      await waitFor(() => app.route.get().name === 'vn' && app.route.get().params.query.scene);
      sid = app.route.get().params.query.scene;
      await waitFor(() => document.querySelector('#view').dataset.viewState === 'ready' && text('.vn-text').length > 0);
      const s = scene(app);
      expect(s && s.lines.length >= 6, `the scene has lines (${s && s.lines.length})`);
      expect(s.sourceLink && s.sourceLink.type === 'chapter' && s.sourceLink.id === chapter.id, 'linked to the chapter');
      expect(app.project.get().vn.scenes.length === 1, 'built exactly once');
      expect(visible('.vn-box'), 'the text box is shown');
      expect(['say', 'narrate'].includes(s.lines[s.cursor].type), 'the stage rests on a text line, past the bg/enter cues');
      expect(document.querySelectorAll('.vn-bust').length >= 1, 'a character stands on stage');
    }
  },
  {
    name: 'advancing reaches a choice',
    async run(app, { go, click, waitFor, expect }) {
      await openScene(app, go, waitFor);
      const s = scene(app);
      for (let i = 0; i < 60 && !visible('.vn-choices') && !visible('.vn-end'); i++) await click('.vn-stage');
      expect(visible('.vn-choices') || visible('.vn-end'), 'a choice or the end');
      expect(visible('.vn-choices'), 'the demo segment ends on a choice');
      expect(document.querySelectorAll('.vn-choice').length === 3, 'three options');
      expect(s.lines[s.cursor].type === 'choice', 'the cursor is on the choice');
    }
  },
  {
    name: 'picking a choice writes more lines',
    async run(app, { go, click, waitFor, expect, text }) {
      await openScene(app, go, waitFor);
      const s = scene(app);
      await waitFor('.vn-choice');
      const n = s.lines.length;
      const choiceLine = s.lines[s.cursor];
      await click('.vn-choice');
      await waitFor(() => s.lines.length > n);
      expect(Number.isInteger(choiceLine.chosen) && choiceLine.text, 'the choice is recorded');
      await waitFor(() => s.cursor > s.lines.indexOf(choiceLine) && !visible('.vn-choices') && text('.vn-text').length > 0);
    }
  },
  {
    name: 'the backlog lists shown lines and jumping sets the cursor',
    async run(app, { go, click, waitFor, expect }) {
      await openScene(app, go, waitFor);
      const s = scene(app);
      await click('.vn-backlog-btn');
      const items = await waitFor(() => document.querySelectorAll('.vn-log-item').length > 2 && document.querySelectorAll('.vn-log-item'));
      const target = items[1];
      const index = Number(target.dataset.index);
      expect(index < s.cursor, 'an earlier line');
      target.click();
      await waitFor(() => s.cursor === index);
      expect(!document.querySelector('.vn-log-drawer'), 'the drawer closes');
    }
  },
  {
    name: 'the script editor changes a line text',
    async run(app, { go, click, type, waitFor, expect, text, closeLayers }) {
      await openScene(app, go, waitFor);
      const s = scene(app);
      await click('.vn-script-btn');
      await waitFor('.vn-script-row');
      const row = [...document.querySelectorAll('.vn-script-row--say, .vn-script-row--narrate')][0];
      const line = s.lines.find((l) => l.id === row.dataset.lineId);
      await type(`[data-line-id="${line.id}"] .vn-script-text`, 'Edited by the script editor.');
      expect(line.text === 'Edited by the script editor.', 'the line changed');
      await click(`[data-line-id="${line.id}"] .vn-script-index`);
      expect(s.cursor === s.lines.indexOf(line), 'jumping from the editor moves the stage');
      await closeLayers();
      await waitFor(() => text('.vn-text') === 'Edited by the script editor.');
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', pid);
      expect(doc.vn.scenes[0].lines.some((l) => l.text === 'Edited by the script editor.'), 'stored');
    }
  },
  {
    name: 'buildVnPlayerHtml makes a self-contained document',
    async run(app, { expect }) {
      const p = app.project.get();
      const s = scene(app);
      const html = buildVnPlayerHtml(p, s, { assets: {}, title: p.title });
      expect(html.startsWith('<!doctype html>'), 'a document');
      expect(html.includes('Edited by the script editor.'), 'contains the scene text');
      expect(!html.includes('http://') && !html.includes('https://'), 'no http(s) references');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const data = JSON.parse(doc.getElementById('vn-data').textContent);
      expect(data.scenes[0].lines.length > 3, 'lines embedded');
      expect(doc.querySelectorAll('script').length === 2 && !doc.querySelector('link, iframe, img[src^="http"]'), 'no external resources');
    }
  }
];

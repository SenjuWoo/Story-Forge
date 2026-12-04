// Self-test steps for the Write package (Write, the reader, the Bible). Run by ../selftest.js under
// ?selftest=1 against the offline demo writer and a memory store. Each step starts with go().

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { blockText } from '../../core/schema.js';
import { buildExport } from '../write-export.js';

let pid = null;

const project = (app) => app.project.get();
const chapter = (app) => { const p = project(app); return p.story.chapters.find((c) => c.id === p.story.activeChapterId); };
const proseBlocks = (app) => chapter(app).blocks.filter((b) => b.kind === 'prose');
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Make sure a Write side panel is reachable: the grid column on wide screens, a drawer on narrow. */
async function openPanel(side, { click, waitFor }) {
  if (document.querySelector(`.write-${side}`)) return document.querySelector(`.write-${side}`);
  if (document.querySelector(`.write-drawer--${side}`)) return document.querySelector(`.write-drawer--${side}`);
  await click(`.write-toggle-${side}`);
  return waitFor(() => document.querySelector(`.write-${side}`) || document.querySelector(`.write-drawer--${side}`));
}

async function openTab(label, h) {
  const panel = await openPanel('right', h);
  const tab = await h.waitFor(() => [...panel.querySelectorAll('.write-tool-tabs .sf-tab')].find((b) => b.textContent.trim() === label));
  tab.click();
  await h.sleep(0);
  return panel;
}

async function ensureProject(app, go, waitFor) {
  if (!pid || !(await app.store.get('projects', pid))) {
    const saved = await app.addProject(projectFromStarter(STARTERS[0]));
    pid = saved.id;
  }
  await go(`#/p/${pid}/write`);
  await waitFor('.write-block[data-kind="prose"]');
}

export const steps = [
  {
    name: 'opens a starter project on Write',
    async run(app, { go, waitFor, expect }) {
      pid = null;
      await ensureProject(app, go, waitFor);
      expect(document.querySelector('#view').dataset.viewState === 'ready', 'write view is ready');
      expect(document.querySelector('.write-continue-go'), 'Continue button is there');
      expect(proseBlocks(app).length >= 1, 'the opening is a prose block');
      expect(norm(document.querySelector('.write-prose').textContent).length > 20, 'the opening is shown');
    }
  },
  {
    name: 'Continue with a direction adds a direction block and a prose block',
    async run(app, { go, waitFor, expect, type, click }) {
      await ensureProject(app, go, waitFor);
      const before = chapter(app).blocks.length;
      await type('.write-continue-input', 'A stranger knocks at the door');
      await click('.write-continue-go');
      await waitFor(() => chapter(app).blocks.length === before + 2);
      const [dir, prose] = chapter(app).blocks.slice(-2);
      expect(dir.kind === 'direction' && blockText(dir) === 'A stranger knocks at the door', 'direction block stored');
      expect(prose.kind === 'prose' && blockText(prose).length > 20, 'prose block written');
      await waitFor(() => document.querySelectorAll('.write-blocks > .write-block').length === before + 2);
      expect(document.querySelector('.write-direction-text')?.textContent.includes('stranger'), 'direction shows as a steer line');
      expect(!document.querySelector('.write-ghost'), 'the streaming placeholder is gone');
    }
  },
  {
    name: 'regenerate adds a version and the switcher moves between them',
    async run(app, { go, waitFor, expect, click }) {
      await ensureProject(app, go, waitFor);
      const b = proseBlocks(app).at(-1);
      const n = b.versions.length;
      await click(`.write-block[data-block-id="${b.id}"] .write-regen`);
      await waitFor(() => b.versions.length === n + 1 && b.active === n);
      const label = await waitFor(`.write-block[data-block-id="${b.id}"] .write-ver-label`);
      expect(label.textContent === `${n + 1} / ${n + 1}`, `switcher shows ${n + 1} / ${n + 1} (got ${label.textContent})`);
      await click(`.write-block[data-block-id="${b.id}"] .write-ver-prev`);
      await waitFor(() => b.active === n - 1);
      await waitFor(() => document.querySelector(`.write-block[data-block-id="${b.id}"] .write-ver-label`)?.textContent === `${n} / ${n + 1}`);
      await click(`.write-block[data-block-id="${b.id}"] .write-ver-next`);
      await waitFor(() => b.active === n);
    }
  },
  {
    name: 'edit a block in place and the text persists',
    async run(app, { go, waitFor, expect, click }) {
      await ensureProject(app, go, waitFor);
      const b = proseBlocks(app)[0];
      const n = b.versions.length;
      await click(`.write-block[data-block-id="${b.id}"] .write-prose`);
      const ta = await waitFor(`.write-block[data-block-id="${b.id}"] .write-edit`);
      ta.value = `${ta.value} The lamp went out.`;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new FocusEvent('blur'));
      await waitFor(() => b.versions.length === n + 1);
      expect(blockText(b).endsWith('The lamp went out.'), 'edit became the active version');
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', pid);
      const stored = doc.story.chapters.flatMap((c) => c.blocks).find((x) => x.id === b.id);
      expect(stored && blockText(stored).endsWith('The lamp went out.'), 'the edit is in the store');
      await go('#/home');
      await go(`#/p/${pid}/write`);
      await waitFor(() => norm(document.querySelector(`.write-block[data-block-id="${b.id}"] .write-prose`)?.textContent).endsWith('The lamp went out.'));
    }
  },
  {
    name: 'rewrite a selection through the preview and Replace',
    async run(app, { go, waitFor, expect, click }) {
      await ensureProject(app, go, waitFor);
      const b = proseBlocks(app)[0];
      await click(`.write-block[data-block-id="${b.id}"] .write-prose`);
      const ta = await waitFor(`.write-block[data-block-id="${b.id}"] .write-edit`);
      const end = (ta.value.search(/[.!?]\s/) + 1) || 60;
      ta.focus();
      ta.setSelectionRange(0, end);
      ta.dispatchEvent(new Event('select'));
      await waitFor('.write-sel:not([hidden])');
      await click('.write-sel-rewrite');
      const item = await waitFor(() => [...document.querySelectorAll('.sf-menu-item')].find((x) => x.textContent.includes('More vivid')));
      item.click();
      const replace = await waitFor('.write-preview-replace:not([disabled])');
      const result = norm(document.querySelector('.write-preview-text')?.textContent);
      expect(result.length > 0, 'the preview has text');
      replace.click();
      await waitFor(() => !document.querySelector('.write-preview'));
      expect(norm(blockText(b)).includes(result), 'the result replaced the selection');
    }
  },
  {
    name: 'brainstorm returns items',
    async run(app, h) {
      await ensureProject(app, h.go, h.waitFor);
      const panel = await openTab('Ideas', h);
      panel.querySelector('.write-brainstorm-go').click();
      const n = await h.waitFor(() => panel.querySelectorAll('.write-idea').length);
      h.expect(n >= 3, `brainstorm listed ${n} items`);
    }
  },
  {
    name: 'write a beat marks it done',
    async run(app, h) {
      await ensureProject(app, h.go, h.waitFor);
      const p = project(app);
      const beat = p.story.outline.find((x) => !x.done);
      h.expect(beat, 'the starter has an open beat');
      const before = proseBlocks(app).length;
      const panel = await openTab('Beats', h);
      const btn = await h.waitFor(() => panel.querySelector(`.write-beat[data-beat-id="${beat.id}"] .write-beat-write`));
      btn.click();
      await h.waitFor(() => beat.done === true);
      await h.waitFor(() => proseBlocks(app).length === before + 1);
      h.expect(beat.chapterId === chapter(app).id, 'the beat is assigned to the chapter');
    }
  },
  {
    name: 'add a chapter, switch to it, and open it by route',
    async run(app, h) {
      await ensureProject(app, h.go, h.waitFor);
      const p = project(app);
      const first = p.story.chapters[0];
      const n = p.story.chapters.length;
      const panel = await openPanel('left', h);
      panel.querySelector('.write-chapter-add').click();
      await h.waitFor(() => p.story.chapters.length === n + 1);
      const added = p.story.chapters.at(-1);
      await h.waitFor(() => p.story.activeChapterId === added.id && h.text('.write-chapter-h') === added.title);
      h.expect(document.querySelector('.write-empty'), 'a new chapter shows the empty state');
      const panel2 = await openPanel('left', h);
      panel2.querySelector(`.write-chapter[data-chapter-id="${first.id}"] .write-chapter-open`).click();
      await h.waitFor(() => p.story.activeChapterId === first.id);
      await h.go(`#/p/${pid}/write/${added.id}`);
      await h.waitFor(() => h.text('.write-chapter-h') === added.title);
      h.expect(project(app).story.activeChapterId === added.id, 'rest[0] picks the chapter');
      await h.go(`#/p/${pid}/write/${first.id}`);
    }
  },
  {
    name: 'each export produces non-empty output',
    async run(app, { go, waitFor, expect }) {
      await ensureProject(app, go, waitFor);
      for (const f of ['md', 'txt', 'html', 'epub']) {
        const out = await buildExport(app, project(app), f);
        const size = typeof out.data === 'string' ? out.data.length : out.data.byteLength;
        expect(size > 200, `${f} export has content (${size})`);
        expect(out.name.endsWith(`.${f}`), `${f} file name (${out.name})`);
      }
      const epub = await buildExport(app, project(app), 'epub');
      expect(epub.data[0] === 0x50 && epub.data[1] === 0x4b, 'epub is a zip');
      const md = await buildExport(app, project(app), 'md');
      expect(md.data.includes(project(app).title), 'markdown has the title');
    }
  },
  {
    name: 'the reader opens with ?read=1 and leaves on Esc',
    async run(app, { go, waitFor, expect, press }) {
      await ensureProject(app, go, waitFor);
      await go(`#/p/${pid}/write?read=1`);
      const reader = await waitFor('.reader');
      expect(app.immersive.get() === true, 'immersive is on');
      expect(reader.querySelectorAll('.reader-block p').length > 0, 'the chapter text is in the reader');
      await press('Escape', {}, '.reader');
      await waitFor(() => !document.querySelector('.reader'));
      expect(app.immersive.get() === false, 'immersive is off again');
      expect(document.querySelector('.write-blocks'), 'back on the manuscript');
    }
  },
  {
    name: 'bible edits the logline in place and it persists',
    async run(app, { go, waitFor, expect, click }) {
      await ensureProject(app, go, waitFor);
      await go(`#/p/${pid}/bible`);
      await waitFor('.bible [data-field="logline"] .bible-value');
      expect(document.querySelector('.bible-start'), 'Start writing is offered');
      expect(document.querySelectorAll('.bible-entry--character').length >= 2, 'the cast shows as cards');
      expect(document.querySelector('.bible-entry')?.querySelector('.sf-card-hit, button, a'), 'cards are clickable');
      await click('[data-field="logline"] .bible-value');
      const ta = await waitFor('[data-field="logline"] textarea');
      ta.value = 'A lighthouse keeper bargains with the sea for one more night.';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await waitFor(() => app.project.get().logline === 'A lighthouse keeper bargains with the sea for one more night.');
      await waitFor(() => document.querySelector('[data-field="logline"] .bible-value')?.textContent.startsWith('A lighthouse keeper'));
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', pid);
      expect(doc.logline === 'A lighthouse keeper bargains with the sea for one more night.', 'the logline is in the store');
      await click('.bible-start');
      await waitFor(() => document.querySelector('#view').dataset.view === 'write');
    }
  }
];

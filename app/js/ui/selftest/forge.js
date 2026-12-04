// Self-test steps for the Forge view. Run by ../selftest.js under ?selftest=1 against the offline
// demo writer (every call answers at once) and a memory store.

import { entriesOfType, blockText } from '../../core/schema.js';

const setRange = (sel, value) => {
  const input = document.querySelector(sel);
  if (!input) throw new Error(`missing ${sel}`);
  input.value = String(value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

export const steps = [
  {
    name: 'forge a story from a premise and land in its Bible',
    async run(app, { go, waitFor, expect, type, click, sleep }) {
      await go('#/forge');
      await waitFor('.forge-input');
      await type('.forge-input', 'A lighthouse keeper finds letters from her future self washed up in bottles.');
      const chips = [...document.querySelectorAll('.forge-genres .sf-chip')];
      expect(chips.length >= 8, `genre chips are shown (${chips.length})`);
      chips[0].click();
      chips[1].click();
      await click('.forge-more');
      setRange('.forge-cast input[type="range"]', 2);
      setRange('.forge-places input[type="range"]', 2);
      await sleep(0);
      await click('.forge-go');
      await waitFor('.forge-run', 4000);
      await waitFor(() => document.querySelector('#view').dataset.view === 'bible' && document.querySelector('#view').dataset.viewState === 'ready', 20000);
      const p = app.project.get();
      expect(p && p.title && p.title !== 'Untitled story', `the project has a title (${p && p.title})`);
      expect(p.settings.genreIds.length === 2, 'two genres were kept');
      expect(entriesOfType(p, 'character').length >= 2, `at least two characters (${entriesOfType(p, 'character').length})`);
      expect(entriesOfType(p, 'location').length >= 2, `at least two places (${entriesOfType(p, 'location').length})`);
      expect(p.story.outline.length > 0, 'an outline');
      const opening = p.story.chapters[0] && p.story.chapters[0].blocks.find((b) => b.kind === 'prose');
      expect(opening && blockText(opening).length > 40, 'an opening block');
      expect(location.hash.includes('forged=1'), 'arrived from the forge');
      await waitFor('.bible-opening');
      expect(document.querySelector('.bible-start'), 'Start writing is offered');
      expect((await app.listProjects()).some((s) => s.id === p.id), 'the story is in the library');
    }
  },
  {
    name: 'Surprise me yields idea cards and picking one fills the prompt',
    async run(app, { go, waitFor, expect, click }) {
      await go('#/forge');
      await click('.forge-surprise');
      const n = await waitFor(() => document.querySelectorAll('.forge-idea').length);
      expect(n >= 3, `idea cards shown (${n})`);
      const card = document.querySelector('.forge-idea');
      const premise = card.querySelector('.forge-idea-premise').textContent;
      card.click();
      await waitFor(() => document.querySelector('.forge-input').value === premise);
    }
  }
];

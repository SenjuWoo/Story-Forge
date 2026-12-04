// Self-test steps for the Presets view (views/presets.js). Run by ../selftest.js under ?selftest=1
// against the offline demo writer and a memory store. Every step leaves the built-ins as shipped.

import { loadPresets, createPresets, presetDocId } from '../../core/presets.js';
import { KIND_ORDER, adultsLine } from '../presets-data.js';

const view = () => document.querySelector('.presets')?.parentElement?.__presets || null;
const selectedId = () => document.querySelector('.ps-item[aria-current="true"]')?.dataset.id || null;
const blockIds = () => [...document.querySelectorAll('.ps-blk')].map((b) => b.dataset.blockId);

async function confirmLast(waitFor) {
  const btn = await waitFor(() => {
    const all = document.querySelectorAll('.sf-scrim:not(.is-closing) .sf-modal-foot .sf-btn');
    return all.length ? all[all.length - 1] : null;
  });
  btn.click();
}

export const steps = [
  {
    name: 'every kind lists its built-ins',
    async run(app, { go, waitFor, expect, click }) {
      await go('#/presets');
      await waitFor('.presets .ps-kind');
      const pristine = createPresets([]);
      for (const k of KIND_ORDER) {
        await click(`.ps-kind[data-kind="${k}"]`);
        const want = app.presets.list(k);
        await waitFor(() => document.querySelector(`.ps-kind[data-kind="${k}"]`).getAttribute('aria-current') === 'true'
          && document.querySelectorAll('.ps-item').length === want.length);
        for (const b of pristine.list(k)) expect(document.querySelector(`.ps-item[data-id="${CSS.escape(b.id)}"]`), `${k} lists the built-in ${b.id}`);
        expect(document.querySelector(`.ps-kind[data-kind="${k}"] .ps-kind-count`).textContent === String(want.length), `${k} count`);
      }
    }
  },
  {
    name: 'a duplicated rating is edited, saved and survives a reload; the built-in keeps its adults line',
    async run(app, { go, waitFor, expect, click, type }) {
      await go('#/presets?kind=rating&id=unbound');
      await waitFor(() => selectedId() === 'unbound');
      await click('.ps-dup');
      const copyId = await waitFor(() => (selectedId() && selectedId() !== 'unbound' ? selectedId() : null));
      const mine = 'Self-test rating: anything the story needs, written plainly.';
      await type('.ps-form [data-field="directive"]', mine);
      await waitFor(() => !document.querySelector('.ps-save').disabled);
      await click('.ps-save');
      await waitFor(() => document.querySelector('.ps-save').disabled);
      const reg = await loadPresets(app.store);
      expect(reg.has('rating', copyId) && !reg.isBuiltIn('rating', copyId), 'the copy is a user preset in the store');
      expect(reg.get('rating', copyId).directive === mine, 'the copy keeps exactly what was typed (no line forced into a user copy)');

      // The built-in: removing the fixed line and saving puts it back.
      const line = adultsLine();
      expect(line && createPresets([]).get('rating', 'unbound').directive.includes(line), 'the built-in carries the adults-only line');
      await go('#/presets?kind=rating&id=unbound');
      await waitFor(() => selectedId() === 'unbound');
      await type('.ps-form [data-field="directive"]', 'Edited built-in without the line.');
      await click('.ps-save');
      await waitFor(() => app.presets.isOverridden('rating', 'unbound'));
      const stored = await app.store.get('presets', presetDocId('rating', 'unbound'));
      expect(stored && stored.data.directive.startsWith('Edited built-in') && stored.data.directive.includes(line), 'the saved override still ends with the adults-only line');
      await click('.ps-reset');
      await confirmLast(waitFor);
      await waitFor(() => !app.presets.isOverridden('rating', 'unbound'));
    }
  },
  {
    name: 'an edited built-in style shows modified and Reset restores the exact text',
    async run(app, { go, waitFor, expect, click, type }) {
      const style = createPresets([]).list('style')[0];
      await go(`#/presets?kind=style&id=${style.id}`);
      await waitFor(() => selectedId() === style.id);
      await type('.ps-form [data-field="directive"]', 'Self-test voice: short, cold sentences.');
      await click('.ps-save');
      await waitFor(`.ps-item[data-id="${CSS.escape(style.id)}"] .ps-mark--modified`);
      expect(app.presets.isOverridden('style', style.id), 'saved as an override under the same id');
      await click('.ps-reset');
      await confirmLast(waitFor);
      await waitFor(() => !app.presets.isOverridden('style', style.id));
      expect(app.presets.get('style', style.id).directive === style.directive, 'the registry has the original text');
      await waitFor(() => document.querySelector('.ps-form [data-field="directive"]')?.value === style.directive);
      expect(!document.querySelector(`.ps-item[data-id="${CSS.escape(style.id)}"] .ps-mark--modified`), 'no longer marked modified');
      expect(!(await app.store.get('presets', presetDocId('style', style.id))), 'the override is gone from the store');
    }
  },
  {
    name: 'a stack edit (add, move up, switch off) saves and the preview reflects it',
    async run(app, { go, waitFor, expect, click, type, closeLayers }) {
      await go('#/presets?kind=stack&id=forge');
      await waitFor(() => selectedId() === 'forge' && document.querySelector('.ps-blk'));
      const before = blockIds();
      await click('.ps-stack-add-text');
      await waitFor(() => blockIds().length === before.length + 1);
      const added = blockIds().find((id) => !before.includes(id));
      const marker = 'SELFTEST-MARKER keep the lamp lit';
      await type(`.ps-blk[data-block-id="${CSS.escape(added)}"] .ps-blk-text`, marker);
      await click(`.ps-blk[data-block-id="${CSS.escape(added)}"] .ps-blk-up`);
      await waitFor(() => blockIds().indexOf(added) === before.length - 1);
      const offId = app.presets.get('stack', 'forge').blocks.find((b) => b.kind === 'text' && b.enabled !== false).id;
      await click(`.ps-blk[data-block-id="${CSS.escape(offId)}"] .ps-blk-on .sf-switch`);
      await click('.ps-save');
      await waitFor(() => app.presets.isOverridden('stack', 'forge'));
      const saved = app.presets.get('stack', 'forge');
      expect(saved.blocks.findIndex((b) => b.id === added) === before.length - 1, 'the new block sits one above the end');
      expect(saved.blocks.find((b) => b.id === offId).enabled === false, 'the switched-off block is stored off');
      await click('.ps-preview-btn');
      await waitFor('.ps-preview .ps-msg');
      const all = [...document.querySelectorAll('.ps-preview .ps-msg-text')].map((m) => m.textContent).join('\n');
      expect(all.includes(marker), 'the preview messages carry the new block');
      expect(!document.querySelector(`.ps-preview .ps-section[data-block-id="${CSS.escape(offId)}"]`), 'the switched-off block is not in the report');
      expect(document.querySelector(`.ps-preview .ps-section[data-block-id="${CSS.escape(added)}"]`), 'the new block is in the report');
      await closeLayers();
      await click('.ps-reset');
      await confirmLast(waitFor);
      await waitFor(() => !app.presets.isOverridden('stack', 'forge'));
    }
  },
  {
    name: 'a minimal SillyTavern preset imports as a new stack and sampler',
    async run(app, { go, waitFor, expect, closeLayers }) {
      await go('#/presets?kind=stack');
      await waitFor('.ps-blk');
      const stacks = app.presets.list('stack').length;
      const samplers = app.presets.list('sampler').length;
      const st = {
        temperature: 0.85, top_p: 0.92, openai_max_tokens: 700, stream_openai: true,
        prompts: [
          { identifier: 'main', name: 'Main Prompt', role: 'system', content: 'Write the next reply in a vivid, unhurried voice.' },
          { identifier: 'chatHistory', name: 'Chat History', marker: true },
          { identifier: 'jailbreak', name: 'Post-History Instructions', role: 'system', content: 'Stay in the scene.' },
          { identifier: 'dialogueExamples', name: 'Chat Examples', marker: true }
        ],
        prompt_order: [{ character_id: 100001, order: [
          { identifier: 'main', enabled: true }, { identifier: 'chatHistory', enabled: true },
          { identifier: 'jailbreak', enabled: true }, { identifier: 'dialogueExamples', enabled: true }
        ] }]
      };
      const r = await view().importST(JSON.stringify(st));
      expect(r && r.stack, 'the import returned a stack');
      await waitFor('.ps-st-report');
      expect(app.presets.list('stack').length === stacks + 1, 'one new stack');
      expect(app.presets.list('sampler').length === samplers + 1, 'one new sampler');
      expect(app.presets.get('sampler', r.sampler.id).params.temperature === 0.85, 'the sampler keeps the temperature');
      expect(r.stack.blocks.some((b) => b.position === 'post_history' && b.content === 'Stay in the scene.'), 'the post-history prompt lands after the story');
      expect(r.report.ignoredSettings.includes('stream_openai'), 'unknown settings are reported');
      await closeLayers();
      await waitFor(() => selectedId() === r.stack.id);
    }
  },
  {
    name: '"Use for new stories" sets the app default',
    async run(app, { go, waitFor, expect, click }) {
      const prev = app.settings.defaults.styleId;
      const style = app.presets.list('style').find((s) => s.id !== prev);
      await go(`#/presets?kind=style&id=${style.id}`);
      await waitFor(() => selectedId() === style.id);
      await click('.ps-use-default');
      await waitFor(() => app.settings.defaults.styleId === style.id);
      await waitFor(`.ps-item[data-id="${CSS.escape(style.id)}"] .ps-mark--default`);
      const project = app.project.peek();
      if (project) {
        await click('.ps-use-story');
        await waitFor(() => project.settings.styleId === style.id);
      }
      app.settings.defaults.styleId = prev;
      await app.saveSettings();
      expect(app.settings.defaults.styleId === prev, 'default restored');
    }
  }
];

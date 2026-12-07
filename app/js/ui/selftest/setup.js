// Self-test steps for Setup (ui/setup.js) and "Bring my SillyTavern". Run by ../selftest.js under
// ?selftest=1. The launcher's /api/detect answer is replaced by a fixed one (through ctx.fetchImpl),
// so the result does not depend on what runs on the test machine; nothing is applied. Every step
// puts the settings, projects and the import ledger back as it found them.

import { ST_IMPORT } from '../../data/index.js';
import { setupStatus } from '../setup.js';

const DETECT = {
  app: 'storyforge', ok: true, ms: 5,
  servers: [
    { id: 'lmstudio', kind: 'text', name: 'LM Studio', provider: 'lmstudio', url: 'http://127.0.0.1:1234/v1', ok: true, models: ['qwen2.5-14b-instruct'], loadedModel: 'qwen2.5-14b-instruct', context: 32768, source: 'table' },
    { id: 'koboldcpp', kind: 'text', name: 'KoboldCpp', provider: 'koboldcpp', url: 'http://127.0.0.1:5001/v1', ok: true, models: [], loadedModel: null, source: 'table' },
    { id: 'kokoro', kind: 'voice', name: 'Kokoro-FastAPI', provider: 'kokoro', url: 'http://127.0.0.1:8880/v1', ok: true, models: [], source: 'docs' }
  ]
};

const CARD = {
  spec: 'chara_card_v2', spec_version: '2.0',
  data: { name: 'Selftest Mira', description: 'A 31-year-old harbour pilot.', personality: 'Dry.', scenario: 'Fog.', first_mes: 'You are late.', mes_example: '', tags: [], extensions: { world: 'Selftest Harbour' } }
};
const WORLD = { entries: { 0: { uid: 0, key: ['lighthouse'], comment: 'The lighthouse', content: 'Dark for eleven years.' } } };
const SETTINGS = { api_key_openai: 'never-read', power_user: { personas: { 'me.png': 'Selftest Wren' }, persona_descriptions: { 'me.png': { description: 'A courier.' } }, default_persona: 'me.png' } };
const CHAT = [
  { user_name: 'Selftest Wren', character_name: 'Selftest Mira', chat_metadata: {} },
  { name: 'Selftest Mira', is_user: false, mes: 'You are late.' },
  { name: 'Selftest Wren', is_user: true, mes: 'The tide was wrong.' }
].map((r) => JSON.stringify(r)).join('\n');

function dropped() {
  const f = (rel, text, type = 'application/json') => {
    const file = new File([text], rel.split('/').pop(), { type });
    Object.defineProperty(file, 'relPath', { value: `SillyTavern/data/default-user/${rel}` });
    return file;
  };
  return [
    f('characters/Selftest Mira.json', JSON.stringify(CARD)),
    f('worlds/Selftest Harbour.json', JSON.stringify(WORLD)),
    f('settings.json', JSON.stringify(SETTINGS)),
    f('secrets.json', '{"api_key_openai":"never-read"}'),
    f('chats/Selftest Mira/Selftest Mira - 2025-01-01@12h00m00s.jsonl', CHAT, 'application/x-ndjson')
  ];
}

export const steps = [
  {
    name: 'Settings > Models: the Setup box checks everything again and lists one fix per problem',
    async run(app, { go, waitFor, expect, click }) {
      const before = { setup: app.settings.setup, image: app.settings.roles.image, fetchImpl: app.ctx.fetchImpl };
      const calls = [];
      app.settings.roles.image = { providerId: 'none', model: '' }; // no picture call from the test
      app.ctx.fetchImpl = async (url, opts) => {
        calls.push(String(url));
        if (String(url).endsWith('api/detect')) return new Response(JSON.stringify(DETECT), { status: 200, headers: { 'Content-Type': 'application/json' } });
        return before.fetchImpl(url, opts);
      };
      try {
        await go('#/settings?tab=models');
        await waitFor('.setup-box .setup-line[data-area="words"]');
        expect(document.querySelectorAll('.setup-box .setup-line').length === 3, 'three lines: words, pictures, voice');
        await click('.setup-box .setup-check');
        await waitFor(() => !document.querySelector('.setup-box .setup-check').disabled, 12000);
        const words = document.querySelector('.setup-box .setup-line[data-area="words"]');
        expect(words.dataset.state === 'ok', `the words are proven (${words.dataset.state}: ${words.textContent})`);
        expect(calls.some((u) => u.endsWith('api/detect')), 'the check asked the launcher what runs here');
        expect(document.querySelector('.setup-box .setup-line[data-area="pictures"]').dataset.state === 'off', 'pictures off says so');
        const fixes = [...document.querySelectorAll('.setup-box .setup-problems li')].map((li) => li.textContent);
        expect(fixes.some((t) => /KoboldCpp/.test(t) && /Load a model/.test(t)), 'a server with no model gets its one-line fix');
        expect(app.settings.roles.writer.providerId === 'mock', 'checking again never changes the setup');
        const status = setupStatus(app);
        expect(status.words.state === 'ok' && status.checkedAt, 'setupStatus reads the recorded check');
        expect(document.querySelector('.setup-box .setup-st'), 'Bring my SillyTavern is offered here');
      } finally {
        app.ctx.fetchImpl = before.fetchImpl;
        app.settings.roles.image = before.image;
        app.settings.setup = before.setup;
        await app.saveSettings();
      }
    }
  },
  {
    name: 'first run applying what was found: Start or a pick during the check stops it, nothing more is applied',
    async run(app, { waitFor, expect, click, sleep }) {
      const { showOnboarding } = await import('../views/onboarding.js');
      const snapshot = JSON.parse(JSON.stringify(app.settings));
      const lm = { ...DETECT.servers[0], url: 'http://127.0.0.1:9/v1' };
      const detect = async () => ({ ok: true, ms: 1, servers: [lm, DETECT.servers[2]] });
      // A proof that only ends when the check is stopped: a model still loading.
      const hang = (ctx, { signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ok: false, cause: 'stopped' }), { once: true }));
      const trying = () => /Trying/.test(document.querySelector('.onb .setup-line[data-area="words"] .setup-sentence')?.textContent || '');
      const writer = () => app.settings.providers.find((p) => p.id === app.settings.roles.writer.providerId);
      try {
        delete app.settings.setup;
        const image = JSON.stringify(app.settings.roles.image);
        const speech = app.settings.speech && app.settings.speech.engine;
        const providers = app.settings.providers;
        const done = showOnboarding(app, { detect, apply: true, prove: { text: hang } });
        await waitFor(trying);
        expect(writer() && writer().baseUrl === lm.url, 'the found server is in place while it is tried');
        expect(app.settings.providers === providers, 'the providers list is the same list (edited in place)');
        await click('.onb-start');
        await done;
        await sleep(50);
        expect(writer() && writer().baseUrl === lm.url, 'Start keeps the server being tried, not the free route');
        expect(!app.settings.setup, 'a stopped check records nothing');
        expect(JSON.stringify(app.settings.roles.image) === image, 'pictures not applied after Start');
        expect((app.settings.speech && app.settings.speech.engine) === speech, 'voice not applied after Start (a speech server was found)');

        const done2 = showOnboarding(app, { detect, apply: true, prove: { text: hang } });
        await waitFor(trying);
        await click('.onb .setup-line[data-area="words"] .setup-change');
        await waitFor('.onb-route');
        await click('.onb-route[data-route="demo"]');
        expect(app.settings.roles.writer.providerId === 'mock', 'the pick is applied at once');
        await click('.onb-start');
        await done2;
        await sleep(50);
        expect(app.settings.roles.writer.providerId === 'mock', 'the pick stands after the check stops');
      } finally {
        for (const k of Object.keys(app.settings)) if (!(k in snapshot)) delete app.settings[k];
        Object.assign(app.settings, snapshot);
        await app.saveSettings();
      }
    }
  },
  {
    name: 'Bring my SillyTavern: dropped files come over once, a second run is "already here"',
    async run(app, { waitFor, expect, click, closeLayers }) {
      const { openStImport } = await import('../setup.js');
      const before = new Set((await app.listProjects()).map((p) => p.id));
      let ledgerBefore = null;
      try { ledgerBefore = await app.store.get('settings', ST_IMPORT.ledgerId); } catch { ledgerBefore = null; }
      const made = [];
      try {
        openStImport(app, { files: dropped() });
        await waitFor('.st-step[data-step="what"]');
        expect(document.querySelector('.st-kind[data-kind="characters"] .st-kind-count').textContent === '1', 'one character found');
        expect(document.querySelector('.st-kind[data-kind="personas"] .st-kind-count').textContent === '1', 'one persona from settings.json');
        await click('.st-modal .st-run');
        await waitFor('.st-step[data-step="done"]', 15000);
        expect(/1 brought over|[2-9] brought over/.test(document.querySelector('.st-summary').textContent), 'things came over');
        const after = (await app.listProjects()).filter((p) => !before.has(p.id));
        expect(after.length === 2, 'two new projects (the characters library and one world)');
        made.push(...after.map((p) => p.id));
        const libRef = after.find((x) => x.index && x.index.libraryKind === 'characters');
        expect(libRef, 'one of them is the characters library');
        const lib = await app.store.get('projects', libRef.id);
        const mira = lib.codex.find((e) => e.name === 'Selftest Mira');
        expect(mira, 'the character is in the library codex');
        expect(lib.codex.some((e) => e.name === 'Selftest Wren' && e.fields.isPlayer), 'the persona is a player character');
        expect(lib.codex.some((e) => e.type === 'lore' && e.lore && e.lore.ownerId === mira.id), 'the linked lorebook belongs to the character');
        expect(!JSON.stringify(lib).includes('never-read'), 'nothing from secrets or keys came along');
        const worldRef = after.find((x) => x.id !== libRef.id);
        const p = await app.store.get('projects', worldRef.id);
        expect(p.codex.some((e) => e.name === 'Selftest Mira'), 'the world holds the playable copy');
        expect(p.play.sessions.length === 1, 'the chat came over to the world');
        await closeLayers();

        openStImport(app, { files: dropped() });
        await waitFor('.st-step[data-step="what"]');
        await click('.st-modal .st-run');
        await waitFor('.st-step[data-step="done"]', 15000);
        expect(/^0 brought over|\b0 brought over/.test(document.querySelector('.st-summary').textContent), 'nothing new the second time');
        expect(/already here/.test(document.querySelector('.st-summary').textContent), 'reported as already here');
        const again = (await app.listProjects()).filter((x) => !before.has(x.id));
        expect(again.length === 2, 'still the same two projects');
        const lib2 = await app.store.get('projects', libRef.id);
        const p2 = await app.store.get('projects', worldRef.id);
        expect(lib2.codex.length === lib.codex.length && p2.play.sessions.length === 1, 'nothing added twice');
        await closeLayers();
      } finally {
        await closeLayers();
        for (const id of made) await app.deleteProject(id, { confirm: false });
        try {
          if (ledgerBefore) await app.store.put('settings', ST_IMPORT.ledgerId, ledgerBefore);
          else await app.store.del('settings', ST_IMPORT.ledgerId);
        } catch { /* the ledger is optional */ }
      }
    }
  },
  {
    name: 'Home offers Bring my SillyTavern',
    async run(app, { go, waitFor, expect }) {
      await go('#/home');
      await waitFor('.home-actions');
      expect(document.querySelector('.home-st'), 'the button is on Home');
    }
  }
];

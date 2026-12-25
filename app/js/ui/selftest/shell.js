// Self-test steps for the shell package (U0). Run by ../selftest.js under ?selftest=1 against the
// offline demo provider and a memory store. Each step: { name, run(app, helpers) }.

import { LLMError } from '../../core/llm.js';
import { newProject, newEntry, newSession, newMsg } from '../../core/schema.js';
import { STARTERS, COMFY_WORKFLOW_EXAMPLES } from '../../data/index.js';
import { PROJECT_VIEWS } from '../router.js';
import { openLayerCount } from '../kit.js';

const viewState = () => document.querySelector('#view')?.dataset.viewState;
const viewName = () => document.querySelector('#view')?.dataset.view;
const rendered = (name) => () => viewName() === name && ['ready', 'placeholder', 'error'].includes(viewState());

// A fake ComfyUI for the Pictures step: model and sampler lists, /prompt, /history and /view. No
// network; every request is recorded.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
function fakeComfy(calls) {
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
  const info = {
    CheckpointLoaderSimple: { CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sdxl/selftestMix_v1.safetensors', 'sd15/old.safetensors']] } } } },
    KSampler: { KSampler: { input: { required: { sampler_name: [['euler', 'dpmpp_2m']], scheduler: [['normal', 'sgm_uniform']] } } } }
  };
  return async (input, init = {}) => {
    const url = String(input && input.url ? input.url : input);
    calls.push({ url, method: init.method || 'GET' });
    const node = (url.match(/\/api\/object_info\/(\w+)/) || [])[1];
    if (node) return info[node] ? json(info[node]) : json({}, 404);
    if (/\/api\/prompt$/.test(url)) return json({ prompt_id: 'ST1', number: 1, node_errors: {} });
    if (/\/api\/history\/ST1$/.test(url)) {
      return json({ ST1: { status: { status_str: 'success', completed: true, messages: [] }, outputs: { 7: { images: [{ filename: 'selftest.png', subfolder: '', type: 'output' }] } } } });
    }
    if (/\/api\/queue$/.test(url)) return json({ queue_running: [], queue_pending: [] });
    if (/\/api\/view\?/.test(url)) {
      const bytes = Uint8Array.from(atob(PNG_1PX), (c) => c.charCodeAt(0));
      return new Response(new Blob([bytes], { type: 'image/png' }), { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    return json({ error: `unexpected ${url}` }, 404);
  };
}

/** Pick the option of a kit Select whose text starts with `label`, as a user would. */
function chooseOption(root, label) {
  const sel = root && (root.tagName === 'SELECT' ? root : root.querySelector('select'));
  if (!sel) return false;
  const i = [...sel.options].findIndex((o) => o.textContent.trim().startsWith(label));
  if (i < 0) return false;
  sel.selectedIndex = i;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function setText(el, value) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export const steps = [
  {
    name: 'app object matches the contract',
    async run(app, { expect }) {
      const fns = ['openProject', 'closeProject', 'saveProject', 'newProject', 'deleteProject', 'listProjects', 'saveSettings', 'navigate',
        'task', 'explainError', 'asset', 'saveAsset', 'speak', 'stopSpeaking', 'theme', 'accent', 'on', 'emit', 'duplicateProject',
        'importProjectFile', 'exportProject', 'modelLabel', 'openModelSwitch', 'openContextInspector', 'setImmersive', 'css', 'showError'];
      for (const f of fns) expect(typeof app[f] === 'function', `app.${f} is a function`);
      for (const s of ['project', 'route', 'saveState', 'revision', 'tasks', 'lastReport', 'immersive']) {
        expect(app[s] && typeof app[s].get === 'function' && typeof app[s].subscribe === 'function', `app.${s} is a signal`);
      }
      for (const o of ['ctx', 'store', 'settings', 'presets']) expect(app[o] && typeof app[o] === 'object', `app.${o} is present`);
      expect(typeof app.commands.register === 'function' && typeof app.commands.list === 'function', 'app.commands registry');
      expect(typeof app.version === 'string' && app.version.length > 0, 'app.version');
      expect(typeof app.isLauncher === 'boolean', 'app.isLauncher is boolean');
      expect(app.ctx.settings === app.settings, 'ctx.settings is app.settings');
      expect(app.store.kind === 'memory', 'self-test runs on a memory store');
      expect(app.settings.roles.writer.providerId === 'mock', 'writer is the offline demo');
      expect(typeof app.ctx.getKey === 'function' && 'proxyBase' in app.ctx, 'ctx.getKey and ctx.proxyBase are set for the image engine');
    }
  },
  {
    name: 'boot reached Home',
    async run(app, { waitFor, expect }) {
      await waitFor('#view[data-view="home"][data-view-state="ready"]');
      const n = await waitFor(() => document.querySelectorAll('.home-starter').length);
      expect(n === STARTERS.length && n >= 3, `${STARTERS.length} starter worlds are shown (got ${n})`);
      const modes = [...document.querySelectorAll('.home-mode')].map((b) => b.dataset.mode).join(',');
      expect(modes === 'chat,group,adventure,write,simulate', `every thing to do is offered first (got ${modes})`);
      expect(getComputedStyle(document.documentElement).backgroundColor === 'rgb(0, 0, 0)', 'oled background is true black');
    }
  },
  {
    name: 'home characters shelf is separate from your worlds (0.4.5)',
    async run(app, { waitFor, expect, go }) {
      const p = newProject({ title: 'Shelf World' });
      p.codex.push(newEntry('character', { name: 'Shelf Test', summary: 'On the shelf.' }));
      p.codex.push(newEntry('character', { name: 'The Player', fields: { isPlayer: true } }));
      const saved = await app.addProject(p);
      try {
        await go('#/settings');
        await go('#/home');
        await waitFor(() => document.querySelector('.home-char-card'), 15000);
        const section = document.querySelector('.home-characters');
        expect(section && !section.hidden, 'the characters section shows once a cast exists');
        const titles = [...document.querySelectorAll('.home-char-card .sf-card-title')].map((n) => n.textContent);
        expect(titles.includes('Shelf Test'), `the character is on the shelf (got ${titles.join(', ')})`);
        expect(!titles.includes('The Player'), 'the player persona is not on the shelf');
        expect(section.querySelector('.home-char-card')?.textContent.includes('Shelf World'), 'the card names its world');
      } finally {
        await app.deleteProject(saved.id, { confirm: false });
      }
    }
  },
  {
    name: 'Chats: recent chats across worlds, favourites, tags, one tap resumes the last chat (0.5.0)',
    async run(app, { waitFor, expect, go, click }) {
      const p = newProject({ title: 'Chats World' });
      const nell = newEntry('character', { name: 'Nell Chat', summary: 'Keeps the lighthouse.', tags: ['coast', 'quiet'] });
      const otto = newEntry('character', { name: 'Otto Chat', tags: ['coast'] });
      p.codex.push(nell, otto);
      const s = newSession({ title: 'Nell Chat', mode: 'chat', castIds: [nell.id] });
      s.messages.push(newMsg('character', 'The lamp needs oil again.', { charId: nell.id }));
      p.play.sessions.push(s);
      const saved = await app.addProject(p);
      try {
        await go('#/chats');
        await waitFor(rendered('chats'));
        const row = await waitFor(() => document.querySelector(`.chats-row[data-session-id="${s.id}"]`), 15000);
        expect(row.textContent.includes('The lamp needs oil again.') && row.textContent.includes('Chats World'), 'the chat shows its last line and its world');
        const card = () => document.querySelector(`.chats-card[data-character-id="${nell.id}"]`);
        await waitFor(card);
        expect(card().textContent.includes('coast'), 'the card shows its tags');
        // Favourite: the star saves on the entry and moves the card to the front.
        card().querySelector('.chats-fav').click();
        await waitFor(() => card() && card().classList.contains('is-fav'));
        const doc = await app.store.get('projects', saved.id);
        expect(doc.codex.find((e) => e.id === nell.id).fields.favourite === true, 'the favourite is stored on the character');
        expect(document.querySelector('.chats-card')?.dataset.characterId === nell.id, 'favourites come first');
        const favBtn = [...document.querySelectorAll('.chats-show button')].find((b) => b.textContent.includes('Favourites'));
        favBtn.click();
        await waitFor(() => !document.querySelector(`.chats-card[data-character-id="${otto.id}"]`));
        expect(!!card(), 'Favourites shows only favourites');
        [...document.querySelectorAll('.chats-show button')].find((b) => b.textContent.includes('All')).click();
        // Search narrows both lists.
        const input = document.querySelector('.chats-search input');
        input.value = 'lighthouse'; input.dispatchEvent(new Event('input', { bubbles: true }));
        await waitFor(() => !document.querySelector(`.chats-card[data-character-id="${otto.id}"]`));
        expect(!!card(), 'search matches the summary line');
        input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));
        // One tap on Nell resumes her chat; Otto has none, so a new chat starts.
        card().querySelector('.sf-card-hit').click();
        await waitFor(() => location.hash.includes(`/p/${saved.id}/play`) && location.hash.includes(`session=${s.id}`));
        await waitFor(rendered('play'));
        expect(app.project.get()?.play.activeSessionId === s.id, 'one tap opened the existing chat');
        // The rail shows the world's views in three groups, Chat first.
        const groups = [...document.querySelectorAll('.shell-rail-sub')].map((g) => g.dataset.group).join(',');
        expect(groups === 'chat,story,world', `the rail splits Chat, Story and World (got ${groups})`);
        await click('[data-rail="chats"]');
        await waitFor(rendered('chats'));
        const ottoCard = await waitFor(() => document.querySelector(`.chats-card[data-character-id="${otto.id}"]`), 15000);
        ottoCard.querySelector('.sf-card-hit').click();
        await waitFor(() => location.hash.includes(`chatWith=${otto.id}`) || (app.project.get()?.play.sessions || []).some((x) => x.castIds[0] === otto.id), 15000);
        expect(true, 'a character without a chat starts a new one');
      } finally {
        await go('#/home');
        await app.closeProject?.();
        await app.deleteProject(saved.id, { confirm: false });
      }
    }
  },
  {
    name: 'rail reaches every top-level route',
    async run(app, { click, waitFor, expect }) {
      for (const name of ['chats', 'forge', 'presets', 'settings', 'home']) {
        await click(`[data-rail="${name}"]`);
        await waitFor(rendered(name));
        expect(viewState() !== 'error', `${name} rendered without an error`);
        expect(document.querySelector(`[data-rail="${name}"]`).getAttribute('aria-pressed') === 'true', `${name} is marked active`);
      }
      expect(!document.querySelector('[data-rail="write"]'), 'project views are hidden while no project is open');
    }
  },
  {
    name: 'unknown routes fall back to Home',
    async run(app, { go, expect }) {
      await go('#/somewhere/else');
      expect(viewName() === 'home', 'unknown route -> home');
      await go('#/p/prj_doesnotexist/write');
      expect(viewName() === 'home' && !app.project.get(), 'missing project -> home');
    }
  },
  {
    // 0.5.0 (T52): a dialog or drawer left open over one view used to stay over the next one.
    name: 'a route change closes open dialogs and drawers',
    async run(app, { go, waitFor, expect }) {
      app.openContextInspector();
      await waitFor('.shell-inspector');
      await go('#/settings');
      await waitFor(rendered('settings'));
      await waitFor(() => !document.querySelector('.shell-inspector'));
      expect(openLayerCount() === 0, 'no layer is left over the new view');
      await go('#/home');
      await waitFor(rendered('home'));
    }
  },
  {
    name: 'opening a starter world lands on Write with the project set',
    async run(app, { click, waitFor, expect }) {
      await waitFor('.home-starter');
      await click('.home-starter .sf-card-hit');
      await waitFor(() => app.project.get() && rendered('write')());
      const p = app.project.get();
      expect(p.title === STARTERS[0].title, `project title is the starter's (${p.title})`);
      expect(app.route.get().projectId === p.id && app.route.get().name === 'write', 'route is the project write view');
      expect(location.hash === `#/p/${p.id}/write`, 'hash is #/p/<id>/write');
      expect(document.querySelector('[data-rail="write"]'), 'project views appear in the rail');
      expect(document.querySelector('.shell-title')?.textContent === p.title, 'title shows in the top bar');
    }
  },
  {
    name: 'every project view renders',
    async run(app, { click, go, waitFor, expect }) {
      const p = app.project.get();
      expect(p, 'a project is open');
      for (const name of PROJECT_VIEWS.filter((v) => v !== 'bible')) {
        await click(`[data-rail="${name}"]`);
        await waitFor(rendered(name));
        expect(viewState() !== 'error', `${name} rendered without an error`);
      }
      await go(`#/p/${p.id}/bible`);
      expect(viewName() === 'bible' && viewState() !== 'error', 'bible rendered');
      await go(`#/p/${p.id}/write`);
    }
  },
  {
    name: 'rename the project inline',
    async run(app, { click, waitFor, expect, sleep }) {
      await click('.shell-title');
      const input = await waitFor('.shell-title-input');
      input.value = 'Self-test Harbour';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await waitFor(() => document.querySelector('.shell-title')?.textContent === 'Self-test Harbour');
      expect(app.project.get().title === 'Self-test Harbour', 'project.title updated');
      await sleep(0);
      expect(['dirty', 'saving', 'saved'].includes(app.saveState.get()), 'save state reflects the change');
    }
  },
  {
    name: 'save round-trips through the store',
    async run(app, { expect, waitFor }) {
      const p = app.project.get();
      const ok = await app.saveProject({ now: true });
      expect(ok === true, 'saveProject({ now }) resolved true');
      const doc = await app.store.get('projects', p.id);
      expect(doc && doc.title === 'Self-test Harbour', `stored title is the new one (${doc && doc.title})`);
      expect(doc.index && Array.isArray(doc.index.genreIds), 'listing index carries genres');
      await waitFor(() => app.saveState.get() === 'saved');
      const listed = (await app.listProjects()).find((s) => s.id === p.id);
      expect(listed && listed.title === 'Self-test Harbour', 'listProjects sees the new title');
    }
  },
  {
    name: 'settings: custom CSS applies live, beats a view sheet loaded later, saves, and clears (0.5.0)',
    async run(app, { go, waitFor, expect }) {
      await go('#/settings?tab=interface');
      const box = await waitFor('[data-setting="customCss"] textarea');
      box.value = '.shell-topbar { outline: 3px solid rgb(1, 2, 3); } .home-title { color: rgb(4, 5, 6); }';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => getComputedStyle(document.querySelector('.shell-topbar')).outlineColor === 'rgb(1, 2, 3)');
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(async () => /rgb\(1, 2, 3\)/.test((await app.store.get('settings', 'app'))?.ui.customCss || ''));
      expect(true, 'the stylesheet is stored in settings');
      await go('#/home');
      const title = await waitFor('.home-title');
      expect(getComputedStyle(title).color === 'rgb(4, 5, 6)', 'it wins over the Home sheet loaded after it');
      expect(document.head.lastElementChild?.id === 'sf-custom-css' || !document.querySelector('#sf-custom-css ~ link[data-view-css]'), 'no view sheet sits after it');
      await go('#/settings?tab=interface');
      (await waitFor('.set-css-clear')).click();
      await waitFor(() => !document.getElementById('sf-custom-css'));
      expect(!app.settings.ui.customCss, 'Clear removes it');
    }
  },
  {
    name: 'settings: theme to paper and back, text size',
    async run(app, { go, click, waitFor, expect }) {
      await go('#/settings?tab=interface');
      await waitFor('[data-setting="theme"]');
      const pick = (label) => [...document.querySelectorAll('[data-setting="theme"] .sf-seg-item')].find((b) => b.textContent.trim() === label);
      pick('Paper').click();
      await waitFor(() => document.documentElement.dataset.theme === 'paper');
      expect(app.settings.ui.themeId === 'paper', 'settings.ui.themeId is paper');
      const stored = await app.store.get('settings', 'app');
      await waitFor(async () => (await app.store.get('settings', 'app'))?.ui.themeId === 'paper');
      expect(stored, 'settings are stored');
      expect(getComputedStyle(document.documentElement).backgroundColor !== 'rgb(0, 0, 0)', 'paper is not black');
      pick('OLED').click();
      await waitFor(() => document.documentElement.dataset.theme === 'oled');
      const range = document.querySelector('[data-setting="textSize"] input');
      range.value = '21';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(() => document.documentElement.style.getPropertyValue('--read-size') === '21px');
      expect(app.settings.ui.textSize === 21, 'text size saved in settings');
      range.value = '18';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(() => document.documentElement.style.getPropertyValue('--read-size') === '');
      await click('[data-setting="reduceMotion"] [role="switch"]');
      await click('[data-setting="reduceMotion"] [role="switch"]');
      expect(app.settings.ui.reduceMotion === true, 'reduce motion toggles and stays on for the test');
    }
  },
  {
    name: 'settings: the Voices section renders (engine, server address, narrator, speech input)',
    async run(app, { go, waitFor, expect }) {
      await go('#/settings?tab=interface');
      const section = await waitFor('[data-setting="voices"]');
      expect(section.querySelector('[data-setting="tts"] [role="switch"]'), 'read aloud switch');
      expect(section.querySelector('select[aria-label="Narrator voice"]'), 'narrator voice');
      const seg = (label) => [...section.querySelectorAll('.sf-seg-item')].find((b) => b.textContent.trim() === label);
      const server = section.querySelector('.set-voice-server');
      expect(server && server.hidden, 'server settings hidden for browser voices');
      seg('A voice server').click();
      await waitFor(() => !server.hidden);
      expect(app.settings.speech.engine === 'server', 'engine saved');
      expect(server.querySelector('input[aria-label="Speech server address"]') && server.querySelector('.set-voice-find') && server.querySelector('.set-voice-test'), 'address, Find voice servers and Test');
      seg('This browser').click();
      await waitFor(() => server.hidden && app.settings.speech.engine === 'browser');
      const mic = section.querySelector('[data-setting="mic"]');
      expect(mic && (mic.querySelector('.voice-mic') || mic.querySelector('.set-note')), 'speech input: a microphone or a note why not');
      expect(!JSON.stringify(await app.store.get('settings', 'app')).includes('storyforge.key'), 'no key in stored settings');
    }
  },
  {
    name: 'settings: the Sound section renders, music and effects off by default, scenes Living, a toggle saves (docs/AUDIO.md)',
    async run(app, { go, waitFor, expect }) {
      await go('#/settings?tab=interface');
      const section = await waitFor('[data-setting="sound"]');
      const sw = (key) => section.querySelector(`[data-setting="sound.${key}"] [role="switch"]`);
      for (const key of ['music', 'sfx']) {
        expect(sw(key) && sw(key).getAttribute('aria-checked') === 'false', `${key} off by default`);
      }
      expect(app.settings.sound.animate === 'living' && section.querySelector('[data-setting="sound.animate"] [role="radiogroup"]'), 'Animate scenes: Living by default (no GPU job), a mode switch');
      expect(app.settings.sound.musicSeconds === 30 && app.settings.sound.sfxSeconds === 3, 'default lengths 30 s and 3 s');
      expect(section.querySelector('input[aria-label="ComfyUI address for music"]') && section.querySelector('.set-sound-check'), 'music server address and Check');
      sw('music').click();
      await waitFor(async () => (await app.store.get('settings', 'app')).sound.music === true);
      sw('music').click();
      await waitFor(async () => (await app.store.get('settings', 'app')).sound.music === false);
      expect(app.settings.sound.music === false, 'scene music back off');
    }
  },
  {
    // 0.5.0 (T58): the global regex scripts editor, its live test and the saved script.
    name: 'settings: Chat tab adds a regex script with a live test, saves it and deletes it',
    async run(app, { go, click, type, waitFor, expect }) {
      await go('#/settings?tab=chat');
      await waitFor('.rx-scripts .rx-add');
      const before = (app.settings.regexScripts || []).length;
      await click('.rx-scripts .rx-add');
      await waitFor('.rx-modal .rx-find');
      await type('.rx-modal .rx-name', 'Self-test shout');
      await type('.rx-modal .rx-find', '/hello/gi');
      await type('.rx-modal .rx-replace', 'HELLO');
      await waitFor(() => (document.querySelector('.rx-modal .rx-out-text') || {}).textContent?.includes('"HELLO, traveller."'));
      await type('.rx-modal .rx-find', '/(unclosed/');
      await waitFor('.rx-modal .rx-err');
      await type('.rx-modal .rx-find', '/hello/gi');
      const save = [...document.querySelectorAll('.rx-modal .sf-modal-foot button')].find((b) => b.textContent.trim() === 'Save');
      save.click();
      await waitFor(() => (app.settings.regexScripts || []).length === before + 1);
      const added = app.settings.regexScripts[app.settings.regexScripts.length - 1];
      expect(added.scriptName === 'Self-test shout' && added.findRegex === '/hello/gi' && added.placement.includes(2), 'the script is stored in the SillyTavern shape');
      expect(((await app.store.get('settings', 'app')).regexScripts || []).some((x) => x.id === added.id), 'saved to the library');
      await waitFor(() => document.querySelector(`.rx-item[data-id="${added.id}"]`));
      await click(`.rx-item[data-id="${added.id}"] .sf-btn[title="Delete"], .rx-item[data-id="${added.id}"] [aria-label="Delete"]`);
      const confirm = await waitFor(() => [...document.querySelectorAll('.sf-modal button')].find((b) => b.textContent.trim() === 'Delete'));
      confirm.click();
      await waitFor(() => !(app.settings.regexScripts || []).some((x) => x.id === added.id));
      expect((app.settings.regexScripts || []).length === before, 'deleted');
    }
  },
  {
    name: 'settings: add a provider from a template and remove it',
    async run(app, { go, click, waitFor, expect }) {
      await go('#/settings?tab=models');
      const before = app.settings.providers.length;
      await click('[data-action="add-provider"]');
      const item = await waitFor(() => [...document.querySelectorAll('.sf-menu-item')].find((b) => b.textContent.includes('llama.cpp')));
      item.click();
      await waitFor(() => app.settings.providers.length === before + 1);
      const added = app.settings.providers.find((p) => p.templateId === 'llamacpp');
      expect(added && added.useProxy === true, 'llama.cpp provider added with the proxy flag');
      await waitFor(() => document.querySelector(`[data-provider-id="${added.id}"]`));
      expect((await app.store.get('settings', 'app')).providers.some((p) => p.id === added.id), 'provider saved');
      await click(`[data-provider-id="${added.id}"] [data-action="remove-provider"]`);
      const confirm = await waitFor(() => [...document.querySelectorAll('.sf-modal button')].find((b) => b.textContent.trim() === 'Remove'));
      confirm.click();
      await waitFor(() => !app.settings.providers.some((p) => p.id === added.id));
      await waitFor(() => !document.querySelector(`[data-provider-id="${added.id}"]`));
      expect(app.settings.providers.length === before, 'provider removed');
    }
  },
  {
    name: 'settings: Pictures lists ComfyUI models, follows the profile, checks a workflow, tests inline',
    async run(app, { go, waitFor, expect, click }) {
      const saved = JSON.stringify({ image: app.settings.roles.image || null, providers: app.settings.imageProviders || {} });
      const realFetch = app.ctx.fetchImpl;
      const calls = [];
      app.ctx.fetchImpl = fakeComfy(calls);
      // A host of its own, so the engine's per-server caches never mix with a real ComfyUI.
      app.settings.imageProviders.comfyui = { ...(app.settings.imageProviders.comfyui || {}), baseUrl: 'http://selftest-comfy.invalid:8188', model: '', workflow: '', workflowImg2img: '' };
      try {
        await go('#/settings?tab=models');
        const sec = await waitFor('[data-pictures]');
        await waitFor(() => [...sec.querySelector('select').options].some((o) => o.textContent.startsWith('ComfyUI')));
        expect(chooseOption(sec.querySelector('select'), 'ComfyUI'), 'ComfyUI is offered');
        await waitFor('[data-image-provider="comfyui"] .set-img-model-select');
        expect(app.settings.roles.image.providerId === 'comfyui', 'roles.image follows the provider');
        const names = [...document.querySelectorAll('.set-img-model-select option')].map((o) => o.textContent);
        expect(names[0].startsWith('Automatic') && names.some((n) => n.includes('selftestMix')), `model list from the server (${names.length} options)`);
        expect(calls.some((c) => c.url.includes('/object_info/CheckpointLoaderSimple')), 'the list came from /object_info');
        const params = [...document.querySelectorAll('[data-image-param]')].map((x) => x.dataset.imageParam);
        expect(['steps', 'cfg', 'sampler', 'scheduler'].every((k) => params.includes(k)), `sampling fields shown (${params.join(', ')})`);

        expect(chooseOption(document.querySelector('.set-img-profile'), 'Anima'), 'Anima profile is offered');
        await waitFor(() => app.settings.imageProviders.comfyui.profileId === 'anima-tags');
        await waitFor(() => /28/.test(document.querySelector('[data-image-param="steps"] input').placeholder));
        expect(true, 'the steps placeholder follows the profile');

        const custom = await waitFor(() => [...document.querySelectorAll('.set-img-comfy-mode .sf-seg-item')].find((b) => b.textContent.trim() === 'My workflow'));
        custom.click();
        const box = await waitFor('.set-img-workflow');
        setText(box, '{"nodes":[],"links":[]}');
        const bad = await waitFor('.set-img-check[data-ok="false"]');
        expect(/Export \(API\)/.test(bad.textContent), 'a UI-format export is explained');
        setText(document.querySelector('.set-img-workflow'), JSON.stringify(COMFY_WORKFLOW_EXAMPLES[0].txt2img));
        await waitFor('.set-img-check[data-ok="true"]');
        expect(String(app.settings.imageProviders.comfyui.workflow).includes('%prompt%'), 'the workflow is stored');
        const builtin = [...document.querySelectorAll('.set-img-comfy-mode .sf-seg-item')].find((b) => b.textContent.trim() === 'Use the built-in graph');
        builtin.click();
        await waitFor(() => app.settings.imageProviders.comfyui.workflow === '');
        expect(String(app.settings.imageProviders.comfyui.workflowDraft).includes('%prompt%'), 'built-in graph again, the workflow kept as a draft');

        await click('.set-img-test');
        const img = await waitFor('.set-img-result img');
        const text = document.querySelector('.set-img-result').textContent;
        expect(img.src.startsWith('data:image/png'), 'the test picture shows inline');
        expect(/in [\d.]+ s/.test(text) && text.includes('selftestMix'), `time and model shown (${text})`);
        expect(calls.some((c) => /\/prompt$/.test(c.url) && c.method === 'POST'), 'the built-in graph was queued');

        expect(chooseOption(document.querySelector('[data-pictures] select'), 'Pollinations'), 'Pollinations is offered');
        await waitFor('[data-image-provider="pollinations"]');
        expect(!document.querySelector('[data-image-param]'), 'no sampling fields for a provider without them');
      } finally {
        app.ctx.fetchImpl = realFetch;
        const back = JSON.parse(saved);
        app.settings.roles.image = back.image;
        app.settings.imageProviders = back.providers;
        await app.saveSettings();
      }
    }
  },
  {
    name: 'app.task shows in the top bar and Stop aborts it',
    async run(app, { click, waitFor, expect, press }) {
      const fake = (signal) => new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve('finished'), 60000);
        signal.addEventListener('abort', () => { clearTimeout(t); reject(new LLMError('aborted')); });
      });
      const run = app.task('Fake long job', fake);
      await waitFor('.shell-task-stop');
      expect(document.querySelector('.shell-task-name')?.textContent === 'Fake long job', 'task label shows');
      await click('.shell-task-stop');
      expect(await run === undefined, 'stopped task resolves undefined');
      await waitFor(() => !document.querySelector('.shell-task'));
      const run2 = app.task('Second job', fake);
      await waitFor('.shell-task-stop');
      document.body.focus();
      await press('Escape', {}, document.body);
      expect(await run2 === undefined, 'Esc stops the most recent task');
      expect(app.tasks.get().length === 0, 'no tasks left');
    }
  },
  {
    name: 'explainError returns actions for every LLMError code',
    async run(app, { expect }) {
      for (const code of ['auth', 'credits', 'rate_limit', 'moderation', 'context', 'network', 'empty', 'server', 'bad_request']) {
        const ex = app.explainError(new LLMError(code), { retry: () => {} });
        expect(ex.title && ex.body, `${code} explained`);
        expect(ex.actions.length > 0 && ex.actions.every((a) => a.label && typeof a.run === 'function'), `${code} has actions`);
      }
      const shown = app.showError(new LLMError('rate_limit', undefined, { retryAfter: 30 }));
      expect(shown.title, 'showError returns the explanation');
      document.querySelectorAll('.sf-toast').forEach((t) => t.querySelector('[aria-label="Dismiss"]')?.click());
    }
  },
  {
    name: 'command palette opens and navigates',
    async run(app, { waitFor, expect, press, type }) {
      document.body.focus();
      await press('k', { ctrlKey: true }, document.body);
      await waitFor('.shell-palette-input');
      await type('.shell-palette-input', 'settings');
      await waitFor(() => document.querySelector('.shell-palette-item[aria-selected="true"] .shell-palette-title')?.textContent === 'Settings');
      await press('Enter', {}, '.shell-palette-input');
      await waitFor(rendered('settings'));
      expect(!document.querySelector('.shell-palette-input'), 'palette closed after running');
      expect(app.commands.list().length > 3, 'built-in commands are registered');
    }
  },
  {
    name: 'model quick switch and context inspector open',
    async run(app, { waitFor, expect, closeLayers }) {
      app.openModelSwitch();
      await waitFor('.shell-modelswitch .mp-row-auto');
      expect(document.querySelector('.shell-modelswitch .mp-row-auto[aria-selected="true"]'), 'the automatic model is selected');
      await closeLayers();
      app.openContextInspector();
      await waitFor('.shell-inspector');
      await closeLayers();
      app.setImmersive(true);
      expect(document.querySelector('.shell').classList.contains('is-immersive'), 'immersive hides the chrome');
      app.setImmersive(false);
      expect(!document.querySelector('.shell').classList.contains('is-immersive'), 'immersive off');
    }
  },
  {
    name: 'first run: one screen checks, previews live and finishes',
    async run(app, { waitFor, expect, click }) {
      const { showOnboarding } = await import('../views/onboarding.js');
      const setupBefore = app.settings.setup;
      // No launcher answer (detect injected): the check runs on what is set, nothing is applied.
      const done = showOnboarding(app, { detect: async () => null, apply: false });
      await waitFor('.onb');
      expect(document.querySelectorAll('.onb .setup-line[data-area]').length === 4, 'words, pictures, voice and the look line');
      const words = await waitFor(() => {
        const el = document.querySelector('.onb .setup-line[data-area="words"]');
        return el && el.dataset.state !== 'busy' ? el : null;
      }, 12000);
      expect(words.dataset.state === 'ok', `the words are proven (${words.dataset.state}: ${words.textContent})`);
      expect(document.querySelector('.onb .setup-line[data-area="voice"]').dataset.state === 'ok', 'voice line settles');
      await click('.onb .setup-line[data-area="words"] .setup-change');
      await waitFor('.onb-route');
      expect(document.querySelectorAll('.onb-route').length === 4, 'Change on Words opens the four routes');
      await click('.onb-route[data-route="demo"]');
      expect(app.settings.roles.writer.providerId === 'mock', 'demo route selects the mock writer');
      expect(/offline demo/.test(document.querySelector('.onb .setup-line[data-area="words"] .setup-sentence').textContent), 'the line says what was chosen');
      await click('.onb-more-change');
      await waitFor('.rating-card');
      expect(document.querySelectorAll('.rating-card').length >= 5, 'rating cards behind Stories and look');
      await waitFor('.onb-theme');
      await click('.onb-theme[data-theme="dusk"]');
      expect(document.documentElement.dataset.theme === 'dusk', 'theme previews live');
      await click('.onb-theme[data-theme="oled"]');
      await click('.onb-start');
      await done;
      expect(!document.querySelector('.onb') && app.settings.onboarded === true, 'onboarding closed and recorded');
      expect(app.settings.setup && app.settings.setup.text && app.settings.setup.text.ok === true, 'the check was recorded');
      app.settings.setup = setupBefore;
    }
  },
  {
    name: 'close the project',
    async run(app, { go, expect, waitFor }) {
      await go('#/home');
      const p = app.project.get();
      expect(p, 'project still open on Home');
      await app.closeProject();
      await waitFor(() => !document.querySelector('[data-rail="write"]'));
      expect(!app.project.get(), 'project closed');
      expect(document.querySelector(`.home-card[data-project-id="${p.id}"]`) || (await app.listProjects()).some((s) => s.id === p.id), 'project stays in the library');
    }
  }
];

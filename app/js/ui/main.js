// Boot (SPEC 7.4, 7.7): store -> settings -> presets -> ctx -> app -> shell. The only module with
// top-level side effects. URL switches (docs/SHELL.md): ?selftest=1, ?debug=1, ?demo=1, &seed=1,
// &open=onboarding|palette|settings|models|switch|inspector|project, &theme=, &motion=off.

import { MemoryStore, detectStore } from '../core/store.js';
import { loadSettings, firstRunSettings, getKey } from '../core/settings.js';
import { loadPresets } from '../core/presets.js';
import { createContext } from '../core/context.js';
import { configureLLM, providerFromTemplate } from '../core/llm.js';
import { toast } from './kit.js';
import { createApp, isReported } from './app.js';
import { mountShell } from './shell.js';
import { finishOpenRouterLogin } from './oauth.js';

globalThis.__sfBooted = true;

const params = new URLSearchParams(globalThis.location.search);
const flags = {
  selftest: params.get('selftest') === '1',
  debug: params.get('debug') === '1',
  demo: params.get('demo') === '1',
  seed: params.get('seed') === '1',
  open: params.get('open') || '',
  theme: params.get('theme') || '',
  motion: params.get('motion') || '',
  tab: params.get('tab') || '',
  nocss: params.get('nocss') === '1'
};

/** In-memory Storage stand-in (self-test and demo never touch real keys). */
function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null
  };
}

function reasonText(r) {
  return String((r && (r.message || r.reason)) || r || 'Unknown error').slice(0, 300);
}

globalThis.addEventListener('error', (e) => {
  globalThis.console?.error?.('[storyforge] uncaught', e.error || e.message);
  if (flags.debug && !isReported(e.error)) toast(`Error: ${reasonText(e.error || e.message)}`, { tone: 'danger', ms: 8000 });
});
globalThis.addEventListener('unhandledrejection', (e) => {
  if (isReported(e.reason)) { e.preventDefault(); return; }
  globalThis.console?.error?.('[storyforge] unhandled rejection', e.reason);
  if (flags.debug) toast(`Unhandled: ${reasonText(e.reason)}`, { tone: 'danger', ms: 8000 });
});

function showBootError(err) {
  globalThis.console?.error?.('[storyforge] boot failed', err);
  const root = globalThis.document.getElementById('app');
  const box = globalThis.document.createElement('div');
  box.className = 'boot-error';
  const h1 = globalThis.document.createElement('h1');
  h1.textContent = 'Story Forge could not start';
  const p = globalThis.document.createElement('p');
  p.textContent = 'Something failed while loading your library or settings. Reloading usually fixes it. You can also open the offline demo, which keeps nothing.';
  const pre = globalThis.document.createElement('pre');
  pre.textContent = String((err && (err.stack || err.message)) || err);
  const links = globalThis.document.createElement('p');
  const reload = globalThis.document.createElement('a');
  reload.href = globalThis.location.pathname;
  reload.textContent = 'Reload';
  const demo = globalThis.document.createElement('a');
  demo.href = `${globalThis.location.pathname}?demo=1`;
  demo.textContent = 'Open the offline demo';
  links.append(reload, ' · ', demo);
  box.append(h1, p, links, pre);
  root.replaceChildren(box);
}

async function pingLauncher() {
  try {
    const res = await fetch('api/ping', { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const j = await res.json();
    return j && j.app === 'storyforge' ? j : null;
  } catch {
    return null;
  }
}

async function boot() {
  const ephemeral = flags.selftest || flags.demo;
  const ping = await pingLauncher();
  const isLauncher = !!ping;
  let store;
  let storeNote = '';
  if (ephemeral) store = new MemoryStore();
  else {
    try {
      store = await detectStore({ log: (e) => { if (flags.debug) globalThis.console?.debug?.('[storyforge] store', e); } });
    } catch (err) {
      store = new MemoryStore();
      storeNote = `The library could not be opened (${reasonText(err)}). Working in memory: nothing is saved this session.`;
    }
  }
  const keyStorage = ephemeral ? memoryStorage() : globalThis.localStorage;

  let settings;
  if (ephemeral) {
    settings = firstRunSettings();
    settings.roles.writer = { providerId: 'mock', model: '' };
    settings.onboarded = flags.open !== 'onboarding';
    if (flags.selftest) {
      settings.ui.typewriter = false;
      settings.ui.reduceMotion = true;
      settings.ui.livingImages = false;
    }
  } else {
    try {
      settings = await loadSettings(store);
    } catch (err) {
      settings = firstRunSettings();
      storeNote = storeNote || `Your settings could not be read (${reasonText(err)}). Using defaults for now; they are not saved over your file until you change something.`;
    }
  }
  // Look overrides for this load (screenshots). They change the live settings, so a later
  // settings save keeps them; the paint mirror is not written while they are active.
  if (['oled', 'dusk', 'ember', 'paper'].includes(flags.theme)) settings.ui.themeId = flags.theme;
  if (flags.motion === 'off') settings.ui.reduceMotion = true;

  let presets;
  try {
    presets = await loadPresets(store);
  } catch (err) {
    globalThis.console?.error?.('[storyforge] presets', err);
    presets = await loadPresets(null).catch(() => null);
  }

  const ctx = createContext({ store, settings, presets: presets || undefined, keyStorage });
  const proxyBase = isLauncher ? '/api/proxy' : null;
  const keyOf = (id) => getKey(id, keyStorage);
  configureLLM({ proxyBase, getKey: keyOf });
  // Read by the image engine (docs/API-WORLD.md). fetch is wrapped so it is never called unbound.
  ctx.proxyBase = proxyBase;
  ctx.getKey = keyOf;
  ctx.fetchImpl = (...a) => globalThis.fetch(...a);

  const app = createApp({
    store, settings, presets: ctx.presets, ctx, isLauncher, ping, keyStorage, flags,
    mirrorUi: !ephemeral && !flags.theme && !flags.motion
  });
  globalThis.storyforge = app; // devtools and the self-test
  app.applyUi();

  // Back from the OpenRouter sign-in page?
  if (params.has('code') && !ephemeral) {
    const res = await finishOpenRouterLogin({ keyStorage });
    if (res.status === 'ok') {
      if (!settings.providers.some((p) => p.id === 'openrouter')) settings.providers.push(providerFromTemplate('openrouter'));
      const writer = settings.providers.find((p) => p.id === settings.roles.writer?.providerId);
      if (!writer || writer.kind === 'horde' || writer.kind === 'mock') settings.roles.writer = { providerId: 'openrouter', model: '' };
      settings.onboarded = true;
      await app.saveSettings();
      toast('Signed in with OpenRouter. The key is saved in this browser only.', { tone: 'ok' });
    } else if (res.status === 'error') {
      toast(res.message, { tone: 'danger', ms: 0 });
    }
  }

  if (flags.demo && flags.seed) {
    const { STARTERS } = await import('../data/index.js');
    const { illustratedStarter } = await import('./starter-art.js');
    await app.addProject(await illustratedStarter(app, STARTERS[0]));
  }

  mountShell(globalThis.document.getElementById('app'), app);
  if (storeNote) toast(storeNote, { tone: 'warn', ms: 0 });

  if (!settings.onboarded && !flags.selftest) {
    const { showOnboarding } = await import('./views/onboarding.js');
    showOnboarding(app);
  }
  if (flags.open && flags.open !== 'onboarding') {
    const { openHook } = await import('./selftest.js');
    await openHook(app, flags.open, flags);
  }
  if (flags.selftest) {
    const { runSelfTest } = await import('./selftest.js');
    await runSelfTest(app);
  }
}

boot().catch(showBootError);

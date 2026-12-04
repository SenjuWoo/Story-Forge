// Settings > Models: providers (add from template, edit, key, test, remove), roles (writer,
// utility, vision via the shared model picker), context budget, image provider (+ test).

import {
  h, signal, computed, Button, IconButton, Field, TextInput, Toggle, Select, Slider, Badge, Menu, Spinner, icon, confirmDialog, toast
} from './kit.js';
import { PROVIDER_TEMPLATES, providerFromTemplate, templateFor, chat } from '../core/llm.js';
import { getKey, setKey, clearKey } from '../core/settings.js';
import { pickHordeModels } from '../core/context.js';
import { demoHandler } from '../core/demo.js';
import { needsLauncher } from './shell-models.js';
import { startOpenRouterLogin } from './oauth.js';

const IMAGE_PROVIDER_FALLBACK = [
  { id: 'pollinations', name: 'Pollinations', note: 'Free, no key, no account. The default.' },
  { id: 'horde', name: 'AI Horde', note: 'Free volunteer GPUs; queues can be long.' },
  { id: 'openrouter', name: 'OpenRouter', note: 'Paid image models through your OpenRouter key.' },
  { id: 'a1111', name: 'Automatic1111 / Forge', note: 'Your own Stable Diffusion WebUI started with --api.' },
  { id: 'swarmui', name: 'SwarmUI', note: 'Your own SwarmUI server.' },
  { id: 'none', name: 'No images', note: 'Image generation turned off.' }
];

/** A provider id not used yet: base, base-2, base-3 ... */
export function uniqueProviderId(providers, base) {
  const ids = new Set((providers || []).map((p) => p.id));
  if (!ids.has(base)) return base;
  let i = 2;
  while (ids.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

function section(title, sub, ...children) {
  return h('section.set-section', null,
    h('header.set-section-head', null, h('h2.set-h', null, title), sub ? h('p.set-sub.dim', null, sub) : null),
    ...children);
}

/** Pick a model for a quick test call. */
async function testModel(app, p) {
  const role = app.settings.roles.writer;
  if (role && role.providerId === p.id && role.model) return { model: role.model };
  if (p.kind === 'mock') return { model: '' };
  if (p.kind === 'openrouter') return { model: 'openrouter/free' };
  const list = await app.ctx.models(p.id, { refresh: true });
  if (p.kind === 'horde') return { models: pickHordeModels(list).map((m) => m.id), count: list.length };
  if (!list.length) throw Object.assign(new Error(`${p.name} lists no models. Load a model in it first.`), { name: 'LLMError', code: 'bad_request' });
  return { model: list[0].id, count: list.length };
}

function providerCard(app, p, rerender) {
  const tpl = templateFor(p) || {};
  const result = signal(null); // { ok, text }
  const editing = signal(false);
  const hasKey = signal(!!getKey(p.id, app.keyStorage));
  const keyDraft = signal('');
  const save = () => app.saveSettings();

  const test = () => app.task(`Testing ${p.name}`, async (sig, t) => {
    result.set({ busy: true, text: 'Listing models...' });
    try {
      const pick = await testModel(app, p);
      t.setStatus('sending a short test message');
      result.set({ busy: true, text: p.kind === 'horde' ? 'Waiting for a community worker...' : 'Sending a short test message...' });
      const started = Date.now();
      const r = await chat({
        provider: p.kind === 'mock' ? { ...p, handler: demoHandler } : p,
        model: pick.model || '', models: pick.models && pick.models.length ? pick.models : undefined,
        messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
        params: { max_tokens: 24, temperature: 0 }, stream: false, signal: sig,
        meta: { task: 'settings.test', kind: 'text', vars: {}, project: { title: 'Test', premise: '' } },
        onStatus: (s) => { if (s && s.queuePosition !== null) t.setStatus(`queue ${s.queuePosition}`); }
      });
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      result.set({ ok: true, text: `Answered in ${secs} s${r.model ? ` by ${r.model}` : ''}${pick.count ? ` · ${pick.count} models listed` : ''}.` });
    } catch (err) {
      if (sig.aborted) { result.set(null); return; }
      const ex = app.explainError(err, { provider: p });
      result.set({ ok: false, text: `${ex.title}. ${ex.body}` });
    }
  }, { silent: true });

  const keyRow = () => {
    if (p.kind === 'mock') return null;
    if (hasKey.get()) {
      return h('div.set-key', null, Badge({ label: 'key saved', tone: 'ok', icon: 'key' }),
        h('span.faint', null, 'Stored in this browser only.'),
        Button({ label: 'Clear', size: 'sm', variant: 'quiet', onClick: () => { clearKey(p.id, app.keyStorage); hasKey.set(false); toast('Key removed', { tone: 'ok', ms: 1800 }); } }));
    }
    const commit = () => {
      const v = keyDraft.peek().trim();
      if (!v) return;
      setKey(p.id, v, app.keyStorage);
      keyDraft.set('');
      hasKey.set(true);
      toast('Key saved in this browser', { tone: 'ok', ms: 1800 });
    };
    // Long template hints (Horde explains its anonymous key) do not fit a placeholder: show them
    // as a note under the field instead of a clipped sentence.
    const hint = tpl.keyHint || '';
    const shortHint = hint && hint.length <= 28 ? hint : (tpl.needsKey ? 'API key' : 'API key (optional)');
    return h('div.set-key', null,
      TextInput({ value: keyDraft, type: 'password', mono: true, size: 'sm', placeholder: shortHint, ariaLabel: `${p.name} API key`, onEnter: commit, autocomplete: 'off' }),
      Button({ label: 'Save key', size: 'sm', variant: 'ghost', onClick: commit }),
      tpl.keyUrl ? h('a.set-link', { href: tpl.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Get a key', icon('external', { size: 12 })) : null,
      hint && hint !== shortHint ? h('p.set-key-hint.faint', null, hint) : null);
  };

  const editForm = () => (editing.get() ? h('div.set-edit', null,
    Field({ label: 'Name' }, TextInput({ value: p.name, size: 'sm', onChange: (v) => { p.name = v.trim() || p.name; save(); rerender(); } })),
    Field({ label: 'Base URL', hint: 'The OpenAI-compatible /v1 address.' }, TextInput({ value: p.baseUrl, size: 'sm', mono: true, onChange: (v) => { p.baseUrl = v.trim(); save(); } })),
    h('div.set-toggles', null,
      Field({ label: 'Use the launcher proxy', inline: true, hint: 'For local servers that block browser requests.' }, Toggle({ checked: !!p.useProxy, onChange: (v) => { p.useProxy = v; save(); rerender(); } })),
      Field({ label: 'Streaming', inline: true }, Toggle({ checked: p.streaming !== false, onChange: (v) => { p.streaming = v; save(); } })))) : null);

  const remove = async () => {
    if (!(await confirmDialog({ title: `Remove ${p.name}?`, body: 'Its saved key is removed too. Roles that used it fall back to another provider.', confirmLabel: 'Remove', danger: true }))) return;
    const list = app.settings.providers;
    const i = list.indexOf(p);
    if (i >= 0) list.splice(i, 1);
    clearKey(p.id, app.keyStorage);
    for (const role of ['writer', 'utility', 'vision']) {
      const r = app.settings.roles[role];
      if (r && r.providerId === p.id) app.settings.roles[role] = role === 'writer' ? { providerId: list[0] ? list[0].id : null, model: '' } : null;
    }
    await save();
    rerender();
  };

  const launcher = needsLauncher(app, p);
  const card = h('article.set-provider', { dataset: { providerId: p.id } },
    h('header.set-provider-head', null,
      h('div.set-provider-name', null, h('strong', null, p.name || p.id),
        h('span.set-provider-url.mono.faint', null, p.kind === 'mock' ? 'built-in, no network' : (p.baseUrl || 'no URL set'))),
      h('div.set-provider-badges', null,
        p.kind === 'horde' ? Badge({ label: 'free', tone: 'accent' }) : null,
        p.useProxy ? Badge({ label: launcher ? 'needs the launcher' : 'via launcher', tone: launcher ? 'warn' : 'neutral' }) : null,
        p.kind === 'mock' ? Badge({ label: 'offline demo' }) : null),
      h('div.set-provider-actions', null,
        Button({ label: 'Test', icon: 'zap', size: 'sm', variant: 'ghost', onClick: test, disabled: launcher, title: launcher ? 'Start Story Forge with the launcher to reach this server' : 'List models and send a short message' }),
        IconButton({ icon: 'edit', title: 'Edit', size: 'sm', active: editing, onClick: () => editing.set(!editing.peek()) }),
        IconButton({ icon: 'trash', title: 'Remove', size: 'sm', variant: 'danger', onClick: remove, class: 'set-remove' }))),
    tpl.note ? h('p.set-note.dim', null, tpl.note) : null,
    launcher ? h('p.set-note.set-warn', null, icon('info', { size: 14 }), h('span', null, 'This page is not running under the Story Forge launcher, so local servers cannot be reached. Start Story Forge with StoryForge.cmd.')) : null,
    keyRow,
    p.kind === 'openrouter' && !hasKey.get() ? h('div.set-oauth', null,
      Button({ label: 'Sign in with OpenRouter', icon: 'key', variant: 'primary', size: 'sm', onClick: () => startOpenRouterLogin(), disabled: !/^https?:/.test(globalThis.location.protocol) }),
      h('span.faint', null, 'Creates a key for Story Forge in your OpenRouter account and brings you back.')) : null,
    editForm,
    () => {
      const r = result.get();
      if (!r) return null;
      return h('p.set-result', { 'data-ok': r.busy ? 'busy' : String(!!r.ok) }, r.busy ? Spinner({ size: 12 }) : icon(r.ok ? 'check' : 'warn', { size: 14 }), h('span', null, r.text));
    });
  card.querySelector('.set-remove')?.setAttribute('data-action', 'remove-provider');
  return card;
}

function roleRow(app, role, label, hint) {
  const text = signal('...');
  const info = signal('');
  const refresh = async () => {
    text.set(await app.modelLabel(role));
    if (role === 'image') return;
    const r = app.settings.roles[role];
    if (role !== 'writer' && (!r || !r.providerId)) { info.set('Same as the writer'); return; }
    const mi = await app.ctx.modelInfo(role).catch(() => null);
    const parts = [];
    if (mi && mi.context) parts.push(`${Math.round(mi.context / 1024)}k context`);
    if (mi && mi.free) parts.push('free');
    else if (mi && mi.pricePrompt !== null && mi.pricePrompt !== undefined) parts.push(`$${Number(mi.pricePrompt).toFixed(2)} / $${Number(mi.priceCompletion || 0).toFixed(2)} per 1M`);
    if (mi && mi.queue) parts.push(`${mi.queue.workers || 0} workers, ${mi.queue.queued || 0} queued`);
    if (mi && mi.vision) parts.push('reads images');
    info.set(parts.join(' · '));
  };
  const same = role === 'utility' || role === 'vision';
  const row = h('div.set-role', { dataset: { role } },
    h('div.set-role-text', null, h('strong', null, label), h('span.dim', null, hint)),
    h('div.set-role-model', null, h('span.set-role-label', null, () => text.get()), h('span.faint.set-role-info', null, () => info.get())),
    h('div.set-role-actions', null,
      same ? Button({ label: 'Same as writer', size: 'sm', variant: 'quiet', onClick: async () => { app.settings.roles[role] = null; await app.saveSettings(); refresh(); } }) : null,
      Button({ label: 'Change', size: 'sm', variant: 'ghost', icon: 'cpu', onClick: () => app.openModelSwitch({ role }) })));
  refresh();
  return { row, refresh };
}

async function imagesModule() {
  try { return await import('../core/images.js'); } catch { return null; }
}

function imageSection(app) {
  const s = app.settings;
  const current = () => (s.roles.image && s.roles.image.providerId) || 'pollinations';
  const pid = signal(current());
  const list = signal(IMAGE_PROVIDER_FALLBACK);
  const out = signal(null);
  imagesModule().then((m) => { if (m && Array.isArray(m.IMAGE_PROVIDERS)) list.set(m.IMAGE_PROVIDERS); });
  const setProvider = (id) => {
    s.roles.image = { providerId: id, model: (s.roles.image && s.roles.image.model) || '' };
    pid.set(id);
    app.saveSettings();
  };
  const test = () => app.task('Test image', async (sig) => {
    out.set({ busy: true });
    const m = await imagesModule();
    if (!m || typeof m.generateImage !== 'function') { out.set({ ok: false, text: 'The image engine is not available in this build.' }); return; }
    try {
      const asset = await m.generateImage(app.ctx, { prompt: 'a lighthouse on a cliff at night, warm window light, painterly', width: 256, height: 256, seed: 7, signal: sig });
      out.set({ ok: true, src: asset.dataUrl, text: `${asset.width}x${asset.height} from ${asset.provider}` });
    } catch (err) {
      if (sig.aborted) { out.set(null); return; }
      const ex = app.explainError(err);
      out.set({ ok: false, text: `${ex.title}. ${ex.body}` });
    }
  }, { silent: true });

  return section('Pictures', 'Which service paints portraits, scenes, panels and covers.',
    h('div.set-grid', null,
      Field({ label: 'Image provider' }, Select({
        value: pid, ariaLabel: 'Image provider',
        options: computed(() => list.get().map((p) => ({ value: p.id, label: p.name, hint: p.local && !app.isLauncher ? 'needs the launcher' : p.free ? 'free' : '' }))),
        onChange: setProvider
      })),
      Field({ label: 'Image model', hint: 'Optional. Empty lets the provider choose.' }, TextInput({
        value: (s.roles.image && s.roles.image.model) || '', size: 'md', mono: true, placeholder: 'automatic',
        onChange: (v) => { s.roles.image = { providerId: current(), model: v.trim() }; app.saveSettings(); }
      }))),
    () => h('p.set-note.dim', null, (list.get().find((p) => p.id === pid.get()) || {}).note || ''),
    () => (pid.get() === 'a1111' ? Field({ label: 'Automatic1111 / Forge URL' }, TextInput({ value: s.imageProviders.a1111.baseUrl, mono: true, onChange: (v) => { s.imageProviders.a1111.baseUrl = v.trim(); app.saveSettings(); } })) : null),
    () => (pid.get() === 'swarmui' ? Field({ label: 'SwarmUI URL' }, TextInput({ value: s.imageProviders.swarmui.baseUrl, mono: true, onChange: (v) => { s.imageProviders.swarmui.baseUrl = v.trim(); app.saveSettings(); } })) : null),
    () => (pid.get() === 'openrouter' ? Field({ label: 'Key from provider', hint: 'Uses the API key saved for this chat provider.' }, Select({
      value: s.imageProviders.openrouter.providerId, options: s.providers.filter((p) => p.kind === 'openrouter').map((p) => ({ value: p.id, label: p.name })),
      onChange: (v) => { s.imageProviders.openrouter.providerId = v; app.saveSettings(); }
    })) : null),
    h('div.set-row', null,
      Button({ label: 'Test with a 256 px image', icon: 'image', variant: 'ghost', size: 'sm', onClick: test, disabled: () => pid.get() === 'none' }),
      () => {
        const r = out.get();
        if (!r) return null;
        if (r.busy) return h('span.set-result', { 'data-ok': 'busy' }, Spinner({ size: 12 }), 'Painting...');
        return h('span.set-result', { 'data-ok': String(!!r.ok) }, r.src ? h('img.set-test-img', { src: r.src, alt: 'Test image' }) : icon('warn', { size: 14 }), h('span', null, r.text));
      }));
}

/**
 * The Models tab.
 * @param {object} app
 * @returns {{ el: HTMLElement, dispose: Function }}
 */
export function modelsPanel(app) {
  const providersBox = h('div.set-providers');
  const rows = [];
  const render = () => {
    providersBox.replaceChildren(...app.settings.providers.map((p) => providerCard(app, p, render)));
  };
  const addMenu = (e) => Menu(e.currentTarget, PROVIDER_TEMPLATES.map((t) => ({
    label: t.name, hint: t.useProxy ? 'local' : t.kind === 'mock' ? 'offline' : '',
    onClick: async () => {
      const p = providerFromTemplate(t.id, { id: uniqueProviderId(app.settings.providers, t.id) });
      if (app.settings.providers.some((x) => x.name === p.name)) p.name = `${p.name} ${p.id.split('-').pop()}`;
      app.settings.providers.push(p);
      await app.saveSettings();
      render();
      toast(`${t.name} added`, { tone: 'ok', ms: 1800 });
    }
  })), { label: 'Add provider' });

  const writer = roleRow(app, 'writer', 'Writer', 'Prose and roleplay.');
  const utility = roleRow(app, 'utility', 'Utility', 'Structured data, summaries, the world director.');
  const vision = roleRow(app, 'vision', 'Vision', 'Reads pictures you drop in.');
  rows.push(writer, utility, vision);
  const offSettings = app.on('settings:changed', () => rows.forEach((r) => r.refresh()));

  const budget = signal(Number(app.settings.contextBudget) || 0);
  // Roles first: "who writes my story" is the question this tab is opened for; providers are setup.
  const el = h('div.set-models', null,
    section('Roles', 'Which model does which job. Utility and vision use the writer unless you pick one.',
      h('div.set-roles', null, writer.row, utility.row, vision.row)),
    section('Providers', 'Where the words come from. Free routes need no key.',
      providersBox,
      h('div.set-row', null, (() => {
        const b = Button({ label: 'Add provider', icon: 'plus', variant: 'ghost', size: 'sm', onClick: addMenu });
        b.dataset.action = 'add-provider';
        return b;
      })())),
    section('Context budget', 'How much story the model reads per request. Automatic uses the model\'s context, capped at 32k tokens.',
      Slider({
        value: budget, min: 0, max: 131072, step: 1024, ariaLabel: 'Context budget',
        format: (v) => (v ? `${Math.round(v / 1024)}k tokens` : 'Automatic'),
        onCommit: (v) => { app.settings.contextBudget = v; app.saveSettings(); }
      })),
    imageSection(app));
  render();
  return { el, dispose: offSettings };
}

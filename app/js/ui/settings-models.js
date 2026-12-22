// Settings > Models: the Setup box (what works, check again, one fix per problem; ui/setup.js),
// who does which job (roles: writer, helper, eyes via the shared model picker), where the words
// come from (providers: add from template, edit, key, test, remove), how much the model remembers
// (context budget), and the Pictures section (settings-pictures.js). Plain words first, the
// technical term in brackets or a hint (SPEC 6.21).

import {
  h, signal, Button, IconButton, Field, TextInput, Toggle, Slider, Badge, Menu, Spinner, icon, confirmDialog, toast
} from './kit.js';
import { PROVIDER_TEMPLATES, providerFromTemplate, templateFor, chat } from '../core/llm.js';
import { getKey, setKey, clearKey } from '../core/settings.js';
import { pickHordeModels } from '../core/context.js';
import { demoHandler } from '../core/demo.js';
import { needsLauncher } from './shell-models.js';
import { startOpenRouterLogin } from './oauth.js';
import { picturesSection } from './settings-pictures.js';
import { setupSection } from './setup.js';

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
    Field({ label: 'Address (base URL)', hint: 'Where the program answers: its OpenAI-compatible /v1 address.' }, TextInput({ value: p.baseUrl, size: 'sm', mono: true, onChange: (v) => { p.baseUrl = v.trim(); save(); } })),
    h('div.set-toggles', null,
      Field({ label: 'Go through the launcher (proxy)', inline: true, hint: 'For programs on this PC that block the browser.' }, Toggle({ checked: !!p.useProxy, onChange: (v) => { p.useProxy = v; save(); rerender(); } })),
      Field({ label: 'Show words as they arrive (streaming)', inline: true }, Toggle({ checked: p.streaming !== false, onChange: (v) => { p.streaming = v; save(); } })))) : null);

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
        Button({ label: 'Test', icon: 'zap', size: 'sm', variant: 'ghost', onClick: test, disabled: launcher, title: launcher ? 'Start Story Forge with the launcher to reach this program' : 'See which models it has and send one short message' }),
        IconButton({ icon: 'edit', title: 'Edit', size: 'sm', active: editing, onClick: () => editing.set(!editing.peek()) }),
        IconButton({ icon: 'trash', title: 'Remove', size: 'sm', variant: 'danger', onClick: remove, class: 'set-remove' }))),
    tpl.note ? h('p.set-note.dim', null, tpl.note) : null,
    launcher ? h('p.set-note.set-warn', null, icon('info', { size: 14 }), h('span', null, 'Story Forge was opened without its launcher, so programs on this PC cannot be reached. Start Story Forge with StoryForge.cmd.')) : null,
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
    const r = app.settings.roles[role];
    // The second opinion never falls back to the writer: unset means quick checks only.
    if (role === 'critic' && (!r || !r.providerId)) { text.set('None'); info.set('Quick checks only: no model reads the replies'); return; }
    text.set(await app.modelLabel(role));
    if (role === 'image') return;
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
      role === 'critic' ? Button({ label: 'None', size: 'sm', variant: 'quiet', class: 'set-critic-none', onClick: async () => { app.settings.roles[role] = null; await app.saveSettings(); refresh(); } }) : null,
      Button({ label: 'Change', size: 'sm', variant: 'ghost', icon: 'cpu', onClick: () => app.openModelSwitch({ role }) })));
  refresh();
  return { row, refresh };
}

/**
 * The owner forges on this PC (0.5.0): the Backroom advisor (the second opinion) and the picture
 * reader share the graphics card, so the launcher starts one and stops the other through the
 * forge's own CLI. Shown only when the launcher knows the forge.
 */
function forgesSection(app) {
  const box = h('div.set-forges');
  let busyStart = false;
  const line = (label, s) => h('div.set-forge-line', null,
    h('span', { class: ['set-forge-dot', s && s.up ? 'is-up' : s && s.loading ? 'is-loading' : 'is-down'] }),
    h('strong', null, label),
    h('span.dim', null, s && s.up ? `running${s.model ? `: ${s.model}` : ''}` : s && s.loading ? 'loading its model' : 'not running'));
  const idle = (s) => !(s && (s.up || s.loading)); // a loading server is on its way: no second start
  const start = async (target, btn) => {
    if (busyStart) return;
    busyStart = true;
    btn.disabled = true;
    toast(target === 'text' ? 'Starting the second opinion (a cold start can take minutes)...' : 'Starting the picture reader (a cold start can take minutes)...', { ms: 4000 });
    try {
      const res = await app.ctx.fetchImpl('api/forges/backroom/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ target })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.ok === false) throw new Error((j.error && j.error.message) || `the launcher answered ${res.status}`);
      toast(target === 'text' ? 'The second opinion is up.' : 'The picture reader is up.', { tone: 'ok', ms: 2400 });
    } catch (err) {
      toast(`It did not start: ${err && err.message ? err.message : err}`, { tone: 'error', ms: 6000 });
    } finally {
      busyStart = false;
      btn.disabled = false;
      refresh();
    }
  };
  const refresh = async () => {
    let j = null;
    try {
      const res = await app.ctx.fetchImpl('api/forges', { headers: { Accept: 'application/json' } });
      j = res.ok ? await res.json() : null;
    } catch {
      j = null;
    }
    const b = j && j.backroom;
    if (!b || !b.found) { box.replaceChildren(); el.hidden = true; return; }
    el.hidden = false;
    const textBtn = Button({ label: 'Start the second opinion', size: 'sm', variant: 'ghost', class: 'set-forge-text', onClick: () => start('text', textBtn) });
    const visBtn = Button({ label: 'Start the picture reader', size: 'sm', variant: 'ghost', class: 'set-forge-vision', onClick: () => start('vision', visBtn) });
    box.replaceChildren(
      line('Backroom (second opinion)', b.text),
      line('Picture reader', b.vision),
      h('div.set-row', null, idle(b.text) ? textBtn : null, idle(b.vision) ? visBtn : null,
        Button({ label: 'Check again', size: 'sm', variant: 'quiet', onClick: () => refresh() })),
      ...(b.preset ? [h('p.faint', null, `Its preset "${b.preset.name}" leads every second-opinion call.`)] : []));
  };
  const el = section('Local forges', 'The Backroom forge on this PC: one model at a time on the graphics card. Starting one stops the other.', box);
  el.hidden = true;
  refresh();
  return el;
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

  const writer = roleRow(app, 'writer', 'Writer', 'Writes the story and plays the characters.');
  const utility = roleRow(app, 'utility', 'Helper (utility)', 'Quick jobs: summaries, character sheets, the world director.');
  const vision = roleRow(app, 'vision', 'Eyes (vision)', 'Looks at pictures you drop in.');
  const critic = roleRow(app, 'critic', 'Second opinion (critic)', 'Reads each reply for refusals, softened scenes and broken character (the Backroom forge). Settings > Chat sets what it does.');
  rows.push(writer, utility, vision, critic);
  const offSettings = app.on('settings:changed', () => rows.forEach((r) => r.refresh()));
  const setup = setupSection(app);

  const budget = signal(Number(app.settings.contextBudget) || 0);
  // Setup first (does it work?), then roles: "who writes my story" is the question this tab is
  // opened for; providers are the plumbing.
  const el = h('div.set-models', null,
    setup.el,
    section('Who does which job (roles)', 'The writer does the writing. The helper and the eyes use the writer unless you pick another model.',
      h('div.set-roles', null, writer.row, utility.row, vision.row, critic.row)),
    section('Where the words come from (providers)', 'Services and programs that run the models. The free ones need no key (a key is a password for apps).',
      providersBox,
      h('div.set-row', null, (() => {
        const b = Button({ label: 'Add provider', icon: 'plus', variant: 'ghost', size: 'sm', onClick: addMenu });
        b.dataset.action = 'add-provider';
        return b;
      })())),
    section('How much the model remembers at once (context budget)', 'How much of the story goes with each request. Automatic uses what the model can take, up to 128k tokens (about 96,000 words, a whole novel). On a paid model a long story then costs more per reply: set a size here to spend less. A preset can carry its own context size (Presets > samplers), which may go higher; this budget still caps everything.',
      Slider({
        value: budget, min: 0, max: 1048576, step: 1024, ariaLabel: 'Context budget',
        format: (v) => (v ? `${Math.round(v / 1024)}k tokens` : 'Automatic'),
        onCommit: (v) => { app.settings.contextBudget = v; app.saveSettings(); }
      })),
    forgesSection(app),
    picturesSection(app, section));
  render();
  return { el, dispose: () => { offSettings(); setup.dispose(); } };
}

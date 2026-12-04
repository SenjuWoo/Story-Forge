// First-run onboarding: a centred full-screen flow in three short steps (how to write, how far the
// story may go, the look). Skippable; re-openable from Settings > Data. Every choice applies live;
// finishing marks settings.onboarded and lands on Home.

import { h, signal, clear, Button, TextInput, Segmented, Slider, Toggle, Field, Chips, Spinner, Badge, icon, toast } from '../kit.js';
import { providerFromTemplate } from '../../core/llm.js';
import { setKey, getKey } from '../../core/settings.js';
import { DEFAULT_RATING_ID } from '../../data/index.js';
import { startOpenRouterLogin } from '../oauth.js';
import { RatingCards, THEME_OPTIONS, previewTheme } from '../settings-ui.js';

const LOCAL_TEMPLATES = [
  { id: 'lmstudio', name: 'LM Studio' }, { id: 'ollama', name: 'Ollama' }, { id: 'koboldcpp', name: 'KoboldCpp' }
];

function ensureProvider(app, templateId) {
  let p = app.settings.providers.find((x) => x.id === templateId || x.templateId === templateId);
  if (!p) {
    p = providerFromTemplate(templateId);
    app.settings.providers.push(p);
  }
  return p;
}

function routeOf(app) {
  const id = app.settings.roles.writer && app.settings.roles.writer.providerId;
  const p = app.settings.providers.find((x) => x.id === id);
  if (!p) return 'horde';
  if (p.kind === 'mock') return 'demo';
  if (p.kind === 'openrouter') return 'openrouter';
  if (p.kind === 'horde') return 'horde';
  return 'local';
}

function stepWrite(app, route) {
  const s = app.settings;
  const choose = (r, providerId) => {
    route.set(r);
    s.roles.writer = { providerId, model: '' };
    app.saveSettings();
  };
  const hasKey = signal(!!getKey('openrouter', app.keyStorage));
  const keyDraft = signal('');
  const localPick = signal(LOCAL_TEMPLATES.find((t) => s.providers.some((p) => p.id === t.id && p.id === s.roles.writer?.providerId))?.id || 'lmstudio');
  const detect = signal(null); // { busy } | { results: [{ id, name, count }] }

  const runDetect = async () => {
    detect.set({ busy: true });
    const results = [];
    for (const t of LOCAL_TEMPLATES) {
      const p = ensureProvider(app, t.id);
      let count = -1;
      try { count = (await app.ctx.models(p.id, { refresh: true })).length; } catch { count = -1; }
      results.push({ id: p.id, name: t.name, count });
    }
    detect.set({ results });
    const found = results.find((r) => r.count > 0);
    if (found) { localPick.set(found.id); choose('local', found.id); }
  };

  const card = (id, ic, title, lines, extra, onPick) => h('div.onb-route', {
    role: 'radio', tabindex: '0', 'aria-checked': () => String(route.get() === id), dataset: { route: id },
    onClick: (e) => { if (!e.target.closest('input, button:not(.onb-route-pick), a, .sf-seg')) onPick(); },
    onKeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onPick(); } }
  },
  h('div.onb-route-head', null, h('span.onb-route-icon', null, icon(ic, { size: 20 })), h('h3', null, title), h('span.onb-route-check', { 'aria-hidden': 'true' }, icon('check', { size: 14 }))),
  h('ul.onb-route-lines', null, lines.map((l) => h('li', null, l))),
  extra);

  const commitKey = () => {
    const v = keyDraft.peek().trim();
    if (!v) return;
    setKey('openrouter', v, app.keyStorage);
    keyDraft.set('');
    hasKey.set(true);
    choose('openrouter', ensureProvider(app, 'openrouter').id);
    toast('Key saved in this browser', { tone: 'ok', ms: 1800 });
  };

  return h('div.onb-step', null,
    h('h2.onb-title', { id: 'onb-title' }, 'How do you want to write?'),
    h('p.onb-lede', null, 'Pick a route. You can switch any time from the model chip at the top.'),
    h('div.onb-routes', { role: 'radiogroup', 'aria-labelledby': 'onb-title' },
      card('horde', 'users', 'Instant and free', ['AI Horde: no key, no account', 'Community GPUs run by volunteers', 'Slower; the queue is shown while you wait'], null,
        () => choose('horde', ensureProvider(app, 'horde').id)),
      card('openrouter', 'key', 'OpenRouter', ['The free router, or any of hundreds of models', 'One key; free models cost nothing'],
        h('div.onb-route-extra', null, () => (hasKey.get()
          ? h('div.row.gap-2', null, Badge({ label: 'key saved', tone: 'ok', icon: 'key' }))
          : h('div.col.gap-2', null,
            Button({ label: 'Sign in with OpenRouter', icon: 'key', variant: 'primary', size: 'sm', onClick: () => { choose('openrouter', ensureProvider(app, 'openrouter').id); startOpenRouterLogin(); } }),
            h('div.row.gap-2', null,
              TextInput({ value: keyDraft, type: 'password', size: 'sm', mono: true, placeholder: 'or paste sk-or-...', ariaLabel: 'OpenRouter key', onEnter: commitKey }),
              Button({ label: 'Save', size: 'sm', variant: 'ghost', onClick: commitKey })),
            h('a.onb-link', { href: 'https://openrouter.ai/keys', target: '_blank', rel: 'noopener noreferrer' }, 'Get a key', icon('external', { size: 12 }))))),
        () => choose('openrouter', ensureProvider(app, 'openrouter').id)),
      card('local', 'cpu', 'Local model', ['LM Studio, Ollama or KoboldCpp on this PC', 'Private, offline, no limits'],
        h('div.onb-route-extra', null,
          Segmented({ value: localPick, size: 'sm', ariaLabel: 'Local server', options: LOCAL_TEMPLATES.map((t) => ({ value: t.id, label: t.name })), onChange: (v) => choose('local', ensureProvider(app, v).id) }),
          app.isLauncher
            ? h('div.row.gap-2.onb-detect', null,
              Button({ label: 'Detect', icon: 'search', size: 'sm', variant: 'ghost', onClick: runDetect }),
              () => {
                const d = detect.get();
                if (!d) return null;
                if (d.busy) return Spinner({ size: 14, label: 'Probing local servers' });
                return h('span.onb-detect-out', null, d.results.map((r) => `${r.name}: ${r.count > 0 ? `${r.count} model${r.count === 1 ? '' : 's'}` : 'not running'}`).join(' · '));
              })
            : h('p.onb-note', null, icon('info', { size: 14 }), h('span', null, 'Needs the launcher: start Story Forge with StoryForge.cmd so the page can reach servers on this PC.'))),
        () => choose('local', ensureProvider(app, localPick.peek()).id)),
      card('demo', 'wifi-off', 'Offline demo', ['No model at all', 'A built-in stand-in writes so you can explore', 'Not real AI writing'], null,
        () => choose('demo', ensureProvider(app, 'mock').id))));
}

function stepRating(app) {
  const d = app.settings.defaults;
  if (!d.ratingId) d.ratingId = DEFAULT_RATING_ID;
  return h('div.onb-step', null,
    h('h2.onb-title', null, 'How far may the story go?'),
    h('p.onb-lede', null, 'This is the default for new stories. Every story can change it, and every directive is yours to edit in Presets.'),
    RatingCards(app, { value: d.ratingId, onChange: (id) => { d.ratingId = id; app.saveSettings(); } }),
    h('h3.onb-sub', null, 'Prose style'),
    Chips({
      value: d.styleId, required: true, ariaLabel: 'Prose style',
      options: app.presets.list('style').map((st) => ({ value: st.id, label: st.name, hint: st.summary || '' })),
      onChange: (v) => { d.styleId = v; app.saveSettings(); }
    }));
}

function stepLook(app) {
  const ui = app.settings.ui;
  const theme = signal(ui.themeId);
  return h('div.onb-step', null,
    h('h2.onb-title', null, 'How should it look?'),
    h('p.onb-lede', null, 'OLED keeps true black. Paper is for daylight.'),
    h('div.onb-themes', { role: 'radiogroup', 'aria-label': 'Theme' },
      THEME_OPTIONS.map((t) => h('button.onb-theme', {
        type: 'button', role: 'radio', 'aria-checked': () => String(theme.get() === t.value), dataset: { theme: t.value },
        onClick: () => { theme.set(t.value); previewTheme(app, t.value); app.saveSettings(); }
      }, h('span.onb-theme-name', null, t.label), h('span.onb-theme-hint', null, t.hint)))),
    h('div.onb-look', null,
      Field({ label: 'Text size' }, Slider({ value: Number(ui.textSize) || 18, min: 14, max: 26, step: 1, format: (v) => `${v} px`, ariaLabel: 'Text size', onChange: (v) => { ui.textSize = v; app.applyUi(); }, onCommit: () => app.saveSettings() })),
      h('p.read.no-lead.onb-sample', null, 'The lamp on the point had been dark for eleven years, and still the harbour watched it every night.'),
      Field({ label: 'Typewriter', hint: 'Streamed text arrives at a reading pace.', inline: true }, Toggle({ checked: !!ui.typewriter, onChange: (v) => { ui.typewriter = v; app.saveSettings(); } })),
      Field({ label: 'Living images', hint: 'Pictures breathe and drift.', inline: true }, Toggle({ checked: !!ui.livingImages, onChange: (v) => { ui.livingImages = v; app.saveSettings(); } }))));
}

let open = null;

/**
 * Show the onboarding flow (one at a time). Resolves when it closes.
 * @param {object} app
 * @returns {Promise<void>}
 */
export function showOnboarding(app) {
  if (open) return open.done;
  const step = signal(0);
  const route = signal(routeOf(app));
  const steps = [() => stepWrite(app, route), () => stepRating(app), () => stepLook(app)];
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });

  const finish = async (skipped) => {
    app.settings.onboarded = true;
    await app.saveSettings();
    clear(overlay);
    overlay.remove();
    open = null;
    if (!skipped) toast('All set. Forge something.', { tone: 'ok', ms: 2400 });
    if (!globalThis.location.hash || globalThis.location.hash === '#/' || skipped === false) app.navigate('#/home');
    resolveDone();
  };

  const body = h('div.onb-body', null, () => steps[step.get()]());
  const overlay = h('div.onb', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up Story Forge' },
    h('header.onb-top', null,
      h('span.onb-brand', null, h('span.shell-brand-dot', { 'aria-hidden': 'true' }), 'Story Forge'),
      h('ol.onb-dots', { 'aria-label': 'Progress' }, [0, 1, 2].map((i) => h('li', { 'aria-current': () => (step.get() === i ? 'step' : null), class: () => ({ done: step.get() > i }) }, h('span.sr-only', null, `Step ${i + 1}`)))),
      Button({ label: 'Skip', variant: 'quiet', size: 'sm', onClick: () => finish(true), class: 'onb-skip' })),
    body,
    h('footer.onb-foot', null,
      Button({ label: 'Back', variant: 'ghost', icon: 'arrow-left', onClick: () => step.set(Math.max(0, step.peek() - 1)), disabled: () => step.get() === 0, class: 'onb-back' }),
      h('span.onb-count.faint', null, () => `${step.get() + 1} of 3`),
      Button({
        label: () => (step.get() === 2 ? 'Start writing' : 'Next'), variant: 'primary', iconRight: 'arrow-right', class: 'onb-next',
        onClick: () => (step.peek() === 2 ? finish(false) : step.set(step.peek() + 1))
      })));
  globalThis.document.body.appendChild(overlay);
  setTimeout(() => overlay.querySelector('.onb-route[aria-checked="true"], .onb-next')?.focus(), 0);
  open = { done, overlay };
  return done;
}

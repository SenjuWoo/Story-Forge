// First run (SPEC 6.21): one screen. Story Forge looks at what runs on this PC (through the
// launcher), picks the best route for words, pictures and voice, proves the words with one short
// line, and shows a live checklist. Each line has "Change" for the detailed choices (the route
// cards, the picture settings, the voice); "Stories and look" keeps the rating, prose style and
// theme. One big Start. Skippable; re-openable from Settings > Data. Finishing marks
// settings.onboarded and lands on Home.

import { h, signal, clear, Button, TextInput, Segmented, Slider, Toggle, Field, Chips, Spinner, Badge, Modal, icon, toast } from '../kit.js';
import { providerFromTemplate } from '../../core/llm.js';
import { setKey, getKey } from '../../core/settings.js';
import { DEFAULT_RATING_ID, SETUP_WORDS } from '../../data/index.js';
import { startOpenRouterLogin } from '../oauth.js';
import { RatingCards, THEME_OPTIONS, previewTheme } from '../settings-ui.js';
import { SetupChecklist, runSetupCheck, openVoiceChoice, openStImport } from '../setup.js';

const LOCAL_TEMPLATES = [
  { id: 'lmstudio', name: 'LM Studio' }, { id: 'ollama', name: 'Ollama' }, { id: 'koboldcpp', name: 'KoboldCpp' }
];
const ROUTE_WORDS = {
  horde: 'AI Horde: free, no account (volunteer GPUs)',
  openrouter: 'OpenRouter (one key, free models included)',
  local: 'a model on this PC',
  demo: 'the offline demo (no real AI writing)'
};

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

/** The four routes for words (the detailed choices behind Words > Change). */
function wordsChoices(app, route, onPicked) {
  const s = app.settings;
  const choose = (r, providerId) => {
    route.set(r);
    s.roles.writer = { providerId, model: '' };
    app.saveSettings();
    onPicked(r);
  };
  const hasKey = signal(!!getKey('openrouter', app.keyStorage));
  const keyDraft = signal('');
  const localPick = signal(LOCAL_TEMPLATES.find((t) => s.providers.some((p) => p.id === t.id && p.id === s.roles.writer?.providerId))?.id || 'lmstudio');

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

  return h('div.onb-detail.onb-words', null,
    h('p.onb-detail-q', { id: 'onb-words-q' }, 'Where should the words come from?'),
    h('div.onb-routes', { role: 'radiogroup', 'aria-labelledby': 'onb-words-q' },
      card('horde', 'users', 'Instant and free', ['AI Horde: no key, no account', 'Volunteers lend their GPUs', 'Slower; you see your place in the queue'], null,
        () => choose('horde', ensureProvider(app, 'horde').id)),
      card('openrouter', 'key', 'OpenRouter', ['Free models, or hundreds of paid ones', 'One key (an account password for apps)'],
        h('div.onb-route-extra', null, () => (hasKey.get()
          ? h('div.row.gap-2', null, Badge({ label: 'key saved', tone: 'ok', icon: 'key' }))
          : h('div.col.gap-2', null,
            Button({ label: 'Sign in with OpenRouter', icon: 'key', variant: 'primary', size: 'sm', onClick: () => { choose('openrouter', ensureProvider(app, 'openrouter').id); startOpenRouterLogin(); } }),
            h('div.row.gap-2', null,
              TextInput({ value: keyDraft, type: 'password', size: 'sm', mono: true, placeholder: 'or paste sk-or-...', ariaLabel: 'OpenRouter key', onEnter: commitKey }),
              Button({ label: 'Save', size: 'sm', variant: 'ghost', onClick: commitKey })),
            h('a.onb-link', { href: 'https://openrouter.ai/keys', target: '_blank', rel: 'noopener noreferrer' }, 'Get a key', icon('external', { size: 12 }))))),
        () => choose('openrouter', ensureProvider(app, 'openrouter').id)),
      card('local', 'cpu', 'On this PC', ['LM Studio, Ollama or KoboldCpp (a local model)', 'Private, offline, no limits'],
        h('div.onb-route-extra', null,
          Segmented({ value: localPick, size: 'sm', ariaLabel: 'Program on this PC', options: LOCAL_TEMPLATES.map((t) => ({ value: t.id, label: t.name })), onChange: (v) => choose('local', ensureProvider(app, v).id) }),
          app.isLauncher ? null
            : h('p.onb-note', null, icon('info', { size: 14 }), h('span', null, 'Needs the launcher: start Story Forge with StoryForge.cmd so the page can reach programs on this PC.'))),
        () => choose('local', ensureProvider(app, localPick.peek()).id)),
      card('demo', 'wifi-off', 'Offline demo', ['No model at all', 'A built-in stand-in writes so you can look around', 'Not real AI writing'], null,
        () => choose('demo', ensureProvider(app, 'mock').id))));
}

/** Rating, prose style and look (the detailed choices behind "Stories and look"). */
function lookChoices(app) {
  const d = app.settings.defaults;
  if (!d.ratingId) d.ratingId = DEFAULT_RATING_ID;
  const ui = app.settings.ui;
  const theme = signal(ui.themeId);
  return h('div.onb-detail.onb-looks', null,
    h('h3.onb-sub', null, 'How far may stories go? (the rating)'),
    h('p.onb-lede.onb-lede-left', null, 'The default for new stories. Every story can change it, and every directive is yours to edit in Presets.'),
    RatingCards(app, { value: d.ratingId, onChange: (id) => { d.ratingId = id; app.saveSettings(); } }),
    h('h3.onb-sub', null, 'How it reads (prose style)'),
    Chips({
      value: d.styleId, required: true, ariaLabel: 'Prose style',
      options: app.presets.list('style').map((st) => ({ value: st.id, label: st.name, hint: st.summary || '' })),
      onChange: (v) => { d.styleId = v; app.saveSettings(); }
    }),
    h('h3.onb-sub', null, 'How it looks (theme)'),
    h('div.onb-themes', { role: 'radiogroup', 'aria-label': 'Theme' },
      THEME_OPTIONS.map((t) => h('button.onb-theme', {
        type: 'button', role: 'radio', 'aria-checked': () => String(theme.get() === t.value), dataset: { theme: t.value },
        onClick: () => { theme.set(t.value); previewTheme(app, t.value); app.saveSettings(); }
      }, h('span.onb-theme-name', null, t.label), h('span.onb-theme-hint', null, t.hint)))),
    h('div.onb-look', null,
      Field({ label: 'Text size' }, Slider({ value: Number(ui.textSize) || 18, min: 14, max: 26, step: 1, format: (v) => `${v} px`, ariaLabel: 'Text size', onChange: (v) => { ui.textSize = v; app.applyUi(); }, onCommit: () => app.saveSettings() })),
      h('p.read.no-lead.onb-sample', null, 'The lamp on the point had been dark for eleven years, and still the harbour watched it every night.'),
      Field({ label: 'Typewriter', hint: 'Text arrives at a reading pace while it is written.', inline: true }, Toggle({ checked: !!ui.typewriter, onChange: (v) => { ui.typewriter = v; app.saveSettings(); } })),
      Field({ label: 'Living images', hint: 'Pictures breathe and drift.', inline: true }, Toggle({ checked: !!ui.livingImages, onChange: (v) => { ui.livingImages = v; app.saveSettings(); } }))));
}

/** The picture settings (Settings > Models > Pictures) in a dialog. */
async function openPictureChoice(app, onClose) {
  const { picturesSection } = await import('../settings-pictures.js');
  await app.css('view-settings');
  const section = (title, sub, ...children) => h('section.set-section', null,
    h('header.set-section-head', null, h('h2.set-h', null, title), sub ? h('p.set-sub.dim', null, sub) : null), ...children);
  Modal({ title: 'Who paints the pictures', size: 'lg', icon: 'image', body: h('div.set-models', null, picturesSection(app, section)), actions: [{ label: 'Done', variant: 'primary' }], onClose });
}

let open = null;

/**
 * Show the first-run screen (one at a time). Resolves when it closes. On a real first run (no
 * earlier check, the writer still the shipped AI Horde default, not the demo or self-test) the plan
 * is applied as soon as it is made; otherwise the screen only shows what it found and what works
 * now. Start or Skip during the check stops it without applying anything more.
 * @param {object} app
 * @param {{ detect?: () => Promise<object|null>, apply?: boolean, prove?: object }} [opts] detect:
 *   replaces the launcher call (self-test); apply: force or forbid applying the plan; prove:
 *   replaces the proofs (self-test, see runSetupCheck)
 * @returns {Promise<void>}
 */
export function showOnboarding(app, opts = {}) {
  if (open) return open.done;
  app.css('setup');
  const route = signal(routeOf(app));
  const detail = signal(null); // 'words' | 'look' | null
  const lines = signal({});
  const checking = signal(true);
  let plan = null;
  let ctl = new AbortController();
  let userPicked = false;
  const ephemeral = !!(app.flags && (app.flags.selftest || app.flags.demo));
  // Apply what was found only on a real first run: never checked before, and the writer is still
  // the shipped default (AI Horde, no model). "Reset onboarding" on a set-up library only checks.
  const writer = app.settings.providers.find((p) => p.id === app.settings.roles.writer?.providerId);
  const pristine = !app.settings.setup && (!writer || (writer.kind === 'horde' && !app.settings.roles.writer.model));
  const apply = opts.apply !== undefined ? !!opts.apply : !ephemeral && pristine;
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });

  const check = (applyPlan) => {
    checking.set(true);
    return runSetupCheck(app, {
      signal: ctl.signal, apply: applyPlan, detect: opts.detect, prove: opts.prove, userChose: () => userPicked,
      onLines: (l) => lines.set({ ...lines.peek(), ...l })
    })
      .then((r) => { plan = r.plan; route.set(routeOf(app)); })
      .catch(() => {})
      .finally(() => checking.set(false));
  };
  check(apply);
  // Check again: on a first run it may switch to what was started since (LM Studio opened after the
  // first look), unless the user picked a route by hand; otherwise it only checks.
  const recheck = () => {
    if (checking.peek()) return;
    ctl = new AbortController();
    check(apply && !userPicked);
  };

  const finish = async (skipped) => {
    ctl.abort();
    app.settings.onboarded = true;
    await app.saveSettings();
    clear(overlay);
    overlay.remove();
    open = null;
    if (!skipped) toast('All set. Forge something.', { tone: 'ok', ms: 2400 });
    if (!globalThis.location.hash || globalThis.location.hash === '#/' || skipped === false) app.navigate('#/home');
    resolveDone();
  };

  const picked = (r) => {
    userPicked = true;
    lines.set({ ...lines.peek(), words: { area: 'words', state: r === 'horde' || r === 'demo' ? 'ok' : 'unchecked', sentence: `You chose ${ROUTE_WORDS[r]}.`, fix: r === 'local' ? 'Start the program and load a model; Settings > Models > Setup checks it.' : '' } });
  };
  const change = (area) => {
    if (area === 'words') detail.set(detail.peek() === 'words' ? null : 'words');
    else if (area === 'pictures') openPictureChoice(app);
    else if (area === 'voice') openVoiceChoice(app, plan);
  };

  const d = app.settings.defaults;
  const lookLine = () => {
    const rating = app.presets.get('rating', d.ratingId || DEFAULT_RATING_ID);
    const style = app.presets.get('style', d.styleId);
    const theme = THEME_OPTIONS.find((t) => t.value === app.settings.ui.themeId);
    return [rating && rating.name, style && style.name, theme && `${theme.label} theme`].filter(Boolean).join(' · ');
  };

  const body = h('div.onb-body', null,
    h('div.onb-step.onb-one', null,
      h('h2.onb-title', { id: 'onb-title' }, 'Let\'s get you writing'),
      h('p.onb-lede', null, 'Story Forge is checking what this PC can do. Press Start when it looks right; everything can be changed later in Settings.'),
      app.isLauncher ? null : h('p.onb-note.onb-nolauncher', null, icon('info', { size: 14 }), h('span', null, SETUP_WORDS.noLauncher)),
      SetupChecklist({ lines, onChange: change }),
      () => (detail.get() === 'words' ? wordsChoices(app, route, picked) : null),
      h('div.setup-line.onb-more', { dataset: { area: 'look' } },
        h('span.setup-mark', { 'aria-hidden': 'true' }, icon('palette', { size: 16 })),
        h('div.setup-text', null,
          h('div.setup-head', null, h('strong.setup-title', null, 'Stories and look'), h('span.setup-hint.faint', null, 'how far stories may go, how they read, the theme')),
          h('p.setup-sentence', null, () => { app.revision?.get?.(); detail.get(); return lookLine(); })),
        h('div.setup-actions', null, Button({ label: 'Change', size: 'sm', variant: 'ghost', class: 'setup-change onb-more-change', onClick: () => detail.set(detail.peek() === 'look' ? null : 'look') }))),
      () => (detail.get() === 'look' ? lookChoices(app) : null),
      h('div.onb-st', null,
        Button({ label: 'Bring my SillyTavern', icon: 'upload', variant: 'ghost', size: 'sm', class: 'onb-st-open', onClick: () => openStImport(app) }),
        h('span.faint', null, 'Characters, lorebooks, personas, groups and presets come over in one go.'))));

  const overlay = h('div.onb', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up Story Forge' },
    h('header.onb-top', null,
      h('span.onb-brand', null, h('span.shell-brand-dot', { 'aria-hidden': 'true' }), 'Story Forge'),
      h('span.grow'),
      Button({ label: 'Skip', variant: 'quiet', size: 'sm', onClick: () => finish(true), class: 'onb-skip' })),
    body,
    h('footer.onb-foot.onb-foot-one', null,
      h('span.faint.onb-foot-note', null, () => (checking.get() ? h('span.row.gap-2', null, Spinner({ size: 12 }), 'Checking; you can start any time.') : 'Ready.')),
      Button({ label: 'Check again', icon: 'refresh', variant: 'ghost', size: 'sm', class: 'onb-recheck', onClick: recheck, disabled: () => checking.get(), title: 'Look for programs on this PC again (start LM Studio, Ollama or SwarmUI first)' }),
      Button({ label: 'Start', variant: 'primary', size: 'lg', iconRight: 'arrow-right', class: 'onb-start', onClick: () => finish(false) })));
  globalThis.document.body.appendChild(overlay);
  setTimeout(() => overlay.querySelector('.onb-start')?.focus(), 0);
  open = { done, overlay };
  return done;
}

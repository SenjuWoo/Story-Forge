// Model picker (provider + searchable model list with free / unmoderated / vision / image-output
// filters, context length, price per 1M tokens, live AI Horde workers and queue) and the model
// quick-switch dialog. The picker is reused by Settings and onboarding.

import { h, signal, icon, Select, TextInput, Chips, Badge, Spinner, Button, Modal, toast } from './kit.js';
import { pickHordeModels } from '../core/context.js';
import { resolveRole } from '../core/settings.js';
import { compactNumber } from './shell-topbar.js';

const MAX_ROWS = 150;

/** USD per 1M tokens -> "$0.15" / "free" / "". */
export function priceLabel(m) {
  if (!m) return '';
  if (m.free || (m.pricePrompt === 0 && m.priceCompletion === 0)) return 'free';
  const f = (v) => (v === null || v === undefined ? '?' : v < 0.01 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`);
  if (m.pricePrompt === null && m.priceCompletion === null) return '';
  return `${f(m.pricePrompt)} / ${f(m.priceCompletion)} per 1M`;
}

/**
 * Filter and search a model list. Pure.
 * @param {object[]} list ModelInfo[]
 * @param {{ query?: string, filters?: string[] }} opts filters: free | unmoderated | vision | image
 * @returns {object[]}
 */
export function filterModels(list, { query = '', filters = [] } = {}) {
  const q = String(query || '').toLowerCase().trim();
  return (list || []).filter((m) => {
    if (filters.includes('free') && !m.free) return false;
    if (filters.includes('unmoderated') && m.moderated !== false) return false;
    if (filters.includes('vision') && !m.vision) return false;
    if (filters.includes('image') && !m.imageOutput) return false;
    if (!q) return true;
    return `${m.id} ${m.name || ''}`.toLowerCase().includes(q);
  });
}

/** Text for the "automatic" choice of a provider. */
export function autoLabel(provider) {
  if (!provider) return 'Automatic';
  if (provider.kind === 'horde') return 'Automatic: the three busiest community models';
  if (provider.kind === 'openrouter') return 'Free router (openrouter/free)';
  if (provider.kind === 'mock') return 'Offline demo (built-in stand-in)';
  return 'Automatic: the first model the server lists';
}

/** True when the provider cannot work on this page (proxy needed, no launcher). */
export function needsLauncher(app, provider) {
  return !!provider && !!provider.useProxy && !app.isLauncher;
}

/**
 * The picker element. Calls onChange({ providerId, model }) on every pick.
 * @param {object} app
 * @param {{ providerId: string, model: string, onChange: Function, filters?: string[], allowProviderChange?: boolean }} opts
 * @returns {HTMLElement}
 */
export function ModelPicker(app, { providerId, model = '', onChange, filters: initialFilters = [], allowProviderChange = true }) {
  const pid = signal(providerId || app.settings.providers[0]?.id || '');
  const selected = signal(model || '');
  const query = signal('');
  const filters = signal(initialFilters);
  const state = signal({ loading: false, list: [], error: null });
  let reqSeq = 0;

  const provider = () => app.settings.providers.find((p) => p.id === pid.get()) || null;

  const load = async (refresh = false) => {
    const p = app.settings.providers.find((x) => x.id === pid.peek());
    const my = ++reqSeq;
    if (!p) { state.set({ loading: false, list: [], error: null }); return; }
    if (needsLauncher(app, p)) { state.set({ loading: false, list: [], error: null, launcher: true }); return; }
    state.set({ loading: true, list: state.peek().list, error: null });
    try {
      const list = await app.ctx.models(p.id, { refresh });
      if (my === reqSeq) state.set({ loading: false, list: Array.isArray(list) ? list : [], error: null });
    } catch (err) {
      if (my === reqSeq) state.set({ loading: false, list: [], error: err });
    }
  };

  const pick = (m) => {
    selected.set(m);
    onChange?.({ providerId: pid.peek(), model: m });
  };

  const providerSelect = Select({
    value: pid,
    ariaLabel: 'Provider',
    options: app.settings.providers.map((p) => ({ value: p.id, label: p.name || p.id, hint: needsLauncher(app, p) ? 'needs the launcher' : '' })),
    onChange: () => { selected.set(''); query.set(''); onChange?.({ providerId: pid.peek(), model: '' }); load(); },
    disabled: !allowProviderChange
  });

  const row = (m) => {
    const q = m.queue;
    return h('button.mp-row', {
      type: 'button', role: 'option', 'aria-selected': () => String(selected.get() === m.id), dataset: { model: m.id },
      onClick: () => pick(m.id)
    },
    h('span.mp-row-main', null,
      h('span.mp-row-name', null, m.name && m.name !== m.id ? m.name : m.id),
      m.name && m.name !== m.id ? h('span.mp-row-id.mono', null, m.id) : null),
    h('span.mp-row-meta', null,
      m.free ? Badge({ label: 'free', tone: 'accent' }) : null,
      m.moderated === false ? Badge({ label: 'unmoderated' }) : null,
      m.vision ? Badge({ label: 'vision' }) : null,
      m.imageOutput ? Badge({ label: 'image' }) : null,
      m.context ? h('span.mp-meta.mono', { title: 'Context length' }, `${compactNumber(m.context)} ctx`) : null,
      !m.free && priceLabel(m) ? h('span.mp-meta.mono', { title: 'Price prompt / completion per 1M tokens' }, priceLabel(m)) : null,
      q ? h('span.mp-meta.mono', { title: 'AI Horde workers / queued requests' }, `${q.workers || 0} workers · ${q.queued || 0} queued`) : null));
  };

  const listEl = h('div.mp-list', { role: 'listbox', 'aria-label': 'Models' }, () => {
    const p = provider();
    const st = state.get();
    if (!p) return h('div.mp-note', null, 'Add a provider in Settings first.');
    if (st.launcher) {
      return h('div.mp-note', null, icon('info', { size: 16 }),
        h('span', null, `${p.name} runs on this PC and is reached through the Story Forge launcher. Start Story Forge with StoryForge.cmd (or python server/storyforge.py serve) to use it.`));
    }
    const rows = [h('button.mp-row.mp-row-auto', {
      type: 'button', role: 'option', 'aria-selected': () => String(selected.get() === ''), dataset: { model: '' }, onClick: () => pick('')
    }, h('span.mp-row-main', null, h('span.mp-row-name', null, autoLabel(p)),
      p.kind === 'horde' && st.list.length ? h('span.mp-row-id', null, pickHordeModels(st.list).map((m) => m.id).join(', ')) : null))];
    if (p.kind === 'mock') return rows;
    if (st.error) {
      const ex = app.explainError(st.error);
      rows.push(h('div.mp-note.mp-error', null, icon('warn', { size: 16 }), h('span', null, h('strong', null, ex.title), ' ', ex.body),
        Button({ label: 'Retry', size: 'sm', variant: 'ghost', icon: 'refresh', onClick: () => load(true) })));
      return rows;
    }
    if (st.loading && !st.list.length) { rows.push(h('div.mp-note', null, Spinner({ size: 14 }), h('span', null, 'Loading models...'))); return rows; }
    const shown = filterModels(st.list, { query: query.get(), filters: filters.get() });
    if (!st.list.length) rows.push(h('div.mp-note', null, 'The server lists no models. Load a model there, then refresh.'));
    else if (!shown.length) rows.push(h('div.mp-note', null, 'No model matches the search and filters.'));
    for (const m of shown.slice(0, MAX_ROWS)) rows.push(row(m));
    if (shown.length > MAX_ROWS) rows.push(h('div.mp-note', null, `${shown.length - MAX_ROWS} more. Narrow the search to see them.`));
    return rows;
  });

  const hordeSummary = () => {
    const p = provider();
    const st = state.get();
    if (!p || p.kind !== 'horde' || !st.list.length) return null;
    const workers = st.list.reduce((n, m) => n + ((m.queue && m.queue.workers) || 0), 0);
    const queued = st.list.reduce((n, m) => n + ((m.queue && m.queue.queued) || 0), 0);
    return h('div.mp-horde', null, icon('users', { size: 14 }),
      h('span', null, `${st.list.length} community models online, ${workers} workers, ${queued} requests queued. Free and keyless; a busy queue can take a minute.`));
  };

  const el = h('div.mp', null,
    h('div.mp-head', null,
      h('div.mp-provider', null, providerSelect),
      TextInput({ value: query, type: 'search', placeholder: 'Search models', ariaLabel: 'Search models', onInput: (v) => query.set(v) }),
      (() => {
        const b = Button({ icon: 'refresh', title: 'Refresh the model list', variant: 'ghost', onClick: () => load(true) });
        b.dataset.tipPos = 'left'; // a centred tip would poke out of the modal and add a scrollbar
        return b;
      })()),
    h('div.mp-filters', null, Chips({
      multiple: true, value: filters, size: 'sm', ariaLabel: 'Filters',
      options: [{ value: 'free', label: 'Free' }, { value: 'unmoderated', label: 'Unmoderated' }, { value: 'vision', label: 'Vision' }, { value: 'image', label: 'Image output' }]
    })),
    hordeSummary,
    listEl,
    () => (state.get().loading && state.get().list.length ? h('div.mp-refreshing', null, Spinner({ size: 12 }), 'Refreshing') : null));
  load();
  return el;
}

/**
 * Quick model switch for a role (default writer). Each pick is saved to settings.roles[role].
 * @param {object} app
 * @param {{ role?: 'writer'|'utility'|'vision'|'critic' }} [opts]
 */
export function openModelSwitch(app, { role = 'writer' } = {}) {
  let current;
  try { current = resolveRole(app.settings, role); } catch { current = { providerId: app.settings.providers[0]?.id, model: '' }; }
  const roleRef = app.settings.roles[role];
  const save = ({ providerId, model }) => {
    app.settings.roles[role] = { providerId, model };
    app.saveSettings();
  };
  const titles = { writer: 'Writing model', utility: 'Utility model', vision: 'Vision model', critic: 'Second opinion model' };
  // The second opinion starts from the Backroom forge's server when one is set up (0.5.0).
  const forge = role === 'critic' && !roleRef?.providerId ? (app.settings.providers || []).find((p) => p && (p.templateId === 'backroom' || p.id === 'backroom')) : null;
  const picker = ModelPicker(app, {
    providerId: roleRef?.providerId || (forge && forge.id) || current.providerId,
    model: roleRef?.providerId ? roleRef.model || '' : current.model || '',
    filters: role === 'vision' ? ['vision'] : [],
    onChange: save
  });
  return Modal({
    title: titles[role] || 'Model', icon: 'cpu', size: 'lg', class: 'shell-modelswitch',
    body: [
      h('p.dim.mp-intro', null, role === 'writer'
        ? 'Writes prose and roleplay. Your pick is saved at once; keys and providers live in Settings.'
        : role === 'critic'
          ? 'Reads each reply and flags refusals, softened scenes, your turn taken and broken character. It never writes replies. Your pick is saved at once.'
          : 'Used for this job only. Your pick is saved at once.'),
      picker
    ],
    actions: [
      { label: 'Provider settings', variant: 'quiet', icon: 'settings', onClick: () => { app.navigate('#/settings?tab=models'); } },
      { label: 'Done', variant: 'primary', autofocus: true, onClick: () => { toast('Model saved', { tone: 'ok', ms: 1800 }); } }
    ]
  });
}

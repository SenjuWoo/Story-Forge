// Setup screens (SPEC 6.21): the live checklist (Words, Pictures, Voice) used by the first-run
// screen and the Setup box in Settings > Models, the check itself, and the "Bring my SillyTavern"
// sheet. Decisions live in core/setup.js and core/st-import.js; this file only draws and wires.

import { h, signal, effect, onCleanup, Button, Spinner, Meter, Segmented, Select, TextInput, Toggle, Modal, icon, toast } from './kit.js';
import { detectServers, makePlan, applyPlan, proveText, provePicture, statusFrom } from '../core/setup.js';
import {
  launcherSource, filesSource, scanStFiles, runStImport, defaultSelection, scanCounts, normalizeLedger, loadChatIoModule
} from '../core/st-import.js';
import { getKey } from '../core/settings.js';
import { migrateProject, touch } from '../core/schema.js';
import { nowIso } from '../core/util.js';
import { mergeScripts } from '../core/regex.js';
import { SETUP_WORDS, ST_IMPORT } from '../data/index.js';
import { savePreset } from './presets-io.js';

const AREAS = [
  { id: 'words', title: SETUP_WORDS.words, hint: SETUP_WORDS.wordsHint, icon: 'feather' },
  { id: 'pictures', title: SETUP_WORDS.pictures, hint: SETUP_WORDS.picturesHint, icon: 'image' },
  { id: 'voice', title: SETUP_WORDS.voice, hint: SETUP_WORDS.voiceHint, icon: 'volume' }
];
const LOCAL_PICTURES = ['swarmui', 'comfyui', 'a1111'];

const hasKeyFor = (app) => (id) => !!getKey(id, app.keyStorage);

/**
 * What works right now, from the settings and the last check (no network): `{ words, pictures,
 * voice, problems, checkedAt }`, each area `{ ok, state: 'ok'|'unchecked'|'problem'|'off', label,
 * fix }`. The Setup box in Settings > Models draws this; other views may read it too.
 * @param {object} app
 * @returns {{ words: object, pictures: object, voice: object, problems: object[], checkedAt: string|null }}
 */
export function setupStatus(app) {
  return statusFrom(app.settings, app.settings.setup || null, { launcher: !!app.isLauncher, hasKey: hasKeyFor(app) });
}

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// app.settings and its nested objects (defaults, ui, each provider) are held by reference all over
// the app: a plan is merged into them in place. Plain objects are merged key by key, the providers
// list only gains the providers it lacks (applyPlan never edits an existing one), anything else
// that changed is assigned. Nothing is removed.
function syncInto(target, src) {
  for (const [k, v] of Object.entries(src)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const cur = target[k];
    if (k === 'providers' && Array.isArray(cur) && Array.isArray(v)) {
      for (const p of v) if (p && !cur.some((x) => x && x.id === p.id)) cur.push(p);
    } else if (isPlain(cur) && isPlain(v)) syncInto(cur, v);
    else if (!same(cur, v)) target[k] = v;
  }
}
function adopt(app, next) {
  syncInto(app.settings, next);
}

function lineFor(area, patch) {
  return { area, state: 'busy', sentence: 'Looking...', fix: '', ...patch };
}

/**
 * Run the check: detect (with the launcher), plan, optionally apply the plan (first run), prove the
 * words and, for a picture server on this PC, one small picture (`pictures: 'all'` paints one with
 * an online service too; false skips it). `onLines` receives the live state of the three lines.
 * Records the result in settings.setup. Never throws.
 *
 * Stopping is safe at any moment: after `signal` aborts nothing more is applied, nothing is
 * recorded as failed and the check does not write settings.setup (a candidate already put in place
 * stays, unproven). `userChose()` returning true (the user picked a route meanwhile) ends the words
 * part without touching the writer again.
 * @param {object} app
 * @param {{ signal?: AbortSignal, apply?: boolean, pictures?: boolean|'all', detect?: () => Promise<object|null>,
 *   onLines?: (lines: object) => void, userChose?: () => boolean, prove?: { text?: Function, picture?: Function } }} [opts]
 *   `prove` replaces proveText / provePicture (self-test).
 * @returns {Promise<{ detect: object|null, plan: object, lines: object, stopped: boolean }>}
 */
export async function runSetupCheck(app, { signal: sig, apply = false, pictures = true, detect, onLines, userChose = () => false, prove = {} } = {}) {
  const lines = { words: lineFor('words'), pictures: lineFor('pictures'), voice: lineFor('voice') };
  let userWords = false; // the user picked a route: their Words line is theirs, never pushed over
  const push = () => {
    if (!onLines) return;
    const out = { ...lines };
    if (userWords) delete out.words;
    onLines(out);
  };
  const stopped = () => !!(sig && sig.aborted);
  const testText = prove.text || proveText;
  const testPicture = prove.picture || provePicture;
  push();
  const found = detect ? await detect().catch(() => null)
    : app.isLauncher ? await detectServers({ fetchImpl: app.ctx.fetchImpl, signal: sig }) : null;
  const plan = makePlan(found, app.settings, { hasKey: hasKeyFor(app) });
  const record = { at: nowIso(), plan: { problems: plan.problems.map(({ area, server, message, fix }) => ({ area, server, message, fix })) } };
  const unchecked = (area, sentence) => lineFor(area, { state: 'unchecked', sentence });
  const halt = () => {
    for (const a of ['words', 'pictures', 'voice']) if (lines[a].state === 'busy') lines[a] = unchecked(a, 'Not checked: stopped. Settings > Models > Setup checks it again.');
    push();
    return { detect: found, plan, lines, stopped: true };
  };
  if (stopped()) return halt();

  // ----- words
  if (apply) {
    let chosen = null;
    for (const c of plan.textCandidates) {
      if (stopped() || userChose()) break;
      adopt(app, applyPlan(app.settings, { text: c }, { picture: false, voice: false }));
      if (c.route === 'horde' || c.route === 'demo') { chosen = { c }; break; }
      lines.words = lineFor('words', { sentence: `Trying ${c.sentence.replace(/^found /, '')}...` });
      push();
      const r = await testText(app.ctx, { signal: sig, timeoutMs: 45000 });
      if (r.ok) { chosen = { c, r }; break; }
      if (stopped() || userChose()) break; // an abort is not a failure of this server
      record.plan.problems.push({ area: 'words', server: c.server ? c.server.name : c.providerId, message: r.cause, fix: r.cause });
    }
    if (stopped()) return halt();
    if (chosen && !userChose()) {
      record.text = { ok: true };
      lines.words = lineFor('words', { state: 'ok', sentence: cap(chosen.c.sentence) + (chosen.r ? ` (answered in ${chosen.r.seconds} s)` : '') });
    } else {
      userWords = true; // the user picked a route meanwhile; their line stays as they set it
    }
  } else {
    const r = await testText(app.ctx, { signal: sig, timeoutMs: 45000 });
    if (stopped()) return halt();
    record.text = r.ok ? { ok: true } : { ok: false, cause: r.cause };
    const better = !r.ok ? plan.textCandidates.find((c) => c.route === 'local') : null;
    lines.words = r.ok
      ? lineFor('words', { state: 'ok', sentence: `Works: answered in ${r.seconds} s${r.model ? ` (${r.model})` : ''}.` })
      : lineFor('words', { state: 'problem', sentence: r.cause, fix: better ? `Or use what was found: ${better.sentence.replace(/^found /, '')}.` : '', use: better || null });
  }
  push();

  // ----- pictures
  if (apply) adopt(app, applyPlan(app.settings, plan, { text: false, voice: false }));
  const pid = (app.settings.roles.image && app.settings.roles.image.providerId) || 'pollinations';
  if (pid === 'none') {
    lines.pictures = lineFor('pictures', { state: 'off', sentence: 'Pictures are turned off.' });
  } else if (pictures === 'all' || (pictures && LOCAL_PICTURES.includes(pid))) {
    lines.pictures = lineFor('pictures', { sentence: apply ? `${cap(plan.picture.sentence)}: painting a small test picture...` : 'Painting a small test picture...' });
    push();
    const r = await testPicture(app.ctx, { signal: sig });
    if (stopped()) return halt();
    record.picture = r.ok ? { ok: true } : { ok: false, cause: r.cause };
    lines.pictures = r.ok
      ? lineFor('pictures', { state: 'ok', sentence: `${apply ? cap(plan.picture.sentence) : 'Works'}: a test picture in ${r.seconds} s.`, assetDataUrl: r.asset && r.asset.dataUrl })
      : lineFor('pictures', { state: 'problem', sentence: r.cause });
  } else {
    // An online service is not painted on every first run: it works whenever the internet does.
    lines.pictures = lineFor('pictures', { state: 'ok', sentence: `${cap(apply ? plan.picture.sentence : pictureName(pid))}.` });
  }
  push();

  // ----- voice (nothing to prove: the browser's voice always works, a server was just seen)
  if (apply) adopt(app, applyPlan(app.settings, plan, { text: false, picture: false }));
  const server = app.settings.speech && app.settings.speech.engine === 'server';
  lines.voice = lineFor('voice', { state: server && !app.isLauncher ? 'problem' : 'ok', sentence: cap(server ? (plan.voice.engine === 'server' ? plan.voice.sentence : 'a speech server') : SETUP_WORDS.browserVoice) + '.' });
  push();

  app.settings.setup = record;
  await app.saveSettings();
  return { detect: found, plan, lines, stopped: false };
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const PICTURE_NAMES = { pollinations: SETUP_WORDS.freePictures, swarmui: 'SwarmUI', comfyui: 'ComfyUI', a1111: 'Stable Diffusion WebUI', openrouter: 'OpenRouter', horde: 'AI Horde' };
const pictureName = (id) => PICTURE_NAMES[id] || id;

/**
 * The three live lines. `lines` is a signal of `{ words, pictures, voice }` (runSetupCheck's
 * onLines), `onChange(area)` opens the detailed choices for one line.
 * @param {{ lines: object, onChange: (area: string) => void, onUse?: (area: string, choice: object) => void }} opts
 * @returns {HTMLElement}
 */
export function SetupChecklist({ lines, onChange, onUse }) {
  const mark = (state) => {
    if (state === 'busy') return Spinner({ size: 16, label: 'Checking' });
    if (state === 'ok') return icon('check', { size: 16 });
    if (state === 'off') return icon('x', { size: 16 });
    if (state === 'unchecked') return icon('info', { size: 16 });
    return icon('warn', { size: 16 });
  };
  return h('ul.setup-list', { 'aria-live': 'polite' }, AREAS.map((a) => h('li.setup-line', { 'data-area': a.id, 'data-state': () => (lines.get()[a.id] || {}).state || 'busy' },
    h('span.setup-mark', { 'aria-hidden': 'true' }, () => mark((lines.get()[a.id] || {}).state || 'busy')),
    h('div.setup-text', null,
      h('div.setup-head', null, h('strong.setup-title', null, a.title), h('span.setup-hint.faint', null, a.hint)),
      h('p.setup-sentence', null, () => (lines.get()[a.id] || {}).sentence || 'Looking...'),
      () => {
        const l = lines.get()[a.id] || {};
        return l.fix ? h('p.setup-fix', null, icon('arrow-right', { size: 12 }), h('span', null, l.fix)) : null;
      }),
    h('div.setup-actions', null,
      () => {
        const l = lines.get()[a.id] || {};
        return l.use && onUse ? Button({ label: 'Use it', size: 'sm', variant: 'primary', class: 'setup-use', onClick: () => onUse(a.id, l.use) }) : null;
      },
      Button({ label: 'Change', size: 'sm', variant: 'ghost', class: 'setup-change', onClick: () => onChange(a.id) })))));
}

/** Lines from a stored status (no check run): what the Setup box shows before "Check everything again". */
export function linesFromStatus(status) {
  const out = {};
  for (const a of AREAS) {
    const s = status[a.id];
    const sentence = s.state === 'ok' ? `${cap(s.label)}: works.` : s.state === 'unchecked' ? `${cap(s.label)}: not checked yet.` : cap(s.label);
    out[a.id] = { area: a.id, state: s.state, sentence, fix: s.fix };
  }
  return out;
}

/**
 * The voice choices in a small dialog: the browser's voice, or a speech server found on this PC.
 * @param {object} app
 * @param {object|null} plan the last plan (its found voice servers are offered)
 */
export function openVoiceChoice(app, plan) {
  const servers = (plan && plan.found && plan.found.voice) || [];
  const s = app.settings;
  const value = signal(s.speech && s.speech.engine === 'server' ? 'server' : 'browser');
  const url = signal((s.speechProviders && s.speechProviders.server && s.speechProviders.server.baseUrl) || '');
  const save = async () => {
    const next = applyPlan(s, value.peek() === 'server'
      ? { voice: { engine: 'server', baseUrl: url.peek().trim(), kind: (s.speechProviders?.server?.kind) || 'openai', model: s.speechProviders?.server?.model || '' } }
      : { voice: { engine: 'browser' } }, { text: false, picture: false });
    if (value.peek() === 'browser') next.speech = { ...(next.speech || {}), engine: 'browser' };
    adopt(app, next);
    await app.saveSettings();
  };
  Modal({
    title: 'Who reads the story aloud', size: 'md', icon: 'volume',
    body: h('div.setup-voice', null,
      Segmented({ value, ariaLabel: 'Voice', options: [{ value: 'browser', label: 'Browser voice' }, { value: 'server', label: 'Speech server (text to speech)' }] }),
      () => (value.get() === 'server' ? h('div.setup-voice-server', null,
        servers.length ? h('div.row.gap-2', null, servers.map((v) => Button({ label: v.name, size: 'sm', variant: 'ghost', onClick: () => url.set(v.url.replace(/\/v1$/, '')) }))) : h('p.faint', null, app.isLauncher ? 'No speech server was found running on this PC. Kokoro, AllTalk and XTTS work; start one and check again.' : 'Needs the launcher to reach a speech server on this PC.'),
        TextInput({ value: url, mono: true, size: 'sm', placeholder: 'http://127.0.0.1:8880', ariaLabel: 'Speech server address' })) : h('p.faint', null, 'Works everywhere with no setup. Voices and speed are in Settings > Interface.'))),
    actions: [{ label: 'Done', variant: 'primary', onClick: save }]
  });
}

/**
 * The Setup box at the top of Settings > Models: the status lines, "Check everything again", one
 * fix per problem, and "Bring my SillyTavern".
 * @param {object} app
 * @param {{ onChange?: (area: string) => void }} [opts]
 * @returns {{ el: HTMLElement, dispose: Function }}
 */
export function setupSection(app, { onChange } = {}) {
  const lines = signal(linesFromStatus(setupStatus(app)));
  const busy = signal(false);
  const when = signal(setupStatus(app).checkedAt);
  const problems = signal(setupStatus(app).problems);
  let lastPlan = null;
  let ctl = null;
  const check = () => {
    if (busy.peek()) return;
    busy.set(true);
    ctl = new AbortController();
    runSetupCheck(app, { signal: ctl.signal, pictures: 'all', onLines: (l) => lines.set({ ...lines.peek(), ...l }) })
      .then((r) => { lastPlan = r.plan; problems.set(r.plan.problems); when.set(app.settings.setup && app.settings.setup.at); })
      .catch((err) => app.showError(err))
      .finally(() => busy.set(false));
  };
  const change = (area) => {
    if (onChange) return onChange(area);
    if (area === 'voice') return openVoiceChoice(app, lastPlan);
    const target = globalThis.document.querySelector(area === 'pictures' ? '.set-models [data-section="pictures"], .set-models .set-section:last-child' : '.set-models [data-role="writer"]');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return undefined;
  };
  const use = async (area, choice) => {
    adopt(app, applyPlan(app.settings, { text: choice }, { picture: false, voice: false }));
    await app.saveSettings();
    toast(`Now writing with ${choice.sentence.replace(/^found /, '')}`, { tone: 'ok' });
    check();
  };
  const el = h('section.set-section.setup-box', { dataset: { section: 'setup' } },
    h('header.set-section-head', null,
      h('h2.set-h', null, 'Setup'),
      h('p.set-sub.dim', null, 'What works right now. "Check everything again" looks for programs on this PC and sends one short test.')),
    SetupChecklist({ lines, onChange: change, onUse: use }),
    () => {
      const list = problems.get().filter((p) => p.area === 'launcher' || !['words', 'pictures', 'voice'].includes(p.area) || p.server);
      return list.length ? h('ul.setup-problems', null, list.map((p) => h('li', null, icon('warn', { size: 12 }), h('span', null, p.server ? `${p.server}: ` : '', p.fix || p.message)))) : null;
    },
    h('div.setup-foot', null,
      Button({ label: () => (busy.get() ? 'Checking...' : 'Check everything again'), icon: 'refresh', variant: 'primary', size: 'sm', class: 'setup-check', onClick: check, disabled: () => busy.get() }),
      Button({ label: 'Bring my SillyTavern', icon: 'upload', variant: 'ghost', size: 'sm', class: 'setup-st', onClick: () => openStImport(app) }),
      h('span.faint.setup-when', null, () => (when.get() ? `Last checked ${new Date(when.get()).toLocaleString()}` : 'Not checked yet'))),
    app.isLauncher ? null : h('p.set-note.set-warn', null, icon('info', { size: 14 }), h('span', null, SETUP_WORDS.noLauncher)));
  app.css('setup');
  return { el, dispose: () => { if (ctl) ctl.abort(); } };
}

// ---------------------------------------------------------------------------------------------
// Bring my SillyTavern
// ---------------------------------------------------------------------------------------------

const SELECT_ROWS = [
  { key: 'characters', label: 'Characters', kinds: ['characters'] },
  { key: 'worlds', label: 'Lorebooks (world info)', kinds: ['worlds'] },
  { key: 'personas', label: 'Personas (you)', kinds: ['personas'] },
  { key: 'groups', label: 'Groups', kinds: ['groups'] },
  { key: 'chats', label: 'Chats', kinds: ['chats', 'group chats'] },
  { key: 'presets', label: 'Chat presets (prompt and sampler)', kinds: ['OpenAI Settings'] },
  { key: 'samplers', label: 'Sampler presets (randomness settings)', kinds: ['TextGen Settings'] },
  { key: 'regex', label: 'Regex scripts (global)', kinds: ['regex'] },
  { key: 'quickReplies', label: 'Quick Reply sets', kinds: ['QuickReplies'] },
  { key: 'backgrounds', label: 'Backgrounds as places', kinds: ['backgrounds'] }
];

/** A sink that writes into this app: assets, presets, projects (the open one is saved in place). */
function appSink(app) {
  return {
    async saveAsset(asset) {
      const id = app.saveAsset(asset);
      await app.assetWritten(id);
      return id;
    },
    savePreset: (kind, draft) => savePreset(app, kind, draft),
    hasPreset: (kind, id) => !!(app.presets && app.presets.has(kind, id)),
    async loadProject(id) {
      const open = app.project.peek();
      if (open && open.id === id) return open;
      try {
        const doc = await app.store.get('projects', id);
        return doc ? migrateProject(doc) : null;
      } catch {
        return null;
      }
    },
    async saveProject(project) {
      touch(project);
      const open = app.project.peek();
      if (open && open.id === project.id) {
        await app.saveProject({ now: true });
        return open;
      }
      return app.addProject(project);
    }
  };
}

// Folders a dropped SillyTavern folder holds that are never SillyTavern data (and can be huge).
const SKIP_DIRS = /^(node_modules|\.git|\.github|src|plugins|backups?|_cache|_storage|_uploads|thumbnails|scripts|lib|css|img|locales|webfonts|sounds|tests?|docker|colab|default)$/i;

/** Files of dropped folders (FileSystemEntry), each with `relPath`, skipping SKIP_DIRS. */
async function filesFromEntries(entries, max = 50000) {
  const out = [];
  const walk = async (entry) => {
    if (out.length >= max) return;
    if (entry.isFile) {
      if (!/\.(png|json|jsonl|webp|jpe?g)$/i.test(entry.name)) return;
      const file = await new Promise((res) => entry.file(res, () => res(null)));
      if (file) {
        Object.defineProperty(file, 'relPath', { value: String(entry.fullPath || entry.name).replace(/^\/+/, '') });
        out.push(file);
      }
    } else if (entry.isDirectory && !SKIP_DIRS.test(entry.name)) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res) => reader.readEntries(res, () => res([])));
        if (!batch.length) break;
        for (const x of batch) await walk(x);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

async function stFind(app) {
  try {
    const res = await app.ctx.fetchImpl('api/st/find', { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const j = await res.json();
    return Array.isArray(j.found) ? j.found : [];
  } catch {
    return [];
  }
}

/**
 * The three-step "Bring my SillyTavern" sheet: where (a found folder, a pasted path, or files),
 * what (counts, ticks; characters to the shelf, the rest to one world), result (live progress, cancel,
 * what came over). Files dropped without the launcher go through the same core.
 * @param {object} app
 * @param {{ files?: File[], onDone?: (report: object) => void }} [opts]
 * @returns {{ close: Function }}
 */
export function openStImport(app, { files, onDone } = {}) {
  app.css('setup');
  const step = signal('where');
  const path = signal('');
  const found = signal(null);
  const err = signal('');
  const looking = signal(false);
  const state = { source: null, scan: null, personas: null, users: [] };
  const counts = signal({});
  const user = signal('');
  const sel = signal(defaultSelection());
  const chatsReady = signal(true);
  const progress = signal({ done: 0, total: 0, file: '' });
  const report = signal(null);
  let ctl = null;

  loadChatIoModule().then((m) => chatsReady.set(!!(m && typeof m.fromSillyTavernJsonl === 'function')));

  const toWhat = async (source) => {
    const scan = await source.scan();
    let personas = null;
    try { personas = await source.personas(scan); } catch { personas = null; }
    const c = scanCounts(scan, personas);
    if (!Object.values(c).some((n) => n > 0)) {
      err.set('Nothing from SillyTavern was found there. Pick the SillyTavern folder itself (the one with Start.bat), or its data/default-user folder.');
      return;
    }
    Object.assign(state, { source, scan, personas, users: scan.users || [] });
    user.set(scan.user || '');
    counts.set(c);
    step.set('what');
  };

  const look = async (p = path.peek(), u) => {
    if (!p.trim()) { err.set('Paste the SillyTavern folder (the one with Start.bat in it).'); return; }
    err.set('');
    looking.set(true);
    try {
      await toWhat(launcherSource({ fetchImpl: app.ctx.fetchImpl, path: p.trim(), user: u }));
    } catch (e) {
      err.set(e && e.message ? cap(e.message) : 'That folder could not be read.');
    } finally {
      looking.set(false);
    }
  };

  const fromFiles = async (list) => {
    const arr = Array.from(list || []);
    if (!arr.length) return;
    err.set('');
    looking.set(true);
    try {
      const scan = await scanStFiles(arr);
      await toWhat(filesSource(scan));
    } catch (e) {
      err.set(e && e.message ? cap(e.message) : 'Those files could not be read.');
    } finally {
      looking.set(false);
    }
  };

  const run = async () => {
    step.set('run');
    ctl = new AbortController();
    let ledgerDoc = null;
    try { ledgerDoc = await app.store.get('settings', ST_IMPORT.ledgerId); } catch { ledgerDoc = null; }
    try {
      const r = await runStImport({
        source: state.source, scan: state.scan, selection: sel.peek(), sink: appSink(app),
        ledger: normalizeLedger(ledgerDoc), defaults: app.settings.defaults, signal: ctl.signal,
        onProgress: (p) => progress.set(p)
      });
      try { await app.store.put('settings', ST_IMPORT.ledgerId, r.ledger); } catch (e) { app.showError(e); }
      if (r.regexScripts && r.regexScripts.length) {
        // SillyTavern's global regex scripts join the app's own (same id: replaced).
        const merged = mergeScripts(app.settings.regexScripts, r.regexScripts);
        app.settings.regexScripts = merged.list;
        r.regexMerged = { added: merged.added, replaced: merged.replaced };
        try { await app.saveSettings(); } catch (e) { app.showError(e); }
      }
      report.set(r);
      step.set('done');
      if (onDone) onDone(r);
    } catch (e) {
      err.set(e && e.message ? e.message : 'The import stopped.');
      step.set('what');
    }
  };

  const filePickers = () => {
    const folder = h('input', { type: 'file', multiple: true, hidden: true, class: 'st-folder-input', onChange: (e) => fromFiles(e.currentTarget.files) });
    folder.setAttribute('webkitdirectory', '');
    const loose = h('input', { type: 'file', multiple: true, hidden: true, accept: '.png,.json,.jsonl,.webp', class: 'st-files-input', onChange: (e) => fromFiles(e.currentTarget.files) });
    return h('div.st-pick', null, folder, loose,
      Button({ label: 'Pick the SillyTavern folder', icon: 'folder', size: 'sm', variant: 'ghost', class: 'st-pick-folder', onClick: () => folder.click() }),
      Button({ label: 'Pick files', icon: 'upload', size: 'sm', variant: 'quiet', class: 'st-pick-files', onClick: () => loose.click() }),
      h('span.faint', null, 'or drop them here. Nothing is ever written to the SillyTavern folder.'));
  };

  const where = () => h('div.st-step', { dataset: { step: 'where' } },
    app.isLauncher
      ? h('div.st-where', null,
        () => {
          const list = found.get();
          if (list === null) return h('p.faint', null, Spinner({ size: 12 }), ' Looking in the usual places...');
          if (!list.length) return h('p.faint', null, 'No SillyTavern folder in the usual places. Paste its path below (the folder with Start.bat in it).');
          return h('div.st-found-list', null, list.map((f) => h('button.st-found', { type: 'button', onClick: () => { path.set(f.path); look(f.path); } },
            icon('folder', { size: 16 }), h('span.st-found-path.mono', null, f.path), h('span.faint', null, `${f.characters} character${f.characters === 1 ? '' : 's'}`))));
        },
        h('div.row.gap-2.st-path-row', null,
          TextInput({ value: path, mono: true, size: 'sm', placeholder: 'the SillyTavern folder', ariaLabel: 'SillyTavern folder', class: 'st-path', onEnter: () => look() }),
          Button({ label: () => (looking.get() ? 'Looking...' : 'Look'), variant: 'primary', size: 'sm', class: 'st-look', onClick: () => look(), disabled: () => looking.get() })))
      : h('p.set-note', null, icon('info', { size: 14 }), h('span', null, 'Without the launcher the page cannot open folders by path: pick the SillyTavern folder or drop its files here instead.')),
    filePickers(),
    () => (err.get() ? h('p.st-err', { role: 'alert' }, icon('warn', { size: 14 }), h('span', null, err.get())) : null));

  const what = () => {
    const c = counts.get();
    const n = (row) => row.kinds.reduce((s, k) => s + (c[k] || 0), 0);
    const skipped = Object.keys(ST_IMPORT.notNeeded).filter((k) => c[k]);
    return h('div.st-step', { dataset: { step: 'what' } },
      state.users.length > 1 ? h('div.row.gap-2', null, h('span', null, 'User folder'),
        Select({ value: user, size: 'sm', ariaLabel: 'User folder', options: state.users.map((u) => ({ value: u, label: u })), onChange: (u) => look(path.peek(), u) })) : null,
      h('ul.st-kinds', null, SELECT_ROWS.map((row) => {
        const count = n(row);
        return h('li.st-kind', { dataset: { kind: row.key } },
          Toggle({ checked: !!sel.peek()[row.key] && count > 0, disabled: !count, onChange: (v) => sel.set({ ...sel.peek(), [row.key]: v }) }),
          h('span.st-kind-label', null, row.label),
          h('span.st-kind-count.faint', null, String(count)),
          row.key === 'chats' && count && !chatsReady.get() ? h('span.st-kind-note.faint', null, 'listed as "not imported yet": chat import is not in this version') : null);
      })),
      skipped.length ? h('div.st-skipped', null, h('p.faint', null, 'Not needed in Story Forge:'),
        h('ul', null, skipped.map((k) => h('li.faint', null, `${k} (${c[k]}): ${ST_IMPORT.notNeeded[k]}`)))) : null,
      h('div.st-shape', null,
        h('p.st-shape-q', null, 'How it arrives'),
        h('p.faint', null, 'Characters land on your Home Characters shelf — never as stories. Lorebooks, personas, groups and chats go to one world (groups and chats get a playable copy of their people there).')),
      () => (err.get() ? h('p.st-err', { role: 'alert' }, icon('warn', { size: 14 }), h('span', null, err.get())) : null));
  };

  const running = () => {
    const meter = Meter({ value: 0, max: 1, label: 'Bringing it over', format: (v, m) => `${v} of ${m}` });
    onCleanup(meter, effect(() => { const p = progress.get(); meter.setValue(p.done, Math.max(1, p.total)); }));
    return h('div.st-step', { dataset: { step: 'run' } }, meter, h('p.faint.st-current', null, () => progress.get().file || 'Starting...'));
  };

  const done = () => {
    const r = report.get();
    if (!r) return null;
    const total = { imported: 0, already: 0, failed: 0, skipped: 0, notYet: 0 };
    for (const c of Object.values(r.counts)) for (const k of Object.keys(total)) total[k] += c[k] || 0;
    const failures = r.items.filter((i) => i.status === 'failed');
    return h('div.st-step', { dataset: { step: 'done' } },
      h('p.st-summary', null, r.cancelled ? 'Stopped. What came over so far is saved; run it again to bring the rest. ' : '',
        `${total.imported} brought over, ${total.already} already here`, total.failed ? `, ${total.failed} could not be read` : '',
        total.notYet ? `, ${total.notYet} chats not imported yet` : '', total.skipped ? `, ${total.skipped} not needed` : '', '.'),
      r.regexMerged ? h('p.faint.st-regex', null, `Regex scripts: ${r.regexMerged.added} added, ${r.regexMerged.replaced} replaced (Settings > Regex scripts).`) : null,
      h('table.st-table', null,
        h('thead', null, h('tr', null, ['What', 'New', 'Already here', 'Failed', 'Skipped'].map((t) => h('th', null, t)))),
        h('tbody', null, Object.entries(r.counts).map(([k, c]) => h('tr', { dataset: { kind: k } },
          h('td', null, ST_IMPORT.kinds[k] || k), h('td', null, String(c.imported)), h('td', null, String(c.already)),
          h('td', null, String(c.failed)), h('td', null, String(c.skipped + c.notYet)))))),
      failures.length ? h('details.st-failures', null, h('summary', null, `${failures.length} could not be read`),
        h('ul', null, failures.map((f) => h('li', null, h('span.mono', null, f.file), ': ', f.reason || 'failed')))) : null,
      r.projects.length ? h('div.st-projects', null, r.projects.map((p) => Button({
        label: `Open ${p.title}${p.libraryKind === 'characters' ? ' (your characters)' : ''}`, icon: 'book', size: 'sm', variant: 'ghost', class: 'st-open',
        onClick: () => { modal.close(); app.navigate(`#/p/${encodeURIComponent(p.id)}/codex`); }
      }))) : null);
  };

  const body = h('div.st-sheet', {
    onDragover: (e) => { if (step.peek() === 'where' && [...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); },
    onDrop: (e) => {
      if (step.peek() !== 'where') return;
      e.preventDefault();
      // A dropped folder arrives as one entry: walk it (the entries must be taken during the event).
      const entries = [...(e.dataTransfer?.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
      if (entries.some((x) => x.isDirectory)) { looking.set(true); filesFromEntries(entries).then(fromFiles, () => looking.set(false)); }
      else fromFiles(e.dataTransfer?.files);
    }
  },
  h('ol.st-steps', { 'aria-label': 'Steps' }, [['where', 'Where'], ['what', 'What'], ['done', 'Result']].map(([id, label]) => h('li', {
    'aria-current': () => (step.get() === id || (id === 'done' && step.get() === 'run') ? 'step' : null)
  }, label))),
  () => ({ where, what, run: running, done }[step.get()])());

  const modal = Modal({
    title: 'Bring my SillyTavern', size: 'lg', icon: 'upload', class: 'st-modal', body,
    onClose: () => { if (ctl) ctl.abort(); },
    actions: [
      { label: 'Back', variant: 'ghost', onClick: () => { step.set('where'); return false; }, disabled: () => step.get() !== 'what' },
      { label: () => (step.get() === 'run' ? 'Cancel' : step.get() === 'done' ? 'Close' : 'Import'), variant: 'primary',
        disabled: () => step.get() === 'where',
        onClick: () => {
          if (step.peek() === 'what') { run(); return false; }
          if (step.peek() === 'run') { if (ctl) ctl.abort(); return false; }
          return undefined;
        } }
    ]
  });
  modal.panel.querySelectorAll('.sf-modal-foot .sf-btn').forEach((b, i) => b.classList.add(i ? 'st-run' : 'st-back'));

  if (files && files.length) fromFiles(files);
  else if (app.isLauncher) stFind(app).then((list) => { found.set(list); if (list.length === 1 && !path.peek()) path.set(list[0].path); });
  return { close: () => modal.close() };
}

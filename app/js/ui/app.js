// The `app` object every view receives (SPEC 7.4, docs/SHELL.md). createApp() wires the core
// objects (store, settings, presets, ctx) to signals, the debounced save queue, running tasks,
// errors, theme/accent, per-view CSS, events and commands. Project/library/asset operations live
// in shell-data.js; the shell (shell.js) fills in openModelSwitch/openContextInspector/setImmersive.
// Importing this module does nothing.

import { signal, toast, setAccent, isSignal } from './kit.js';
import { saveSettings as coreSaveSettings, resolveRole } from '../core/settings.js';
import { touch } from '../core/schema.js';
import { pickHordeModels } from '../core/context.js';
import { isAbortError } from '../core/util.js';
import { VERSION } from '../version.js';
import { explainError as explain } from './errors.js';
import { parseRoute, toHash } from './router.js';
import { installDataOps } from './shell-data.js';

/** localStorage key of the small settings.ui mirror read by index.html before first paint. */
export const UI_MIRROR_KEY = 'storyforge.ui';
const THEMES = ['oled', 'dusk', 'ember', 'paper'];
const SAVE_DEBOUNCE_MS = 800;
const UI_SANS = "'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, sans-serif";

// Errors already shown to the user by app.task: the global rejection handler skips them.
const reported = new WeakSet();

/** True when `err` was already explained to the user (app.task/showError). */
export function isReported(err) {
  return !!err && typeof err === 'object' && reported.has(err);
}

/** Mark an error as already shown, so global handlers stay quiet. */
export function markReported(err) {
  if (err && typeof err === 'object') reported.add(err);
}

/**
 * Index fields the library listing needs beyond indexProject (genres, cover, starter), written
 * after touch() so store.list() summaries carry them.
 * @param {object} p Project
 */
export function addListingIndex(p) {
  if (!p || !p.index) return p;
  p.index.genreIds = Array.isArray(p.settings && p.settings.genreIds) ? p.settings.genreIds.slice(0, 4) : [];
  p.index.coverAssetId = p.coverAssetId || null;
  p.index.premise = String(p.premise || p.logline || '').slice(0, 220);
  if (p.starterId) p.index.starterId = p.starterId;
  return p;
}

/**
 * Split text into speakable chunks (sentences, joined up to ~maxLen chars) so long narration does
 * not get cut off by speechSynthesis.
 * @param {string} text
 * @param {number} [maxLen=220]
 * @returns {string[]}
 */
export function speechChunks(text, maxLen = 220) {
  const clean = String(text || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…]+[.!?…]+["'”’)\]]*|[^.!?…]+$/g) || [clean];
  const out = [];
  let cur = '';
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length > maxLen) {
      if (cur) { out.push(cur); cur = ''; }
      for (let i = 0; i < s.length; i += maxLen) out.push(s.slice(i, i + maxLen));
      continue;
    }
    if ((cur + ' ' + s).trim().length > maxLen) { out.push(cur); cur = s; } else cur = (cur ? `${cur} ` : '') + s;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Build the app object.
 * @param {{ store: object, settings: object, presets: object, ctx: object, isLauncher?: boolean,
 *   ping?: object|null, keyStorage?: Storage, flags?: object, mirrorUi?: boolean }} deps
 * @returns {object} app (see docs/SHELL.md)
 */
export function createApp({ store, settings, presets, ctx, isLauncher = false, ping = null, keyStorage, flags = {}, mirrorUi = true }) {
  const listeners = new Map();
  const doc = globalThis.document;

  const app = {
    version: VERSION,
    ctx, store, settings, presets,
    isLauncher: !!isLauncher,
    ping,
    flags,
    keyStorage: keyStorage || null,
    /** signal: the open Project or null. */
    project: signal(null),
    /** signal: bumped on every saveProject() (projects are mutated in place). */
    revision: signal(0),
    /** signal: { name, projectId, params: { rest, query } }. */
    route: signal(parseRoute('')),
    /** signal: 'saved' | 'dirty' | 'saving' | 'error'. */
    saveState: signal('saved'),
    /** signal: running task records [{ id, label, started, status, stop }]. */
    tasks: signal([]),
    /** signal: the latest context report from ctx (context meter / inspector). */
    lastReport: signal(ctx ? ctx.lastReport || null : null),
    /** signal: true while the chrome is hidden (immersive mode). */
    immersive: signal(false)
  };

  // ------------------------------------------------------------------------------------------
  // Events
  // ------------------------------------------------------------------------------------------
  app.on = (event, fn) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event)?.delete(fn);
  };
  app.emit = (event, data) => {
    for (const fn of [...(listeners.get(event) || [])]) {
      try { fn(data); } catch (err) { globalThis.console?.error?.(`[storyforge] listener for ${event} failed`, err); }
    }
  };

  // Track the provider of the last failed call (errors.js names it) and the latest report.
  let lastErrorProviderId = null;
  if (ctx && typeof ctx.on === 'function') {
    ctx.on('call', (e) => {
      if (e.report) app.lastReport.set(e.report);
      if (e.phase === 'error') lastErrorProviderId = e.providerId || null;
      if (e.phase === 'start') lastErrorProviderId = null;
    });
  }

  // ------------------------------------------------------------------------------------------
  // Commands (palette)
  // ------------------------------------------------------------------------------------------
  const commands = new Map();
  app.commands = {
    /**
     * Register a palette command. `when()` (optional) hides it when false. Returns a disposer.
     * @param {{ id: string, title: string, hint?: string, icon?: string, run: Function, when?: Function }} cmd
     */
    register(cmd) {
      if (!cmd || !cmd.id || typeof cmd.run !== 'function') throw new Error('commands.register needs { id, title, run }');
      commands.set(cmd.id, cmd);
      return () => { if (commands.get(cmd.id) === cmd) commands.delete(cmd.id); };
    },
    /** Visible commands. */
    list() {
      return [...commands.values()].filter((c) => { try { return !c.when || c.when(); } catch { return false; } });
    }
  };

  // ------------------------------------------------------------------------------------------
  // Navigation and per-view CSS
  // ------------------------------------------------------------------------------------------
  app.navigate = (target, { replace = false } = {}) => {
    const hash = toHash(target, app.project.peek()?.id || null);
    const loc = globalThis.location;
    if (!loc) return;
    if (loc.hash === hash && !replace) { globalThis.dispatchEvent(new HashChangeEvent('hashchange')); return; }
    if (replace) {
      globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${loc.search}${hash}`);
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
    } else loc.hash = hash;
  };

  const cssLoads = new Map();
  app.css = (name) => {
    const safe = String(name || '').replace(/[^a-z0-9_-]/gi, '');
    if (!safe || !doc) return Promise.resolve();
    if (cssLoads.has(safe)) return cssLoads.get(safe);
    const p = new Promise((resolve) => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = `css/${safe}.css`;
      link.dataset.viewCss = safe;
      const done = () => { clearTimeout(t); resolve(); };
      const t = setTimeout(done, 2500);
      link.addEventListener('load', done, { once: true });
      link.addEventListener('error', done, { once: true });
      doc.head.appendChild(link);
    });
    cssLoads.set(safe, p);
    return p;
  };

  // ------------------------------------------------------------------------------------------
  // Settings, theme, accent, interface tokens
  // ------------------------------------------------------------------------------------------
  const writeMirror = () => {
    if (!mirrorUi) return;
    const ui = app.settings.ui || {};
    try {
      globalThis.localStorage?.setItem(UI_MIRROR_KEY, JSON.stringify({
        themeId: ui.themeId, textSize: ui.textSize, font: ui.font, reduceMotion: !!ui.reduceMotion, accent: ui.accent || null
      }));
    } catch { /* storage full or blocked: the mirror is only a paint hint */ }
  };

  /** Apply settings.ui to <html>: theme, reduce motion, reading size and face. */
  app.applyUi = () => {
    if (!doc) return;
    const root = doc.documentElement;
    const ui = app.settings.ui || {};
    root.setAttribute('data-theme', THEMES.includes(ui.themeId) ? ui.themeId : 'oled');
    if (ui.reduceMotion) root.setAttribute('data-reduce-motion', 'true');
    else root.removeAttribute('data-reduce-motion');
    const size = Number(ui.textSize) || 18;
    if (size !== 18) root.style.setProperty('--read-size', `${size}px`);
    else root.style.removeProperty('--read-size');
    if (ui.font === 'sans') root.style.setProperty('--font-read', UI_SANS);
    else root.style.removeProperty('--font-read');
    root.dataset.font = ui.font === 'sans' ? 'sans' : 'serif';
    applyAccent();
  };

  let manualAccent = null;
  /** The accent the shell would choose: settings override, else the open project's first genre. */
  app.autoAccent = () => {
    const ui = app.settings.ui || {};
    if (ui.accent && /^#[0-9a-f]{6}$/i.test(ui.accent)) return ui.accent;
    const p = app.project.peek();
    const g = p && p.settings && p.settings.genreIds && p.settings.genreIds[0];
    if (g && app.presets) {
      const genre = app.presets.get('genre', g);
      if (genre && genre.id === g && genre.accent) return genre.accent;
    }
    return null;
  };
  const applyAccent = () => setAccent(manualAccent || app.autoAccent());
  /** Set the accent (hex) for now; null returns to the automatic accent (override / genre / default). */
  app.accent = (hex) => {
    manualAccent = hex && /^#[0-9a-f]{3,8}$/i.test(hex) ? hex : null;
    applyAccent();
  };

  app.saveSettings = async () => {
    try {
      await coreSaveSettings(app.store, app.settings);
      writeMirror();
      app.applyUi();
      app.emit('settings:changed', app.settings);
      return true;
    } catch (err) {
      app.showError(err);
      return false;
    }
  };

  /** Apply a theme now and persist it. Without an id returns the current theme. */
  app.theme = (id) => {
    if (id === undefined) return app.settings.ui.themeId;
    if (!THEMES.includes(id)) return app.settings.ui.themeId;
    app.settings.ui.themeId = id;
    app.applyUi();
    writeMirror();
    return app.saveSettings();
  };

  // ------------------------------------------------------------------------------------------
  // Errors
  // ------------------------------------------------------------------------------------------
  const errorProvider = () => {
    const list = app.settings.providers || [];
    if (lastErrorProviderId) return list.find((p) => p.id === lastErrorProviderId) || null;
    try { return resolveRole(app.settings, 'writer').provider; } catch { return null; }
  };

  /** Switch the writer role to the offline demo provider (adds it when missing). */
  app.useDemo = async () => {
    const list = app.settings.providers;
    if (!list.some((p) => p.kind === 'mock')) list.push({ id: 'mock', templateId: 'mock', kind: 'mock', name: 'Offline demo', baseUrl: '', useProxy: false, streaming: true, headers: {} });
    const mock = list.find((p) => p.kind === 'mock');
    app.settings.roles.writer = { providerId: mock.id, model: '' };
    await app.saveSettings();
    toast('Writing with the offline demo. It is a built-in stand-in, not a model.', { tone: 'ok' });
  };

  /**
   * Friendly explanation with next routes. `opts.retry` adds a Retry action.
   * @returns {{ title: string, body: string, actions: { label: string, run: Function }[] }}
   */
  app.explainError = (err, opts = {}) => explain(err, {
    retry: opts.retry,
    openSettings: () => app.navigate('#/settings?tab=models'),
    openModelSwitch: () => app.openModelSwitch(),
    useDemo: () => app.useDemo(),
    provider: opts.provider || errorProvider(),
    isLauncher: app.isLauncher
  });

  /** Show an error as a toast with its primary action. Quiet for user stops. */
  app.showError = (err, opts = {}) => {
    markReported(err);
    const ex = app.explainError(err, opts);
    if (ex.quiet) return ex;
    globalThis.console?.error?.('[storyforge]', err);
    const first = ex.actions[0];
    const node = globalThis.document ? (() => {
      const wrap = doc.createElement('div');
      const b = doc.createElement('strong');
      b.textContent = ex.title;
      const p = doc.createElement('div');
      p.className = 'shell-toast-body';
      p.textContent = ex.body;
      wrap.append(b, p);
      return wrap;
    })() : ex.title;
    toast(node, { tone: ex.tone === 'warn' ? 'warn' : 'danger', ms: 0, action: first ? { label: first.label, onClick: first.run } : undefined });
    return ex;
  };

  // ------------------------------------------------------------------------------------------
  // Save queue: debounced, coalesced, never overlapping
  // ------------------------------------------------------------------------------------------
  let dirty = null;
  let timer = null;
  let inflight = null;
  let waiters = [];
  let failing = false;

  const writeNow = async (p) => {
    touch(p);
    addListingIndex(p);
    await app.store.put('projects', p.id, p);
  };
  app.writeProjectDoc = writeNow;

  const drain = async () => {
    while (dirty) {
      const p = dirty;
      dirty = null;
      const mine = waiters;
      waiters = [];
      app.saveState.set('saving');
      try {
        await writeNow(p);
        failing = false;
        for (const w of mine) w(true);
        app.emit('project:saved', p);
      } catch (err) {
        for (const w of mine) w(false);
        app.saveState.set('error');
        globalThis.console?.error?.('[storyforge] save failed', err);
        if (!failing) app.showError(err, { retry: () => app.saveProject({ now: true }) });
        failing = true;
        return;
      }
    }
    app.saveState.set('saved');
  };

  /** Write any pending project change now. Resolves when the queue is empty. */
  app.flushSave = () => {
    clearTimeout(timer);
    timer = null;
    if (!dirty && !inflight) return Promise.resolve();
    if (!inflight) inflight = drain().finally(() => { inflight = null; if (dirty) app.flushSave(); });
    return inflight;
  };

  /**
   * Save the open project: debounced 800 ms (or now), coalesced, never overlapping.
   * Resolves true once a write that includes this change finished (false when it failed).
   * @param {{ now?: boolean }} [opts]
   * @returns {Promise<boolean>}
   */
  app.saveProject = ({ now = false } = {}) => {
    const p = app.project.peek();
    if (!p) return Promise.resolve(false);
    dirty = p;
    app.revision.update((n) => n + 1);
    if (app.saveState.peek() !== 'saving') app.saveState.set('dirty');
    const done = new Promise((resolve) => waiters.push(resolve));
    if (now) app.flushSave();
    else {
      clearTimeout(timer);
      timer = setTimeout(() => app.flushSave(), SAVE_DEBOUNCE_MS);
    }
    return done;
  };

  // ------------------------------------------------------------------------------------------
  // Tasks
  // ------------------------------------------------------------------------------------------
  let taskSeq = 0;
  /**
   * Run a model job with Stop. `fn(signal, task)`; `task.setStatus(text)` updates the top bar.
   * Resolves fn's result; resolves undefined when stopped; other errors are explained in a toast
   * (unless opts.silent) and rethrown.
   * @param {string} label
   * @param {(signal: AbortSignal, task: { id: number, signal: AbortSignal, setStatus(text: string): void }) => any} fn
   * @param {{ status?: object, silent?: boolean, retry?: boolean }} [opts]
   * @returns {Promise<any>}
   */
  app.task = (label, fn, opts = {}) => {
    const controller = new AbortController();
    const status = isSignal(opts.status) ? opts.status : signal('');
    const rec = { id: ++taskSeq, label: String(label || 'Working'), started: Date.now(), status, stop: () => controller.abort() };
    const api = { id: rec.id, signal: controller.signal, setStatus: (t) => status.set(String(t ?? '')) };
    app.tasks.update((list) => [...list, rec]);
    const finish = () => app.tasks.update((list) => list.filter((r) => r !== rec));
    // fn runs synchronously so a Stop pressed right away reaches listeners it registers.
    return new Promise((resolve) => resolve(fn(controller.signal, api)))
      .then((value) => { finish(); return value; }, (err) => {
        finish();
        if (isAbortError(err) || (err && err.code === 'aborted') || controller.signal.aborted) return undefined;
        if (!opts.silent) app.showError(err, { retry: opts.retry === false ? undefined : () => app.task(label, fn, opts).catch(() => {}) });
        markReported(err);
        throw err;
      });
  };

  /** Stop the most recent running task. Returns true when one was stopped. */
  app.stopTask = () => {
    const list = app.tasks.peek();
    if (!list.length) return false;
    list[list.length - 1].stop();
    return true;
  };

  // ------------------------------------------------------------------------------------------
  // Narration (speechSynthesis)
  // ------------------------------------------------------------------------------------------
  let speakRun = 0;
  app.speak = (text, { voice, rate } = {}) => {
    const synth = globalThis.speechSynthesis;
    const Utter = globalThis.SpeechSynthesisUtterance;
    if (!synth || !Utter) return Promise.resolve(false);
    synth.cancel();
    const run = ++speakRun;
    const want = voice || app.settings.ui.ttsVoice || '';
    const v = want ? synth.getVoices().find((x) => x.name === want || x.voiceURI === want) : null;
    const chunks = speechChunks(text);
    return new Promise((resolve) => {
      let i = 0;
      const next = () => {
        if (run !== speakRun || i >= chunks.length) { resolve(run === speakRun); return; }
        const u = new Utter(chunks[i++]);
        if (v) u.voice = v;
        if (rate) u.rate = Number(rate) || 1;
        u.onend = next;
        u.onerror = next;
        synth.speak(u);
      };
      next();
    });
  };
  app.stopSpeaking = () => {
    speakRun++;
    try { globalThis.speechSynthesis?.cancel(); } catch { /* ignore */ }
  };

  // ------------------------------------------------------------------------------------------
  // Model label (top bar chip, Home)
  // ------------------------------------------------------------------------------------------
  app.modelLabel = async (role = 'writer') => {
    let r;
    try { r = resolveRole(app.settings, role); } catch { return 'No model set up'; }
    const p = r.provider;
    if (!p) return role === 'image' ? r.providerId : 'No model set up';
    const short = String(p.name || p.id).replace(/\s*\(.*\)\s*$/, '');
    if (p.kind === 'mock') return 'Offline demo';
    if (r.model) return `${short} - ${r.model}`;
    if (p.kind === 'openrouter') return 'openrouter/free';
    if (p.kind === 'horde') {
      try {
        const n = pickHordeModels(await app.ctx.models(p.id)).length;
        return n ? `AI Horde - ${n} community model${n === 1 ? '' : 's'}` : 'AI Horde - no model online';
      } catch {
        return 'AI Horde - automatic';
      }
    }
    return `${short} - first loaded model`;
  };

  // Shell hooks (replaced by shell.js; safe no-ops before it mounts).
  app.openModelSwitch = () => {};
  app.openContextInspector = () => {};
  app.setImmersive = (on) => app.immersive.set(!!on);

  installDataOps(app);
  return app;
}

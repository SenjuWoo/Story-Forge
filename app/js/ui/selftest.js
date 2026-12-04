// Self-test runner (SPEC 7.7). runSelfTest(app) imports ./selftest/<name>.js for every view package,
// runs each module's exported `steps` ([{ name, run(app, helpers) }]) in order against the real
// interface (offline demo provider, memory store) and writes <pre id="selftest-result"> JSON
// { ok, passed, failed: [{ step, error }], skipped, ms }. The helpers below are exported for step
// files. Also hosts openHook() for the ?open= screenshot switches. Importing does nothing.

import { h } from './kit.js';

/** Step files, in run order (missing files are listed under `skipped`). */
export const STEP_FILES = ['shell', 'forge', 'write', 'play', 'rpg', 'vn', 'manga', 'world', 'lead', 'codex', 'presets', 'gallery', 'setup'];

const DEFAULT_WAIT = 8000;

/** Resolve after `ms` milliseconds (timer based, safe under headless virtual time). */
export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function q(sel) {
  if (typeof sel !== 'string') return sel;
  return globalThis.document.querySelector(sel);
}

/**
 * Wait until a selector matches a visible-or-present element, or a function returns truthy.
 * Resolves the element / value; rejects after `ms`.
 * @param {string|Function} selOrFn
 * @param {number} [ms=8000]
 */
export async function waitFor(selOrFn, ms = DEFAULT_WAIT) {
  const end = Date.now() + ms;
  let last = null;
  for (;;) {
    try {
      last = typeof selOrFn === 'function' ? await selOrFn() : q(selOrFn);
    } catch {
      last = null;
    }
    if (last) return last;
    if (Date.now() > end) throw new Error(`Timed out after ${ms} ms waiting for ${typeof selOrFn === 'function' ? (selOrFn.name || 'a condition') : selOrFn}`);
    await sleep(25);
  }
}

/** Throw `message` unless `cond` is truthy. */
export function expect(cond, message = 'expectation failed') {
  if (!cond) throw new Error(message);
}

/** Click the element matching `sel` (waits for it first). */
export async function click(sel, ms = DEFAULT_WAIT) {
  const el = await waitFor(sel, ms);
  if (el.disabled) throw new Error(`Cannot click disabled ${typeof sel === 'string' ? sel : 'element'}`);
  el.click();
  await sleep(0);
  return el;
}

/** Type into an input/textarea: sets the value and fires input + change. */
export async function type(sel, text, ms = DEFAULT_WAIT) {
  const el = await waitFor(sel, ms);
  el.focus();
  el.value = String(text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(0);
  return el;
}

/** Press a key on an element (or the active element / body). */
export async function press(key, opts = {}, target = null) {
  const el = q(target) || globalThis.document.activeElement || globalThis.document.body;
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts }));
  await sleep(0);
}

/** Trimmed text content of `sel` ('' when missing). */
export function text(sel) {
  const el = q(sel);
  return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}

/**
 * Navigate and wait until the view outlet reports the route rendered (ready, placeholder or error).
 * Resolves the view state.
 * @param {string} route hash such as '#/settings'
 */
let appRef = null;
export async function go(route, ms = DEFAULT_WAIT) {
  const target = route.startsWith('#') ? route : `#/${route.replace(/^\/+/, '')}`;
  const before = appRef ? appRef.__viewSeq || 0 : 0;
  if (appRef) appRef.navigate(target);
  else globalThis.location.hash = target;
  await waitFor(() => appRef && (appRef.__viewSeq || 0) > before && ['ready', 'placeholder', 'error'].includes(q('#view')?.dataset.viewState), ms);
  return q('#view').dataset.viewState;
}

/** Close every open modal/drawer/menu (Esc on each layer). */
export async function closeLayers() {
  for (let i = 0; i < 6; i++) {
    const layer = globalThis.document.querySelector('.sf-scrim:not(.is-closing) .sf-modal, .sf-scrim:not(.is-closing) .sf-drawer, .sf-menu');
    if (!layer) return;
    layer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await sleep(30);
  }
}

/** Uncaught errors seen since the run started (steps can compare counts). */
export const uncaught = [];

/**
 * Run every step file and write the verdict.
 * @param {object} app
 * @returns {Promise<{ ok: boolean, passed: number, failed: object[], skipped: string[], ms: number }>}
 */
export async function runSelfTest(app) {
  appRef = app;
  app.__viewSeq = 0;
  app.on('view:ready', () => { app.__viewSeq++; });
  const started = Date.now();
  const onErr = (e) => uncaught.push(String((e.error && (e.error.stack || e.error.message)) || e.message));
  const onRej = (e) => {
    if (e.defaultPrevented) return;
    uncaught.push(String((e.reason && (e.reason.stack || e.reason.message)) || e.reason));
  };
  globalThis.addEventListener('error', onErr);
  globalThis.addEventListener('unhandledrejection', onRej);
  const helpers = { click, type, waitFor, expect, text, go, sleep, press, closeLayers, uncaught };
  const result = { ok: false, passed: 0, failed: [], skipped: [], steps: [], ms: 0 };
  const out = ensureResultEl();
  out.textContent = JSON.stringify({ ok: false, running: true });

  // ?only=shell,write runs just those step files (the rest are reported as skipped).
  const only = (new URLSearchParams(globalThis.location.search).get('only') || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const name of STEP_FILES) {
    if (only.length && !only.includes(name)) { result.skipped.push(name); continue; }
    let mod;
    try {
      const url = new URL(`./selftest/${name}.js`, import.meta.url).href;
      const head = await fetch(url, { method: 'HEAD', cache: 'no-store' }).catch(() => null);
      if (head && head.status === 404) { result.skipped.push(name); continue; }
      mod = await import(url);
    } catch (err) {
      result.failed.push({ step: `${name}: load`, error: String((err && err.message) || err) });
      continue;
    }
    const steps = Array.isArray(mod.steps) ? mod.steps : [];
    for (const step of steps) {
      const label = `${name}: ${step.name}`;
      const before = uncaught.length;
      const t0 = Date.now();
      try {
        await step.run(app, helpers);
        if (uncaught.length > before) throw new Error(`uncaught error during step: ${uncaught.slice(before).join(' | ').slice(0, 400)}`);
        result.passed++;
        result.steps.push({ step: label, ms: Date.now() - t0 });
      } catch (err) {
        result.failed.push({ step: label, error: String((err && err.message) || err).slice(0, 600) });
      }
      await closeLayers().catch(() => {});
    }
  }
  globalThis.removeEventListener('error', onErr);
  globalThis.removeEventListener('unhandledrejection', onRej);
  result.ms = Date.now() - started;
  result.ok = result.failed.length === 0 && result.passed > 0;
  out.textContent = JSON.stringify(result);
  showOverlay(result);
  return result;
}

function ensureResultEl() {
  let el = globalThis.document.getElementById('selftest-result');
  if (!el) {
    el = h('pre', { id: 'selftest-result', class: 'selftest-result' });
    globalThis.document.body.appendChild(el);
  }
  return el;
}

function showOverlay(r) {
  const box = h('div.selftest-overlay', { role: 'status', dataset: { ok: String(r.ok) } },
    h('strong', null, r.ok ? `Self-test passed: ${r.passed} steps` : `Self-test: ${r.failed.length} failed, ${r.passed} passed`),
    r.skipped.length ? h('div.faint', null, `Skipped (not built yet): ${r.skipped.join(', ')}`) : null,
    r.failed.map((f) => h('div.selftest-fail', null, `${f.step}: ${f.error}`)),
    h('button', { type: 'button', onClick: () => box.remove() }, 'Close'));
  globalThis.document.body.appendChild(box);
}

/**
 * Screenshot switches (?open=...). See docs/SHELL.md.
 * @param {object} app
 * @param {string} what onboarding | palette | settings | models | switch | inspector | project
 */
export async function openHook(app, what, flags = {}) {
  const firstProject = async () => (await app.listProjects())[0] || null;
  switch (what) {
    case 'palette': app.openPalette(); break;
    case 'settings': app.navigate(`#/settings${flags.tab ? `?tab=${flags.tab}` : ''}`); break;
    case 'models': app.navigate('#/settings?tab=models'); break;
    case 'switch': app.openModelSwitch({ role: 'writer' }); break;
    case 'inspector': app.openContextInspector(); break;
    case 'project': {
      const p = await firstProject();
      if (p) app.navigate(`#/p/${p.id}/${flags.tab || 'write'}`);
      break;
    }
    default: break;
  }
}

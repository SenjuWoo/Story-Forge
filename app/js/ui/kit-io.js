// Story Forge UI kit, browser I/O: clipboard, downloads, file picking/reading and shortcuts.
// Thin promise-based wrappers with fallbacks. Nothing runs at import time.

import { doc } from './kit-core.js';
import { isMac } from './kit-display.js';
import { openLayerCount } from './kit-overlays.js';

/**
 * Copy text to the clipboard. Uses the async Clipboard API, falling back to a hidden textarea +
 * `execCommand('copy')`. Never throws.
 * @param {string} text
 * @returns {Promise<boolean>} true when the copy (probably) succeeded
 */
export async function copyText(text) {
  const value = String(text ?? '');
  try {
    if (globalThis.navigator?.clipboard?.writeText && globalThis.isSecureContext !== false) {
      await globalThis.navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* fall through to the legacy route */ }
  try {
    const d = doc();
    const active = d.activeElement;
    const ta = d.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    d.body.appendChild(ta);
    ta.select();
    const ok = typeof d.execCommand === 'function' ? d.execCommand('copy') : false;
    ta.remove();
    if (active && active.focus) { try { active.focus({ preventScroll: true }); } catch { /* ignore */ } }
    return !!ok;
  } catch {
    return false;
  }
}

/**
 * Save data as a file download. `blob` may be a Blob, a string (text/plain), an ArrayBuffer /
 * typed array (application/octet-stream) or any other value (JSON).
 * @param {string} name file name
 * @param {Blob|string|ArrayBuffer|ArrayBufferView|object} blob
 * @returns {Promise<void>}
 */
export async function downloadBlob(name, blob) {
  let data = blob;
  if (!(typeof Blob !== 'undefined' && data instanceof Blob)) {
    if (typeof data === 'string') data = new Blob([data], { type: 'text/plain;charset=utf-8' });
    else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) data = new Blob([data], { type: 'application/octet-stream' });
    else data = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  }
  const d = doc();
  const url = URL.createObjectURL(data);
  const a = d.createElement('a');
  a.href = url;
  a.download = name || 'download';
  a.rel = 'noopener';
  a.style.display = 'none';
  d.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Open the file picker. Resolves the chosen files, or `[]` when the user cancels.
 * @param {{ accept?: string, multiple?: boolean }} [opts]
 * @returns {Promise<File[]>}
 */
export function pickFile({ accept, multiple = false } = {}) {
  return new Promise((resolve) => {
    const d = doc();
    const input = d.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    input.multiple = !!multiple;
    input.style.position = 'fixed';
    input.style.left = '-1000px';
    input.style.opacity = '0';
    let settled = false;
    const finish = (files) => {
      if (settled) return;
      settled = true;
      globalThis.removeEventListener?.('focus', onFocus);
      input.remove();
      resolve(files);
    };
    // Fallback cancel detection for browsers without the input 'cancel' event.
    const onFocus = () => setTimeout(() => { if (!input.files || !input.files.length) finish([]); }, 600);
    input.addEventListener('change', () => finish([...(input.files || [])]));
    input.addEventListener('cancel', () => finish([]));
    d.body.appendChild(input);
    globalThis.addEventListener?.('focus', onFocus, { once: true });
    input.click();
  });
}

function viaReader(file, method) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('read failed'));
    r[method](file);
  });
}

/**
 * Read a File/Blob as a data: URL.
 * @param {Blob} file
 * @returns {Promise<string>}
 */
export function readFileAsDataUrl(file) {
  return viaReader(file, 'readAsDataURL');
}

/**
 * Read a File/Blob as UTF-8 text.
 * @param {Blob} file
 * @returns {Promise<string>}
 */
export function readFileAsText(file) {
  if (typeof file?.text === 'function') return file.text();
  return viaReader(file, 'readAsText');
}

/**
 * Read a File/Blob as bytes.
 * @param {Blob} file
 * @returns {Promise<Uint8Array>}
 */
export async function readFileAsBytes(file) {
  const buf = typeof file?.arrayBuffer === 'function' ? await file.arrayBuffer() : await viaReader(file, 'readAsArrayBuffer');
  return new Uint8Array(buf);
}

// ---------------------------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------------------------

const KEY_ALIASES = {
  esc: 'escape', return: 'enter', space: ' ', spacebar: ' ', up: 'arrowup', down: 'arrowdown',
  left: 'arrowleft', right: 'arrowright', del: 'delete', ins: 'insert', plus: '+', comma: ',',
  period: '.', dot: '.', slash: '/', pgup: 'pageup', pgdn: 'pagedown',
};

const registry = [];
let listening = false;
let seq = 0;

/**
 * Parse a combo like `ctrl+enter`, `esc`, `ctrl+k`, `ctrl+.`, `shift+?`, `alt+arrowup`.
 * `mod` is an alias of `ctrl`.
 * @param {string} combo
 * @returns {{ ctrl: boolean, alt: boolean, shift: boolean, meta: boolean, key: string }}
 */
export function parseCombo(combo) {
  const raw = String(combo).trim().toLowerCase();
  const parts = raw === '+' ? ['+'] : raw.split('+').map((p) => p.trim());
  // "ctrl++" -> ['ctrl', '', ''] : the key is '+'
  if (raw.endsWith('++')) { parts.splice(parts.length - 2, 2, '+'); }
  const out = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const p of parts) {
    if (p === 'ctrl' || p === 'control' || p === 'mod' || p === 'cmd') out.ctrl = true;
    else if (p === 'alt' || p === 'option') out.alt = true;
    else if (p === 'shift') out.shift = true;
    else if (p === 'meta' || p === 'win' || p === 'super') out.meta = true;
    else if (p) out.key = KEY_ALIASES[p] || p;
  }
  return out;
}

function isTyping(target) {
  if (!target || !target.tagName) return false;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target.type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image'].includes(type);
  }
  return !!target.isContentEditable;
}

/**
 * True when keyboard event `e` matches the parsed combo. On Apple platforms `ctrl` also matches
 * the Command key. Letters and digits also match by physical key (`KeyK`, `Digit1`) so non-Latin
 * layouts work. Shift is not required to match for punctuation keys (`?`, `+`).
 * @param {KeyboardEvent} e
 * @param {{ ctrl: boolean, alt: boolean, shift: boolean, meta: boolean, key: string }} c
 * @param {boolean} [mac]
 * @returns {boolean}
 */
export function matchCombo(e, c, mac = isMac()) {
  const ctrlDown = e.ctrlKey || (mac && e.metaKey);
  if (c.ctrl !== !!ctrlDown) return false;
  if (!mac && c.meta !== !!e.metaKey) return false;
  if (mac && c.meta && !e.metaKey) return false;
  if (c.alt !== !!e.altKey) return false;
  const key = String(e.key || '').toLowerCase();
  const punct = key.length === 1 && !/[a-z0-9]/.test(key);
  if (!punct && c.shift !== !!e.shiftKey) return false;
  if (key === c.key) return true;
  if (/^[a-z]$/.test(c.key) && e.code === `Key${c.key.toUpperCase()}`) return true;
  if (/^[0-9]$/.test(c.key) && e.code === `Digit${c.key}`) return true;
  return false;
}

function onKeydown(e) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const d = globalThis.document;
  const target = e.target;
  const typing = isTyping(target);
  const onBody = !target || target === d?.body || target === d?.documentElement;
  const candidates = [];
  for (const s of registry) {
    if (!matchCombo(e, s.combo)) continue;
    const hasMod = s.combo.ctrl || s.combo.alt || s.combo.meta;
    if (typing && !hasMod && s.combo.key !== 'escape') continue;
    let rank = 0;
    if (s.scope) {
      if (!s.scope.isConnected) continue;
      if (s.scope.contains(target)) rank = 2;
      else if (onBody && openLayerCount() === 0) rank = 1;
      else continue;
    }
    candidates.push({ s, rank });
  }
  candidates.sort((a, b) => b.rank - a.rank || b.s.id - a.s.id);
  for (const { s } of candidates) {
    const out = s.handler(e);
    if (out === false) continue;
    e.preventDefault();
    break;
  }
}

/**
 * Register a keyboard shortcut. Combos: `ctrl+enter`, `esc`, `ctrl+k`, `ctrl+.` (an array of
 * combos registers alternatives). `ctrl` also matches Cmd on macOS. Events from inputs,
 * textareas, selects and contenteditable are ignored unless the combo has Ctrl/Alt/Meta or is
 * `esc`. `scope` (an element) limits the shortcut to events inside it, or to events on the page
 * body while no modal/drawer is open. The most specific, most recently registered match runs; a
 * handler returning `false` passes the event on to the next match.
 * @param {string|string[]} combo
 * @param {(e: KeyboardEvent) => any} handler
 * @param {{ scope?: HTMLElement }} [opts]
 * @returns {() => void} dispose
 */
export function shortcut(combo, handler, { scope } = {}) {
  const combos = Array.isArray(combo) ? combo : [combo];
  const entries = combos.map((c) => ({ id: ++seq, combo: parseCombo(c), handler, scope: scope || null }));
  registry.push(...entries);
  if (!listening && globalThis.document) {
    globalThis.document.addEventListener('keydown', onKeydown);
    listening = true;
  }
  return () => {
    for (const en of entries) {
      const i = registry.indexOf(en);
      if (i >= 0) registry.splice(i, 1);
    }
    if (!registry.length && listening && globalThis.document) {
      globalThis.document.removeEventListener('keydown', onKeydown);
      listening = false;
    }
  };
}

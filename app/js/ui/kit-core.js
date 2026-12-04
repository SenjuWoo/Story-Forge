// Story Forge UI kit, core: reactive signals and the DOM builder.
// Importing this module touches no DOM; `document` is read lazily on each call, so the module
// runs under Node with a fake document assigned to globalThis.document.

const SVG_NS = 'http://www.w3.org/2000/svg';

/** @returns {Document} the current global document (throws a clear error when there is none). */
export function doc() {
  const d = globalThis.document;
  if (!d) throw new Error('kit: no document available (assign globalThis.document first)');
  return d;
}

function report(err) {
  try { globalThis.console?.error?.('[kit]', err); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------------------------
// Reactive core
// ---------------------------------------------------------------------------------------------

/** Effect currently collecting dependencies. */
let observer = null;
/** Effect that owns effects created right now (nested effects are disposed with their parent). */
let owner = null;

/**
 * True when `v` looks like a signal (has `get` and `subscribe` functions).
 * @param {unknown} v
 * @returns {boolean}
 */
export function isSignal(v) {
  return !!v && typeof v === 'object' && typeof v.get === 'function' && typeof v.subscribe === 'function';
}

/**
 * A reactive value.
 * - `get()` returns the value and, inside an effect, registers the effect as a dependant.
 * - `set(v)` stores a new value; nothing happens when `Object.is(v, current)`.
 * - `update(fn)` is `set(fn(current))`.
 * - `subscribe(fn)` calls `fn(value, previous)` on every change (not immediately) and returns an
 *   unsubscribe function.
 * - `peek()` reads without tracking.
 * @template T
 * @param {T} initial
 * @returns {{ get(): T, set(v: T): void, update(fn: (v: T) => T): void, subscribe(fn: (v: T, prev: T) => void): () => void, peek(): T }}
 */
export function signal(initial) {
  let value = initial;
  const observers = new Set();
  const listeners = new Set();
  const sig = {
    get() {
      if (observer) {
        observers.add(observer);
        observer.sources.add(observers);
      }
      return value;
    },
    peek() {
      return value;
    },
    set(next) {
      if (Object.is(next, value)) return;
      const prev = value;
      value = next;
      for (const eff of [...observers]) eff.schedule();
      for (const fn of [...listeners]) {
        try { fn(value, prev); } catch (err) { report(err); }
      }
    },
    update(fn) {
      sig.set(fn(value));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
  return sig;
}

function teardown(eff) {
  for (const child of [...eff.children]) disposeEffect(child);
  eff.children.clear();
  for (const set of eff.sources) set.delete(eff);
  eff.sources.clear();
  if (eff.cleanup) {
    const fn = eff.cleanup;
    eff.cleanup = null;
    try { fn(); } catch (err) { report(err); }
  }
}

function disposeEffect(eff) {
  if (eff.disposed) return;
  eff.disposed = true;
  teardown(eff);
  if (eff.parent) eff.parent.children.delete(eff);
}

/**
 * Run `fn` now and again whenever a signal it read changes. `fn` may return a cleanup function,
 * called before each re-run and on dispose. Effects created inside `fn` belong to this effect and
 * are disposed when it re-runs or is disposed. A self-write of an equal value is ignored; a
 * self-write of a new value re-runs the effect (at most 100 times in a row, then it stops and
 * reports). Errors on the first run throw; errors on later runs are reported to the console.
 * @param {() => (void | (() => void))} fn
 * @returns {() => void} dispose
 */
export function effect(fn) {
  const eff = {
    sources: new Set(),
    children: new Set(),
    cleanup: null,
    disposed: false,
    running: false,
    dirty: false,
    parent: owner,
    run() {
      if (eff.disposed) return;
      if (eff.running) { eff.dirty = true; return; }
      let guard = 0;
      do {
        eff.dirty = false;
        if (++guard > 100) {
          report(new Error('effect(): re-ran 100 times in a row; a signal it reads is set inside it'));
          break;
        }
        teardown(eff);
        const prevObserver = observer;
        const prevOwner = owner;
        observer = eff;
        owner = eff;
        eff.running = true;
        try {
          const out = fn();
          if (typeof out === 'function') eff.cleanup = out;
        } finally {
          observer = prevObserver;
          owner = prevOwner;
          eff.running = false;
        }
      } while (eff.dirty && !eff.disposed);
    },
    schedule() {
      try { eff.run(); } catch (err) { report(err); }
    },
  };
  if (owner) owner.children.add(eff);
  eff.run();
  return () => disposeEffect(eff);
}

/**
 * Read signals inside `fn` without registering them as dependencies of the current effect.
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
export function untrack(fn) {
  const prev = observer;
  observer = null;
  try { return fn(); } finally { observer = prev; }
}

/**
 * A read-only signal derived from other signals.
 * @template T
 * @param {() => T} fn
 * @returns {{ get(): T, peek(): T, subscribe(fn: (v: T, prev: T) => void): () => void, dispose(): void }}
 */
export function computed(fn) {
  const s = signal(undefined);
  const dispose = effect(() => { s.set(fn()); });
  return { get: s.get, peek: s.peek, subscribe: s.subscribe, dispose };
}

/** Read a value that may be a signal or a getter function. */
function read(v) {
  if (isSignal(v)) return v.get();
  if (typeof v === 'function') return v();
  return v;
}

// ---------------------------------------------------------------------------------------------
// Node cleanup registry
// ---------------------------------------------------------------------------------------------

const cleanups = new WeakMap();

/**
 * Register `fn` to run when `node` (or an ancestor) is disposed through `dispose`, `clear` or
 * `mount`. Bindings made by `h()` use this, so clearing a view releases its effects.
 * @param {Node} node
 * @param {() => void} fn
 * @returns {Node} node
 */
export function onCleanup(node, fn) {
  let list = cleanups.get(node);
  if (!list) { list = []; cleanups.set(node, list); }
  list.push(fn);
  return node;
}

/**
 * Run the cleanups registered on `node` and all of its descendants (does not remove the node).
 * @param {Node} node
 */
export function dispose(node) {
  if (!node) return;
  const kids = node.childNodes;
  if (kids) for (let i = 0; i < kids.length; i++) dispose(kids[i]);
  const list = cleanups.get(node);
  if (list) {
    cleanups.delete(node);
    for (const fn of list) {
      try { fn(); } catch (err) { report(err); }
    }
  }
}

function bind(node, fn) {
  const stop = effect(fn);
  onCleanup(node, stop);
}

// ---------------------------------------------------------------------------------------------
// DOM builder
// ---------------------------------------------------------------------------------------------

const PROPERTY_KEYS = new Set(['value', 'checked', 'indeterminate', 'selected', 'muted', 'volume',
  'currentTime', 'selectedIndex', 'scrollTop', 'scrollLeft', 'srcObject', 'defaultValue']);

function isNode(v) {
  return !!v && typeof v === 'object' && typeof v.nodeType === 'number';
}

function kebab(s) {
  return s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

/**
 * Normalise a class value: string, array (falsy entries skipped, nested allowed) or object map.
 * @param {unknown} v
 * @returns {string}
 */
export function cx(v) {
  if (!v) return '';
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) return v.map(cx).filter(Boolean).join(' ');
  if (typeof v === 'object') return Object.keys(v).filter((k) => v[k]).join(' ');
  return String(v);
}

function parseTag(tag) {
  const src = String(tag);
  const m = src.match(/^[^.#]+/);
  const name = m ? m[0] : 'div';
  const rest = src.slice(m ? m[0].length : 0);
  const classes = [];
  let id = null;
  const re = /([.#])([^.#]+)/g;
  let part;
  while ((part = re.exec(rest))) {
    if (part[1] === '.') classes.push(part[2]); else id = part[2];
  }
  return { name, classes, id };
}

function setAttr(el, key, v) {
  if (typeof v === 'boolean' && key.startsWith('aria-')) {
    el.setAttribute(key, String(v));
    return;
  }
  if (v === null || v === undefined || v === false) {
    if (el.removeAttribute) el.removeAttribute(key);
    return;
  }
  if (v === true && !key.startsWith('aria-') && !key.startsWith('data-')) {
    el.setAttribute(key, '');
    return;
  }
  el.setAttribute(key, String(v));
}

function applyProp(el, key, v, baseClass) {
  if (key === 'class' || key === 'className') {
    const c = [baseClass, cx(v)].filter(Boolean).join(' ');
    if (c) el.setAttribute('class', c); else if (el.removeAttribute) el.removeAttribute('class');
    return;
  }
  if (key === 'style') {
    if (typeof v === 'string') { el.setAttribute('style', v); return; }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        const name = k.startsWith('--') ? k : kebab(k);
        const val = read(v[k]);
        if (val === null || val === undefined || val === false) el.style.removeProperty(name);
        else el.style.setProperty(name, String(val));
      }
    }
    return;
  }
  if (key === 'dataset') {
    if (v && typeof v === 'object') for (const k of Object.keys(v)) setAttr(el, 'data-' + kebab(k), v[k]);
    return;
  }
  if (key === 'htmlFor') key = 'for';
  if (PROPERTY_KEYS.has(key)) {
    if (el[key] !== v) el[key] = v ?? '';
    return;
  }
  setAttr(el, key, v);
}

function insertValue(parent, value, before) {
  const d = doc();
  if (value === null || value === undefined || value === false || value === true) return;
  if (Array.isArray(value)) {
    for (const item of value) insertValue(parent, item, before);
    return;
  }
  if (isNode(value)) {
    parent.insertBefore(value, before || null);
    return;
  }
  if (isSignal(value) || typeof value === 'function') {
    insertReactive(parent, value, before);
    return;
  }
  parent.insertBefore(d.createTextNode(String(value)), before || null);
}

/** A reactive child region between an (empty) start marker and end marker. */
function insertReactive(parent, source, before) {
  const d = doc();
  const end = d.createTextNode('');
  parent.insertBefore(end, before || null);
  let nodes = [];
  let textNode = null;
  bind(end, () => {
    const value = read(source);
    const host = end.parentNode;
    if (!host) return;
    const primitive = value === null || value === undefined || typeof value === 'string' ||
      typeof value === 'number' || typeof value === 'boolean';
    if (primitive) {
      const text = value === null || value === undefined || typeof value === 'boolean' ? '' : String(value);
      if (textNode && nodes.length === 1 && nodes[0] === textNode) {
        if (textNode.textContent !== text) textNode.textContent = text;
        return;
      }
      for (const n of nodes) { dispose(n); if (n.parentNode) n.parentNode.removeChild(n); }
      textNode = d.createTextNode(text);
      host.insertBefore(textNode, end);
      nodes = [textNode];
      return;
    }
    for (const n of nodes) { dispose(n); if (n.parentNode) n.parentNode.removeChild(n); }
    textNode = null;
    const f = d.createDocumentFragment();
    insertValue(f, value, null);
    nodes = [...f.childNodes];
    host.insertBefore(f, end);
  });
  onCleanup(end, () => {
    for (const n of nodes) dispose(n);
  });
}

/**
 * Create an element.
 * - `tag`: a tag name, optionally with `.class` and `#id` shorthand (`'div.row.gap-2#main'`).
 * - `props` (optional, may be omitted): `class` (string | array | object map), `style` (object;
 *   `--custom` keys allowed), `dataset` (object), `on<Event>` handlers (`onClick`, `onKeydown`),
 *   `ref(el)`, `ns` (namespace URI), `value`/`checked`/... set as properties, everything else as
 *   attributes (`true` -> empty attribute, `false`/`null` -> omitted; `aria-*` booleans are
 *   written as "true"/"false", `null` omits them).
 *   Any prop except handlers and `ref` may be a signal or a function: it re-applies reactively.
 * - `children`: nodes, strings, numbers, arrays, `null`/`false` (skipped), or a signal / function
 *   (a reactive region that re-renders when the signals it reads change).
 * `innerHTML` is refused: dynamic text is always inserted as text nodes.
 * @param {string} tag
 * @param {object|null} [props]
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  if (props !== undefined && props !== null &&
      (typeof props !== 'object' || Array.isArray(props) || isNode(props) || isSignal(props))) {
    children.unshift(props);
    props = null;
  }
  const d = doc();
  const { name, classes, id } = parseTag(tag);
  const ns = props?.ns || (name === 'svg' ? SVG_NS : null);
  const el = ns ? d.createElementNS(ns, name) : d.createElement(name);
  const baseClass = classes.join(' ');
  if (id) el.setAttribute('id', id);
  if (baseClass && !(props && ('class' in props || 'className' in props))) el.setAttribute('class', baseClass);
  let ref = null;
  if (props) {
    for (const key of Object.keys(props)) {
      const v = props[key];
      if (key === 'ref') { ref = v; continue; }
      if (key === 'ns' || key === 'children') continue;
      if (key === 'innerHTML' || key === 'outerHTML') {
        throw new TypeError('h(): innerHTML is not allowed; pass text or nodes as children');
      }
      if (key.length > 2 && key.startsWith('on') && typeof v === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), v);
        continue;
      }
      if (v === undefined) continue;
      if (isSignal(v) || typeof v === 'function') {
        bind(el, () => applyProp(el, key, read(v), baseClass));
      } else if (key === 'style' && v && typeof v === 'object' && Object.values(v).some((x) => isSignal(x) || typeof x === 'function')) {
        bind(el, () => applyProp(el, key, v, baseClass));
      } else {
        applyProp(el, key, v, baseClass);
      }
    }
  }
  insertValue(el, children, null);
  if (typeof ref === 'function') ref(el);
  return el;
}

/**
 * A DocumentFragment holding `children` (same child rules as `h`).
 * @param {...any} children
 * @returns {DocumentFragment}
 */
export function frag(...children) {
  const f = doc().createDocumentFragment();
  insertValue(f, children, null);
  return f;
}

/**
 * Dispose the bindings of every child of `el` and remove them.
 * @param {Element} el
 * @returns {Element} el
 */
export function clear(el) {
  if (!el) return el;
  while (el.firstChild) {
    const n = el.firstChild;
    dispose(n);
    el.removeChild(n);
  }
  return el;
}

/**
 * Replace the contents of `el` with `children` (clear + append).
 * @param {Element} el
 * @param {...any} children
 * @returns {Element} el
 */
export function mount(el, ...children) {
  clear(el);
  insertValue(el, children, null);
  return el;
}

let uidCounter = 0;

/**
 * Unique DOM id for wiring labels and ARIA relations.
 * @param {string} [prefix='sf']
 * @returns {string}
 */
export function uid(prefix = 'sf') {
  uidCounter += 1;
  return `${prefix}-${uidCounter.toString(36)}`;
}

// UI kit tests that need no browser: reactive core, h()/prose()/StreamText on a hand-rolled fake
// DOM, controls' ARIA wiring, shortcuts, icons, and the design tokens (names, true black, WCAG AA).
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as kit from '../app/js/ui/kit.js';
import { GENRES } from '../app/js/data/genres.js';

const {
  h, frag, clear, mount, signal, effect, computed, untrack, prose, StreamText, icon, ICON_NAMES,
  Button, IconButton, Toggle, Chips, Segmented, Tabs, Field, TextInput, Kbd, Meter, Badge, Card, EmptyState,
  parseCombo, matchCombo, shortcut, contrastRatio, parseColor, luminance, accentInk, composite,
} = kit;

// ---------------------------------------------------------------------------------------------
// Fake DOM: just enough of the DOM for the kit's builders.
// ---------------------------------------------------------------------------------------------
class FakeNode {
  constructor(nodeType) { this.nodeType = nodeType; this.childNodes = []; this.parentNode = null; this._listeners = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === fakeDocument.documentElement; }
  _detach(child) { if (child.parentNode) child.parentNode.removeChild(child); }
  insertBefore(child, ref) {
    if (child.nodeType === 11) {
      for (const c of [...child.childNodes]) this.insertBefore(c, ref);
      return child;
    }
    this._detach(child);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(child); else this.childNodes.splice(i, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  removeChild(child) {
    const i = this.childNodes.indexOf(child);
    if (i < 0) throw new Error('not a child');
    this.childNodes.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  replaceChild(next, old) { this.insertBefore(next, old); this.removeChild(old); return old; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { for (const c of [...this.childNodes]) this.removeChild(c); if (v !== '' && v != null) this.appendChild(new FakeText(String(v))); }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { const l = this._listeners[type]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
  dispatchEvent(ev) {
    ev.target ??= this;
    let n = this;
    while (n) {
      for (const fn of [...(n._listeners[ev.type] || [])]) fn(ev);
      if (ev._stop || ev.bubbles === false) break;
      n = n.parentNode;
    }
    return !ev.defaultPrevented;
  }
}
class FakeText extends FakeNode {
  constructor(data) { super(3); this.chars = data; }
  get data() { return this.chars; }
  get nodeValue() { return this.chars; }
  get textContent() { return this.chars; }
  set textContent(v) { this.chars = String(v); }
  appendData(s) { this.chars += String(s); }
}
class FakeFragment extends FakeNode { constructor() { super(11); } }
class FakeClassList {
  constructor(el) { this.el = el; }
  _get() { return (this.el.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
  _set(list) { this.el.setAttribute('class', list.join(' ')); }
  add(...c) { const l = this._get(); for (const x of c) if (!l.includes(x)) l.push(x); this._set(l); }
  remove(...c) { this._set(this._get().filter((x) => !c.includes(x))); }
  contains(c) { return this._get().includes(c); }
  toggle(c, force) { const on = force === undefined ? !this.contains(c) : !!force; if (on) this.add(c); else this.remove(c); return on; }
}
class FakeStyle {
  constructor() { this._props = {}; }
  setProperty(k, v) { this._props[k] = String(v); }
  removeProperty(k) { delete this._props[k]; }
  getPropertyValue(k) { return this._props[k] ?? ''; }
}
class FakeElement extends FakeNode {
  constructor(tag, ns = null) {
    super(1);
    this.tagName = ns ? tag : tag.toUpperCase();
    this.namespaceURI = ns;
    this.attributes = new Map();
    this.classList = new FakeClassList(this);
    this.style = new FakeStyle();
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  removeAttribute(k) { this.attributes.delete(k); }
  hasAttribute(k) { return this.attributes.has(k); }
  get id() { return this.getAttribute('id') || ''; }
  focus() { fakeDocument.activeElement = this; }
  matches(sel) { return sel.split(',').some((s) => matchSimple(this, s.trim())); }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 1) { if (c.matches(sel)) out.push(c); walk(c); } } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function matchSimple(el, sel) {
  const m = sel.match(/^([a-z0-9-]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i);
  if (!m) return false;
  const [, tag, classes, attrs] = m;
  if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
  for (const c of classes.split('.').filter(Boolean)) if (!el.classList.contains(c)) return false;
  for (const a of attrs.match(/\[[^\]]+\]/g) || []) {
    const [, name, val] = a.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/) || [];
    if (!name) return false;
    if (val === undefined ? !el.hasAttribute(name) : el.getAttribute(name) !== val) return false;
  }
  return true;
}
class FakeDocument extends FakeNode {
  constructor() {
    super(9);
    this.documentElement = new FakeElement('html');
    this.body = new FakeElement('body');
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }
  createElement(tag) { return new FakeElement(tag); }
  createElementNS(ns, tag) { return new FakeElement(tag, ns); }
  createTextNode(t) { return new FakeText(String(t)); }
  createDocumentFragment() { return new FakeFragment(); }
  createComment() { return new FakeText(''); }
}
let fakeDocument = new FakeDocument();
function freshDom() {
  fakeDocument = new FakeDocument();
  globalThis.document = fakeDocument;
  return fakeDocument;
}
const ev = (type, extra = {}) => ({ type, bubbles: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stop = true; }, ...extra });

/** Tags and text of a subtree, for compact structural assertions. */
function shape(node) {
  if (node.nodeType === 3) return node.data;
  const kids = node.childNodes.map(shape).filter((x) => x !== '');
  const tag = node.nodeType === 11 ? '#frag' : node.tagName.toLowerCase();
  return kids.length ? [tag, ...kids] : [tag];
}

// ---------------------------------------------------------------------------------------------
// Module contract
// ---------------------------------------------------------------------------------------------
describe('kit exports', () => {
  test('imports with no DOM present and exposes every SPEC 7.3 name', () => {
    const names = ['h', 'frag', 'clear', 'mount', 'signal', 'effect', 'icon', 'Button', 'IconButton', 'Field', 'TextInput',
      'TextArea', 'Select', 'Toggle', 'Slider', 'Chips', 'Segmented', 'Tabs', 'Card', 'EmptyState', 'Meter', 'Spinner', 'Badge',
      'Kbd', 'Modal', 'Drawer', 'Menu', 'confirmDialog', 'promptDialog', 'toast', 'StreamText', 'prose', 'copyText',
      'downloadBlob', 'pickFile', 'readFileAsDataUrl', 'readFileAsText', 'readFileAsBytes', 'shortcut'];
    for (const n of names) assert.equal(typeof kit[n], 'function', n);
  });
});

// ---------------------------------------------------------------------------------------------
// Reactive core
// ---------------------------------------------------------------------------------------------
describe('signal', () => {
  test('get / set / update / peek', () => {
    const s = signal(1);
    assert.equal(s.get(), 1);
    s.set(2);
    assert.equal(s.get(), 2);
    s.update((v) => v * 10);
    assert.equal(s.peek(), 20);
  });

  test('subscribe fires on change with (value, prev), not immediately; unsubscribe stops it', () => {
    const s = signal('a');
    const seen = [];
    const off = s.subscribe((v, prev) => seen.push([v, prev]));
    assert.deepEqual(seen, []);
    s.set('b');
    s.set('b');
    s.set('c');
    off();
    s.set('d');
    assert.deepEqual(seen, [['b', 'a'], ['c', 'b']]);
  });

  test('Object.is equality: equal values and NaN do not notify, -0 vs 0 does', () => {
    const s = signal(NaN);
    let n = 0;
    s.subscribe(() => n++);
    s.set(NaN);
    assert.equal(n, 0);
    const z = signal(0);
    z.subscribe(() => n++);
    z.set(-0);
    assert.equal(n, 1);
  });
});

describe('effect', () => {
  test('runs immediately and re-runs when a read signal changes', () => {
    const a = signal(1);
    const runs = [];
    effect(() => { runs.push(a.get()); });
    a.set(2);
    a.set(2);
    a.set(3);
    assert.deepEqual(runs, [1, 2, 3]);
  });

  test('tracks dynamic dependencies (branch switch drops the old dependency)', () => {
    const flag = signal(true);
    const x = signal('x');
    const y = signal('y');
    const runs = [];
    effect(() => { runs.push(flag.get() ? x.get() : y.get()); });
    y.set('y2');
    assert.equal(runs.length, 1, 'y not read yet');
    flag.set(false);
    x.set('x2');
    assert.equal(runs.length, 2, 'x no longer read');
    y.set('y3');
    assert.deepEqual(runs, ['x', 'y2', 'y3']);
  });

  test('dispose stops re-runs and calls the cleanup; cleanup also runs before each re-run', () => {
    const a = signal(0);
    const log = [];
    const stop = effect(() => { const v = a.get(); log.push(`run${v}`); return () => log.push(`clean${v}`); });
    a.set(1);
    stop();
    a.set(2);
    stop();
    assert.deepEqual(log, ['run0', 'clean0', 'run1', 'clean1']);
  });

  test('nested effects are disposed when the parent re-runs (no leaked children)', () => {
    const outer = signal(0);
    const inner = signal(0);
    let innerRuns = 0;
    effect(() => {
      outer.get();
      effect(() => { inner.get(); innerRuns++; });
    });
    assert.equal(innerRuns, 1);
    outer.set(1);
    assert.equal(innerRuns, 2);
    inner.set(1);
    assert.equal(innerRuns, 3, 'only the live child re-runs');
  });

  test('disposing the parent disposes nested effects', () => {
    const inner = signal(0);
    let innerRuns = 0;
    const stop = effect(() => { effect(() => { inner.get(); innerRuns++; }); });
    stop();
    inner.set(1);
    assert.equal(innerRuns, 1);
  });

  test('self-write of an equal value does not loop; a converging self-write settles', () => {
    const s = signal(5);
    let runs = 0;
    effect(() => { runs++; s.set(s.get()); });
    assert.equal(runs, 1);
    const c = signal(15);
    let cruns = 0;
    effect(() => { cruns++; const v = c.get(); if (v > 10) c.set(10); });
    assert.equal(c.get(), 10);
    assert.equal(cruns, 2);
    c.set(50);
    assert.equal(c.get(), 10);
  });

  test('a runaway self-write is capped and reported instead of hanging', () => {
    const s = signal(0);
    const errors = [];
    const orig = console.error;
    console.error = (...a) => errors.push(a.join(' '));
    try {
      effect(() => { s.set(s.get() + 1); });
    } finally {
      console.error = orig;
    }
    assert.ok(s.get() <= 102 && s.get() >= 100);
    assert.ok(errors.some((e) => /100 times/.test(e)));
  });

  test('computed derives and updates; untrack reads without subscribing', () => {
    const a = signal(2);
    const b = signal(3);
    const sum = computed(() => a.get() + b.get());
    assert.equal(sum.get(), 5);
    a.set(10);
    assert.equal(sum.get(), 13);
    let runs = 0;
    effect(() => { runs++; a.get(); untrack(() => b.get()); });
    b.set(4);
    assert.equal(runs, 1);
    a.set(11);
    assert.equal(runs, 2);
    const seen = [];
    sum.subscribe((v) => seen.push(v));
    b.set(5);
    assert.deepEqual(seen, [16]);
  });

  test('an error on a later run is reported, other effects still run', () => {
    const s = signal(0);
    let ok = 0;
    const orig = console.error;
    console.error = () => {};
    try {
      effect(() => { if (s.get() === 1) throw new Error('boom'); });
      effect(() => { s.get(); ok++; });
      s.set(1);
    } finally {
      console.error = orig;
    }
    assert.equal(ok, 2);
  });
});

// ---------------------------------------------------------------------------------------------
// h(), frag(), clear(), mount()
// ---------------------------------------------------------------------------------------------
describe('h', () => {
  beforeEach(() => freshDom());

  test('tag shorthand, class forms, style, dataset, attributes, booleans, aria', () => {
    const el = h('div.row.gap-2#main', {
      class: ['extra', false, { on: true, off: false }],
      style: { color: 'red', '--accent': '#fff', marginTop: '4px' },
      dataset: { projectId: 'p1' },
      title: 'Hello',
      hidden: true,
      disabled: false,
      'aria-pressed': true,
      'aria-hidden': false,
    });
    assert.equal(el.tagName, 'DIV');
    assert.equal(el.getAttribute('id'), 'main');
    assert.equal(el.getAttribute('class'), 'row gap-2 extra on');
    assert.equal(el.style.getPropertyValue('color'), 'red');
    assert.equal(el.style.getPropertyValue('--accent'), '#fff');
    assert.equal(el.style.getPropertyValue('margin-top'), '4px');
    assert.equal(el.getAttribute('data-project-id'), 'p1');
    assert.equal(el.getAttribute('title'), 'Hello');
    assert.equal(el.getAttribute('hidden'), '');
    assert.equal(el.hasAttribute('disabled'), false);
    assert.equal(el.getAttribute('aria-pressed'), 'true');
    assert.equal(el.getAttribute('aria-hidden'), 'false');
  });

  test('props may be omitted; children flatten, skip null/false/true, stringify numbers', () => {
    const el = h('p', 'a', ['b', null, ['c', false, true]], 3, undefined, h('b', null, 'd'));
    assert.deepEqual(shape(el), ['p', 'a', 'b', 'c', '3', ['b', 'd']]);
  });

  test('on* handlers become listeners; value is set as a property', () => {
    let clicks = 0;
    const el = h('input', { onClick: () => clicks++, onKeyDown: () => {}, value: 'hi' });
    el.dispatchEvent(ev('click'));
    assert.equal(clicks, 1);
    assert.ok(el._listeners.keydown);
    assert.equal(el.value, 'hi');
    assert.equal(el.getAttribute('value'), null);
  });

  test('text is always a text node: markup in strings is not parsed', () => {
    const el = h('div', null, '<img src=x onerror=alert(1)>');
    assert.equal(el.childNodes.length, 1);
    assert.equal(el.childNodes[0].nodeType, 3);
    assert.equal(el.textContent, '<img src=x onerror=alert(1)>');
  });

  test('innerHTML is refused', () => {
    assert.throws(() => h('div', { innerHTML: '<b>x</b>' }), /innerHTML/);
  });

  test('signal and function children are reactive regions', () => {
    const name = signal('Mara');
    const count = signal(1);
    const el = h('p', null, 'Hi ', name, ' (', () => `${count.get()} words`, ')');
    assert.equal(el.textContent, 'Hi Mara (1 words)');
    name.set('Kell');
    count.set(2);
    assert.equal(el.textContent, 'Hi Kell (2 words)');
    const show = signal(true);
    const box = h('div', null, () => (show.get() ? h('b', null, 'on') : null), 'end');
    assert.equal(box.textContent, 'onend');
    show.set(false);
    assert.equal(box.textContent, 'end');
    show.set(true);
    assert.equal(box.querySelector('b').textContent, 'on');
  });

  test('signal props bind reactively (class keeps the shorthand classes)', () => {
    const on = signal(false);
    const el = h('button.sf-chip', { class: () => ({ active: on.get() }), 'aria-pressed': on });
    assert.equal(el.getAttribute('class'), 'sf-chip');
    assert.equal(el.getAttribute('aria-pressed'), 'false');
    on.set(true);
    assert.equal(el.getAttribute('class'), 'sf-chip active');
    assert.equal(el.getAttribute('aria-pressed'), 'true');
  });

  test('clear() disposes bindings; mount() replaces content', () => {
    const s = signal('a');
    const root = h('div');
    const child = h('span', { title: s }, s);
    mount(root, child);
    assert.equal(root.textContent, 'a');
    clear(root);
    assert.equal(root.childNodes.length, 0);
    s.set('b');
    assert.equal(child.getAttribute('title'), 'a', 'binding released');
    assert.equal(child.textContent, 'a');
    mount(root, 'x', h('i', null, 'y'));
    mount(root, 'z');
    assert.equal(root.textContent, 'z');
  });

  test('frag() builds a fragment that moves its children on append', () => {
    const f = frag('a', h('b', null, 'b'), null);
    assert.equal(f.nodeType, 11);
    const host = h('div', null, f);
    assert.equal(host.textContent, 'ab');
    assert.equal(f.childNodes.length, 0);
  });

  test('shorthand without a tag name defaults to div', () => {
    const el = h('.row.gap-2#x');
    assert.equal(el.tagName, 'DIV');
    assert.equal(el.getAttribute('class'), 'row gap-2');
    assert.equal(el.getAttribute('id'), 'x');
  });

  test('svg tags use the SVG namespace', () => {
    const svg = h('svg', { viewBox: '0 0 24 24' }, h('path', { ns: 'http://www.w3.org/2000/svg', d: 'M0 0' }));
    assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.equal(svg.childNodes[0].namespaceURI, 'http://www.w3.org/2000/svg');
  });
});

// ---------------------------------------------------------------------------------------------
// prose()
// ---------------------------------------------------------------------------------------------
describe('prose', () => {
  beforeEach(() => freshDom());

  test('blank lines make paragraphs; single newlines make <br>', () => {
    const f = prose('One line\nsecond line.\n\n\n  Next paragraph.  \r\n\r\nThird.');
    assert.deepEqual(shape(f), ['#frag', ['p', 'One line', ['br'], 'second line.'], ['p', 'Next paragraph.'], ['p', 'Third.']]);
  });

  test('*italic* and **bold** (nested), quotes kept, stray asterisks literal', () => {
    const f = prose('"Run," she said. *Of course* he **never *listens***. 2 * 3 = 6 and *unclosed');
    const p = f.childNodes[0];
    assert.deepEqual(shape(p), ['p', '"Run," she said. ', ['em', 'Of course'], ' he ', ['strong', 'never ', ['em', 'listens']],
      '. 2 * 3 = 6 and *unclosed']);
  });

  test('HTML in the input comes out as literal text', () => {
    const f = prose('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)"> and <b>bold</b>');
    const host = h('div', null, f);
    assert.equal(host.querySelectorAll('script').length, 0);
    assert.equal(host.querySelectorAll('img').length, 0);
    assert.equal(host.querySelectorAll('b').length, 0);
    assert.deepEqual(shape(host), ['div', ['p', '<script>alert(1)</script>'], ['p', '<img src=x onerror="alert(1)"> and <b>bold</b>']]);
    for (const p of host.childNodes) for (const n of p.childNodes) assert.equal(n.nodeType, 3);
  });

  test('scene breaks become hr.sf-break; empty input gives an empty fragment', () => {
    const f = prose('Before.\n\n* * *\n\nAfter.\n\n---');
    assert.deepEqual(shape(f).map((x) => (Array.isArray(x) ? x[0] : x)), ['#frag', 'p', 'hr', 'p', 'hr']);
    assert.equal(f.childNodes[1].getAttribute('class'), 'sf-break');
    assert.equal(prose('').childNodes.length, 0);
    assert.equal(prose(null).childNodes.length, 0);
  });
});

// ---------------------------------------------------------------------------------------------
// StreamText
// ---------------------------------------------------------------------------------------------
describe('StreamText', () => {
  beforeEach(() => freshDom());

  test('instant mode: paragraphs grow in place, earlier paragraphs are kept, caret while streaming', () => {
    const st = StreamText({ typewriter: false });
    st.push('The forge was ');
    st.push('quiet.');
    const p1 = st.el.querySelector('p');
    assert.equal(p1.textContent, 'The forge was quiet.');
    assert.ok(st.el.querySelector('.sf-caret'));
    assert.equal(st.el.getAttribute('aria-busy'), 'true');
    st.push('\n');
    st.push('\nShe ');
    st.push('waited.');
    const ps = st.el.querySelectorAll('p');
    assert.equal(ps.length, 2);
    assert.equal(ps[0], p1, 'finished paragraph element reused');
    assert.equal(ps[0].textContent, 'The forge was quiet.');
    assert.equal(ps[1].textContent, 'She waited.');
    assert.equal(ps[1].lastChild.getAttribute('class'), 'sf-caret', 'caret at the end of the last paragraph');
    assert.equal(st.text, 'The forge was quiet.\n\nShe waited.');
  });

  test('plain text is appended to the tail text node (no rebuild per chunk)', () => {
    const st = StreamText({ typewriter: false });
    st.push('Hello');
    const node = st.el.querySelector('p').firstChild;
    st.push(' there');
    st.push(', friend');
    assert.equal(st.el.querySelector('p').firstChild, node);
    assert.equal(node.data, 'Hello there, friend');
  });

  test('italics split across chunks render as <em> (optimistic while streaming, final on done)', () => {
    const st = StreamText({ typewriter: false });
    st.push('He said *of co');
    assert.equal(st.el.querySelector('em').textContent, 'of co');
    st.push('urse* and left.');
    assert.equal(st.el.querySelector('em').textContent, 'of course');
    st.push(' Then *a stray');
    st.done();
    assert.equal(st.el.querySelectorAll('em').length, 1, 'unclosed marker is literal once done');
    assert.ok(st.el.textContent.endsWith('Then *a stray'));
    assert.equal(st.el.querySelector('.sf-caret'), null);
    assert.equal(st.el.getAttribute('aria-busy'), 'false');
  });

  test('set() replaces instantly; HTML stays literal; scene breaks', () => {
    const st = StreamText({ typewriter: false });
    st.push('old text');
    st.set('<b>new</b>\n\n***\n\nend');
    assert.equal(st.text, '<b>new</b>\n\n***\n\nend');
    assert.deepEqual(shape(st.el).slice(1).map((x) => x[0]), ['p', 'hr', 'p']);
    assert.equal(st.el.querySelectorAll('b').length, 0);
    st.set('');
    st.done();
    assert.equal(st.el.childNodes.length, 0);
  });

  test('typewriter reveals progressively and catches up with a large buffer', async () => {
    const st = StreamText({ typewriter: true, cps: 60, catchUp: 0.35 });
    const big = 'word '.repeat(600);
    const t0 = Date.now();
    st.push(big);
    assert.ok(st.el.textContent.length < big.length, 'not revealed instantly');
    await new Promise((r) => setTimeout(r, 60));
    const mid = st.el.textContent.length;
    assert.ok(mid > 0 && mid < big.trim().length, `partially revealed (${mid})`);
    await st.whenIdle();
    const ms = Date.now() - t0;
    assert.ok(ms < 8000, `caught up in ${ms} ms (3000 chars at a 60 cps base would take 50 s)`);
    st.done();
    assert.equal(st.el.textContent, big.trim());
  });

  test('done() flushes a pending typewriter reveal synchronously', () => {
    const st = StreamText({ typewriter: true, cps: 10 });
    st.push('Line one.\n\nLine two is longer.');
    st.done();
    assert.deepEqual(shape(st.el), ['div', ['p', 'Line one.'], ['p', 'Line two is longer.']]);
    const t = StreamText({ typewriter: false });
    t.push('a\n\n');
    assert.equal(t.el.querySelectorAll('p').length, 2, 'empty tail paragraph holds the caret while streaming');
    t.done();
    assert.deepEqual(shape(t.el), ['div', ['p', 'a']], 'no trailing empty paragraph once done');
  });
});

// ---------------------------------------------------------------------------------------------
// Controls (ARIA wiring on the fake DOM)
// ---------------------------------------------------------------------------------------------
describe('controls', () => {
  beforeEach(() => freshDom());

  test('Button: variant/size classes, icon, kbd, busy and disabled signals, async busy', async () => {
    const busy = signal(false);
    let clicks = 0;
    const b = Button({ label: 'Go', icon: 'play', variant: 'primary', size: 'sm', kbd: 'ctrl+enter', busy, onClick: () => clicks++ });
    assert.equal(b.tagName, 'BUTTON');
    assert.equal(b.getAttribute('type'), 'button');
    assert.ok(b.classList.contains('sf-btn--primary') && b.classList.contains('sf-btn--sm'));
    assert.ok(b.querySelector('svg'));
    assert.ok(b.querySelector('kbd'));
    busy.set(true);
    assert.equal(b.getAttribute('aria-busy'), 'true');
    b.dispatchEvent(ev('click'));
    assert.equal(clicks, 0, 'busy ignores clicks');
    busy.set(false);
    b.dispatchEvent(ev('click'));
    assert.equal(clicks, 1);
    let resolve;
    const a = Button({ label: 'Save', onClick: () => new Promise((r) => { resolve = r; }) });
    a.dispatchEvent(ev('click'));
    assert.equal(a.getAttribute('aria-busy'), 'true');
    resolve();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(a.getAttribute('aria-busy'), 'false');
    const icOnly = Button({ icon: 'more', title: 'More' });
    assert.equal(icOnly.getAttribute('aria-label'), 'More');
    assert.equal(icOnly.getAttribute('data-tip'), 'More');
  });

  test('IconButton: aria-label from title, aria-pressed toggle', () => {
    const on = signal(false);
    const b = IconButton({ icon: 'pen', title: 'Write', active: on });
    assert.equal(b.getAttribute('aria-label'), 'Write');
    assert.equal(b.getAttribute('aria-pressed'), 'false');
    on.set(true);
    assert.equal(b.getAttribute('aria-pressed'), 'true');
  });

  test('Toggle: role=switch, aria-checked, two-way signal, label for=id', () => {
    const v = signal(false);
    const changes = [];
    const t = Toggle({ checked: v, label: 'Typewriter', onChange: (b) => changes.push(b) });
    const sw = t.querySelector('[role="switch"]');
    const label = t.querySelector('label');
    assert.equal(label.getAttribute('for'), sw.getAttribute('id'));
    assert.equal(sw.getAttribute('aria-checked'), 'false');
    sw.dispatchEvent(ev('click'));
    assert.equal(sw.getAttribute('aria-checked'), 'true');
    assert.equal(v.get(), true);
    v.set(false);
    assert.equal(sw.getAttribute('aria-checked'), 'false');
    assert.deepEqual(changes, [true]);
  });

  test('Field: label for/id, hint and error described, aria-invalid follows an error signal', () => {
    const err = signal('Too short');
    const input = TextInput({ value: 'x' });
    const f = Field({ label: 'Key', hint: 'From openrouter.ai', error: err }, input);
    const label = f.querySelector('label');
    assert.equal(label.getAttribute('for'), input.getAttribute('id'));
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(input.getAttribute('aria-describedby').split(' ').length, 2);
    err.set(null);
    assert.equal(input.getAttribute('aria-invalid'), null);
    assert.equal(input.getAttribute('aria-describedby').split(' ').length, 1);
  });

  test('Field on a group (Segmented) uses aria-labelledby', () => {
    const seg = Segmented({ options: ['a', 'b'], value: 'a' });
    const f = Field({ label: 'Mode' }, seg);
    const lbl = f.querySelector('.sf-label');
    assert.equal(lbl.tagName, 'SPAN');
    assert.equal(seg.getAttribute('aria-labelledby'), lbl.getAttribute('id'));
  });

  test('TextInput: two-way signal binding and onEnter', () => {
    const v = signal('a');
    let entered = null;
    const input = TextInput({ value: v, onEnter: (val) => { entered = val; } });
    assert.equal(input.value, 'a');
    v.set('b');
    assert.equal(input.value, 'b');
    input.value = 'typed';
    input.dispatchEvent(ev('input'));
    assert.equal(v.get(), 'typed');
    input.dispatchEvent(ev('keydown', { key: 'Enter' }));
    assert.equal(entered, 'typed');
  });

  test('Chips: single (clearable / required) and multiple', () => {
    const one = Chips({ options: ['a', 'b'], value: 'a' });
    const [ca, cb] = one.querySelectorAll('.sf-chip');
    assert.equal(ca.getAttribute('aria-pressed'), 'true');
    cb.dispatchEvent(ev('click'));
    assert.equal(one.getValue(), 'b');
    cb.dispatchEvent(ev('click'));
    assert.equal(one.getValue(), null);
    const req = Chips({ options: ['a', 'b'], value: 'a', required: true });
    req.querySelector('.sf-chip').dispatchEvent(ev('click'));
    assert.equal(req.getValue(), 'a');
    const multi = signal(['x']);
    const m = Chips({ options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }], value: multi, multiple: true });
    m.querySelectorAll('.sf-chip')[1].dispatchEvent(ev('click'));
    assert.deepEqual(multi.get(), ['x', 'y']);
  });

  test('Segmented and Tabs: roving tabindex and arrow keys select', () => {
    const changes = [];
    const seg = Segmented({ options: ['do', 'say', 'story'], value: 'do', onChange: (v) => changes.push(v) });
    const items = seg.querySelectorAll('[role="radio"]');
    assert.deepEqual(items.map((b) => b.getAttribute('tabindex')), ['0', '-1', '-1']);
    items[0].dispatchEvent(ev('keydown', { key: 'ArrowRight', target: items[0] }));
    assert.equal(seg.getValue(), 'say');
    assert.equal(fakeDocument.activeElement, items[1]);
    items[1].dispatchEvent(ev('keydown', { key: 'ArrowLeft', target: items[1] }));
    items[0].dispatchEvent(ev('keydown', { key: 'ArrowLeft', target: items[0] }));
    assert.equal(seg.getValue(), 'story', 'wraps');
    assert.deepEqual(changes, ['say', 'do', 'story']);

    const tabs = Tabs({ tabs: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], active: 'a', prefix: 't' });
    const [ta, tb] = tabs.querySelectorAll('[role="tab"]');
    assert.equal(tabs.getAttribute('role'), 'tablist');
    assert.equal(ta.getAttribute('aria-selected'), 'true');
    assert.equal(ta.getAttribute('aria-controls'), 't-panel-a');
    ta.dispatchEvent(ev('keydown', { key: 'End', target: ta }));
    assert.equal(tb.getAttribute('aria-selected'), 'true');
    assert.equal(tb.getAttribute('tabindex'), '0');
    assert.equal(tabs.panelId('b'), 't-panel-b');
  });

  test('Kbd, Meter, Badge, Card, EmptyState render', () => {
    assert.deepEqual(Kbd('ctrl+k').querySelectorAll('kbd').map((k) => k.textContent), ['Ctrl', 'K']);
    const m = Meter({ value: 95, max: 100, tone: 'auto', label: 'Context' });
    assert.equal(m.getAttribute('data-tone'), 'danger');
    assert.equal(m.getAttribute('role'), 'meter');
    m.setValue(10);
    assert.equal(m.getAttribute('data-tone'), 'ok');
    assert.equal(Badge({ label: 'Free', tone: 'accent' }).classList.contains('sf-badge--accent'), true);
    let opened = 0;
    const c = Card({ title: '<i>T</i>', subtitle: 's', onClick: () => opened++ });
    const hit = c.querySelector('.sf-card-hit');
    assert.equal(hit.textContent, '<i>T</i>');
    hit.dispatchEvent(ev('click'));
    assert.equal(opened, 1);
    const e = EmptyState({ title: 'Nothing', action: { label: 'New' } });
    assert.ok(e.querySelector('.sf-btn--primary'));
  });
});

// ---------------------------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------------------------
describe('icons', () => {
  beforeEach(() => freshDom());
  const REQUIRED = ['home', 'forge', 'pen', 'play', 'theater', 'panels', 'globe', 'book', 'image', 'sliders', 'settings', 'plus', 'x',
    'check', 'chevron-left', 'chevron-right', 'chevron-down', 'chevron-up', 'more', 'search', 'stop', 'refresh', 'undo', 'trash',
    'copy', 'download', 'upload', 'edit', 'eye', 'eye-off', 'lock', 'unlock', 'star', 'sparkles', 'wand', 'dice', 'send', 'mic',
    'volume', 'volume-off', 'pause', 'skip', 'clock', 'map', 'user', 'users', 'heart', 'flame', 'message', 'list', 'grid', 'expand',
    'shrink', 'link', 'external', 'info', 'warn', 'key', 'cpu', 'cloud', 'wifi-off', 'drag', 'pin', 'filter', 'sort', 'moon', 'sun',
    'maximize', 'minimize', 'layers', 'feather', 'scroll', 'swords', 'music', 'camera', 'speech-bubble', 'zap'];

  test('every required icon exists', () => {
    for (const n of REQUIRED) assert.ok(ICON_NAMES.includes(n), n);
  });

  test('icon() builds a 24x24 stroke SVG with currentColor and the requested size', () => {
    for (const n of ICON_NAMES) {
      const svg = icon(n, { size: 20 });
      assert.equal(svg.getAttribute('viewBox'), '0 0 24 24', n);
      assert.equal(svg.getAttribute('width'), '20');
      assert.equal(svg.getAttribute('stroke'), 'currentColor');
      assert.equal(svg.getAttribute('stroke-width'), '1.6');
      assert.equal(svg.getAttribute('stroke-linecap'), 'round');
      assert.equal(svg.getAttribute('aria-hidden'), 'true');
      assert.ok(svg.childNodes.length > 0, n);
      for (const shapeEl of svg.childNodes) {
        if (shapeEl.tagName === 'path') assert.match(shapeEl.getAttribute('d'), /^M[\d.\- ,A-Za-z]+$/, n);
      }
    }
  });

  test('unknown names give a placeholder and never throw; title makes it an img', () => {
    const svg = icon('definitely-not-an-icon');
    assert.equal(svg.getAttribute('data-icon'), 'missing');
    assert.equal(svg.childNodes[0].tagName, 'rect');
    assert.doesNotThrow(() => icon(undefined));
    const named = icon('star', { title: 'Favourite' });
    assert.equal(named.getAttribute('role'), 'img');
    assert.equal(named.childNodes[0].tagName, 'title');
  });
});

// ---------------------------------------------------------------------------------------------
// Shortcuts
// ---------------------------------------------------------------------------------------------
describe('shortcut', () => {
  beforeEach(() => freshDom());
  const kev = (key, mods = {}, target = fakeDocument.body) => ev('keydown', { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target, ...mods });

  test('parseCombo understands aliases and punctuation', () => {
    assert.deepEqual(parseCombo('ctrl+enter'), { ctrl: true, alt: false, shift: false, meta: false, key: 'enter' });
    assert.equal(parseCombo('esc').key, 'escape');
    assert.equal(parseCombo('ctrl+.').key, '.');
    assert.equal(parseCombo('ctrl++').key, '+');
    assert.equal(parseCombo('mod+k').ctrl, true);
  });

  test('matchCombo: ctrl matches meta only on mac; extra modifiers reject; physical key fallback', () => {
    const c = parseCombo('ctrl+k');
    assert.equal(matchCombo(kev('k', { ctrlKey: true }), c, false), true);
    assert.equal(matchCombo(kev('k', { metaKey: true }), c, false), false);
    assert.equal(matchCombo(kev('k', { metaKey: true }), c, true), true);
    assert.equal(matchCombo(kev('k', { ctrlKey: true, altKey: true }), c, false), false);
    assert.equal(matchCombo(kev('k'), c, false), false);
    assert.equal(matchCombo(kev('л', { ctrlKey: true, code: 'KeyK' }), c, false), true);
    assert.equal(matchCombo(kev('?', { shiftKey: true }), parseCombo('?'), false), true);
    assert.equal(matchCombo(kev('Escape'), parseCombo('esc'), false), true);
  });

  test('dispatch: fires, ignores typing targets unless modified or esc, disposes', () => {
    const hits = [];
    const off1 = shortcut('ctrl+enter', () => hits.push('send'));
    const off2 = shortcut('k', () => hits.push('k'));
    const off3 = shortcut('esc', () => hits.push('esc'));
    const textarea = fakeDocument.createElement('textarea');
    fakeDocument.body.appendChild(textarea);
    const e1 = kev('Enter', { ctrlKey: true }, textarea);
    fakeDocument.dispatchEvent(e1);
    assert.equal(e1.defaultPrevented, true);
    fakeDocument.dispatchEvent(kev('k', {}, textarea));
    fakeDocument.dispatchEvent(kev('k'));
    fakeDocument.dispatchEvent(kev('Escape', {}, textarea));
    assert.deepEqual(hits, ['send', 'k', 'esc']);
    off1(); off2(); off3();
    fakeDocument.dispatchEvent(kev('Enter', { ctrlKey: true }));
    assert.equal(hits.length, 3);
  });

  test('scope: inner scope wins inside it; newest wins among equals; false passes on', () => {
    const view = fakeDocument.createElement('section');
    const field = fakeDocument.createElement('button');
    view.appendChild(field);
    fakeDocument.body.appendChild(view);
    const hits = [];
    const offs = [
      shortcut('ctrl+k', () => hits.push('global')),
      shortcut('ctrl+k', () => hits.push('view'), { scope: view }),
      shortcut('ctrl+.', () => { hits.push('a'); }),
      shortcut('ctrl+.', () => { hits.push('b'); return false; }),
    ];
    fakeDocument.dispatchEvent(kev('k', { ctrlKey: true }, field));
    fakeDocument.dispatchEvent(kev('.', { ctrlKey: true }));
    offs.forEach((f) => f());
    assert.deepEqual(hits, ['view', 'b', 'a']);
  });
});

// ---------------------------------------------------------------------------------------------
// Design tokens: names, true black, WCAG AA in every theme
// ---------------------------------------------------------------------------------------------
const TOKENS_CSS = readFileSync(fileURLToPath(new URL('../app/css/tokens.css', import.meta.url)), 'utf8');

const SPEC_TOKENS = `--bg --surface-1 --surface-2 --surface-3 --line --line-strong
--text --text-dim --text-faint --accent --accent-ink --accent-soft
--danger --warn --ok
--font-read --font-ui --font-mono --read-size --read-leading --read-measure
--r-1 --r-2 --r-3 --r-pill
--s-1 --s-2 --s-3 --s-4 --s-5 --s-6 --s-7 --s-8
--shadow-pop --blur-glass --t-fast --t-med --ease
--rail-w --topbar-h --z-rail --z-drawer --z-modal --z-toast`.split(/\s+/);

const COLOR_TOKENS = ['--bg', '--surface-1', '--surface-2', '--surface-3', '--line', '--line-strong', '--text', '--text-dim',
  '--text-faint', '--accent', '--accent-ink', '--accent-soft', '--danger', '--warn', '--ok'];

/** Top-level rules of tokens.css: [{ selectors: [...], decls: { name: value } }]. @-rules are skipped. */
function parseTopLevelRules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const prelude = src.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
    const body = src.slice(open + 1, j - 1);
    if (!prelude.startsWith('@')) {
      const decls = {};
      for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) decls[m[1]] = m[2].trim().replace(/\s+/g, ' ');
      rules.push({ selectors: prelude.split(',').map((s) => s.trim()), decls });
    }
    i = j;
  }
  return rules;
}

const RULES = parseTopLevelRules(TOKENS_CSS);
const THEMES = ['oled', 'dusk', 'ember', 'paper'];

function themeBlock(theme) {
  const sel = `:root[data-theme="${theme}"]`;
  const out = {};
  for (const r of RULES) if (r.selectors.includes(sel)) Object.assign(out, r.decls);
  return out;
}
function effectiveTokens(theme) {
  const out = {};
  for (const r of RULES) if (r.selectors.includes(':root')) Object.assign(out, r.decls);
  return Object.assign(out, themeBlock(theme));
}

/** The CSS rule for --accent-ink (relative colour, xyz-d65 y channel vs 0.179) evaluated in JS. */
function cssAccentInk(accent) {
  return luminance(accent) < 0.179 ? '#ffffff' : '#000000';
}

describe('design tokens', () => {
  test('every SPEC 7.2 token is defined in every theme (base :root + theme block)', () => {
    for (const t of THEMES) {
      const tok = effectiveTokens(t);
      for (const name of SPEC_TOKENS) assert.ok(tok[name] !== undefined && tok[name] !== '', `${t}: ${name}`);
    }
  });

  test('each theme block defines its own colour tokens', () => {
    for (const t of THEMES) {
      const block = themeBlock(t);
      for (const name of COLOR_TOKENS) assert.ok(parseColor(block[name]), `${t}: ${name} = ${block[name]}`);
    }
  });

  test('oled --bg is true black and the default (:root) theme is oled', () => {
    const rootRule = RULES.find((r) => r.selectors.includes(':root') && r.selectors.includes(':root[data-theme="oled"]'));
    assert.ok(rootRule, 'oled shares the :root block');
    assert.match(rootRule.decls['--bg'], /^#0{3}(0{3})?$/);
    assert.match(effectiveTokens('oled')['--bg'], /^#0{3}(0{3})?$/);
  });

  test('SPEC values for oled and the fixed scale', () => {
    const o = effectiveTokens('oled');
    assert.equal(o['--surface-1'], '#08080a');
    assert.equal(o['--surface-2'], '#0f0f12');
    assert.equal(o['--surface-3'], '#17171c');
    assert.equal(o['--text'], '#e9e6e1');
    assert.equal(o['--text-dim'], '#a09d98');
    assert.equal(o['--text-faint'], '#6b6966');
    assert.equal(o['--accent'], '#ff7a3d');
    assert.deepEqual([o['--r-1'], o['--r-2'], o['--r-3'], o['--r-pill']], ['4px', '8px', '14px', '999px']);
    assert.deepEqual(['--s-1', '--s-2', '--s-3', '--s-4', '--s-5', '--s-6', '--s-7', '--s-8'].map((k) => o[k]),
      ['4px', '8px', '12px', '16px', '24px', '32px', '48px', '72px']);
    assert.equal(o['--t-fast'], '140ms');
    assert.equal(o['--t-med'], '220ms');
    assert.equal(o['--ease'], 'cubic-bezier(.2, .7, .2, 1)');
    assert.equal(o['--rail-w'], '56px');
    assert.equal(o['--topbar-h'], '44px');
    assert.equal(o['--read-size'], '18px');
    assert.equal(o['--read-leading'], '1.7');
  });

  test('WCAG AA contrast for the key pairs in every theme', () => {
    const pairs = [
      ['--text', '--bg', 7], ['--text-dim', '--bg', 4.5], ['--text', '--surface-1', 4.5], ['--text', '--surface-2', 4.5],
      ['--text', '--surface-3', 4.5], ['--text-dim', '--surface-2', 4.5], ['--text-faint', '--bg', 3],
      ['--accent-ink', '--accent', 4.5], ['--danger', '--bg', 4.5], ['--danger', '--surface-2', 4.5],
      ['--warn', '--bg', 3], ['--ok', '--bg', 3], ['--accent', '--bg', 3],
    ];
    for (const t of THEMES) {
      const tok = effectiveTokens(t);
      const bg = parseColor(tok['--bg']);
      for (const [fg, on, min] of pairs) {
        const back = composite(parseColor(tok[on]), bg);
        const r = contrastRatio(parseColor(tok[fg]), back);
        assert.ok(r >= min, `${t}: ${fg} on ${on} = ${r.toFixed(2)} (needs ${min})`);
      }
      // static --accent-text / --accent-ring fallbacks must read on the background too
      assert.ok(contrastRatio(tok['--accent-text'], tok['--bg']) >= 4.5, `${t}: --accent-text`);
      assert.ok(contrastRatio(tok['--accent-ring'], tok['--bg']) >= 3, `${t}: --accent-ring`);
      // hairlines stay hairlines: visible but faint
      const line = contrastRatio(composite(parseColor(tok['--line-strong']), bg), bg);
      assert.ok(line > 1.1 && line < 3, `${t}: --line-strong contrast ${line.toFixed(2)}`);
    }
  });

  test('derived --accent-ink rule ships as the WCAG luminance switch and reads on every genre accent', () => {
    assert.match(TOKENS_CSS, /--accent-ink:\s*color\(from var\(--accent\) xyz-d65[\s\S]*?0\.179 - y/);
    assert.match(TOKENS_CSS, /--accent-soft:\s*color-mix\(in srgb, var\(--accent\) 14%, transparent\)/);
    const accents = [...THEMES.map((t) => effectiveTokens(t)['--accent']), ...GENRES.map((g) => g.accent)];
    for (const a of accents) {
      const ink = cssAccentInk(a);
      assert.equal(ink, accentInk(a), `JS and CSS rules agree for ${a}`);
      const r = contrastRatio(ink, a);
      assert.ok(r >= 4.5, `ink ${ink} on ${a} = ${r.toFixed(2)}`);
    }
    // static fallback ink matches the rule for each theme's default accent
    for (const t of THEMES) {
      const tok = effectiveTokens(t);
      assert.ok(contrastRatio(tok['--accent-ink'], tok['--accent']) >= 4.5, `${t}: static ink`);
    }
  });

  test('contrast helpers: known values', () => {
    assert.equal(contrastRatio('#000', '#fff').toFixed(1), '21.0');
    assert.equal(contrastRatio('#777', '#777'), 1);
    assert.deepEqual(parseColor('rgba(255, 255, 255, .07)'), { r: 255, g: 255, b: 255, a: 0.07 });
    assert.deepEqual(parseColor('#0f08'), { r: 0, g: 255, b: 0, a: 136 / 255 });
    assert.equal(parseColor('oklch(0.5 0 0)'), null);
  });
});

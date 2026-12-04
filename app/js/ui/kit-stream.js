// Story Forge UI kit, story text: prose() and StreamText().
// Model output and user text are only ever inserted as text nodes. The only markup recognised is
// blank-line paragraphs, single newlines (<br>), *italic*, **bold** and scene breaks (*** / --- /
// ~~~ / ⁂ on a line of their own). Everything else, HTML included, comes out as literal text.

import { h, doc } from './kit-core.js';
import { prefersReducedMotion } from './kit-overlays.js';

const BREAK_RE = /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:~\s*){3,}|⁂|(?:•\s*){3,})$/;

/** Split story text into paragraph sources (trimmed). Empty paragraphs are dropped except the last when `keepLast`. */
function splitParagraphs(text, keepLast = false) {
  const parts = String(text ?? '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  const out = [];
  parts.forEach((p, i) => {
    const t = p.replace(/^\s+/, '').replace(/\s+$/, '');
    if (t || (keepLast && i === parts.length - 1)) out.push(t);
  });
  return out;
}

function isBreak(src) {
  return BREAK_RE.test(src);
}

// Paragraph kinds of the WooJuice chat format (data/stacks.js): "> " written words, a whole
// paragraph in parentheses (an inner thought), a "VC:" voice line. Others are plain.
function paraKind(src) {
  const lines = src.split('\n');
  if (/^[ \t]*>/.test(src) && lines.every((l) => /^[ \t]*>/.test(l) || !l.trim())) return 'written';
  if (src.length > 2 && /^\([^()]*\)?$/.test(src)) return 'thought';
  if (/^VC:/i.test(src)) return 'call';
  return '';
}

// What a paragraph shows: written lines lose their "> " marker.
function paraText(src, kind) {
  return kind === 'written' ? src.split('\n').map((l) => l.replace(/^[ \t]*>[ \t]?/, '')).join('\n') : src;
}

function setParaClass(el, kind) {
  const cls = kind ? `sf-${kind}` : '';
  if ((el.getAttribute('class') || '') === cls) return;
  if (cls) el.setAttribute('class', cls); else el.removeAttribute('class');
}

function isSpace(ch) {
  return ch === undefined || /\s/.test(ch);
}

/** Index of the closing marker for an emphasis run opened at `from`, or -1. */
function findClose(text, from, mark) {
  if (from >= text.length || isSpace(text[from])) return -1;
  let j = from;
  while (j < text.length) {
    const k = text.indexOf('*', j);
    if (k < 0) return -1;
    if (mark === '*') {
      if (text[k + 1] === '*') {
        // a nested **bold** run inside italics: skip past its closing marker
        const close = text.indexOf('**', k + 2);
        if (close < 0) return -1;
        j = close + 2;
        continue;
      }
      if (k > from && !isSpace(text[k - 1])) return k;
      j = k + 1;
    } else {
      if (text[k + 1] === '*' && k > from && !isSpace(text[k - 1])) {
        // '***' closing bold that contains an open italic: the italic takes the first star
        const stars = (text.slice(from, k).match(/\*/g) || []).length;
        return text[k + 2] === '*' && stars % 2 === 1 ? k + 1 : k;
      }
      j = k + (text[k + 1] === '*' ? 2 : 1);
    }
  }
  return -1;
}

function appendText(d, parent, text) {
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (i > 0) parent.appendChild(d.createElement('br'));
    if (line) parent.appendChild(d.createTextNode(line));
  });
}

/**
 * Render inline story markup into `parent`. With `optimistic`, an emphasis marker that has not
 * been closed yet (mid-stream) styles the rest of the text instead of showing a literal `*`.
 */
function renderInline(d, parent, text, optimistic = false) {
  let buf = '';
  let i = 0;
  const flush = () => { if (buf) { appendText(d, parent, buf); buf = ''; } };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '*') {
      const dbl = text[i + 1] === '*';
      const mark = dbl ? '**' : '*';
      const start = i + mark.length;
      let end = findClose(text, start, mark);
      let open = false;
      if (end < 0 && optimistic && start < text.length && !isSpace(text[start]) && !text.slice(start).includes(mark)) {
        end = text.length;
        open = true;
      }
      if (end > start) {
        flush();
        const el = d.createElement(dbl ? 'strong' : 'em');
        renderInline(d, el, text.slice(start, end), optimistic);
        parent.appendChild(el);
        i = open ? text.length : end + mark.length;
        continue;
      }
      buf += mark;
      i += mark.length;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();
}

/**
 * Story text to a DocumentFragment of `<p>` paragraphs: blank lines separate paragraphs, single
 * newlines become `<br>`, `*italic*` becomes `<em>`, `**bold**` becomes `<strong>`, a line of
 * `***` / `---` / `~~~` becomes a scene break (`<hr class="sf-break">`). Quotes and everything
 * else are kept as literal text; HTML in the input is never parsed.
 * @param {string} text
 * @returns {DocumentFragment}
 */
export function prose(text) {
  const d = doc();
  const f = d.createDocumentFragment();
  for (const src of splitParagraphs(text)) {
    if (isBreak(src)) {
      const hr = d.createElement('hr');
      hr.setAttribute('class', 'sf-break');
      f.appendChild(hr);
      continue;
    }
    const p = d.createElement('p');
    const kind = paraKind(src);
    setParaClass(p, kind);
    renderInline(d, p, paraText(src, kind));
    f.appendChild(p);
  }
  return f;
}

function scrollParent(el) {
  const d = globalThis.document;
  const gcs = globalThis.getComputedStyle;
  let n = el.parentElement;
  while (n && gcs) {
    const oy = gcs(n).overflowY;
    if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return n;
    n = n.parentElement;
  }
  return d?.scrollingElement || d?.documentElement || null;
}

/**
 * Streaming story text.
 * - `push(chunk)` appends streamed text. With `typewriter` it is revealed at a reading cadence
 *   (`cps` chars/s) that speeds up as the buffer grows, so it stays within ~`catchUp` seconds of
 *   the stream. Without it (or with reduced motion) text appears at once.
 * - `set(text)` replaces the content instantly; `done()` flushes and removes the caret.
 * - `text` is the full text pushed so far; `whenIdle()` resolves when the reveal has caught up.
 * Paragraphs follow `prose()` rules; finished paragraphs are kept, only the tail paragraph is
 * updated (plain text is appended in place). A blinking accent caret shows while streaming. The
 * nearest scrollable ancestor follows the text only while the user is at the bottom.
 * @param {{ typewriter?: boolean, cps?: number, catchUp?: number, className?: any, follow?: boolean }} [opts]
 * @returns {{ el: HTMLElement, push(chunk: string): void, set(text: string): void, done(): void, readonly text: string, readonly streaming: boolean, whenIdle(): Promise<void> }}
 */
export function StreamText({ typewriter = true, cps = 60, catchUp = 0.35, className = 'read', follow = true } = {}) {
  const d = doc();
  const el = h('div', { class: ['sf-stream', className], 'aria-busy': 'false' });
  const caret = h('span', { class: 'sf-caret', 'aria-hidden': 'true' });
  /** @type {{ el: HTMLElement, src: string, kind: string, opt: boolean, tail: Text|null }[]} */
  const paras = [];
  let full = '';
  let shown = 0;
  let streaming = false;
  let frame = null;
  let lastTime = 0;
  let carry = 0;
  let scroller = null;
  let waiters = [];

  // Next frame: requestAnimationFrame, raced against a timer so the reveal keeps going where
  // frames are throttled or paused (background tabs, headless runs).
  const raf = (fn) => {
    const now = () => globalThis.performance?.now?.() ?? Date.now();
    let fired = false;
    let frameId = null;
    const run = (t) => {
      if (fired) return;
      fired = true;
      clearTimeout(timerId);
      if (frameId !== null) globalThis.cancelAnimationFrame?.(frameId);
      fn(typeof t === 'number' ? t : now());
    };
    const timerId = setTimeout(() => run(now()), globalThis.requestAnimationFrame ? 50 : 16);
    if (globalThis.requestAnimationFrame && !globalThis.document?.hidden) frameId = globalThis.requestAnimationFrame(run);
    return { cancel: () => { fired = true; clearTimeout(timerId); if (frameId !== null) globalThis.cancelAnimationFrame?.(frameId); } };
  };

  const settle = () => {
    if (shown < full.length) return;
    const list = waiters;
    waiters = [];
    for (const fn of list) fn();
  };

  const updatePara = (rec, src, optimistic) => {
    const kind = paraKind(src);
    const same = kind === paraKind(rec.src) && kind !== 'written';
    setParaClass(rec.el, kind);
    const delta = src.startsWith(rec.src) ? src.slice(rec.src.length) : null;
    if (rec.tail && same && delta !== null && !src.includes('*') && !delta.includes('\n') && rec.opt === optimistic) {
      if (delta) rec.tail.appendData(delta);
      return;
    }
    while (rec.el.firstChild) rec.el.removeChild(rec.el.firstChild);
    renderInline(d, rec.el, paraText(src, kind), optimistic);
    const last = rec.el.lastChild;
    rec.tail = !src.includes('*') && last && last.nodeType === 3 ? last : null;
    if (!rec.tail && !src.includes('*') && src === '') {
      rec.tail = d.createTextNode('');
      rec.el.appendChild(rec.tail);
    }
  };

  const render = (text) => {
    // while streaming keep a trailing empty paragraph (the caret's home after a blank line)
    const list = splitParagraphs(text, streaming);
    for (let i = 0; i < list.length; i++) {
      const src = list[i];
      const isLast = i === list.length - 1;
      const optimistic = streaming && isLast;
      const kind = isBreak(src) ? 'hr' : 'p';
      let rec = paras[i];
      if (rec && rec.kind === kind && rec.src === src && rec.opt === optimistic) continue;
      if (!rec || rec.kind !== kind) {
        const node = d.createElement(kind);
        if (kind === 'hr') node.setAttribute('class', 'sf-break');
        if (rec) el.replaceChild(node, rec.el); else el.appendChild(node);
        rec = { el: node, src: '', kind, opt: optimistic, tail: null };
        paras[i] = rec;
      }
      if (kind === 'p') updatePara(rec, src, optimistic);
      rec.src = src;
      rec.opt = optimistic;
    }
    while (paras.length > list.length) {
      const rec = paras.pop();
      if (rec.el.parentNode) rec.el.parentNode.removeChild(rec.el);
    }
    // caret at the end of the last paragraph while streaming
    if (streaming) {
      const last = paras[paras.length - 1];
      const host = last && last.kind === 'p' ? last.el : el;
      if (caret.parentNode !== host || host.lastChild !== caret) host.appendChild(caret);
    } else if (caret.parentNode) {
      caret.parentNode.removeChild(caret);
    }
  };

  const draw = () => {
    let stick = false;
    if (follow && el.isConnected) {
      if (!scroller || !scroller.contains?.(el)) scroller = scrollParent(el);
      if (scroller) stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    }
    render(full.slice(0, shown));
    if (stick && scroller) scroller.scrollTop = scroller.scrollHeight;
  };

  const tick = (now) => {
    frame = null;
    const backlog = full.length - shown;
    if (backlog <= 0) { lastTime = 0; carry = 0; settle(); return; }
    const dt = lastTime ? Math.min(0.1, Math.max(0, (now - lastTime) / 1000)) : 1 / 60;
    lastTime = now;
    const rate = Math.max(cps, backlog / Math.max(0.05, catchUp));
    carry += rate * dt;
    let n = Math.floor(carry);
    if (n >= 1) {
      carry -= n;
      let next = Math.min(full.length, shown + n);
      const code = full.charCodeAt(next - 1);
      if (code >= 0xd800 && code <= 0xdbff) next = Math.min(full.length, next + 1);
      shown = next;
      draw();
    }
    if (shown < full.length) frame = raf(tick); else { lastTime = 0; carry = 0; settle(); }
  };

  const instant = () => !typewriter || prefersReducedMotion();

  const api = {
    el,
    push(chunk) {
      if (chunk === null || chunk === undefined || chunk === '') return;
      full += String(chunk);
      const first = !streaming;
      if (first) { streaming = true; el.setAttribute('aria-busy', 'true'); el.classList.add('is-streaming'); }
      if (instant()) {
        if (frame) { frame.cancel(); frame = null; }
        shown = full.length;
        draw();
        settle();
      } else {
        if (first) draw();           // show the caret right away, before the first reveal frame
        if (!frame) frame = raf(tick);
      }
    },
    set(text) {
      if (frame) { frame.cancel(); frame = null; }
      full = String(text ?? '');
      shown = full.length;
      lastTime = 0;
      carry = 0;
      draw();
      settle();
    },
    done() {
      if (frame) { frame.cancel(); frame = null; }
      shown = full.length;
      streaming = false;
      el.setAttribute('aria-busy', 'false');
      el.classList.remove('is-streaming');
      lastTime = 0;
      carry = 0;
      draw();
      settle();
    },
    whenIdle() {
      if (shown >= full.length) return Promise.resolve();
      return new Promise((resolve) => waiters.push(resolve));
    },
    get text() { return full; },
    get streaming() { return streaming; },
  };
  return api;
}

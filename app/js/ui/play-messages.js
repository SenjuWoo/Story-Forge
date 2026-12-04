// Play view: the conversation column. Keyed rendering of a session's messages (a message is only
// rebuilt when its text, version, picture or edit state changes, so living pictures keep playing),
// the streaming placeholder, and every per-message action: swipe, regenerate, edit in place,
// delete from here, copy, narrate and "illustrate this moment".

import {
  h, clear, onCleanup, IconButton, Button, TextArea, StreamText, prose, confirmDialog, toast, copyText
} from './kit.js';
import { msgText, getEntry } from '../core/schema.js';
import { regenerateReply } from '../core/play.js';
import { sceneImageRequest } from '../core/images.js';
import { LivingFrame, makeImage } from './media.js';
import { speakerName, truncateFrom, initialOf, INPUT_MODES } from './play-logic.js';

/**
 * Round avatar for a codex character: its portrait (still picture) or its initial.
 * @param {object} app
 * @param {object|null} entry
 * @param {{ name?: string, size?: 'sm'|'md'|'lg' }} [opts]
 * @returns {HTMLElement}
 */
export function avatar(app, entry, { name = '', size = 'md' } = {}) {
  const label = (entry && entry.name) || name || '';
  const el = h('span', { class: ['play-avatar', `play-avatar--${size}`], 'aria-hidden': 'true' },
    h('span.play-avatar-initial', null, initialOf(label)));
  if (entry && entry.imageAssetId) {
    const frame = LivingFrame(app, { assetId: entry.imageAssetId, living: false, interactive: false, label });
    el.appendChild(frame.el);
    onCleanup(el, () => frame.destroy());
  }
  return el;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The message list for the Play view.
 * @param {object} app
 * @param {{ project: () => object, session: () => object|null, busy: { get(): boolean, set(v: boolean): void },
 *   changed: () => void }} ctl changed() runs after an action changed the session (scene bar, list)
 * @returns {{ el: HTMLElement, render(): void, reset(): void, pending(opts: { role: string, entry?: object, name?: string }): object,
 *   clearPending(): void, toEnd(): void, destroy(): void }}
 */
export function createMessageList(app, ctl) {
  const column = h('div.play-column', { role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  const scroller = h('div.play-log.scroll', null, column);
  const cache = new Map(); // msg id -> { key, el }
  let editingId = null;
  let streamingId = null;
  let streamer = null;
  let pendingEl = null;

  const toEnd = () => { scroller.scrollTop = scroller.scrollHeight; };
  const nearEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;

  const keyOf = (m, isLastReply) => [
    m.active, m.versions.length, msgText(m), m.assetId || '', isLastReply ? 1 : 0, editingId === m.id ? 1 : 0, streamingId === m.id ? 1 : 0
  ].join('|');

  function lastReplyId(s) {
    const last = s.messages[s.messages.length - 1];
    return last && (last.role === 'narrator' || last.role === 'character') ? last.id : null;
  }

  function render() {
    const s = ctl.session();
    if (!s) { reset(); return; }
    const stick = nearEnd();
    const lastId = lastReplyId(s);
    const seen = new Set();
    let prev = null;
    for (const m of s.messages) {
      if (m.role === 'system') continue;
      seen.add(m.id);
      const key = keyOf(m, m.id === lastId);
      let rec = cache.get(m.id);
      if (!rec || rec.key !== key) {
        const el = buildMessage(m, m.id === lastId);
        if (rec) { rec.el.replaceWith(el); clear(rec.el); }
        rec = { key, el };
        cache.set(m.id, rec);
      }
      const want = prev ? prev.nextSibling : column.firstChild;
      if (want !== rec.el) column.insertBefore(rec.el, want);
      prev = rec.el;
    }
    for (const [id, rec] of cache) {
      if (!seen.has(id)) { clear(rec.el); rec.el.remove(); cache.delete(id); }
    }
    if (pendingEl) column.appendChild(pendingEl);
    if (stick) toEnd();
  }

  function reset() {
    for (const rec of cache.values()) { clear(rec.el); rec.el.remove(); }
    cache.clear();
    editingId = null;
    streamingId = null;
    clearPending();
    clear(column);
  }

  function head(m, name) {
    const s = ctl.session();
    if (m.role === 'narrator') return null;
    const mode = m.role === 'player' ? INPUT_MODES.find((x) => x.value === (m.inputMode || 'do')) : null;
    return h('div.play-msg-head', null,
      h('span.play-msg-name', null, name || (m.role === 'player' ? speakerName(ctl.project(), s, m) : '')),
      mode ? h('span.play-msg-mode', null, mode.label) : null);
  }

  function body(m) {
    const s = ctl.session();
    if (streamingId === m.id && streamer) return h('div.play-msg-text', null, streamer.el);
    if (editingId === m.id) {
      const ta = TextArea({ value: msgText(m), autosize: true, rows: 3, maxRows: 20, read: m.role !== 'player', ariaLabel: 'Edit message', class: 'play-edit',
        onSubmit: () => saveEdit() });
      const saveEdit = () => {
        const v = ta.getValue();
        if (!m.versions.length) m.versions.push({ text: v, ts: new Date().toISOString(), model: '' });
        else m.versions[m.active].text = v;
        s.updatedAt = new Date().toISOString();
        editingId = null;
        app.saveProject();
        render();
        ctl.changed();
      };
      const box = h('div.play-editor', null, ta, h('div.play-editor-actions', null,
        Button({ label: 'Cancel', size: 'sm', variant: 'quiet', onClick: () => { editingId = null; render(); } }),
        Button({ label: 'Save', size: 'sm', variant: 'primary', kbd: 'ctrl+enter', class: 'play-edit-save', onClick: saveEdit })));
      setTimeout(() => { if (ta.isConnected) { ta.focus(); ta.resize?.(); } }, 0);
      return box;
    }
    const text = msgText(m);
    if (m.role === 'player' && m.inputMode === 'say') return h('div.play-msg-text.read.no-lead', null, h('p', null, `“${text.replace(/^["“]|["”]$/g, '')}”`));
    return h('div.play-msg-text.read.no-lead', null, prose(text));
  }

  function art(m) {
    if (!m.assetId) return null;
    const frame = LivingFrame(app, { assetId: m.assetId, hint: msgText(m), ratio: '1216 / 832', label: 'Illustration of this moment' });
    const fig = h('figure.play-msg-art', null, frame.el);
    onCleanup(fig, () => frame.destroy());
    return fig;
  }

  function tools(m, isLastReply) {
    const n = m.versions.length;
    const idle = () => !ctl.busy.get();
    const swipe = n > 1 ? h('div.play-swipe', null,
      IconButton({ icon: 'chevron-left', title: 'Previous version', size: 'sm', class: 'play-swipe-prev', disabled: () => !idle() || m.active <= 0, onClick: () => swipeTo(m, m.active - 1) }),
      h('span.play-swipe-count', { 'aria-live': 'polite' }, `${m.active + 1} / ${n}`),
      IconButton({ icon: 'chevron-right', title: 'Next version', size: 'sm', class: 'play-swipe-next', disabled: () => !idle() || m.active >= n - 1, onClick: () => swipeTo(m, m.active + 1) })) : null;
    return h('div.play-msg-tools', null,
      swipe,
      isLastReply ? IconButton({ icon: 'refresh', title: 'Regenerate (adds a version)', size: 'sm', class: 'play-regen', disabled: () => !idle(), onClick: () => regenerate(m) }) : null,
      IconButton({ icon: 'edit', title: 'Edit', size: 'sm', class: 'play-edit-btn', disabled: () => !idle(), onClick: () => { editingId = m.id; render(); } }),
      IconButton({ icon: 'copy', title: 'Copy', size: 'sm', onClick: async () => { if (await copyText(msgText(m))) toast('Copied', { tone: 'ok', ms: 1600 }); } }),
      IconButton({ icon: 'volume', title: 'Narrate', size: 'sm', onClick: () => app.speak(msgText(m)) }),
      m.role !== 'player' ? IconButton({ icon: 'image', title: 'Illustrate this moment', size: 'sm', class: 'play-illustrate', disabled: () => !idle(), onClick: () => illustrate(m) }) : null,
      IconButton({ icon: 'trash', title: 'Delete this and everything after', size: 'sm', variant: 'danger', tipPos: 'left', class: 'play-delete', disabled: () => !idle(), onClick: () => remove(m) }));
  }

  function buildMessage(m, isLastReply) {
    const project = ctl.project();
    const entry = m.role === 'character' && m.charId ? getEntry(project, m.charId) : null;
    const name = entry ? entry.name : '';
    return h('article', {
      class: ['play-msg', `play-msg--${m.role}`, m.role === 'player' ? `play-msg--${m.inputMode || 'do'}` : null],
      dataset: { msgId: m.id }
    },
    m.role === 'character' ? avatar(app, entry, { name }) : null,
    h('div.play-msg-main', null, head(m, name), body(m), art(m), streamingId === m.id ? null : tools(m, isLastReply)));
  }

  function swipeTo(m, i) {
    if (i < 0 || i >= m.versions.length) return;
    m.active = i;
    app.saveProject();
    render();
  }

  async function regenerate(m) {
    const s = ctl.session();
    if (!s || ctl.busy.get()) return;
    ctl.busy.set(true);
    streamer = StreamText({ typewriter: app.settings.ui.typewriter !== false, className: ['read', 'no-lead'] });
    streamingId = m.id;
    render();
    const out = await app.task('Writing another version', (signal, task) => regenerateReply(app.ctx, ctl.project(), s, {
      msgId: m.id, signal, onDelta: (d) => streamer.push(d), onStatus: (q) => task.setStatus(q && q.queuePosition ? `Queue position ${q.queuePosition}` : '')
    })).catch(() => null);
    streamer.done();
    streamingId = null;
    streamer = null;
    ctl.busy.set(false);
    if (out) app.saveProject();
    render();
  }

  async function illustrate(m) {
    const s = ctl.session();
    if (!s || ctl.busy.get()) return;
    const text = msgText(m);
    ctl.busy.set(true);
    try {
      const req = await app.task('Imagining the picture', (signal) => sceneImageRequest(app.ctx, ctl.project(), { text, castIds: s.castIds, signal })).catch(() => null);
      if (!req) return;
      const id = await makeImage(app, req, { label: 'Illustrating this moment', caption: clip(text.replace(/\s+/g, ' '), 120), link: { type: 'session', id: s.id }, project: ctl.project() });
      if (!id) return;
      m.assetId = id;
      app.saveProject();
    } finally {
      ctl.busy.set(false);
      render();
      ctl.changed();
    }
  }

  async function remove(m) {
    const s = ctl.session();
    if (!s) return;
    const i = s.messages.indexOf(m);
    const n = s.messages.length - i;
    const ok = await confirmDialog({
      title: n > 1 ? 'Delete this message and everything after it?' : 'Delete this message?',
      body: n > 1 ? `${n} messages will be removed from this session.` : 'It is removed from this session.',
      confirmLabel: 'Delete', danger: true
    });
    if (!ok) return;
    truncateFrom(s, m.id);
    s.updatedAt = new Date().toISOString();
    app.saveProject();
    render();
    ctl.changed();
  }

  function pending({ role, entry = null, name = '' }) {
    clearPending();
    const st = StreamText({ typewriter: app.settings.ui.typewriter !== false, className: ['read', 'no-lead'] });
    pendingEl = h('article', { class: ['play-msg', `play-msg--${role}`, 'play-msg--pending'] },
      role === 'character' ? avatar(app, entry, { name }) : null,
      h('div.play-msg-main', null,
        role === 'character' ? h('div.play-msg-head', null, h('span.play-msg-name', null, (entry && entry.name) || name)) : null,
        h('div.play-msg-text', null, st.el),
        h('div.play-msg-wait', null, h('span.play-dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span.sr-only', null, 'Writing'))));
    column.appendChild(pendingEl);
    toEnd();
    return st;
  }

  function clearPending() {
    if (pendingEl) { clear(pendingEl); pendingEl.remove(); pendingEl = null; }
  }

  return { el: scroller, render, reset, pending, clearPending, toEnd, destroy: reset };
}

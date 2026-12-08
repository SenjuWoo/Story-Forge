// Play view: the conversation column. Keyed rendering of a session's messages (a message is only
// rebuilt when its text, version, picture, marks or edit state change, so living pictures keep
// playing), the writing bubble, and every per-message action: swipe (the last version of a reply
// writes another), regenerate any reply, keep writing, edit as a new version, delete one or from
// here, branch, checkpoint, hide from the model, copy, read aloud, illustrate and "why this reply".

import {
  h, clear, onCleanup, IconButton, Button, TextArea, StreamText, prose, confirmDialog, promptDialog, toast, copyText, Menu, Drawer
} from './kit.js';
import { msgText, getEntry } from '../core/schema.js';
import {
  regenerateReply, continueMessage, editMessage, swipeMessage, deleteMessage, deleteFrom, setHidden, clearStale,
  branchSession, addCheckpoint, reportFor, fixMessage, rewriteMessage, regexStore, regexDisplay, regexPlacementOf, messageTime
} from '../core/play.js';
import { REGEX_PLACEMENT } from '../core/regex.js';
import { fixGuidance, reviewOf, criticSettings } from '../core/critic.js';
import { createCriticRunner } from './play-critic.js';
import { sceneImageRequest, generateImage } from '../core/images.js';
import { LivingFrame, makeImage, addToGallery } from './media.js';
import { sceneMotion, animateScene } from './scene-motion.js';
import { inspectorBody } from './shell-inspector.js';
import { speakerName, INPUT_MODES } from './play-logic.js';
import { speakerPortrait, setSpeakingFor, readAloud } from './play-portrait.js';
import { isRpg, regenerateRpgReply, syncRpgVersion } from '../core/rpg.js';
import { resolveStack } from '../core/prompt.js';
import { formatProfileOf, sayBubbleText } from '../core/prompt-render.js';
import { rpgMessageExtras, rpgKey } from './play-rpg.js';

/**
 * Round avatar for a codex character: its portrait (still picture) or its initial. A thin wrapper
 * over speakerPortrait for places that only need the element.
 * @param {object} app
 * @param {object|null} entry
 * @param {{ name?: string, size?: 'sm'|'md'|'lg', expression?: string }} [opts]
 * @returns {HTMLElement}
 */
export function avatar(app, entry, { name = '', size = 'md', expression = 'neutral' } = {}) {
  return speakerPortrait(app, entry, { name, size, expression }).el;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const status = (task) => (q) => task.setStatus(q && q.queuePosition ? `Queue position ${q.queuePosition}` : '');

/**
 * The message list for the Play view.
 * @param {object} app
 * @param {{ project: () => object, session: () => object|null, busy: { get(): boolean, peek(): boolean, set(v: boolean): void },
 *   changed: () => void, open?: (sessionId: string) => void }} ctl changed() runs after an action changed
 *   the session (scene bar, list); open() shows another session (a branch).
 * @returns {{ el: HTMLElement, render(): void, reset(): void, pending(opts: { role: string, entry?: object, name?: string }): object,
 *   clearPending(): void, toEnd(): void, illustrate(msg: object, opts?: { quiet?: boolean, text?: string }): Promise<void>, regenerate(msg: object): Promise<void>, destroy(): void }}
 */
export function createMessageList(app, ctl) {
  const column = h('div.play-column', { role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  const scroller = h('div.play-log.scroll', null, column);
  const cache = new Map(); // msg id -> { key, el }
  let editingId = null;
  let streamingId = null;
  let streamer = null;
  let pendingEl = null;
  let pendingSpeaker = undefined;

  const toEnd = () => { scroller.scrollTop = scroller.scrollHeight; };
  const nearEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const idle = () => !ctl.busy.get();
  const save = () => { app.saveProject(); render(); ctl.changed(); };

  // The second opinion (play-critic.js): a review redraws its message; a fix is a new version
  // written by the writer with the findings as notes (RPG turns keep their own regenerate).
  const critic = createCriticRunner(app, ctl, {
    onChange: (m) => { if (!ctl.project()) return; if (m) app.saveProject(); render(); },
    canFix: () => { const s = ctl.session(); return !!s && !isRpg(s); },
    fix: (m, review, auto) => streamInto(m, auto ? 'Fixing from the second opinion' : 'Writing again with the notes', (s, signal, task) => regenerateReply(app.ctx, ctl.project(), s, {
      msgId: m.id, signal, onDelta: (d) => streamer && streamer.push(d), onStatus: status(task), guidance: fixGuidance(review, { only: auto ? 'high' : 'all' })
    }))
  });
  const criticState = (m) => {
    if (criticSettings(app.settings).mode === 'off') return 'off';
    const r = reviewOf(m);
    return r ? `${r.status}${r.findings.length}` : critic.checking(m) ? 'checking' : '';
  };


  // How messages are drawn (Settings > Chat): times in the head, the model's thoughts folded,
  // open or hidden. A change there redraws every message.
  const view = () => {
    const ui = (app.settings && app.settings.ui) || {};
    return { times: ui.messageTimes !== false, thoughts: ['open', 'hidden'].includes(ui.thoughts) ? ui.thoughts : 'folded' };
  };
  const activeVersion = (m) => (m.versions && m.versions[m.active]) || {};
  const keyOf = (m, isLastReply, cps) => [
    m.active, m.versions.length, msgText(m), (activeVersion(m).reasoning || '').length, criticState(m), activeVersion(m).ts || '', view().times ? 1 : 0, view().thoughts,
    m.assetId || '', isLastReply ? 1 : 0, editingId === m.id ? 1 : 0, streamingId === m.id ? 1 : 0,
    m.hidden ? 1 : 0, m.stale ? 1 : 0, m.expression || '', m.name || '', m.charId || '', cps, rpgKey(m)
  ].join('|');

  function lastReplyId(s) {
    const last = s.messages[s.messages.length - 1];
    return last && (last.role === 'narrator' || last.role === 'character') ? last.id : null;
  }

  function checkpointsAt(s, id) {
    return (s.checkpoints || []).filter((c) => c.msgId === id && !c.gone).map((c) => c.name);
  }

  let rxCache = new Map(); // display-only regex scripts per character, rebuilt every render

  function render() {
    const s = ctl.session();
    if (!s) { reset(); return; }
    rxCache = new Map();
    const stick = nearEnd();
    const lastId = lastReplyId(s);
    const seen = new Set();
    let prev = null;
    for (const m of s.messages) {
      seen.add(m.id);
      const cps = checkpointsAt(s, m.id);
      const key = keyOf(m, m.id === lastId, cps.join('\u0001'));
      let rec = cache.get(m.id);
      if (!rec || rec.key !== key) {
        const el = buildMessage(m, m.id === lastId, cps);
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
    critic.consider(); // the second opinion reads new replies once the chat is idle
  }

  function reset() {
    for (const rec of cache.values()) { clear(rec.el); rec.el.remove(); }
    cache.clear();
    editingId = null;
    streamingId = null;
    clearPending();
    clear(column);
  }

  function head(m, name, cps) {
    const s = ctl.session();
    const mode = m.role === 'player' ? INPUT_MODES.find((x) => x.value === (m.inputMode || 'do')) : null;
    const who = m.role === 'narrator' ? '' : (name || (m.role === 'player' ? speakerName(ctl.project(), s, m) : ''));
    const marks = [
      m.hidden ? h('span.play-msg-mark', { title: 'Hidden from the model: it stays here but is not sent. (SillyTavern: ghosted / hidden message)' }, 'hidden') : null,
      ...cps.map((n) => h('span.play-msg-mark.play-msg-mark--cp', { title: 'Checkpoint: a named point you can jump back to' }, n))
    ].filter(Boolean);
    const v = activeVersion(m);
    const when = view().times ? messageTime(v.ts) : '';
    const time = when ? h('time.play-msg-time', {
      datetime: v.ts, title: [new Date(v.ts).toLocaleString(), v.model ? `written by ${v.model}` : ''].filter(Boolean).join(' · ')
    }, when) : null;
    if (!who && !mode && !marks.length && !time && !critic.badge(m)) return null;
    return h('div.play-msg-head', null,
      who ? h('span.play-msg-name', null, who) : null,
      mode ? h('span.play-msg-mode', null, mode.label) : null,
      ...marks, critic.badge(m), time);
  }

  // The model's thinking for this version (kept since 0.5.0), folded above the text unless
  // Settings > Chat says open or hidden. Display-only regex scripts for reasoning apply here.
  function thoughts(m) {
    const raw = activeVersion(m).reasoning;
    if (!raw || streamingId === m.id || editingId === m.id) return null;
    const mode = view().thoughts;
    if (mode === 'hidden') return null;
    const text = regexDisplay(app.ctx, ctl.project(), ctl.session(), m, raw, rxCache, REGEX_PLACEMENT.REASONING);
    const words = text.trim().split(/\s+/).length;
    return h('details', { class: 'play-thoughts', open: mode === 'open' || null },
      h('summary.play-thoughts-head', null, 'Thoughts', h('span.play-thoughts-size.dim', null, `${words} words`)),
      h('div.play-thoughts-text.read.no-lead', null, prose(text)));
  }

  function staleNote(m) {
    if (!m.stale) return null;
    return h('div.play-msg-stale', null,
      h('span', null, 'Written before an earlier message changed.'),
      h('button', { type: 'button', class: 'play-stale-ok', onClick: () => { clearStale(ctl.session(), m.id); save(); } }, 'Fine'),
      h('button', { type: 'button', class: 'play-stale-all', onClick: () => { clearStale(ctl.session()); save(); } }, 'Clear all'));
  }

  function body(m) {
    const s = ctl.session();
    if (streamingId === m.id && streamer) return h('div.play-msg-text', null, streamer.el);
    if (editingId === m.id) {
      const ta = TextArea({ value: msgText(m), autosize: true, rows: 3, maxRows: 20, read: m.role !== 'player', ariaLabel: 'Edit message', class: 'play-edit',
        onSubmit: () => saveEdit() });
      const saveEdit = () => {
        // An edit is a new version: the earlier text stays one swipe away. Regex scripts marked
        // "run on edit" apply to the edited text, as in SillyTavern.
        const who = m.charId ? getEntry(ctl.project(), m.charId) : null;
        editMessage(s, m.id, regexStore(app.ctx, ctl.project(), s, ta.getValue(), regexPlacementOf(m), { isEdit: true, character: who }));
        editingId = null;
        save();
      };
      const box = h('div.play-editor', null, ta, h('div.play-editor-actions', null,
        h('span.play-editor-note', null, 'Saved as a new version; the old text stays one swipe away.'),
        Button({ label: 'Cancel', size: 'sm', variant: 'quiet', onClick: () => { editingId = null; render(); } }),
        Button({ label: 'Save', size: 'sm', variant: 'primary', kbd: 'ctrl+enter', class: 'play-edit-save', onClick: saveEdit })));
      setTimeout(() => { if (ta.isConnected) { ta.focus(); ta.resize?.(); } }, 0);
      return box;
    }
    // Display-only regex scripts change what is drawn here, never the stored text.
    const text = regexDisplay(app.ctx, ctl.project(), s, m, msgText(m), rxCache);
    if (m.role === 'player' && m.inputMode === 'say') {
      // The bubble follows the chosen chat preset's format (0.4.12): WooJuice locks display bare.
      let profile = 'generic';
      try { profile = formatProfileOf(resolveStack(app.presets, ctl.project(), null, s, 'play.turn')); } catch { profile = 'generic'; }
      return h('div.play-msg-text.read.no-lead', null, h('p', null, sayBubbleText(text, profile)));
    }
    return h('div.play-msg-text.read.no-lead', null, prose(text));
  }

  function art(m) {
    if (!m.assetId) return null;
    const frame = LivingFrame(app, { assetId: m.assetId, hint: msgText(m), ratio: '1216 / 832', label: 'Illustration of this moment' });
    const fig = h('figure.play-msg-art', null, frame.el);
    onCleanup(fig, () => frame.destroy());
    onCleanup(fig, sceneMotion(app, ctl.project(), m.assetId, fig)); // "Animate scenes": the clip loops over the still
    return fig;
  }

  function moreMenu(m, isLastReply) {
    return (e) => {
      const s = ctl.session();
      const reply = m.role !== 'player';
      const i = s.messages.indexOf(m);
      const after = s.messages.length - i - 1;
      Menu(e.currentTarget, [
        reply && !isLastReply ? { label: 'Write another version', icon: 'refresh', hint: 'regenerate', disabled: !idle(), onClick: () => regenerate(m) } : null,
        { label: 'Keep writing', icon: 'feather', hint: 'continue', disabled: !idle(), onClick: () => extend(m) },
        reply ? { label: 'Fix the format', icon: 'check', hint: 'same words, the chat format', disabled: !idle(), onClick: () => fixFormat(m) } : null,
        reply ? { label: 'Rewrite', icon: 'edit', hint: 'same facts, richer senses', disabled: !idle(), onClick: () => rewrite(m) } : null,
        { label: 'Branch from here', icon: 'link', hint: 'a new chat up to this message', onClick: () => branch(m) },
        { label: 'Checkpoint here', icon: 'bookmark', hint: 'name this point', onClick: () => checkpoint(m) },
        { label: m.hidden ? 'Show to the model again' : 'Hide from the model', icon: m.hidden ? 'eye' : 'eye-off', onClick: () => { setHidden(s, [m.id], !m.hidden); save(); } },
        reply ? { label: 'Why this reply', icon: 'layers', hint: 'what the model saw', onClick: () => why(m) } : null,
        { divider: true },
        { label: 'Delete this message', icon: 'trash', danger: true, disabled: !idle(), onClick: () => removeOne(m) },
        after ? { label: `Delete this and the ${after} after it`, icon: 'trash', danger: true, disabled: !idle(), onClick: () => removeFrom(m) } : null
      ], { align: m.role === 'player' ? 'end' : 'start', label: 'Message actions' });
    };
  }

  function tools(m, isLastReply) {
    const n = m.versions.length;
    const reply = m.role !== 'player';
    const swipe = n > 1 ? h('div.play-swipe', null,
      IconButton({ icon: 'chevron-left', title: 'Previous version', size: 'sm', class: 'play-swipe-prev', disabled: () => !idle() || m.active <= 0, onClick: () => swipeTo(m, 'prev') }),
      h('span.play-swipe-count', { 'aria-live': 'polite' }, `${m.active + 1} / ${n}`),
      IconButton({
        icon: 'chevron-right', title: reply && m.active >= n - 1 ? 'Write another version' : 'Next version', size: 'sm', class: 'play-swipe-next',
        disabled: () => !idle() || (!reply && m.active >= n - 1),
        onClick: () => (m.active >= n - 1 ? regenerate(m) : swipeTo(m, 'next'))
      })) : null;
    const entry = m.charId ? getEntry(ctl.project(), m.charId) : null;
    return h('div.play-msg-tools', null,
      swipe,
      isLastReply ? IconButton({ icon: 'refresh', title: 'Write another version (regenerate)', size: 'sm', class: 'play-regen', disabled: () => !idle(), onClick: () => regenerate(m) }) : null,
      IconButton({ icon: 'edit', title: 'Edit (saved as a new version)', size: 'sm', class: 'play-edit-btn', disabled: () => !idle(), onClick: () => { editingId = m.id; render(); } }),
      IconButton({ icon: 'copy', title: 'Copy', size: 'sm', onClick: async () => { if (await copyText(msgText(m))) toast('Copied', { tone: 'ok', ms: 1600 }); } }),
      IconButton({ icon: 'volume', title: 'Read aloud', size: 'sm', class: 'play-read', onClick: () => readAloud(app, msgText(m), entry) }),
      reply ? IconButton({ icon: 'image', title: 'Illustrate this moment', size: 'sm', class: 'play-illustrate', disabled: () => !idle(), onClick: () => illustrate(m) }) : null,
      reply && ctl.sound ? ctl.sound.soundButton(m) : null,
      IconButton({ icon: 'more', title: 'More: keep writing, branch, checkpoint, hide, why, delete', size: 'sm', tipPos: 'left', class: 'play-msg-more', onClick: moreMenu(m, isLastReply) }));
  }

  function buildMessage(m, isLastReply, cps = []) {
    const project = ctl.project();
    // A line the app or a command put in (the time, a roll): small, centred, removable.
    if (m.role === 'system') {
      return h('article', { class: ['play-msg', 'play-msg--system', m.hidden && 'is-hidden'], dataset: { msgId: m.id } },
        h('span.play-system-text', null, msgText(m)),
        IconButton({ icon: 'x', title: 'Remove this line', size: 'sm', class: 'play-system-x', onClick: () => removeOne(m) }));
    }
    const entry = m.role === 'character' && m.charId ? getEntry(project, m.charId) : null;
    const name = entry ? entry.name : (m.role === 'character' ? (m.name || '') : '');
    const face = m.role === 'character' ? speakerPortrait(app, entry, { name, expression: m.expression || 'neutral' }) : null;
    return h('article', {
      class: ['play-msg', `play-msg--${m.role}`, m.role === 'player' ? `play-msg--${m.inputMode || 'do'}` : null, m.hidden && 'is-hidden', m.stale && 'is-stale'],
      dataset: { msgId: m.id }
    },
    face ? face.el : null,
    h('div.play-msg-main', null, head(m, name, cps), staleNote(m), thoughts(m), body(m), rpgMessageExtras(m), art(m), streamingId === m.id ? null : tools(m, isLastReply)));
  }

  function swipeTo(m, to) {
    const s = ctl.session();
    if (!s) return;
    swipeMessage(s, m.id, to);
    if (isRpg(s)) syncRpgVersion(s, m); // the party follows the shown version of the newest GM reply
    save();
  }

  async function streamInto(m, label, fn) {
    const s = ctl.session();
    if (!s || ctl.busy.peek()) return null;
    ctl.busy.set(true);
    streamer = StreamText({ typewriter: app.settings.ui.typewriter !== false, className: ['read', 'no-lead'] });
    streamingId = m.id;
    render();
    setSpeakingFor(m.charId || null, true);
    const out = await app.task(label, (signal, task) => fn(s, signal, task)).catch(() => null);
    setSpeakingFor(m.charId || null, false);
    streamer.done();
    streamingId = null;
    streamer = null;
    ctl.busy.set(false);
    if (out) save(); else render();
    return out;
  }

  const regenerate = (m) => streamInto(m, 'Writing another version', (s, signal, task) => (isRpg(s) ? regenerateRpgReply : regenerateReply)(app.ctx, ctl.project(), s, {
    msgId: m.id, signal, onDelta: (d) => streamer && streamer.push(d), onStatus: status(task)
  }));

  // WooJuice tools as message actions: a fixed format or a rewrite, each a new version.
  const fixFormat = (m) => streamInto(m, 'Fixing the format', (s, signal, task) => fixMessage(app.ctx, ctl.project(), s, {
    msgId: m.id, signal, onStatus: status(task)
  }));
  const rewrite = (m) => streamInto(m, 'Rewriting', (s, signal, task) => rewriteMessage(app.ctx, ctl.project(), s, {
    msgId: m.id, signal, onDelta: (d) => streamer && streamer.push(d), onStatus: status(task)
  }));

  // Keep writing: the stream shows only the new words under the message so far.
  async function extend(m) {
    const s = ctl.session();
    if (!s || ctl.busy.peek()) return;
    const before = msgText(m);
    await streamInto(m, 'Writing on', (sess, signal, task) => {
      streamer.push(before);
      return continueMessage(app.ctx, ctl.project(), sess, { msgId: m.id, signal, onDelta: (d) => streamer && streamer.push(d), onStatus: status(task) });
    });
  }

  async function illustrate(m, { quiet = false, text: over = '' } = {}) {
    const s = ctl.session();
    if (!s || (!quiet && ctl.busy.peek())) return;
    const text = over || msgText(m);
    if (!quiet) ctl.busy.set(true);
    try {
      // Quiet (automatic) pictures throw their failure to the caller, which shows one quiet notice
      // per chat (0.5.0); a picture the user asked for shows its error through app.task.
      const failed = (err) => { if (quiet && err && err.code !== 'aborted' && err.name !== 'AbortError') throw err; return null; };
      const req = await app.task('Imagining the picture', (signal) => sceneImageRequest(app.ctx, ctl.project(), { text, castIds: s.castIds, outfits: s.outfits, locationId: s.locationId || '', signal }), { silent: quiet }).catch(failed);
      if (!req) return;
      const caption = clip(text.replace(/\s+/g, ' '), 120);
      let id = null;
      if (quiet) {
        // Pictures on their own: no toast when pictures are off or the painter fails.
        const roles = app.settings.roles || {};
        if (roles.image && roles.image.providerId === 'none') return;
        // As makeImage does: a starting picture named by asset id is read from the asset cache.
        let r = req;
        if (req.init && req.init.assetId && !req.init.dataUrl) {
          const dataUrl = await app.asset(req.init.assetId);
          r = { ...req, init: dataUrl ? { ...req.init, dataUrl } : req.init };
        }
        const asset = await app.task('Illustrating this moment', (signal) => generateImage(app.ctx, { ...r, signal }), { silent: true }).catch(failed);
        if (!asset) return;
        id = app.saveAsset(asset);
        addToGallery(ctl.project(), { assetId: id, caption, prompt: asset.prompt || req.prompt || '', link: { type: 'session', id: s.id } });
      } else {
        id = await makeImage(app, req, { label: 'Illustrating this moment', caption, link: { type: 'session', id: s.id }, project: ctl.project() }).catch(() => null);
      }
      if (!id) return;
      m.assetId = id;
      app.saveProject();
      animateScene(app, ctl.project(), id, {}).catch(() => {}); // only when "Animate scenes" is on
    } finally {
      if (!quiet) ctl.busy.set(false);
      render();
      ctl.changed();
    }
  }

  function branch(m) {
    const s = ctl.session();
    const b = branchSession(ctl.project(), s, m.id);
    app.saveProject();
    toast(`Branched: “${b.title}”. The original chat is unchanged.`, { tone: 'ok', ms: 3200 });
    if (ctl.open) ctl.open(b.id); else ctl.changed();
  }

  async function checkpoint(m) {
    const s = ctl.session();
    const name = await promptDialog({ title: 'Checkpoint here', label: 'Name', value: `Checkpoint ${(s.checkpoints || []).length + 1}`, hint: 'Jumping back to it later makes a branch, so nothing is lost.' });
    if (name === null) return;
    addCheckpoint(s, m.id, name);
    save();
  }

  function why(m) {
    const report = reportFor(m.id);
    Drawer({
      side: 'right', title: 'Why this reply', size: '520px', class: 'play-why-drawer',
      body: report ? inspectorBody(report)
        : h('p.dim', null, 'Only replies written since the app was opened keep their report (the last 40). Write another version to see one.')
    });
  }

  async function removeOne(m) {
    const s = ctl.session();
    if (!s) return;
    deleteMessage(s, m.id);
    save();
    toast('Message deleted', { tone: 'info', ms: 2400 });
  }

  async function removeFrom(m) {
    const s = ctl.session();
    if (!s) return;
    const i = s.messages.indexOf(m);
    const n = s.messages.length - i;
    const ok = await confirmDialog({
      title: n > 1 ? 'Delete this message and everything after it?' : 'Delete this message?',
      body: n > 1 ? `${n} messages will be removed from this chat. Branch first if you may want them back.` : 'It is removed from this chat.',
      confirmLabel: 'Delete', danger: true
    });
    if (!ok) return;
    deleteFrom(s, m.id);
    save();
  }

  /**
   * The writing bubble: the speaker's face (moving while the words stream), name and dots.
   * Calling it again replaces the previous bubble (the next group member).
   */
  function pending({ role, entry = null, name = '' }) {
    clearPending();
    const st = StreamText({ typewriter: app.settings.ui.typewriter !== false, className: ['read', 'no-lead'] });
    const who = (entry && entry.name) || name;
    const face = role === 'character' ? speakerPortrait(app, entry, { name: who, speaking: true }) : null;
    pendingSpeaker = entry ? entry.id : null;
    setSpeakingFor(pendingSpeaker, true);
    pendingEl = h('article', { class: ['play-msg', `play-msg--${role}`, 'play-msg--pending'] },
      face ? face.el : null,
      h('div.play-msg-main', null,
        role === 'character' && who ? h('div.play-msg-head', null, h('span.play-msg-name', null, who)) : null,
        h('div.play-msg-text', null, st.el),
        h('div.play-msg-wait', null, h('span.play-dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
          h('span.play-typing', null, who ? `${who.split(' ')[0]} is writing` : 'Writing'))));
    column.appendChild(pendingEl);
    toEnd();
    return st;
  }

  function clearPending() {
    if (pendingSpeaker !== undefined) { setSpeakingFor(pendingSpeaker, false); pendingSpeaker = undefined; }
    if (pendingEl) { clear(pendingEl); pendingEl.remove(); pendingEl = null; }
  }

  const offSettings = app.on ? app.on('settings:changed', () => render()) : () => {};
  return { el: scroller, render, reset, pending, clearPending, toEnd, illustrate, regenerate, destroy: () => { offSettings(); critic.dispose(); reset(); } };
}

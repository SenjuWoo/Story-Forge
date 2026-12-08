// Play: roleplay, chat and group chat with the story's characters (SPEC 7.6, 6.20). Chats panel
// (grouped by who is in them, search, import), scene bar (place, who is present or the member bar,
// the scene picture, soundscape, notes, settings), the conversation as Messages or Stage, the input
// bar with Do / Say / Story, quick replies, slash commands, Write for me, Continue and suggestions.
// `?session=<id>` opens that session (the World view's "possess" links here); `?chatWith=<charId>`
// starts a chat with that character. Views never build prompts: every model call goes through the
// play/memory/images engines inside `app.task`.

import {
  h, clear, signal, effect, Button, IconButton, TextArea, Segmented, EmptyState, Menu, Drawer, Modal,
  confirmDialog, promptDialog, toast, shortcut
} from '../kit.js';
import { entriesOfType, getEntry, msgText } from '../../core/schema.js';
import {
  startSession, playTurn, continueScene, suggestActions, playerName, speakNow, autoReply, writeForMe, runCommand,
  groupOf, isGroupChat, liveOf, setLive, illustrateDue, chooseExpression, keepTemporary, removeSession, NARRATOR_ID,
  fixMessage, rewriteMessage, checkContinuity, askOoc, contextMeter
} from '../../core/play.js';
import { sceneImageRequest } from '../../core/images.js';
import { LivingFrame, ambience, outfitMenu, makeImage } from '../media.js';
import { formatRoute } from '../router.js';
import { createMessageList, avatar } from '../play-messages.js';
import { createStage } from '../play-stage.js';
import { newSessionDialog, continuityDrawer, manuscriptDialog, whoDialog } from '../play-dialogs.js';
import { memberBar, addMemberMenu, chatSettingsDrawer } from '../play-members.js';
import { noteDialog, personasDialog } from '../play-notes.js';
import { chatList, importChat, exportChat } from '../play-chats.js';
import { quickReplyRow, quickReplyEditor, slashAutocomplete } from '../play-composer.js';
import { micButton } from '../voice.js';
import { createPlaySound } from '../play-sound.js';
import { sceneMotion } from '../scene-motion.js';
import { playBeats, sessionBeat } from '../play-beats.js';
import { quietAll, readAloud, setSpeakingFor } from '../play-portrait.js';
import {
  INPUT_MODES, nextMode, placeholderFor, modeForSuggestion, playerTurns, sceneBannerAsset, ambienceFor
} from '../play-logic.js';
import { isRpg, rpgOf, activePlayer, startRpg, rpgTurn, resolveRound, rpgContinue, newRpgProject } from '../../core/rpg.js';
import { partyPanel, turnBanner, roundsPanel, newAdventureDialog, stashStart, takeStart } from '../play-rpg.js';

const SUMMARY_EVERY = 6;
const status = (task) => (q) => task.setStatus(q && q.queuePosition ? `Queue position ${q.queuePosition}` : '');

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object, projectId?: string }} params
 * @returns {Promise<Function>} unmount
 */
export async function mount(el, app, params = {}) {
  await app.css('view-play');
  await app.css('rpg');
  const project = app.project.get();
  const disposers = [];
  const busy = signal(false);
  const activeId = signal(null);
  const listRev = signal(0);    // sessions list / scene bar refresh (not app.revision: saves would re-render mid-edit)
  const mode = signal('do');
  const suggestions = signal([]);
  const query = signal('');
  const failed = signal([]);    // group members that could not answer this turn: [{ id, name, message }]
  const moved = signal(null);   // { from, to } after the scene followed a place
  const autoNext = signal(0);   // seconds until the next member speaks on their own (0 = off)
  const sideOpen = signal(true); // RPG mode: the party panel beside the conversation (wide screens)
  const roundsOn = signal(false); // RPG rounds: the per-player inputs replace the input row
  const amb = ambience(app);
  const soundOn = signal(amb.on);
  let temp = null;              // a temporary chat: not in project.play.sessions until kept
  let autoTimer = null;
  let autoTick = null;
  let alive = true;

  const sessions = () => project.play.sessions;
  const session = () => sessions().find((s) => s.id === activeId.peek()) || (temp && temp.id === activeId.peek() ? temp : null);
  const bump = () => listRev.set(listRev.peek() + 1);
  // Stop every voice reading and every face speaking (Stop, another chat, leaving the view).
  let readRun = 0; // a read-aloud queue stops when this moves
  const hush = () => { readRun++; quietAll(); try { if (typeof app.stopSpeaking === 'function') app.stopSpeaking(); } catch { /* nothing playing */ } };

  // Which session: ?session=, else the active one, else the newest.
  const wanted = params.query && params.query.session;
  const pick = (wanted && sessions().find((s) => s.id === wanted)) ||
    sessions().find((s) => s.id === project.play.activeSessionId) || sessions()[sessions().length - 1] || null;
  if (pick) {
    activeId.set(pick.id);
    if (project.play.activeSessionId !== pick.id) { project.play.activeSessionId = pick.id; app.saveProject(); }
  }
  if (wanted && !sessions().some((s) => s.id === wanted)) toast('That play session no longer exists.', { tone: 'warn' });

  const sound = createPlaySound(app, { project, session }); // scene music and sound effects (docs/AUDIO.md)
  disposers.push(() => sound.dispose());
  const ctl = { project: () => project, session, busy, changed: bump, open: (id) => select(id), sound };
  const list = createMessageList(app, ctl);
  const stage = createStage(app, ctl);
  const layout = () => { const s = session(); return s ? liveOf(s).layout : 'messages'; };
  const surface = () => (layout() === 'stage' ? stage : list);
  const render = () => { list.render(); if (layout() === 'stage') stage.render(); };
  const reset = () => { list.reset(); stage.reset(); };

  // ---- input -------------------------------------------------------------------------------
  const input = TextArea({ rows: 1, maxRows: 8, autosize: true, read: true, class: 'play-input-box', ariaLabel: 'Your turn' });
  const slash = slashAutocomplete(input);
  const syncPlaceholder = () => {
    const s = session();
    const pc = s && isRpg(s) ? activePlayer(s) : null;
    input.placeholder = placeholderFor(mode.get(), pc ? pc.name : (s ? playerName(project, s) : 'You'));
  };
  disposers.push(effect(() => { mode.get(); listRev.get(); syncPlaceholder(); }));
  const typedRev = signal(0); // the composer's token meter follows the box
  input.addEventListener('input', () => { slash.update(); stopAuto(); typedRev.set(typedRev.peek() + 1); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (slash.keydown(e)) return;
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      mode.set(nextMode(mode.peek()));
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  const modeSwitch = Segmented({ value: mode, size: 'sm', ariaLabel: 'Input mode', class: 'play-modes', options: INPUT_MODES });

  // The face of whoever is about to speak, for the writing bubble.
  const bubbleFor = (member) => {
    if (!member) return { role: 'narrator' };
    if (member.narrator || member.id === NARRATOR_ID) return { role: session() && session().mode === 'chat' ? 'character' : 'narrator', name: 'Narrator' };
    return { role: 'character', entry: member.entry || getEntry(project, member.id), name: member.name };
  };

  // Runs one model job that writes replies; each speaker gets its own writing bubble.
  async function writeReplies(label, fn) {
    const s = session();
    if (!s || busy.peek()) return null;
    busy.set(true);
    stopAuto();
    suggestions.set([]);
    failed.set([]);
    let st = null;
    const surf = surface();
    const onSpeaker = (member) => {
      if (st) st.done();
      surf.render();
      st = surf.pending(bubbleFor(member));
    };
    const run = app.task(label, (signal, task) => fn(s, { signal, onStatus: status(task), onSpeaker, onDelta: (d) => st && st.push(d) }));
    surf.render();
    let failure = null;
    const out = await run.catch((err) => { failure = err; return null; });
    if (st) st.done();
    surf.clearPending();
    busy.set(false);
    return { out, failure, session: s };
  }

  // Background jobs (memory fold, scene pictures) never block the chat, but a failure is not hidden
  // either (0.5.0): one quiet notice per chat and kind, and the cause in the console.
  const noticed = new Set();
  function backgroundFailed(kind, err) {
    if (!err || err.code === 'aborted' || err.name === 'AbortError') return;
    const s = session();
    const key = `${s ? s.id : ''}:${kind}`;
    globalThis.console?.warn?.(`[storyforge] ${kind} failed`, err);
    if (noticed.has(key)) return;
    noticed.add(key);
    const why = String((err && err.message) || 'it failed').slice(0, 160);
    const text = kind === 'memory'
      ? `The chat memory could not be updated (${why}). It tries again after the next turn.`
      : `The scene picture could not be painted (${why}). Pictures are set up in Settings > Models.`;
    toast(text, { tone: 'warn', ms: 6000 });
  }
  const afterSummary = (p) => p.then((x) => {
    if (x && x.error) backgroundFailed('memory', x.error);
    else if (x && x.updated) app.saveProject();
  }, (err) => backgroundFailed('memory', err));

  async function send(over) {
    const s = session();
    const text = (over && over.text !== undefined ? over.text : input.getValue()).trim();
    if (!s || !text || busy.peek()) return;
    if (text.startsWith('/')) { command(text, !over); return; }
    const inputMode = (over && over.mode) || mode.peek();
    if (!over) input.setValue('');
    moved.set(null);
    if (isRpg(s)) { await rpgSend(text, inputMode, !over); return; }
    const r = await writeReplies('Playing your turn', (sess, o) => playTurn(app.ctx, project, sess, { input: text, inputMode, ...o }));
    if (!r || !r.out) {
      // Stopped or failed: the engine removed the player's message; give the words back.
      if (!over && !input.getValue()) input.setValue(text);
      render();
      return;
    }
    const t = r.out;
    afterReplies(r.session, t.replies, { moved: t.moved, failed: t.failed });
    if (t.waiting && t.replies.length === 0 && s.mode === 'chat') toast('Your move is in. Tap a face to pick who answers.', { tone: 'info', ms: 3200 });
    // The engine folds old turns into the summary in the background after every turn; save when it did.
    afterSummary(t.summary);
    if (playerTurns(s) % SUMMARY_EVERY === 0) t.summary.then(() => app.saveProject(), () => {});
    input.focus();
  }

  // RPG mode: the game master answers the player whose turn it is (core/rpg.js).
  async function rpgSend(text, inputMode, fromBox) {
    const r = await writeReplies('The game master answers', (sess, o) => {
      o.onSpeaker(null);
      return rpgTurn(app.ctx, project, sess, { input: text, inputMode, signal: o.signal, onDelta: o.onDelta, onStatus: o.onStatus });
    });
    if (!r || !r.out) {
      if (fromBox && !input.getValue()) input.setValue(text);
      render();
      bump();
      return;
    }
    afterReplies(r.session, [r.out.reply], {});
    afterSummary(r.out.summary);
    input.focus();
  }

  async function resolveRpgRound() {
    const r = await writeReplies('The game master resolves the round', (sess, o) => {
      o.onSpeaker(null);
      return resolveRound(app.ctx, project, sess, { signal: o.signal, onDelta: o.onDelta, onStatus: o.onStatus });
    });
    if (!r || !r.out) {
      if (r && r.failure && r.failure.code === 'empty_input') toast(r.failure.message, { tone: 'warn' });
      render();
      bump();
      return;
    }
    afterReplies(r.session, [r.out.reply], {});
    afterSummary(r.out.summary);
  }

  async function goOn() {
    const cur = session();
    const r = await writeReplies('The scene goes on', (sess, o) => {
      if (cur && isRpg(cur)) { o.onSpeaker(null); return rpgContinue(app.ctx, project, sess, { signal: o.signal, onDelta: o.onDelta, onStatus: o.onStatus }); }
      return continueScene(app.ctx, project, sess, o);
    });
    if (r && r.out) afterReplies(r.session, [r.out], {});
    else render();
  }

  async function speak(id) {
    const r = await writeReplies('Speaking now', (sess, o) => {
      const member = { id, entry: getEntry(project, id), name: id === NARRATOR_ID ? 'Narrator' : (getEntry(project, id) || {}).name, narrator: id === NARRATOR_ID };
      o.onSpeaker(member);
      return speakNow(app.ctx, project, sess, { speakerId: id, signal: o.signal, onDelta: o.onDelta, onStatus: o.onStatus });
    });
    if (r && r.out) {
      failed.set(failed.peek().filter((f) => f.id !== id));
      afterReplies(r.session, [r.out], {});
    } else render();
  }

  /** After replies came in: save, the moved-to line, failures, faces, read aloud, pictures, auto-play. */
  function afterReplies(s, replies, { moved: mv = null, failed: fl = [] } = {}) {
    app.saveProject();
    render();
    bump();
    if (mv) { moved.set(mv); applySound(); }
    if (fl && fl.length) failed.set(fl.map((f) => ({ id: f.id, name: f.name, message: (f.error && f.error.message) || 'it failed' })));
    if (!replies.length || session() !== s) return;
    // Sound hook: anything (a chime, the soundscape) can react to new replies.
    try { app.emit('play:reply', { sessionId: s.id, messages: replies }); } catch { /* a listener failed */ }
    const live = liveOf(s);
    if (live.askExpression) {
      for (const m of replies.filter((x) => x.charId)) {
        chooseExpression(app.ctx, project, s, m, { ask: true })
          .then((id) => { if (id && id !== m.expression) { m.expression = id; app.saveProject(); render(); } })
          .catch(() => { /* quiet: the rule's face stays */ });
      }
    }
    if (live.readAloud) {
      const mine = readRun;
      (async () => {
        for (const m of replies) {
          if (!alive || session() !== s || mine !== readRun) break;
          await readAloud(app, msgText(m), m.charId ? getEntry(project, m.charId) : null);
        }
      })();
    }
    // A scene with no picture at all (no place picture, nothing illustrated yet) gets one too, so the
    // stage and banner never sit on an empty background while pictures are on.
    const noPicture = live.autoIllustrate !== 'off' && !sceneBannerAsset(project, s);
    if (illustrateDue(s, { sceneChanged: !!mv }) || noPicture) {
      // Never blocks the chat; a failure shows one quiet notice per chat.
      list.illustrate(replies[replies.length - 1], { quiet: true }).catch((err) => backgroundFailed('picture', err));
    }
    scheduleAuto(s);
  }

  // ---- auto-play: the members keep talking with a pause, up to the cap ------------------------
  function stopAuto() {
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (autoTick) { clearInterval(autoTick); autoTick = null; }
    autoNext.set(0);
  }

  function scheduleAuto(s) {
    stopAuto();
    const g = groupOf(s);
    if (!alive || !g.autoPlay || !isGroupChat(project, s) || session() !== s) return;
    const delay = Math.max(0, g.autoDelay);
    autoNext.set(Math.max(1, Math.ceil(delay)));
    autoTick = setInterval(() => autoNext.set(Math.max(1, autoNext.peek() - 1)), 1000);
    autoTimer = setTimeout(async () => {
      stopAuto();
      if (!alive || busy.peek() || session() !== s || input.getValue().trim()) return;
      const r = await writeReplies('They keep talking', (sess, o) => autoReply(app.ctx, project, sess, o));
      if (r && r.out) afterReplies(r.session, [r.out], {});
      else render();
    }, delay * 1000);
  }

  async function suggest() {
    const s = session();
    if (!s || busy.peek()) return;
    busy.set(true);
    const out = await app.task('Thinking of what you could do', (signal) => suggestActions(app.ctx, project, s, { signal })).catch(() => null);
    busy.set(false);
    if (!Array.isArray(out)) return;
    if (!out.length) { toast('No suggestions came back. Try again, or just write your move.', { tone: 'warn' }); return; }
    suggestions.set(out.slice(0, 4));
  }

  const useSuggestion = (text) => {
    const m = modeForSuggestion(text);
    mode.set(m.mode);
    input.setValue(m.text);
    suggestions.set([]);
    input.focus();
  };

  // Write for me: the model drafts your next line in your voice, into the box (nothing is sent).
  async function draftForMe() {
    const s = session();
    if (!s || busy.peek()) return;
    busy.set(true);
    stopAuto();
    const before = input.getValue();
    let acc = '';
    const out = await app.task('Writing your next line', (signal, task) => writeForMe(app.ctx, project, s, {
      signal, onStatus: status(task), onDelta: (d) => { acc += d; input.setValue(acc); }
    })).catch(() => null);
    busy.set(false);
    if (typeof out === 'string' && out) { input.setValue(out); input.focus(); } else if (!out) input.setValue(before);
  }

  // ---- slash commands and quick replies -------------------------------------------------------
  function command(text, fromBox) {
    const s = session();
    if (!s) return;
    const r = runCommand(project, s, text);
    if (!r.ok) { toast(r.message, { tone: 'warn', ms: 4200 }); return; } // the text stays in the box
    if (fromBox) input.setValue('');
    slash.close();
    if (r.moved) { moved.set(r.moved); applySound(); }
    if (r.changed !== false || r.added) { app.saveProject(); render(); bump(); }
    const a = r.action;
    if (a && a.type === 'continue') goOn();
    else if (a && a.type === 'regenerate') { const m = s.messages.find((x) => x.id === a.msgId); if (m) surfaceRegenerate(m); }
    else if (a && a.type === 'imagine') imagine(s, a.text);
    else if (a && (a.type === 'fix' || a.type === 'rewrite' || a.type === 'ooc' || a.type === 'check')) chatTool(s, a);
    else if (a && a.type === 'open') { app.saveProject(); select(a.sessionId); }
    else if (a && a.type === 'impersonate') draftForMe();
    if (/^\/help\b/i.test(text.trim())) {
      Modal({ title: 'Commands', icon: 'zap', size: 'md', body: h('pre.play-help', null, r.message), actions: [{ label: 'Done', variant: 'primary' }] });
    } else if (r.message) toast(r.message, { tone: 'ok', ms: 2600 });
  }

  // /fix, /rewrite, /ooc and /check (core/play.js chat tools).
  async function chatTool(s, a) {
    if (busy.peek()) return;
    busy.set(true);
    stopAuto();
    const labels = { fix: 'Fixing the format', rewrite: 'Rewriting the reply', ooc: 'Asking out of character', check: 'Checking the chat against the sheets' };
    const out = await app.task(labels[a.type], (signal, task) => {
      const o = { signal, onStatus: status(task) };
      if (a.type === 'fix') return fixMessage(app.ctx, project, s, { ...o, msgId: a.msgId });
      if (a.type === 'rewrite') return rewriteMessage(app.ctx, project, s, { ...o, msgId: a.msgId });
      if (a.type === 'ooc') return askOoc(app.ctx, project, s, { ...o, question: a.text });
      return checkContinuity(app.ctx, project, s, o);
    }).catch(() => null);
    busy.set(false);
    if (out === null) return;
    if (a.type === 'check') {
      Modal({ title: 'Continuity check', icon: 'search', size: 'md', body: h('pre.play-help', null, String(out || 'Nothing found.')), actions: [{ label: 'Done', variant: 'primary' }] });
      return;
    }
    app.saveProject();
    render();
    bump();
  }

  const surfaceRegenerate = (m) => {
    if (layout() === 'stage') { setLive(session(), { layout: 'messages' }); syncLayout(); }
    return list.regenerate(m);
  };

  async function imagine(s, text) {
    const last = s.messages[s.messages.length - 1];
    if (last) { await list.illustrate(last, { text }); return; }
    const req = await app.task('Imagining the picture', (signal) => sceneImageRequest(app.ctx, project, { text, castIds: s.castIds, outfits: s.outfits, locationId: s.locationId || '', signal })).catch(() => null);
    if (req) await makeImage(app, req, { label: 'Painting it', caption: text.slice(0, 120), link: { type: 'session', id: s.id }, project }).catch(() => null);
  }

  function useQuickReply(r) {
    if (r.command) { if (r.send) command(r.text, false); else { input.setValue(r.text); input.focus(); } return; }
    if (r.send) { send({ text: r.text, mode: r.mode }); return; }
    mode.set(r.mode);
    input.setValue(r.text);
    input.focus();
  }

  // ---- sessions ----------------------------------------------------------------------------
  function select(id, msgId = null) {
    if (!id) { activeId.set(null); reset(); bump(); return; }
    if (activeId.peek() === id && !msgId) return;
    if (temp && temp.id !== id) temp = null; // leaving a temporary chat lets it go
    stopAuto();
    hush();
    activeId.set(id);
    if (sessions().some((s) => s.id === id)) project.play.activeSessionId = id;
    suggestions.set([]);
    failed.set([]);
    moved.set(null);
    reset();
    syncLayout();
    render();
    app.saveProject();
    bump();
    applySound();
    if (msgId) setTimeout(() => { list.el.querySelector(`[data-msg-id="${msgId}"]`)?.scrollIntoView({ block: 'center' }); }, 30);
  }

  async function begin(opts, starter = startSession) {
    busy.set(true);
    stopAuto();
    let st = null;
    let failure = null;
    const before = project.play.activeSessionId;
    const run = app.task('Opening the scene', (signal, task) => starter(app.ctx, project, {
      ...opts, signal, onDelta: (d) => st && st.push(d), onStatus: status(task)
    }), { retry: false });
    // startSession adds the session (and makes it active) before its first await; a temporary
    // chat is only shown once it has opened.
    const created = opts.temporary ? null : project.play.sessions.find((x) => x.id === project.play.activeSessionId) || null;
    if (created) {
      temp = null;
      activeId.set(created.id);
      reset();
      syncLayout();
      bump();
      const solo = opts.mode === 'chat' && created.castIds.length === 1 ? getEntry(project, created.castIds[0]) : null;
      st = list.pending({ role: solo ? 'character' : 'narrator', entry: solo });
    }
    const s = await run.catch((err) => { failure = err; return null; });
    if (st) st.done();
    list.clearPending();
    busy.set(false);
    if (!s) {
      // Stopped or failed: drop the empty session and bring the dialog back with the same choices.
      const empty = (failure && failure.session) || created;
      if (empty && !empty.messages.length) project.play.sessions = project.play.sessions.filter((x) => x !== empty);
      if (!project.play.sessions.some((x) => x.id === project.play.activeSessionId)) {
        const last = project.play.sessions[project.play.sessions.length - 1];
        project.play.activeSessionId = project.play.sessions.some((x) => x.id === before) ? before : (last ? last.id : null);
      }
      activeId.set(project.play.activeSessionId);
      reset();
      render();
      bump();
      return { failure, opts };
    }
    if (s.temp) temp = s;
    activeId.set(s.id);
    app.saveProject();
    syncLayout();
    render();
    bump();
    applySound();
    input.focus();
    return { session: s };
  }

  async function newSession(initial) {
    if (busy.peek()) return;
    const opts = await newSessionDialog(app, project, initial);
    if (!opts) return;
    const r = await begin(opts);
    if (r && r.failure) newSession(opts);
  }

  // RPG mode: "New adventure". A built-in scenario becomes a story of its own: it is added, its
  // Play view opens and the adventure starts there (takeStart below); "this world" starts here.
  async function newAdventure(initial = {}) {
    if (busy.peek()) return;
    const opts = await newAdventureDialog(app, project, initial);
    if (!opts) return;
    if (opts.scenarioId !== 'this') {
      const p = newRpgProject(opts.scenarioId);
      const saved = await app.addProject(p).catch((err) => { app.showError(err); return null; });
      if (!saved) return;
      stashStart(saved.id, { ...opts, scenarioId: 'this' });
      app.navigate(formatRoute('play', saved.id));
      return;
    }
    const r = await begin(opts, startRpg);
    if (r && r.failure) newAdventure(opts);
  }

  // "New chat with ...": straight in, no dialog (a locked persona is used).
  async function chatWith(charId) {
    const e = getEntry(project, charId);
    if (!e || busy.peek()) return;
    // The link is used once: Back or a reload must not start yet another chat.
    const swap = (query) => { try { globalThis.history.replaceState(globalThis.history.state, '', formatRoute('play', project.id, query ? { query } : {})); } catch { /* no history */ } };
    swap(null);
    const r = await begin({ mode: 'chat', castIds: [charId], title: e.name });
    if (r && r.session && !r.session.temp) swap({ session: r.session.id });
  }

  function keepTemp() {
    const s = session();
    if (!s || !s.temp) return;
    keepTemporary(project, s);
    temp = null;
    app.saveProject();
    bump();
    toast('Kept: it is saved with your chats.', { tone: 'ok', ms: 2200 });
  }

  const sessionExtras = (s) => [
    { label: 'Who you are', icon: 'user', onClick: () => whoDialog(app, project, s, () => { bump(); reset(); render(); }) },
    { label: 'Turn into a visual novel', icon: 'theater', onClick: () => app.navigate(formatRoute('vn', project.id, { query: { from: `session:${s.id}` } })) },
    { label: 'Add to the manuscript', icon: 'book', onClick: () => manuscriptDialog(app, project, s) }
  ];

  const chatsBody = (onPick) => chatList(app, project, {
    listRev, activeId, query,
    onPick: (id, msgId) => { select(id, msgId); onPick?.(); },
    onChange: () => { bump(); if (!session()) { reset(); render(); } },
    extraMenu: sessionExtras
  });

  const doImport = async () => {
    const s = await importChat(app, project);
    if (s) select(s.id);
  };

  const panelHead = (close) => h('div.play-sessions-head', null, h('h2', null, 'Chats'),
    h('div.play-sessions-acts', null,
      IconButton({ icon: 'user', title: 'Personas: who you are', size: 'sm', class: 'play-personas-btn', onClick: () => { close?.(); personasDialog(app, project, session(), { onChange: () => { bump(); reset(); render(); } }); } }),
      IconButton({ icon: 'upload', title: 'Import a SillyTavern chat (.jsonl)', size: 'sm', class: 'play-import-btn', onClick: () => { close?.(); doImport(); } }),
      IconButton({ icon: 'dice', title: 'New adventure: a game master, dice, a party (RPG mode)', size: 'sm', class: 'play-rpg-new', onClick: () => { close?.(); newAdventure(); } }),
      Button({ label: 'New', icon: 'plus', size: 'sm', class: 'play-new-btn', onClick: () => { close?.(); newSession(); } })));

  const sessionsPanel = h('aside.play-sessions', null, panelHead(), chatsBody());

  const openSessionsDrawer = () => {
    let d = null;
    d = Drawer({ side: 'left', title: 'Chats', size: '320px', body: [panelHead(() => d && d.close()), chatsBody(() => d && d.close())] });
  };

  // ---- scene bar ---------------------------------------------------------------------------
  const applySound = () => {
    const s = session();
    if (amb.on && s) amb.play(ambienceFor(project, app.presets, s));
  };

  const setPlace = (s, id) => { s.locationId = id; moved.set(null); app.saveProject(); bump(); applySound(); render(); };
  const locationMenu = (e) => {
    const s = session();
    if (!s) return;
    const places = entriesOfType(project, 'location');
    Menu(e.currentTarget, [
      { label: 'No set place', checked: !s.locationId, onClick: () => setPlace(s, null) },
      ...(places.length ? [{ divider: true }] : []),
      ...places.map((p) => ({ label: p.name, checked: s.locationId === p.id, onClick: () => setPlace(s, p.id) }))
    ], { label: 'Where' });
  };

  const onAdded = (msg) => { app.saveProject(); bump(); render(); if (msg) list.toEnd(); };
  const addCastMenu = (e) => { const s = session(); if (s) addMemberMenu(e.currentTarget, project, s, onAdded); };
  const openSettings = () => { const s = session(); if (s) chatSettingsDrawer(app, project, s, { onChange: () => { bump(); syncLayout(); render(); } }); };
  const openNotes = () => { const s = session(); if (s) noteDialog(app, project, s, { onChange: bump }); };

  const banner = LivingFrame(app, { ratio: '', label: 'The scene', class: 'play-banner-frame' });
  disposers.push(() => banner.destroy());
  const bannerWrap = h('div.play-banner', { hidden: true }, banner.el);
  let bannerId = null;
  let bannerKey = '';
  let bannerMotion = () => {};
  disposers.push(effect(() => {
    listRev.get();
    activeId.get();
    const s = session();
    const id = s ? sceneBannerAsset(project, s) : null;
    bannerWrap.hidden = !id || layout() === 'stage';
    const key = `${id}|${s ? s.id : ''}|${s && s.locationId ? s.locationId : ''}`;
    if (key !== bannerKey) {
      bannerKey = key;
      const loc = s && s.locationId ? getEntry(project, s.locationId) : null;
      banner.set({ assetId: id, hint: loc ? `${loc.name} ${loc.summary || ''}` : '', beat: sessionBeat(app, s) });
    }
    if (id !== bannerId) {
      bannerId = id;
      bannerMotion(); // "Animate scenes" set to clips: the scene's clip loops over the banner too
      bannerMotion = sceneMotion(app, project, id, bannerWrap);
    }
  }));
  disposers.push(() => bannerMotion());
  // Scene beats: the scene picture reacts to each reply (lightning, impacts, lights out, rain starting).
  disposers.push(app.on('play:reply', ({ sessionId, messages } = {}) => {
    const s = session();
    if (s && s.id === sessionId && playBeats(app, s, messages, [banner, stage]).changed) app.saveProject();
  }));

  const outfitsButton = (s) => (s.castIds.length ? IconButton({
    icon: 'layers', title: 'What they wear in this scene (pictures paint them in it)', size: 'sm', class: 'play-cast-outfits',
    onClick: (e) => outfitMenu(e.currentTarget, s.castIds.map((id) => getEntry(project, id)), s, () => { app.saveProject(); bump(); })
  }) : null);

  const sceneBar = h('header.play-scenebar', null,
    IconButton({ icon: 'list', title: 'Chats', class: 'play-sessions-toggle', onClick: openSessionsDrawer }),
    () => {
      listRev.get();
      activeId.get();
      const s = session();
      if (!s) return h('span.play-scene-title', null, 'Play');
      const loc = s.locationId ? getEntry(project, s.locationId) : null;
      const player = s.playerId ? getEntry(project, s.playerId) : null;
      const who = s.mode === 'chat'
        ? h('div.play-cast.play-cast--chat', null,
          memberBar(app, { project, session: s, busy, onSpeak: speak, onSettings: openSettings, onAdd: addCastMenu, onChange: () => { app.saveProject(); bump(); } }),
          outfitsButton(s))
        : h('div.play-cast', { role: 'list', 'aria-label': 'Who is present' },
          s.castIds.map((id) => getEntry(project, id)).filter(Boolean).map((c) => h('span.play-cast-chip', { role: 'listitem' },
            h('a', { href: formatRoute('codex', project.id, { rest: [c.id] }), class: 'play-cast-link', title: `${c.name} in the Codex` }, avatar(app, c, { size: 'sm' }), h('span.play-cast-name', null, c.name.split(' ')[0])),
            h('button', { type: 'button', class: 'play-cast-x', 'aria-label': `Remove ${c.name} from the scene`, onClick: () => { s.castIds = s.castIds.filter((x) => x !== c.id); app.saveProject(); bump(); } }, '×'))),
          IconButton({ icon: 'plus', title: 'Add someone to the scene', size: 'sm', class: 'play-cast-add', onClick: addCastMenu }),
          outfitsButton(s));
      return [
        h('button', { type: 'button', class: 'play-scene-title', title: 'Rename', onClick: () => renameActive(s) }, s.title || 'Untitled session'),
        h('button', { type: 'button', class: 'play-place', 'aria-label': `Where: ${loc ? loc.name : 'nowhere yet'}. Change`, onClick: locationMenu },
          h('span.play-place-label', null, loc ? 'at' : ''), h('span.play-place-name', null, loc ? loc.name : 'Set a place')),
        who,
        // An RPG session's players are its party (the panel and the turn banner name them).
        isRpg(s) ? null : h('button', { type: 'button', class: 'play-you', title: 'Who you are: change or pick a persona', onClick: () => whoDialog(app, project, s, () => { bump(); reset(); render(); }) },
          player ? `You are ${player.name}` : `You are ${(s.persona && s.persona.name) || 'You'}`)
      ];
    },
    h('span.grow'),
    () => {
      listRev.get();
      const s = session();
      if (!s) return null;
      const stageOn = liveOf(s).layout === 'stage';
      return IconButton({
        icon: stageOn ? 'list' : 'theater', title: stageOn ? 'Show as messages' : 'Show as a stage (visual novel style)', class: 'play-layout-btn', active: stageOn,
        onClick: () => { setLive(s, { layout: stageOn ? 'messages' : 'stage' }); app.saveProject(); syncLayout(); render(); bump(); }
      });
    },
    () => {
      listRev.get();
      activeId.get();
      const s = session();
      return s && isRpg(s) ? IconButton({ icon: 'users', title: 'Party: sheets, dice and quests', class: 'play-party-btn', active: sideOpen.get(), onClick: toggleParty }) : null;
    },
    IconButton({ icon: 'feather', title: 'Notes: the note for this chat and each character\'s own (author\'s note)', class: 'play-note-btn', disabled: () => !activeId.get(), onClick: openNotes }),
    IconButton({ icon: 'sliders', title: 'Chat settings: who speaks, auto-play, how it feels', class: 'play-settings-btn', disabled: () => !activeId.get(), onClick: openSettings }),
    () => IconButton({
      icon: soundOn.get() ? 'volume' : 'volume-off', title: soundOn.get() ? 'Soundscape on' : 'Soundscape off', active: soundOn.get(), class: 'play-sound',
      onClick: () => { const s = session(); soundOn.set(amb.toggle(s ? ambienceFor(project, app.presets, s) : 'dust')); }
    }),
    IconButton({ icon: 'scroll', title: 'Continuity and summary', class: 'play-cont-btn', disabled: () => (listRev.get(), !activeId.get()), onClick: () => openContinuity() }),
    IconButton({ icon: 'more', title: 'More', tipPos: 'left', disabled: () => !activeId.get(), onClick: (e) => activeMenu(e) }));

  async function renameActive(s) {
    const t = await promptDialog({ title: 'Rename chat', label: 'Title', value: s.title || '' });
    if (t === null) return;
    s.title = t.trim() || s.title;
    app.saveProject();
    bump();
  }

  const activeMenu = (e) => {
    const s = session();
    if (!s) return;
    Menu(e.currentTarget, [
      { label: 'Rename', icon: 'edit', onClick: () => renameActive(s) },
      { label: 'Personas', icon: 'user', onClick: () => personasDialog(app, project, s, { onChange: () => { bump(); reset(); render(); } }) },
      ...sessionExtras(s),
      { divider: true },
      { label: 'Save as a SillyTavern chat (.jsonl)', icon: 'download', onClick: () => exportChat(project, s, 'jsonl') },
      { label: 'Save as text', icon: 'download', onClick: () => exportChat(project, s, 'txt') },
      { label: 'Save as Markdown', icon: 'download', onClick: () => exportChat(project, s, 'md') },
      { label: 'Import a SillyTavern chat', icon: 'upload', onClick: doImport },
      { divider: true },
      {
        label: 'Delete', icon: 'trash', danger: true,
        onClick: async () => {
          if (s.temp) { temp = null; select(sessions()[sessions().length - 1]?.id || null); return; }
          const ok = await confirmDialog({ title: `Delete “${s.title || 'this chat'}”?`, body: `${s.messages.length} messages will be gone. This cannot be undone.`, confirmLabel: 'Delete', danger: true });
          if (!ok) return;
          removeSession(project, s);
          app.saveProject();
          select(project.play.activeSessionId);
        }
      }
    ], { align: 'end' });
  };

  // The party: beside the conversation on wide screens, in a drawer on narrow ones.
  function toggleParty() {
    if (globalThis.innerWidth >= 1200) { sideOpen.set(!sideOpen.peek()); return; }
    const panel = partyPanel(app, { project: () => project, session, busy, rev: listRev, onChange: () => { app.saveProject(); bump(); render(); } });
    Drawer({ side: 'right', title: 'Party', size: '340px', body: panel.el });
  }

  const openContinuity = () => {
    const s = session();
    if (s) continuityDrawer(app, project, s, { onChange: bump });
  };

  // ---- lines between the conversation and the composer ----------------------------------------
  const notices = h('div.play-notices', { 'aria-live': 'polite' },
    () => {
      listRev.get();
      activeId.get();
      const s = session();
      return s && isRpg(s) ? turnBanner(s, { onChange: () => { app.saveProject(); bump(); } }) : null;
    },
    () => {
      listRev.get();
      activeId.get();
      const s = session();
      return s && s.temp ? h('div.play-notice.play-temp', null,
        h('span', null, 'Temporary chat: it is not saved.'),
        Button({ label: 'Keep it', icon: 'save', size: 'sm', variant: 'primary', class: 'play-keep', onClick: keepTemp })) : null;
    },
    () => {
      const mv = moved.get();
      const s = session();
      if (!mv || !s) return null;
      const to = getEntry(project, mv.to);
      const from = mv.from ? getEntry(project, mv.from) : null;
      return h('div.play-notice.play-moved', null,
        h('span', null, `The scene moved to ${to ? to.name : 'a new place'}.`),
        h('button', { type: 'button', class: 'play-moved-undo', onClick: () => setPlace(s, mv.from || null) }, from ? `Back to ${from.name}` : 'Undo'));
    },
    () => {
      const fl = failed.get();
      if (!fl.length) return null;
      return h('div.play-notice.play-failed', null,
        h('span', null, fl.length === 1 ? `${fl[0].name} could not answer: ${fl[0].message}` : `${fl.map((f) => f.name).join(', ')} could not answer.`),
        fl.map((f) => Button({ label: `Try ${f.name.split(' ')[0]} again`, icon: 'refresh', size: 'sm', class: 'play-failed-retry', disabled: busy, onClick: () => speak(f.id) })),
        IconButton({ icon: 'x', title: 'Dismiss', size: 'sm', onClick: () => failed.set([]) }));
    },
    () => (autoNext.get() > 0 ? h('div.play-notice.play-auto', null,
      h('span', null, `They keep talking: next line in ${autoNext.get()} s.`),
      h('button', { type: 'button', class: 'play-auto-stop', onClick: stopAuto }, 'Let me speak')) : null));

  // ---- composer ----------------------------------------------------------------------------
  const chips = h('div.play-suggest', { 'aria-live': 'polite' }, () => {
    const list2 = suggestions.get();
    if (!list2.length) return null;
    return [
      ...list2.map((t) => h('button', { type: 'button', class: 'play-chip', onClick: () => useSuggestion(t) }, t)),
      IconButton({ icon: 'x', title: 'Hide suggestions', size: 'sm', onClick: () => suggestions.set([]) })
    ];
  });

  const quick = h('div.play-qr-wrap', null, () => {
    listRev.get();
    activeId.get();
    const s = session();
    if (!s) return null;
    return quickReplyRow(project, s, {
      onUse: useQuickReply, disabled: () => busy.get(),
      onEdit: () => quickReplyEditor(app, project, s, bump)
    });
  });

  // Speak instead of typing: the words land in the box (hidden where the browser cannot listen).
  let spokenBase = '';
  const say = (text, done) => {
    const joined = [spokenBase, String(text || '').trim()].filter(Boolean).join(' ');
    input.value = joined;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (done) spokenBase = joined;
  };
  const mic = micButton(app, { label: 'Speak your turn', class: 'play-mic', onPartial: (t) => say(t, false), onText: (t) => say(t, true) });
  mic.el.addEventListener('pointerdown', () => { spokenBase = input.value.trim(); });
  disposers.push(() => mic.destroy());

  // RPG rounds: one input per player and Resolve round instead of the single input row.
  let typed = null;
  const roundsWrap = h('div.rpg-round-wrap', null, () => {
    listRev.get();
    activeId.get();
    const s = session();
    const r = s && isRpg(s) ? rpgOf(s) : null;
    const on = !!(r && r.coop === 'rounds' && r.party.length > 1);
    roundsOn.set(on);
    if (!on) return null;
    return roundsPanel(app, s, {
      busy, onResolve: resolveRpgRound,
      onType: () => { clearTimeout(typed); typed = setTimeout(() => { app.saveProject(); }, 400); }
    });
  });

  const composer = h('footer.play-composer', null,
    chips,
    quick,
    roundsWrap,
    h('div.play-inputrow', null,
      modeSwitch,
      h('div.play-inputwrap', null, slash.el, input,
        h('div.play-input-actions', null,
          mic.el,
          IconButton({ icon: 'wand', title: 'Write for me: the model drafts your next line (impersonate)', class: 'play-impersonate', disabled: busy, onClick: draftForMe }),
          IconButton({ icon: 'sparkles', title: 'Suggest what you could do next', class: 'play-suggest-btn', disabled: busy, onClick: suggest }),
          IconButton({ icon: 'skip', title: 'Continue: the scene goes on without you', class: 'play-continue', disabled: busy, onClick: goOn }),
          () => (busy.get()
            ? Button({ label: 'Stop', icon: 'stop', variant: 'ghost', class: 'play-stop', onClick: () => { app.stopTask(); hush(); } })
            : Button({ label: 'Send', icon: 'send', variant: 'primary', class: 'play-send', title: 'Send (Enter)', onClick: () => send() }))))),
    h('div.play-hints', null,
      h('span', null, 'Enter sends · Shift+Enter new line · Tab switches Do / Say / Story · / for commands'),
      // Token meter (0.5.0): an estimate for the box, and what the latest reply was written from.
      h('span.play-meter', { title: 'Tokens: an estimate for what you are typing; then the size of the prompt the latest reply was written from, against the budget it had (Settings > Models > context budget, or a context size set in the preset).' }, () => {
        typedRev.get();
        listRev.get();
        busy.get();
        const s = session();
        if (!s) return null;
        const m = contextMeter(s, input.value);
        const k = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
        const parts = [m.input ? `~${k(m.input)} tokens` : null, m.prompt ? `last prompt ${k(m.prompt)}${m.budget ? ` / ${k(m.budget)}` : ''}` : null].filter(Boolean);
        return parts.length ? parts.join(' · ') : null;
      })));
  disposers.push(effect(() => { composer.classList.toggle('is-rounds', roundsOn.get()); }));

  // ---- layout ------------------------------------------------------------------------------
  const empty = EmptyState({
    icon: 'theater', title: 'Step into the story',
    body: 'Start a chat with one character or a whole group, or an adventure run by a narrator. Act, speak or narrate, and steer it any way you like.',
    action: { label: 'New session', icon: 'plus', onClick: () => newSession() },
    secondary: { label: 'New RPG adventure', icon: 'dice', class: 'play-rpg-empty', onClick: () => newAdventure() }
  });
  // Persistent nodes stay put (a reactive region would dispose them on every re-render); only
  // their visibility follows the state.
  const emptyWrap = h('div.play-empty', null, empty);
  const beginWrap = h('div.play-begin', null, Button({ label: 'Begin the scene', icon: 'play', variant: 'primary', onClick: () => goOn() }));
  const stageWrap = h('div.play-stage', null, emptyWrap, bannerWrap, list.el, stage.el, beginWrap, notices, composer);
  function syncLayout() {
    const has = !!session();
    const st = has && layout() === 'stage';
    list.el.hidden = !has || st;
    stage.el.hidden = !st;
    stageWrap.classList.toggle('is-theatre', st);
    if (st) stage.render();
  }
  disposers.push(effect(() => {
    listRev.get();
    const has = !!activeId.get();
    const s = session();
    emptyWrap.hidden = has;
    composer.hidden = !has;
    notices.hidden = !has;
    beginWrap.hidden = !(has && s && !s.messages.length && !busy.get());
    syncLayout();
  }));

  const party = partyPanel(app, { project: () => project, session, busy, rev: listRev, onChange: () => { app.saveProject(); bump(); render(); } });
  disposers.push(effect(() => {
    listRev.get();
    activeId.get();
    const s = session();
    party.el.hidden = !(s && isRpg(s)) || !sideOpen.get();
  }));
  const root = h('section.play', null, sessionsPanel, h('div.play-main', null, sceneBar, h('div.rpg-row', null, stageWrap, party.el)));
  el.appendChild(root);
  syncLayout();
  render();
  setTimeout(() => list.toEnd(), 0);
  applySound();

  // ---- keys and commands ---------------------------------------------------------------------
  disposers.push(shortcut('ctrl+enter', () => { if (input.getValue().trim()) send(); else return false; return undefined; }, { scope: root }));
  const when = () => !!session();
  disposers.push(
    app.commands.register({ id: 'play.new', title: 'New play session', hint: 'Play', icon: 'plus', run: () => newSession() }),
    app.commands.register({ id: 'play.rpg', title: 'New RPG adventure (game master, dice, party)', hint: 'Play', icon: 'dice', run: () => newAdventure() }),
    app.commands.register({ id: 'play.continue', title: 'Continue the scene', hint: 'Play', icon: 'skip', when, run: goOn }),
    app.commands.register({ id: 'play.suggest', title: 'Suggest moves', hint: 'Play', icon: 'sparkles', when, run: suggest }),
    app.commands.register({ id: 'play.writeForMe', title: 'Write for me (draft my next line)', hint: 'Play', icon: 'wand', when, run: draftForMe }),
    app.commands.register({ id: 'play.notes', title: 'Notes for this chat (author\'s note)', hint: 'Play', icon: 'feather', when, run: openNotes }),
    app.commands.register({ id: 'play.settings', title: 'Chat settings', hint: 'Play', icon: 'sliders', when, run: openSettings }),
    app.commands.register({ id: 'play.personas', title: 'Personas', hint: 'Play', icon: 'user', run: () => personasDialog(app, project, session(), { onChange: bump }) }),
    app.commands.register({ id: 'play.import', title: 'Import a SillyTavern chat', hint: 'Play', icon: 'upload', run: doImport }),
    app.commands.register({ id: 'play.continuity', title: 'Continuity ledger and summary', hint: 'Play', icon: 'scroll', when, run: openContinuity }),
    app.commands.register({ id: 'play.vn', title: 'Turn this session into a visual novel', hint: 'Play', icon: 'theater', when, run: () => app.navigate(formatRoute('vn', project.id, { query: { from: `session:${session().id}` } })) }),
    app.commands.register({ id: 'play.manuscript', title: 'Add this session to the manuscript', hint: 'Play', icon: 'book', when, run: () => manuscriptDialog(app, project, session()) })
  );

  // ?chatWith=<charId>: a new chat with that character, straight in.
  const withId = params.query && params.query.chatWith;
  if (withId) {
    if (getEntry(project, withId)) setTimeout(() => chatWith(withId), 0);
    else toast('That character is not in this story.', { tone: 'warn' });
  }

  // RPG: an adventure waiting for this story (a built-in scenario picked elsewhere) starts now;
  // ?new=rpg opens the New adventure dialog (prefill: scenario=<id|this>, rules=story|rpg), once.
  const waiting = takeStart(project.id);
  if (waiting) setTimeout(() => { begin(waiting, startRpg).then((r) => { if (r && r.failure) newAdventure(waiting); }); }, 0);
  else if (params.query && params.query.new === 'rpg') {
    const q = params.query;
    try { globalThis.history.replaceState(globalThis.history.state, '', formatRoute('play', project.id)); } catch { /* no history */ }
    setTimeout(() => newAdventure({ scenarioId: q.scenario || undefined, rules: q.rules || undefined }), 0);
  }

  // Screenshot states (demo only): ?shot=play-new | play-chat
  const shot = new URLSearchParams(globalThis.location.search).get('shot') || '';
  if (app.flags.demo && shot.startsWith('play')) {
    import('../play-shot.js').then((m) => m.runShot(shot, { app, project, select, newSession, list, bump, suggestions })).catch((err) => app.showError(err));
  }

  return () => {
    alive = false;
    stopAuto();
    hush();
    setSpeakingFor(null, false);
    for (const d of disposers.splice(0)) { try { d(); } catch { /* already gone */ } }
    amb.stop();
    list.destroy();
    stage.destroy();
    clear(el);
  };
}

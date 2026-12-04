// Play: roleplay and adventure with the story's characters (SPEC 7.6). Sessions list, scene bar
// (place, who is present, the scene picture, soundscape), the conversation, the input bar with
// Do / Say / Story, Continue, suggested actions, and the continuity drawer. `?session=<id>` opens
// that session (the World view's "possess" links here). Views never build prompts: every model
// call goes through the play/memory/images engines inside `app.task`.

import {
  h, clear, signal, effect, Button, IconButton, TextArea, Segmented, EmptyState, Menu, Drawer,
  promptDialog, confirmDialog, toast, shortcut
} from '../kit.js';
import { entriesOfType, getEntry } from '../../core/schema.js';
import { startSession, playTurn, continueScene, suggestActions, pickSpeakers, playerName } from '../../core/play.js';
import { LivingFrame, ambience } from '../media.js';
import { formatRoute } from '../router.js';
import { createMessageList, avatar } from '../play-messages.js';
import { newSessionDialog, continuityDrawer, manuscriptDialog, whoDialog } from '../play-dialogs.js';
import {
  INPUT_MODES, nextMode, placeholderFor, modeForSuggestion, lastLine, playerTurns, sceneBannerAsset, ambienceFor
} from '../play-logic.js';
import { relativeTime } from './home.js';

const SUMMARY_EVERY = 6;

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object, projectId?: string }} params
 * @returns {Promise<Function>} unmount
 */
export async function mount(el, app, params = {}) {
  await app.css('view-play');
  const project = app.project.get();
  const disposers = [];
  const busy = signal(false);
  const activeId = signal(null);
  const listRev = signal(0);    // sessions list / scene bar refresh (not app.revision: saves would re-render mid-edit)
  const mode = signal('do');
  const suggestions = signal([]);
  const amb = ambience(app);
  const soundOn = signal(amb.on);

  const sessions = () => project.play.sessions;
  const session = () => sessions().find((s) => s.id === activeId.peek()) || null;
  const bump = () => listRev.set(listRev.peek() + 1);

  // Which session: ?session=, else the active one, else the newest.
  const wanted = params.query && params.query.session;
  const pick = (wanted && sessions().find((s) => s.id === wanted)) ||
    sessions().find((s) => s.id === project.play.activeSessionId) || sessions()[sessions().length - 1] || null;
  if (pick) {
    activeId.set(pick.id);
    if (project.play.activeSessionId !== pick.id) { project.play.activeSessionId = pick.id; app.saveProject(); }
  }
  if (wanted && !sessions().some((s) => s.id === wanted)) toast('That play session no longer exists.', { tone: 'warn' });

  const list = createMessageList(app, { project: () => project, session, busy, changed: bump });

  // ---- input -------------------------------------------------------------------------------
  const input = TextArea({ rows: 1, maxRows: 8, autosize: true, read: true, class: 'play-input-box', ariaLabel: 'Your turn' });
  const syncPlaceholder = () => {
    const s = session();
    input.placeholder = placeholderFor(mode.get(), s ? playerName(project, s) : 'You');
  };
  disposers.push(effect(() => { mode.get(); listRev.get(); syncPlaceholder(); }));
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      mode.set(nextMode(mode.peek()));
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  const modeSwitch = Segmented({ value: mode, size: 'sm', ariaLabel: 'Input mode', class: 'play-modes', options: INPUT_MODES });

  async function send() {
    const s = session();
    const text = input.getValue().trim();
    if (!s || !text || busy.peek()) return;
    busy.set(true);
    suggestions.set([]);
    input.setValue('');
    const inputMode = mode.peek();
    const speaker = s.mode === 'chat' ? pickSpeakers(project, s, text)[0] : null;
    let st = null;
    const run = app.task('Playing your turn', (signal, task) => playTurn(app.ctx, project, s, {
      input: text, inputMode, signal,
      onDelta: (d) => st && st.push(d),
      onStatus: (q) => task.setStatus(q && q.queuePosition ? `Queue position ${q.queuePosition}` : '')
    }));
    // playTurn stores the player's message before its first await: show it, then the reply streams.
    list.render();
    st = list.pending({ role: speaker ? 'character' : 'narrator', entry: speaker });
    const r = await run.catch(() => null);
    st.done();
    list.clearPending();
    busy.set(false);
    if (!r) {
      // Stopped or failed: the engine removed the player's message; give the words back.
      if (!input.getValue()) input.setValue(text);
      list.render();
      return;
    }
    app.saveProject();
    list.render();
    bump();
    // The engine folds old turns into the summary in the background after every turn; save when it did.
    r.summary.then((x) => { if (x && x.updated) app.saveProject(); }).catch(() => {});
    if (playerTurns(s) % SUMMARY_EVERY === 0) r.summary.then(() => app.saveProject()).catch(() => {});
    input.focus();
  }

  async function goOn() {
    const s = session();
    if (!s || busy.peek()) return;
    busy.set(true);
    suggestions.set([]);
    const speaker = s.mode === 'chat' ? pickSpeakers(project, s, '')[0] : null;
    const st = list.pending({ role: speaker ? 'character' : 'narrator', entry: speaker });
    const msg = await app.task('The scene goes on', (signal, task) => continueScene(app.ctx, project, s, {
      signal, onDelta: (d) => st.push(d), onStatus: (q) => task.setStatus(q && q.queuePosition ? `Queue position ${q.queuePosition}` : '')
    })).catch(() => null);
    st.done();
    list.clearPending();
    busy.set(false);
    if (msg) { app.saveProject(); bump(); }
    list.render();
  }

  async function suggest() {
    const s = session();
    if (!s || busy.peek()) return;
    busy.set(true);
    const out = await app.task('Thinking of what you could do', (signal) => suggestActions(app.ctx, project, s, { signal })).catch(() => null);
    busy.set(false);
    if (!Array.isArray(out)) return;
    if (!out.length) { toast('No suggestions came back. Try again, or just write your move.', { tone: 'warn' }); return; }
    suggestions.set(out.slice(0, 3));
  }

  const useSuggestion = (text) => {
    const m = modeForSuggestion(text);
    mode.set(m.mode);
    input.setValue(m.text);
    suggestions.set([]);
    input.focus();
  };

  // ---- sessions ----------------------------------------------------------------------------
  function select(id) {
    if (activeId.peek() === id) return;
    activeId.set(id);
    project.play.activeSessionId = id;
    suggestions.set([]);
    list.reset();
    list.render();
    app.saveProject();
    bump();
    applySound();
  }

  async function newSession(initial) {
    if (busy.peek()) return;
    const opts = await newSessionDialog(app, project, initial);
    if (!opts) return;
    busy.set(true);
    let st = null;
    let failure = null;
    const run = app.task('Opening the scene', (signal, task) => startSession(app.ctx, project, {
      ...opts, signal, onDelta: (d) => st && st.push(d), onStatus: (q) => task.setStatus(q && q.queuePosition ? `Queue position ${q.queuePosition}` : '')
    }), { retry: false });
    // startSession adds the session (and makes it active) before its first await.
    const created = project.play.sessions.find((x) => x.id === project.play.activeSessionId);
    if (created) {
      activeId.set(created.id);
      list.reset();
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
      if (empty && !empty.messages.length) {
        project.play.sessions = project.play.sessions.filter((x) => x !== empty);
        const last = project.play.sessions[project.play.sessions.length - 1];
        project.play.activeSessionId = last ? last.id : null;
        activeId.set(project.play.activeSessionId);
      }
      list.reset();
      list.render();
      bump();
      if (failure) newSession(opts);
      return;
    }
    activeId.set(s.id);
    app.saveProject();
    list.render();
    bump();
    applySound();
    input.focus();
  }

  async function rename(s) {
    const t = await promptDialog({ title: 'Rename session', label: 'Title', value: s.title || '' });
    if (t === null) return;
    s.title = t.trim() || s.title;
    app.saveProject();
    bump();
  }

  async function removeSession(s) {
    const ok = await confirmDialog({ title: `Delete “${s.title || 'this session'}”?`, body: `${s.messages.length} messages will be gone. This cannot be undone.`, confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    project.play.sessions = project.play.sessions.filter((x) => x !== s);
    if (activeId.peek() === s.id) {
      const last = project.play.sessions[project.play.sessions.length - 1];
      activeId.set(last ? last.id : null);
      project.play.activeSessionId = last ? last.id : null;
      list.reset();
      list.render();
    }
    app.saveProject();
    bump();
  }

  const sessionMenu = (s) => (e) => Menu(e.currentTarget, [
    { label: 'Rename', icon: 'edit', onClick: () => rename(s) },
    { label: 'Who you are', icon: 'user', onClick: () => whoDialog(app, project, s, () => { bump(); list.reset(); list.render(); }) },
    { label: 'Turn into a visual novel', icon: 'theater', onClick: () => app.navigate(formatRoute('vn', project.id, { query: { from: `session:${s.id}` } })) },
    { label: 'Add to the manuscript', icon: 'book', onClick: () => manuscriptDialog(app, project, s) },
    { divider: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => removeSession(s) }
  ], { align: 'end' });

  function sessionList(onPick) {
    return h('div.play-sessions-list', null, () => {
      listRev.get();
      const all = [...sessions()].reverse();
      if (!all.length) return h('p.play-sessions-none', null, 'No sessions yet.');
      return all.map((s) => h('div', { class: ['play-session', { 'is-active': s.id === activeId.get() }] },
        h('button', { type: 'button', class: 'play-session-hit', 'aria-current': s.id === activeId.get() ? 'true' : null, onClick: () => { select(s.id); onPick?.(); } },
          h('span.play-session-title', null, h('span', null, s.title || 'Untitled session'), h('span.play-session-mode', null, s.mode === 'chat' ? 'Chat' : 'Adventure')),
          h('span.play-session-last', null, lastLine(project, s) || 'Not started'),
          h('span.play-session-time', null, relativeTime(s.updatedAt))),
        IconButton({ icon: 'more', title: 'Session actions', size: 'sm', tipPos: 'left', class: 'play-session-more', onClick: sessionMenu(s) })));
    });
  }

  const sessionsPanel = h('aside.play-sessions', null,
    h('div.play-sessions-head', null, h('h2', null, 'Sessions'),
      Button({ label: 'New', icon: 'plus', size: 'sm', class: 'play-new-btn', onClick: () => newSession() })),
    sessionList());

  const openSessionsDrawer = () => {
    const d = Drawer({ side: 'left', title: 'Sessions', size: '320px', body: [
      Button({ label: 'New session', icon: 'plus', variant: 'primary', onClick: () => { d.close(); newSession(); } }),
      sessionList(() => d.close())
    ] });
  };

  // ---- scene bar ---------------------------------------------------------------------------
  const applySound = () => {
    const s = session();
    if (amb.on && s) amb.play(ambienceFor(project, app.presets, s));
  };

  const locationMenu = (e) => {
    const s = session();
    if (!s) return;
    const places = entriesOfType(project, 'location');
    Menu(e.currentTarget, [
      { label: 'No set place', checked: !s.locationId, onClick: () => { s.locationId = null; app.saveProject(); bump(); applySound(); } },
      ...(places.length ? [{ divider: true }] : []),
      ...places.map((p) => ({ label: p.name, checked: s.locationId === p.id, onClick: () => { s.locationId = p.id; app.saveProject(); bump(); applySound(); } }))
    ], { label: 'Where' });
  };

  const addCastMenu = (e) => {
    const s = session();
    if (!s) return;
    const others = entriesOfType(project, 'character').filter((c) => !s.castIds.includes(c.id) && c.id !== s.playerId);
    if (!others.length) { toast('Everyone is already here. Add characters in the Codex.', { tone: 'info' }); return; }
    Menu(e.currentTarget, others.map((c) => ({ label: c.name, icon: 'user', onClick: () => { s.castIds.push(c.id); app.saveProject(); bump(); } })), { label: 'Add to the scene' });
  };

  const banner = LivingFrame(app, { ratio: '', label: 'The scene', class: 'play-banner-frame' });
  disposers.push(() => banner.destroy());
  const bannerWrap = h('div.play-banner', { hidden: true }, banner.el);
  let bannerId = null;
  disposers.push(effect(() => {
    listRev.get();
    activeId.get();
    const s = session();
    const id = s ? sceneBannerAsset(project, s) : null;
    bannerWrap.hidden = !id;
    if (id !== bannerId) {
      bannerId = id;
      const loc = s && s.locationId ? getEntry(project, s.locationId) : null;
      banner.set({ assetId: id, hint: loc ? `${loc.name} ${loc.summary || ''}` : '' });
    }
  }));

  const sceneBar = h('header.play-scenebar', null,
    IconButton({ icon: 'list', title: 'Sessions', class: 'play-sessions-toggle', onClick: openSessionsDrawer }),
    () => {
      listRev.get();
      activeId.get();
      const s = session();
      if (!s) return h('span.play-scene-title', null, 'Play');
      const loc = s.locationId ? getEntry(project, s.locationId) : null;
      const player = s.playerId ? getEntry(project, s.playerId) : null;
      return [
        h('button', { type: 'button', class: 'play-scene-title', title: 'Rename', onClick: () => rename(s) }, s.title || 'Untitled session'),
        h('button', { type: 'button', class: 'play-place', 'aria-label': `Where: ${loc ? loc.name : 'no set place'}. Change`, onClick: locationMenu },
          h('span.play-place-label', null, 'at'), h('span.play-place-name', null, loc ? loc.name : 'no set place')),
        h('div.play-cast', { role: 'list', 'aria-label': 'Who is present' },
          s.castIds.map((id) => getEntry(project, id)).filter(Boolean).map((c) => h('span.play-cast-chip', { role: 'listitem' },
            h('a', { href: formatRoute('codex', project.id, { rest: [c.id] }), class: 'play-cast-link', title: `${c.name} in the Codex` }, avatar(app, c, { size: 'sm' }), h('span.play-cast-name', null, c.name.split(' ')[0])),
            h('button', { type: 'button', class: 'play-cast-x', 'aria-label': `Remove ${c.name} from the scene`, onClick: () => { s.castIds = s.castIds.filter((x) => x !== c.id); app.saveProject(); bump(); } }, '×'))),
          IconButton({ icon: 'plus', title: 'Add someone to the scene', size: 'sm', class: 'play-cast-add', onClick: addCastMenu })),
        h('span.play-you', { title: 'Who you are' }, player ? `You are ${player.name}` : `You are ${(s.persona && s.persona.name) || 'You'}`)
      ];
    },
    h('span.grow'),
    () => IconButton({
      icon: soundOn.get() ? 'volume' : 'volume-off', title: soundOn.get() ? 'Soundscape on' : 'Soundscape off', active: soundOn.get(), class: 'play-sound',
      onClick: () => { const s = session(); soundOn.set(amb.toggle(s ? ambienceFor(project, app.presets, s) : 'dust')); }
    }),
    IconButton({ icon: 'scroll', title: 'Continuity and summary', class: 'play-cont-btn', disabled: () => (listRev.get(), !activeId.get()), onClick: () => openContinuity() }),
    IconButton({ icon: 'more', title: 'More', tipPos: 'left', disabled: () => !activeId.get(), onClick: (e) => { const s = session(); if (s) sessionMenu(s)(e); } }));

  const openContinuity = () => {
    const s = session();
    if (s) continuityDrawer(app, project, s, { onChange: bump });
  };

  // ---- composer ----------------------------------------------------------------------------
  const chips = h('div.play-suggest', { 'aria-live': 'polite' }, () => {
    const list2 = suggestions.get();
    if (!list2.length) return null;
    return [
      ...list2.map((t) => h('button', { type: 'button', class: 'play-chip', onClick: () => useSuggestion(t) }, t)),
      IconButton({ icon: 'x', title: 'Hide suggestions', size: 'sm', onClick: () => suggestions.set([]) })
    ];
  });

  const composer = h('footer.play-composer', null,
    chips,
    h('div.play-inputrow', null,
      modeSwitch,
      h('div.play-inputwrap', null, input,
        h('div.play-input-actions', null,
          IconButton({ icon: 'sparkles', title: 'Suggest three moves', class: 'play-suggest-btn', disabled: busy, onClick: suggest }),
          IconButton({ icon: 'skip', title: 'Continue: the scene goes on without you', class: 'play-continue', disabled: busy, onClick: goOn }),
          () => (busy.get()
            ? Button({ label: 'Stop', icon: 'stop', variant: 'ghost', class: 'play-stop', onClick: () => app.stopTask() })
            : Button({ label: 'Send', icon: 'send', variant: 'primary', class: 'play-send', title: 'Send (Enter)', onClick: send }))))),
    h('div.play-hints', null, 'Enter sends · Shift+Enter new line · Tab switches Do / Say / Story'));

  // ---- layout ------------------------------------------------------------------------------
  const empty = EmptyState({
    icon: 'theater', title: 'Step into the story',
    body: 'Start a session: an adventure run by a narrator, or a conversation with the characters. You can act, speak or narrate, and steer it any way you like.',
    action: { label: 'New session', icon: 'plus', onClick: () => newSession() }
  });
  // Persistent nodes stay put (a reactive region would dispose them on every re-render); only
  // their visibility follows the state.
  const emptyWrap = h('div.play-empty', null, empty);
  const beginWrap = h('div.play-begin', null, Button({ label: 'Begin the scene', icon: 'play', variant: 'primary', onClick: () => goOn() }));
  const stage = h('div.play-stage', null, emptyWrap, bannerWrap, list.el, beginWrap, composer);
  disposers.push(effect(() => {
    listRev.get();
    const has = !!activeId.get();
    const s = session();
    emptyWrap.hidden = has;
    list.el.hidden = !has;
    composer.hidden = !has;
    beginWrap.hidden = !(has && s && !s.messages.length && !busy.get());
  }));

  const root = h('section.play', null, sessionsPanel, h('div.play-main', null, sceneBar, stage));
  el.appendChild(root);
  list.render();
  setTimeout(() => list.toEnd(), 0);
  applySound();

  // ---- keys and commands ---------------------------------------------------------------------
  disposers.push(shortcut('ctrl+enter', () => { if (input.getValue().trim()) send(); else return false; return undefined; }, { scope: root }));
  const when = () => !!session();
  disposers.push(
    app.commands.register({ id: 'play.new', title: 'New play session', hint: 'Play', icon: 'plus', run: () => newSession() }),
    app.commands.register({ id: 'play.continue', title: 'Continue the scene', hint: 'Play', icon: 'skip', when, run: goOn }),
    app.commands.register({ id: 'play.suggest', title: 'Suggest moves', hint: 'Play', icon: 'sparkles', when, run: suggest }),
    app.commands.register({ id: 'play.continuity', title: 'Continuity ledger and summary', hint: 'Play', icon: 'scroll', when, run: openContinuity }),
    app.commands.register({ id: 'play.vn', title: 'Turn this session into a visual novel', hint: 'Play', icon: 'theater', when, run: () => app.navigate(formatRoute('vn', project.id, { query: { from: `session:${session().id}` } })) }),
    app.commands.register({ id: 'play.manuscript', title: 'Add this session to the manuscript', hint: 'Play', icon: 'book', when, run: () => manuscriptDialog(app, project, session()) })
  );

  // Screenshot states (demo only): ?shot=play-new | play-chat
  const shot = new URLSearchParams(globalThis.location.search).get('shot') || '';
  if (app.flags.demo && shot.startsWith('play')) {
    import('../play-shot.js').then((m) => m.runShot(shot, { app, project, select, newSession, list, bump, suggestions })).catch((err) => app.showError(err));
  }

  return () => {
    for (const d of disposers.splice(0)) { try { d(); } catch { /* already gone */ } }
    amb.stop();
    list.destroy();
    clear(el);
  };
}

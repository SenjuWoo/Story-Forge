// Visual Novel (SPEC 7.6): a letterboxed 16:9 stage on true black with a living background,
// character busts, a typewriter text box and choices; Auto / Skip / Backlog / Hide UI /
// fullscreen; a scene manager, a script editor, picture tools and the standalone HTML export.
// Routes: `?scene=<id>` opens a scene; `?from=chapter:<id>` / `?from=session:<id>` builds a new
// scene from that source once, then replaces the URL with `?scene=<new id>`.

import {
  h, clear, signal, effect, Button, IconButton, EmptyState, Menu, Spinner, toast, shortcut, openLayerCount
} from '../kit.js';
import { generateSegment, sceneFromChapter, sceneFromSession, sceneWithCharacter, choose, stageAt } from '../../core/vn.js';
import { ambience } from '../media.js';
import { formatRoute } from '../router.js';
import { createStage } from '../vn-stage.js';
import { scriptEditor } from '../vn-script.js';
import { backlogDrawer, sceneManager, artDrawer, paintMissing, exportPlayer } from '../vn-tools.js';
import { settle, step, skipAhead, openChoice, ambienceForCue, autoDelay } from '../vn-logic.js';

const SPEEDS = [{ v: 0.6, label: 'Slow' }, { v: 1, label: 'Normal' }, { v: 1.8, label: 'Fast' }, { v: 3, label: 'Very fast' }];
const IDLE_MS = 3000;

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object, projectId?: string }} params
 * @returns {Promise<Function>} unmount
 */
export async function mount(el, app, params = {}) {
  await app.css('view-vn');
  const project = app.project.get();
  const query = params.query || {};
  const disposers = [];
  const sceneId = signal(null);
  const busy = signal(false);
  const auto = signal(false);
  const clean = signal(false);
  const building = signal('');
  const rev = signal(0);
  const amb = ambience(app);
  let alive = true;
  let autoTimer = null;

  const scene = () => project.vn.scenes.find((s) => s.id === sceneId.peek()) || null;
  const bump = () => rev.set(rev.peek() + 1);
  const speed = () => (Number.isFinite(app.settings.ui.vnAutoSpeed) ? app.settings.ui.vnAutoSpeed : 1);

  // ---- reading -----------------------------------------------------------------------------
  function playCues(cues) {
    for (const c of cues || []) {
      if (c.type !== 'music' && c.type !== 'sfx') continue;
      const text = String(c.text || c.name || '').trim();
      if (text) stage.cue(`${c.type === 'music' ? 'Music' : 'Sound'} · ${text}`);
      const id = ambienceForCue(text);
      if (id) amb.play(id);
    }
  }

  function show({ instant = false, cues = [] } = {}) {
    stage.render({ instant });
    playCues(cues);
    bump();
  }

  function stopAuto() {
    clearTimeout(autoTimer);
    autoTimer = null;
  }

  function scheduleAuto(line) {
    stopAuto();
    const s = scene();
    if (!auto.peek() || busy.peek() || !s || !line) return;
    if (openChoice(s) || s.cursor >= s.lines.length - 1) return;
    autoTimer = setTimeout(() => {
      autoTimer = null;
      if (!alive || !auto.peek()) return;
      if (openLayerCount() > 0 || busy.peek()) { scheduleAuto(line); return; }
      next();
    }, autoDelay(line, speed()));
  }

  function next() {
    if (clean.peek()) { clean.set(false); return; }
    const s = scene();
    if (!s || busy.peek()) return;
    if (stage.typing()) { stage.complete(); return; }
    if (openChoice(s)) return;
    const r = step(s);
    if (r.moved) {
      app.saveProject();
      show({ cues: r.cues });
    } else if (s.lines.length && s.cursor >= s.lines.length - 1 && !openChoice(s)) {
      // At the last written line with nothing choosing: advancing writes the next segment
      // (0.4.8), instead of only focusing the continue box. Auto mode never reaches here
      // (scheduleAuto stops at the last line), so this cannot loop.
      generate();
    } else stage.focusEnd();
  }

  async function pick(i) {
    const s = scene();
    if (!s || busy.peek()) return;
    stopAuto();
    const before = s.cursor;
    let text;
    try { text = choose(s, i); } catch (err) { app.showError(err); return; }
    app.saveProject();
    if (s.cursor !== before) { show({ cues: settle(s) }); return; }
    const r = step(s);
    if (r.moved) { show({ cues: r.cues }); return; }
    show({ instant: true });
    await generate({ choiceText: text });
  }

  async function generate(opts = {}) {
    const s = scene();
    if (!s || busy.peek()) return;
    stopAuto();
    busy.set(true);
    stage.loading(true);
    const wasEmpty = !s.lines.length;
    const out = await app.task('Writing the next scene', (signal) => generateSegment(app.ctx, project, s, { ...opts, signal })).catch(() => null);
    busy.set(false);
    stage.loading(false);
    if (!alive || !out) return;
    stage.clearDirection();
    app.saveProject();
    const cues = wasEmpty ? settle(s) : step(s).cues;
    show({ cues });
  }

  function skip() {
    const s = scene();
    if (!s || busy.peek()) return;
    stage.complete();
    const r = skipAhead(s);
    app.saveProject();
    show({ instant: true, cues: r.cues.filter((c) => c.type === 'music' || c.type === 'sfx').slice(-1) });
    if (!r.skipped) toast(openChoice(s) ? 'A choice is waiting.' : 'This is the end of the scene so far.', { ms: 1800 });
  }

  function jump(index) {
    const s = scene();
    if (!s) return;
    stopAuto();
    s.cursor = Math.max(0, Math.min(s.lines.length - 1, index));
    app.saveProject();
    show({ instant: true });
  }

  // ---- scenes ------------------------------------------------------------------------------
  function open(id) {
    stopAuto();
    sceneId.set(id || null);
    const s = scene();
    if (s && project.vn.activeSceneId !== s.id) { project.vn.activeSceneId = s.id; app.saveProject(); }
    if (s) show({ instant: true, cues: settle(s) });
    else bump();
  }

  async function build(src) {
    if (busy.peek()) return null;
    const label = src.type === 'chapter'
      ? `Adapting “${((project.story.chapters || []).find((c) => c.id === src.id) || {}).title || 'the chapter'}”`
      : `Adapting “${((project.play.sessions || []).find((s) => s.id === src.id) || {}).title || 'the session'}”`;
    building.set(label);
    busy.set(true);
    const fn = src.type === 'chapter' ? sceneFromChapter : sceneFromSession;
    const sc = await app.task(label, (signal) => fn(app.ctx, project, src.id, { signal })).catch(() => null);
    busy.set(false);
    building.set('');
    if (!sc) return null;
    app.saveProject();
    return sc;
  }

  async function buildAndOpen(src) {
    const sc = await build(src);
    if (sc && alive) open(sc.id);
  }

  // ---- stage and chrome ----------------------------------------------------------------------
  const stage = createStage(app, { project, scene, onNext: next, onChoose: pick, onContinue: (d) => generate({ direction: d.trim() }), onShown: scheduleAuto });
  disposers.push(() => stage.destroy());

  const openScript = () => { const s = scene(); if (s) scriptEditor(app, project, s, { onChange: () => show({ instant: true }), onJump: jump }); };
  const openBacklog = () => { const s = scene(); if (s) backlogDrawer(project, s, jump); };
  const openScenes = () => sceneManager(app, project, { current: () => sceneId.peek(), open, build: buildAndOpen, changed: bump });
  const openArt = () => { const s = scene(); if (s) artDrawer(app, project, s, () => show({ instant: true })); };
  const paint = (kind) => { const s = scene(); if (s) paintMissing(app, project, s, kind, () => show({ instant: true })); };
  const doExport = (all) => { const s = scene(); exportPlayer(app, project, all ? project.vn.scenes : [s]).catch((err) => app.showError(err)); };
  const toggleAuto = () => {
    auto.set(!auto.peek());
    if (auto.peek()) { const s = scene(); if (s && !stage.typing()) scheduleAuto(stageAt(project, s, s.cursor).line); } else stopAuto();
  };
  const savePosition = async () => { if (await app.saveProject({ now: true })) toast('Position saved', { tone: 'ok', ms: 1600 }); };

  const bar = h('header.vn-bar', null,
    Button({ label: () => (rev.get(), sceneId.get(), (scene() && scene().title) || 'Scenes'), icon: 'list', variant: 'quiet', class: 'vn-scenes-btn', title: 'Scenes', onClick: openScenes }),
    h('span.vn-bar-meta', null, () => { rev.get(); const s = scene(); return s && s.lines.length ? `${Math.min(s.cursor + 1, s.lines.length)} / ${s.lines.length}` : ''; }),
    h('span.grow'),
    IconButton({ icon: 'edit', title: 'Script editor', class: 'vn-script-btn', disabled: () => !sceneId.get(), onClick: openScript }),
    IconButton({ icon: 'image', title: 'Pictures', class: 'vn-art-btn', disabled: () => !sceneId.get(), onClick: (e) => Menu(e.currentTarget, [
      { label: 'Paint missing backgrounds', icon: 'wand', onClick: () => paint('backgrounds') },
      { label: 'Paint sprites', icon: 'user', onClick: () => paint('sprites') },
      { divider: true },
      { label: 'All pictures of this scene', icon: 'image', onClick: openArt }
    ], { align: 'end' }) }),
    IconButton({ icon: 'download', title: 'Export as a standalone player', tipPos: 'left', class: 'vn-export-btn', disabled: () => !sceneId.get(), onClick: (e) => Menu(e.currentTarget, [
      { label: 'Export this scene', icon: 'download', onClick: () => doExport(false) },
      { label: 'Export every scene', icon: 'layers', onClick: () => doExport(true) }
    ], { align: 'end' }) }));

  const controls = h('div.vn-controls', { role: 'toolbar', 'aria-label': 'Reader controls' },
    () => IconButton({ icon: auto.get() ? 'pause' : 'play', title: auto.get() ? 'Auto: on (A)' : 'Auto (A)', active: auto.get(), class: 'vn-auto', onClick: toggleAuto }),
    IconButton({ icon: 'clock', title: 'Auto speed', class: 'vn-speed', onClick: (e) => Menu(e.currentTarget, SPEEDS.map((s) => ({
      label: s.label, checked: Math.abs(speed() - s.v) < 0.01, onClick: () => { app.settings.ui.vnAutoSpeed = s.v; app.saveSettings(); }
    })), { align: 'end', label: 'Auto speed' }) }),
    IconButton({ icon: 'skip', title: 'Skip to the next choice (S)', class: 'vn-skip', onClick: skip }),
    IconButton({ icon: 'scroll', title: 'Backlog (B)', class: 'vn-backlog-btn', onClick: openBacklog }),
    IconButton({ icon: 'save', title: 'Save position', class: 'vn-save', onClick: savePosition }),
    IconButton({ icon: 'eye-off', title: 'Hide the interface (H)', class: 'vn-hide', onClick: () => clean.set(true) }),
    () => IconButton({ icon: app.immersive.get() ? 'minimize' : 'maximize', title: app.immersive.get() ? 'Leave fullscreen' : 'Fullscreen', tipPos: 'left', class: 'vn-full', onClick: () => app.setImmersive(!app.immersive.peek()) }));

  const frame = h('div.vn-frame', null, stage.el, controls);
  const chapters = project.story.chapters || [];
  const firstChapter = chapters.find((c) => (c.blocks || []).length) || chapters[0];
  const firstChar = (project.codex || []).find((x) => x.type === 'character' && x.enabled !== false && !(x.fields && x.fields.isPlayer));
  const startWithCharacter = (entry) => {
    const scene = sceneWithCharacter(project, entry);
    project.vn.scenes.push(scene);
    project.vn.activeSceneId = scene.id;
    app.saveProject();
    open(scene.id);
  };
  const empty = h('div.vn-empty', null, EmptyState({
    icon: 'theater', title: 'Your visual novel starts here',
    body: 'Adapt a chapter or a play session into a scene with backgrounds, characters and choices, start with one character on stage, or write one line by line.',
    action: firstChapter
      ? { label: `Adapt “${firstChapter.title || 'Chapter 1'}”`, icon: 'book', onClick: () => buildAndOpen({ type: 'chapter', id: firstChapter.id }) }
      : firstChar
        ? { label: `Scene with ${firstChar.name}`, icon: 'user', onClick: () => startWithCharacter(firstChar) }
        : { label: 'New empty scene', icon: 'plus', onClick: () => openScenes() },
    secondary: { label: 'More ways to start', icon: 'list', onClick: openScenes }
  }));
  const buildingEl = h('div.vn-building', { 'aria-live': 'polite' }, Spinner({ size: 18 }), h('span', null, building), h('span.vn-building-sub', null, 'The scene opens as soon as it is written. Esc stops.'));
  const viewport = h('div.vn-viewport', null, frame, empty, buildingEl);
  disposers.push(effect(() => {
    rev.get();
    const has = !!sceneId.get();
    const b = !!building.get();
    frame.hidden = !has || (b && !has);
    empty.hidden = has || b;
    buildingEl.hidden = !b || has;
  }));

  const root = h('section.vn', null, bar, viewport);
  disposers.push(effect(() => {
    root.classList.toggle('is-clean', clean.get());
    root.classList.toggle('is-auto', auto.get());
  }));
  el.appendChild(root);

  // Quiet chrome: fades after a few seconds without pointer movement.
  let idleTimer = null;
  const shotMode = app.flags.demo && /[?&]shot=vn/.test(globalThis.location.search);
  const wake = () => {
    root.classList.remove('is-idle');
    clearTimeout(idleTimer);
    if (!shotMode) idleTimer = setTimeout(() => root.classList.add('is-idle'), IDLE_MS);
  };
  root.addEventListener('pointermove', wake);
  root.addEventListener('focusin', wake);
  wake();
  disposers.push(() => clearTimeout(idleTimer));

  // ---- keys and commands ---------------------------------------------------------------------
  const interactive = (e) => !!(e.target && e.target.closest && e.target.closest('button, a, input, textarea, select, [role="radio"]'));
  disposers.push(
    shortcut(['space', 'enter', 'arrowright'], (e) => { if (interactive(e) || !sceneId.peek()) return false; next(); return undefined; }, { scope: root }),
    shortcut('h', () => { if (!sceneId.peek()) return false; clean.set(!clean.peek()); return undefined; }, { scope: root }),
    shortcut('a', () => { if (!sceneId.peek()) return false; toggleAuto(); return undefined; }, { scope: root }),
    shortcut('s', () => { if (!sceneId.peek()) return false; skip(); return undefined; }, { scope: root }),
    shortcut('b', () => { if (!sceneId.peek()) return false; openBacklog(); return undefined; }, { scope: root }),
    shortcut('esc', () => { if (clean.peek()) { clean.set(false); return undefined; } return false; }, { scope: root })
  );
  const when = () => !!scene();
  disposers.push(
    app.commands.register({ id: 'vn.scenes', title: 'Visual novel scenes', hint: 'Visual Novel', icon: 'list', run: openScenes }),
    app.commands.register({ id: 'vn.script', title: 'Edit the scene script', hint: 'Visual Novel', icon: 'edit', when, run: openScript }),
    app.commands.register({ id: 'vn.backlog', title: 'Backlog', hint: 'Visual Novel', icon: 'scroll', when, run: openBacklog }),
    app.commands.register({ id: 'vn.auto', title: 'Toggle auto-advance', hint: 'Visual Novel', icon: 'play', when, run: toggleAuto }),
    app.commands.register({ id: 'vn.skip', title: 'Skip to the next choice', hint: 'Visual Novel', icon: 'skip', when, run: skip }),
    app.commands.register({ id: 'vn.next', title: 'Write what happens next', hint: 'Visual Novel', icon: 'pen', when, run: () => generate({}) }),
    app.commands.register({ id: 'vn.paintBackgrounds', title: 'Paint missing backgrounds', hint: 'Visual Novel', icon: 'wand', when, run: () => paint('backgrounds') }),
    app.commands.register({ id: 'vn.paintSprites', title: 'Paint sprites', hint: 'Visual Novel', icon: 'user', when, run: () => paint('sprites') }),
    app.commands.register({ id: 'vn.export', title: 'Export as a standalone player', hint: 'Visual Novel', icon: 'download', when, run: () => doExport(false) }),
    app.commands.register({ id: 'vn.hide', title: 'Hide the interface', hint: 'Visual Novel', icon: 'eye-off', when, run: () => clean.set(true) })
  );

  // ---- route ---------------------------------------------------------------------------------
  const from = String(query.from || '');
  const m = /^(chapter|session):(.+)$/.exec(from);
  if (m) {
    // Build once, then replace the URL so a reload opens the scene instead of building another.
    build({ type: m[1], id: m[2] }).then((sc) => {
      if (!alive) return;
      if (sc) app.navigate(formatRoute('vn', project.id, { query: { scene: sc.id } }), { replace: true });
      else open(project.vn.activeSceneId);
    });
  } else {
    const wanted = query.scene && project.vn.scenes.find((s) => s.id === query.scene);
    if (query.scene && !wanted) toast('That scene no longer exists.', { tone: 'warn' });
    open((wanted && wanted.id) || (project.vn.scenes.some((s) => s.id === project.vn.activeSceneId) ? project.vn.activeSceneId : (project.vn.scenes[0] || {}).id));
  }

  // Screenshot states (demo only): ?shot=vn-line | vn-choice | vn-script | vn-backlog
  const shot = new URLSearchParams(globalThis.location.search).get('shot') || '';
  if (app.flags.demo && shot.startsWith('vn')) {
    import('../vn-shot.js').then((mod) => mod.runShot(shot, { app, project, open, jump, openScript, openBacklog })).catch((err) => app.showError(err));
  }

  return () => {
    alive = false;
    stopAuto();
    for (const d of disposers.splice(0)) { try { d(); } catch { /* already gone */ } }
    amb.stop();
    clear(el);
  };
}

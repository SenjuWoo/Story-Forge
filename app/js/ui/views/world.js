// World: the living simulation (SPEC 7.6). The story's characters live in the codex places in
// real time: a map of places with characters as tokens, a clock bar (play, step, speed, mode, call
// cap), a live event feed, a character inspector and place panel, god tools (world event, surprise,
// skip ahead, reset), novelise a stretch of time into the manuscript, and "step into them" (Play).
// The engine (core/sim.js) does all the thinking; this view only drives and draws it.

import {
  h, clear, signal, Button, IconButton, Segmented, Select, TextInput, Toggle, Field, Meter, Tabs, Spinner,
  shortcut, confirmDialog, promptDialog, toast, icon
} from '../kit.js';
import { createSim, tickSim, simTime, possess, SimPaused } from '../../core/sim.js';
import { SIM_DEFAULTS, STARTERS } from '../../data/index.js';
import { illustratedStarter } from '../starter-art.js';
import { LivingFrame } from '../media.js';
import { formatRoute } from '../router.js';
import { SPEEDS, initials, hueFor } from '../world-model.js';
import { createRunner } from '../world-runner.js';
import { createWorldMap } from '../world-map.js';
import { createFeed } from '../world-feed.js';
import { createInspector, createPlacePanel } from '../world-inspector.js';
import {
  openWorldEvent, surprise, skipMenu, whyDialog, needDialog, whisper, giveGoal, moveMenu, statsPopover, openNovelise
} from '../world-tools.js';

const charsOf = (p) => (p.codex || []).filter((e) => e && e.type === 'character' && e.enabled !== false);
const locsOf = (p) => (p.codex || []).filter((e) => e && e.type === 'location' && e.enabled !== false);
const PART_ICON = { night: 'moon', morning: 'sun', afternoon: 'sun', evening: 'flame', late: 'moon' };

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object, projectId?: string }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-world');
  const project = app.project.get();
  const getProject = () => app.project.peek() || project;
  const query = params.query || {};
  const search = new URLSearchParams(globalThis.location.search);
  const demo = !!(app.flags && app.flags.demo);

  // Demo-only: open another starter world for layout screenshots (?demo=1&starter=2).
  const starterIdx = demo ? Number(search.get('starter')) : NaN;
  if (Number.isInteger(starterIdx) && STARTERS[starterIdx] && project.starterId !== STARTERS[starterIdx].id) {
    const list = await app.listProjects();
    const found = list.find((x) => x.index && x.index.starterId === STARTERS[starterIdx].id);
    const target = found ? found.id : (await app.addProject(await illustratedStarter(app, STARTERS[starterIdx]))).id;
    app.navigate(formatRoute('world', target, { query }), { replace: true });
    return () => {};
  }

  const root = h('section.world', { tabindex: '-1' });
  el.appendChild(root);
  const disposers = [];
  const tick = signal(0);
  const tab = signal('feed');
  const countdown = signal(0);
  let parts = null; // the live world UI once the sim exists

  const refresh = (events, { quiet = false } = {}) => {
    if (quiet || !parts) return;
    tick.set(tick.peek() + 1);
    parts.map.update();
    parts.feed.sync();
    if (parts.inspector.charId) parts.inspector.refresh();
    if (parts.place.locId) parts.place.refresh();
  };
  const runner = createRunner(app, { getProject, onTick: refresh, onChange: () => tick.set(tick.peek() + 1) });
  const v = { app, getProject, runner, refresh: () => refresh(), root };

  // ---------- actions ----------
  const inspect = (charId) => {
    if (!parts) return;
    parts.inspector.show(charId);
    parts.map.select({ agent: charId });
    tab.set('agent');
    parts.openSheet();
  };
  const showPlace = (locId) => {
    if (!parts) return;
    parts.place.show(locId);
    parts.map.select({ place: locId });
    parts.map.reveal(locId);
    tab.set('place');
    parts.openSheet();
  };
  const watchPlace = (locId) => {
    const sim = getProject().sim;
    if (!sim) return;
    sim.settings.focusLocationId = sim.settings.focusLocationId === locId ? null : locId;
    app.saveProject();
    refresh();
  };
  const stepInto = async (charId) => {
    const p = getProject();
    await runner.pause();
    let session;
    try {
      session = await runner.lock(() => possess(p, charId));
    } catch (err) {
      app.showError(err);
      return;
    }
    if (!p.play || !Array.isArray(p.play.sessions)) p.play = { sessions: [], activeSessionId: null };
    if (!p.play.sessions.includes(session)) p.play.sessions.push(session);
    p.play.activeSessionId = session.id;
    await app.saveProject({ now: true });
    app.navigate(formatRoute('play', p.id, { query: { session: session.id } }));
  };
  const raiseCap = async () => {
    const sim = getProject().sim;
    if (!sim) return;
    const raw = await promptDialog({ title: 'Raise the call cap', label: 'Model calls allowed', value: String(Math.max(sim.settings.callCap, sim.stats.llmCalls) + 100), confirmLabel: 'Raise', hint: `${sim.stats.llmCalls} used so far.` });
    if (raw === null) return;
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n <= sim.stats.llmCalls) { toast(`Pick a number above ${sim.stats.llmCalls}.`, { tone: 'warn' }); return; }
    sim.settings.callCap = n;
    app.saveProject();
    runner.clearNotice();
  };
  const setMode = (mode) => {
    const sim = getProject().sim;
    if (!sim || sim.settings.mode === mode) return;
    sim.settings.mode = mode;
    app.saveProject();
    if (mode === 'rules' && runner.notice.peek()) runner.clearNotice();
    tick.set(tick.peek() + 1);
  };
  const reset = async () => {
    if (!getProject().sim) return;
    const ok = await confirmDialog({ title: 'Reset the living world?', body: 'Everyone forgets everything that happened, and the clock goes back. Your codex, manuscript and play sessions stay.', confirmLabel: 'Reset', danger: true });
    if (!ok) return;
    await runner.pause();
    await runner.lock(() => { getProject().sim = null; });
    runner.clearNotice();
    await app.saveProject();
    render();
  };

  // ---------- start screen ----------
  const renderStart = () => {
    const p = getProject();
    const chars = charsOf(p);
    const locs = locsOf(p);
    const ready = chars.length >= 2 && locs.length >= 1;
    const mode = signal('llm');
    let seed = 1 + (Math.abs(Array.from(p.id).reduce((s, c) => s * 31 + c.charCodeAt(0), 7)) % 9999);
    let minutes = SIM_DEFAULTS.tickMinutes;
    let cap = SIM_DEFAULTS.callCap;
    const frames = [];
    const castCard = (c) => {
      const frame = c.imageAssetId ? LivingFrame(app, { assetId: c.imageAssetId, living: false, interactive: false, label: c.name }) : null;
      if (frame) frames.push(frame);
      const home = locs.find((l) => l.id === (c.fields && c.fields.homeId));
      return h('li.world-cast', null,
        h('span.world-cast-face', { style: { '--hue': String(hueFor(c.id)) } }, h('span', null, initials(c.name)), frame ? frame.el : null),
        h('span.world-cast-name', null, c.name),
        h('span.world-cast-role', null, [c.fields && (c.fields.occupation || c.fields.role), home ? `lives at ${home.name}` : ''].filter(Boolean).join(' · ') || ' '));
    };
    const modeCard = (id, title, text, iconName) => h('button.world-mode-card', {
      type: 'button', 'aria-pressed': () => String(mode.get() === id), onClick: () => mode.set(id)
    }, h('span.world-mode-icon', null, icon(iconName, { size: 18 })), h('strong', null, title), h('span', null, text));
    const begin = async () => {
      const q = getProject();
      q.sim = createSim(q, { seed, mode: mode.peek() });
      q.sim.tickMinutes = Math.max(5, Math.min(240, Math.floor(minutes) || SIM_DEFAULTS.tickMinutes));
      q.sim.settings.callCap = Math.max(1, Math.floor(cap) || SIM_DEFAULTS.callCap);
      await app.saveProject();
      render();
    };
    const screen = h('div.world-start', null,
      h('header.world-start-hero', null,
        h('p.world-kicker', null, 'Living world'),
        h('h1.world-start-title', null, 'Let them live ', h('em', null, 'without you'), '.'),
        h('p.world-start-lede', null, 'Your characters move between the places in your codex on their own clock: they work, eat, sleep, talk, want, fall out and remember.'),
        h('p.world-start-lede', null, 'Watch it happen, play god, step into one of them, or have a stretch of time written up as prose.')),
      h('section.world-start-sec', null,
        h('h2.world-start-h', null, 'Who will live here', h('span.world-faint', null, ` ${chars.length} characters · ${locs.length} places`)),
        chars.length ? h('ul.world-cast-list', null, chars.map(castCard)) : null,
        locs.length ? h('p.world-start-places', null, locs.map((l) => l.name).join(' · ')) : null,
        ready ? null : h('div.world-start-need', null,
          icon('warn', { size: 16 }),
          h('span', null, `A living world needs at least 2 characters and 1 place. ${chars.length < 2 ? `Add ${2 - chars.length} more character${2 - chars.length > 1 ? 's' : ''}` : ''}${chars.length < 2 && !locs.length ? ' and ' : ''}${!locs.length ? 'add a place' : ''}.`),
          chars.length < 2 ? h('a.world-start-link', { href: formatRoute('codex', p.id, { query: { new: 'character' } }) }, 'New character') : null,
          !locs.length ? h('a.world-start-link', { href: formatRoute('codex', p.id, { query: { new: 'location' } }) }, 'New place') : null)),
      h('section.world-start-sec', null,
        h('h2.world-start-h', null, 'How should it think'),
        h('div.world-modes', null,
          modeCard('llm', 'Model-directed', 'Richer: your writing model decides what everyone does and says. About one call per tick, capped.', 'sparkles'),
          modeCard('rules', 'Rules only', 'Free and instant: needs, schedules and small talk, no model at all.', 'cpu')),
        h('div.world-start-opts', null,
          Field({ label: 'Seed', hint: 'Same seed, same world.' }, TextInput({ type: 'number', value: String(seed), size: 'sm', onInput: (x) => { seed = Number(x) || 1; } })),
          Field({ label: 'Minutes per tick' }, Select({ value: minutes, size: 'sm', options: [10, 15, 30, 60].map((n) => ({ value: n, label: `${n} min` })), onChange: (x) => { minutes = Number(x); } })),
          Field({ label: 'Model call cap', hint: 'The world pauses and asks when it is reached.' }, TextInput({ type: 'number', value: String(cap), size: 'sm', onInput: (x) => { cap = Number(x) || SIM_DEFAULTS.callCap; } })))),
      h('div.world-start-go', null,
        Button({ label: 'Bring the world to life', icon: 'play', variant: 'primary', size: 'lg', class: 'world-begin', disabled: !ready, onClick: begin })));
    root.appendChild(screen);
    return () => { for (const f of frames) f.destroy(); };
  };

  // ---------- the living world ----------
  const renderWorld = () => {
    const sim = () => getProject().sim;
    const mode = signal(sim().settings.mode);
    let god = null;
    const insets = () => {
      const g = god && god.isConnected ? god.getBoundingClientRect() : { width: 0, height: 0 };
      return root.clientWidth <= 720 || (map && map.el.clientWidth < 560)
        ? { left: g.width + 14, top: 10, right: 46, bottom: 10 }
        : { left: g.width + 30, top: 24, right: 58, bottom: 24 };
    };
    const map = createWorldMap(app, { getProject, onPlace: showPlace, onAgent: inspect, insets });
    const onWhy = (ev) => whyDialog(v, ev);
    const feed = createFeed(app, { getProject, onAgent: inspect, onPlace: showPlace, onWhy, onNoveliseFrom: (t) => openNovelise(v, { fromT: t }) });
    const inspector = createInspector(app, {
      getProject, onAgent: inspect, onPlace: showPlace, onWhy,
      actions: {
        whisper: (id) => whisper(v, id), move: (id, anchor) => moveMenu(v, id, anchor), need: (id, n) => needDialog(v, id, n),
        goal: (id) => giveGoal(v, id), possess: stepInto
      }
    });
    const place = createPlacePanel(app, {
      getProject, onAgent: inspect, onHappen: (id) => openWorldEvent(v, { locationId: id }), onWatch: watchPlace,
      onPainted: () => { map.rebuild(); place.refresh(); }
    });

    const now = () => (tick.get(), simTime(sim()));
    const playBtn = Button({
      label: () => (runner.playing.get() ? 'Pause' : 'Play'), icon: 'play', variant: 'primary', size: 'sm', class: 'world-play',
      title: 'Play or pause (Space)', onClick: () => { runner.toggle(); }
    });
    const stepBtn = Button({ label: 'Step', icon: 'skip', size: 'sm', class: 'world-step', title: 'One tick (.)', disabled: () => runner.busy.get() || !!runner.skipping.get(), onClick: () => runner.step() });
    const calls = Meter({ label: 'Model calls', tone: 'auto', value: 0, max: 1, format: (x) => `${Math.round(x)} / ${sim() ? sim().settings.callCap : 0}` });
    const clock = h('div.world-clock', null,
      h('div.world-time', { dataset: { part: () => now().part } },
        h('span.world-time-icon', { 'aria-hidden': 'true' }, () => icon(PART_ICON[now().part] || 'sun', { size: 16 })),
        h('span.world-time-label', { 'aria-live': 'off' }, () => now().label),
        h('span.world-dayline', { 'aria-hidden': 'true' }, h('span.world-dayline-fill', { style: { '--p': () => `${(now().minute / 1440) * 100}%` } }))),
      h('div.world-transport', null, playBtn, stepBtn,
        Segmented({ value: runner.speed, size: 'sm', ariaLabel: 'Speed', options: SPEEDS.map((s) => ({ value: s.id, label: s.label, title: `${Math.round(60000 / s.ms)} ticks a minute` })) })),
      h('div.world-modebox', null,
        Segmented({ value: mode, size: 'sm', ariaLabel: 'Who decides', class: 'world-mode', onChange: setMode, options: [{ value: 'llm', label: 'Model', icon: 'sparkles', title: 'The writing model directs (about one call per tick)' }, { value: 'rules', label: 'Rules', icon: 'cpu', title: 'Rules only: free and instant' }] })),
      h('div.world-calls', null, calls,
        IconButton({ icon: 'plus', title: 'Raise the call cap', size: 'sm', tipPos: 'left', class: 'world-raise', onClick: raiseCap }),
        IconButton({ icon: 'info', title: 'World stats', size: 'sm', tipPos: 'left', class: 'world-stats-btn', onClick: (e) => statsPopover(v, e.currentTarget) })));
    const syncClock = () => {
      const s = sim();
      if (!s) return;
      calls.setValue(s.stats.llmCalls, s.settings.callCap);
      if (mode.peek() !== s.settings.mode) mode.set(s.settings.mode);
    };

    const notice = () => {
      const n = runner.notice.get();
      tick.get();
      if (!n) return null;
      const s = sim();
      if (n.code === 'call_cap') {
        return h('div.world-notice', { role: 'status', dataset: { code: 'call_cap' } }, icon('warn', { size: 16 }),
          h('span.world-notice-text', null, h('strong', null, 'The world paused at its call cap. '), `It has made ${s ? s.stats.llmCalls : 0} of ${s ? s.settings.callCap : 0} allowed model calls.`),
          Button({ label: 'Raise the cap', size: 'sm', variant: 'primary', class: 'world-notice-raise', onClick: raiseCap }),
          Button({ label: 'Switch to rules', size: 'sm', class: 'world-notice-rules', onClick: () => setMode('rules') }),
          IconButton({ icon: 'x', title: 'Dismiss', size: 'sm', tipPos: 'left', onClick: () => runner.clearNotice() }));
      }
      return h('div.world-notice', { role: 'status', dataset: { code: 'rate_limit' } }, icon('clock', { size: 16 }),
        h('span.world-notice-text', null, h('strong', null, 'The model asked for a break. '),
          () => (runner.autoResume.get() ? `Resuming in ${countdown.get()} s.` : `It can take requests again in ${countdown.get()} s.`), ' The last tick was rolled back; nothing is lost.'),
        Field({ label: 'Auto-resume', inline: true }, Toggle({ checked: runner.autoResume.peek(), onChange: (on) => runner.setAutoResume(on) })),
        Button({ label: 'Resume now', size: 'sm', onClick: () => { runner.clearNotice(); runner.play(); } }),
        Button({ label: 'Switch to rules', size: 'sm', class: 'world-notice-rules', onClick: () => { setMode('rules'); runner.play(); } }));
    };
    const cd = setInterval(() => {
      const n = runner.notice.peek();
      if (n && n.code === 'rate_limit') countdown.set(Math.max(0, Math.ceil((n.until - Date.now()) / 1000)));
    }, 500);

    const godBtn = (iconName, label, cls, fn, extra = {}) => Button({ label, icon: iconName, size: 'sm', variant: 'quiet', class: `world-god-btn ${cls}`, onClick: fn, ...extra });
    god = h('div.world-god', { role: 'toolbar', 'aria-label': 'God tools' },
      h('span.world-god-label', null, 'God tools'),
      godBtn('zap', 'World event', 'world-god-event', () => openWorldEvent(v)),
      godBtn('sparkles', 'Surprise', 'world-god-surprise', () => surprise(v), { title: 'The model invents something that happens now (one call)' }),
      godBtn('skip', 'Skip ahead', 'world-god-skip', (e) => skipMenu(v, e.currentTarget), { disabled: () => !!runner.skipping.get() }),
      godBtn('feather', 'Novelise', 'world-god-novel', () => openNovelise(v)),
      godBtn('trash', 'Reset', 'world-god-reset', reset));
    const skipBar = () => {
      const s = runner.skipping.get();
      if (!s) return null;
      return h('div.world-skip', { role: 'status' }, Spinner({ size: 14, label: s.label }), h('span', null, `${s.label}: ${s.done} of ${s.total} ticks`),
        h('span.world-skip-track', null, h('span.world-skip-fill', { style: { '--p': `${(s.done / s.total) * 100}%` } })),
        Button({ label: 'Stop', size: 'sm', icon: 'stop', onClick: () => runner.stopSkip() }));
    };

    const tabs = Tabs({ tabs: [{ id: 'feed', label: 'Feed', icon: 'list' }, { id: 'agent', label: 'Character', icon: 'user' }, { id: 'place', label: 'Place', icon: 'map' }], active: tab, prefix: 'world', size: 'sm', ariaLabel: 'World panels' });
    const panel = (id, node) => h('div.world-panel-body', { role: 'tabpanel', id: tabs.panelId(id), 'aria-labelledby': tabs.tabId(id), hidden: () => tab.get() !== id }, node);
    const sheetOpen = signal(false);
    const side = h('aside.world-side', { class: () => ({ 'is-open': sheetOpen.get() }) },
      h('div.world-side-head', null, tabs,
        IconButton({ icon: 'chevron-up', title: 'Expand or collapse the panel', size: 'sm', class: 'world-sheet-toggle', tipPos: 'left', onClick: () => sheetOpen.set(!sheetOpen.peek()) })),
      panel('feed', feed.el), panel('agent', inspector.el), panel('place', place.el));

    const tint = h('div.world-main', { dataset: { part: () => now().part } }, map.el, god, skipBar);
    const layout = h('div.world-live', null, clock, notice, h('div.world-body', null, tint, side));
    root.appendChild(layout);
    const offSync = tick.subscribe(syncClock);
    syncClock();
    map.rebuild();
    parts = {
      map, feed, inspector, place,
      openSheet: () => { if (globalThis.matchMedia && globalThis.matchMedia('(max-width: 720px)').matches) sheetOpen.set(true); }
    };
    return () => { clearInterval(cd); offSync(); map.destroy(); inspector.destroy(); place.destroy(); parts = null; };
  };

  let teardown = null;
  function render() {
    if (teardown) teardown();
    clear(root);
    teardown = getProject().sim ? renderWorld() : renderStart();
  }
  render();

  // ---------- commands, keys, lifecycle ----------
  const hasSim = () => !!getProject().sim;
  disposers.push(
    app.commands.register({ id: 'world.play', title: 'World: play or pause', hint: 'World', icon: 'play', when: hasSim, run: () => runner.toggle() }),
    app.commands.register({ id: 'world.step', title: 'World: step one tick', hint: 'World', icon: 'skip', when: hasSim, run: () => runner.step() }),
    app.commands.register({ id: 'world.event', title: 'World: something happens', hint: 'World', icon: 'zap', when: hasSim, run: () => openWorldEvent(v) }),
    app.commands.register({ id: 'world.novelise', title: 'World: novelise into the manuscript', hint: 'World', icon: 'feather', when: hasSim, run: () => openNovelise(v) }),
    app.commands.register({ id: 'world.reset', title: 'World: reset the simulation', hint: 'World', icon: 'trash', when: hasSim, run: reset }),
    shortcut('space', (e) => {
      const t = e.target;
      if (t && t !== root && t.closest && t.closest('button, a, [role="tab"], [role="radio"], [role="switch"]')) return false;
      if (!hasSim()) return false;
      runner.toggle();
      return true;
    }, { scope: root }),
    shortcut('.', () => { if (!hasSim()) return false; runner.step(); return true; }, { scope: root })
  );
  const onVis = () => { if (globalThis.document.hidden) runner.pause(); };
  globalThis.document.addEventListener('visibilitychange', onVis);

  if (query.agent && parts && getProject().sim && getProject().sim.agents[query.agent]) inspect(String(query.agent));
  if (demo && search.get('shot')) await runShot(search.get('shot'));

  async function runShot(shot) {
    const p = getProject();
    if (shot === 'start') return;
    if (!p.sim) {
      p.sim = createSim(p, { seed: 1, mode: 'rules' });
      const target = shot === 'night' ? 23 * 60 : null;
      // map/place/inspector: late afternoon of day 1; busy: day 2 evening; night: 23:00.
      const n = target ? Math.ceil((target - p.sim.clock.minute) / p.sim.tickMinutes) : shot === 'busy' ? 70 : 19;
      for (let i = 0; i < n; i++) await tickSim(null, p);
      p.sim.stats.rulesTicks = n;
      render();
    }
    const firstChar = charsOf(p).find((c) => p.sim.agents[c.id]);
    const busiest = locsOf(p).map((l) => ({ l, n: Object.values(p.sim.agents).filter((a) => a.locationId === l.id).length })).sort((a, b) => b.n - a.n)[0];
    if (shot === 'inspector' && firstChar) inspect(firstChar.id);
    if (shot === 'place' && busiest) showPlace(busiest.l.id);
    if (shot === 'god') openWorldEvent(v, { locationId: busiest ? busiest.l.id : null });
    if (shot === 'cap') {
      p.sim.settings.mode = 'llm';
      p.sim.settings.callCap = p.sim.stats.llmCalls;
      refresh();
      await runner.step();
    }
    if (shot === 'rate') runner.showPause(new SimPaused('rate_limit', 'Rate limited', { retryAfter: 45 }));
    if (shot === 'novel') {
      openNovelise(v);
      setTimeout(() => globalThis.document.querySelector('.world-novel-go')?.click(), 50);
    }
  }

  return async () => {
    globalThis.document.removeEventListener('visibilitychange', onVis);
    for (const d of disposers) d();
    await runner.destroy();
    if (teardown) teardown();
    clear(el);
  };
}

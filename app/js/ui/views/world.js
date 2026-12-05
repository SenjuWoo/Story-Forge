// World: the living simulation (SPEC 7.6, 6.18). The story's characters live in the codex places in
// real time: a map of places with characters as tokens (nested places zoom, with a breadcrumb), a
// clock bar (play, step, speed, mode, call cap, your role, the world switcher), a live event feed,
// a character inspector and place panel, society (factions and crowds), the timeline (checkpoints
// and rewind), the player's turn in "Live in it", god tools (world event, surprise, powers, skip
// ahead, reset), novelise a stretch of time into the manuscript, and "step into them" (Play).
// A world has a scale (house, town, company, city, country, world) picked on the start screen. In
// the role "lead" (0.4.0) you govern by orders from the leader panel (ui/world-lead.js).
// The engine (core/sim*.js) does all the thinking; this view only drives and draws it.

import {
  h, clear, signal, Button, IconButton, Segmented, Select, TextInput, Toggle, Field, Meter, Tabs, Spinner,
  shortcut, confirmDialog, promptDialog, toast, icon
} from '../kit.js';
import { createSim, tickSim, simTime, possess, SimPaused, scaleOf, leadTitle } from '../../core/sim.js';
import { createWorld, switchWorld, listWorlds } from '../../core/sim-worlds.js';
import { fillWorld } from '../world-fill.js';
import { scaleChoices, setFocus } from '../../core/sim-view.js';
import { SIM_DEFAULTS, STARTERS, SCALES } from '../../data/index.js';
import { ScalePicker, RoleSwitch, WorldSwitcher, changeRole } from '../world-modes.js';
import { createSocietyPanel, createTimelinePanel, createPlayerPanel } from '../world-panels.js';
import { godMenu } from '../world-god.js';
import { createLeadPanel } from '../world-lead.js';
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
  const starterIdx = demo && search.has('starter') && search.get('starter') !== '' ? Number(search.get('starter')) : NaN;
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
    parts.panels();
  };
  const runner = createRunner(app, { getProject, onTick: refresh, onChange: () => tick.set(tick.peek() + 1) });
  const v = { app, getProject, runner, refresh: () => refresh(), root, render: () => render() };
  v.changeRole = (role, anchor, opts) => changeRole(v, role, anchor, opts);
  v.onRole = () => refresh();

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
  const zoom = async (placeId) => {
    const p = getProject();
    if (!p.sim) return;
    await runner.lock(() => setFocus(p, placeId));
    app.saveProject();
    refresh();
  };
  // Tools that change the world work in "Play god" only; elsewhere they say so instead of failing.
  const isGod = () => !!getProject().sim && getProject().sim.role === 'god';
  const godGate = (fn) => (...args) => {
    if (isGod()) return fn(...args);
    toast('That changes the world. Switch to "Play god" first.', { tone: 'warn' });
    return null;
  };
  const reset = async () => {
    if (!getProject().sim || !isGod()) return;
    const ok = await confirmDialog({ title: 'Reset this world?', body: 'Everyone in it forgets everything that happened, and the clock goes back. Your codex, manuscript, play sessions and other worlds stay.', confirmLabel: 'Reset', danger: true });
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
    // A starter may suggest a scale (a house share, a kingdom); everything else starts as a town.
    const starter = STARTERS.find((s) => s.id === p.starterId);
    const scales = scaleChoices();
    const scale = signal(starter && scales.some((s) => s.id === starter.scale) ? starter.scale : SIM_DEFAULTS.scale);
    const tickDefault = (id) => (id === SIM_DEFAULTS.scale ? SIM_DEFAULTS.tickMinutes : (scales.find((s) => s.id === id) || scales[1]).tickDefault);
    let minutes = tickDefault(scale.peek());
    let cap = SIM_DEFAULTS.callCap;
    const tickOptions = (id) => (scales.find((s) => s.id === id) || scales[1]).ticks.map((t) => ({ value: t.value, label: t.label }));
    const parkedWorlds = listWorlds(p);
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
      // Too few people or places: forge them from the premise (or title) instead of an empty world.
      if (!(await fillWorld(app, q, scale.peek()))) { await app.saveProject(); render(); return; }
      // createWorld parks any world that is still active and names the new one.
      // A starter may also suggest your part (the company starts you as its CEO).
      createWorld(q, { seed, mode: mode.peek(), scale: scale.peek(), tickMinutes: Math.floor(minutes) || tickDefault(scale.peek()), ...(starter && starter.role ? { role: starter.role } : {}) });
      q.sim.settings.callCap = Math.max(1, Math.floor(cap) || SIM_DEFAULTS.callCap);
      await app.saveProject();
      render();
    };
    const openWorld = async (id) => {
      const q = getProject();
      await runner.lock(() => switchWorld(q, id));
      await app.saveProject();
      render();
    };
    const minutesSel = Select({ value: minutes, size: 'sm', options: tickOptions(scale.peek()), onChange: (x) => { minutes = Number(x); } });
    const scaleHint = h('p.world-faint.world-scale-note');
    const describeScale = (id) => {
      const s = SCALES.find((x) => x.id === id);
      const bits = [];
      if (s && s.actors) bits.push('factions and crowds act');
      if (s && s.lod) bits.push('only the place in view runs people in detail');
      if (s && s.sleep === false) bits.push('no day and night: each turn covers whole days or more');
      scaleHint.textContent = bits.length ? `At this scale ${bits.join('; ')}.` : 'People live minute by minute: work, meals, sleep, talk.';
    };
    describeScale(scale.peek());
    const onScale = (id) => {
      minutes = tickDefault(id);
      minutesSel.setOptions(tickOptions(id));
      minutesSel.setValue(minutes);
      describeScale(id);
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
          h('span', null, `A living world needs at least 2 characters and 1 place; "Bring the world to life" forges them from the premise.  ${chars.length < 2 ? `Add ${2 - chars.length} more character${2 - chars.length > 1 ? 's' : ''}` : ''}${chars.length < 2 && !locs.length ? ' and ' : ''}${!locs.length ? 'add a place' : ''}.`),
          chars.length < 2 ? h('a.world-start-link', { href: formatRoute('codex', p.id, { query: { new: 'character' } }) }, 'New character') : null,
          !locs.length ? h('a.world-start-link', { href: formatRoute('codex', p.id, { query: { new: 'location' } }) }, 'New place') : null)),
      parkedWorlds.length ? h('section.world-start-sec.world-start-worlds', null,
        h('h2.world-start-h', null, 'Your worlds', h('span.world-faint', null, ` ${parkedWorlds.length}`)),
        h('ul.world-world-list', null, parkedWorlds.map((wd) => h('li.world-world', null,
          h('span.world-world-name', null, wd.name),
          h('span.world-faint', null, `${(SCALES.find((s) => s.id === wd.scale) || { name: wd.scale }).name} · day ${wd.day} · ${wd.people} alive`),
          Button({ label: 'Open', icon: 'play', size: 'sm', class: 'world-open', onClick: () => openWorld(wd.id) }))))) : null,
      h('section.world-start-sec', null,
        h('h2.world-start-h', null, 'How big is it'),
        ScalePicker({ value: scale, onChange: onScale }),
        scaleHint),
      h('section.world-start-sec', null,
        h('h2.world-start-h', null, 'How should it think'),
        h('div.world-modes', null,
          modeCard('llm', 'Model-directed', 'Richer: your writing model decides what everyone does and says. About one call per tick, capped.', 'sparkles'),
          modeCard('rules', 'Rules only', 'Free and instant: needs, schedules and small talk, no model at all.', 'cpu')),
        h('div.world-start-opts', null,
          Field({ label: 'Seed', hint: 'Same seed, same world.' }, TextInput({ type: 'number', value: String(seed), size: 'sm', onInput: (x) => { seed = Number(x) || 1; } })),
          Field({ label: 'Time per tick' }, minutesSel),
          Field({ label: 'Model call cap', hint: 'The world pauses and asks when it is reached.' }, TextInput({ type: 'number', value: String(cap), size: 'sm', onInput: (x) => { cap = Number(x) || SIM_DEFAULTS.callCap; } })))),
      h('div.world-start-go', null,
        Button({ label: 'Bring the world to life', icon: 'play', variant: 'primary', size: 'lg', class: 'world-begin', onClick: begin })));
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
      // Room under the breadcrumb of a nested world.
      const crumbs = map && map.el.querySelector('.world-crumbs:not([hidden])') ? 36 : 0;
      return root.clientWidth <= 720 || (map && map.el.clientWidth < 560)
        ? { left: g.width + 14, top: 10 + crumbs, right: 46, bottom: 10 }
        : { left: g.width + 30, top: 24 + crumbs, right: 58, bottom: 24 };
    };
    const map = createWorldMap(app, { getProject, onPlace: showPlace, onAgent: inspect, onZoom: zoom, insets });
    const role = signal(sim().role || 'god');
    const society = createSocietyPanel(app, { getProject });
    const timeline = createTimelinePanel(v);
    const player = createPlayerPanel(v);
    const lead = createLeadPanel(v);
    const title = leadTitle(sim().scale);
    const roleSwitch = RoleSwitch(v);
    const worlds = WorldSwitcher(v);
    // Factions and crowds have a tab at city scale and up, or wherever factions already act.
    const showSociety = !!scaleOf(sim()).actors || Object.keys(sim().factions || {}).length > 0;
    const onWhy = (ev) => whyDialog(v, ev);
    const feed = createFeed(app, { getProject, onAgent: inspect, onPlace: showPlace, onWhy, onNoveliseFrom: (t) => openNovelise(v, { fromT: t }) });
    const inspector = createInspector(app, {
      getProject, onAgent: inspect, onPlace: showPlace, onWhy,
      actions: {
        whisper: godGate((id) => whisper(v, id)), move: godGate((id, anchor) => moveMenu(v, id, anchor)), need: godGate((id, n) => needDialog(v, id, n)),
        goal: godGate((id) => giveGoal(v, id)), possess: stepInto
      }
    });
    const place = createPlacePanel(app, {
      getProject, onAgent: inspect, onHappen: godGate((id) => openWorldEvent(v, { locationId: id })), onWatch: watchPlace,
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
      h('div.world-rolebox', null, roleSwitch, worlds),
      h('div.world-calls', null, calls,
        IconButton({ icon: 'plus', title: 'Raise the call cap', size: 'sm', tipPos: 'left', class: 'world-raise', onClick: raiseCap }),
        IconButton({ icon: 'info', title: 'World stats', size: 'sm', tipPos: 'left', class: 'world-stats-btn', onClick: (e) => statsPopover(v, e.currentTarget) })));
    const syncClock = () => {
      const s = sim();
      if (!s) return;
      calls.setValue(s.stats.llmCalls, s.settings.callCap);
      if (mode.peek() !== s.settings.mode) mode.set(s.settings.mode);
      if (role.peek() !== s.role) role.set(s.role);
      roleSwitch.sync();
      worlds.sync();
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

    const roleWatchers = [];
    const godBtn = (iconName, label, cls, fn, { hidden, ...extra } = {}) => {
      const b = Button({ label, icon: iconName, size: 'sm', variant: 'quiet', class: `world-god-btn ${cls}`, onClick: fn, ...extra });
      if (hidden) {
        b.hidden = hidden();
        roleWatchers.push(role.subscribe(() => { b.hidden = hidden(); }));
      }
      return b;
    };
    // God tools change the world: only in "Play god". Novelise reads it, so it stays in every role.
    const godOnly = () => role.get() !== 'god';
    god = h('div.world-god', { role: 'toolbar', 'aria-label': 'God tools', dataset: { role: () => role.get() } },
      h('span.world-god-label', null, () => (role.get() === 'god' ? 'God tools' : role.get() === 'live' ? 'Living it' : role.get() === 'lead' ? title : 'Watching')),
      godBtn('zap', 'World event', 'world-god-event', () => openWorldEvent(v), { hidden: godOnly }),
      godBtn('sparkles', 'Surprise', 'world-god-surprise', () => surprise(v), { title: 'The model invents something that happens now (one call)', hidden: godOnly }),
      godBtn('wand', 'Powers', 'world-god-more', (e) => godMenu(v, e.currentTarget), { title: 'Weather, blessings, plague, war, love, death, newcomers, forks', hidden: godOnly }),
      // The leader may let time pass too (orders take days to land); the other powers stay divine.
      godBtn('skip', 'Skip ahead', 'world-god-skip', (e) => skipMenu(v, e.currentTarget), { disabled: () => !!runner.skipping.get(), hidden: () => godOnly() && role.get() !== 'lead' }),
      godBtn('feather', 'Novelise', 'world-god-novel', () => openNovelise(v)),
      godBtn('trash', 'Reset', 'world-god-reset', reset, { hidden: godOnly }));
    const skipBar = () => {
      const s = runner.skipping.get();
      if (!s) return null;
      return h('div.world-skip', { role: 'status' }, Spinner({ size: 14, label: s.label }), h('span', null, `${s.label}: ${s.done} of ${s.total} ticks`),
        h('span.world-skip-track', null, h('span.world-skip-fill', { style: { '--p': `${(s.done / s.total) * 100}%` } })),
        Button({ label: 'Stop', size: 'sm', icon: 'stop', onClick: () => runner.stopSkip() }));
    };

    const tabList = [
      { id: 'feed', label: 'Feed', icon: 'list' }, { id: 'agent', label: showSociety ? 'Person' : 'Character', icon: 'user' }, { id: 'place', label: 'Place', icon: 'map' },
      ...(showSociety ? [{ id: 'society', label: 'Society', icon: 'swords' }] : []),
      { id: 'time', label: 'Time', icon: 'clock' }, { id: 'you', label: 'You', icon: 'eye' }, { id: 'lead', label: title, icon: 'star' }
    ];
    if (!tabList.some((t) => t.id === tab.peek())) tab.set('feed');
    const tabs = Tabs({ tabs: tabList, active: tab, prefix: 'world', size: 'sm', ariaLabel: 'World panels', class: 'world-tabs' });
    const panel = (id, node) => h('div.world-panel-body', { role: 'tabpanel', id: tabs.panelId(id), 'aria-labelledby': tabs.tabId(id), hidden: () => tab.get() !== id }, node);
    const sheetOpen = signal(false);
    const side = h('aside.world-side', { class: () => ({ 'is-open': sheetOpen.get() }) },
      h('div.world-side-head', null, tabs,
        IconButton({ icon: 'chevron-up', title: 'Expand or collapse the panel', size: 'sm', class: 'world-sheet-toggle', tipPos: 'left', onClick: () => sheetOpen.set(!sheetOpen.peek()) })),
      panel('feed', feed.el), panel('agent', inspector.el), panel('place', place.el),
      showSociety ? panel('society', society.el) : null, panel('time', timeline.el), panel('you', player.el), panel('lead', lead.el));
    // The 0.3.0 panels redraw from the engine when they are on screen (and once when opened).
    const panels = () => {
      const t = tab.peek();
      if (t === 'society' && showSociety) society.refresh();
      else if (t === 'time') timeline.refresh();
      else if (t === 'you') player.refresh();
      else if (t === 'lead') lead.refresh();
    };
    const offTab = tab.subscribe(panels);
    // Switching into "Live in it" (or taking charge) opens your panel; leaving it goes back to the feed.
    roleWatchers.push(role.subscribe(() => {
      if (role.peek() === 'live' && tab.peek() !== 'you') tab.set('you');
      else if (role.peek() === 'lead' && tab.peek() !== 'lead') tab.set('lead');
      else if (role.peek() !== 'live' && tab.peek() === 'you') tab.set('feed');
      else if (role.peek() !== 'lead' && tab.peek() === 'lead') tab.set('feed');
      panels();
    }));

    const tint = h('div.world-main', { dataset: { part: () => now().part } }, map.el, god, skipBar);
    const layout = h('div.world-live', null, clock, notice, h('div.world-body', null, tint, side));
    root.appendChild(layout);
    const offSync = tick.subscribe(syncClock);
    syncClock();
    map.rebuild();
    parts = {
      map, feed, inspector, place, panels,
      openSheet: () => { if (globalThis.matchMedia && globalThis.matchMedia('(max-width: 720px)').matches) sheetOpen.set(true); }
    };
    if (role.peek() === 'live') tab.set('you');
    else if (role.peek() === 'lead') tab.set('lead');
    panels();
    return () => {
      clearInterval(cd); offSync(); offTab(); for (const off of roleWatchers) off();
      map.destroy(); inspector.destroy(); place.destroy(); parts = null;
    };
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
    app.commands.register({ id: 'world.event', title: 'World: something happens', hint: 'World', icon: 'zap', when: isGod, run: () => openWorldEvent(v) }),
    app.commands.register({ id: 'world.novelise', title: 'World: novelise into the manuscript', hint: 'World', icon: 'feather', when: hasSim, run: () => openNovelise(v) }),
    app.commands.register({ id: 'world.reset', title: 'World: reset the simulation', hint: 'World', icon: 'trash', when: isGod, run: reset }),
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
      const st = STARTERS.find((s) => s.id === p.starterId);
      p.sim = createSim(p, { seed: 1, mode: 'rules', scale: st && st.scale, role: st && st.role });
      const target = shot === 'night' ? 23 * 60 : null;
      // map/place/inspector: late afternoon of day 1; busy: day 2 evening; night: 23:00.
      // lead: the company at work, a few hours into day 1.
      const n = target ? Math.ceil((target - p.sim.clock.minute) / p.sim.tickMinutes) : shot === 'busy' ? 70 : shot === 'lead' ? 3 : 19;
      for (let i = 0; i < n; i++) await tickSim(null, p);
      p.sim.stats.rulesTicks = n;
      render();
    }
    const firstChar = charsOf(p).find((c) => p.sim.agents[c.id]);
    const busiest = locsOf(p).map((l) => ({ l, n: Object.values(p.sim.agents).filter((a) => a.locationId === l.id).length })).sort((a, b) => b.n - a.n)[0];
    if (shot === 'inspector' && firstChar) inspect(firstChar.id);
    if (shot === 'place' && busiest) showPlace(busiest.l.id);
    if (shot === 'god') openWorldEvent(v, { locationId: busiest ? busiest.l.id : null });
    if (shot === 'lead') tab.set('lead');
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

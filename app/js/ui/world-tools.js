// World view: god tools and dialogs. World event, "surprise the world", skip ahead, the novelise
// drawer (preview first, then "Add to the manuscript" exactly once), the stats popover, the "why"
// explanation and the small per-character dialogs (whisper, goal, need, move).
//
// `v` is the view context: { app, getProject, runner, refresh(), root }.

import {
  h, clear, Modal, Drawer, Menu, Button, Select, Segmented, Slider, TextArea, Field, StreamText,
  promptDialog, toast, icon
} from './kit.js';
import { intervene, worldEvent, novelise, simTime } from '../core/sim.js';
import { timeSkip } from '../core/sim-god.js';
import { skipOptions } from '../core/sim-view.js';
import { newChapter } from '../core/schema.js';
import { NEEDS } from '../data/index.js';
import { formatRoute } from './router.js';
import { reasonsFor, noveliseRange, skipTicks, stampLabel, hourKey, hourLabel, slotLabel } from './world-model.js';

const LIVING_CHAPTER = 'Living World';

const locsOf = (p) => (p.codex || []).filter((e) => e.type === 'location' && e.enabled !== false);
const charsOf = (p) => (p.codex || []).filter((e) => e.type === 'character' && e.enabled !== false);
const nameOf = (p, id) => ((p.codex || []).find((e) => e.id === id) || {}).name || '';

/**
 * Apply an intervention under the runner lock, save, refresh. Resolves the event or null.
 * @param {object} v view context
 * @param {object} action see sim.js intervene()
 */
export async function applyIntervention(v, action) {
  try {
    const ev = await v.runner.lock(() => intervene(v.getProject(), action));
    v.app.saveProject();
    v.refresh();
    return ev;
  } catch (err) {
    v.app.showError(err);
    return null;
  }
}

/** World event dialog: free text and an optional place; or let the model decide (uses the text as a hint). */
export function openWorldEvent(v, { locationId = null } = {}) {
  const project = v.getProject();
  let text = '';
  let place = locationId || '';
  const area = TextArea({ rows: 3, autosize: true, placeholder: 'A storm rolls in. A stranger arrives with a letter. The lights go out.', onInput: (t) => { text = t; }, class: 'world-event-text' });
  const sel = Select({ value: place, options: [{ value: '', label: 'Everywhere' }, ...locsOf(project).map((l) => ({ value: l.id, label: l.name }))], onChange: (x) => { place = x; } });
  return Modal({
    title: 'Something happens',
    icon: 'zap',
    class: 'world-event-dialog',
    body: h('div.world-form', null,
      Field({ label: 'What happens', hint: 'Everyone awake there notices and remembers it.' }, area),
      Field({ label: 'Where' }, sel)),
    actions: [
      { label: 'Let the model decide', icon: 'sparkles', onClick: () => { surprise(v, { hint: text }); } },
      {
        label: 'Make it happen', icon: 'zap', variant: 'primary',
        onClick: async () => {
          if (!text.trim()) { toast('Describe what happens first.', { tone: 'warn' }); return false; }
          const ev = await applyIntervention(v, { type: 'event', text, locationId: place || null });
          return ev ? undefined : false;
        }
      }
    ],
    initialFocus: area
  });
}

/** One model call: the world surprises everyone (optional hint). */
export async function surprise(v, { hint = '' } = {}) {
  const { app } = v;
  const project = v.getProject();
  if (!project.sim) return null;
  const ev = await app.task('Something stirs in the world', (signal) => v.runner.lock(() => worldEvent(app.ctx, project, { hint, signal })), { retry: false })
    .catch(() => null);
  if (!ev) return ev;
  app.saveProject();
  v.refresh();
  return ev;
}

/**
 * Skip-ahead menu at the world's scale. Short spans (an hour, until morning, a day) run as fast
 * rules ticks with progress; longer ones (a week up to ten years) are a time skip that saves a
 * checkpoint first and ends with a summary line in the feed.
 */
export function skipMenu(v, anchor) {
  const sim = v.getProject().sim;
  if (!sim) return null;
  const ICONS = { hour: 'clock', morning: 'sun', day: 'skip' };
  const TASK = { hour: 'Skipping an hour', morning: 'Skipping to the morning', day: 'Skipping a day', week: 'Skipping a week', month: 'Skipping a month', season: 'Skipping a season', year: 'Skipping a year', decade: 'Skipping ten years' };
  const items = skipOptions(sim).map((o) => {
    const ticks = o.ticks === null ? skipTicks(o.id, sim) : o.ticks;
    const label = TASK[o.id] || `Skipping ${o.label.toLowerCase()}`;
    return {
      label: o.label, icon: ICONS[o.id] || 'skip', hint: `${ticks} tick${ticks === 1 ? '' : 's'}${o.fast ? '' : ' · summary'}`,
      onClick: () => (o.fast
        ? v.runner.skip(o.ticks === null ? skipTicks(o.id, v.getProject().sim) : o.ticks, label)
        : v.runner.act(label, (signal) => timeSkip(v.getProject(), { ticks, signal })))
    };
  });
  return Menu(anchor, items, { label: 'Skip ahead', minWidth: 240 });
}

/** "Why did they do that?" from the event's minute: the director's thought, the plan, the pressing need. */
export function whyDialog(v, ev) {
  const project = v.getProject();
  const agent = project.sim && project.sim.agents[ev.actorId];
  const name = nameOf(project, ev.actorId) || 'They';
  const r = reasonsFor(agent, ev);
  const rows = [];
  if (r.thoughts.length) rows.push(h('div.world-why-row', null, h('h4', null, 'What went through their head'), ...r.thoughts.map((t) => h('p.world-why-thought', null, t))));
  if (r.plan) rows.push(h('div.world-why-row', null, h('h4', null, 'Their day said'), h('p', null, `${slotLabel(r.plan)}: ${r.plan.activity || 'free time'}${r.plan.locationId ? ` at ${nameOf(project, r.plan.locationId)}` : ''}`)));
  if (r.pressing) rows.push(h('div.world-why-row', null, h('h4', null, 'What is pulling at them now'), h('p', null, `${r.pressing.name}: ${r.pressing.value} of 100`)));
  if (agent && agent.goal) rows.push(h('div.world-why-row', null, h('h4', null, 'Their goal'), h('p', null, agent.goal)));
  if (!r.thoughts.length) rows.push(h('p.world-faint', null, 'No thought was recorded with this moment: it was a routine step decided by the rules (needs, schedule, company), not by the model.'));
  return Modal({
    title: `Why? ${name}`,
    size: 'sm',
    class: 'world-why-dialog',
    body: h('div.world-why-body', null, h('p.world-why-ev', null, h('span.world-faint', null, `${stampLabel(ev.t)} · `), ev.text), ...rows),
    actions: [{ label: 'Close', autofocus: true }]
  });
}

/** Set one need with a slider. */
export function needDialog(v, charId, needId) {
  const project = v.getProject();
  const agent = project.sim && project.sim.agents[charId];
  const def = NEEDS.find((n) => n.id === needId);
  if (!agent || !def) return null;
  let value = Math.round(Number(agent.needs[needId]) || 0);
  const slider = Slider({ value, min: 0, max: 100, step: 1, ariaLabel: def.name, onChange: (x) => { value = x; }, format: (x) => String(Math.round(x)) });
  return Modal({
    title: `${nameOf(project, charId)}: ${def.name.toLowerCase()}`,
    size: 'sm',
    body: h('div.world-form', null, h('p.world-faint', null, def.good === 'low' ? 'Higher is more pressing.' : 'Lower is more pressing.'), slider),
    actions: [{ label: 'Cancel' }, { label: 'Set', variant: 'primary', onClick: () => applyIntervention(v, { type: 'need', charId, need: needId, value }) }]
  });
}

/** Plant a thought (memory, importance 8). */
export async function whisper(v, charId) {
  const name = nameOf(v.getProject(), charId);
  const text = await promptDialog({ title: `Whisper to ${name}`, label: 'The thought', multiline: true, placeholder: 'You could leave tonight and nobody would stop you.', confirmLabel: 'Whisper', hint: 'They will believe it is their own idea.' });
  if (!text || !text.trim()) return null;
  return applyIntervention(v, { type: 'whisper', charId, text });
}

/** Replace the current goal. */
export async function giveGoal(v, charId) {
  const project = v.getProject();
  const agent = project.sim && project.sim.agents[charId];
  const goal = await promptDialog({ title: `A new goal for ${nameOf(project, charId)}`, label: 'Goal', value: agent ? agent.goal : '', confirmLabel: 'Set the goal' });
  if (!goal || !goal.trim()) return null;
  return applyIntervention(v, { type: 'goal', charId, goal });
}

/** Menu of places to move someone to (wakes them). */
export function moveMenu(v, charId, anchor) {
  const project = v.getProject();
  const here = project.sim && project.sim.agents[charId] ? project.sim.agents[charId].locationId : null;
  return Menu(anchor, locsOf(project).map((l) => ({
    label: l.name, icon: 'map', checked: l.id === here, disabled: l.id === here,
    onClick: () => applyIntervention(v, { type: 'move', charId, locationId: l.id })
  })), { label: 'Move to', minWidth: 220 });
}

/** Compact stats popover anchored under `anchor`; closes on outside press or Esc. */
export function statsPopover(v, anchor) {
  const project = v.getProject();
  const sim = project.sim;
  if (!sim) return null;
  const existing = v.root.querySelector('.world-stats');
  if (existing) { existing.remove(); return null; }
  const time = simTime(sim);
  const mems = Object.values(sim.agents).reduce((s, a) => s + (a.memories || []).length, 0);
  const row = (k, val) => h('div.world-stats-row', null, h('dt', null, k), h('dd.mono', null, String(val)));
  const pop = h('div.world-stats', { role: 'dialog', 'aria-label': 'World stats', tabindex: '-1' },
    h('dl', null,
      row('Day', time.day),
      row('Ticks', sim.stats.ticks),
      row('Events kept', sim.log.length),
      row('Model calls', sim.stats.llmCalls),
      row('Call cap', sim.settings.callCap),
      row('Calls saved by rules', Number(sim.stats.rulesTicks) || 0),
      row('Memories', mems)));
  const r = anchor.getBoundingClientRect();
  const rr = v.root.getBoundingClientRect();
  pop.style.top = `${r.bottom - rr.top + 6}px`;
  pop.style.right = `${Math.max(8, rr.right - r.right)}px`;
  v.root.appendChild(pop);
  const close = () => { pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true); };
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => {
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', esc, true);
  }, 0);
  return { el: pop, close };
}

/**
 * The novelise drawer: pick a range, a focus and a length, stream a preview, then add it to the
 * manuscript once. The engine appends the block itself; the view takes it back out until "Add".
 * @param {object} v
 * @param {{ fromT?: number|null }} [opts]
 */
export function openNovelise(v, { fromT = null } = {}) {
  const { app } = v;
  const project = v.getProject();
  const sim = project.sim;
  if (!sim) return null;
  const nowT = simTime(sim).t;
  const lastT = Number.isFinite(sim.stats.novelisedToT) ? sim.stats.novelisedToT : null;
  let kind = fromT !== null ? 'custom' : lastT !== null ? 'since' : 'hour';
  let focusId = '';
  let words = 600;
  const hours = [...new Set(sim.log.map((e) => hourKey(e.t)))];
  let customFrom = fromT !== null ? fromT : (hours.length ? hours[0] * 60 : 0);
  let customTo = nowT;
  let pending = null;
  let pendingTo = nowT;
  let added = false;

  const st = StreamText({ typewriter: !!app.settings.ui.typewriter, className: 'read world-novel-text' });
  const status = h('p.world-novel-status', null, 'Pick a stretch of time, then write it.');
  const after = h('div.world-novel-after');
  const customRow = h('div.world-novel-custom', { hidden: kind !== 'custom' },
    Field({ label: 'From' }, Select({ value: customFrom, options: hours.map((k) => ({ value: k * 60, label: hourLabel(k) })), onChange: (x) => { customFrom = Number(x); } })),
    Field({ label: 'To' }, Select({ value: customTo, options: [{ value: nowT, label: 'Now' }, ...hours.slice().reverse().map((k) => ({ value: k * 60 + 59, label: `${hourLabel(k)} (end)` }))], onChange: (x) => { customTo = Number(x); } })));
  const range = Segmented({
    value: kind, size: 'sm', ariaLabel: 'Time range',
    options: [
      { value: 'hour', label: 'Last hour' },
      { value: 'today', label: 'Today' },
      { value: 'since', label: 'Since last time', disabled: lastT === null },
      { value: 'all', label: 'Latest' },
      { value: 'custom', label: 'Custom' }
    ],
    onChange: (x) => { kind = x; customRow.hidden = x !== 'custom'; }
  });
  const focus = Select({ value: '', options: [{ value: '', label: 'Everyone (omniscient)' }, ...charsOf(project).map((c) => ({ value: c.id, label: c.name }))], onChange: (x) => { focusId = x; } });
  const length = Select({ value: words, options: [300, 600, 1000, 1500].map((n) => ({ value: n, label: `About ${n} words` })), onChange: (x) => { words = Number(x); } });

  const addBtn = Button({
    label: 'Add to the manuscript', icon: 'plus', variant: 'primary', disabled: true, class: 'world-novel-add',
    onClick: () => {
      if (!pending || added) return;
      const p = v.getProject();
      if (!p.story || typeof p.story !== 'object') p.story = { outline: [], chapters: [], activeChapterId: null };
      if (!Array.isArray(p.story.chapters)) p.story.chapters = [];
      let chapter = p.story.chapters.find((c) => c && c.title === LIVING_CHAPTER);
      if (!chapter) { chapter = newChapter({ title: LIVING_CHAPTER }); p.story.chapters.push(chapter); }
      if (!chapter.blocks.includes(pending)) chapter.blocks.push(pending);
      if (p.sim) p.sim.stats.novelisedToT = pendingTo;
      added = true;
      pending = null;
      addBtn.setDisabled(true);
      addBtn.setLabel('Added');
      app.saveProject();
      status.textContent = `Added to the chapter "${LIVING_CHAPTER}".`;
      mountAfter(h('a.world-novel-write', { href: formatRoute('write', p.id) }, icon('pen', { size: 14 }), 'Open it in Write'));
    }
  });
  const mountAfter = (node) => { clear(after); after.appendChild(node); };

  const writeBtn = Button({
    label: 'Write it', icon: 'feather', class: 'world-novel-go',
    onClick: async () => {
      const p = v.getProject();
      if (!p.sim) return;
      const r = noveliseRange(kind, simTime(p.sim).t, { lastT, fromT: customFrom, toT: customTo });
      const hadChapter = !!(p.story && Array.isArray(p.story.chapters) && p.story.chapters.find((c) => c && c.title === LIVING_CHAPTER));
      pending = null;
      added = false;
      addBtn.setDisabled(true);
      addBtn.setLabel('Add to the manuscript');
      clear(after);
      st.set('');
      status.textContent = 'Writing...';
      let failure = null;
      const block = await app.task('Writing the world into prose', (signal) => v.runner.lock(() => novelise(app.ctx, p, {
        ...r, focusId: focusId || undefined, words, signal, onDelta: (s) => st.push(s)
      })), { silent: true, retry: false }).catch((err) => { failure = err; return null; });
      if (!block) {
        st.done();
        if (block === undefined) { status.textContent = 'Stopped.'; return; }
        if (failure && failure.name === 'SimError' && failure.code === 'empty') status.textContent = `${failure.message}. Try a wider range.`;
        else { status.textContent = 'That did not work.'; if (failure) app.showError(failure); }
        return;
      }
      // novelise() appended the block already: take it back out until the user adds it.
      const chapters = (p.story && p.story.chapters) || [];
      const chapter = chapters.find((c) => c && Array.isArray(c.blocks) && c.blocks.includes(block));
      if (chapter) {
        chapter.blocks.splice(chapter.blocks.indexOf(block), 1);
        if (!hadChapter && !chapter.blocks.length) chapters.splice(chapters.indexOf(chapter), 1);
      }
      pending = block;
      pendingTo = Number.isFinite(r.toT) ? r.toT : simTime(p.sim).t;
      const text = (block.versions && block.versions[0] && block.versions[0].text) || '';
      if (st.text.trim() !== text.trim()) st.set(text);
      st.done();
      app.saveProject();
      status.textContent = `${text.split(/\s+/).filter(Boolean).length} words. Read it, then add it to the manuscript.`;
      addBtn.setDisabled(false);
      v.refresh();
    }
  });

  return Drawer({
    side: 'right',
    title: 'Novelise',
    size: 'min(560px, 100vw)',
    class: 'world-novel',
    body: h('div.world-novel-body', null,
      h('p.world-faint', null, 'Turn a stretch of the living world into prose for your manuscript.'),
      Field({ label: 'Time' }, range),
      customRow,
      h('div.world-novel-opts', null, Field({ label: 'Point of view' }, focus), Field({ label: 'Length' }, length)),
      h('div.world-novel-run', null, writeBtn, status),
      h('div.world-novel-preview', null, st.el),
      after),
    actions: [addBtn]
  });
}

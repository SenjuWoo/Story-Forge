// World view: scale, role and world controls. The scale picker on the start screen, the role
// switch (Watch / Live in it / Play god) that stays in the clock bar, the character picker for
// "Live in it" and the world switcher (switch, new, rename, fork, delete). Every change goes
// through the runner lock and the engine (core/sim-player.js, core/sim-worlds.js).
//
// `v` is the view context: { app, getProject, runner, refresh(), root, render() }.

import { h, signal, Segmented, Menu, Button, promptDialog, confirmDialog, toast, icon } from './kit.js';
import { scaleChoices, roleChoices, worldChoices } from '../core/sim-view.js';
import { setRole } from '../core/sim-player.js';
import { listWorlds, switchWorld, renameWorld, forkWorld, deleteWorld } from '../core/sim-worlds.js';
import { SCALES } from '../data/index.js';

const SCALE_ICON = { house: 'home', town: 'map', company: 'folder', city: 'grid', country: 'layers', world: 'globe' };
const ROLE_ICON = { watch: 'eye', live: 'user', god: 'zap', lead: 'star' };
const scaleName = (id) => (SCALES.find((s) => s.id === id) || { name: id }).name;

/**
 * Scale cards for the start screen. `value` is a signal holding the scale id.
 * @param {{ value: object, onChange?: (id: string) => void }} opts
 */
export function ScalePicker({ value, onChange = () => {} }) {
  const card = (s) => h('button.world-scale-card', {
    type: 'button', dataset: { scale: s.id }, 'aria-pressed': () => String(value.get() === s.id),
    onClick: () => { value.set(s.id); onChange(s.id); }
  },
  h('span.world-scale-icon', null, icon(SCALE_ICON[s.id] || 'map', { size: 18 })),
  h('strong', null, s.name),
  h('span.world-scale-line', null, s.line));
  return h('div.world-scales', { role: 'group', 'aria-label': 'Scale' }, scaleChoices().map(card));
}

/** Menu of living people to play; resolves the chosen id or null. */
export function pickCharacter(v, anchor, { title = 'Who are you?' } = {}) {
  const project = v.getProject();
  const people = worldChoices(project).people.filter((p) => !p.dead);
  const current = project.sim && project.sim.playerId;
  return new Promise((resolve) => {
    let chosen = null;
    if (!people.length) { toast('Nobody is alive to play.', { tone: 'warn' }); resolve(null); return; }
    // The menu closes before the item's onClick runs, so the choice is read a tick later.
    const m = Menu(anchor, people.map((p) => ({
      label: p.name, icon: 'user', checked: p.id === current, hint: p.dormant ? 'out of view' : '',
      onClick: () => { chosen = p.id; }
    })), { label: title, minWidth: 220, onClose: () => setTimeout(() => resolve(chosen), 0) });
    if (!m.el) resolve(null);
  });
}

/**
 * Switch the role of the active world. "Live in it" without a living player asks who first.
 * Resolves true when the role changed.
 */
export async function changeRole(v, role, anchor, { charId = null, pick = false } = {}) {
  const project = v.getProject();
  const sim = project.sim;
  if (!sim) return false;
  let id = charId;
  if (role === 'live' && !id) {
    const keep = !pick && sim.playerId && sim.agents[sim.playerId] && !sim.agents[sim.playerId].dead ? sim.playerId : null;
    id = keep || await pickCharacter(v, anchor);
    if (!id) return false;
  }
  try {
    await v.runner.pause();
    await v.runner.lock(() => setRole(v.getProject(), role, role === 'live' ? { charId: id } : {}));
  } catch (err) {
    v.app.showError(err);
    return false;
  }
  v.app.saveProject();
  v.refresh();
  return true;
}

/**
 * The role switch for the clock bar (always visible). Returns the group element; call
 * `el.sync()` after anything that may have changed the role (a kill in "Live in it" falls back to
 * "Play god").
 */
export function RoleSwitch(v) {
  const value = signal((v.getProject().sim || {}).role || 'god');
  let el = null;
  const onChange = async (role) => {
    const ok = await changeRole(v, role, el);
    value.set((v.getProject().sim || {}).role || 'god');
    if (ok && v.onRole) v.onRole(role);
  };
  el = Segmented({
    value, size: 'sm', ariaLabel: 'Your part in the world', class: 'world-role', onChange,
    // The leader is named for the scale (CEO, Mayor, Ruler); the view re-renders on a world switch.
    options: roleChoices(v.getProject().sim).map((r) => ({ value: r.id, label: r.name, icon: ROLE_ICON[r.id], title: r.line }))
  });
  el.sync = () => {
    const now = (v.getProject().sim || {}).role || 'god';
    if (value.peek() !== now) value.set(now);
  };
  return el;
}

/**
 * The world switcher button: the active world's name and scale, a menu to switch, start a new
 * world, rename, fork or delete.
 */
export function WorldSwitcher(v) {
  const label = () => {
    const s = v.getProject().sim;
    return s ? `${s.name || 'World'} · ${scaleName(s.scale)}` : 'World';
  };
  const btn = Button({ label: label(), icon: 'globe', iconRight: 'chevron-down', size: 'sm', variant: 'quiet', class: 'world-worlds', title: 'Worlds of this story', onClick: () => open() });
  btn.sync = () => btn.setLabel(label());

  const mutate = async (fn) => {
    try {
      await v.runner.pause();
      await v.runner.lock(() => fn(v.getProject()));
    } catch (err) {
      v.app.showError(err);
      return false;
    }
    await v.app.saveProject();
    v.render();
    return true;
  };

  function open() {
    const project = v.getProject();
    const worlds = listWorlds(project);
    const active = project.sim;
    const items = worlds.map((wd) => ({
      label: wd.name, icon: SCALE_ICON[wd.scale] || 'globe', checked: wd.active,
      hint: `${scaleName(wd.scale)} · day ${wd.day} · ${wd.people} alive`,
      onClick: () => { if (!wd.active) mutate((p) => switchWorld(p, wd.id)); }
    }));
    items.push({ divider: true });
    items.push({
      label: 'New world', icon: 'plus', hint: 'another scale, seed or cast',
      onClick: () => mutate((p) => {
        if (p.sim) { if (!Array.isArray(p.sims)) p.sims = []; p.sims.unshift(p.sim); }
        p.sim = null;
      })
    });
    if (active) {
      items.push({
        label: 'Rename this world', icon: 'edit',
        onClick: async () => {
          const name = await promptDialog({ title: 'Rename the world', label: 'Name', value: active.name || '', confirmLabel: 'Rename' });
          if (name && name.trim()) mutate((p) => renameWorld(p, active.id, name));
        }
      });
      items.push({
        label: 'Fork this world', icon: 'copy', hint: 'an exact copy to try another future',
        onClick: () => mutate((p) => forkWorld(p, { activate: true }))
      });
      items.push({
        label: 'Delete this world', icon: 'trash', danger: true,
        onClick: async () => {
          const ok = await confirmDialog({ title: `Delete "${active.name || 'World'}"?`, body: 'Everything that happened in this world is gone. Your codex, manuscript, play sessions and other worlds stay.', confirmLabel: 'Delete', danger: true });
          if (ok) mutate((p) => deleteWorld(p, active.id));
        }
      });
    }
    Menu(btn, items, { label: 'Worlds', minWidth: 280 });
  }
  return btn;
}

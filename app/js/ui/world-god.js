// World view: the "Play god" powers added in 0.3.0. One menu (weather, season, blessings and
// curses, disasters, plague, festivals, any event row, war and peace, fate, feelings, death and
// resurrection, newcomers, forks) and one small form per power. The engine applies them
// (core/sim-god.js godAct); this file only asks what and whom.
//
// `v` is the view context: { app, getProject, runner, refresh(), root, render() }.

import { h, Menu, Modal, Select, TextInput, TextArea, Field, toast } from './kit.js';
import { worldChoices } from '../core/sim-view.js';
import { godAct } from '../core/sim-god.js';
import { forkWorld } from '../core/sim-worlds.js';

/** Run one god action through the runner. Resolves the result or null. */
export async function runGod(v, action, label = 'Playing god') {
  const res = await v.runner.act(label, (signal) => godAct(v.app.ctx, v.getProject(), action, { signal }));
  if (res) v.refresh();
  return res;
}

const opts = (list, { empty = null } = {}) => [...(empty ? [{ value: '', label: empty }] : []), ...list.map((x) => ({ value: x.id, label: x.name || x.label }))];

/**
 * A small form for one power. `fields`: [{ key, label, kind: 'select'|'text'|'area'|'number', options?, value?, hint? }].
 * `build(values)` returns the action, or a string to show as a warning.
 */
function godForm(v, { title, icon, intro = '', fields, confirm = 'Do it', build, cls = '' }) {
  const values = {};
  const controls = fields.map((f) => {
    values[f.key] = f.value !== undefined ? f.value : (f.kind === 'select' && f.options && f.options[0] ? f.options[0].value : '');
    const set = (x) => { values[f.key] = x; };
    let control;
    if (f.kind === 'select') control = Select({ value: values[f.key], options: f.options || [], onChange: set, class: `world-god-field-${f.key}` });
    else if (f.kind === 'area') control = TextArea({ rows: 2, autosize: true, value: values[f.key], placeholder: f.placeholder || '', onInput: set, class: `world-god-field-${f.key}` });
    else control = TextInput({ type: f.kind === 'number' ? 'number' : 'text', value: String(values[f.key] ?? ''), placeholder: f.placeholder || '', onInput: set, class: `world-god-field-${f.key}` });
    return Field({ label: f.label, hint: f.hint }, control);
  });
  return Modal({
    title, icon, class: `world-god-dialog ${cls}`.trim(), size: 'sm',
    body: h('div.world-form', null, intro ? h('p.world-faint', null, intro) : null, ...controls),
    actions: [
      { label: 'Cancel' },
      {
        label: confirm, variant: 'primary', icon,
        onClick: async () => {
          const action = build({ ...values });
          if (typeof action === 'string') { toast(action, { tone: 'warn' }); return false; }
          const res = await runGod(v, action, title);
          return res ? undefined : false;
        }
      }
    ]
  });
}

/** The god powers menu. */
export function godMenu(v, anchor) {
  const project = v.getProject();
  if (!project.sim) return null;
  const c = worldChoices(project);
  const alive = c.people.filter((p) => !p.dead);
  const dead = c.people.filter((p) => p.dead);
  const two = (a, b) => (a && b && a !== b ? null : 'Choose two different people.');
  const items = [
    { label: 'Weather', icon: 'sun', onClick: () => godForm(v, { title: 'Change the weather', icon: 'sun', fields: [{ key: 'weather', label: 'Weather', kind: 'select', options: opts(c.weather) }], build: (x) => ({ type: 'weather', weather: x.weather }) }) },
    { label: 'Season', icon: 'clock', onClick: () => godForm(v, { title: 'Turn the year', icon: 'clock', intro: 'The calendar jumps to the first day of that season.', fields: [{ key: 'season', label: 'Season', kind: 'select', options: c.seasons.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })) }], build: (x) => ({ type: 'season', season: x.season }) }) },
    { divider: true, label: 'Bless', icon: 'star', onClick: () => blessForm(v, 'bless', c) },
    { label: 'Curse', icon: 'flame', onClick: () => blessForm(v, 'curse', c) },
    { label: 'Lift a blessing or curse', icon: 'x', disabled: !c.modifiers.length, onClick: () => godForm(v, { title: 'Lift a blessing or curse', icon: 'x', fields: [{ key: 'id', label: 'Which', kind: 'select', options: c.modifiers.map((m) => ({ value: m.id, label: m.label })) }], build: (x) => ({ type: 'lift', modifierId: x.id }) }) },
    { divider: true, label: 'Disaster', icon: 'zap', onClick: () => placeForm(v, 'disaster', 'A disaster strikes', c) },
    { label: 'Plague', icon: 'warn', onClick: () => placeForm(v, 'plague', 'A plague spreads', c) },
    { label: 'Festival', icon: 'music', onClick: () => placeForm(v, 'festival', 'A festival begins', c) },
    {
      label: 'Start an event', icon: 'list', disabled: !c.events.length,
      onClick: () => godForm(v, {
        title: 'Start an event', icon: 'list', intro: 'Any event row of this scale, conditions ignored.',
        fields: [
          { key: 'eventId', label: 'Event', kind: 'select', options: opts(c.events) },
          { key: 'placeId', label: 'Where', kind: 'select', options: opts(c.places, { empty: 'Wherever it fits' }), value: '' },
          { key: 'text', label: 'Your own words (optional)', kind: 'area', placeholder: 'Leave empty for the built-in line.' }
        ],
        build: (x) => ({ type: 'event', eventId: x.eventId, placeId: x.placeId || null, text: x.text })
      })
    },
    {
      divider: true, label: 'War', icon: 'swords', disabled: c.factions.length < 2,
      onClick: () => godForm(v, { title: 'Declare war', icon: 'swords', fields: [{ key: 'a', label: 'One side', kind: 'select', options: opts(c.factions) }, { key: 'b', label: 'The other', kind: 'select', options: opts(c.factions), value: (c.factions[1] || {}).id }], build: (x) => (x.a && x.b && x.a !== x.b ? { type: 'war', factionIds: [x.a, x.b] } : 'Choose two different factions.') })
    },
    {
      label: 'Peace', icon: 'heart', disabled: c.factions.length < 2,
      onClick: () => godForm(v, { title: 'Make peace', icon: 'heart', fields: [{ key: 'a', label: 'One side', kind: 'select', options: opts(c.factions) }, { key: 'b', label: 'The other', kind: 'select', options: opts(c.factions), value: (c.factions[1] || {}).id }], build: (x) => (x.a && x.b && x.a !== x.b ? { type: 'peace', factionIds: [x.a, x.b] } : 'Choose two different factions.') })
    },
    {
      divider: true, label: 'Make two people meet', icon: 'users', disabled: alive.length < 2,
      onClick: () => godForm(v, {
        title: 'Fate brings them together', icon: 'users',
        fields: [
          { key: 'a', label: 'One', kind: 'select', options: opts(alive) },
          { key: 'b', label: 'The other', kind: 'select', options: opts(alive), value: (alive[1] || {}).id },
          { key: 'placeId', label: 'Where', kind: 'select', options: opts(c.places, { empty: 'Where the first one is' }), value: '' }
        ],
        build: (x) => two(x.a, x.b) || { type: 'meet', charIds: [x.a, x.b], placeId: x.placeId || null }
      })
    },
    {
      label: 'Make someone feel', icon: 'heart', disabled: alive.length < 2,
      onClick: () => godForm(v, {
        title: 'A feeling takes hold', icon: 'heart',
        fields: [
          { key: 'a', label: 'Who', kind: 'select', options: opts(alive) },
          { key: 'feeling', label: 'Feels', kind: 'select', options: opts(c.feelings) },
          { key: 'b', label: 'About', kind: 'select', options: opts(alive), value: (alive[1] || {}).id }
        ],
        build: (x) => two(x.a, x.b) || { type: 'feel', charIds: [x.a, x.b], feeling: x.feeling }
      })
    },
    {
      divider: true, label: 'Kill', icon: 'x', danger: true, disabled: !alive.length,
      onClick: () => godForm(v, { title: 'Someone dies', icon: 'x', cls: 'world-god-kill', fields: [{ key: 'id', label: 'Who', kind: 'select', options: opts(alive) }, { key: 'cause', label: 'How (optional)', kind: 'text', placeholder: 'in their sleep, a knife in the dark, the fever' }], confirm: 'Kill', build: (x) => ({ type: 'kill', charId: x.id, cause: x.cause }) })
    },
    {
      label: 'Revive', icon: 'refresh', disabled: !dead.length,
      onClick: () => godForm(v, { title: 'Bring someone back', icon: 'refresh', fields: [{ key: 'id', label: 'Who', kind: 'select', options: opts(dead) }], confirm: 'Revive', build: (x) => ({ type: 'revive', charId: x.id }) })
    },
    {
      divider: true, label: 'A newcomer arrives', icon: 'user',
      onClick: () => godForm(v, {
        title: 'A newcomer arrives', icon: 'user', intro: 'The model writes them in model mode (one call); rules mode makes one up.',
        fields: [{ key: 'hint', label: 'Who (optional)', kind: 'area', placeholder: 'a disgraced duellist with a debt to pay' }, { key: 'placeId', label: 'Where', kind: 'select', options: opts(c.places, { empty: 'Anywhere' }), value: '' }],
        confirm: 'Bring them in', build: (x) => ({ type: 'newcomer', kind: 'person', hint: x.hint, placeId: x.placeId || null })
      })
    },
    {
      label: 'A new faction rises', icon: 'layers',
      onClick: () => godForm(v, { title: 'A new faction rises', icon: 'layers', fields: [{ key: 'hint', label: 'What they are (optional)', kind: 'area', placeholder: 'a smugglers\' guild that wants the harbour' }], confirm: 'Found it', build: (x) => ({ type: 'newcomer', kind: 'faction', hint: x.hint }) })
    },
    {
      divider: true, label: 'Fork this world', icon: 'copy', hint: 'try another future',
      onClick: async () => {
        try {
          await v.runner.pause();
          await v.runner.lock(() => forkWorld(v.getProject(), { activate: true }));
        } catch (err) { v.app.showError(err); return; }
        await v.app.saveProject();
        toast('Forked: you are in the copy now. The original waits in the world list.', { tone: 'ok' });
        v.render();
      }
    }
  ];
  return Menu(anchor, items, { label: 'God powers', minWidth: 240 });
}

function blessForm(v, kind, c) {
  const targets = [
    ...c.people.filter((p) => !p.dead).map((p) => ({ value: `character:${p.id}`, label: p.name })),
    ...c.places.map((p) => ({ value: `place:${p.id}`, label: `${p.name} (place)` })),
    ...c.factions.map((f) => ({ value: `faction:${f.id}`, label: `${f.name} (faction)` }))
  ];
  return godForm(v, {
    title: kind === 'bless' ? 'Bless' : 'Curse', icon: kind === 'bless' ? 'star' : 'flame',
    fields: [
      { key: 'target', label: 'Who or what', kind: 'select', options: targets },
      { key: 'ticks', label: 'For how many turns', kind: 'number', value: '12', hint: 'Empty: until lifted.' },
      { key: 'note', label: 'What it is (optional)', kind: 'text', placeholder: kind === 'bless' ? 'luck at cards, a golden harvest' : 'nightmares, rot in the grain' }
    ],
    confirm: kind === 'bless' ? 'Bless' : 'Curse',
    build: (x) => {
      const [type, ...rest] = String(x.target || '').split(':');
      if (!type || !rest.length) return 'Choose who or what.';
      return { type: kind, target: { type, id: rest.join(':') }, ticks: String(x.ticks).trim() === '' ? null : Number(x.ticks), note: x.note };
    }
  });
}

function placeForm(v, type, title, c) {
  return godForm(v, {
    title, icon: type === 'festival' ? 'music' : type === 'plague' ? 'warn' : 'zap',
    fields: [
      { key: 'placeId', label: 'Where', kind: 'select', options: opts(c.places, { empty: 'Wherever it fits' }), value: '' },
      { key: 'text', label: 'Your own words (optional)', kind: 'area', placeholder: 'Leave empty for the built-in line.' }
    ],
    build: (x) => ({ type, placeId: x.placeId || null, text: x.text })
  });
}

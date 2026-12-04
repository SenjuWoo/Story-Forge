// Play view, RPG mode (SPEC 6.23, docs/RPG.md): the party panel (a sheet per player, editable by
// hand, and the quests), dice chips and change chips in the transcript, the hot-seat turn banner,
// the per-player inputs of a round, and the "New adventure" dialog. The engine is core/rpg.js;
// nothing here builds a prompt.

import {
  h, signal, Modal, Field, TextInput, TextArea, Select, Segmented, Button, IconButton, Menu, promptDialog, confirmDialog, toast
} from './kit.js';
import { entriesOfType } from '../core/schema.js';
import {
  rpgOf, isRpg, activePlayer, setTurn, nextTurn, statMod, fmtMod, outcomeLine, changesOf, archetypeById, nextLevelXp,
  updateSheet, addPlayer, removePlayer, addQuest, setQuest, setRpgMode, setPending, projectScenario,
  RPG_STATS, RPG_ARCHETYPES, RPG_SCENARIOS, RPG_RULES, RPG_COOP, RPG_OUTCOMES, RPG_MAX_PLAYERS, RPG_DOWN
} from '../core/rpg.js';

const INPUT_MODES = [{ value: 'do', label: 'Do' }, { value: 'say', label: 'Say' }, { value: 'story', label: 'Story' }];

// ---------- a start that waits for another project's Play view ----------

let pendingStart = null;

/** Keep the options of an adventure that starts once `projectId`'s Play view opens. */
export function stashStart(projectId, opts) {
  pendingStart = { projectId, opts };
}

/** The waiting start for this project (taken once), or null. */
export function takeStart(projectId) {
  if (!pendingStart || pendingStart.projectId !== projectId) return null;
  const { opts } = pendingStart;
  pendingStart = null;
  return opts;
}

// ---------- transcript chips ----------

/** Cache key part for a message (rolls and change lines). */
export function rpgKey(m) {
  const rolls = Array.isArray(m.rolls) ? m.rolls.map((r) => r.id).join(',') : '';
  return `${rolls}#${changesOf(m).length}`;
}

/** One dice chip: the d20 face, the modifier, the DC and the outcome. */
export function rollChip(roll) {
  const stat = RPG_STATS.find((s) => s.id === roll.stat);
  const out = RPG_OUTCOMES[roll.outcome] || RPG_OUTCOMES.fail;
  const dropped = roll.dice.length > 1 ? roll.dice.find((d, i) => i !== roll.dice.indexOf(roll.kept)) : null;
  return h('div.rpg-roll', { dataset: { outcome: roll.outcome }, title: outcomeLine(roll), role: 'note' },
    h('span.rpg-die', { 'aria-label': `d20 rolled ${roll.kept}` }, h('span.rpg-die-face', null, String(roll.kept))),
    dropped !== null && dropped !== undefined ? h('span.rpg-die.rpg-die--dropped', { 'aria-label': `other die ${dropped}` }, h('span.rpg-die-face', null, String(dropped))) : null,
    h('span.rpg-roll-math', null,
      h('span.rpg-roll-stat', null, stat ? stat.name : roll.stat),
      ` ${fmtMod(roll.mod)} = `, h('strong', null, String(roll.total)), ` vs DC ${roll.dc}`,
      roll.advantage !== 'none' ? h('span.rpg-roll-adv', null, roll.advantage === 'advantage' ? ' advantage' : ' disadvantage') : null),
    h('span.rpg-roll-out', null, out.label));
}

/** The chips under a message: dice on an action, changes under the GM's answer. */
export function rpgMessageExtras(m) {
  const rolls = Array.isArray(m.rolls) ? m.rolls : [];
  const changes = changesOf(m);
  if (!rolls.length && !changes.length) return null;
  return h('div.rpg-extras', null,
    rolls.map(rollChip),
    changes.length ? h('div.rpg-changes', { role: 'list', 'aria-label': 'What changed' },
      changes.map((c) => h('span.rpg-change', { role: 'listitem', dataset: { tone: c.tone || 'info', kind: c.kind || '' } }, c.text))) : null);
}

// ---------- sheet editor ----------

function invText(list) {
  return list.map((x) => `${x.name}${x.qty > 1 ? ` x${x.qty}` : ''}${x.note ? `: ${x.note}` : ''}`).join('\n');
}

function parseInv(text) {
  return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [head, ...rest] = l.split(':');
    const m = /^(.+?)\s*[x×]\s*(\d+)$/.exec(head.trim());
    return { name: m ? m[1].trim() : head.trim(), qty: m ? Number(m[2]) : 1, note: rest.join(':').trim() };
  });
}

/**
 * Edit one sheet by hand (or add a new player when `sheet` is null). -> Promise<boolean> (saved).
 * @param {object} app
 * @param {object} session
 * @param {object|null} sheet
 * @param {{ chars?: object[] }} [opts]
 */
export function sheetEditor(app, session, sheet, { chars = [] } = {}) {
  const fresh = !sheet;
  const base = sheet || { name: '', archetypeId: 'fighter', stats: { ...RPG_ARCHETYPES[0].stats }, level: 1, xp: 0, hp: null, maxHp: null, gold: RPG_ARCHETYPES[0].gold, inventory: [], conditions: [], abilities: [] };
  const name = signal(base.name);
  const arch = signal(base.archetypeId);
  const stats = Object.fromEntries(RPG_STATS.map((s) => [s.id, signal(String(base.stats[s.id]))]));
  const hp = signal(base.hp === null ? '' : String(base.hp));
  const maxHp = signal(base.maxHp === null ? '' : String(base.maxHp));
  const level = signal(String(base.level));
  const xp = signal(String(base.xp));
  const gold = signal(String(base.gold));
  const inv = signal(invText(base.inventory || []));
  const conds = signal((base.conditions || []).join(', '));
  const abil = signal((base.abilities || []).map((a) => `${a.name}${a.text ? `: ${a.text}` : ''}`).join('\n'));
  const persona = signal(base.persona || '');
  const charId = signal(base.charId || '');
  // A new player takes the archetype's numbers when the archetype changes.
  if (fresh) {
    arch.subscribe((id) => {
      const a = archetypeById(id);
      if (!a) return;
      for (const s of RPG_STATS) stats[s.id].set(String(a.stats[s.id]));
      gold.set(String(a.gold));
    });
  }
  const num = (label, sig, hint) => Field({ label, hint }, TextInput({ value: sig, type: 'number', size: 'sm', class: 'rpg-num', ariaLabel: label }));
  const body = h('div.rpg-edit', null,
    h('div.rpg-edit-row', null,
      Field({ label: 'Name' }, TextInput({ value: name, placeholder: 'Mara', class: 'rpg-edit-name' })),
      Field({ label: 'Archetype' }, Select({ value: arch, ariaLabel: 'Archetype', options: RPG_ARCHETYPES.map((a) => ({ value: a.id, label: a.name })) })),
      chars.length ? Field({ label: 'Plays as', hint: 'Optional: a character from the story' }, Select({ value: charId, ariaLabel: 'Plays as', options: [{ value: '', label: 'Nobody in particular' }, ...chars.map((c) => ({ value: c.id, label: c.name }))] })) : null),
    h('div.rpg-edit-stats', null, RPG_STATS.map((s) => Field({ label: s.name, hint: s.line }, TextInput({ value: stats[s.id], type: 'number', size: 'sm', class: 'rpg-num', ariaLabel: s.name })))),
    fresh ? null : h('div.rpg-edit-row', null, num('HP', hp), num('Max HP', maxHp), num('Level', level), num('XP', xp), num('Gold', gold)),
    Field({ label: 'Gear', hint: 'One per line: "Arrows x20: note"' }, TextArea({ value: inv, rows: 3, autosize: true, maxRows: 10, class: 'rpg-edit-inv', placeholder: fresh ? 'Empty: the archetype\'s starting gear' : '' })),
    Field({ label: 'Conditions', hint: 'Separated by commas: Poisoned, Down' }, TextInput({ value: conds, class: 'rpg-edit-conds' })),
    Field({ label: 'Abilities', hint: 'One per line: "Name: what it does" (the game master reads this)' }, TextArea({ value: abil, rows: 2, autosize: true, maxRows: 8, placeholder: fresh ? 'Empty: the archetype\'s signature ability' : '' })),
    Field({ label: 'About them', hint: 'Optional. Looks, history, what they want.' }, TextInput({ value: persona })));
  return new Promise((resolve) => {
    Modal({
      title: fresh ? 'New player' : `${base.name}'s sheet`, icon: 'user', size: 'lg', body, class: 'rpg-edit-modal',
      onClose: () => resolve(false),
      actions: [
        ...(fresh ? [] : [{
          label: 'Remove player', variant: 'danger', icon: 'trash',
          onClick: async () => {
            const ok = await confirmDialog({ title: `Remove ${base.name}?`, body: 'Their actions stay in the story.', confirmLabel: 'Remove', danger: true });
            if (!ok) return false;
            removePlayer(session, base.id);
            resolve(true);
            return undefined;
          }
        }]),
        { label: 'Cancel', variant: 'quiet' },
        {
          label: fresh ? 'Add' : 'Save', variant: 'primary', icon: 'check',
          onClick: () => {
            const patch = {
              name: name.peek().trim() || base.name || 'Player', archetypeId: arch.peek(), charId: charId.peek() || null, persona: persona.peek().trim(),
              stats: Object.fromEntries(RPG_STATS.map((s) => [s.id, Number(stats[s.id].peek())])),
              conditions: conds.peek().split(',').map((c) => c.trim()).filter(Boolean),
              gold: Number(gold.peek())
            };
            const invList = parseInv(inv.peek());
            const abList = abil.peek().split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [n, ...t] = l.split(':'); return { name: n.trim(), text: t.join(':').trim() }; });
            if (!fresh || invList.length) patch.inventory = invList;
            if (!fresh || abList.length) patch.abilities = abList;
            if (fresh) {
              if (!addPlayer(session, patch)) { toast(`A party has at most ${RPG_MAX_PLAYERS} players.`, { tone: 'warn' }); return false; }
            } else {
              Object.assign(patch, { hp: Number(hp.peek()), maxHp: Number(maxHp.peek()), level: Number(level.peek()), xp: Number(xp.peek()) });
              if (Number(level.peek()) === base.level) delete patch.level;
              updateSheet(session, base.id, patch);
            }
            resolve(true);
            return undefined;
          }
        }
      ]
    });
  });
}

// ---------- the party panel ----------

function hpBar(p) {
  const pct = p.maxHp ? Math.round((p.hp / p.maxHp) * 100) : 0;
  const tone = p.hp <= 0 ? 'down' : pct <= 30 ? 'low' : pct <= 60 ? 'mid' : 'ok';
  return h('div.rpg-hp', { dataset: { tone }, role: 'meter', 'aria-label': 'Hit points', 'aria-valuemin': '0', 'aria-valuemax': String(p.maxHp), 'aria-valuenow': String(p.hp) },
    h('div.rpg-hp-fill', { style: { width: `${pct}%` } }),
    h('span.rpg-hp-text', null, `HP ${p.hp} / ${p.maxHp}`));
}

function xpLine(p) {
  const next = nextLevelXp(p.level);
  return next === null ? `XP ${p.xp} (top level)` : `XP ${p.xp} / ${next}`;
}

/**
 * The party panel for the active RPG session: rules and co-op, a card per player (HP bar, level
 * and XP, gold, stats with modifiers, conditions, ability, gear) and the quests. Everything is
 * editable by hand; `onChange()` runs after any edit (the view saves and re-renders).
 * @param {object} app
 * @param {{ project: () => object, session: () => object|null, busy: object, rev: object, onChange: () => void }} ctl
 * @returns {{ el: HTMLElement }}
 */
export function partyPanel(app, ctl) {
  const changed = () => ctl.onChange();
  const chars = () => entriesOfType(ctl.project(), 'character').filter((e) => e.enabled !== false);
  const edit = async (s, p) => { if (await sheetEditor(app, s, p, { chars: chars() })) changed(); };
  const quick = (s, p, d) => { updateSheet(s, p.id, { hp: p.hp + d }); changed(); };

  const card = (s, r, p, active) => {
    const arch = archetypeById(p.archetypeId);
    const down = p.conditions.some((c) => c.toLowerCase() === RPG_DOWN.toLowerCase());
    return h('article', { class: ['rpg-card', active && 'is-active', down && 'is-down'], dataset: { playerId: p.id }, 'aria-current': active ? 'true' : null },
      h('header.rpg-card-head', null,
        h('button', { type: 'button', class: 'rpg-card-name', title: 'Edit the sheet', onClick: () => edit(s, p) }, p.name),
        h('span.rpg-card-sub', null, `${arch ? arch.name : p.archetypeId} · level ${p.level}`),
        h('span.grow'),
        r.coop === 'turns' && r.party.length > 1 && !active
          ? h('button', { type: 'button', class: 'rpg-card-turn', title: `Make it ${p.name}'s turn`, onClick: () => { setTurn(s, p.id); changed(); } }, 'Turn')
          : (active && r.coop === 'turns' && r.party.length > 1 ? h('span.rpg-card-now', null, 'acting') : null),
        IconButton({ icon: 'edit', title: `Edit ${p.name}'s sheet`, size: 'sm', class: 'rpg-card-edit', onClick: () => edit(s, p) })),
      h('div.rpg-card-hp', null,
        hpBar(p),
        IconButton({ icon: 'x', title: 'Take 1 damage', size: 'sm', class: 'rpg-hp-minus', onClick: () => quick(s, p, -1) }),
        IconButton({ icon: 'plus', title: 'Heal 1', size: 'sm', class: 'rpg-hp-plus', onClick: () => quick(s, p, 1) })),
      h('div.rpg-card-line', null, h('span.rpg-xp', null, xpLine(p)), h('span.rpg-gold', null, `${p.gold} gold`)),
      h('div.rpg-stats', { role: 'list', 'aria-label': 'Stats' }, RPG_STATS.map((st) => h('div.rpg-stat', { role: 'listitem', title: `${st.name}: ${st.line}` },
        h('span.rpg-stat-short', null, st.short), h('span.rpg-stat-score', null, String(p.stats[st.id])), h('span.rpg-stat-mod', null, fmtMod(statMod(p.stats[st.id])))))),
      p.conditions.length ? h('div.rpg-conds', null, p.conditions.map((c) => h('span.rpg-cond', { dataset: { down: String(c.toLowerCase() === RPG_DOWN.toLowerCase()) } }, c))) : null,
      p.abilities.length ? h('div.rpg-abil', null, p.abilities.map((a) => h('div.rpg-abil-item', { title: a.text }, h('strong', null, a.name), a.text ? h('span', null, ` ${a.text}`) : null))) : null,
      p.inventory.length ? h('ul.rpg-inv', { 'aria-label': 'Gear' }, p.inventory.map((x) => h('li', { title: x.note || null }, x.name, x.qty > 1 ? h('span.rpg-qty', null, ` x${x.qty}`) : null))) : h('p.rpg-none', null, 'No gear.'));
  };

  const quests = (s, r) => h('section.rpg-quests', null,
    h('div.rpg-sec-head', null, h('h3', null, 'Quests'),
      IconButton({ icon: 'plus', title: 'Add a quest', size: 'sm', class: 'rpg-quest-add', onClick: async () => { const t = await promptDialog({ title: 'New quest', label: 'What must be done', value: '' }); if (t && t.trim()) { addQuest(s, t); changed(); } } })),
    r.quests.length ? h('ul.rpg-quest-list', null, r.quests.map((q) => h('li', { class: 'rpg-quest', dataset: { status: q.status } },
      h('button', {
        type: 'button', class: 'rpg-quest-mark', title: q.status === 'active' ? 'Mark as done' : q.status === 'done' ? 'Mark as failed' : 'Make active again',
        'aria-label': `${q.title}: ${q.status}`,
        onClick: () => { setQuest(s, q.id, q.status === 'active' ? 'done' : q.status === 'done' ? 'failed' : 'active'); changed(); }
      }, q.status === 'done' ? '✓' : q.status === 'failed' ? '×' : ''),
      h('span.rpg-quest-title', { title: q.notes || null }, q.title),
      IconButton({ icon: 'trash', title: 'Remove this quest', size: 'sm', class: 'rpg-quest-x', onClick: () => { setQuest(s, q.id, null); changed(); } }))))
      : h('p.rpg-none', null, 'No quests yet. The game master adds them as the story goes.'));

  const el = h('aside.rpg-panel', { 'aria-label': 'Party' }, () => {
    ctl.rev.get();
    const s = ctl.session();
    const r = s ? rpgOf(s) : null;
    if (!r) return null;
    const active = activePlayer(s);
    const rules = RPG_RULES.find((x) => x.id === r.rules);
    return [
      h('div.rpg-sec-head.rpg-panel-head', null,
        h('h3', null, 'Party'),
        h('span.rpg-rules', { title: rules ? rules.hint : '' }, rules ? rules.name : r.rules),
        h('span.grow'),
        IconButton({
          icon: 'sliders', title: 'Rules and co-op', size: 'sm', class: 'rpg-mode-btn',
          onClick: (e) => Menu(e.currentTarget, [
            ...RPG_RULES.map((x) => ({ label: `${x.name} rules`, checked: r.rules === x.id, onClick: () => { setRpgMode(s, { rules: x.id }); changed(); } })),
            { divider: true },
            ...RPG_COOP.map((x) => ({ label: x.name, checked: r.coop === x.id, onClick: () => { setRpgMode(s, { coop: x.id }); changed(); } }))
          ], { align: 'end', label: 'Rules and co-op' })
        }),
        IconButton({ icon: 'plus', title: 'Add a player', size: 'sm', class: 'rpg-add-player', disabled: r.party.length >= RPG_MAX_PLAYERS, onClick: () => edit(s, null) })),
      h('div.rpg-cards', null, r.party.map((p) => card(s, r, p, r.coop === 'turns' && active && active.id === p.id))),
      quests(s, r),
      h('p.rpg-round-line', null, `Round ${r.turn.round}`)
    ];
  });
  return { el };
}

// ---------- turn banner and rounds ----------

/**
 * The hot-seat line above the composer: "Mara's turn" with Pass and a picker ('turns'), or what a
 * round needs ('rounds'). Null for a solo game.
 */
export function turnBanner(session, { onChange }) {
  const r = rpgOf(session);
  if (!r || r.party.length < 2) return null;
  if (r.coop === 'rounds') {
    const waiting = r.party.filter((p) => !(r.pending[p.id] && String(r.pending[p.id].text || '').trim())).map((p) => p.name);
    return h('div.play-notice.rpg-turn', { dataset: { coop: 'rounds' } },
      h('span', null, `Round ${r.turn.round}: everyone writes an action, then Resolve round.${waiting.length ? ` Waiting for ${waiting.join(', ')}.` : ' Everyone is ready.'}`));
  }
  const p = activePlayer(session);
  return h('div.play-notice.rpg-turn', { dataset: { coop: 'turns' } },
    h('span.rpg-turn-who', null, h('strong', null, `${p.name}'s turn`), ` · round ${r.turn.round}`),
    h('button', { type: 'button', class: 'rpg-turn-pass', onClick: () => { nextTurn(session); onChange(); } }, 'Pass'),
    h('button', {
      type: 'button', class: 'rpg-turn-pick',
      onClick: (e) => Menu(e.currentTarget, r.party.map((x) => ({ label: x.name, checked: x.id === p.id, onClick: () => { setTurn(session, x.id); onChange(); } })), { label: 'Whose turn' })
    }, 'Someone else'));
}

/**
 * Per-player inputs for a round ('rounds' co-op) with Resolve round. Typing is kept on the session
 * (`rpg.pending`) so a reload keeps it. -> element.
 */
export function roundsPanel(app, session, { busy, onResolve, onType }) {
  const r = rpgOf(session);
  return h('div.rpg-round', { role: 'group', 'aria-label': 'This round' },
    r.party.map((p) => {
      const cur = r.pending[p.id] || { text: '', inputMode: 'do' };
      const mode = signal(cur.inputMode || 'do');
      const text = signal(cur.text || '');
      const keep = () => { setPending(session, p.id, text.peek(), mode.peek()); onType(); };
      mode.subscribe(keep);
      return h('div.rpg-round-row', { dataset: { playerId: p.id } },
        h('span.rpg-round-name', null, p.name),
        Segmented({ value: mode, size: 'sm', ariaLabel: `${p.name}: Do, Say or Story`, options: INPUT_MODES, class: 'rpg-round-mode' }),
        TextInput({ value: text, size: 'sm', class: 'rpg-round-input', placeholder: `What does ${p.name} do?`, ariaLabel: `${p.name}'s action`, onInput: keep, onEnter: () => onResolve() }));
    }),
    h('div.rpg-round-foot', null,
      Button({ label: 'Resolve round', icon: 'dice', variant: 'primary', size: 'sm', class: 'rpg-resolve', disabled: busy, onClick: () => onResolve() })));
}

// ---------- New adventure ----------

/**
 * The "New adventure" dialog: a scenario (built-in, or this story), the rules, the players (1-6:
 * a name and an archetype, or a character of this story) and the co-op style. -> Promise of
 * `{ scenarioId, rules, coop, players }` (scenarioId 'this' for the current story) or null.
 * @param {object} app
 * @param {object} project
 * @param {{ scenarioId?: string, rules?: string, coop?: string, players?: object[] }} [initial]
 */
export function newAdventureDialog(app, project, initial = {}) {
  const chars = entriesOfType(project, 'character').filter((e) => e.enabled !== false);
  const own = projectScenario(project);
  const hasWorld = !!own || chars.length > 0 || !!String(project.premise || '').trim();
  const want = initial.scenarioId === 'this' || (!initial.scenarioId && hasWorld) ? 'this' : (RPG_SCENARIOS.some((x) => x.id === initial.scenarioId) ? initial.scenarioId : RPG_SCENARIOS[0].id);
  const scenario = signal(want === 'this' && !hasWorld ? RPG_SCENARIOS[0].id : want);
  const rules = signal(RPG_RULES.some((x) => x.id === initial.rules) ? initial.rules : 'rpg');
  const coop = signal(RPG_COOP.some((x) => x.id === initial.coop) ? initial.coop : 'turns');
  const rows = signal((initial.players && initial.players.length ? initial.players : [{ name: '', archetypeId: 'fighter', charId: '' }])
    .map((p) => ({ key: Math.random().toString(36).slice(2), name: signal(p.name || ''), arch: signal(p.archetypeId || 'fighter'), charId: signal(p.charId || '') })));
  const addRow = () => {
    const list = rows.peek();
    if (list.length >= RPG_MAX_PLAYERS) return;
    const arch = RPG_ARCHETYPES[list.length % RPG_ARCHETYPES.length].id;
    rows.set([...list, { key: Math.random().toString(36).slice(2), name: signal(''), arch: signal(arch), charId: signal('') }]);
  };

  const pick = (id, title, sub, line) => h('button', {
    type: 'button', class: 'rpg-scn', dataset: { scenario: id },
    'aria-pressed': () => String(scenario.get() === id), onClick: () => scenario.set(id)
  }, h('span.rpg-scn-title', null, title), h('span.rpg-scn-sub', null, sub), h('span.rpg-scn-line', null, line));

  const body = h('div.rpg-new', null,
    Field({ label: 'Where it happens' }, h('div.rpg-scn-grid', { role: 'group', 'aria-label': 'Scenario' },
      hasWorld ? pick('this', own ? own.title : (project.title || 'This story'), own ? own.tagline : 'This story', own ? own.premise : (project.premise || `${chars.length} characters from this story`)) : null,
      RPG_SCENARIOS.filter((sc) => !own || sc.id !== own.id).map((sc) => pick(sc.id, sc.title, sc.tagline, sc.premise)))),
    h('p.rpg-new-hint', null, () => (scenario.get() === 'this' ? 'Plays in this story with its characters and places.' : 'A built-in adventure opens as a new story of its own, ready to play.')),
    Field({ label: 'How it plays' },
      Segmented({ value: rules, ariaLabel: 'Rules', class: 'rpg-new-rules', options: RPG_RULES.map((x) => ({ value: x.id, label: x.name, icon: x.icon, title: x.hint })) })),
    h('p.rpg-new-hint', null, () => (RPG_RULES.find((x) => x.id === rules.get()) || {}).hint || ''),
    Field({ label: 'Players', hint: 'Up to six people on this screen. Each one gets a sheet.' },
      h('div.rpg-players', null, () => rows.get().map((row, i) => h('div.rpg-player-row', { dataset: { index: String(i) } },
        TextInput({ value: row.name, placeholder: i === 0 ? 'Your name' : `Player ${i + 1}`, class: 'rpg-player-name', ariaLabel: `Player ${i + 1} name` }),
        Select({ value: row.arch, ariaLabel: `Player ${i + 1} archetype`, class: 'rpg-player-arch', options: RPG_ARCHETYPES.map((a) => ({ value: a.id, label: `${a.name}: ${a.line}` })) }),
        chars.length ? Select({ value: row.charId, ariaLabel: `Player ${i + 1} plays as`, class: 'rpg-player-char', options: [{ value: '', label: 'Their own hero' }, ...chars.map((c) => ({ value: c.id, label: `As ${c.name}` }))] }) : null,
        rows.get().length > 1 ? IconButton({ icon: 'x', title: `Remove player ${i + 1}`, size: 'sm', onClick: () => rows.set(rows.peek().filter((x) => x !== row)) }) : null)),
      () => (rows.get().length < RPG_MAX_PLAYERS ? Button({ label: 'Add a player', icon: 'plus', size: 'sm', variant: 'quiet', class: 'rpg-add-row', onClick: addRow }) : null))),
    () => (rows.get().length > 1 ? Field({ label: 'Taking turns' },
      Segmented({ value: coop, ariaLabel: 'Co-op style', size: 'sm', class: 'rpg-new-coop', options: RPG_COOP.map((x) => ({ value: x.id, label: x.name, title: x.hint })) })) : null),
    () => (rows.get().length > 1 ? h('p.rpg-new-hint', null, () => (RPG_COOP.find((x) => x.id === coop.get()) || {}).hint || '') : null));

  let resolve;
  const done = new Promise((r) => { resolve = r; });
  const m = Modal({
    title: 'New adventure', size: 'lg', body, icon: 'dice', class: 'rpg-new-modal',
    onClose: () => resolve(null),
    actions: [
      { label: 'Cancel', variant: 'quiet' },
      {
        label: 'Start', variant: 'primary', icon: 'play', kbd: 'ctrl+enter',
        onClick: () => {
          const list = rows.peek();
          const players = list.map((row, i) => {
            const c = row.charId.peek() ? chars.find((x) => x.id === row.charId.peek()) : null;
            return { name: row.name.peek().trim() || (c && c.name) || (list.length === 1 ? 'You' : `Player ${i + 1}`), archetypeId: row.arch.peek(), charId: scenario.peek() === 'this' && c ? c.id : undefined };
          });
          resolve({ scenarioId: scenario.peek(), rules: rules.peek(), coop: list.length > 1 ? coop.peek() : 'turns', players });
        }
      }
    ]
  });
  m.panel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      m.panel.querySelector('.sf-modal-foot .sf-btn--primary')?.click();
    }
  });
  return done;
}

export { isRpg };

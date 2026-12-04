// World view: the side panels added in 0.3.0. "Society" (factions with their resources and
// stances, crowds, ongoing states) at city scale and up, "Timeline" (checkpoints, save, rewind)
// and "You" (the player's turn in "Live in it": what they see, suggested moves, free text).
// Each panel is { el, refresh() } and reads the engine through core/sim-view.js and
// core/sim-player.js; every change runs through the runner.
//
// `v` is the view context: { app, getProject, runner, refresh(), root, render(), changeRole() }.

import { h, clear, Button, TextArea, Meter, confirmDialog, toast, icon } from './kit.js';
import { societyView, timelineView } from '../core/sim-view.js';
import { checkpointLimits } from '../core/sim.js';
import { checkpoint, rewind } from '../core/sim-god.js';
import { playerView, playerOptions, suggestPlayerActions, playerTurn } from '../core/sim-player.js';

const RES_LABEL = { treasury: 'Treasury', food: 'Food', force: 'Force', influence: 'Influence' };
const KIND_LABEL = { auto: 'Auto', manual: 'Saved', skip: 'Before a skip', rewind: 'Rewind' };
const fmtInt = (n) => Number(n || 0).toLocaleString('en');

// ---------- society ----------

/** Factions, crowds and ongoing states of the active world. */
export function createSocietyPanel(app, { getProject }) {
  const el = h('div.world-society');
  const refresh = () => {
    clear(el);
    const p = getProject();
    if (!p || !p.sim) return;
    const s = societyView(p);
    if (!s.factions.length && !s.crowds.length) {
      el.appendChild(h('p.world-faint.world-society-empty', null, s.actors
        ? 'No factions here yet. Add codex entries of type faction (or let a newcomer found one) and they start acting next turn.'
        : 'Factions and crowds act at city scale and up. A war declared from the god tools still brings two factions to life here.'));
      return;
    }
    if (s.states.length) {
      el.appendChild(h('section.world-soc-sec', null,
        h('h3.world-soc-h', null, 'Happening now'),
        h('ul.world-states', null, s.states.map((st) => h('li.world-state', { dataset: { kind: st.kind } },
          h('strong', null, st.kind), st.place ? ` in ${st.place}` : ' everywhere', h('span.world-faint', null, ` · severity ${st.severity}`))))));
    }
    if (s.factions.length) {
      el.appendChild(h('section.world-soc-sec', null,
        h('h3.world-soc-h', null, 'Factions'),
        ...s.factions.map((f) => {
          const meters = f.resources.map((r) => {
            const m = Meter({ label: r.label || RES_LABEL[r.id] || r.id, value: r.value, max: 100, tone: r.value < 15 ? 'danger' : r.value < 30 ? 'warn' : 'accent', format: (x) => String(Math.round(x)) });
            return h('div.world-fac-res', { dataset: { res: r.id } }, m);
          });
          return h('article.world-faction', { dataset: { factionId: f.id } },
            h('header.world-fac-head', null,
              h('strong.world-fac-name', null, f.name),
              h('span.world-faint', null, [f.leader ? `led by ${f.leader.name}` : '', `${f.members} ${f.members === 1 ? 'member' : 'members'}`].filter(Boolean).join(' · '))),
            f.goal ? h('p.world-fac-goal', null, f.goal) : null,
            h('div.world-fac-meters', null, meters),
            f.lastAction ? h('p.world-fac-last', null, h('span.world-faint', null, 'Last move: '), f.lastAction) : null,
            f.holds.length ? h('p.world-fac-holds', null, h('span.world-faint', null, 'Holds: '), f.holds.join(', ')) : null,
            f.stances.length ? h('ul.world-stances', null, f.stances.map((st) => h('li.world-stance', { dataset: { war: String(st.war) } },
              st.war ? icon('swords', { size: 13 }) : null,
              h('span.world-stance-name', null, st.name),
              h('span.world-stance-label', null, st.label),
              h('span.world-faint', null, ` tension ${st.tension}`)))) : null);
        })));
    }
    if (s.crowds.length) {
      el.appendChild(h('section.world-soc-sec', null,
        h('h3.world-soc-h', null, 'Crowds'),
        h('ul.world-crowds', null, s.crowds.map((c) => h('li.world-crowd', { dataset: { locId: c.id } },
          h('div.world-crowd-head', null, h('strong', null, c.name), h('span.world-faint', null, ` ${fmtInt(c.population)} people${c.ruler ? ` · ${c.ruler}` : ''}`)),
          h('div.world-crowd-stats', null,
            h('span', null, `mood ${c.mood}`), h('span', null, `wealth ${c.wealth}`), h('span', null, `loyalty ${c.loyalty}`),
            c.traits.length ? h('span.world-faint', null, c.traits.join(', ')) : null))))));
    }
  };
  return { el, refresh };
}

// ---------- timeline ----------

/** Checkpoints with Save and (in "Play god") Rewind. */
export function createTimelinePanel(v) {
  const el = h('div.world-timeline');
  const refresh = () => {
    clear(el);
    const p = v.getProject();
    if (!p || !p.sim) return;
    const sim = p.sim;
    const god = sim.role === 'god';
    const list = timelineView(p);
    const lim = checkpointLimits(sim);
    const save = Button({
      label: 'Save a checkpoint', icon: 'bookmark', size: 'sm', class: 'world-cp-save',
      onClick: async () => {
        try {
          await v.runner.lock(() => checkpoint(v.getProject()));
        } catch (err) { v.app.showError(err); return; }
        v.app.saveProject();
        toast('Checkpoint saved.', { tone: 'ok' });
        refresh();
      }
    });
    el.appendChild(h('div.world-cp-head', null, save,
      h('p.world-faint', null, `${list.length} of ${lim.max} kept${lim.every ? ` · one every ${lim.every} turns` : ''}. ${god ? 'Rewind forgets everything after the checkpoint.' : 'Rewinding needs "Play god".'}`)));
    if (!list.length) { el.appendChild(h('p.world-faint', null, 'No checkpoints yet.')); return; }
    el.appendChild(h('ol.world-cps', null, list.map((c) => h('li.world-cp', { dataset: { cpId: c.id, kind: c.kind } },
      h('div.world-cp-text', null,
        h('strong.world-cp-when', null, c.when),
        h('span.world-faint', null, ` · ${KIND_LABEL[c.kind] || c.kind} · turn ${c.tick}`),
        c.label && c.label !== c.when ? h('div.world-cp-label', null, c.label) : null),
      Button({
        label: 'Rewind', icon: 'undo', size: 'sm', variant: 'quiet', class: 'world-cp-rewind', disabled: !god,
        title: god ? 'Go back to this moment' : 'Switch to "Play god" to rewind',
        onClick: async () => {
          const ok = await confirmDialog({ title: `Rewind to ${c.when}?`, body: 'Everything after this checkpoint is forgotten, including later checkpoints.', confirmLabel: 'Rewind', danger: true });
          if (!ok) return;
          await v.runner.pause();
          try {
            await v.runner.lock(() => rewind(v.getProject(), c.id));
          } catch (err) { v.app.showError(err); return; }
          await v.app.saveProject();
          // The feed, map and panels redraw from the restored world (the log was replaced).
          v.render();
        }
      })))));
  };
  return { el, refresh };
}

// ---------- the player ----------

/** "Live in it": the player's view and turn. */
export function createPlayerPanel(v) {
  const el = h('div.world-player');
  let suggestions = null; // model suggestions for the current turn, until the next turn
  let lastReply = null;
  let text = '';

  const act = async (action) => {
    const res = await v.runner.act('Your turn', (signal) => playerTurn(v.app.ctx, v.getProject(), action, { signal }));
    if (!res) return;
    suggestions = null;
    lastReply = res.reply;
    text = '';
    refresh({ force: true });
  };

  function refresh({ force = false } = {}) {
    // A tick redraws the panel; never while the player is typing their move.
    const active = globalThis.document && globalThis.document.activeElement;
    if (!force && active && el.contains(active) && active.matches('textarea')) return;
    clear(el);
    const p = v.getProject();
    if (!p || !p.sim) return;
    const sim = p.sim;
    if (sim.role !== 'live') {
      el.appendChild(h('div.world-player-off', null,
        h('p', null, 'In "Live in it" you are one of them: each move you make is a turn, the people there react, and everyone remembers what you did.'),
        Button({ label: 'Live in it', icon: 'user', size: 'sm', variant: 'primary', class: 'world-player-start', onClick: (e) => v.changeRole('live', e.currentTarget) })));
      return;
    }
    let view;
    try { view = playerView(p); } catch (err) {
      el.appendChild(h('p.world-faint', null, err.message || String(err)));
      el.appendChild(Button({ label: 'Pick someone', icon: 'user', size: 'sm', class: 'world-player-pick', onClick: (e) => v.changeRole('live', e.currentTarget, { pick: true }) }));
      return;
    }
    const options = suggestions || playerOptions(p);
    const input = TextArea({
      rows: 2, autosize: true, value: text, class: 'world-player-input', ariaLabel: 'What you do or say',
      placeholder: 'Go to the kitchen. Tell Mara I am leaving. "Is anyone there?" Take the key.',
      onInput: (t) => { text = t; }, onSubmit: () => send()
    });
    const send = () => {
      const t = input.getValue().trim();
      if (!t) { toast('Write what you do or say first.', { tone: 'warn' }); return; }
      act({ kind: 'free', text: t });
    };
    // h() drops null children; Element.append would print them, so the parts go through h().
    el.appendChild(h('div.world-player-body', null,
      h('header.world-player-head', null,
        h('div', null,
          h('strong.world-player-name', null, view.name),
          h('div.world-faint', null, `${view.location ? view.location.name : 'Somewhere'} · ${view.time}`)),
        Button({ label: 'Be someone else', icon: 'user', size: 'sm', variant: 'quiet', class: 'world-player-pick', onClick: (e) => v.changeRole('live', e.currentTarget, { pick: true }) })),
      h('p.world-player-doing', null, view.agent.activity ? `You are ${view.agent.activity}.` : ''),
      view.here.length
        ? h('ul.world-player-here', null, view.here.map((o) => h('li', null, h('strong', null, o.name), h('span.world-faint', null, ` ${o.activity || ''}${o.feel ? ` · ${o.feel} you` : ''}`))))
        : h('p.world-faint', null, 'Nobody else is here.'),
      lastReply && lastReply.text !== undefined ? h('blockquote.world-player-reply', null, h('strong', null, `${lastReply.name}: `), lastReply.text ? `"${lastReply.text}"` : '', lastReply.action ? h('em', null, ` ${lastReply.action}`) : null) : null,
      h('div.world-player-opts', { role: 'group', 'aria-label': 'What you could do' },
        options.map((o) => Button({ label: o.label, size: 'sm', class: 'world-player-opt', disabled: () => v.runner.busy.get(), onClick: () => act(o) }))),
      h('div.world-player-free', null, input,
        h('div.world-player-actions', null,
          Button({ label: 'Do it', icon: 'send', size: 'sm', variant: 'primary', class: 'world-player-send', disabled: () => v.runner.busy.get(), onClick: send }),
          Button({
            label: 'Suggest', icon: 'sparkles', size: 'sm', variant: 'quiet', class: 'world-player-suggest', title: 'Ideas for your next move (one model call; free in rules mode)',
            onClick: async () => {
              const list = await v.app.task('Thinking of what you could do', (signal) => suggestPlayerActions(v.app.ctx, v.getProject(), { signal }), { silent: true, retry: false }).catch((err) => { v.app.showError(err); return null; });
              if (Array.isArray(list) && list.length) { suggestions = list; refresh({ force: true }); }
            }
          }))),
      view.recent.length ? h('section.world-player-recent', null,
        h('h3.world-soc-h', null, 'Lately'),
        h('ul', null, view.recent.slice(-6).map((e) => h('li', null, e.text)))) : null));
  }
  return { el, refresh };
}

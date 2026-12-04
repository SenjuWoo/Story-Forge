// World view: the character inspector and the place panel. Both read the engine's views
// (agentView, recentEvents, scoreMemories) on every refresh and never cache sim objects, because
// a rolled-back tick replaces them. Actions are handed back to the view, which runs them through
// the runner's lock.

import { h, clear, Button, IconButton, Meter, Badge, TextInput, icon } from './kit.js';
import { LivingFrame, makeImage } from './media.js';
import { agentView, recentEvents, scoreMemories, simTime } from '../core/sim.js';
import { locationImageRequest } from '../core/images.js';
import { NEEDS } from '../data/index.js';
import { formatRoute } from './router.js';
import { initials, hueFor, moodTone, needTone, stampLabel, clockLabel, slotLabel, eventKind } from './world-model.js';

const section = (title, ...body) => h('section.world-sec', null, h('h3.world-sec-title', null, title), ...body);

/** A -100..100 bar with the zero in the middle. */
function biBar(label, value) {
  const v = Math.max(-100, Math.min(100, Math.round(Number(value) || 0)));
  return h('div.world-bibar', { role: 'meter', 'aria-label': label, 'aria-valuemin': '-100', 'aria-valuemax': '100', 'aria-valuenow': String(v) },
    h('span.world-bibar-label', null, label),
    h('span.world-bibar-track', null,
      h('span.world-bibar-fill', { dataset: { sign: v < 0 ? 'neg' : 'pos' }, style: { '--w': `${Math.abs(v) / 2}%` } })),
    h('span.world-bibar-value.mono', null, v > 0 ? `+${v}` : String(v)));
}

/**
 * The character inspector.
 * @param {object} app
 * @param {{ getProject: () => object, onAgent: (id: string) => void, onPlace: (id: string) => void, onWhy: (ev: object) => void,
 *   actions: { whisper(id: string), move(id: string, anchor: HTMLElement), need(id: string, needId: string), goal(id: string), possess(id: string) } }} opts
 */
export function createInspector(app, { getProject, onAgent, onPlace, onWhy, actions }) {
  let charId = null;
  let query = '';
  let portrait = null;
  let portraitId = null;
  const body = h('div.world-insp-body');
  const memList = h('ol.world-mems');
  const search = TextInput({
    type: 'search', placeholder: 'Search their memories', size: 'sm', ariaLabel: 'Search memories',
    onInput: (v) => { query = v; renderMemories(); }
  });
  const el = h('section.world-insp', { 'aria-label': 'Character' }, body);

  const renderMemories = () => {
    clear(memList);
    const project = getProject();
    const sim = project.sim;
    const agent = sim && sim.agents[charId];
    if (!agent) return;
    const nowT = simTime(sim).t;
    // scoreMemories (and agentView.topMemories) return { memory, score, ... } records.
    const ranked = query.trim()
      ? scoreMemories(agent.memories, { nowT, query, top: 12, touch: false })
      : (agentView(project, charId) || { topMemories: [] }).topMemories;
    const mems = ranked.map((r) => (r && r.memory ? r.memory : r)).filter((m) => m && m.text);
    if (!mems.length) {
      memList.appendChild(h('li.world-mem.is-none', null, query.trim() ? 'Nothing they remember matches that.' : 'No memories yet.'));
      return;
    }
    for (const m of mems) {
      memList.appendChild(h('li.world-mem', { dataset: { kind: m.kind } },
        h('div.world-mem-meta', null,
          Badge({ label: m.kind, tone: m.kind === 'thought' || m.kind === 'reflection' ? 'accent' : 'neutral' }),
          h('span.world-mem-time', null, stampLabel(m.t)),
          h('span.world-mem-imp', { 'aria-label': `Importance ${m.importance} of 10`, 'data-tip': `Importance ${m.importance}/10` },
            h('span.world-mem-imp-fill', { style: { '--w': `${Math.max(1, Math.min(10, m.importance)) * 10}%` } }))),
        h('p.world-mem-text', null, m.text)));
    }
  };

  const render = () => {
    clear(body);
    const project = getProject();
    if (!charId || !project.sim) {
      body.appendChild(h('div.world-insp-none', null, icon('user', { size: 22 }), h('p', null, 'Pick a character on the map or in the feed to see what they are thinking.')));
      return;
    }
    const v = agentView(project, charId);
    if (!v) {
      body.appendChild(h('div.world-insp-none', null, h('p', null, 'This character is not part of the world any more.')));
      return;
    }
    const { entry, agent, location, here, relations } = v;
    if (portraitId !== (entry.imageAssetId || null)) {
      if (portrait) portrait.destroy();
      portraitId = entry.imageAssetId || null;
      portrait = portraitId ? LivingFrame(app, { assetId: portraitId, interactive: false, label: entry.name, class: 'world-insp-img' }) : null;
    }
    const face = h('div.world-insp-face', { style: { '--hue': String(hueFor(entry.id)) }, dataset: { mood: moodTone(agent.mood) } },
      h('span.world-insp-initials', { 'aria-hidden': 'true' }, initials(entry.name)), portrait ? portrait.el : null);
    const doing = agent.asleep ? 'asleep' : (agent.activity || 'taking stock');
    const head = h('header.world-insp-head', null, face,
      h('div.world-insp-id', null,
        h('h2.world-insp-name', null, entry.name),
        h('p.world-insp-doing', null,
          location ? h('button.world-link', { type: 'button', onClick: () => onPlace(location.id) }, location.name) : h('span', null, 'Nowhere'),
          h('span', null, ` · ${doing}`)),
        h('p.world-insp-mood', null, h('span.world-mood-dot', { dataset: { mood: moodTone(agent.mood) } }), agent.mood || 'unreadable')));

    const last = recentEvents(project.sim, { charId, count: 30 }).reverse().find((e) => e.actorId === charId && (e.type === 'action' || e.type === 'move'));
    const lastBlock = last
      ? h('div.world-insp-last', null,
        h('span.world-insp-last-time', null, clockLabel(last.t)),
        h('span.world-insp-last-text', null, last.text),
        h('button.world-why', { type: 'button', onClick: () => onWhy(last) }, 'Why?'))
      : null;

    const goal = section('Goal and plan',
      h('p.world-insp-goal', null, agent.goal || 'No goal yet.'),
      lastBlock);

    const needs = section('Needs', h('div.world-needs', null, NEEDS.map((n) => {
      const value = Math.round(Number(agent.needs[n.id]) || 0);
      const m = Meter({ label: n.name, value, max: 100, tone: needTone(n.id, value), format: (x) => String(Math.round(x)) });
      return h('div.world-need', null, m,
        IconButton({ icon: 'sliders', title: `Set ${n.name.toLowerCase()}`, size: 'sm', tipPos: 'left', onClick: () => actions.need(charId, n.id) }));
    })));

    const rels = section('Relations', relations.length
      ? h('ul.world-rels', null, relations.map((r) => h('li.world-rel', null,
        h('div.world-rel-head', null,
          h('button.world-link', { type: 'button', onClick: () => onAgent(r.charId) }, r.name),
          r.words ? h('span.world-rel-words', null, r.words) : null),
        biBar('Affinity', r.affinity), biBar('Trust', r.trust), biBar('Attraction', r.attraction),
        r.note ? h('p.world-rel-note', null, r.note) : null)))
      : h('p.world-faint', null, 'No feelings about anyone yet.'));

    const mems = section('Memories', search, memList);

    const minute = simTime(project.sim).minute;
    const locName = (id) => ((project.codex || []).find((e) => e.id === id) || {}).name || '';
    const plan = section('Today', h('ol.world-plan', null, (agent.plan || []).map((s) => h('li.world-slot', { 'aria-current': minute >= s.start && minute < s.end ? 'true' : 'false' },
      h('span.world-slot-time.mono', null, slotLabel(s)),
      h('span.world-slot-what', null, s.activity || 'free time'),
      s.locationId ? h('span.world-slot-where', null, locName(s.locationId)) : null))));

    const hereLine = here.length
      ? h('p.world-insp-here', null, 'With ', ...here.flatMap((e, i) => [i ? ', ' : '', h('button.world-link', { type: 'button', onClick: () => onAgent(e.id) }, e.name)]))
      : null;

    const acts = h('div.world-insp-actions', null,
      Button({ label: 'Step into them', icon: 'user', variant: 'primary', size: 'sm', class: 'world-possess', onClick: () => actions.possess(charId) }),
      Button({ label: 'Whisper', icon: 'sparkles', size: 'sm', class: 'world-whisper', onClick: () => actions.whisper(charId) }),
      Button({ label: 'Move to', icon: 'map', size: 'sm', class: 'world-move', onClick: (e) => actions.move(charId, e.currentTarget) }),
      Button({ label: 'Give a goal', icon: 'flame', size: 'sm', class: 'world-goal', onClick: () => actions.goal(charId) }),
      h('a.world-codex-link', { href: formatRoute('codex', project.id, { rest: [charId] }) }, icon('book', { size: 14 }), 'Codex entry'));

    for (const node of [head, hereLine, acts, goal, needs, mems, rels, plan]) if (node) body.appendChild(node);
    renderMemories();
  };

  return {
    el,
    get charId() { return charId; },
    show(id) { charId = id; query = ''; search.setValue(''); render(); },
    refresh() {
      if (!charId) return;
      const focused = el.contains(document.activeElement) && document.activeElement === search;
      render();
      if (focused) search.focus();
    },
    destroy() { if (portrait) portrait.destroy(); }
  };
}

/**
 * The place panel.
 * @param {object} app
 * @param {{ getProject: () => object, onAgent: (id: string) => void, onHappen: (locId: string) => void, onWatch: (locId: string) => void }} opts
 */
export function createPlacePanel(app, { getProject, onAgent, onHappen, onWatch, onPainted = () => {} }) {
  let locId = null;
  let frame = null;
  let frameId = null;

  /** Paint the place with the image engine (media.js files it in the gallery and saves). */
  const paint = async (loc) => {
    const project = getProject();
    const id = await makeImage(app, locationImageRequest(project, app.presets, loc), {
      label: `Painting ${loc.name}`, caption: loc.name, link: { type: 'entry', id: loc.id }, project
    });
    if (!id) return;
    loc.imageAssetId = id;
    app.saveProject();
    onPainted(loc.id);
  };
  const body = h('div.world-place-body');
  const el = h('section.world-place', { 'aria-label': 'Place' }, body);

  const render = () => {
    clear(body);
    const project = getProject();
    const loc = (project.codex || []).find((e) => e.id === locId && e.type === 'location');
    if (!loc || !project.sim) {
      body.appendChild(h('div.world-insp-none', null, icon('map', { size: 22 }), h('p', null, 'Pick a place on the map to see who is there and what happened.')));
      return;
    }
    if (frameId !== (loc.imageAssetId || null)) {
      if (frame) frame.destroy();
      frameId = loc.imageAssetId || null;
      frame = frameId ? LivingFrame(app, { assetId: frameId, interactive: false, label: loc.name, hint: loc.fields.visual || loc.fields.description }) : null;
    }
    const sim = project.sim;
    const chars = (project.codex || []).filter((e) => e.type === 'character' && sim.agents[e.id] && sim.agents[e.id].locationId === loc.id);
    const watched = sim.settings.focusLocationId === loc.id;
    const f = loc.fields || {};
    // h() skips null children, native append() would print "null": build the list through h().
    body.appendChild(h('div.world-place-stack', null,
      frame
        ? h('div.world-place-art', null, frame.el)
        : h('div.world-place-art.is-empty', null,
          h('div.world-place-art-empty', { 'aria-hidden': 'true' }, icon('image', { size: 20 })),
          Button({ label: 'Paint this place', icon: 'image', size: 'sm', variant: 'quiet', class: 'world-paint', onClick: () => paint(loc) })),
      h('header.world-place-head', null,
        h('h2.world-insp-name', null, loc.name),
        h('p.world-faint', null, f.kind || 'place')),
      f.description ? h('p.world-place-desc', null, f.description) : null,
      f.atmosphere ? h('p.world-place-atmo', null, f.atmosphere) : null,
      h('div.world-insp-actions', null,
        Button({ label: 'Something happens here', icon: 'zap', size: 'sm', variant: 'primary', class: 'world-happen', onClick: () => onHappen(loc.id) }),
        Button({ label: watched ? 'Watching this place' : 'Watch this place', icon: 'eye', size: 'sm', class: 'world-watch', title: 'Characters here get the director\'s attention first', onClick: () => onWatch(loc.id) })),
      section(`Here now (${chars.length})`, chars.length
        ? h('ul.world-here', null, chars.map((c) => {
          const a = sim.agents[c.id];
          return h('li', null, h('button.world-here-item', { type: 'button', onClick: () => onAgent(c.id) },
            h('span.world-mini', { style: { '--hue': String(hueFor(c.id)) }, dataset: { mood: moodTone(a.mood) } }, initials(c.name)),
            h('span.world-here-name', null, c.name),
            h('span.world-faint', null, a.asleep ? 'asleep' : (a.activity || ''))));
        }))
        : h('p.world-faint', null, 'Nobody is here right now.')),
      section('Lately here', (() => {
        const evs = recentEvents(sim, { locationId: loc.id, count: 12 }).reverse();
        return evs.length
          ? h('ol.world-place-events', null, evs.map((e) => h('li', { dataset: { kind: eventKind(e) } },
            h('span.world-ev-time', null, stampLabel(e.t)), h('span', null, e.text))))
          : h('p.world-faint', null, 'Nothing has happened here yet.');
      })())));
  };

  return {
    el,
    get locId() { return locId; },
    show(id) { locId = id; render(); },
    refresh() { if (locId) render(); },
    destroy() { if (frame) frame.destroy(); }
  };
}

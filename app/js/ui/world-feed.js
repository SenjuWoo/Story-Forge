// World view: the live event feed. Events arrive incrementally (no re-render per tick), grouped by
// sim hour, with talk lines at the same minute and place gathered into one conversation. Filter by
// character or place; only the last LIMIT matching events render, older ones load on demand.

import { h, clear, Select, icon } from './kit.js';
import { parseTalk, eventKind, matchesFilter, hourKey, hourLabel, clockLabel, initials, hueFor } from './world-model.js';

const LIMIT = 200;
const KIND_LABEL = {
  action: 'Action', move: 'Moves', speech: 'Conversation', world: 'World event', user: 'Your hand',
  thought: 'Whisper', reflection: 'Reflection', system: 'Notice'
};
const KIND_ICON = {
  action: 'dot', move: 'arrow-right', speech: 'speech-bubble', world: 'globe', user: 'wand',
  thought: 'sparkles', reflection: 'feather', system: 'info'
};

/**
 * Build the feed.
 * @param {object} app
 * @param {{ getProject: () => object, onAgent: (id: string) => void, onPlace: (id: string) => void,
 *   onWhy: (ev: object) => void, onNoveliseFrom: (t: number) => void }} opts
 * @returns {{ el: HTMLElement, sync(): void, reset(): void, setFilter(f: { charId?: string|null, locationId?: string|null }): void, refreshOptions(): void }}
 */
export function createFeed(app, { getProject, onAgent, onPlace, onWhy, onNoveliseFrom }) {
  let filter = { charId: null, locationId: null };
  let limit = LIMIT;
  let lastId = null;
  let lastGroup = null; // { key, el, list }
  let lastTalk = null;  // { t, loc, el, linesEl }
  let rendered = 0;

  const list = h('div.world-feed-list', { role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  const older = h('button.world-feed-older', { type: 'button', hidden: true, onClick: () => { limit += LIMIT; renderAll(); } }, 'Show older events');
  const emptyEl = h('div.world-feed-empty', { hidden: true },
    h('strong', null, 'Nothing has happened yet.'),
    h('span', null, 'Press Play to let the world run, or Step to move it on by one tick.'));
  const scroller = h('div.world-feed-scroll.scroll', null, older, list, emptyEl);

  const charSelect = Select({ value: '', options: [], ariaLabel: 'Filter by character', size: 'sm', onChange: (v) => { filter.charId = v || null; renderAll(); } });
  const placeSelect = Select({ value: '', options: [], ariaLabel: 'Filter by place', size: 'sm', onChange: (v) => { filter.locationId = v || null; renderAll(); } });
  const el = h('section.world-feed', { 'aria-label': 'What is happening' },
    h('div.world-feed-filters', null, icon('filter', { size: 14 }), charSelect, placeSelect),
    scroller);

  const entries = () => (getProject().codex || []);
  const nameOf = (id) => (entries().find((e) => e.id === id) || {}).name || '';
  const charByName = (name) => {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return null;
    const chars = entries().filter((e) => e.type === 'character');
    return chars.find((c) => c.name.toLowerCase() === n)
      || chars.find((c) => c.name.toLowerCase().split(/\s+/).includes(n.split(/\s+/)[0]))
      || null;
  };

  const refreshOptions = () => {
    const chars = entries().filter((e) => e.type === 'character' && e.enabled !== false);
    const locs = entries().filter((e) => e.type === 'location' && e.enabled !== false);
    charSelect.setOptions([{ value: '', label: 'Everyone' }, ...chars.map((c) => ({ value: c.id, label: c.name }))]);
    placeSelect.setOptions([{ value: '', label: 'Everywhere' }, ...locs.map((l) => ({ value: l.id, label: l.name }))]);
    charSelect.setValue(filter.charId || '');
    placeSelect.setValue(filter.locationId || '');
  };

  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 64;

  const miniToken = (id) => {
    const name = nameOf(id);
    if (!name) return null;
    return h('button.world-mini', {
      type: 'button', style: { '--hue': String(hueFor(id)) }, 'aria-label': `Inspect ${name}`, 'data-tip': name,
      onClick: () => onAgent(id)
    }, initials(name));
  };

  const placeChip = (locId) => {
    const name = locId ? nameOf(locId) : '';
    if (!locId) return h('span.world-ev-place.is-all', null, 'Everywhere');
    if (!name) return null;
    return h('button.world-ev-place', { type: 'button', onClick: () => onPlace(locId) }, name);
  };

  const newGroup = (key) => {
    const items = h('div.world-group-items');
    const head = h('div.world-group-head', null,
      h('span.world-group-label', null, hourLabel(key)),
      h('button.world-group-novel', { type: 'button', 'data-tip': 'Novelise from here', 'data-tip-pos': 'left', 'aria-label': `Novelise from ${hourLabel(key)}`, onClick: () => onNoveliseFrom(key * 60) },
        icon('feather', { size: 13 })));
    const g = h('section.world-group', { dataset: { hour: String(key) } }, head, items);
    list.appendChild(g);
    lastGroup = { key, el: g, list: items };
    lastTalk = null;
  };

  const talkLine = (ev) => {
    const talk = parseTalk(ev.text);
    if (!talk) return h('p.world-line.is-narration', null, ev.text);
    const who = charByName(talk.speaker);
    return h('p.world-line', null,
      who ? h('button.world-speaker', { type: 'button', onClick: () => onAgent(who.id) }, talk.speaker) : h('span.world-speaker', null, talk.speaker),
      talk.to ? h('span.world-line-to', null, ` to ${talk.to}`) : null,
      h('span.world-line-text', null, `“${talk.line}”`),
      talk.action ? h('span.world-line-action', null, ` ${talk.action}`) : null);
  };

  const appendEvent = (ev) => {
    const key = hourKey(ev.t);
    if (!lastGroup || lastGroup.key !== key) newGroup(key);
    const kind = eventKind(ev);
    if (ev.type === 'talk' && lastTalk && lastTalk.t === ev.t && lastTalk.loc === ev.locationId && lastGroup.list.lastElementChild === lastTalk.el) {
      lastTalk.linesEl.appendChild(talkLine(ev));
      for (const id of [ev.actorId, ev.targetId]) {
        if (id && !lastTalk.actors.has(id)) { lastTalk.actors.add(id); const m = miniToken(id); if (m) lastTalk.actorsEl.appendChild(m); }
      }
      rendered++;
      return;
    }
    const actors = [ev.actorId, ev.targetId].filter(Boolean);
    const actorsEl = h('span.world-ev-actors', null, actors.map(miniToken));
    const meta = h('div.world-ev-meta', null,
      h('span.world-ev-kind', { 'aria-label': KIND_LABEL[kind] || kind, 'data-tip': KIND_LABEL[kind] || kind }, icon(KIND_ICON[kind] || 'dot', { size: 12 })),
      h('time.world-ev-time', null, clockLabel(ev.t)),
      placeChip(ev.locationId),
      actorsEl);
    let body;
    if (ev.type === 'talk') {
      const linesEl = h('div.world-lines', null, talkLine(ev));
      body = linesEl;
      const item = h('article.world-ev', { dataset: { kind, evId: ev.id } }, meta, body);
      lastGroup.list.appendChild(item);
      lastTalk = { t: ev.t, loc: ev.locationId, el: item, linesEl, actorsEl, actors: new Set(actors) };
      rendered++;
      return;
    }
    body = h('p.world-ev-text', null, ev.text);
    if ((ev.type === 'action' || ev.type === 'move') && ev.actorId) {
      meta.appendChild(h('button.world-why', { type: 'button', 'aria-label': `Why? ${ev.text}`, onClick: () => onWhy(ev) }, 'Why?'));
    }
    const item = h('article.world-ev', { dataset: { kind, evId: ev.id } }, meta, body);
    lastGroup.list.appendChild(item);
    lastTalk = null;
    rendered++;
  };

  function renderAll() {
    clear(list);
    lastGroup = null;
    lastTalk = null;
    rendered = 0;
    const sim = getProject().sim;
    const log = sim ? sim.log : [];
    const matching = log.filter((e) => matchesFilter(e, filter));
    const shown = matching.slice(-limit);
    older.hidden = matching.length <= shown.length;
    older.textContent = `Show older events (${matching.length - shown.length} more)`;
    for (const ev of shown) appendEvent(ev);
    lastId = log.length ? log[log.length - 1].id : null;
    emptyEl.hidden = rendered > 0;
    scroller.scrollTop = scroller.scrollHeight;
    // The list may not be laid out yet (first render happens before the panel is attached).
    setTimeout(() => { scroller.scrollTop = scroller.scrollHeight; }, 0);
  }

  /** Append whatever is new in the log since the last sync (re-renders after a rollback or trim). */
  const sync = () => {
    const sim = getProject().sim;
    const log = sim ? sim.log : [];
    const idx = lastId ? log.findIndex((e) => e.id === lastId) : -1;
    if ((lastId && idx < 0) || (!lastId && rendered)) { renderAll(); return; }
    const fresh = log.slice(idx + 1);
    if (!fresh.length) return;
    const follow = nearBottom();
    for (const ev of fresh) if (matchesFilter(ev, filter)) appendEvent(ev);
    lastId = log[log.length - 1].id;
    emptyEl.hidden = rendered > 0;
    if (rendered > limit + LIMIT / 2) { renderAll(); return; }
    if (follow) scroller.scrollTop = scroller.scrollHeight;
  };

  refreshOptions();
  renderAll();

  return {
    el,
    sync,
    reset: () => { lastId = null; limit = LIMIT; refreshOptions(); renderAll(); },
    setFilter(f = {}) {
      filter = { charId: f.charId === undefined ? filter.charId : f.charId, locationId: f.locationId === undefined ? filter.locationId : f.locationId };
      refreshOptions();
      renderAll();
    },
    refreshOptions,
    get count() { return rendered; }
  };
}

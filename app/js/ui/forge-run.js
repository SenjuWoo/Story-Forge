// The live forging screen: the stage list (status, streaming detail, elapsed, skip), the AI Horde
// queue line, Stop, and the world assembling itself as cards from the project the forge is
// building (title and logline, cast, places, lore, outline, the opening streaming in). After a
// stop or a failure it offers "Keep what was made" / "Discard".

import { h, signal, prose, Button, Spinner, icon, Badge } from './kit.js';
import { entriesOfType } from '../core/schema.js';
import { forgeProgress, runningStage, streamTail } from './forge-model.js';
import { elapsed } from './write-model.js';

/**
 * Build the forging screen.
 * @param {object} app
 * @param {{ stages: object, project: object, rev: object, detail: object, status: object, phase: object,
 *   started: number, premise: string, genreIds: string[], openingText: object,
 *   onSkip: (stageId: string) => void, onStop: () => void, onKeep: () => any, onDiscard: () => void }} s
 *   Signals: stages (rows), project (the project being built or null), rev (bumped on every event),
 *   detail (live streamed tail), status (queue text), phase ('forging'|'stopped'|'failed'|'saving'),
 *   openingText (streamed opening).
 * @returns {{ el: HTMLElement, dispose(): void }}
 */
export function ForgingScreen(app, s) {
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 1000);

  const stageIcon = (st) => {
    if (st.status === 'running') return Spinner({ size: 14, label: `${st.label} in progress` });
    const name = st.status === 'done' ? 'check' : st.status === 'failed' ? 'warn' : st.status === 'skipped' ? 'skip' : 'circle';
    return icon(name, { size: 14 });
  };

  const stageRow = (st) => {
    const running = st.status === 'running';
    return h('li.forge-stage', { dataset: { stage: st.id, status: st.status } },
      h('span.forge-stage-icon', { 'aria-hidden': 'true' }, stageIcon(st)),
      h('div.forge-stage-main', null,
        h('div.forge-stage-top', null,
          h('span.forge-stage-label', null, st.label),
          st.started ? h('span.forge-stage-time', null, () => elapsed((st.ended || now.get()) - st.started)) : null),
        st.detail ? h('p.forge-stage-detail', null, st.detail) : null,
        running && st.id !== 'opening' ? h('p.forge-stage-stream', null, () => streamTail(s.detail.get(), 160)) : null,
        st.items.length > 1 && st.status !== 'done' ? h('p.forge-stage-items', null, st.items.join(' · ')) : null),
      running
        ? () => (s.phase.get() === 'forging' ? Button({ label: 'Skip', size: 'sm', variant: 'quiet', class: 'forge-skip', title: 'Continue without this stage', onClick: () => s.onSkip(st.id) }) : null)
        : null);
  };

  const card = (title, sub, body, cls = '') => h('article.forge-card', { class: cls }, h('h4.forge-card-title', null, title),
    sub ? h('p.forge-card-sub', null, sub) : null, body ? h('p.forge-card-body', null, body) : null);

  const world = () => {
    s.rev.get();
    const p = s.project.get();
    const stages = s.stages.get();
    const doneOf = (id) => (stages.find((x) => x.id === id) || {}).status;
    if (!p) {
      return h('div.forge-world-wait', null, h('p.forge-world-premise.read', null, s.premise || 'Inventing a premise from nothing.'),
        h('p.faint', null, 'The world appears here as it is made.'));
    }
    const genres = (p.settings.genreIds || []).map((id) => app.presets.get('genre', id)).filter((g, i) => g && g.id === p.settings.genreIds[i]);
    const parts = [];
    const conceptReady = doneOf('concept') === 'done' || doneOf('concept') === 'failed' || p.logline;
    parts.push(h('section.forge-concept', { class: { 'is-waiting': !conceptReady } },
      h('p.forge-kicker', null, conceptReady ? (p.world.name || 'The story') : 'Shaping the concept…'),
      h('h2.forge-title', null, conceptReady ? p.title : (s.premise ? s.premise.slice(0, 80) : 'Untitled')),
      p.logline ? h('p.forge-logline', null, p.logline) : null,
      p.world.summary ? h('p.forge-summary', null, p.world.summary) : null,
      genres.length ? h('div.forge-genre-row', null, genres.map((g) => h('span.forge-genre', { style: { '--chip-accent': g.accent } }, h('span.forge-genre-dot', { 'aria-hidden': 'true' }), g.name))) : null));

    const cast = entriesOfType(p, 'character');
    if (cast.length || doneOf('characters') === 'running') {
      parts.push(h('section.forge-group', null, h('h3.forge-group-h', null, 'Cast', h('span.forge-count', null, String(cast.length))),
        h('div.forge-cards', null, cast.map((e) => card(e.name, [e.fields.role, e.fields.age].filter(Boolean).join(' · '), e.summary)),
          doneOf('characters') === 'running' ? h('div.forge-card.is-pending', { 'aria-hidden': 'true' }, Spinner({ size: 14 })) : null)));
    }
    const places = entriesOfType(p, 'location');
    if (places.length || doneOf('places') === 'running') {
      parts.push(h('section.forge-group', null, h('h3.forge-group-h', null, 'Places', h('span.forge-count', null, String(places.length))),
        h('div.forge-cards', null, places.map((e) => card(e.name, e.fields.kind, e.summary)),
          doneOf('places') === 'running' ? h('div.forge-card.is-pending', { 'aria-hidden': 'true' }, Spinner({ size: 14 })) : null)));
    }
    const lore = p.codex.filter((e) => ['lore', 'faction', 'item'].includes(e.type));
    if (lore.length) {
      parts.push(h('section.forge-group', null, h('h3.forge-group-h', null, 'Lore', h('span.forge-count', null, String(lore.length))),
        h('ul.forge-lore', null, lore.map((e) => h('li', null, h('strong', null, e.name), e.summary ? ` ${e.summary}` : '')))));
    }
    if (p.story.outline.length) {
      parts.push(h('section.forge-group', null, h('h3.forge-group-h', null, 'Outline', h('span.forge-count', null, String(p.story.outline.length))),
        h('ol.forge-outline', null, p.story.outline.map((b) => h('li', null, h('strong', null, b.title), b.summary ? h('span', null, b.summary) : null)))));
    }
    const op = s.openingText.get();
    if (op || doneOf('opening') === 'running') {
      parts.push(h('section.forge-group.forge-opening', null, h('h3.forge-group-h', null, 'Opening'),
        h('div.forge-opening-text.read', null, op ? prose(op) : h('p.faint', null, 'The first lines are coming…'))));
    }
    return parts;
  };

  const progress = () => `${Math.round(forgeProgress(s.stages.get()) * 100)}%`;

  const el = h('div.forge-run', { class: () => ({ [`is-${s.phase.get()}`]: true }) },
    h('header.forge-run-head', null,
      h('div.forge-run-titles', null,
        h('p.forge-kicker', null, () => {
          const ph = s.phase.get();
          if (ph === 'stopped') return 'Stopped';
          if (ph === 'failed') return 'The forge hit a wall';
          if (ph === 'saving') return 'Saving your story';
          const r = runningStage(s.stages.get());
          return r ? `Forging · ${r.label}` : 'Forging';
        }),
        h('h1.forge-run-title', null, () => { s.rev.get(); const p = s.project.get(); return (p && p.title && p.title !== 'Untitled story') ? p.title : 'Your story is taking shape'; })),
      h('div.forge-run-meta', null,
        h('span.forge-elapsed', { title: 'Elapsed' }, icon('clock', { size: 14 }), () => elapsed(now.get() - s.started)),
        () => (s.status.get() ? Badge({ label: s.status.get(), tone: 'warn', icon: 'users' }) : null),
        () => (s.phase.get() === 'forging'
          ? Button({ label: 'Stop', icon: 'stop', variant: 'danger', size: 'sm', class: 'forge-stop', title: 'Stop forging (Esc). You can keep what was made.', onClick: s.onStop })
          : null))),
    h('div.forge-progress', { role: 'progressbar', 'aria-label': 'Forging progress', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': () => String(Math.round(forgeProgress(s.stages.get()) * 100)) },
      h('span.forge-progress-fill', { style: () => ({ width: progress() }) })),
    () => {
      const ph = s.phase.get();
      if (ph !== 'stopped' && ph !== 'failed') return null;
      const has = !!s.project.get();
      return h('div.forge-halt', { role: 'alert' },
        h('p', null, ph === 'stopped' ? 'You stopped the forge.' : 'The forge could not finish.', ' ',
          has ? 'Everything made so far can still become your story.' : 'Nothing was made yet.'),
        h('div.forge-halt-actions', null,
          has ? Button({ label: 'Keep what was made', icon: 'check', variant: 'primary', class: 'forge-keep', onClick: s.onKeep }) : null,
          Button({ label: has ? 'Discard' : 'Back to the idea', icon: has ? 'trash' : 'arrow-left', variant: 'ghost', class: 'forge-discard', onClick: s.onDiscard })));
    },
    h('div.forge-run-body', null,
      h('ol.forge-stages', { 'aria-label': 'Stages' }, () => s.stages.get().map(stageRow)),
      h('div.forge-world', { 'aria-live': 'polite' }, world)));

  return { el, dispose: () => clearInterval(tick) };
}

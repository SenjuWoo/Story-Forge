// Stand-in for a view whose module is missing or failed to load/mount. Names the view, offers a
// way on, and shows the error text (when there is one) in a details element.

import { h, mount as mountNodes, clear, EmptyState } from '../kit.js';

const BLURBS = {
  forge: 'Turn an idea or a picture into a whole story world.',
  presets: 'Ratings, styles, genres, prompt stacks and your own tools.',
  write: 'The manuscript, beats and writing tools.',
  bible: 'Premise, world, style and outline.',
  play: 'Interactive roleplay and adventure.',
  vn: 'The story as a visual novel.',
  manga: 'Pages, panels and lettered balloons.',
  world: 'The living simulation of your cast.',
  codex: 'Characters, places, factions, items and lore.',
  gallery: 'Every picture of this story.',
  settings: 'Models, defaults, interface and data.',
  home: 'Your library.'
};

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ view: string, label?: string, error?: unknown, missing?: boolean }} params
 * @returns {() => void}
 */
export function mount(el, app, params = {}) {
  const label = params.label || params.view || 'This view';
  const err = params.error;
  const errText = err ? String((err && (err.stack || err.message)) || err) : '';
  const body = params.missing
    ? `${BLURBS[params.view] || ''} This part of Story Forge is not built yet.`.trim()
    : `${label} could not be opened because its code failed to load. The rest of the app still works.`;
  const root = h('section.shell-placeholder', { dataset: { placeholder: params.view || '' } },
    EmptyState({
      icon: params.missing ? 'sparkles' : 'warn',
      title: params.missing ? `${label} is on its way` : `${label} hit a problem`,
      body,
      action: { label: 'Back to the library', icon: 'home', onClick: () => app.navigate('#/home') },
      secondary: app.project && app.project.peek() && params.view !== 'write'
        ? { label: 'Open the manuscript', onClick: () => app.navigate('write') }
        : null
    }),
    errText ? h('details.shell-placeholder-error', null, h('summary', null, 'Error details'), h('pre.mono', null, errText)) : null);
  mountNodes(el, root);
  return () => clear(el);
}

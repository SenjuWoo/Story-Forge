// Settings > Data: where the library lives, export everything, import, reset onboarding, version,
// and a link to the in-app self-test.

import { h, Button, Badge, pickFile, toast, icon } from './kit.js';

function section(title, sub, ...children) {
  return h('section.set-section', null,
    h('header.set-section-head', null, h('h2.set-h', null, title), sub ? h('p.set-sub.dim', null, sub) : null),
    ...children);
}

/** Human description of where the library is stored. */
export function libraryLocation(app) {
  const kind = app.store && app.store.kind;
  if (kind === 'http') {
    const path = app.ping && (app.ping.library || app.ping.libraryPath);
    return path
      ? { title: 'On this PC, through the launcher', detail: String(path) }
      : { title: 'On this PC, through the launcher', detail: 'The library folder next to StoryForge.cmd (or the folder given with --library).' };
  }
  if (kind === 'idb') return { title: 'This browser (IndexedDB)', detail: 'Stays in this browser profile. Export regularly, or start Story Forge with the launcher to keep the library as files.' };
  return { title: 'Memory only', detail: 'Nothing is kept after this tab closes (offline demo or self-test).' };
}

/**
 * The Data tab.
 * @param {object} app
 */
export function dataPanel(app) {
  const loc = libraryLocation(app);
  const doImport = async () => {
    const files = await pickFile({ accept: '.json,.png,application/json,image/png', multiple: true });
    let last = null;
    for (const f of files) last = (await app.importProjectFile(f)) || last;
    if (last && files.length === 1) app.navigate(`#/p/${last.id}/write`);
  };
  const resetOnboarding = async () => {
    app.settings.onboarded = false;
    await app.saveSettings();
    const { showOnboarding } = await import('./views/onboarding.js');
    showOnboarding(app);
  };
  return h('div.set-data', null,
    section('Your library', null,
      h('div.set-location', null, icon(app.store && app.store.kind === 'http' ? 'folder' : 'save', { size: 18 }),
        h('div', null, h('strong', null, loc.title), h('p.dim.mono.set-path', null, loc.detail)),
        Badge({ label: app.isLauncher ? 'launcher' : 'static page', tone: app.isLauncher ? 'ok' : 'neutral' }))),
    section('Back up and move', 'One JSON file with every story, picture, preset and setting (never your API keys).',
      h('div.set-row', null,
        Button({ label: 'Export everything', icon: 'download', variant: 'ghost', onClick: () => app.exportLibrary().then(() => toast('Library exported', { tone: 'ok', ms: 2000 })) }),
        Button({ label: 'Import', icon: 'upload', variant: 'ghost', onClick: doImport, title: 'A library export, a story bundle or a character card' }))),
    section('First run', 'Walk through the three setup steps again.',
      h('div.set-row', null, Button({ label: 'Reset onboarding', icon: 'refresh', variant: 'ghost', onClick: resetOnboarding }))),
    section('About', null,
      h('p.dim', null, `Story Forge ${app.version}`, ' · ', h('a.set-link', { href: `${globalThis.location.pathname}?selftest=1`, target: '_blank', rel: 'noopener' }, 'Run self-test'),
        h('span.faint', null, ' (opens a new tab; uses a throwaway in-memory library)'))));
}

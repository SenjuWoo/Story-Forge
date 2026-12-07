// Visual novel tools: backlog, scene manager, pictures (paint missing backgrounds, paint sprites,
// per-item repaint / upload) and the standalone HTML export.

import {
  h, signal, onCleanup, Drawer, Button, IconButton, Menu, EmptyState, promptDialog, confirmDialog, toast, pickFile, downloadBlob
} from './kit.js';
import { getEntry, newVNScene } from '../core/schema.js';
import { sceneWithCharacter } from '../core/vn.js';
import { expressionImageRequest, locationImageRequest } from '../core/images.js';
import { buildVnPlayerHtml, collectAssetIds } from '../core/vn-export.js';
import { LivingFrame, makeImage, importImage } from './media.js';
import { backlogEntries, backgroundItems, spriteItems, duplicateScene } from './vn-logic.js';
import { EXPRESSIONS } from '../data/index.js';

/**
 * Backlog: every shown line; clicking one jumps the stage there.
 * @param {object} project
 * @param {object} scene
 * @param {(index: number) => void} onJump
 */
export function backlogDrawer(project, scene, onJump) {
  const items = backlogEntries(project, scene);
  const body = items.length
    ? h('ol.vn-log', { role: 'list' }, items.map((it) => h('li', null, h('button', {
      type: 'button', class: ['vn-log-item', `vn-log-item--${it.type}`, { 'is-current': it.index === scene.cursor }], dataset: { index: String(it.index) },
      onClick: () => { d.close(); onJump(it.index); }
    }, it.name ? h('span.vn-log-name', null, it.name) : null, h('span.vn-log-text', null, it.text)))))
    : h('p.dim', null, 'Nothing shown yet.');
  const d = Drawer({ side: 'right', title: 'Backlog', size: '480px', body, class: 'vn-log-drawer' });
  setTimeout(() => d.panel.querySelector('.vn-log-item.is-current')?.scrollIntoView?.({ block: 'center' }), 0);
  return d;
}

/**
 * Scene manager: open, create (empty, from a chapter, from a play session), rename, duplicate, delete.
 * @param {object} app
 * @param {object} project
 * @param {{ current: () => string|null, open: (id: string) => void, build: (source: { type: string, id: string }) => void, changed: () => void }} ctl
 */
export function sceneManager(app, project, ctl) {
  const rev = signal(0);
  const bump = () => { rev.set(rev.peek() + 1); ctl.changed(); };
  const chapters = project.story.chapters || [];
  const sessions = project.play.sessions || [];

  const newEmpty = () => {
    const scene = newVNScene({ title: `Scene ${project.vn.scenes.length + 1}` });
    project.vn.scenes.push(scene);
    project.vn.activeSceneId = scene.id;
    app.saveProject();
    d.close();
    ctl.open(scene.id);
  };
  const fromChapter = (e) => {
    if (!chapters.length) { toast('There is no chapter yet. Write one first.', { tone: 'info' }); return; }
    Menu(e.currentTarget, chapters.map((c, i) => ({ label: c.title || `Chapter ${i + 1}`, icon: 'book', onClick: () => { d.close(); ctl.build({ type: 'chapter', id: c.id }); } })), { label: 'From a chapter' });
  };
  const fromSession = (e) => {
    if (!sessions.length) { toast('There is no play session yet. Start one in Play.', { tone: 'info' }); return; }
    Menu(e.currentTarget, sessions.map((s) => ({ label: s.title || 'Session', icon: 'theater', onClick: () => { d.close(); ctl.build({ type: 'session', id: s.id }); } })), { label: 'From a play session' });
  };
  const withCharacter = (e) => {
    const chars = (project.codex || []).filter((x) => x.type === 'character' && x.enabled !== false && !(x.fields && x.fields.isPlayer));
    if (!chars.length) { toast('No characters yet. Add one in the Codex first.', { tone: 'info' }); return; }
    Menu(e.currentTarget, chars.slice(0, 24).map((c) => ({
      label: c.name, icon: 'user',
      onClick: () => {
        const scene = sceneWithCharacter(project, c);
        project.vn.scenes.push(scene);
        project.vn.activeSceneId = scene.id;
        app.saveProject();
        d.close();
        ctl.open(scene.id);
      }
    })), { label: 'Start with a character' });
  };
  const rename = async (scene) => {
    const t = await promptDialog({ title: 'Rename scene', label: 'Title', value: scene.title || '' });
    if (t === null) return;
    scene.title = t.trim() || scene.title;
    app.saveProject();
    bump();
  };
  const duplicate = (scene) => {
    const copy = duplicateScene(scene);
    project.vn.scenes.splice(project.vn.scenes.indexOf(scene) + 1, 0, copy);
    app.saveProject();
    bump();
  };
  const remove = async (scene) => {
    if (!(await confirmDialog({ title: `Delete “${scene.title || 'this scene'}”?`, body: `${scene.lines.length} lines will be gone.`, confirmLabel: 'Delete', danger: true }))) return;
    project.vn.scenes = project.vn.scenes.filter((s) => s !== scene);
    if (project.vn.activeSceneId === scene.id) project.vn.activeSceneId = (project.vn.scenes[0] || {}).id || null;
    app.saveProject();
    bump();
    if (ctl.current() === scene.id) ctl.open(project.vn.activeSceneId);
  };
  const source = (s) => {
    if (!s.sourceLink) return 'Written here';
    if (s.sourceLink.type === 'chapter') { const c = chapters.find((x) => x.id === s.sourceLink.id); return `From ${c ? c.title || 'a chapter' : 'a chapter'}`; }
    const ss = sessions.find((x) => x.id === s.sourceLink.id);
    return `From ${ss ? ss.title || 'a play session' : 'a play session'}`;
  };

  const body = h('div.vn-scenes', null,
    h('div.vn-scenes-new', null,
      Button({ label: 'From a chapter', icon: 'book', size: 'sm', class: 'vn-from-chapter', onClick: fromChapter }),
      Button({ label: 'From a session', icon: 'theater', size: 'sm', onClick: fromSession }),
      Button({ label: 'With a character', icon: 'user', size: 'sm', class: 'vn-from-character', onClick: withCharacter }),
      Button({ label: 'Empty', icon: 'plus', size: 'sm', class: 'vn-new-empty', onClick: newEmpty })),
    () => {
      rev.get();
      if (!project.vn.scenes.length) return h('p.dim', null, 'No scenes yet.');
      return h('ul.vn-scene-list', { role: 'list' }, project.vn.scenes.map((s) => h('li', { class: ['vn-scene-item', { 'is-active': s.id === ctl.current() }] },
        h('button', { type: 'button', class: 'vn-scene-hit', onClick: () => { d.close(); ctl.open(s.id); } },
          h('span.vn-scene-title', null, s.title || 'Untitled scene'),
          h('span.vn-scene-meta', null, `${s.lines.length} lines · ${source(s)}`)),
        IconButton({ icon: 'more', title: 'Scene actions', size: 'sm', tipPos: 'left', onClick: (e) => Menu(e.currentTarget, [
          { label: 'Rename', icon: 'edit', onClick: () => rename(s) },
          { label: 'Duplicate', icon: 'copy', onClick: () => duplicate(s) },
          { divider: true },
          { label: 'Delete', icon: 'trash', danger: true, onClick: () => remove(s) }
        ], { align: 'end' }) }))));
    });
  const d = Drawer({ side: 'left', title: 'Scenes', size: '360px', body, class: 'vn-scenes-drawer' });
  return d;
}

function setLocationPicture(project, scene, item, id) {
  if (item.locationId) {
    const loc = getEntry(project, item.locationId);
    if (loc) loc.imageAssetId = id;
  }
  for (const l of scene.lines) if (item.lineIds.includes(l.id)) l.assetId = id;
}

function setSprite(project, item, id) {
  const entry = getEntry(project, item.charId);
  if (!entry) return;
  if (!entry.fields.expressions || typeof entry.fields.expressions !== 'object') entry.fields.expressions = {};
  entry.fields.expressions[item.expression] = id;
}

function bgRequest(app, project, item) {
  const entry = item.locationId ? getEntry(project, item.locationId) : { id: item.key, type: 'location', name: item.name, summary: '', fields: { visual: item.visual || item.name, description: item.visual || '' } };
  return locationImageRequest(project, app.presets, entry);
}

function spriteRequest(app, project, item) {
  // Bust framing, painted from the character's portrait (look reference) when there is one.
  return expressionImageRequest(project, app.presets, getEntry(project, item.charId), item.expression);
}

/**
 * Paint every missing background or sprite of a scene as one stoppable task with progress.
 * @param {object} app
 * @param {object} project
 * @param {object} scene
 * @param {'backgrounds'|'sprites'} kind
 * @param {() => void} onEach called after each stored picture
 * @returns {Promise<number>} pictures made
 */
export async function paintMissing(app, project, scene, kind, onEach) {
  const items = (kind === 'backgrounds' ? backgroundItems(project, scene) : spriteItems(project, scene)).filter((it) => !it.assetId);
  if (!items.length) { toast(kind === 'backgrounds' ? 'Every background already has a picture.' : 'Every sprite this scene uses already exists.', { tone: 'ok' }); return 0; }
  let made = 0;
  await app.task(kind === 'backgrounds' ? 'Painting backgrounds' : 'Painting sprites', async (signal, task) => {
    // Stopping the sequence also stops the picture being painted (the newest task).
    const onAbort = () => app.stopTask();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      for (let i = 0; i < items.length; i++) {
        if (signal.aborted) break;
        const it = items[i];
        const what = kind === 'backgrounds' ? it.name : `${it.name}, ${(EXPRESSIONS.find((e) => e.id === it.expression) || {}).name || it.expression}`;
        task.setStatus(`${i + 1} of ${items.length}: ${what}`);
        const req = kind === 'backgrounds' ? bgRequest(app, project, it) : spriteRequest(app, project, it);
        const id = await makeImage(app, req, { label: `Painting ${what}`, caption: what, project, save: false,
          link: kind === 'backgrounds' ? (it.locationId ? { type: 'entry', id: it.locationId } : { type: 'vn', id: scene.id }) : { type: 'entry', id: it.charId } });
        if (id === undefined || signal.aborted) break;
        if (!id) continue;
        if (kind === 'backgrounds') setLocationPicture(project, scene, it, id); else setSprite(project, it, id);
        made++;
        app.saveProject();
        onEach();
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }, { retry: false }).catch(() => null);
  if (made) toast(`${made} ${made === 1 ? 'picture' : 'pictures'} painted`, { tone: 'ok' });
  return made;
}

/**
 * Pictures drawer: every background and sprite the scene uses, with paint / repaint / upload.
 * @param {object} app
 * @param {object} project
 * @param {object} scene
 * @param {() => void} onChange
 */
export function artDrawer(app, project, scene, onChange) {
  const rev = signal(0);
  const refresh = () => { rev.set(rev.peek() + 1); onChange(); };
  const card = (item, kind) => {
    const frame = LivingFrame(app, { assetId: item.assetId, living: false, interactive: false, fit: kind === 'sprites' ? 'contain' : 'cover', label: item.name });
    const label = kind === 'sprites' ? `${item.name} · ${(EXPRESSIONS.find((e) => e.id === item.expression) || {}).name || item.expression}` : item.name;
    const paint = async () => {
      const req = kind === 'backgrounds' ? bgRequest(app, project, item) : spriteRequest(app, project, item);
      const id = await makeImage(app, req, { label: `Painting ${label}`, caption: label, project });
      if (!id) return;
      if (kind === 'backgrounds') setLocationPicture(project, scene, item, id); else setSprite(project, item, id);
      app.saveProject();
      refresh();
    };
    const upload = async () => {
      const [file] = await pickFile({ accept: 'image/*' });
      if (!file) return;
      try {
        const img = await importImage(app, file, { caption: label, project });
        if (kind === 'backgrounds') setLocationPicture(project, scene, item, img.id); else setSprite(project, item, img.id);
        app.saveProject();
        refresh();
      } catch (err) { app.showError(err); }
    };
    const el = h('div', { class: ['vn-art-card', `vn-art-card--${kind}`] },
      h('div.vn-art-thumb', null, frame.el),
      h('div.vn-art-info', null, h('span.vn-art-name', null, label), h('span.vn-art-state', null, item.assetId ? 'Has a picture' : 'Missing')),
      h('div.vn-art-actions', null,
        Button({ label: item.assetId ? 'Repaint' : 'Paint', icon: 'wand', size: 'sm', onClick: paint }),
        IconButton({ icon: 'upload', title: 'Use my own picture', size: 'sm', tipPos: 'left', onClick: upload })));
    onCleanup(el, () => frame.destroy());
    return el;
  };
  const body = h('div.vn-art', null, () => {
    rev.get();
    const bgs = backgroundItems(project, scene);
    const sprites = spriteItems(project, scene);
    if (!bgs.length && !sprites.length) return EmptyState({ icon: 'image', title: 'Nothing to paint yet', body: 'Backgrounds and characters appear here once the scene has lines.' });
    return [
      h('section.vn-art-sec', null,
        h('div.vn-art-head', null, h('h3', null, 'Backgrounds'),
          Button({ label: 'Paint missing', icon: 'wand', size: 'sm', onClick: () => paintMissing(app, project, scene, 'backgrounds', refresh) })),
        h('div.vn-art-grid', null, bgs.map((b) => card(b, 'backgrounds')))),
      h('section.vn-art-sec', null,
        h('div.vn-art-head', null, h('h3', null, 'Sprites'),
          Button({ label: 'Paint missing', icon: 'wand', size: 'sm', onClick: () => paintMissing(app, project, scene, 'sprites', refresh) })),
        h('div.vn-art-grid.vn-art-grid--sprites', null, sprites.map((s) => card(s, 'sprites'))))
    ];
  });
  return Drawer({ side: 'right', title: 'Pictures', size: '560px', body, class: 'vn-art-drawer' });
}

/**
 * Export one scene or every scene as a standalone HTML player and download it.
 * @param {object} app
 * @param {object} project
 * @param {object[]} scenes
 * @returns {Promise<string|null>} the HTML, or null when there was nothing to export
 */
export async function exportPlayer(app, project, scenes) {
  const list = scenes.filter((s) => s && s.lines.length);
  if (!list.length) { toast('Nothing to export yet: the scene has no lines.', { tone: 'warn' }); return null; }
  const assets = {};
  for (const id of collectAssetIds(project, list)) {
    const url = await app.asset(id).catch(() => null);
    if (url) assets[id] = url;
  }
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const title = list.length === 1 ? `${project.title} - ${list[0].title || 'Scene'}` : project.title;
  const html = buildVnPlayerHtml(project, list, { assets, title, theme: 'oled', accent });
  const slug = String(title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'visual-novel';
  await downloadBlob(`${slug}.html`, new Blob([html], { type: 'text/html' }));
  toast(`Exported ${list.length === 1 ? 'the scene' : `${list.length} scenes`} as a standalone player`, { tone: 'ok' });
  return html;
}

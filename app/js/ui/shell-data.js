// Project, library and asset operations of the app object (split from app.js for size):
// openProject, closeProject, newProject, deleteProject, listProjects, duplicateProject,
// importProjectFile, exportProject, exportLibrary, asset, saveAsset. Importing does nothing.

import { toast, confirmDialog, downloadBlob, readFileAsText, readFileAsBytes, readFileAsDataUrl } from './kit.js';
import { newProject, migrateProject, touch } from '../core/schema.js';
import { projectToJson, projectFromJson } from '../core/exporters.js';
import { cardFromPng, parseCard } from '../core/cards.js';
import { uid, deepClone, nowIso } from '../core/util.js';
import { sanitizeSettings } from '../core/settings.js';
import { loadPresets } from '../core/presets.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ASSET_CACHE_MAX = 60;

/**
 * Every asset id a project references (keys ending in "assetId"/"AssetId", and the values of
 * `expressions` maps). Pure.
 * @param {object} project
 * @returns {string[]}
 */
export function collectAssetIds(project) {
  const out = new Set();
  const walk = (v, key) => {
    if (!v) return;
    if (typeof v === 'string') {
      if (/assetid$/i.test(key || '')) out.add(v);
      return;
    }
    if (Array.isArray(v)) { for (const x of v) walk(x, ''); return; }
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'expressions' && x && typeof x === 'object' && !Array.isArray(x)) {
          for (const id of Object.values(x)) if (typeof id === 'string' && id) out.add(id);
        } else walk(x, k);
      }
    }
  };
  walk(project, '');
  return [...out].filter((id) => ID_RE.test(id));
}

/** File-name slug for exports. */
export function slugify(title) {
  return String(title || 'story').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'story';
}

/**
 * A new project built around an imported character card (the character plus its lore book).
 * @param {{ character: object, lore: object[] }} card from parseCard
 * @param {object} defaults settings.defaults
 * @returns {object} Project
 */
export function projectFromCard(card, defaults = {}) {
  const c = card.character;
  const f = c.fields || {};
  return newProject({
    title: c.name || 'Imported character',
    premise: f.scenario || c.summary || '',
    settings: { ratingId: defaults.ratingId, styleId: defaults.styleId, artStyleId: defaults.artStyleId },
    codex: [c, ...(card.lore || [])]
  });
}

/**
 * Install the data operations on `app`.
 * @param {object} app
 */
export function installDataOps(app) {
  const pendingNew = new Map(); // id -> { project, write: Promise } until the first write lands

  const defaultsFor = (partialSettings = {}) => {
    const d = app.settings.defaults || {};
    const out = { ...partialSettings };
    for (const k of [
      'ratingId', 'styleId', 'artStyleId',
      'stackId', 'samplerId', 'chatStackId', 'chatSamplerId', 'chatStyleId',
      'playStackId', 'playSamplerId', 'playStyleId', 'rpgStackId', 'rpgSamplerId', 'rpgStyleId',
      'simStackId', 'simSamplerId', 'simStyleId', 'vnStackId', 'vnSamplerId', 'vnStyleId', 'callSamplerId',
      'contextWrite', 'contextChat', 'contextPlay', 'contextRpg', 'contextSim', 'contextVn'
    ]) if (!out[k] && d[k]) out[k] = d[k];
    return out;
  };

  const writeDoc = (p) => app.writeProjectDoc(p);

  const startWrite = (p) => {
    const write = writeDoc(p).then(() => true, (err) => {
      app.showError(err);
      return false;
    }).finally(() => pendingNew.delete(p.id));
    pendingNew.set(p.id, { project: p, write });
    return write;
  };

  // ------------------------------------------------------------------------------------------
  // Assets: store collection 'assets', LRU cache of data URLs
  // ------------------------------------------------------------------------------------------
  const cache = new Map();
  const inflight = new Map();
  const remember = (id, url) => {
    cache.delete(id);
    cache.set(id, url);
    while (cache.size > ASSET_CACHE_MAX) cache.delete(cache.keys().next().value);
  };

  /** Data URL of an asset, or null. Cached (LRU, about 60 entries). */
  app.asset = async (id) => {
    if (!id || typeof id !== 'string' || !ID_RE.test(id)) return null;
    if (cache.has(id)) { const url = cache.get(id); remember(id, url); return url; }
    if (inflight.has(id)) return inflight.get(id);
    const p = app.store.get('assets', id).then((doc) => {
      const url = doc && typeof doc.dataUrl === 'string' ? doc.dataUrl : null;
      if (url) remember(id, url);
      return url;
    }, () => null).finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
  };

  const assetWrites = new Map();
  /**
   * Store an Asset ({ dataUrl, mime, width, height, prompt, provider } at least) and cache it.
   * Returns the asset id at once (SPEC 7.4: `saveAsset(asset) -> id`; `await` on it also works).
   * The cache is filled first, so app.asset(id) works immediately; the store write runs in the
   * background (`await app.assetWritten(id)` waits for it; a failed write shows one error toast).
   * @param {object} asset
   * @returns {string}
   */
  app.saveAsset = (asset) => {
    if (!asset || typeof asset.dataUrl !== 'string') throw new TypeError('saveAsset needs an asset with a dataUrl');
    const doc = { kind: 'asset', mime: '', width: 0, height: 0, prompt: '', provider: '', createdAt: nowIso(), ...asset };
    if (!doc.id || !ID_RE.test(doc.id)) doc.id = uid('ast_');
    doc.kind = 'asset';
    remember(doc.id, doc.dataUrl);
    const write = Promise.resolve()
      .then(() => app.store.put('assets', doc.id, doc))
      .then(() => true, (err) => { app.showError(err); return false; })
      .finally(() => { if (assetWrites.get(doc.id) === write) assetWrites.delete(doc.id); });
    assetWrites.set(doc.id, write);
    return doc.id;
  };

  /** Resolves true once a saveAsset write finished (false when it failed; true when none is pending). */
  app.assetWritten = (id) => assetWrites.get(id) || Promise.resolve(true);

  /**
   * Delete an asset from the store and the cache (after any pending write of it, which would
   * otherwise bring it back). The caller makes sure nothing references it any more.
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  app.deleteAsset = async (id) => {
    if (!id || typeof id !== 'string' || !ID_RE.test(id)) return false;
    await app.assetWritten(id);
    cache.delete(id);
    inflight.delete(id);
    try {
      await app.store.del('assets', id);
      return true;
    } catch {
      return false;
    }
  };

  // ------------------------------------------------------------------------------------------
  // Projects
  // ------------------------------------------------------------------------------------------
  /**
   * Open a project by id (loads, migrates, sets app.project). Not found -> toast, null.
   * @returns {Promise<object|null>}
   */
  app.openProject = async (id) => {
    const cur = app.project.peek();
    if (cur && cur.id === id) return cur;
    await app.flushSave();
    let doc = null;
    const pend = pendingNew.get(id);
    if (pend) doc = pend.project;
    else {
      try {
        doc = ID_RE.test(String(id)) ? await app.store.get('projects', id) : null;
      } catch (err) {
        app.showError(err);
        return null;
      }
    }
    if (!doc) {
      toast('That story is not in the library any more.', { tone: 'warn' });
      return null;
    }
    let p;
    try {
      p = pend ? doc : migrateProject(doc);
    } catch (err) {
      app.showError(err);
      return null;
    }
    const prev = app.project.peek();
    if (prev) app.emit('project:close', prev);
    app.project.set(p);
    app.revision.update((n) => n + 1);
    app.accent(null);
    app.emit('project:open', p);
    return p;
  };

  /** Close the open project (flushes the pending save first). */
  app.closeProject = async () => {
    await app.flushSave();
    const prev = app.project.peek();
    if (!prev) return;
    app.project.set(null);
    app.accent(null);
    app.emit('project:close', prev);
  };

  /**
   * A new project with settings.defaults applied. Returned at once; its first write starts now
   * (app.openProject(id) works immediately; `await app.whenWritten(id)` waits for the write).
   * @param {object} [partial]
   * @returns {object} Project
   */
  app.newProject = (partial = {}) => {
    const p = newProject({ ...partial, settings: defaultsFor(partial.settings || {}) });
    touch(p);
    startWrite(p);
    return p;
  };

  /** Resolves when a project created by newProject/duplicate/import has been written. */
  app.whenWritten = (id) => (pendingNew.get(id)?.write || Promise.resolve(true));

  /**
   * Add an already-built project (e.g. from projectFromStarter or the forge) to the library.
   * Applies nothing; resolves the project once written.
   * @param {object} project
   * @returns {Promise<object>}
   */
  app.addProject = async (project) => {
    const p = migrateProject(project);
    if (!ID_RE.test(p.id)) p.id = uid('prj_');
    await startWrite(p);
    return p;
  };

  /** Summaries of every project, newest first: [{ id, title, updatedAt, kind, index }]. */
  app.listProjects = async () => {
    const list = await app.store.list('projects');
    const pending = [...pendingNew.values()].map(({ project: p }) => ({ id: p.id, title: p.title, updatedAt: p.updatedAt, kind: 'project', index: p.index }));
    const ids = new Set(list.map((x) => x.id));
    return [...list, ...pending.filter((x) => !ids.has(x.id))]
      .filter((x) => !x.kind || x.kind === 'project')
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  };

  /**
   * Delete a project (asks first unless `{ confirm: false }`). Its images stay in the asset store.
   * @returns {Promise<boolean>}
   */
  app.deleteProject = async (id, { confirm = true } = {}) => {
    let title = 'this story';
    try { title = (await app.store.get('projects', id))?.title || title; } catch { /* ignore */ }
    if (confirm) {
      const ok = await confirmDialog({
        title: `Delete "${title}"?`,
        body: 'The manuscript, codex, sessions and world go with it. Exported files stay where you saved them.',
        confirmLabel: 'Delete', danger: true
      });
      if (!ok) return false;
    }
    if (app.project.peek()?.id === id) await app.closeProject();
    try {
      await app.store.del('projects', id);
    } catch (err) {
      app.showError(err);
      return false;
    }
    app.emit('project:deleted', { id });
    return true;
  };

  /**
   * Copy a project under a new id ("Title (copy)"). Resolves the copy.
   * @returns {Promise<object|null>}
   */
  app.duplicateProject = async (id) => {
    await app.flushSave();
    const doc = app.project.peek()?.id === id ? app.project.peek() : await app.store.get('projects', id);
    if (!doc) { toast('That story is not in the library any more.', { tone: 'warn' }); return null; }
    const copy = migrateProject(deepClone(doc));
    copy.id = uid('prj_');
    copy.title = `${doc.title || 'Untitled story'} (copy)`;
    copy.createdAt = nowIso();
    await startWrite(copy);
    toast(`Duplicated as "${copy.title}"`, { tone: 'ok' });
    return copy;
  };

  const importBundle = async (bundle) => {
    const { project, assets } = projectFromJson(bundle);
    if (!ID_RE.test(project.id) || (await app.store.get('projects', project.id))) project.id = uid('prj_');
    for (const a of assets) {
      if (a && ID_RE.test(String(a.id)) && typeof a.dataUrl === 'string') await app.store.put('assets', a.id, { ...a, kind: 'asset' });
    }
    await startWrite(project);
    return project;
  };

  const importCard = async (card, imageDataUrl) => {
    const parsed = parseCard(card);
    if (imageDataUrl) {
      const id = app.saveAsset({ dataUrl: imageDataUrl, mime: 'image/png', prompt: '', provider: 'card' });
      if (await app.assetWritten(id)) parsed.character.imageAssetId = id;
    }
    const p = projectFromCard(parsed, app.settings.defaults);
    if (parsed.character.imageAssetId) p.coverAssetId = parsed.character.imageAssetId;
    touch(p);
    await startWrite(p);
    return p;
  };

  /**
   * Import a file: a Story Forge JSON bundle (or bare project), a library export, or a character
   * card (PNG with embedded data, or card JSON) which becomes a new project with that character.
   * Resolves the new project (null when nothing was imported; errors are shown).
   * @param {File} file
   * @returns {Promise<object|null>}
   */
  app.importProjectFile = async (file) => {
    if (!file) return null;
    const name = String(file.name || '').toLowerCase();
    try {
      if (name.endsWith('.png') || file.type === 'image/png') {
        const bytes = await readFileAsBytes(file);
        const card = cardFromPng(bytes);
        if (!card) { toast('That picture has no character card inside.', { tone: 'warn' }); return null; }
        const p = await importCard(card, await readFileAsDataUrl(file));
        toast(`Imported ${p.title}`, { tone: 'ok' });
        return p;
      }
      const text = await readFileAsText(file);
      let json;
      try { json = JSON.parse(text.replace(/^﻿/, '')); } catch { toast('That file is not valid JSON.', { tone: 'warn' }); return null; }
      if (json && json.format === 'storyforge-library') {
        const n = await app.importLibrary(json);
        toast(`Imported ${n} ${n === 1 ? 'story' : 'stories'} from the library file`, { tone: 'ok' });
        return null;
      }
      if (json && (json.format === 'storyforge' || json.kind === 'project')) {
        const p = await importBundle(json);
        toast(`Imported ${p.title}`, { tone: 'ok' });
        return p;
      }
      const p = await importCard(json, null);
      toast(`Imported ${p.title}`, { tone: 'ok' });
      return p;
    } catch (err) {
      app.showError(err);
      return null;
    }
  };

  /**
   * Download a project as a Story Forge JSON bundle including its assets.
   * @returns {Promise<boolean>}
   */
  app.exportProject = async (id) => {
    await app.flushSave();
    const doc = app.project.peek()?.id === id ? app.project.peek() : await app.store.get('projects', id);
    if (!doc) { toast('That story is not in the library any more.', { tone: 'warn' }); return false; }
    const assets = [];
    for (const aid of collectAssetIds(doc)) {
      await app.assetWritten(aid);
      const a = await app.store.get('assets', aid).catch(() => null);
      if (a) assets.push(a);
    }
    const json = projectToJson(doc, { assets });
    await downloadBlob(`${slugify(doc.title)}.storyforge.json`, new Blob([json], { type: 'application/json' }));
    return true;
  };

  /** Everything (settings without keys, user presets, projects, assets) as one JSON object. */
  app.libraryJson = async () => {
    await app.flushSave();
    await Promise.all([...assetWrites.values()]);
    const getAll = async (coll) => {
      const out = [];
      for (const s of await app.store.list(coll)) {
        const d = await app.store.get(coll, s.id).catch(() => null);
        if (d) out.push(d);
      }
      return out;
    };
    return {
      format: 'storyforge-library', version: app.version, exportedAt: nowIso(),
      settings: sanitizeSettings(app.settings), presets: await getAll('presets'), projects: await getAll('projects'), assets: await getAll('assets')
    };
  };

  /** Download the whole library as one JSON file. */
  app.exportLibrary = async () => {
    await app.flushSave();
    const lib = await app.libraryJson();
    const stamp = new Date().toISOString().slice(0, 10);
    await downloadBlob(`storyforge-library-${stamp}.json`, new Blob([JSON.stringify(lib)], { type: 'application/json' }));
    return true;
  };

  /**
   * Import a library export: presets, projects and assets are added (same ids overwrite).
   * Settings are left alone. Resolves the number of projects imported.
   */
  app.importLibrary = async (lib) => {
    let n = 0;
    for (const a of lib.assets || []) if (a && ID_RE.test(String(a.id))) await app.store.put('assets', a.id, a);
    for (const d of lib.presets || []) if (d && ID_RE.test(String(d.id))) await app.store.put('presets', d.id, d);
    for (const d of lib.projects || []) {
      try {
        const p = migrateProject(d);
        if (!ID_RE.test(p.id)) p.id = uid('prj_');
        await writeDoc(p);
        n++;
      } catch (err) {
        globalThis.console?.error?.('[storyforge] skipped a project in the library file', err);
      }
    }
    if ((lib.presets || []).length) {
      try {
        app.presets = await loadPresets(app.store);
        if (app.ctx) app.ctx.presets = app.presets;
      } catch (err) {
        globalThis.console?.error?.('[storyforge] presets reload failed', err);
      }
      app.emit('presets:changed', null);
    }
    return n;
  };
}

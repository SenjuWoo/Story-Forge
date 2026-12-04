// Preset persistence for the Presets view: save (a built-in edited in place becomes an override
// under the same id), duplicate, reset to built-in, delete, JSON import/export, SillyTavern import,
// "Use for new stories" and "Use in this story". The live registry `app.presets` is mutated in
// place (app.ctx shares it), every change is written to the store collection 'presets' and
// announced with 'presets:changed'. No prompt text is built here.

import { createPresets } from '../core/presets.js';
import { importSTPreset } from '../core/cards-lore.js';
import { uid, deepClone } from '../core/util.js';
import {
  KIND_INFO, samePreset, presetExport, presetImport, stImportReport, ensureAdultsLine, adultsLine,
  projectSettingKey, defaultSettingKey, presetName
} from './presets-data.js';
import { safeFileName } from './codex-data.js';

// The registry over built-ins only: the source of "Reset to built-in" and the adults-line guard.
let pristine = null;
const builtins = () => (pristine ||= createPresets([]));

/**
 * The untouched built-in preset of a kind and id, or null for a user preset.
 * @param {string} kind
 * @param {string} id
 * @returns {object|null}
 */
export function builtinPreset(kind, id) {
  const reg = builtins();
  return reg.isBuiltIn(kind, id) ? reg.get(kind, id) : null;
}

/**
 * Status of a preset in the live registry.
 * @param {object} app
 * @param {string} kind
 * @param {string} id
 * @returns {{ builtIn: boolean, modified: boolean, user: boolean }}
 */
export function presetStatus(app, kind, id) {
  const reg = app.presets;
  const builtIn = reg.isBuiltIn(kind, id);
  return { builtIn, modified: builtIn && reg.isOverridden(kind, id), user: !builtIn && reg.has(kind, id) };
}

function announce(app, kind, id) {
  app.emit('presets:changed', { kind, id });
}

async function writeDoc(app, doc) {
  await app.store.put('presets', doc.id, doc);
}

async function dropDoc(app, kind, id) {
  const docId = app.presets.remove(kind, id);
  if (docId) await app.store.del('presets', docId);
  return !!docId;
}

/**
 * Save a preset. A built-in saved unchanged drops its override (it is the built-in again); a
 * built-in adult rating keeps its fixed adults-only line. Returns the preset as now stored.
 * @param {object} app
 * @param {string} kind
 * @param {object} draft
 * @returns {Promise<object>}
 */
export async function savePreset(app, kind, draft) {
  const data = deepClone(draft);
  delete data.updatedAt;
  const base = data.id ? builtinPreset(kind, data.id) : null;
  if (base && kind === 'rating') data.directive = ensureAdultsLine(base.directive, data.directive, adultsLine());
  if (base && samePreset(data, base)) {
    await dropDoc(app, kind, data.id);
  } else {
    const doc = app.presets.upsert(kind, data);
    await writeDoc(app, doc);
    data.id = doc.data.id;
  }
  announce(app, kind, data.id);
  return app.presets.get(kind, data.id);
}

/**
 * Drop the user's override of a built-in: the original text comes back exactly.
 * @param {object} app
 * @param {string} kind
 * @param {string} id
 * @returns {Promise<object>} the built-in
 */
export async function resetPreset(app, kind, id) {
  await dropDoc(app, kind, id);
  announce(app, kind, id);
  return app.presets.get(kind, id);
}

/**
 * Delete a user preset (built-ins cannot be deleted, only reset). Stories and defaults that point
 * at it fall back to the kind's default (the registry never returns nothing).
 * @param {object} app
 * @param {string} kind
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function deletePreset(app, kind, id) {
  if (app.presets.isBuiltIn(kind, id)) return false;
  const ok = await dropDoc(app, kind, id);
  const d = app.settings && app.settings.defaults;
  const key = defaultSettingKey(kind);
  if (d && key && d[key] === id) {
    delete d[key];
    await app.saveSettings();
  }
  announce(app, kind, id);
  return ok;
}

/**
 * Save a copy of a preset under a fresh id with " (copy)" on the name. Tasks have no copies.
 * @param {object} app
 * @param {string} kind
 * @param {object} preset
 * @returns {Promise<object>} the copy
 */
export async function duplicatePreset(app, kind, preset) {
  if (kind === 'task') throw new Error('Task prompts have fixed ids: edit them in place.');
  const copy = deepClone(preset);
  delete copy.updatedAt;
  copy.id = uid(`${kind}-`);
  copy.name = `${presetName(kind, preset)} (copy)`;
  return savePreset(app, kind, copy);
}

/**
 * A new empty preset of a kind (custom tools and stacks start blank; other kinds start from the
 * kind's default so every field is there).
 * @param {object} app
 * @param {string} kind
 * @returns {Promise<object>}
 */
export async function newPreset(app, kind) {
  let p;
  if (kind === 'tool') p = { id: uid('tool-'), name: 'New tool', instruction: '', needsSelection: true };
  else if (kind === 'stack') p = { id: uid('stack-'), name: 'New stack', summary: '', blocks: [] };
  else {
    p = deepClone(app.presets.get(kind));
    p.id = uid(`${kind}-`);
    p.name = `New ${KIND_INFO[kind].one}`;
  }
  return savePreset(app, kind, p);
}

/**
 * The JSON file for one preset.
 * @param {string} kind
 * @param {object} preset
 * @returns {{ name: string, blob: Blob, json: object }}
 */
export function presetFile(kind, preset) {
  const json = presetExport(kind, preset);
  return {
    name: `${safeFileName(presetName(kind, preset)) || kind}.${kind}.json`,
    json,
    blob: new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' })
  };
}

/**
 * Import a preset JSON file (an export of this app or a bare preset object). Never replaces an
 * existing preset silently: a taken id gets a fresh one. Tasks import as the override of their id.
 * @param {object} app
 * @param {object|string} json
 * @param {string} [kind] the expected kind ('' accepts any)
 * @returns {Promise<{ kind: string, preset: object, renamed: boolean }>}
 */
export async function importPresetJson(app, json, kind = '') {
  const r = presetImport(json, { kind, has: (k, id) => app.presets.has(k, id) });
  const preset = await savePreset(app, r.kind, r.preset);
  return { kind: r.kind, preset, renamed: r.renamed };
}

/**
 * Import a SillyTavern chat-completion preset: a new user stack, plus a sampler when the file
 * carries sampler values. Returns both and a report of what was kept and what was left out.
 * @param {object} app
 * @param {object|string} json
 * @returns {Promise<{ stack: object, sampler: object|null, report: object }>}
 */
export async function importSillyTavern(app, json) {
  const result = importSTPreset(json);
  const report = stImportReport(json, result);
  const st = result.stack;
  if (app.presets.has('stack', st.id)) st.id = uid('stack-');
  const stack = await savePreset(app, 'stack', st);
  let sampler = null;
  if (Object.keys(result.sampler || {}).length) {
    sampler = await savePreset(app, 'sampler', {
      id: uid('sampler-'), name: `${st.name} sampler`, summary: 'Imported from a SillyTavern preset.', params: { ...result.sampler }
    });
  }
  return { stack, sampler, report };
}

/**
 * Make a preset the default for new stories (rating, prose style, art style).
 * @param {object} app
 * @param {string} kind
 * @param {string} id
 * @returns {Promise<boolean>} false when the kind has no default
 */
export async function useForNewStories(app, kind, id) {
  const key = defaultSettingKey(kind);
  if (!key) return false;
  app.settings.defaults = { ...(app.settings.defaults || {}), [key]: id };
  await app.saveSettings();
  return true;
}

/**
 * True when the preset is the default for new stories.
 * @param {object} app
 * @param {string} kind
 * @param {string} id
 * @returns {boolean}
 */
export function isDefault(app, kind, id) {
  const key = defaultSettingKey(kind);
  return !!key && !!app.settings.defaults && app.settings.defaults[key] === id;
}

/**
 * Use a preset in a story (`project.settings`). Genres toggle in and out of the genre list.
 * The caller saves the project.
 * @param {object} project
 * @param {string} kind
 * @param {string} id
 * @returns {boolean} whether the preset is now in use
 */
export function useInStory(project, kind, id) {
  const key = projectSettingKey(kind);
  if (!key || !project) return false;
  project.settings = project.settings || {};
  if (kind === 'genre') {
    const list = Array.isArray(project.settings.genreIds) ? project.settings.genreIds : [];
    project.settings.genreIds = list.includes(id) ? list.filter((g) => g !== id) : [...list, id];
    return project.settings.genreIds.includes(id);
  }
  project.settings[key] = id;
  return true;
}

/**
 * True when the story uses the preset.
 * @param {object|null} project
 * @param {string} kind
 * @param {string} id
 * @returns {boolean}
 */
export function inStory(project, kind, id) {
  const key = projectSettingKey(kind);
  if (!key || !project || !project.settings) return false;
  const v = project.settings[key];
  return Array.isArray(v) ? v.includes(id) : v === id;
}

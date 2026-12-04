// Preset registry: built-in data (app/js/data) merged with the user's own presets and overrides.
// A user document overrides the built-in of the same kind and id; removing it restores the
// built-in. Documents live in the store collection 'presets'.

import {
  RATINGS, DEFAULT_RATING_ID, ADULTS_ONLY, STYLES, DEFAULT_STYLE_ID, SAMPLERS, DEFAULT_SAMPLER_ID, GENRES, STACKS,
  DEFAULT_STACK_ID, TASKS, ART_STYLES, DEFAULT_ART_STYLE_ID, LIVING_PRESETS
} from '../data/index.js';
import { deepClone, uid, nowIso } from './util.js';

/** Thrown by the registry. code: 'bad_kind' | 'unknown_task' | 'bad_preset'. */
export class PresetError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PresetError';
    this.code = code;
  }
}

/** Every preset kind the registry knows. */
export const PRESET_KINDS = ['rating', 'style', 'genre', 'stack', 'sampler', 'artStyle', 'livingPreset', 'task', 'tool'];

const TASK_LIST = () => Object.entries(TASKS).map(([id, t]) => ({ id, ...t }));

// Built-in lists and the id `get` falls back to.
const BUILTINS = {
  rating: { list: () => RATINGS, def: DEFAULT_RATING_ID },
  style: { list: () => STYLES, def: DEFAULT_STYLE_ID },
  genre: { list: () => GENRES, def: GENRES[0] && GENRES[0].id },
  stack: { list: () => STACKS, def: DEFAULT_STACK_ID },
  sampler: { list: () => SAMPLERS, def: DEFAULT_SAMPLER_ID },
  artStyle: { list: () => ART_STYLES, def: DEFAULT_ART_STYLE_ID },
  livingPreset: { list: () => LIVING_PRESETS, def: 'gentle' },
  task: { list: TASK_LIST, def: 'write.continue' },
  tool: { list: () => [], def: null }
};

const FALLBACK_TOOL = Object.freeze({ id: 'tool', name: 'Custom tool', instruction: '', needsSelection: false });

/**
 * Store document id for a preset: `${kind}--${presetId}`, with characters the store does not
 * allow (anything outside A-Z a-z 0-9 _ -, e.g. the dot in task ids) replaced by '_' and the
 * result capped at 64 characters. The real preset id is always `doc.data.id`.
 * @param {string} kind
 * @param {string} presetId
 * @returns {string}
 */
export function presetDocId(kind, presetId) {
  return `${kind}--${presetId}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
}

function checkKind(kind) {
  if (!BUILTINS[kind]) throw new PresetError('bad_kind', `Unknown preset kind "${kind}"`);
}

/**
 * Create a registry over the built-ins plus user documents
 * (`{ id, kind: 'preset', presetKind, data, updatedAt }`, as stored in collection 'presets').
 * @param {object[]} [userDocs]
 * @returns {object} registry: list, get, has, isBuiltIn, isOverridden, upsert, remove, task, docs
 */
export function createPresets(userDocs = []) {
  // user[kind] = Map(presetId -> doc)
  const user = {};
  for (const k of PRESET_KINDS) user[k] = new Map();
  for (const doc of Array.isArray(userDocs) ? userDocs : []) {
    if (!doc || typeof doc !== 'object') continue;
    const kind = doc.presetKind;
    const data = doc.data;
    if (!BUILTINS[kind] || !data || typeof data !== 'object' || !data.id) continue;
    user[kind].set(String(data.id), deepClone(doc));
  }

  const builtin = (kind, id) => BUILTINS[kind].list().find((x) => x.id === id) || null;
  const merged = (kind, id) => {
    const b = builtin(kind, id);
    const doc = user[kind].get(id);
    if (!doc) return b ? deepClone(b) : null;
    const out = { ...(b ? deepClone(b) : {}), ...deepClone(doc.data), id };
    // A built-in adult rating keeps its fixed line however the override reached the library
    // (the Presets editor, a preset file, a library import). A user's own duplicate is free.
    if (kind === 'rating' && b && String(b.directive || '').includes(ADULTS_ONLY) && !String(out.directive || '').includes(ADULTS_ONLY)) {
      const text = String(out.directive || '').trimEnd();
      out.directive = `${text}${text ? ' ' : ''}${ADULTS_ONLY}`;
    }
    return out;
  };

  const registry = {
    /**
     * All presets of a kind: built-ins in their order (with user overrides applied), then
     * user-only presets in insertion order.
     */
    list(kind) {
      checkKind(kind);
      const out = BUILTINS[kind].list().map((b) => merged(kind, b.id));
      for (const id of user[kind].keys()) if (!builtin(kind, id)) out.push(merged(kind, id));
      return out;
    },
    /** One preset; unknown ids fall back to the kind's default (never undefined). */
    get(kind, id) {
      checkKind(kind);
      const hit = id !== undefined && id !== null ? merged(kind, String(id)) : null;
      if (hit) return hit;
      const def = BUILTINS[kind].def;
      const d = def ? merged(kind, def) : null;
      if (d) return d;
      const first = registry.list(kind)[0];
      return first || (kind === 'tool' ? { ...FALLBACK_TOOL, id: id ? String(id) : FALLBACK_TOOL.id } : {});
    },
    /** True when a built-in or user preset with this id exists. */
    has(kind, id) {
      checkKind(kind);
      return !!(builtin(kind, id) || user[kind].has(id));
    },
    isBuiltIn(kind, id) {
      checkKind(kind);
      return !!builtin(kind, id);
    },
    isOverridden(kind, id) {
      checkKind(kind);
      return !!builtin(kind, id) && user[kind].has(id);
    },
    /**
     * Add or replace a user preset (an override when the id is a built-in's). A missing id gets a
     * fresh one. Returns the document to store in collection 'presets'.
     */
    upsert(kind, preset) {
      checkKind(kind);
      if (!preset || typeof preset !== 'object') throw new PresetError('bad_preset', 'A preset must be an object');
      const data = deepClone(preset);
      if (!data.id) data.id = uid(`${kind}-`);
      data.id = String(data.id);
      const doc = { id: presetDocId(kind, data.id), kind: 'preset', presetKind: kind, data, updatedAt: nowIso() };
      user[kind].set(data.id, doc);
      return deepClone(doc);
    },
    /** Remove a user preset or override. Returns the store doc id to delete, or null. */
    remove(kind, id) {
      checkKind(kind);
      const doc = user[kind].get(id);
      if (!doc) return null;
      user[kind].delete(id);
      return doc.id || presetDocId(kind, id);
    },
    /** A task (tasks.js entry merged with a user override). Throws PresetError('unknown_task'). */
    task(id) {
      const t = merged('task', String(id));
      if (!t) throw new PresetError('unknown_task', `Unknown task "${id}"`);
      if (!Array.isArray(t.vars)) t.vars = [];
      return t;
    },
    /** Every user document (for export or a full re-save). */
    docs() {
      const out = [];
      for (const k of PRESET_KINDS) for (const d of user[k].values()) out.push(deepClone(d));
      return out;
    }
  };
  return registry;
}

/**
 * Load the user's preset documents from a store and build a registry.
 * @param {object} store
 * @returns {Promise<object>} registry
 */
export async function loadPresets(store) {
  if (!store) return createPresets([]);
  const listed = await store.list('presets');
  const docs = [];
  for (const row of listed) {
    const doc = await store.get('presets', row.id);
    if (doc) docs.push(doc);
  }
  return createPresets(docs);
}

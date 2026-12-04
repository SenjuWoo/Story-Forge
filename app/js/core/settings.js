// App settings: load/save through a store, API keys in localStorage only, role resolution.
// Keys never enter the settings document: saveSettings strips them and they live under
// `storyforge.key.<providerId>` in the injected (or global) storage.

import { migrateSettings, newAppSettings } from './schema.js';
import { providerFromTemplate } from './llm-providers.js';
import { deepClone } from './util.js';

/** Thrown when no provider can serve a role. code: 'no_provider'. */
export class SettingsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SettingsError';
    this.code = code;
  }
}

/** Store collection of the app settings. */
export const SETTINGS_COLLECTION = 'settings';
/** Store document id of the app settings. */
export const SETTINGS_DOC_ID = 'app';

/** Provider templates added on first run, in this order. */
export const FIRST_RUN_PROVIDERS = ['horde', 'openrouter', 'lmstudio', 'ollama', 'koboldcpp', 'mock'];

const KEY_PREFIX = 'storyforge.key.';

/**
 * Settings for a first run: providers from PROVIDER_TEMPLATES (horde, openrouter, lmstudio,
 * ollama, koboldcpp, mock) and the writer role on AI Horde with an automatic model.
 * @returns {object} AppSettings
 */
export function firstRunSettings() {
  const providers = FIRST_RUN_PROVIDERS.map((id) => providerFromTemplate(id)).filter(Boolean);
  return newAppSettings({ providers, roles: { writer: { providerId: 'horde', model: '' } } });
}

/**
 * Load app settings from a store (migrated). A missing document (or no store) gives
 * `firstRunSettings()`. Store errors propagate so a broken store never gets overwritten by defaults.
 * @param {object|null} store Store interface (3.6)
 * @returns {Promise<object>} AppSettings
 */
export async function loadSettings(store) {
  if (!store) return firstRunSettings();
  const doc = await store.get(SETTINGS_COLLECTION, SETTINGS_DOC_ID);
  if (!doc) return firstRunSettings();
  return migrateSettings(doc);
}

/**
 * A copy of settings that is safe to persist: every provider loses `apiKey`, `key` and runtime
 * functions (a mock `handler`); unknown fields are kept.
 * @param {object} settings
 * @returns {object}
 */
export function sanitizeSettings(settings) {
  const s = deepClone(settings || {});
  if (Array.isArray(s.providers)) {
    s.providers = s.providers.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const out = {};
      for (const [k, v] of Object.entries(p)) {
        if (k === 'apiKey' || k === 'key' || typeof v === 'function') continue;
        out[k] = v;
      }
      return out;
    });
  }
  return migrateSettings(s);
}

/**
 * Persist settings. Strips any apiKey before writing.
 * @param {object} store
 * @param {object} settings
 * @returns {Promise<object>} the document that was written
 */
export async function saveSettings(store, settings) {
  const doc = sanitizeSettings(settings);
  if (store) await store.put(SETTINGS_COLLECTION, SETTINGS_DOC_ID, doc);
  return doc;
}

function storageOf(storage) {
  if (storage) return storage;
  try {
    const ls = globalThis.localStorage;
    return ls && typeof ls.getItem === 'function' ? ls : null;
  } catch {
    return null;
  }
}

/**
 * API key for a provider ('' when none). Reads `localStorage['storyforge.key.<id>']` or an injected
 * Map-like `{ getItem, setItem, removeItem }`.
 * @param {string} providerId
 * @param {object} [storage]
 * @returns {string}
 */
export function getKey(providerId, storage) {
  const st = storageOf(storage);
  if (!st || !providerId) return '';
  try {
    const v = st.getItem(KEY_PREFIX + providerId);
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}

/**
 * Store an API key for a provider (an empty key clears it).
 * @param {string} providerId
 * @param {string} key
 * @param {object} [storage]
 * @returns {boolean} true when written
 */
export function setKey(providerId, key, storage) {
  const st = storageOf(storage);
  if (!st || !providerId) return false;
  const k = String(key || '').trim();
  if (!k) return clearKey(providerId, st);
  st.setItem(KEY_PREFIX + providerId, k);
  return true;
}

/**
 * Remove a provider's API key.
 * @param {string} providerId
 * @param {object} [storage]
 * @returns {boolean} true when storage was available
 */
export function clearKey(providerId, storage) {
  const st = storageOf(storage);
  if (!st || !providerId) return false;
  st.removeItem(KEY_PREFIX + providerId);
  return true;
}

function roleRef(settings, role) {
  const r = settings && settings.roles ? settings.roles[role] : null;
  return r && typeof r === 'object' && r.providerId ? r : null;
}

/**
 * Provider and model for a role. utility and vision fall back to the writer when unset (or when
 * their provider no longer exists); the writer falls back to the first configured provider.
 * `image` returns the image provider id from core/images.js (`provider` is the chat provider of
 * the same id when one exists, else null) and never throws.
 * @param {object} settings AppSettings
 * @param {'writer'|'utility'|'vision'|'image'} role
 * @returns {{ provider: object|null, model: string, providerId: string, role: string }}
 * @throws {SettingsError} code 'no_provider' when no chat provider is configured
 */
export function resolveRole(settings, role = 'writer') {
  const providers = Array.isArray(settings && settings.providers) ? settings.providers : [];
  const byId = (id) => providers.find((p) => p && p.id === id) || null;
  if (role === 'image') {
    const r = roleRef(settings, 'image');
    const providerId = r ? r.providerId : 'pollinations';
    return { provider: byId(providerId), model: (r && r.model) || '', providerId, role };
  }
  const order = role === 'writer' ? ['writer'] : [role, 'writer'];
  for (const name of order) {
    const r = roleRef(settings, name);
    const p = r && byId(r.providerId);
    if (p) return { provider: p, model: r.model || '', providerId: p.id, role: name };
  }
  if (providers.length && providers[0]) {
    return { provider: providers[0], model: '', providerId: providers[0].id, role: 'writer' };
  }
  throw new SettingsError('no_provider', `No model provider is set up for the ${role} role. Add one in Settings.`);
}

// ---------- picture settings ----------

/** Keys of settings.imageProviders[id] that are removed (back to the profile or server default) when cleared. */
const IMAGE_OPTIONAL = ['model', 'profileId', 'dialect', 'steps', 'cfg', 'sampler', 'scheduler', 'shift', 'guidance'];

/**
 * The stored options object of one image provider (created when missing). Edit through
 * setImageOption so the image role stays in step.
 * @param {object} settings AppSettings
 * @param {string} providerId
 * @returns {object}
 */
export function imageProviderOptions(settings, providerId) {
  if (!settings.imageProviders || typeof settings.imageProviders !== 'object') settings.imageProviders = {};
  const all = settings.imageProviders;
  if (!all[providerId] || typeof all[providerId] !== 'object') all[providerId] = {};
  return all[providerId];
}

/**
 * Switch the image provider. The role's model becomes that provider's own model, so a model name
 * picked for one server is never sent to another.
 * @param {object} settings
 * @param {string} providerId
 */
export function setImageProvider(settings, providerId) {
  const own = providerId && providerId !== 'none' ? imageProviderOptions(settings, providerId) : {};
  settings.roles = settings.roles || {};
  settings.roles.image = { providerId, model: typeof own.model === 'string' ? own.model : '' };
  return settings.roles.image;
}

/**
 * Set one option of an image provider. Numbers are stored as numbers; an empty value removes an
 * optional key (model, profileId, dialect, steps, cfg, sampler, scheduler, shift, guidance) so the
 * profile or the server decides again. Setting `model` on the active provider updates
 * roles.image.model too.
 * @param {object} settings
 * @param {string} providerId
 * @param {string} key
 * @param {unknown} value
 */
export function setImageOption(settings, providerId, key, value) {
  const o = imageProviderOptions(settings, providerId);
  const empty = value === '' || value === null || value === undefined || (typeof value === 'string' && !value.trim());
  if (empty && IMAGE_OPTIONAL.includes(key)) delete o[key];
  else if (['steps', 'cfg', 'shift', 'guidance'].includes(key)) {
    const n = Number(value);
    if (Number.isFinite(n)) o[key] = n;
    else delete o[key];
  } else o[key] = typeof value === 'string' && key !== 'workflow' && key !== 'workflowImg2img' ? value.trim() : value;
  const role = settings.roles && settings.roles.image;
  if (key === 'model' && role && role.providerId === providerId) role.model = typeof o.model === 'string' ? o.model : '';
  return o;
}

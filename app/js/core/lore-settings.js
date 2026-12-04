// Settings shapes for the lore engine, card instructions and recall: defaults and normalisers.
// No imports, so schema.js, lore.js and cards-lore.js can all use it without a cycle.
//
// Every setting is optional on stored data: an entry without `lore`, a project without
// `settings.lore`, behaves exactly as Story Forge 0.2 did (whole-word match on name, aliases and
// keys, last ~1500 tokens scanned, at most 12 entries, the lore slot).

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const int = (v, d, min = 0, max = Infinity) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};
const nullableInt = (v, min = 0, max = Infinity) => (v === null || v === undefined || v === '' ? null : int(v, null, min, max));
const nullableBool = (v) => (v === null || v === undefined || v === '' ? null : !!v);
const strList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : [])
  .map((x) => String(x).trim()).filter(Boolean);

/** Where an activated entry goes. */
export const LORE_POSITIONS = ['lore', 'before_cast', 'after_cast', 'note_top', 'note_bottom', 'depth', 'examples_top', 'examples_bottom', 'outlet'];
/** Secondary key logic. */
export const LORE_LOGIC = ['any', 'not_all', 'none', 'all'];
/** Lore scopes: who the entry belongs to. */
export const LORE_SCOPES = ['project', 'character', 'session', 'persona'];
export const ROLES = ['system', 'user', 'assistant'];

/** SillyTavern world_info_position numbers <-> Story Forge positions. */
export const ST_POSITIONS = ['before_cast', 'after_cast', 'note_top', 'note_bottom', 'depth', 'examples_top', 'examples_bottom', 'outlet'];
/** SillyTavern world_info_logic numbers (0 AND ANY, 1 NOT ALL, 2 NOT ANY, 3 AND ALL). */
export const ST_LOGIC = ['any', 'not_all', 'none', 'all'];
/** SillyTavern extension_prompt_roles numbers (0 system, 1 user, 2 assistant). */
export const ST_ROLES = ['system', 'user', 'assistant'];

/** Per-entry defaults (`entry.lore`). */
export const LORE_ENTRY_DEFAULTS = Object.freeze({
  matchName: true, // the entry's name and aliases count as trigger words
  secondary: [], logic: 'any', selective: true,
  caseSensitive: null, wholeWords: null, // null = the project setting
  probability: 100, useProbability: true,
  scanDepth: null, // messages; null = the project setting
  excludeRecursion: false, preventRecursion: false, delayUntilRecursion: 0,
  sticky: null, cooldown: null, delay: null, // messages
  group: '', groupOverride: false, groupWeight: 100, useGroupScoring: null,
  position: 'lore', depth: 4, role: 'system', outletName: '',
  ignoreBudget: false, vectorized: false,
  scope: 'project', ownerId: null
});

/** Project defaults (`project.settings.lore`). */
export const LORE_PROJECT_DEFAULTS = Object.freeze({
  scanDepth: null, // null = the last ~1500 tokens of the story; a number = that many messages
  budgetPercent: 100, // share of the context lore may fill (SillyTavern's default is 25)
  budgetCap: 0, // tokens; 0 = no cap
  maxEntries: 12,
  recursive: false, // activated entries can bring in more entries
  recursionSteps: 0, // 0 = until nothing new (never more than 10)
  minActivations: 0, minActivationsDepthMax: 0,
  caseSensitive: false, wholeWords: true, useGroupScoring: false
});

/** Recall defaults (`project.settings.recall`). */
export const RECALL_DEFAULTS = Object.freeze({
  mode: 'keywords', // 'off' | 'keywords' | 'meaning'
  budgetPercent: 10, // share of the context recall may fill
  maxChunks: 6,
  model: '' // embedding model id for 'meaning' (empty: the first listed model with "embed" in its name)
});

/**
 * Complete per-entry lore settings over the defaults (unknown keys kept).
 * @param {object} [partial]
 * @returns {object}
 */
export function normEntryLore(partial) {
  const p = isObj(partial) ? partial : {};
  const d = LORE_ENTRY_DEFAULTS;
  const out = { ...p };
  out.matchName = p.matchName === undefined ? d.matchName : !!p.matchName;
  out.secondary = strList(p.secondary);
  out.logic = LORE_LOGIC.includes(p.logic) ? p.logic : d.logic;
  out.selective = p.selective === undefined ? d.selective : !!p.selective;
  out.caseSensitive = nullableBool(p.caseSensitive);
  out.wholeWords = nullableBool(p.wholeWords);
  out.probability = int(p.probability, d.probability, 0, 100);
  out.useProbability = p.useProbability === undefined ? d.useProbability : !!p.useProbability;
  out.scanDepth = nullableInt(p.scanDepth, 0, 1000);
  out.excludeRecursion = !!p.excludeRecursion;
  out.preventRecursion = !!p.preventRecursion;
  // SillyTavern stores a boolean or a level number; keep the type it came with.
  out.delayUntilRecursion = typeof p.delayUntilRecursion === 'boolean' ? p.delayUntilRecursion : int(p.delayUntilRecursion, 0, 0, 100);
  out.sticky = nullableInt(p.sticky, 0, 10000);
  out.cooldown = nullableInt(p.cooldown, 0, 10000);
  out.delay = nullableInt(p.delay, 0, 100000);
  out.group = p.group === undefined || p.group === null ? '' : String(p.group);
  out.groupOverride = !!p.groupOverride;
  out.groupWeight = p.groupWeight === null ? null : int(p.groupWeight, d.groupWeight, 0, 100000);
  out.useGroupScoring = nullableBool(p.useGroupScoring);
  out.position = LORE_POSITIONS.includes(p.position) ? p.position : d.position;
  out.depth = int(p.depth, d.depth, 0, 10000);
  out.role = ROLES.includes(p.role) ? p.role : d.role;
  out.outletName = p.outletName === undefined || p.outletName === null ? '' : String(p.outletName);
  out.ignoreBudget = !!p.ignoreBudget;
  out.vectorized = !!p.vectorized;
  out.scope = LORE_SCOPES.includes(p.scope) ? p.scope : d.scope;
  out.ownerId = p.ownerId ? String(p.ownerId) : null;
  return out;
}

/**
 * Lore settings of an entry with every default filled (read-only view; never stored).
 * @param {object} entry
 * @returns {object}
 */
export function entryLore(entry) {
  return normEntryLore(entry && entry.lore);
}

/**
 * Complete project lore settings over the defaults.
 * @param {object} [partial]
 * @returns {object}
 */
export function normProjectLore(partial) {
  const p = isObj(partial) ? partial : {};
  const d = LORE_PROJECT_DEFAULTS;
  return {
    ...p,
    scanDepth: nullableInt(p.scanDepth, 0, 1000),
    budgetPercent: int(p.budgetPercent, d.budgetPercent, 1, 100),
    budgetCap: int(p.budgetCap, d.budgetCap, 0, 1000000),
    maxEntries: int(p.maxEntries, d.maxEntries, 0, 1000),
    recursive: p.recursive === undefined ? d.recursive : !!p.recursive,
    recursionSteps: int(p.recursionSteps, d.recursionSteps, 0, 10),
    minActivations: int(p.minActivations, d.minActivations, 0, 1000),
    minActivationsDepthMax: int(p.minActivationsDepthMax, d.minActivationsDepthMax, 0, 1000),
    caseSensitive: p.caseSensitive === undefined ? d.caseSensitive : !!p.caseSensitive,
    wholeWords: p.wholeWords === undefined ? d.wholeWords : !!p.wholeWords,
    useGroupScoring: p.useGroupScoring === undefined ? d.useGroupScoring : !!p.useGroupScoring
  };
}

/**
 * Complete recall settings over the defaults.
 * @param {object} [partial]
 * @returns {object}
 */
export function normRecall(partial) {
  const p = isObj(partial) ? partial : {};
  const d = RECALL_DEFAULTS;
  return {
    ...p,
    mode: ['off', 'keywords', 'meaning'].includes(p.mode) ? p.mode : d.mode,
    budgetPercent: int(p.budgetPercent, d.budgetPercent, 1, 50),
    maxChunks: int(p.maxChunks, d.maxChunks, 1, 50),
    model: p.model ? String(p.model) : ''
  };
}

/**
 * Normalise data bank documents: `[{ id, name, scope, ownerId, text, createdAt }]`.
 * scope: 'project' (always searched), 'character' (while `ownerId` is in the scene), 'session'
 * (only in the chat `ownerId`). Items without an id get one from `makeId`.
 * @param {unknown} list
 * @param {(prefix: string) => string} makeId
 * @returns {object[]}
 */
export function normDocuments(list, makeId) {
  return (Array.isArray(list) ? list : []).filter(isObj).map((x) => {
    const doc = {
      ...x,
      id: x.id ? String(x.id) : makeId('doc_'),
      name: x.name === undefined || x.name === null ? '' : String(x.name),
      scope: ['project', 'character', 'session'].includes(x.scope) ? x.scope : 'project',
      ownerId: x.ownerId ? String(x.ownerId) : null,
      text: x.text === undefined || x.text === null ? '' : String(x.text)
    };
    if (!doc.createdAt) doc.createdAt = new Date().toISOString();
    return doc;
  });
}

/**
 * Normalise a lore session state: `{ sticky: { [entryId]: { start, end } }, cooldown: { [entryId]:
 * { start, end, protected } } }` (message counts).
 * @param {unknown} state
 * @returns {{ sticky: object, cooldown: object }}
 */
export function normLoreState(state) {
  const s = isObj(state) ? state : {};
  const clean = (o) => {
    const out = {};
    for (const [k, v] of Object.entries(isObj(o) ? o : {})) {
      if (!isObj(v)) continue;
      const start = Number(v.start);
      const end = Number(v.end);
      if (Number.isFinite(start) && Number.isFinite(end)) out[k] = { start, end, ...(v.protected ? { protected: true } : {}) };
    }
    return out;
  };
  return { sticky: clean(s.sticky), cooldown: clean(s.cooldown) };
}

/**
 * True when the project lets character cards bring their own instructions (system prompt,
 * post-history instructions, depth prompt). Default on.
 * @param {object} project
 * @returns {boolean}
 */
export function cardPromptsOn(project) {
  return !(project && project.settings && project.settings.cardPrompts === false);
}

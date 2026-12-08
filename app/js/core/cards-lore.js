// SillyTavern world info / lorebooks and chat-completion presets. Re-exported by cards.js.
//
// Every world-info field maps both ways (SillyTavern 1.19): the activation settings land in
// `entry.lore` (core/lore-settings.js) where the lore engine reads them, and the source entry
// stays in `fields.ext` exactly as written. Export writes the lore settings back over it, keeping
// the original value (its type, null or absence) wherever the setting did not change, so a file
// round-trips unchanged.

import { newEntry } from './schema.js';
import { uid } from './util.js';
import { CardError } from './cards-png.js';
import { extendedFromSillyTavern } from './samplers.js';
import { scriptsFrom } from './regex.js';
import {
  ST_POSITIONS, ST_LOGIC, ST_ROLES, LORE_ENTRY_DEFAULTS, normEntryLore, entryLore
} from './lore-settings.js';

const strList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : [])
  .map((x) => String(x).trim()).filter(Boolean);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const id = (v) => v;

// Keys of a world-info / character_book entry that map onto Entry fields. Everything else is kept
// in fields.ext so an export writes it back unchanged.
const MAPPED_ENTRY_KEYS = ['key', 'keys', 'comment', 'content', 'constant', 'disable', 'enabled',
  'order', 'insertion_order', 'uid', 'id'];

const posOf = (n) => (n === null || n === undefined || n === '' ? undefined : ST_POSITIONS[Number(n)]);
// Story Forge's own 'lore' slot sits after the characters, which is SillyTavern's "after".
const posTo = (p) => (p === 'lore' ? 1 : Math.max(0, ST_POSITIONS.indexOf(p)));

/**
 * One row per lore setting: `f` the entry.lore field, `wi` the world-info key (default `f`),
 * `bk` the character_book extensions key (null: a top-level book field), `dec` SillyTavern value ->
 * lore value, `enc` lore value -> SillyTavern value.
 */
export const ST_FIELD_MAP = [
  { f: 'secondary', wi: 'keysecondary', bk: null, dec: strList, enc: (v) => [...v] },
  { f: 'selective', bk: null, dec: (v) => !!v, enc: (v) => !!v },
  { f: 'logic', wi: 'selectiveLogic', bk: 'selectiveLogic', dec: (v) => ST_LOGIC[Number(v)] || 'any', enc: (v) => Math.max(0, ST_LOGIC.indexOf(v)) },
  { f: 'position', bk: 'position', dec: posOf, enc: posTo },
  { f: 'depth', bk: 'depth', dec: id, enc: id },
  { f: 'role', bk: 'role', dec: (v) => ST_ROLES[Number(v)] || 'system', enc: (v) => Math.max(0, ST_ROLES.indexOf(v)) },
  { f: 'probability', bk: 'probability', dec: id, enc: id },
  { f: 'useProbability', bk: 'useProbability', dec: id, enc: id },
  { f: 'excludeRecursion', bk: 'exclude_recursion', dec: id, enc: id },
  { f: 'preventRecursion', bk: 'prevent_recursion', dec: id, enc: id },
  { f: 'delayUntilRecursion', bk: 'delay_until_recursion', dec: id, enc: id },
  { f: 'scanDepth', bk: 'scan_depth', dec: id, enc: id },
  { f: 'caseSensitive', bk: 'case_sensitive', dec: id, enc: id },
  { f: 'wholeWords', wi: 'matchWholeWords', bk: 'match_whole_words', dec: id, enc: id },
  { f: 'group', bk: 'group', dec: id, enc: id },
  { f: 'groupOverride', bk: 'group_override', dec: id, enc: id },
  { f: 'groupWeight', bk: 'group_weight', dec: id, enc: id },
  { f: 'useGroupScoring', bk: 'use_group_scoring', dec: id, enc: id },
  { f: 'sticky', bk: 'sticky', dec: id, enc: id },
  { f: 'cooldown', bk: 'cooldown', dec: id, enc: id },
  { f: 'delay', bk: 'delay', dec: id, enc: id },
  { f: 'ignoreBudget', bk: 'ignore_budget', dec: id, enc: id },
  { f: 'vectorized', bk: 'vectorized', dec: id, enc: id },
  { f: 'outletName', wi: 'outletName', bk: 'outlet_name', dec: id, enc: id }
];
const wiKey = (m) => m.wi || m.f;
// Does SillyTavern value `raw` mean the same as the lore setting? (then the raw value is kept)
const unchanged = (m, raw, lore) => raw !== undefined && same(normEntryLore({ [m.f]: m.dec(raw) })[m.f], lore[m.f]);
const isDefault = (m, v) => same(v, LORE_ENTRY_DEFAULTS[m.f]);

/** entry.lore from a world-info entry (camelCase keys). */
function loreFromWorldInfo(raw) {
  const lore = { matchName: false }; // SillyTavern triggers on keys only, never on the title
  for (const m of ST_FIELD_MAP) {
    const v = raw[wiKey(m)];
    if (v === undefined) continue;
    const d = m.dec(v);
    if (d !== undefined) lore[m.f] = d;
  }
  return lore;
}

/** entry.lore from a character_book entry (top level plus snake_case extensions). */
function loreFromBook(raw) {
  const ext = isObj(raw.extensions) ? raw.extensions : {};
  const lore = { matchName: false, secondary: strList(raw.secondary_keys), selective: !!raw.selective };
  for (const m of ST_FIELD_MAP) {
    if (!m.bk || ext[m.bk] === undefined) continue;
    const d = m.dec(ext[m.bk]);
    if (d !== undefined) lore[m.f] = d;
  }
  // SillyTavern: extensions.position wins, else the top-level string (anything but before_char is after).
  if (ext.position === undefined || posOf(ext.position) === undefined) lore.position = raw.position === 'before_char' ? 'before_cast' : 'after_cast';
  // The V2 spec's top-level case_sensitive, when the extension does not say.
  if (ext.case_sensitive === undefined && raw.case_sensitive === true) lore.caseSensitive = true;
  return lore;
}

function loreFromRaw(raw) {
  const keys = strList(raw.key !== undefined ? raw.key : raw.keys);
  const name = String(raw.comment || raw.name || keys[0] || 'Entry').trim();
  const ext = {};
  for (const [k, v] of Object.entries(raw)) if (!MAPPED_ENTRY_KEYS.includes(k)) ext[k] = v;
  const order = Number(raw.order ?? raw.insertion_order);
  const entry = newEntry('lore', {
    name,
    keys,
    always: !!raw.constant,
    enabled: !(raw.disable === true || raw.enabled === false),
    priority: Number.isFinite(order) ? order : 50,
    body: String(raw.content || ''),
    fields: { category: '', ext }
  });
  entry.lore = raw.key !== undefined || raw.keys === undefined ? loreFromWorldInfo(raw) : loreFromBook(raw);
  return entry;
}

/**
 * Import lore entries from SillyTavern world info ({ entries: { "0": {...} } }), a lorebook_v3
 * ({ spec: 'lorebook_v3', data: { entries: [...] } }), a character_book ({ entries: [...] }) or a
 * card carrying data.character_book. Activation settings (secondary keys and logic, position,
 * depth, role, chance, recursion, groups, timed effects, budget) map into `entry.lore`; the source
 * entry is kept in fields.ext for round-trip.
 * @param {object|string} json
 * @returns {object[]} lore Entries
 */
export function importWorldInfo(json) {
  let j = json;
  if (typeof j === 'string') {
    try {
      j = JSON.parse(j);
    } catch {
      throw new CardError('bad_card', 'The world info file is not JSON');
    }
  }
  if (!j || typeof j !== 'object') throw new CardError('bad_card', 'The world info file is empty');
  if (j.spec === 'lorebook_v3' && j.data) j = j.data;
  else if (j.data && j.data.character_book) j = j.data.character_book;
  else if (j.character_book) j = j.character_book;
  else if (!j.entries && j.data && j.data.entries) j = j.data;
  const entries = Array.isArray(j.entries) ? j.entries : j.entries && typeof j.entries === 'object' ? Object.values(j.entries) : null;
  if (!entries) throw new CardError('bad_card', 'No world info entries found');
  return entries.filter((e) => e && typeof e === 'object').map(loreFromRaw);
}

function triggerKeys(e) {
  const keys = strList(e.keys);
  if (e.type !== 'lore') {
    for (const k of [e.name, ...strList(e.aliases)]) if (k && !keys.includes(k)) keys.push(k);
  } else if (!keys.length && e.name) {
    keys.push(e.name);
  }
  return keys;
}

function entryContent(e) {
  if (e.body) return e.body;
  return e.summary || '';
}

/**
 * Export entries as SillyTavern world info JSON. Non-lore entries use their name and aliases as
 * extra trigger keys; every activation setting is written in SillyTavern's form, and preserved
 * extras from an import are written back.
 * @param {object[]} entries
 * @param {string} [name]
 * @returns {object}
 */
export function exportWorldInfo(entries, name) {
  const out = { entries: {} };
  if (name) out.name = name;
  (entries || []).forEach((e, i) => {
    const ext = (e.fields && e.fields.ext) || {};
    const lore = entryLore(e);
    const row = { addMemo: true, ...ext };
    delete row.secondary_keys;
    delete row.name; // a character_book title; world info keeps it in `comment`
    for (const m of ST_FIELD_MAP) {
      const k = wiKey(m);
      row[k] = unchanged(m, ext[k], lore) ? ext[k] : m.enc(lore[m.f]);
    }
    Object.assign(row, {
      uid: i,
      key: triggerKeys(e),
      comment: e.name || '',
      content: entryContent(e),
      constant: !!e.always,
      order: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50,
      disable: e.enabled === false,
      displayIndex: i
    });
    out.entries[String(i)] = row;
  });
  return out;
}

// World-info keys that have no place at the top level of a character_book entry.
const WI_ONLY = new Set([...ST_FIELD_MAP.map(wiKey).filter((k) => k !== 'selective'), 'keysecondary', 'displayIndex', 'addMemo']);

/**
 * Lore entries as a character_book (Character Card V2/V3 embedded lorebook), the way SillyTavern
 * writes one: activation settings under snake_case `extensions` keys. A setting is written when
 * the source had it or it differs from the default.
 * @param {object[]} entries
 * @param {string} [name]
 */
export function toCharacterBook(entries, name = '') {
  return {
    name,
    extensions: {},
    entries: (entries || []).map((e, i) => {
      const src = (e.fields && e.fields.ext) || {};
      const lore = entryLore(e);
      const rest = {};
      for (const [k, v] of Object.entries(src)) if (!WI_ONLY.has(k)) rest[k] = v;
      const srcExt = isObj(src.extensions) ? src.extensions : {};
      const extensions = { ...srcExt };
      for (const m of ST_FIELD_MAP) {
        if (!m.bk) continue;
        const raw = srcExt[m.bk];
        if (unchanged(m, raw, lore)) continue;
        const v = lore[m.f];
        const needed = m.f === 'position' ? !['before_cast', 'after_cast', 'lore'].includes(v) : !isDefault(m, v);
        if (raw !== undefined || needed) extensions[m.bk] = m.enc(v);
      }
      const topPos = lore.position === 'before_cast' ? 'before_char' : 'after_char';
      const secondary = src.secondary_keys !== undefined && unchanged(ST_FIELD_MAP[0], src.secondary_keys, lore)
        ? src.secondary_keys : [...lore.secondary];
      // Story Forge's own entries get the V2 spec's optional name and case_sensitive; imported
      // ones keep exactly the keys they came with.
      const native = !Object.keys(src).length;
      const optional = {};
      if (native) optional.case_sensitive = lore.caseSensitive === true;
      if (native || src.name !== undefined) optional.name = e.name || '';
      return {
        ...optional,
        ...rest,
        ...(optional.name !== undefined ? { name: optional.name } : {}),
        extensions,
        selective: src.selective !== undefined && unchanged(ST_FIELD_MAP[1], src.selective, lore) ? src.selective : !!lore.selective,
        secondary_keys: secondary,
        position: typeof src.position === 'string' && src.position === topPos ? src.position : topPos,
        id: i,
        keys: triggerKeys(e),
        content: entryContent(e),
        enabled: e.enabled !== false,
        insertion_order: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50,
        comment: e.name || '',
        constant: !!e.always
      };
    })
  };
}

// SillyTavern marker prompts that become Story Forge slots. dialogueExamples is dropped.
const SLOT_MARKERS = {
  worldInfoBefore: 'lore', worldInfoAfter: 'lore',
  charDescription: 'cast', charPersonality: 'cast', scenario: 'cast',
  personaDescription: 'persona'
};
const SLOT_NAMES = { lore: 'World info', cast: 'Characters', persona: 'Persona' };
const DROPPED = ['dialogueExamples', 'chatHistory'];

// The prompt_order list SillyTavern actually uses: character_id 100001 (global) first, then the
// longest list.
function activeOrder(json) {
  const po = Array.isArray(json.prompt_order) ? json.prompt_order : [];
  const lists = po.filter((x) => x && Array.isArray(x.order));
  const global = lists.find((x) => Number(x.character_id) === 100001);
  if (global) return global.order;
  if (!lists.length) return null;
  return lists.reduce((a, b) => (b.order.length > a.order.length ? b : a)).order;
}

function block(partial) {
  return {
    id: uid('blk_'), name: '', kind: 'text', slot: null, role: 'system', position: 'system', depth: 0,
    enabled: true, content: '', ...partial
  };
}

/**
 * Convert a SillyTavern chat-completion preset into a PromptStack and sampler values.
 * Prompts before `chatHistory` in the active prompt_order -> position 'system', after it ->
 * 'post_history'; prompts with injection_position 1 -> position 'depth' at injection_depth.
 * worldInfoBefore/After -> one `lore` slot; charDescription/charPersonality/scenario -> one `cast`
 * slot; personaDescription -> `persona` slot; dialogueExamples dropped. Text prompts keep name,
 * role, content and enabled state; macros like {{char}} are left as written. Prompts missing from
 * the order are appended disabled when they have content.
 * @param {object|string} json
 * @returns {{ stack: { id, name, summary, blocks: object[] }, sampler: object }}
 */
export function importSTPreset(json) {
  let j = json;
  if (typeof j === 'string') {
    try {
      j = JSON.parse(j);
    } catch {
      throw new CardError('bad_preset', 'The preset file is not JSON');
    }
  }
  if (!j || typeof j !== 'object' || !Array.isArray(j.prompts)) {
    throw new CardError('bad_preset', 'Not a SillyTavern chat-completion preset (no "prompts" list)');
  }
  const byId = new Map();
  for (const p of j.prompts) if (p && p.identifier) byId.set(p.identifier, p);
  const order = activeOrder(j) || j.prompts.filter((p) => p && p.identifier).map((p) => ({ identifier: p.identifier, enabled: p.enabled !== false }));
  const historyAt = order.findIndex((o) => o && o.identifier === 'chatHistory');

  const blocks = [];
  const slotBlocks = {};
  const used = new Set();
  order.forEach((o, idx) => {
    if (!o || !o.identifier) return;
    const id = o.identifier;
    used.add(id);
    const p = byId.get(id) || { identifier: id };
    const enabled = o.enabled !== undefined ? o.enabled !== false : p.enabled !== false;
    const position = historyAt >= 0 && idx > historyAt ? 'post_history' : 'system';
    if (DROPPED.includes(id)) return;
    const slot = SLOT_MARKERS[id];
    if (slot) {
      if (slotBlocks[slot]) {
        slotBlocks[slot].enabled = slotBlocks[slot].enabled || enabled;
        return;
      }
      slotBlocks[slot] = block({ name: SLOT_NAMES[slot], kind: 'slot', slot, position, enabled });
      blocks.push(slotBlocks[slot]);
      return;
    }
    if (p.marker) return; // other markers (e.g. future ST ones) have no Story Forge equivalent
    blocks.push(textBlock(p, enabled, position));
  });
  for (const p of j.prompts) {
    if (!p || !p.identifier || used.has(p.identifier) || p.marker || DROPPED.includes(p.identifier)) continue;
    if (SLOT_MARKERS[p.identifier] || !String(p.content || '').trim()) continue;
    blocks.push(textBlock(p, false, 'system'));
  }

  const sampler = {};
  const pick = { temperature: 'temperature', top_p: 'top_p', top_k: 'top_k', min_p: 'min_p',
    repetition_penalty: 'repetition_penalty', frequency_penalty: 'frequency_penalty',
    presence_penalty: 'presence_penalty', max_tokens: 'openai_max_tokens' };
  for (const [to, from] of Object.entries(pick)) {
    const v = j[from] !== undefined ? j[from] : j[to];
    if (typeof v === 'number' && Number.isFinite(v)) sampler[to] = v;
  }
  // String- and object-valued sampler fields a SillyTavern preset carries (WooJuice: reasoning
  // effort low, max context 1048576 -> max_context, seed, verbosity, logit bias pass-through).
  if (typeof j.reasoning_effort === 'string' && j.reasoning_effort) sampler.reasoning_effort = j.reasoning_effort;
  if (typeof j.seed === 'number' && Number.isFinite(j.seed)) sampler.seed = j.seed;
  if (typeof j.verbosity === 'string' && j.verbosity) sampler.verbosity = j.verbosity;
  if (j.logit_bias && typeof j.logit_bias === 'object' && !Array.isArray(j.logit_bias)) sampler.logit_bias = j.logit_bias;
  // 0.5.0: the extended samplers a preset carries (top_a on chat presets; DRY, XTC, mirostat and
  // the rest on text-completion ones) are kept instead of dropped (core/samplers.js).
  Object.assign(sampler, extendedFromSillyTavern(j));
  const presetScripts = j.extensions && Array.isArray(j.extensions.regex_scripts) ? scriptsFrom(j.extensions.regex_scripts) : [];
  const presetCtx = Number(j.openai_max_context !== undefined ? j.openai_max_context : j.max_context);
  if (Number.isFinite(presetCtx) && presetCtx > 0) sampler.max_context = presetCtx;
  return {
    stack: {
      id: uid('stack_'),
      name: String(j.name || j.preset_name || 'Imported SillyTavern preset'),
      summary: 'Imported from a SillyTavern chat-completion preset.',
      blocks,
      // 0.5.0: the preset's own regex scripts (extensions.regex_scripts). They run only once the
      // user allows them on the stack, as SillyTavern asks per preset.
      ...(presetScripts.length ? { regexScripts: presetScripts, regexAllowed: false } : {})
    },
    sampler
  };
}

function textBlock(p, enabled, position) {
  const depthMode = Number(p.injection_position) === 1;
  const role = ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'system';
  return block({
    name: String(p.name || p.identifier),
    role,
    position: depthMode ? 'depth' : position,
    depth: depthMode ? Math.max(0, Number(p.injection_depth) || 0) : 0,
    enabled,
    content: String(p.content || '')
  });
}

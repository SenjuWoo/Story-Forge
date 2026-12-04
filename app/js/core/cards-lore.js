// SillyTavern world info / lorebooks and chat-completion presets. Re-exported by cards.js.

import { newEntry } from './schema.js';
import { uid } from './util.js';
import { CardError } from './cards-png.js';

const strList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : [])
  .map((x) => String(x).trim()).filter(Boolean);

// Keys of a world-info / character_book entry that map onto Entry fields. Everything else is kept
// in fields.ext so an export writes it back unchanged.
const MAPPED_ENTRY_KEYS = ['key', 'keys', 'comment', 'name', 'content', 'constant', 'disable', 'enabled',
  'order', 'insertion_order', 'uid', 'id'];

function loreFromRaw(raw) {
  const keys = strList(raw.key !== undefined ? raw.key : raw.keys);
  const name = String(raw.comment || raw.name || keys[0] || 'Entry').trim();
  const ext = {};
  for (const [k, v] of Object.entries(raw)) if (!MAPPED_ENTRY_KEYS.includes(k)) ext[k] = v;
  const order = Number(raw.order ?? raw.insertion_order);
  return newEntry('lore', {
    name,
    keys,
    always: !!raw.constant,
    enabled: !(raw.disable === true || raw.enabled === false),
    priority: Number.isFinite(order) ? order : 50,
    body: String(raw.content || ''),
    fields: { category: '', ext }
  });
}

/**
 * Import lore entries from SillyTavern world info ({ entries: { "0": {...} } }), a lorebook_v3
 * ({ spec: 'lorebook_v3', data: { entries: [...] } }), a character_book ({ entries: [...] }) or a
 * card carrying data.character_book. Entry extras (selective, secondary keys, position, depth,
 * extensions...) are kept in fields.ext for round-trip.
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
 * extra trigger keys; preserved extras from an import are written back.
 * @param {object[]} entries
 * @param {string} [name]
 * @returns {object}
 */
export function exportWorldInfo(entries, name) {
  const out = { entries: {} };
  if (name) out.name = name;
  (entries || []).forEach((e, i) => {
    const ext = (e.fields && e.fields.ext) || {};
    const keysecondary = strList(ext.keysecondary || ext.secondary_keys);
    out.entries[String(i)] = {
      selective: keysecondary.length > 0,
      selectiveLogic: 0,
      addMemo: true,
      position: 0,
      excludeRecursion: false,
      probability: 100,
      useProbability: true,
      depth: 4,
      group: '',
      vectorized: false,
      ...ext,
      keysecondary,
      uid: i,
      key: triggerKeys(e),
      comment: e.name || '',
      content: entryContent(e),
      constant: !!e.always,
      order: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50,
      disable: e.enabled === false,
      displayIndex: i
    };
    delete out.entries[String(i)].secondary_keys;
  });
  return out;
}

/**
 * Lore entries as a character_book (Character Card V2/V3 embedded lorebook).
 * @param {object[]} entries
 * @param {string} [name]
 */
export function toCharacterBook(entries, name = '') {
  return {
    name,
    extensions: {},
    entries: (entries || []).map((e, i) => {
      const { keysecondary, ...ext } = (e.fields && e.fields.ext) || {};
      // World info imported from SillyTavern stores position as a number (0 = before, 1 = after).
      const position = typeof ext.position === 'number' ? (ext.position === 1 ? 'after_char' : 'before_char') : ext.position;
      return {
        extensions: {},
        case_sensitive: false,
        selective: false,
        ...ext,
        secondary_keys: strList(ext.secondary_keys || keysecondary),
        position: position || 'before_char',
        id: i,
        keys: triggerKeys(e),
        content: entryContent(e),
        enabled: e.enabled !== false,
        insertion_order: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50,
        name: e.name || '',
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
  return {
    stack: {
      id: uid('stack_'),
      name: String(j.name || j.preset_name || 'Imported SillyTavern preset'),
      summary: 'Imported from a SillyTavern chat-completion preset.',
      blocks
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

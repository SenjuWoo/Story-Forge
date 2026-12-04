// Character cards (TavernAI V1, Character Card V2 and V3), PNG embedding, world info and
// SillyTavern preset import.

import { VERSION } from '../version.js';
import { newEntry } from './schema.js';
import { CardError, readPngText, writePngText, bytesToBase64, base64ToBytes, utf8Encode, utf8Decode } from './cards-png.js';
import { importWorldInfo, toCharacterBook } from './cards-lore.js';

export { CardError, crc32, readPngText, writePngText, pngChunk, bytesToBase64, base64ToBytes, utf8Encode, utf8Decode } from './cards-png.js';
export { importWorldInfo, exportWorldInfo, importSTPreset, toCharacterBook } from './cards-lore.js';

// Card data keys that map onto Entry fields. Everything else lands in fields.ext.data.
const MAPPED = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes',
  'alternate_greetings', 'tags', 'character_book', 'extensions'];
// Old TavernAI / Pygmalion names for the same fields.
const LEGACY = { char_name: 'name', char_persona: 'personality', world_scenario: 'scenario', char_greeting: 'first_mes', example_dialogue: 'mes_example' };
// Structured fields a card cannot express; carried in extensions.storyforge for a lossless round-trip.
const NOT_EXPORTED = ['ext', 'expressions', 'homeId'];

const str = (v) => (v === undefined || v === null ? '' : String(v));
const list = (v) => (Array.isArray(v) ? v.map(str).filter((x) => x !== '') : []);

/** Split a mes_example block into samples on <START>. */
function splitExamples(mes) {
  return str(mes).split(/<START>/i).map((s) => s.trim()).filter(Boolean);
}

/**
 * Parse a character card (object or JSON text): V1 flat, chara_card_v2 or chara_card_v3.
 * description -> fields.appearance (whole text) unless the card carries Story Forge's own
 * structured fields; personality, scenario, first_mes, alternate_greetings, mes_example (split on
 * <START>) -> fields; creator_notes -> body; tags -> tags; extensions and unknown data keys ->
 * fields.ext = { extensions, data } (written back by toCardV2/V3). character_book -> lore.
 * @param {object|string} json
 * @returns {{ character: object, lore: object[] }}
 */
export function parseCard(json) {
  let j = json;
  if (typeof j === 'string') {
    try {
      j = JSON.parse(j);
    } catch {
      throw new CardError('bad_card', 'The card is not JSON');
    }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new CardError('bad_card', 'The card is empty');
  let data;
  let spec = 'v1';
  if ((j.spec === 'chara_card_v3' || j.spec === 'chara_card_v2') && j.data && typeof j.data === 'object') {
    data = j.data;
    spec = j.spec;
  } else if (j.data && typeof j.data === 'object' && (j.data.name || j.data.description || j.data.first_mes)) {
    data = j.data;
    spec = j.spec || 'chara_card_v2';
  } else {
    data = {};
    for (const [k, v] of Object.entries(j)) data[LEGACY[k] && j[LEGACY[k]] === undefined ? LEGACY[k] : k] = v;
  }
  if (!data.name && !data.description && !data.first_mes && !data.personality) {
    throw new CardError('bad_card', 'This does not look like a character card');
  }

  const extensions = data.extensions && typeof data.extensions === 'object' ? { ...data.extensions } : {};
  const sf = extensions.storyforge && typeof extensions.storyforge === 'object' ? extensions.storyforge : null;
  delete extensions.storyforge;
  const extData = {};
  for (const [k, v] of Object.entries(data)) {
    if (MAPPED.includes(k) || LEGACY[k]) continue;
    if (spec === 'v1' && k === 'spec') continue;
    extData[k] = v;
  }

  const restored = sf && sf.fields && typeof sf.fields === 'object' ? { ...sf.fields } : null;
  const fields = {
    ...(restored || { appearance: str(data.description) }),
    personality: str(data.personality),
    scenario: str(data.scenario),
    firstMessage: str(data.first_mes),
    alternateGreetings: list(data.alternate_greetings),
    speechSamples: splitExamples(data.mes_example),
    ext: { extensions, data: extData }
  };
  if (spec !== 'v1') fields.ext.spec = spec;

  const aliases = list(sf && sf.aliases);
  if (data.nickname && !aliases.includes(String(data.nickname))) aliases.push(String(data.nickname));
  const character = newEntry('character', {
    name: str(data.name).trim() || 'Unnamed',
    aliases,
    keys: list(sf && sf.keys),
    always: !!(sf && sf.always),
    priority: sf && Number.isFinite(Number(sf.priority)) ? Number(sf.priority) : 50,
    summary: str(sf && sf.summary),
    body: str(data.creator_notes),
    tags: list(data.tags),
    fields
  });
  let lore = [];
  const book = data.character_book;
  if (book && typeof book === 'object' && (Array.isArray(book.entries) || (book.entries && typeof book.entries === 'object'))) {
    lore = importWorldInfo({ entries: book.entries });
  }
  return { character, lore };
}

const DESCRIPTION_FIELDS = [['Age', 'age'], ['Species', 'species'], ['Pronouns', 'pronouns'], ['Role', 'role'],
  ['Occupation', 'occupation'], ['Appearance', 'appearance'], ['Voice', 'voice'], ['Drives', 'drives'],
  ['Backstory', 'backstory'], ['Secrets', 'secrets'], ['Intimacy', 'intimacy']];

/**
 * Card description from structured fields. A character with only an appearance (e.g. imported
 * from a card) exports that text unchanged; otherwise labelled lines, so other apps see every field.
 */
function composeDescription(entry) {
  const f = entry.fields || {};
  const goals = list(f.goals);
  const lines = [];
  for (const [label, key] of DESCRIPTION_FIELDS) if (str(f[key]).trim()) lines.push([label, str(f[key]).trim()]);
  if (goals.length) lines.push(['Goals', goals.join('; ')]);
  const summary = str(entry.summary).trim();
  if (!summary && lines.length === 1 && lines[0][0] === 'Appearance') return str(f.appearance);
  if (!summary && !lines.length) return '';
  return [summary, ...lines.map(([l, v]) => `${l}: ${v}`)].filter(Boolean).join('\n');
}

function storyforgeExtension(entry) {
  const fields = {};
  for (const [k, v] of Object.entries(entry.fields || {})) if (!NOT_EXPORTED.includes(k)) fields[k] = v;
  return {
    version: VERSION,
    fields,
    summary: str(entry.summary),
    aliases: list(entry.aliases),
    keys: list(entry.keys),
    always: !!entry.always,
    priority: Number.isFinite(Number(entry.priority)) ? Number(entry.priority) : 50
  };
}

function v2Data(entry, loreEntries) {
  const f = entry.fields || {};
  const ext = f.ext || {};
  const extData = ext.data && typeof ext.data === 'object' ? ext.data : {};
  const samples = list(f.speechSamples);
  const data = {
    ...extData,
    name: str(entry.name),
    description: composeDescription(entry),
    personality: str(f.personality),
    scenario: str(f.scenario),
    first_mes: str(f.firstMessage),
    mes_example: samples.map((s) => `<START>\n${s}`).join('\n'),
    creator_notes: str(entry.body),
    system_prompt: str(extData.system_prompt),
    post_history_instructions: str(extData.post_history_instructions),
    alternate_greetings: list(f.alternateGreetings),
    tags: list(entry.tags),
    creator: str(extData.creator),
    character_version: str(extData.character_version),
    extensions: { ...(ext.extensions && typeof ext.extensions === 'object' ? ext.extensions : {}), storyforge: storyforgeExtension(entry) }
  };
  if (loreEntries && loreEntries.length) data.character_book = toCharacterBook(loreEntries, `${str(entry.name)} lore`);
  return data;
}

/**
 * Character Card V2 object for an entry (+ optional lore as character_book).
 * @param {object} entry character Entry
 * @param {object[]} [loreEntries=[]]
 * @returns {{ spec: 'chara_card_v2', spec_version: '2.0', data: object }}
 */
export function toCardV2(entry, loreEntries = []) {
  return { spec: 'chara_card_v2', spec_version: '2.0', data: v2Data(entry, loreEntries) };
}

/**
 * Character Card V3 object for an entry (+ optional lore as character_book).
 * @param {object} entry character Entry
 * @param {object[]} [loreEntries=[]]
 * @returns {{ spec: 'chara_card_v3', spec_version: '3.0', data: object }}
 */
export function toCardV3(entry, loreEntries = []) {
  const data = v2Data(entry, loreEntries);
  if (!Array.isArray(data.group_only_greetings)) data.group_only_greetings = [];
  if (!Array.isArray(data.assets)) data.assets = [{ type: 'icon', uri: 'ccdefault:', name: 'main', ext: 'png' }];
  const created = Date.parse(entry.createdAt);
  const updated = Date.parse(entry.updatedAt);
  if (data.creation_date === undefined && Number.isFinite(created)) data.creation_date = Math.floor(created / 1000);
  if (Number.isFinite(updated)) data.modification_date = Math.floor(updated / 1000);
  return { spec: 'chara_card_v3', spec_version: '3.0', data };
}

function decodeCardText(t) {
  const s = String(t || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s.startsWith('{') ? s : utf8Decode(base64ToBytes(s)));
  } catch {
    return null;
  }
}

/**
 * Card JSON embedded in a PNG: prefers 'ccv3', then 'chara' (base64 of UTF-8 JSON; raw JSON also
 * accepted). Returns null when the PNG has no readable card; throws CardError for non-PNG bytes.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {object|null}
 */
export function cardFromPng(bytes) {
  const texts = readPngText(bytes);
  for (const key of ['ccv3', 'chara']) {
    if (texts[key] === undefined) continue;
    const card = decodeCardText(texts[key]);
    if (card) return card;
  }
  return null;
}

/**
 * Embed an entry as a card in PNG bytes: writes 'chara' (V2) and 'ccv3' (V3), replacing old ones.
 * @param {Uint8Array|ArrayBuffer} bytes PNG image
 * @param {object} entry character Entry
 * @param {object[]} [loreEntries=[]]
 * @returns {Uint8Array}
 */
export function cardToPng(bytes, entry, loreEntries = []) {
  const v2 = bytesToBase64(utf8Encode(JSON.stringify(toCardV2(entry, loreEntries))));
  const v3 = bytesToBase64(utf8Encode(JSON.stringify(toCardV3(entry, loreEntries))));
  return writePngText(writePngText(bytes, 'chara', v2), 'ccv3', v3);
}

// Presets helpers without a DOM: kind labels, the fixed adults-only line of built-in adult
// ratings, sampler and living-image parameter ranges, stack block builders, task variables,
// preset JSON import/export shapes and the SillyTavern import report. Imported by the Presets
// view and tested by tests/view-codex.test.js.

import { RATINGS, SLOT_HEADINGS, AMBIENCE, TASKS, ADULTS_ONLY } from '../data/index.js';
import { uid, deepClone } from '../core/util.js';
import { DATA_MACROS, BUILTIN_MACROS } from '../core/macros.js';

export { moveItem } from './codex-data.js';

/** Kinds in display order with labels, icons and a plain-word line. */
export const KIND_INFO = {
  rating: { label: 'Ratings', one: 'rating', icon: 'flame', blurb: 'How far a story may go. Sent as its own prompt block.' },
  style: { label: 'Prose styles', one: 'style', icon: 'feather', blurb: 'The voice the prose is written in.' },
  genre: { label: 'Genres', one: 'genre', icon: 'globe', blurb: 'Craft notes, idea seeds, accent colour and ambience per genre.' },
  stack: { label: 'Prompt stacks', one: 'stack', icon: 'layers', blurb: 'The ordered blocks that become the model\'s instructions.' },
  sampler: { label: 'Samplers', one: 'sampler', icon: 'sliders', blurb: 'Temperature and friends: how adventurous the word choice is.' },
  artStyle: { label: 'Art styles', one: 'art style', icon: 'palette', blurb: 'Tags added to every picture prompt.' },
  livingPreset: { label: 'Living images', one: 'living preset', icon: 'sparkles', blurb: 'How a still picture moves: depth, breath, sway, particles, grade.' },
  task: { label: 'Task prompts', one: 'task', icon: 'list', blurb: 'The instruction behind every job the app asks a model to do.' },
  tool: { label: 'Custom tools', one: 'tool', icon: 'wand', blurb: 'Your own writing tools for the Write view.' }
};

/** Kind order in the left column. */
export const KIND_ORDER = ['rating', 'style', 'genre', 'stack', 'sampler', 'artStyle', 'livingPreset', 'task', 'tool'];

const str = (v) => (v === null || v === undefined ? '' : String(v));

function commonSuffix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return a.slice(a.length - i);
}

/**
 * The fixed line every built-in adult rating ends with (derived from the built-in data, never
 * copied): the longest whole-sentence suffix shared by two or more built-in rating directives.
 * @param {string[]} [directives] built-in rating directives
 * @returns {string} the line, or '' when none is shared
 */
export function adultsLine(directives) {
  if (!directives) return ADULTS_ONLY;
  let best = '';
  const list = (directives || []).map(str);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const s = commonSuffix(list[i], list[j]);
      if (s.length > best.length) best = s;
    }
  }
  // Start at a sentence boundary: drop the partial sentence the suffix begins with.
  const m = /[.!?]\s+(?=\S)/.exec(best);
  const line = (m ? best.slice(m.index + m[0].length) : best).trim();
  return /\badult/i.test(line) ? line : '';
}

/**
 * True when a built-in rating directive carries the fixed adults-only line.
 * @param {string} builtinDirective
 * @param {string} [line]
 * @returns {boolean}
 */
export function hasAdultsLine(builtinDirective, line = adultsLine()) {
  return !!line && str(builtinDirective).includes(line);
}

/**
 * A built-in adult rating keeps its fixed line through every edit of the built-in (an override
 * keeps the built-in id). Returns the edited text with the line re-appended when it was removed.
 * A user's own duplicate is not passed through this.
 * @param {string} builtinDirective
 * @param {string} edited
 * @param {string} [line]
 * @returns {string}
 */
export function ensureAdultsLine(builtinDirective, edited, line = adultsLine()) {
  const text = str(edited);
  if (!hasAdultsLine(builtinDirective, line) || text.includes(line)) return text;
  return `${text.trimEnd()}${text.trim() ? ' ' : ''}${line}`;
}

/** Context-size choices shared by the per-mode pickers (Bible and Settings defaults). 0 = automatic. */
export const CONTEXT_SIZES = [
  { value: 0, label: 'Automatic' },
  { value: 8192, label: '8k' },
  { value: 16384, label: '16k' },
  { value: 32768, label: '32k' },
  { value: 65536, label: '64k' },
  { value: 131072, label: '128k' },
  { value: 262144, label: '256k' },
  { value: 1048576, label: '1M' }
];

/** Sampler parameters: range, step, default when switched on and a plain-word hint. */
export const SAMPLER_PARAMS = [
  { key: 'temperature', label: 'Temperature', min: 0, max: 2, step: 0.05, def: 0.9, hint: 'Higher picks less likely words: more surprise, more mess.' },
  { key: 'top_p', label: 'Top P', min: 0.05, max: 1, step: 0.01, def: 0.95, hint: 'Only consider the most likely words that add up to this share.' },
  { key: 'top_k', label: 'Top K', min: 0, max: 200, step: 1, def: 40, hint: 'Only consider this many candidate words (0 means off).' },
  { key: 'min_p', label: 'Min P', min: 0, max: 0.5, step: 0.01, def: 0.05, hint: 'Drop words far less likely than the best one. Good with high temperature.' },
  { key: 'repetition_penalty', label: 'Repetition penalty', min: 1, max: 1.5, step: 0.01, def: 1.05, hint: 'Pushes away from words already used (1 means off).' },
  { key: 'frequency_penalty', label: 'Frequency penalty', min: -2, max: 2, step: 0.05, def: 0.2, hint: 'Penalises words by how often they appeared.' },
  { key: 'presence_penalty', label: 'Presence penalty', min: -2, max: 2, step: 0.05, def: 0.2, hint: 'Penalises any word that appeared at all: nudges toward new topics.' },
  { key: 'max_tokens', label: 'Max tokens', min: 64, max: 65536, step: 16, def: 800, hint: 'The reply length cap for this preset (the model and context still cap it). WooJuice runs 40000 so reasoning models have room to think.' },
  { key: 'seed', label: 'Seed', min: -1, max: 100000, step: 1, def: -1, hint: 'A fixed seed makes the same prompt answer the same way. -1 (or off) means random, like SillyTavern.' },
  { key: 'max_context', label: 'Context size', min: 1024, max: 1048576, step: 1024, def: 8192, hint: 'How much context this preset uses, whatever the model allows. Off follows the model (Settings context budget still caps it).' }
];

/**
 * Extended samplers (0.5.0, SillyTavern parity; core/samplers.js says who takes them). Local
 * servers (llama.cpp, KoboldCpp, text-generation-webui, TabbyAPI) read them; OpenRouter takes
 * Top A only; the rest ignore them.
 */
export const ADVANCED_SAMPLER_PARAMS = [
  { key: 'top_a', label: 'Top A', min: 0, max: 1, step: 0.01, def: 0.1, hint: 'Drop words whose chance is below this share of the best word\'s squared chance. OpenRouter takes it too.' },
  { key: 'typical_p', label: 'Typical P', min: 0.05, max: 1, step: 0.01, def: 0.95, hint: 'Keep words close to the expected surprise. 1 means off.' },
  { key: 'tfs', label: 'Tail-free sampling', min: 0.05, max: 1, step: 0.01, def: 0.95, hint: 'Cut the long tail of unlikely words. 1 means off.' },
  { key: 'nsigma', label: 'Top n-sigma', min: 0, max: 5, step: 0.05, def: 1, hint: 'Keep words within this many deviations of the best one. 0 means off.' },
  { key: 'epsilon_cutoff', label: 'Epsilon cutoff', min: 0, max: 9, step: 0.01, def: 3, hint: 'Drop words below this chance (in 1e-4). 0 means off.' },
  { key: 'eta_cutoff', label: 'Eta cutoff', min: 0, max: 20, step: 0.01, def: 3, hint: 'Entropy-adaptive cutoff (in 1e-4). 0 means off.' },
  { key: 'repetition_penalty_range', label: 'Repetition range', min: 0, max: 16384, step: 64, def: 2048, hint: 'How many recent tokens the repetition penalty looks at. 0 means the whole context.' },
  { key: 'rep_pen_slope', label: 'Repetition slope', min: 0, max: 10, step: 0.1, def: 1, hint: 'How the penalty fades towards the start of the range.' },
  { key: 'dry_multiplier', label: 'DRY multiplier', min: 0, max: 5, step: 0.05, def: 0.8, hint: 'Penalises repeating whole phrases (loops, the same sentence again). 0 means off; 0.8 is the usual start.' },
  { key: 'dry_base', label: 'DRY base', min: 1, max: 4, step: 0.05, def: 1.75, hint: 'How fast the DRY penalty grows with the length of the repeat.' },
  { key: 'dry_allowed_length', label: 'DRY allowed length', min: 1, max: 20, step: 1, def: 2, hint: 'Repeats up to this many tokens are free.' },
  { key: 'dry_penalty_last_n', label: 'DRY range', min: 0, max: 16384, step: 64, def: 0, hint: 'How far back DRY looks. 0 means the whole context.' },
  { key: 'xtc_probability', label: 'XTC probability', min: 0, max: 1, step: 0.01, def: 0.5, hint: 'Exclude Top Choices: how often the most likely words are removed to break clichés. 0 means off.' },
  { key: 'xtc_threshold', label: 'XTC threshold', min: 0, max: 0.5, step: 0.01, def: 0.1, hint: 'Words above this chance count as top choices for XTC.' },
  { key: 'smoothing_factor', label: 'Smoothing factor', min: 0, max: 10, step: 0.01, def: 0.25, hint: 'Quadratic sampling: flattens or sharpens the word chances. 0 means off.' },
  { key: 'smoothing_curve', label: 'Smoothing curve', min: 1, max: 10, step: 0.01, def: 1, hint: 'Shape of the smoothing.' },
  { key: 'mirostat_mode', label: 'Mirostat mode', min: 0, max: 2, step: 1, def: 2, hint: 'Aims for a steady surprise level instead of fixed cutoffs. 0 off, 1 or 2 on (2 is usual).' },
  { key: 'mirostat_tau', label: 'Mirostat tau', min: 0, max: 20, step: 0.1, def: 5, hint: 'The surprise level Mirostat aims for.' },
  { key: 'mirostat_eta', label: 'Mirostat eta', min: 0, max: 1, step: 0.01, def: 0.1, hint: 'How fast Mirostat corrects itself.' },
  { key: 'min_temp', label: 'Dynamic temperature: low', min: 0, max: 5, step: 0.05, def: 0.5, hint: 'With dynamic temperature on: the temperature when the model is sure.' },
  { key: 'max_temp', label: 'Dynamic temperature: high', min: 0, max: 5, step: 0.05, def: 1.5, hint: 'With dynamic temperature on: the temperature when the model is unsure.' },
  { key: 'dynatemp_exponent', label: 'Dynamic temperature: exponent', min: 0.1, max: 10, step: 0.05, def: 1, hint: 'How the temperature moves between low and high.' }
];

/** Living-image parameters (data/visuals.js comments). */
export const LIVING_PARAMS = [
  { key: 'depth', label: 'Depth', min: 0, max: 1, step: 0.01, hint: 'Fake-depth parallax that follows the pointer and drifts when idle.' },
  { key: 'breathe', label: 'Breathe', min: 0, max: 1, step: 0.01, hint: 'A slow swell of the centre: breathing, heat haze.' },
  { key: 'sway', label: 'Sway', min: 0, max: 1, step: 0.01, hint: 'A wave in the upper part: hair, cloth, foliage.' },
  { key: 'zoom', label: 'Push-in', min: 0, max: 0.2, step: 0.005, hint: 'A slow push-in per cycle.' },
  { key: 'flicker', label: 'Flicker', min: 0, max: 1, step: 0.01, hint: 'Light flicker: candles, neon, fire.' }
];

/** Colour grades a living preset may use. */
export const GRADES = ['none', 'warm', 'cold', 'noir', 'neon', 'dusk'];

/** Particle ambience ids (data/visuals.js AMBIENCE). */
export const AMBIENCE_IDS = Object.keys(AMBIENCE);

/** Slot names a stack block can hold, with plain labels. */
export const SLOT_LABELS = {
  rating: 'Content rating', style: 'Style, point of view, tense', genre: 'Genre', custom: 'Your own directive',
  world: 'World', cast: 'Characters in play', lore: 'Lore that applies now', memory: 'Story so far',
  continuity: 'Continuity ledger', persona: 'Who the reader plays', task: 'This turn',
  recall: 'Recalled from earlier'
};

/** Every slot id the engine fills (from data/stacks.js SLOT_HEADINGS). */
export const SLOT_IDS = Object.keys(SLOT_HEADINGS);

/** Block positions with labels. */
export const POSITIONS = [
  { value: 'system', label: 'System' },
  { value: 'post_history', label: 'After the story' },
  { value: 'depth', label: 'At depth' }
];

/**
 * A new text block.
 * @param {{ name?: string, content?: string, position?: string }} [partial]
 * @returns {object}
 */
export function newTextBlock(partial = {}) {
  return { id: uid('blk-'), name: partial.name || 'New block', kind: 'text', slot: null, role: 'system', position: partial.position || 'system', depth: 0, enabled: true, content: partial.content || '' };
}

/**
 * A new slot block for one engine slot.
 * @param {string} slot
 * @returns {object}
 */
export function newSlotBlock(slot) {
  return { id: uid(`slot-${slot}-`), name: SLOT_LABELS[slot] || slot, kind: 'slot', slot, role: 'system', position: slot === 'task' ? 'post_history' : 'system', depth: 0, enabled: true, content: '' };
}

/**
 * Copy of a block with a new id.
 * @param {object} block
 * @returns {object}
 */
export function duplicateBlock(block) {
  return { ...deepClone(block), id: uid('blk-'), name: `${str(block.name) || 'Block'} (copy)` };
}

/** Macros the engine renders in every prompt (SPEC 6.3). */
export const GLOBAL_MACROS = ['player', 'user', 'char', 'language', 'title', 'world'];

/**
 * The {{variables}} written in a text, in order of first use ({{// comments}} skipped).
 * @param {string} text
 * @returns {string[]}
 */
export function macrosIn(text) {
  const out = [];
  for (const m of str(text).matchAll(/\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * Variables of a task: the ones the engine supplies for it, the ones the text uses, and the
 * ones used that nothing supplies.
 * @param {object} task
 * @returns {{ declared: string[], used: string[], unknown: string[] }}
 */
export function taskVariables(task) {
  const declared = Array.isArray(task && task.vars) ? task.vars.slice() : [];
  const used = macrosIn(task && task.instruction);
  // The engine also fills the SillyTavern macro set (core/macros.js, docs/MACROS.md).
  const builtin = new Set([...DATA_MACROS, ...BUILTIN_MACROS].map((n) => n.toLowerCase()));
  const known = new Set([...declared, ...GLOBAL_MACROS]);
  return { declared, used, unknown: used.filter((v) => !known.has(v) && !builtin.has(v.toLowerCase())) };
}

/**
 * Display name of a preset: its name, or for tasks a readable id ("write.continue" -> "Write: continue").
 * @param {string} kind
 * @param {object} preset
 * @returns {string}
 */
export function presetName(kind, preset) {
  if (!preset) return '';
  if (kind === 'task') {
    const [group, ...rest] = str(preset.id).split('.');
    return `${group.charAt(0).toUpperCase()}${group.slice(1)}: ${rest.join('.') || group}`;
  }
  return str(preset.name) || str(preset.id) || 'Untitled';
}

/**
 * True when two presets hold the same data (key order and `updatedAt` ignored).
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
export function samePreset(a, b) {
  const norm = (v) => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v).sort()) if (k !== 'updatedAt' && v[k] !== undefined) o[k] = norm(v[k]);
      return o;
    }
    return v;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/**
 * The JSON file a preset is exported as.
 * @param {string} kind
 * @param {object} preset
 * @returns {{ format: 'storyforge-preset', version: 1, kind: string, preset: object }}
 */
export function presetExport(kind, preset) {
  return { format: 'storyforge-preset', version: 1, kind, preset: deepClone(preset) };
}

const LOOKS_LIKE = {
  rating: (p) => 'directive' in p && !('seeds' in p),
  style: (p) => 'directive' in p,
  genre: (p) => Array.isArray(p.seeds) || 'accent' in p,
  stack: (p) => Array.isArray(p.blocks),
  sampler: (p) => p.params && typeof p.params === 'object',
  artStyle: (p) => 'prompt' in p && 'negative' in p,
  livingPreset: (p) => 'depth' in p || 'particles' in p,
  task: (p) => 'instruction' in p && 'kind' in p,
  tool: (p) => 'instruction' in p
};

/**
 * Read an exported preset (or a bare preset object of the expected kind). A preset whose id is
 * taken (a built-in or one of the user's) gets a fresh id, so an import never silently replaces
 * anything; tasks keep their id (a task can only be overridden).
 * @param {object|string} json
 * @param {{ kind?: string, has?: (kind: string, id: string) => boolean }} [opts]
 * @returns {{ kind: string, preset: object, renamed: boolean }}
 */
export function presetImport(json, { kind = '', has = () => false } = {}) {
  let j = json;
  if (typeof j === 'string') {
    try { j = JSON.parse(j); } catch { throw new Error('That file is not JSON.'); }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('That file holds no preset.');
  let k = j.format === 'storyforge-preset' ? str(j.kind) : kind;
  const preset = deepClone(j.format === 'storyforge-preset' ? j.preset : j);
  if (!preset || typeof preset !== 'object') throw new Error('That file holds no preset.');
  if (!KIND_INFO[k]) k = KIND_ORDER.find((x) => LOOKS_LIKE[x](preset)) || '';
  if (!KIND_INFO[k]) throw new Error('Could not tell what kind of preset this is.');
  if (kind && k !== kind) throw new Error(`This is a ${KIND_INFO[k].one} preset, not a ${KIND_INFO[kind].one}.`);
  if (k === 'task') {
    if (!TASKS[preset.id]) throw new Error('This task does not exist in this version of Story Forge.');
    return { kind: k, preset, renamed: false };
  }
  let renamed = false;
  if (!preset.id || has(k, String(preset.id))) {
    preset.id = uid(`${k}-`);
    renamed = true;
  }
  if (!preset.name) preset.name = `Imported ${KIND_INFO[k].one}`;
  return { kind: k, preset, renamed };
}

// SillyTavern markers that become slots or the history position (cards-lore.js maps them).
const ST_HANDLED = ['chatHistory', 'worldInfoBefore', 'worldInfoAfter', 'charDescription', 'charPersonality', 'scenario', 'personaDescription'];
const ST_SAMPLER_KEYS = ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'frequency_penalty', 'presence_penalty', 'openai_max_tokens', 'max_tokens', 'reasoning_effort', 'seed', 'verbosity', 'logit_bias', 'openai_max_context', 'max_context'];

/**
 * What a SillyTavern preset import kept and what it left out, for the report shown after import.
 * @param {object|string} json the preset file
 * @param {{ stack: object, sampler: object }} result importSTPreset's result
 * @returns {{ blocks: number, enabled: number, slots: string[], sampler: string[], ignoredPrompts: string[], ignoredSettings: string[] }}
 */
export function stImportReport(json, result) {
  let j = json;
  if (typeof j === 'string') {
    try { j = JSON.parse(j); } catch { j = {}; }
  }
  const blocks = (result && result.stack && result.stack.blocks) || [];
  const names = new Set(blocks.filter((b) => b.kind === 'text').map((b) => str(b.name)));
  const ignoredPrompts = [];
  for (const p of Array.isArray(j.prompts) ? j.prompts : []) {
    if (!p || !p.identifier || ST_HANDLED.includes(p.identifier)) continue;
    const label = str(p.name || p.identifier);
    if (names.has(label)) continue;
    ignoredPrompts.push(p.marker ? `${label} (marker)` : (!str(p.content).trim() ? `${label} (empty)` : label));
  }
  const ignoredSettings = Object.keys(j || {}).filter((k) => !['prompts', 'prompt_order', 'name', 'preset_name', ...ST_SAMPLER_KEYS].includes(k));
  return {
    blocks: blocks.length,
    enabled: blocks.filter((b) => b.enabled !== false).length,
    slots: blocks.filter((b) => b.kind === 'slot').map((b) => b.slot),
    sampler: Object.keys((result && result.sampler) || {}),
    ignoredPrompts,
    ignoredSettings
  };
}

/** Sample values for a live stack preview, per prose task variable. */
export const PREVIEW_VARS = {
  words: 350, direction: '', input: 'I look around and wait.', beat: '', scenario: '', speakers: '', events: '', focus: ''
};

/**
 * The project settings key a preset kind maps to ("Use in this story"), or null.
 * @param {string} kind
 * @returns {string|null}
 */
export function projectSettingKey(kind) {
  return { rating: 'ratingId', style: 'styleId', stack: 'stackId', sampler: 'samplerId', artStyle: 'artStyleId', livingPreset: 'livingPresetId', genre: 'genreIds' }[kind] || null;
}

/**
 * The app default key a preset kind maps to ("Use for new stories"), or null.
 * @param {string} kind
 * @returns {string|null}
 */
export function defaultSettingKey(kind) {
  return { rating: 'ratingId', style: 'styleId', artStyle: 'artStyleId', stack: 'stackId', sampler: 'samplerId' }[kind] || null;
}

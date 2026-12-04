// What a character card asks of the prompt: its own system prompt, post-history instructions,
// depth prompt, example dialogue and greetings, read from where card import keeps them
// (fields.ext.data / fields.ext.extensions), plus the character macros ({{description}},
// {{charPrompt}}, {{mesExamples}}...). Re-exported by cards.js and prompt.js.

import { expandMacros } from './macros.js';
import { playerName } from './prompt-render.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const list = (v) => (Array.isArray(v) ? v.map(str).filter((x) => x !== '') : []);
const ROLES = ['system', 'user', 'assistant'];

const DESCRIPTION_FIELDS = [['Age', 'age'], ['Species', 'species'], ['Pronouns', 'pronouns'], ['Role', 'role'],
  ['Occupation', 'occupation'], ['Appearance', 'appearance'], ['Voice', 'voice'], ['Drives', 'drives'],
  ['Backstory', 'backstory'], ['Secrets', 'secrets'], ['Intimacy', 'intimacy']];

/**
 * Card description from structured fields. A character with only an appearance (e.g. imported
 * from a card) gives that text unchanged; otherwise labelled lines, so other apps see every field.
 * @param {object} entry character entry
 * @returns {string}
 */
export function composeDescription(entry) {
  const f = (entry && entry.fields) || {};
  const goals = list(f.goals);
  const lines = [];
  for (const [label, key] of DESCRIPTION_FIELDS) if (str(f[key]).trim()) lines.push([label, str(f[key]).trim()]);
  if (goals.length) lines.push(['Goals', goals.join('; ')]);
  const summary = str(entry && entry.summary).trim();
  if (!summary && lines.length === 1 && lines[0][0] === 'Appearance') return str(f.appearance);
  if (!summary && !lines.length) return '';
  return [summary, ...lines.map(([l, v]) => `${l}: ${v}`)].filter(Boolean).join('\n');
}

/**
 * The card's own instructions and metadata.
 * @param {object} entry character entry
 * @returns {{ systemPrompt: string, postHistory: string, depthPrompt: { prompt: string, depth: number,
 *   role: 'system'|'user'|'assistant' } | null, creatorNotes: string, version: string, creator: string }}
 */
export function cardFields(entry) {
  const f = (entry && entry.fields) || {};
  const ext = f.ext && typeof f.ext === 'object' ? f.ext : {};
  const data = ext.data && typeof ext.data === 'object' ? ext.data : {};
  const extensions = ext.extensions && typeof ext.extensions === 'object' ? ext.extensions : {};
  const dp = extensions.depth_prompt && typeof extensions.depth_prompt === 'object' ? extensions.depth_prompt : null;
  const depth = dp ? Math.max(0, Math.floor(Number(dp.depth))) : 4;
  return {
    systemPrompt: str(data.system_prompt),
    postHistory: str(data.post_history_instructions),
    depthPrompt: dp && str(dp.prompt).trim()
      ? { prompt: str(dp.prompt), depth: Number.isFinite(depth) ? depth : 4, role: ROLES.includes(dp.role) ? dp.role : 'system' }
      : null,
    creatorNotes: str(entry && entry.body),
    version: str(data.character_version),
    creator: str(data.creator)
  };
}

/**
 * Write one card instruction where card export reads it (UI helper). `key`: 'systemPrompt',
 * 'postHistory', 'depthPrompt' (text), 'depthPromptDepth', 'depthPromptRole'. Mutates the entry.
 * @param {object} entry
 * @param {string} key
 * @param {unknown} value
 */
export function setCardField(entry, key, value) {
  if (!entry.fields || typeof entry.fields !== 'object') entry.fields = {};
  const f = entry.fields;
  if (!f.ext || typeof f.ext !== 'object') f.ext = {};
  if (key === 'systemPrompt' || key === 'postHistory') {
    if (!f.ext.data || typeof f.ext.data !== 'object') f.ext.data = {};
    f.ext.data[key === 'systemPrompt' ? 'system_prompt' : 'post_history_instructions'] = str(value);
    return;
  }
  if (!f.ext.extensions || typeof f.ext.extensions !== 'object') f.ext.extensions = {};
  const cur = f.ext.extensions.depth_prompt && typeof f.ext.extensions.depth_prompt === 'object'
    ? f.ext.extensions.depth_prompt : { prompt: '', depth: 4, role: 'system' };
  if (key === 'depthPrompt') cur.prompt = str(value);
  else if (key === 'depthPromptDepth') cur.depth = Math.max(0, Math.floor(Number(value) || 0));
  else if (key === 'depthPromptRole') cur.role = ROLES.includes(value) ? value : 'system';
  f.ext.extensions.depth_prompt = cur;
}

/** Example dialogue as SillyTavern sends it: each block after a `<START>` line. */
export function mesExamples(entry) {
  const samples = list(entry && entry.fields && entry.fields.speechSamples);
  return samples.map((s) => `<START>\n${s}`).join('\n');
}

/**
 * Character values for the macro expander: description, personality, scenario, charPrompt,
 * charInstruction, charDepthPrompt, charCreatorNotes, charFirstMessage, charVersion, mesExamples,
 * mesExamplesRaw. Empty strings when there is no character.
 * @param {object|null} entry
 * @returns {Record<string, string>}
 */
export function characterValues(entry) {
  if (!entry) {
    return {
      description: '', personality: '', scenario: '', charPrompt: '', charInstruction: '', charDepthPrompt: '',
      charCreatorNotes: '', charFirstMessage: '', charVersion: '', mesExamples: '', mesExamplesRaw: ''
    };
  }
  const f = entry.fields || {};
  const c = cardFields(entry);
  return {
    description: composeDescription(entry),
    personality: str(f.personality),
    scenario: str(f.scenario),
    charPrompt: c.systemPrompt,
    charInstruction: c.postHistory,
    charDepthPrompt: c.depthPrompt ? c.depthPrompt.prompt : '',
    charCreatorNotes: c.creatorNotes,
    charFirstMessage: str(f.firstMessage),
    charVersion: c.version,
    mesExamples: mesExamples(entry),
    mesExamplesRaw: list(f.speechSamples).join('\n')
  };
}

/**
 * The greetings a chat with this character can open with: the first message, then every
 * alternate greeting, with macros expanded ({{user}} = the player, {{char}} = the character, and
 * the rest of the macro set). Empty greetings are left out. The chat view shows them as swipes.
 * @param {object} entry character entry
 * @param {{ project?: object, session?: object, user?: string, values?: object, vars?: object,
 *   now?: Date, rng?: object, seed?: string }} [opts]
 * @returns {string[]}
 */
export function greetingsFor(entry, opts = {}) {
  if (!entry) return [];
  const f = entry.fields || {};
  const raw = [str(f.firstMessage), ...list(f.alternateGreetings)].filter((g) => g.trim());
  const user = opts.user !== undefined ? str(opts.user) : playerName(opts.project || null, opts.session || null);
  const values = { ...characterValues(entry), user, player: user, char: entry.name || '', ...(opts.values || {}) };
  return raw.map((g) => expandMacros(g, {
    values, vars: opts.vars, now: opts.now, rng: opts.rng, seed: opts.seed || (opts.session && opts.session.id) || ''
  }));
}

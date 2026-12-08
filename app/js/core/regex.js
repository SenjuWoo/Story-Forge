// Regex scripts (0.5.0, SillyTavern's regex extension). A script finds text with a regular
// expression and replaces it; where it runs is its placement (what the player sends, what the
// model writes, reasoning, lore, slash-command text) and whether it changes the stored message,
// only what is shown, or only what is sent to the model. DOM-free.
//
// Scripts keep SillyTavern's field names so a script exported here imports there and back:
//   { id, scriptName, findRegex, replaceString, trimStrings[], placement[], disabled,
//     markdownOnly, promptOnly, runOnEdit, substituteRegex 0|1|2, minDepth, maxDepth }
//
// Scopes, in SillyTavern's order: global (app settings), preset (the chat's prompt stack, the
// counterpart of a SillyTavern preset), character (the speaking character's card,
// data.extensions.regex_scripts). A world's own scripts (project.settings.regexScripts) run after
// the global ones. Preset and character scripts come from files other people wrote, so they run
// only once the user allows them, as SillyTavern asks.

import { uid } from './util.js';

/** SillyTavern's placement numbers (regex_placement); 0 (Markdown) and 4 (sendAs) are retired. */
export const REGEX_PLACEMENT = Object.freeze({ USER_INPUT: 1, AI_OUTPUT: 2, SLASH_COMMAND: 3, WORLD_INFO: 5, REASONING: 6 });

/** The placements a script can pick, in editor order. */
export const PLACEMENT_LABELS = Object.freeze([
  { id: REGEX_PLACEMENT.USER_INPUT, label: 'What you send' },
  { id: REGEX_PLACEMENT.AI_OUTPUT, label: 'Replies' },
  { id: REGEX_PLACEMENT.REASONING, label: 'Reasoning' },
  { id: REGEX_PLACEMENT.WORLD_INFO, label: 'Lore entries' },
  { id: REGEX_PLACEMENT.SLASH_COMMAND, label: 'Slash command text' }
]);

/** How macros are expanded inside the find pattern (substitute_find_regex). */
export const SUBSTITUTE = Object.freeze({ NONE: 0, RAW: 1, ESCAPED: 2 });

const str = (v) => (v === null || v === undefined ? '' : String(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const VALID_PLACEMENTS = new Set(Object.values(REGEX_PLACEMENT));
const MAX_PATTERN = 20000;
const MAX_SCRIPTS = 500;

const depthOf = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : null;
};

/**
 * One script in the stored shape. Unknown fields are dropped; a missing id gets one. Returns null
 * for something that is not a script (no object or no find pattern field at all).
 * @param {object} raw
 * @returns {object|null}
 */
export function normalizeScript(raw) {
  if (!isObj(raw)) return null;
  if (!('findRegex' in raw) && !('scriptName' in raw)) return null;
  const placement = (Array.isArray(raw.placement) ? raw.placement : [])
    .map((p) => Math.floor(Number(p))).filter((p) => VALID_PLACEMENTS.has(p));
  const sub = Math.floor(Number(raw.substituteRegex));
  return {
    id: str(raw.id).trim() || uid('rx-'),
    scriptName: str(raw.scriptName).trim() || 'Untitled script',
    findRegex: str(raw.findRegex).slice(0, MAX_PATTERN),
    replaceString: str(raw.replaceString),
    trimStrings: (Array.isArray(raw.trimStrings) ? raw.trimStrings : []).map(str).filter(Boolean),
    placement: [...new Set(placement)],
    disabled: !!raw.disabled,
    markdownOnly: !!raw.markdownOnly,
    promptOnly: !!raw.promptOnly,
    runOnEdit: raw.runOnEdit === undefined ? true : !!raw.runOnEdit,
    substituteRegex: sub === SUBSTITUTE.RAW || sub === SUBSTITUTE.ESCAPED ? sub : SUBSTITUTE.NONE,
    minDepth: depthOf(raw.minDepth),
    maxDepth: depthOf(raw.maxDepth)
  };
}

/**
 * A list of scripts from anything SillyTavern writes: an array, one exported script, or an
 * object holding `regex` / `regex_scripts` / `extensions.regex_scripts`.
 * @param {unknown} data
 * @returns {object[]}
 */
export function scriptsFrom(data) {
  let list = [];
  if (Array.isArray(data)) list = data;
  else if (isObj(data)) {
    if (Array.isArray(data.regex_scripts)) list = data.regex_scripts;
    else if (isObj(data.extensions) && Array.isArray(data.extensions.regex_scripts)) list = data.extensions.regex_scripts;
    else if (isObj(data.data) && isObj(data.data.extensions) && Array.isArray(data.data.extensions.regex_scripts)) list = data.data.extensions.regex_scripts;
    else if (Array.isArray(data.regex)) list = data.regex;
    else list = [data];
  }
  return list.slice(0, MAX_SCRIPTS).map(normalizeScript).filter(Boolean);
}

/**
 * Merge scripts into a list: same id replaces, new ones are appended. -> { list, added, replaced }.
 * @param {object[]} list
 * @param {object[]} incoming
 */
export function mergeScripts(list, incoming) {
  const out = (Array.isArray(list) ? list : []).map(normalizeScript).filter(Boolean);
  let added = 0;
  let replaced = 0;
  for (const s of incoming || []) {
    const n = normalizeScript(s);
    if (!n) continue;
    const i = out.findIndex((x) => x.id === n.id);
    if (i >= 0) { out[i] = n; replaced++; } else { out.push(n); added++; }
  }
  return { list: out.slice(0, MAX_SCRIPTS), added, replaced };
}

const cache = new Map();

/**
 * SillyTavern's regexFromString: `/pattern/flags` with valid flags, else the whole text as a
 * pattern. An invalid pattern -> null. Compiled patterns are cached.
 * @param {string} input
 * @returns {RegExp|null}
 */
export function regexFromString(input) {
  const s = str(input);
  if (!s) return null;
  if (cache.has(s)) {
    const rx = cache.get(s);
    if (rx) rx.lastIndex = 0;
    return rx;
  }
  let rx = null;
  try {
    const m = /^(\/?)(.+)\1([a-z]*)$/is.exec(s);
    if (m && m[1] === '/' && m[3] && !/^(?!.*?(.).*?\1)[gimsuyd]+$/.test(m[3])) rx = new RegExp(s);
    else if (m && m[1] === '/') rx = new RegExp(m[2], m[3]);
    else rx = new RegExp(s);
  } catch {
    rx = null;
  }
  if (cache.size > 1000) cache.delete(cache.keys().next().value);
  cache.set(s, rx);
  return rx;
}

/** SillyTavern's sanitizeRegexMacro: a macro value made literal inside a pattern. */
export function escapeForPattern(x) {
  if (typeof x !== 'string' || !x) return x;
  return x.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (c) => ({ '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v', '\f': '\\f', '\0': '\\0' }[c] || `\\${c}`));
}

/**
 * Run one script on a text. `macros(text, { charName, escape })` expands {{char}}, {{user}} and the
 * rest; without it macros stay as written. Disabled scripts, empty patterns and invalid patterns
 * leave the text alone.
 * @param {object} script
 * @param {string} text
 * @param {{ macros?: (text: string, o?: { charName?: string, escape?: (s: string) => string }) => string, charName?: string }} [opts]
 * @returns {string}
 */
export function runScript(script, text, { macros, charName } = {}) {
  const raw = str(text);
  if (!script || script.disabled || !script.findRegex || !raw) return raw;
  const M = typeof macros === 'function' ? macros : (t) => t;
  let pattern = script.findRegex;
  if (script.substituteRegex === SUBSTITUTE.RAW) pattern = M(pattern, { charName });
  else if (script.substituteRegex === SUBSTITUTE.ESCAPED) pattern = M(pattern, { charName, escape: escapeForPattern });
  const rx = regexFromString(pattern);
  if (!rx) return raw;
  const trims = (script.trimStrings || []).map((t) => M(t, { charName })).filter(Boolean);
  const trim = (s) => {
    let out = s;
    for (const t of trims) out = out.split(t).join('');
    return out;
  };
  const replacement = str(script.replaceString).replace(/\{\{match\}\}/gi, '$0');
  return raw.replace(rx, (...args) => {
    // args: match, p1..pn, offset, string[, groups]
    const hasGroups = isObj(args[args.length - 1]);
    const groups = hasGroups ? args[args.length - 1] : null;
    const caps = args.slice(0, hasGroups ? -3 : -2);
    const filled = replacement.replace(/\$(\d+)|\$<([^>]+)>/g, (_, num, name) => {
      const m = num !== undefined ? caps[Number(num)] : (groups ? groups[name] : undefined);
      return m ? trim(String(m)) : '';
    });
    return M(filled, { charName });
  });
}

/**
 * Run every script that applies, in order. Which scripts run follows SillyTavern exactly:
 * - `isMarkdown` (drawing a message): only display-only scripts;
 * - `isPrompt` (building the request): only prompt-only scripts;
 * - neither (storing a message): only scripts that are neither.
 * `isEdit` skips scripts without runOnEdit; `depth` (0 = the newest message) is checked against
 * minDepth / maxDepth.
 * @param {object[]} scripts
 * @param {string} text
 * @param {number} placement REGEX_PLACEMENT value
 * @param {{ isMarkdown?: boolean, isPrompt?: boolean, isEdit?: boolean, depth?: number, macros?: Function, charName?: string }} [opts]
 * @returns {string}
 */
export function applyScripts(scripts, text, placement, opts = {}) {
  let out = str(text);
  if (!out || !Array.isArray(scripts) || !scripts.length || !VALID_PLACEMENTS.has(placement)) return out;
  const { isMarkdown = false, isPrompt = false, isEdit = false, depth } = opts;
  for (const s of scripts) {
    if (!s || s.disabled) continue;
    const lane = (s.markdownOnly && isMarkdown) || (s.promptOnly && isPrompt)
      || (!s.markdownOnly && !s.promptOnly && !isMarkdown && !isPrompt);
    if (!lane) continue;
    if (isEdit && !s.runOnEdit) continue;
    if (typeof depth === 'number') {
      if (s.minDepth !== null && s.minDepth !== undefined && s.minDepth >= -1 && depth < s.minDepth) continue;
      if (s.maxDepth !== null && s.maxDepth !== undefined && s.maxDepth >= 0 && depth > s.maxDepth) continue;
    }
    if (!Array.isArray(s.placement) || !s.placement.includes(placement)) continue;
    out = runScript(s, out, opts);
  }
  return out;
}

/** A character entry's own scripts (its card's data.extensions.regex_scripts). */
export function characterScripts(entry) {
  const ext = entry && entry.fields && isObj(entry.fields.ext) ? entry.fields.ext : null;
  const list = ext && isObj(ext.extensions) && Array.isArray(ext.extensions.regex_scripts) ? ext.extensions.regex_scripts : [];
  return list.map(normalizeScript).filter(Boolean);
}

/** Store a character's scripts on its card fields (kept on export). */
export function setCharacterScripts(entry, scripts) {
  if (!entry) return;
  if (!isObj(entry.fields)) entry.fields = {};
  if (!isObj(entry.fields.ext)) entry.fields.ext = {};
  if (!isObj(entry.fields.ext.extensions)) entry.fields.ext.extensions = {};
  const list = (scripts || []).map(normalizeScript).filter(Boolean);
  if (list.length) entry.fields.ext.extensions.regex_scripts = list;
  else delete entry.fields.ext.extensions.regex_scripts;
}

/** Is this character's card allowed to run its scripts in this world? */
export function characterAllowed(project, entryId) {
  const list = project && project.settings && Array.isArray(project.settings.regexAllowed) ? project.settings.regexAllowed : [];
  return !!entryId && list.includes(entryId);
}

/** Allow or stop a character's scripts in this world. */
export function setCharacterAllowed(project, entryId, on) {
  if (!project || !entryId) return;
  if (!isObj(project.settings)) project.settings = {};
  const list = Array.isArray(project.settings.regexAllowed) ? project.settings.regexAllowed.filter((x) => x !== entryId) : [];
  if (on) list.push(entryId);
  project.settings.regexAllowed = list;
}

/**
 * Every script that runs for this chat, in order: global, world, preset (when allowed), the
 * speaking character's (when allowed).
 * @param {{ settings?: object, project?: object, stack?: object, character?: object }} where
 * @returns {object[]}
 */
export function collectScripts({ settings, project, stack, character } = {}) {
  const list = (v) => (Array.isArray(v) ? v.map(normalizeScript).filter(Boolean) : []);
  const out = [...list(settings && settings.regexScripts), ...list(project && project.settings && project.settings.regexScripts)];
  if (stack && stack.regexAllowed) out.push(...list(stack.regexScripts));
  if (character && characterAllowed(project, character.id)) out.push(...characterScripts(character));
  return out;
}

/**
 * Test a script on a sample, as the editor's preview does: the result and whether the pattern is
 * valid. Placement and lane are ignored.
 * @param {object} script
 * @param {string} sample
 * @param {{ macros?: Function, charName?: string }} [opts]
 * @returns {{ ok: boolean, out: string, error: string }}
 */
export function tryScript(script, sample, opts = {}) {
  const s = normalizeScript({ ...script, disabled: false });
  if (!s || !s.findRegex) return { ok: false, out: str(sample), error: 'No find pattern yet.' };
  let pattern = s.findRegex;
  if (s.substituteRegex && typeof opts.macros === 'function') {
    pattern = opts.macros(pattern, { charName: opts.charName, escape: s.substituteRegex === SUBSTITUTE.ESCAPED ? escapeForPattern : undefined });
  }
  if (!regexFromString(pattern)) return { ok: false, out: str(sample), error: 'This pattern is not a valid regular expression.' };
  return { ok: true, out: runScript(s, sample, opts), error: '' };
}

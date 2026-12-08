// Macro expander: `{{name}}` values plus the SillyTavern macro set (names, time, dice, picks,
// variables, conditionals). DOM-free and self-contained (no imports), so util.js can re-export
// renderMacros without an import cycle. docs/MACROS.md lists every macro.
//
// Rules
// - Caller values win: an own property of `values` (exact name, then case-insensitive) is used
//   even when it is ''. Function values are called with the macro text.
// - Then the built-in macros below. Unknown macros stay exactly as written.
// - Nested macros resolve inside-out: `{{random::{{user}}::{{char}}}}` resolves the names first.
// - A substituted value is never scanned again (a value holding "{{char}}" stays literal).
// - `{{// comment}}` is removed before anything else, so a comment never runs a macro.

const TRIM = '\u0001TRIM\u0001';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Alternative names (lower case) -> the canonical lower-case name.
const ALIASES = {
  chardescription: 'description', charpersonality: 'personality', charscenario: 'scenario',
  charjailbreak: 'charinstruction', creatornotes: 'charcreatornotes', greeting: 'charfirstmessage',
  charifnotgroup: 'char', idle_duration: 'idleduration', varexists: 'hasvar', flushvar: 'deletevar',
  globalvarexists: 'hasglobalvar', flushglobalvar: 'deleteglobalvar', maxprompttokens: 'maxprompt',
  maxcontexttokens: 'maxcontext', maxresponsetokens: 'maxresponse', comment: 'noop',
  version: 'charversion', char_version: 'charversion', setvarindex: 'setvarkey', getvarindex: 'getvarkey',
  setglobalvarindex: 'setglobalvarkey', getglobalvarindex: 'getglobalvarkey'
};

/** Names the data layer fills (prompt.js passes them as values). Listed for docs and the UI. */
export const DATA_MACROS = [
  'user', 'char', 'player', 'language', 'title', 'world', 'group', 'groupNotMuted', 'notChar', 'charIfNotGroup',
  'charPrompt', 'charInstruction', 'charJailbreak', 'description', 'charDescription', 'personality', 'charPersonality',
  'scenario', 'charScenario', 'persona', 'mesExamples', 'mesExamplesRaw', 'charDepthPrompt', 'charCreatorNotes',
  'creatorNotes', 'charFirstMessage', 'greeting', 'charVersion', 'model', 'input', 'lastMessage', 'lastUserMessage',
  'lastCharMessage', 'lastMessageId', 'firstIncludedMessageId', 'firstDisplayedMessageId', 'lastSwipeId',
  'currentSwipeId', 'allChatRange', 'lastGenerationType', 'maxPrompt', 'maxContext', 'maxResponse'
];

/** Built-in macros the expander itself runs. */
export const BUILTIN_MACROS = [
  'newline', 'space', 'trim', 'noop', 'reverse', 'random', 'pick', 'roll', 'time', 'time_UTC±N', 'date', 'weekday',
  'isotime', 'isodate', 'datetimeformat', 'idleDuration', 'timeDiff', 'setvar', 'getvar', 'addvar', 'incvar', 'decvar',
  'hasvar', 'deletevar', 'setvarkey', 'getvarkey', 'setglobalvar', 'getglobalvar', 'addglobalvar', 'incglobalvar',
  'decglobalvar', 'hasglobalvar', 'deleteglobalvar', 'setglobalvarkey', 'getglobalvarkey', 'banned', 'original', 'outlet',
  'if', 'else', 'isMobile', 'hasExtension'
];

// ---------- small helpers ----------

function hashString(s) {
  let h = 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 over a uint32 seed; returns next() in [0, 1). */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;
}

/**
 * Format a date with moment.js-style tokens (the subset SillyTavern cards use):
 * YYYY YY MMMM MMM MM M Do DD D dddd ddd dd d HH H hh h mm m ss s A a, and [literal text].
 * @param {Date} d
 * @param {string} fmt
 * @param {{ utc?: boolean }} [opts]
 * @returns {string}
 */
export function formatDate(d, fmt, { utc = false } = {}) {
  const g = utc
    ? { y: d.getUTCFullYear(), mo: d.getUTCMonth(), day: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
    : { y: d.getFullYear(), mo: d.getMonth(), day: d.getDate(), wd: d.getDay(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds() };
  const h12 = g.h % 12 === 0 ? 12 : g.h % 12;
  const map = {
    YYYY: String(g.y), YY: pad(g.y % 100), MMMM: MONTHS[g.mo], MMM: MONTHS[g.mo].slice(0, 3), MM: pad(g.mo + 1), M: String(g.mo + 1),
    Do: ordinal(g.day), DD: pad(g.day), D: String(g.day), dddd: DAYS[g.wd], ddd: DAYS[g.wd].slice(0, 3), dd: DAYS[g.wd].slice(0, 2),
    d: String(g.wd), HH: pad(g.h), H: String(g.h), hh: pad(h12), h: String(h12), mm: pad(g.mi), m: String(g.mi), ss: pad(g.s),
    s: String(g.s), A: g.h < 12 ? 'AM' : 'PM', a: g.h < 12 ? 'am' : 'pm'
  };
  return String(fmt).replace(/\[([^\]]*)]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|A|a/g,
    (tok, lit) => (lit !== undefined ? lit : map[tok]));
}

/**
 * A duration in words, the way moment.js `humanize` says it ("a few seconds", "5 minutes",
 * "an hour", "3 days", "a year").
 * @param {number} ms
 * @returns {string}
 */
export function humanizeDuration(ms) {
  const s = Math.abs(Number(ms) || 0) / 1000;
  if (s < 45) return 'a few seconds';
  if (s < 90) return 'a minute';
  if (s < 45 * 60) return `${Math.round(s / 60)} minutes`;
  if (s < 90 * 60) return 'an hour';
  if (s < 22 * 3600) return `${Math.round(s / 3600)} hours`;
  if (s < 36 * 3600) return 'a day';
  const days = s / 86400;
  if (days < 26) return `${Math.round(days)} days`;
  if (days < 45) return 'a month';
  if (days < 320) return `${Math.round(days / 30.4)} months`;
  if (days < 548) return 'a year';
  return `${Math.round(days / 365)} years`;
}

function parseTime(v) {
  if (v instanceof Date) return v.getTime();
  const s = String(v ?? '').trim();
  if (!s) return NaN;
  if (/^-?\d+$/.test(s)) return Number(s);
  return Date.parse(s);
}

// A single-argument list for random/pick: "a, b, c" (a comma inside an item is written "\,").
function splitList(arg) {
  return String(arg ?? '').split(/(?<!\\),/).map((x) => x.replace(/\\,/g, ',').trim());
}

const FALSY = new Set(['', 'false', 'off', '0']);

function numberish(v) {
  const s = String(v ?? '').trim();
  return s !== '' && Number.isFinite(Number(s));
}

// Variable names come from prompt text: read and write own properties only, so a name like
// "toString" or "__proto__" is an ordinary variable.
const own = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const put = (o, k, v) => { Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true }); return v; };

function store(env, scope) {
  if (!env.vars || typeof env.vars !== 'object') env.vars = {};
  if (!env.vars[scope] || typeof env.vars[scope] !== 'object') env.vars[scope] = {};
  return env.vars[scope];
}

function addTo(cur, add) {
  if (cur === undefined || cur === null || cur === '') return numberish(add) ? Number(add) : String(add ?? '');
  if (numberish(cur) && numberish(add)) return Number(cur) + Number(add);
  if (typeof cur === 'string' && cur.trim().startsWith('[')) {
    try {
      const list = JSON.parse(cur);
      if (Array.isArray(list)) { list.push(add); return JSON.stringify(list); }
    } catch { /* not a list */ }
  }
  return `${cur}${add ?? ''}`;
}

const asText = (v) => (v === undefined || v === null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)));

// ---------- value lookup ----------

function lookup(env, name) {
  const values = env.values || {};
  if (Object.prototype.hasOwnProperty.call(values, name)) return { found: true, v: values[name] };
  const lower = name.toLowerCase();
  if (!env._lower) {
    env._lower = {};
    for (const k of Object.keys(values)) if (!(k.toLowerCase() in env._lower)) env._lower[k.toLowerCase()] = k;
  }
  let key = env._lower[lower];
  if (key === undefined && ALIASES[lower]) key = env._lower[ALIASES[lower]];
  if (key === undefined) return { found: false };
  return { found: true, v: values[key] };
}

function valueText(env, name, raw) {
  const r = lookup(env, name);
  if (!r.found) return undefined;
  let v = r.v;
  if (typeof v === 'function') v = v(raw);
  if (v === undefined || v === null) return undefined;
  return String(v);
}

function truthy(env, cond) {
  let c = String(cond ?? '').trim();
  let invert = false;
  if (c.startsWith('!')) { invert = true; c = c.slice(1).trim(); }
  let value = c;
  const local = /^\.([\w-]+)$/.exec(c);
  const global = /^\$([\w-]+)$/.exec(c);
  if (local) value = asText(own(store(env, 'local'), local[1]));
  else if (global) value = asText(own(store(env, 'global'), global[1]));
  else if (/^[\w-]+$/.test(c)) {
    const v = valueText(env, c, c);
    if (v !== undefined) value = v;
  }
  const result = !FALSY.has(String(value).trim().toLowerCase());
  return invert ? !result : result;
}

// ---------- built-ins ----------

function rngOf(env) {
  if (env.rng && typeof env.rng.next === 'function') return () => env.rng.next();
  if (typeof env.rng === 'function') return env.rng;
  return Math.random;
}

function rollDice(spec, next) {
  const s = String(spec ?? '').replace(/\s+/g, '').toLowerCase();
  if (!s) return '';
  const m = /^(\d*)d(\d+)([+-]\d+)?$/.exec(/^\d+$/.test(s) ? `1d${s}` : s);
  if (!m) return '';
  const count = Math.min(1000, Math.max(1, Number(m[1] || 1)));
  const sides = Number(m[2]);
  if (!(sides > 0)) return '';
  let total = 0;
  for (let i = 0; i < count; i++) total += 1 + Math.floor(next() * sides);
  return String(total + Number(m[3] || 0));
}

function nowOf(env) {
  const n = env.now;
  if (n instanceof Date) return n;
  if (typeof n === 'number' || typeof n === 'string') return new Date(n);
  return new Date();
}

const VAR_OPS = {
  set: (st, n, v) => { put(st, n, numberish(v) ? Number(v) : v); return ''; },
  get: (st, n) => asText(own(st, n)),
  add: (st, n, v) => { put(st, n, addTo(own(st, n), v)); return ''; },
  inc: (st, n) => String(put(st, n, (Number(own(st, n)) || 0) + 1)),
  dec: (st, n) => String(put(st, n, (Number(own(st, n)) || 0) - 1)),
  has: (st, n) => (Object.prototype.hasOwnProperty.call(st, n) ? 'true' : 'false'),
  delete: (st, n) => { delete st[n]; return ''; }
};

// {{setvarkey::name::key::value}} / {{getvarkey::name::key}}: the variable holds a JSON object or
// list (as SillyTavern stores it); a numeric key indexes a list, any other key an object. A set
// on a missing variable creates a list for a numeric key and an object otherwise.
function varKey(st, name, rawKey, value) {
  const key = String(rawKey ?? '').trim();
  const idx = numberish(key) ? Number(key) : null;
  let cur = own(st, name);
  if (typeof cur === 'string') {
    try { cur = JSON.parse(cur); } catch { cur = undefined; }
  }
  if (value === undefined) {
    if (!cur || typeof cur !== 'object') return '';
    return asText(own(cur, idx === null ? key : idx));
  }
  if (!cur || typeof cur !== 'object') cur = idx === null ? {} : [];
  put(cur, idx === null || !Array.isArray(cur) ? key : idx, numberish(value) ? Number(value) : value);
  put(st, name, JSON.stringify(cur));
  return '';
}

function builtin(lname, args, legacy, env, ctx) {
  const arg0 = args.length ? args[0] : legacy;
  switch (lname) {
    case 'newline': return '\n'.repeat(Math.max(1, Math.min(100, Number(arg0) || 1)));
    // Story Forge is a desktop app with no SillyTavern extensions: both answer false, as
    // SillyTavern does on a desktop without that extension.
    case 'ismobile': return 'false';
    case 'hasextension': return 'false';
    case 'space': return ' '.repeat(Math.max(1, Math.min(100, Number(arg0) || 1)));
    case 'trim': return TRIM;
    case 'noop': return '';
    case 'reverse': return Array.from(String(arg0 ?? '')).reverse().join('');
    case 'random':
    case 'pick': {
      const list = args.length > 1 ? args.map((x) => x) : splitList(arg0);
      if (!list.length || (list.length === 1 && list[0] === '')) return '';
      if (lname === 'random') return list[Math.floor(rngOf(env)() * list.length)];
      // Stable for a chat and a position: the same text at the same place picks the same item.
      const next = seeded(hashString(`${env.seed ?? ''}|${ctx.contentHash}|${ctx.offset}`));
      return list[Math.floor(next() * list.length)];
    }
    case 'roll': return rollDice(arg0, rngOf(env));
    case 'time': return formatDate(nowOf(env), 'h:mm A');
    case 'date': return formatDate(nowOf(env), 'MMMM D, YYYY');
    case 'weekday': return formatDate(nowOf(env), 'dddd');
    case 'isotime': return formatDate(nowOf(env), 'HH:mm');
    case 'isodate': return formatDate(nowOf(env), 'YYYY-MM-DD');
    case 'datetimeformat': return formatDate(nowOf(env), arg0 ?? '');
    case 'idleduration': {
      const last = parseTime(lookup(env, 'lastUserTime').v);
      return Number.isFinite(last) ? humanizeDuration(nowOf(env).getTime() - last) : 'just now';
    }
    case 'timediff': {
      const a = parseTime(args[0]);
      const b = parseTime(args[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
      const words = humanizeDuration(a - b);
      return a - b >= 0 ? `in ${words}` : `${words} ago`;
    }
    case 'banned': {
      const word = String(arg0 ?? '').trim().replace(/^"(.*)"$/s, '$1');
      if (word && Array.isArray(env.banned)) env.banned.push(word);
      return '';
    }
    case 'original': return env.original === undefined || env.original === null ? '' : String(env.original);
    case 'outlet': {
      const o = env.outlets && Object.prototype.hasOwnProperty.call(env.outlets, String(arg0 ?? '').trim()) ? env.outlets[String(arg0).trim()] : '';
      return asText(o);
    }
    case 'if': {
      if (args.length < 2 && legacy === undefined) return undefined;
      const cond = args.length ? args[0] : legacy;
      return truthy(env, cond) ? (args[1] ?? '') : (args[2] ?? '');
    }
    case 'else':
    case '/if': return '';
    default: break;
  }
  const k = /^(set|get)(global)?varkey$/.exec(lname);
  if (k) {
    const name = String(args[0] ?? '').trim();
    if (!name || args.length < 2) return '';
    return varKey(store(env, k[2] ? 'global' : 'local'), name, args[1], k[1] === 'set' ? args.slice(2).join('::').split(TRIM).join('') : undefined);
  }
  const v = /^(set|get|add|inc|dec|has|delete)(global)?var$/.exec(lname);
  if (v) {
    const name = String(arg0 ?? '').trim();
    if (!name) return '';
    const value = args.length > 1 ? args.slice(1).join('::') : '';
    return VAR_OPS[v[1]](store(env, v[2] ? 'global' : 'local'), name, value.split(TRIM).join(''));
  }
  const utc = /^time_utc([+-]\d{1,2})$/.exec(lname);
  if (utc) return formatDate(new Date(nowOf(env).getTime() + Number(utc[1]) * 3600000), 'h:mm A', { utc: true });
  return undefined;
}

// Split the inside of a macro into a name and arguments:
// name::a::b (current), name:a,b (legacy random/roll), name arg (datetimeformat, roll, banned, if).
function splitMacro(s) {
  if (s.includes('::')) {
    const parts = s.split('::');
    return { name: parts[0].trim(), args: parts.slice(1), legacy: undefined };
  }
  const colon = /^([A-Za-z_][\w]*):(?!:)([\s\S]*)$/.exec(s);
  if (colon) return { name: colon[1], args: [], legacy: colon[2] };
  const space = /^(\/?[A-Za-z_][\w±+-]*)\s+([\s\S]+)$/.exec(s);
  if (space) return { name: space[1], args: [], legacy: space[2] };
  return { name: s.trim(), args: [], legacy: undefined };
}

function evaluate(inner, env, ctx) {
  const s = inner.trim();
  if (!s) return undefined;
  if (s.startsWith('//')) return '';
  const direct = valueText(env, s, s);
  if (direct !== undefined) return direct;
  const { name, args, legacy } = splitMacro(s);
  if (!name) return undefined;
  const lname = name.toLowerCase();
  return builtin(ALIASES[lname] || lname, args, legacy, env, ctx);
}

// End index of the `}}` that closes the `{{` at `start`, or -1.
function closing(text, start) {
  let depth = 0;
  let j = start;
  while (j < text.length - 1) {
    if (text[j] === '{' && text[j + 1] === '{') { depth++; j += 2; continue; }
    if (text[j] === '}' && text[j + 1] === '}') {
      depth--;
      if (depth === 0) return j;
      j += 2;
      continue;
    }
    j++;
  }
  return -1;
}

const IF_OPEN = /^\s*if(?:\s+|::)([\s\S]*)$/i;
const IF_CLOSE = /^\s*\/if\s*$/i;
const ELSE = /^\s*else\s*$/i;

// For a scoped {{if cond}} that ends at `from`, find the matching {{/if}} and a top-level {{else}}.
function findIfBlock(text, from) {
  let depth = 1;
  let i = from;
  let elseAt = null;
  while (i < text.length) {
    const open = text.indexOf('{{', i);
    if (open < 0) return null;
    const end = closing(text, open);
    if (end < 0) return null;
    const inner = text.slice(open + 2, end);
    if (IF_OPEN.test(inner) && !inner.includes('::', inner.indexOf('::') + 2)) depth++;
    else if (IF_CLOSE.test(inner)) {
      depth--;
      if (depth === 0) return { elseAt, closeStart: open, closeEnd: end + 2 };
    } else if (ELSE.test(inner) && depth === 1 && !elseAt) {
      elseAt = { start: open, end: end + 2 };
    }
    i = end + 2;
  }
  return null;
}

function expandText(text, env, base) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{{', i);
    if (open < 0) { out += text.slice(i); break; }
    out += text.slice(i, open);
    const end = closing(text, open);
    if (end < 0) { out += text.slice(open); break; }
    const raw = text.slice(open + 2, end);
    const ctx = { offset: base + open, contentHash: env._contentHash };
    // Scoped conditional: {{if cond}} ... {{else}} ... {{/if}} (only the chosen branch runs).
    const ifm = IF_OPEN.exec(raw);
    if (ifm && !raw.includes('::', raw.indexOf('::') + 2)) {
      const block = findIfBlock(text, end + 2);
      if (block) {
        const condText = raw.includes('{{') ? expandText(ifm[1], env, base + open + 2) : ifm[1];
        const thenEnd = block.elseAt ? block.elseAt.start : block.closeStart;
        const chosen = truthy(env, condText)
          ? [end + 2, thenEnd]
          : (block.elseAt ? [block.elseAt.end, block.closeStart] : null);
        if (chosen) out += expandText(text.slice(chosen[0], chosen[1]), env, base + chosen[0]);
        i = block.closeEnd;
        continue;
      }
    }
    const inner = raw.includes('{{') ? expandText(raw, env.escape ? { ...env, escape: undefined } : env, base + open + 2) : raw;
    const v = evaluate(inner, env, ctx);
    // env.escape (0.5.0, regex find patterns): each macro's value is made literal for a pattern.
    out += v === undefined ? `{{${inner}}}` : (typeof env.escape === 'function' ? env.escape(String(v)) : v);
    i = end + 2;
  }
  return out;
}

/**
 * Expand macros in `text`.
 * @param {string} text
 * @param {{ values?: Record<string, unknown>, vars?: { local?: object, global?: object },
 *   rng?: { next(): number } | (() => number), seed?: string, now?: Date|number|string,
 *   banned?: string[], original?: string, outlets?: Record<string, string>,
 *   escape?: (value: string) => string }} [env]
 *   values: caller values (exact name, then case-insensitive; functions are called).
 *   vars: variable stores for setvar/getvar (local) and setglobalvar/getglobalvar (global);
 *     mutated in place. rng: for random and roll. seed: makes pick stable per chat.
 *   now: the clock for time macros. banned: collects {{banned "..."}} words.
 *   original: what {{original}} stands for. outlets: text for {{outlet::name}}.
 * @returns {string}
 */
export function expandMacros(text, env = {}) {
  if (text === undefined || text === null) return '';
  const s = String(text);
  if (!s.includes('{{')) return s;
  const e = env && typeof env === 'object' ? env : {};
  e._lower = null;
  const stripped = s.replace(/\{\{\/\/[\s\S]*?\}\}/g, '');
  e._contentHash = hashString(stripped);
  let out = expandText(stripped, e, 0);
  if (out.includes(TRIM)) out = out.replace(/(?:\r?\n)*\u0001TRIM\u0001(?:\r?\n)*/g, '');
  delete e._lower;
  delete e._contentHash;
  return out;
}

/**
 * Replace `{{name}}` macros from `vars` (exact name first, then case-insensitive; function values
 * are called; undefined/null values stay as written), then the built-in macros (expandMacros).
 * Unknown macros stay as written. `{{// comment}}` blocks are removed.
 * @param {string} text
 * @param {Record<string, unknown>} [vars]
 * @param {object} [env] extra expandMacros options (vars stores, rng, seed, now, banned, original)
 * @returns {string}
 */
export function renderMacros(text, vars = {}, env = {}) {
  if (!text) return text === undefined || text === null ? '' : String(text);
  return expandMacros(text, { ...(env || {}), values: vars || {} });
}

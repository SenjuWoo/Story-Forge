// Tolerant name resolution shared by the living world, visual novel and manga engines.
// Models misspell, shorten and decorate names ("Pike", "the harbour", "Ser Ysolde"); these helpers
// map such text back to codex entries without ever guessing between two equally good candidates.

const ARTICLES = /^(the|a|an)\s+/;
const HONORIFICS = new Set([
  'ser', 'sir', 'lord', 'lady', 'queen', 'king', 'prince', 'princess', 'inspector', 'brother', 'sister',
  'mother', 'father', 'doctor', 'dr', 'captain', 'chancellor', 'mr', 'mrs', 'ms', 'miss', 'madam', 'master',
  'mistress', 'professor', 'detective', 'officer', 'sergeant', 'dame', 'duke', 'duchess', 'baron', 'count',
  'countess', 'saint', 'st', 'old', 'young', 'aunt', 'uncle'
]);

/**
 * Lowercase, trim, drop punctuation except inner apostrophes and ampersands, collapse spaces.
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeName(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[‘’`]/g, '\'')
    .replace(/[^\p{L}\p{N}'&\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArticle(n) {
  return n.replace(ARTICLES, '');
}

function tokens(n) {
  return stripArticle(n).split(/[\s-]+/).map((t) => t.replace(/'s$/, '').replace(/^'+|'+$/g, '')).filter(Boolean);
}

/**
 * Short display name: honorifics dropped, first remaining word ("Lord Chancellor Oswin Thale" ->
 * "Oswin"). Falls back to the full name.
 * @param {string} name
 * @returns {string}
 */
export function shortName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const rest = words.filter((w) => !HONORIFICS.has(w.toLowerCase().replace(/\.$/, '')));
  return rest[0] || words[0] || '';
}

function namesOf(entry) {
  const out = [entry && entry.name];
  if (entry && Array.isArray(entry.aliases)) out.push(...entry.aliases);
  return out.map(normalizeName).filter(Boolean);
}

/**
 * Resolve free text to one entry from `entries`, or null. Order: exact name/alias, article-stripped
 * match, short name, a unique distinctive token (surname, "harbour"), then a unique containment
 * either way. Ambiguous matches resolve to null rather than a guess.
 * @param {object[]} entries
 * @param {unknown} text
 * @returns {object|null}
 */
export function resolveEntry(entries, text) {
  const list = Array.isArray(entries) ? entries.filter((e) => e && typeof e === 'object') : [];
  const q = normalizeName(text);
  if (!q || !list.length) return null;
  const unique = (arr) => (arr.length === 1 ? arr[0] : null);
  const exact = list.filter((e) => namesOf(e).includes(q));
  if (exact.length) return exact[0];
  const qs = stripArticle(q);
  const stripped = list.filter((e) => namesOf(e).some((n) => stripArticle(n) === qs));
  if (stripped.length) return stripped[0];
  const short = unique(list.filter((e) => normalizeName(shortName(e.name)) === qs));
  if (short) return short;
  // Distinctive tokens: words of length >= 3 that are not honorifics and appear in only one entry.
  const qTokens = tokens(qs).filter((t) => t.length >= 3 && !HONORIFICS.has(t));
  if (qTokens.length) {
    const scored = list.map((e) => {
      const et = new Set(namesOf(e).flatMap(tokens).filter((t) => !HONORIFICS.has(t)));
      return { e, hits: qTokens.filter((t) => et.has(t)).length };
    }).filter((x) => x.hits > 0);
    if (scored.length) {
      const best = Math.max(...scored.map((x) => x.hits));
      const top = scored.filter((x) => x.hits === best);
      if (top.length === 1) return top[0].e;
    }
  }
  if (qs.length >= 4) {
    const contains = list.filter((e) => namesOf(e).some((n) => {
      const ns = stripArticle(n);
      return ns.includes(qs) || (ns.length >= 4 && qs.includes(ns));
    }));
    if (contains.length === 1) return contains[0];
  }
  return null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whole-word, case-insensitive test of `needle` inside `haystack`.
 * @param {string} haystack
 * @param {string} needle
 */
export function hasWord(haystack, needle) {
  const n = String(needle || '').trim();
  if (!n) return false;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n)}($|[^\\p{L}\\p{N}])`, 'iu');
  return re.test(String(haystack || ''));
}

/**
 * Entries named in `text` (full name, alias or short name as a whole word), in `entries` order.
 * @param {object[]} entries
 * @param {string} text
 * @returns {object[]}
 */
export function namedIn(entries, text) {
  const t = String(text || '');
  if (!t.trim()) return [];
  return (Array.isArray(entries) ? entries : []).filter((e) => {
    if (!e || !e.name) return false;
    const names = [e.name, ...(Array.isArray(e.aliases) ? e.aliases : [])];
    // Characters also answer to their short name ("Maren"); places only to full names and aliases.
    const sn = e.type === 'character' ? shortName(e.name) : '';
    if (sn && sn.length >= 3 && !/^(the|a|an)$/i.test(sn)) names.push(sn);
    if (e.type !== 'character') {
      const bare = String(e.name).replace(/^(the|a|an)\s+/i, '');
      if (bare !== e.name && bare.length >= 4) names.push(bare);
    }
    return names.some((n) => hasWord(t, n));
  });
}

/**
 * Cut text to at most `max` characters on a word boundary, adding an ellipsis when cut.
 * @param {unknown} text
 * @param {number} max
 */
export function clip(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, Math.max(0, max - 1));
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

/**
 * First `n` sentences of a text.
 * @param {unknown} text
 * @param {number} n
 */
export function firstSentences(text, n = 2) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const parts = s.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [s];
  return parts.slice(0, n).join(' ').trim();
}

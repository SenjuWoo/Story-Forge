// Text helpers behind prompt.js: whole-word name matching (Unicode-aware), entry rendering, the
// story digest, player naming and input formatting. Re-exported by prompt.js / play.js.

import { estimateTokens, truncateToTokens } from './util.js';
import { getEntry } from './schema.js';

const WORD_RE = /[\p{L}\p{N}_]/u;
// Scripts written without spaces between words: no word boundary is required next to them.
const NOSPACE_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Normalise text for matching: typographic apostrophes become "'", lower case.
 * @param {string} s
 * @returns {string}
 */
export function normalizeForMatch(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/[‘’ʼʹ`´＇]/g, '\'')
    .toLowerCase();
}

function charBefore(s, i) {
  if (i <= 0) return '';
  const lo = s.charCodeAt(i - 1);
  if (lo >= 0xdc00 && lo <= 0xdfff && i >= 2) return s.slice(i - 2, i);
  return s[i - 1];
}

function charAt(s, i) {
  if (i >= s.length) return '';
  const cp = s.codePointAt(i);
  return String.fromCodePoint(cp);
}

function boundaryOk(neighbour, edge) {
  if (!neighbour) return true;
  if (!WORD_RE.test(neighbour)) return true;
  return NOSPACE_RE.test(neighbour) || NOSPACE_RE.test(edge);
}

/**
 * Position of the last whole-word occurrence of `needle` in `hay` (both already normalised), or -1.
 * A boundary is a non-letter/number/underscore character in any script; next to Han, Kana,
 * Hangul and other unspaced scripts no boundary is required.
 * @param {string} hay
 * @param {string} needle
 * @returns {number}
 */
export function lastWordMatch(hay, needle) {
  if (!needle || !hay) return -1;
  const first = charAt(needle, 0);
  const last = charBefore(needle, needle.length);
  let idx = hay.lastIndexOf(needle);
  while (idx >= 0) {
    if (boundaryOk(charBefore(hay, idx), first) && boundaryOk(charAt(hay, idx + needle.length), last)) return idx;
    idx = idx > 0 ? hay.lastIndexOf(needle, idx - 1) : -1;
  }
  return -1;
}

/**
 * Last whole-word, case-insensitive match position of any of `terms` in `text`, or -1.
 * Empty terms are ignored.
 * @param {string} text
 * @param {string[]} terms
 * @returns {number}
 */
export function findTerms(text, terms) {
  const hay = normalizeForMatch(text);
  let best = -1;
  for (const t of terms || []) {
    const n = normalizeForMatch(t).trim();
    if (!n) continue;
    const at = lastWordMatch(hay, n);
    if (at > best) best = at;
  }
  return best;
}

// Titles that are not useful on their own as a short name.
const HONORIFICS = new Set(['the', 'a', 'an', 'of', 'and', 'de', 'van', 'von', 'la', 'le', 'el', 'al', 'ser', 'sir', 'lady', 'lord',
  'dame', 'queen', 'king', 'prince', 'princess', 'brother', 'sister', 'father', 'mother', 'inspector', 'detective', 'doctor', 'dr',
  'mr', 'mrs', 'ms', 'miss', 'captain', 'chancellor', 'professor', 'saint', 'st', 'master', 'mistress', 'old', 'young']);

/**
 * Terms that name a character in running text: full name, aliases, and each capitalised name
 * part of three or more letters that is not a title ("Maren" for "Maren Holt", "Ysolde" for
 * "Ser Ysolde Karrow").
 * @param {object} entry
 * @returns {string[]}
 */
export function characterTerms(entry) {
  const name = String(entry && entry.name || '').trim();
  const out = [name, ...((entry && entry.aliases) || [])];
  const parts = name.split(/[\s,]+/).filter(Boolean);
  if (parts.length > 1) {
    for (const p of parts) {
      const clean = p.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      if ([...clean].length >= 3 && !HONORIFICS.has(clean.toLowerCase()) && clean[0] !== clean[0].toLowerCase()) out.push(clean);
    }
  }
  return out.map((t) => String(t || '').trim()).filter(Boolean);
}

/** Name, aliases and keys of an entry (non-empty, trimmed). */
export function entryTerms(entry) {
  return [entry && entry.name, ...((entry && entry.aliases) || []), ...((entry && entry.keys) || [])]
    .map((t) => String(t || '').trim()).filter(Boolean);
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : (str(v) ? [str(v)] : []));

function firstSentence(text, max = 220) {
  const s = str(text).replace(/\s+/g, ' ');
  if (!s) return '';
  const m = /^(.+?[.!?])(\s|$)/.exec(s);
  const out = m ? m[1] : s;
  return out.length > max ? `${out.slice(0, max - 3).trimEnd()}...` : out;
}

function nameOf(project, id) {
  const e = project && id ? getEntry(project, id) : null;
  return e ? e.name : '';
}

/** One-line summary of an entry: its summary, else the first sentence of its main text. */
export function entrySummaryLine(entry) {
  const f = (entry && entry.fields) || {};
  return str(entry && entry.summary) || firstSentence(entry && entry.body) || firstSentence(f.description)
    || firstSentence(f.appearance) || firstSentence(f.personality);
}

function kindLabel(entry) {
  const f = entry.fields || {};
  if (entry.type === 'character') return str(f.role) || str(f.occupation);
  if (entry.type === 'location') return str(f.kind);
  if (entry.type === 'lore') return str(f.category);
  return str(f.category) || entry.type;
}

function labelled(rows) {
  return rows.filter(([, v]) => v).map(([k, v]) => (v.startsWith('\n') ? `${k}:${v}` : `${k}: ${v}`));
}

// A speech sample that is a whole exchange (a card's example dialogue, split on <START>): several
// lines, or lines that start with {{user}}: / {{char}}:. Sent as a block, not as one quoted line.
const isDialogue = (s) => /\n/.test(s) || /^\s*\{\{(user|char)\}\}\s*:/im.test(s);

/**
 * Render a codex entry for a prompt. `full`: a "### Name" heading and labelled fields in a stable
 * order, empty ones skipped. `summary`: one line, "Name (role): summary". Pass `project` to print
 * names for linked ids (relations, location links, members, owners).
 * @param {object} entry
 * @param {{ detail?: 'full'|'summary', project?: object }} [opts]
 * @returns {string}
 */
export function renderEntry(entry, { detail = 'full', project = null } = {}) {
  if (!entry) return '';
  const name = str(entry.name) || 'Unnamed';
  const label = kindLabel(entry);
  if (detail === 'summary') {
    const line = entrySummaryLine(entry);
    return `${name}${label ? ` (${label})` : ''}${line ? `: ${line}` : ''}`;
  }
  const aliases = list(entry.aliases);
  const head = `### ${name}${aliases.length ? ` (also called ${aliases.join(', ')})` : ''}`;
  const f = entry.fields || {};
  let rows = [];
  if (entry.type === 'character') {
    const relations = (Array.isArray(f.relations) ? f.relations : []).map((r) => {
      const who = str(r && r.targetName) || nameOf(project, r && r.targetId);
      if (!who) return '';
      return `${who}${str(r.kind) ? ` (${str(r.kind)})` : ''}${str(r.note) ? `: ${str(r.note)}` : ''}`;
    }).filter(Boolean);
    const all = list(f.speechSamples);
    const samples = all.filter((s) => !isDialogue(s)).map((s) => (/^["“]/.test(s) ? s : `"${s}"`));
    const dialogue = all.filter(isDialogue);
    rows = labelled([
      ['Role', str(f.role)], ['Age', str(f.age)], ['Pronouns', str(f.pronouns)], ['Species', str(f.species)],
      ['Occupation', str(f.occupation)], ['Summary', str(entry.summary)], ['Appearance', str(f.appearance)],
      ['Look', str(f.appearance) ? '' : str(f.visual)], ['Voice', str(f.voice)], ['Personality', str(f.personality)],
      ['Drives', str(f.drives)], ['Secrets', str(f.secrets)], ['Backstory', str(f.backstory)], ['Intimacy', str(f.intimacy)],
      ['Goals', list(f.goals).join('; ')], ['Relations', relations.join('; ')], ['Scenario', str(f.scenario)],
      ['Speech samples', samples.join(' / ')], ['Example dialogue', dialogue.length ? `\n${dialogue.join('\n\n')}` : ''],
      ['Daily routine', str(f.schedule)], ['Notes', str(entry.body)]
    ]);
  } else if (entry.type === 'location') {
    const links = list(f.links).map((id) => nameOf(project, id) || (project ? '' : id)).filter(Boolean);
    rows = labelled([
      ['Kind', str(f.kind)], ['Summary', str(entry.summary)], ['Description', str(f.description)],
      ['Atmosphere', str(f.atmosphere)], ['Features', list(f.features).join('; ')], ['Inside', nameOf(project, f.parentId)],
      ['Connects to', links.join(', ')], ['Notes', str(entry.body)]
    ]);
  } else if (entry.type === 'faction') {
    rows = labelled([
      ['Summary', str(entry.summary)], ['Goals', str(f.goals)], ['Methods', str(f.methods)],
      ['Members', list(f.memberIds).map((id) => nameOf(project, id)).filter(Boolean).join(', ')],
      ['Rivals', list(f.rivalIds).map((id) => nameOf(project, id)).filter(Boolean).join(', ')], ['Facts', str(entry.body)]
    ]);
  } else if (entry.type === 'item') {
    rows = labelled([
      ['Summary', str(entry.summary)], ['Description', str(f.description)], ['Properties', str(f.properties)],
      ['Owner', nameOf(project, f.ownerId)], ['Facts', str(entry.body)]
    ]);
  } else {
    rows = labelled([['Category', str(f.category)], ['Summary', str(entry.body) ? str(entry.summary) : ''], ['Facts', str(entry.body) || str(entry.summary)]]);
  }
  return [head, ...rows].join('\n');
}

/**
 * Name the player goes by in a session: the played codex character, else the persona name,
 * else "You". Without a session: "the reader".
 * @param {object} project
 * @param {object} [session]
 * @returns {string}
 */
export function playerName(project, session) {
  if (!session) return 'the reader';
  const pc = session.playerId ? getEntry(project, session.playerId) : null;
  if (pc && str(pc.name)) return str(pc.name);
  return str(session.persona && session.persona.name) || 'You';
}

/**
 * Player input as story text. do: an action by the player ("Maren opens the door"; a leading
 * "I" becomes the name); say: quoted speech ("Maren says: \"...\""); story: as written.
 * @param {string} input
 * @param {'do'|'say'|'story'} [inputMode]
 * @param {string} [name]
 * @returns {string}
 */
/**
 * Which formatting family a prompt stack speaks (0.4.10), derived from its own text blocks so
 * player-facing formatting follows the preset actually chosen:
 * - 'woojuice': a FORMAT LOCK block (WooJuice V12.1 dialogue rules: bare plain speech,
 *   *narration*, (thoughts), VC:, > written lines).
 * - 'gm': a game-master lock (the lock text names the state line): asterisk narration, plain
 *   dialogue, state line allowed.
 * - 'generic': anything else (normal internet RP: quoted speech, plain actions).
 * Also returns the lock block's text (for Fix-format), when the stack has one.
 * @param {object} stack a prompt stack preset
 * @returns {{ kind: string, lock: string }}
 */
export function formatProfileOf(stack) {
  const blocks = ((stack && stack.blocks) || []).filter((b) => b && b.enabled !== false && b.kind === 'text');
  const textOf = (b) => String(b.content || '');
  // WooJuice's lock mandates bare plain speech ("spoken aloud = bare text"); the GM lock uses
  // double-quoted speech and plain narration instead, so it renders like generic (below).
  const woo = blocks.find((b) => textOf(b).includes('FORMAT LOCK') && /bare/i.test(textOf(b)));
  if (woo) return { kind: 'woojuice', lock: textOf(woo) };
  const gm = blocks.find((b) => /state line/i.test(textOf(b)));
  if (gm || (stack && (stack.id === 'roleplay' || stack.id === 'rpg'))) {
    const lockBlock = gm || blocks.find((b) => /lock|format/i.test(`${b.id || ''} ${b.name || ''}`));
    return { kind: 'gm', lock: lockBlock ? textOf(lockBlock) : '' };
  }
  const lockBlock = blocks.find((b) => /lock|format/i.test(`${b.id || ''} ${b.name || ''}`));
  return { kind: 'generic', lock: lockBlock ? textOf(lockBlock) : '' };
}

/**
 * How a player Say line is DISPLAYED in their bubble, in the chosen preset's format (0.4.12):
 * WooJuice locks speak bare plain text, so no quotes; GM/generic speech is quoted. Outer quotes
 * the player typed are stripped either way, matching what the prompt sends.
 * @param {string} text the stored message text
 * @param {string|object} [profile] a format kind or a formatProfileOf result
 * @returns {string}
 */
export function sayBubbleText(text, profile) {
  const kind = typeof profile === 'string' ? profile : (profile && profile.kind) || 'generic';
  const inner = str(text).replace(/^["“”']+|["“”']+$/g, '');
  return kind === 'woojuice' ? inner : `“${inner}”`;
}

/**
 * Render one player turn for the prompt, in the chosen chat preset's format (0.4.10):
 * lock presets (WooJuice/GM) get plain bare speech and *asterisked* actions; generic presets
 * keep the classic `Name says: "..."` / plain third-person rendering. `profile` is a kind
 * string or a formatProfileOf result; omitted means generic (the historical behaviour).
 */
export function formatInput(input, inputMode = 'do', name = 'You', profile) {
  const text = str(input);
  if (!text) return '';
  const who = str(name) || 'You';
  const kind = typeof profile === 'string' ? profile : (profile && profile.kind) || 'generic';
  const locked = kind === 'woojuice'; // GM locks quote speech and narrate plainly: generic rendering
  if (inputMode === 'story') return text;
  if (inputMode === 'say') {
    const inner = text.replace(/^["“”']+|["“”']+$/g, '').trim();
    return locked ? `${who} says: ${inner}` : `${who} says: "${inner}"`;
  }
  let sentence;
  if (normalizeForMatch(text).startsWith(`${normalizeForMatch(who)} `)) sentence = text;
  else {
    const iMatch = /^I\s+(.*)$/s.exec(text);
    if (iMatch) sentence = `${who} ${iMatch[1]}`;
    else {
      const rest = /^[A-Z][a-z]/.test(text) && !/^[A-Z][a-z]+\s+[A-Z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
      sentence = `${who} ${rest}`;
    }
  }
  return locked && !sentence.startsWith('*') ? `*${sentence}*` : sentence;
}

/**
 * Compact story bible: title, premise, world, cast one-liners, places and outline, trimmed to
 * `maxTokens` (outline and places shrink first, then the text is cut at an edge).
 * @param {object} project
 * @param {{ maxTokens?: number }} [opts]
 * @returns {string}
 */
export function buildDigest(project, { maxTokens = 600 } = {}) {
  if (!project) return '';
  const w = project.world || {};
  const codex = Array.isArray(project.codex) ? project.codex.filter((e) => e && e.enabled !== false) : [];
  const chars = codex.filter((e) => e.type === 'character');
  const places = codex.filter((e) => e.type === 'location');
  const beats = (project.story && project.story.outline) || [];
  const build = (level) => {
    const out = [];
    if (str(project.title) && project.title !== 'Untitled story') out.push(`Title: ${str(project.title)}`);
    if (str(project.premise)) out.push(`Premise: ${str(project.premise)}`);
    if (str(project.logline) && level < 2) out.push(`Logline: ${str(project.logline)}`);
    const worldBits = [str(w.summary), str(w.era) && `Era: ${str(w.era)}.`, str(w.tone) && `Tone: ${str(w.tone)}.`].filter(Boolean).join(' ');
    if (str(w.name) || worldBits) out.push(`World: ${[str(w.name), worldBits].filter(Boolean).join('. ')}`);
    if (str(w.rules) && level < 2) out.push(`Rules: ${str(w.rules)}`);
    if (chars.length) out.push(`Characters:\n${chars.map((c) => `- ${renderEntry(c, { detail: 'summary' })}`).join('\n')}`);
    if (places.length) {
      out.push(level < 1
        ? `Places:\n${places.map((p) => `- ${renderEntry(p, { detail: 'summary' })}`).join('\n')}`
        : `Places: ${places.map((p) => p.name).join(', ')}`);
    }
    if (beats.length) {
      out.push(`Outline:\n${beats.map((b, i) => {
        const done = b.done ? ' [written]' : '';
        return level < 1 && str(b.summary) ? `${i + 1}. ${str(b.title)}: ${str(b.summary)}${done}` : `${i + 1}. ${str(b.title) || firstSentence(b.summary, 80)}${done}`;
      }).join('\n')}`);
    }
    return out.join('\n');
  };
  for (const level of [0, 1, 2]) {
    const text = build(level);
    if (estimateTokens(text) <= maxTokens) return text;
  }
  return truncateToTokens(build(2), maxTokens, { from: 'start' });
}

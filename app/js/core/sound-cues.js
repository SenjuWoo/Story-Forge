// Sound cues read from a reply (docs/AUDIO.md "Sound effects"). DOM-free.
//
// A cue is a sound the text names on purpose:
// - a sound wrapped in em dashes inside *narration*: `*The door shuts with a hard —SLAM— behind
//   him.*`, `*She hums —hmh— and looks away.*` (the WooJuice reply format: capitals for loud sounds,
//   lower case for soft ones). Outside narration an em-dash pair is a pause or a stutter, so only a
//   capitalised one there counts (`—CRASH—`);
// - a capitalised sound word inside narration: `*Glass hits the floor. CRASH!*`.
// In a narrator's reply (adventure mode, no asterisks) everything outside quoted speech is narration.
// Prose asides (`turned—slowly—and`), shouted words in dialogue and acronyms are not cues.

import { CUE_STOPWORDS, CUE_MAX } from '../data/sound.js';

const STOP = new Set(CUE_STOPWORDS);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Split text into { text, narration } runs: *...* (single asterisks) are narration. */
function asteriskRuns(text) {
  const runs = [];
  const re = /(?<!\*)\*(?!\*)([^*\n]+?)(?<!\*)\*(?!\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), narration: false });
    runs.push({ text: m[1], narration: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), narration: false });
  return runs;
}

/** Narrator prose: quoted speech is dialogue, the rest is narration. */
function quoteRuns(text) {
  const runs = [];
  const re = /"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), narration: true });
    runs.push({ text: m[0], narration: false });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), narration: true });
  return runs;
}

/**
 * The narration of a reply as runs of text with their offsets: *...* in the chat format, everything
 * outside quoted speech in a narrator's prose (the same split extractCues uses).
 * @param {string} text
 * @param {{ narrator?: boolean }} [opts]
 * @returns {Array<{ text: string, at: number }>}
 */
export function narrationRuns(text, { narrator = false } = {}) {
  const s = String(text || '');
  const hasStars = /(?<!\*)\*(?!\*)[^*\n]+?(?<!\*)\*(?!\*)/.test(s);
  // No asterisks: a narrator's prose, or a reply with quoted speech, is narration outside the
  // quotes; bare text with neither is a character talking.
  const runs = hasStars ? asteriskRuns(s) : narrator || /["“«]/.test(s) ? quoteRuns(s) : [];
  const out = [];
  let at = 0;
  for (const r of runs) {
    const i = s.indexOf(r.text, at);
    if (i >= 0) at = i;
    if (r.narration) out.push({ text: r.text, at });
    at += r.text.length;
  }
  return out;
}

const isCaps = (s) => /[A-Z]/.test(s) && !/[a-z]/.test(s);
const letters = (s) => (s.match(/\p{L}/gu) || []).length;

/** The sentence around position i of a run, for context. */
function sentenceAt(text, i) {
  const start = Math.max(text.lastIndexOf('.', i - 1), text.lastIndexOf('!', i - 1), text.lastIndexOf('?', i - 1)) + 1;
  const ends = ['.', '!', '?'].map((c) => text.indexOf(c, i)).filter((x) => x >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return clip(text.slice(start, end).replace(/\s+/g, ' ').trim(), 220);
}

// Em-dash pair with a space (or the edge) outside both dashes and none just inside them.
const DASH_CUE = /(^|[\s(*])—([^\s—](?:[^—\n]{0,38}[^\s—])?)—(?=$|[\s.,!?;:)'"”’*…])/g;
// A run of capitalised words (BANG, BANG BANG, KA-BOOM, THUD!!). Words are split by spaces only: a
// hyphen belongs to the word, so no string can be split two ways (no backtracking blow-up).
const CAPS_RUN = /(?<![\p{L}\p{N}'’])([A-Z][A-Z'’-]*[A-Z](?: [A-Z][A-Z'’-]*[A-Z])*)(?![\p{L}\p{N}])/gu;

/**
 * The sound cues of one reply, in order, without repeats.
 * @param {string} text the reply
 * @param {{ narrator?: boolean, max?: number }} [opts] narrator: plain prose with quoted dialogue
 *   (adventure mode); max: at most this many cues (CUE_MAX)
 * @returns {Array<{ cue: string, key: string, loud: boolean, context: string, source: 'dash'|'caps' }>}
 */
export function extractCues(text, { narrator = false, max = CUE_MAX } = {}) {
  const s = String(text || '');
  if (!s.trim()) return [];
  const hasStars = /(?<!\*)\*(?!\*)[^*\n]+?(?<!\*)\*(?!\*)/.test(s);
  const runs = hasStars || !narrator ? asteriskRuns(s) : quoteRuns(s);
  const out = [];
  const seen = new Set();
  const add = (cue, run, at, source) => {
    const clean = cue.replace(/\s+/g, ' ').replace(/^[^\p{L}]+|[^\p{L}!?]+$/gu, '').trim();
    if (!clean || letters(clean) < 2 || clean.split(' ').length > 4) return;
    const key = clean.toLowerCase().replace(/[!?.]+$/g, '').replace(/(\p{L})\1{2,}/gu, '$1$1');
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ cue: clean, key, loud: isCaps(clean), context: sentenceAt(run.text, at), source });
  };
  for (const run of runs) {
    const taken = [];
    for (const m of run.text.matchAll(DASH_CUE)) {
      const inner = m[2].trim();
      const at = m.index + m[1].length;
      taken.push([at, at + m[0].length - m[1].length]);
      if (run.narration) {
        if (isCaps(inner) && inner.split(/\s+/).every((w) => STOP.has(w.replace(/[^A-Z]/g, '')))) continue;
        add(inner, run, at, 'dash');
      } else if (isCaps(inner) && letters(inner) >= 2 && !inner.split(/\s+/).every((w) => STOP.has(w.replace(/[^A-Z]/g, '')))) {
        add(inner, run, at, 'dash');
      }
    }
    if (!run.narration) continue;
    for (const m of run.text.matchAll(CAPS_RUN)) {
      const at = m.index;
      if (taken.some(([a, b]) => at >= a && at < b)) continue;
      const words = m[1].split(/[ ]/).filter((w) => !STOP.has(w.replace(/['’-]/g, '')));
      if (!words.length || words.join('').replace(/[^A-Z]/g, '').length < 3) continue;
      add(words.join(' '), run, at, 'caps');
    }
  }
  return out.slice(0, Math.max(0, max));
}

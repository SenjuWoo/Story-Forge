// Pure image-prompt builders: art style resolution, character and location visual lines, the two
// prompt dialects (natural sentences, booru tags), look-reference requests, stable seeds and the
// living-image preset picker. No network, no model.

import { ART_STYLES, DEFAULT_ART_STYLE_ID, IMAGE_FRAMES, EXPRESSIONS, LIVING_PRESETS, LIVING_HINTS, LOOK_REFERENCE } from '../data/visuals.js';
import { clip, firstSentences, hasWord } from './sim-names.js';

/**
 * Stable 31-bit positive seed for an id or text (FNV-1a), never 0.
 * @param {unknown} id
 * @returns {number}
 */
export function seedFor(id) {
  let h = 2166136261;
  for (const ch of String(id ?? '')) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return (h % 2147483646) + 1;
}

/**
 * Art style preset: presets.get('artStyle', id) when a registry is given, else data/visuals.
 * Resolution order of the id: explicit, project.settings.artStyleId, DEFAULT_ART_STYLE_ID.
 */
export function artStyleFor(presets, project, artStyleId) {
  const id = artStyleId || (project && project.settings && project.settings.artStyleId) || DEFAULT_ART_STYLE_ID;
  let style = null;
  try {
    style = presets && typeof presets.get === 'function' ? presets.get('artStyle', id) : null;
  } catch {
    style = null;
  }
  return style || ART_STYLES.find((s) => s.id === id) || ART_STYLES.find((s) => s.id === DEFAULT_ART_STYLE_ID) || ART_STYLES[0];
}

/** Living preset object by id (registry first, then data/visuals, then 'gentle'). */
export function livingPresetFor(presets, id) {
  let p = null;
  try {
    p = presets && typeof presets.get === 'function' ? presets.get('livingPreset', id) : null;
  } catch {
    p = null;
  }
  return p || LIVING_PRESETS.find((x) => x.id === id) || LIVING_PRESETS.find((x) => x.id === 'gentle');
}

function genderWord(pronouns) {
  const p = String(pronouns || '').toLowerCase();
  if (/\bshe\b|\bher\b/.test(p)) return 'woman';
  if (/\bhe\b|\bhim\b/.test(p)) return 'man';
  return 'person';
}

const COUNT_TAG = { woman: '1girl', man: '1boy', person: '1other' };

/**
 * A compact image-prompt tag line for a character: fields.visual when set (always verbatim), else
 * built from age, species, pronouns and the first sentences of the appearance. With
 * `{ dialect: 'tags' }` the built line starts with a booru count tag (1girl / 1boy / 1other).
 * @param {object} entry character entry
 * @param {{ dialect?: 'natural'|'tags' }} [opts]
 */
export function characterVisual(entry, { dialect = 'natural' } = {}) {
  const f = (entry && entry.fields) || {};
  if (String(f.visual || '').trim()) return String(f.visual).trim();
  const age = parseInt(f.age, 10);
  const ageWord = Number.isFinite(age) ? (age >= 60 ? 'elderly' : age >= 40 ? 'middle-aged' : 'adult') : 'adult';
  const species = f.species && !/^human\b/i.test(f.species) ? clip(f.species, 30) : '';
  const g = genderWord(f.pronouns);
  const head = dialect === 'tags'
    ? [COUNT_TAG[g], ageWord === 'adult' ? `adult ${g}` : `${ageWord} ${g}`, species].filter(Boolean).join(', ')
    : [ageWord, species, g].filter(Boolean).join(' ');
  const look = firstSentences(f.appearance || (entry && entry.summary) || '', 2)
    .replace(/[.;:!?]+/g, ',').replace(/\s*,\s*/g, ', ').replace(/,\s*$/, '');
  return [head, clip(look, 220)].filter(Boolean).join(', ');
}

/** A background tag line for a location: fields.visual, else kind + description. */
export function locationVisual(entry) {
  const f = (entry && entry.fields) || {};
  if (String(f.visual || '').trim()) return String(f.visual).trim();
  const desc = firstSentences(f.description || (entry && entry.summary) || '', 2).replace(/[.;:!?]+/g, ',').replace(/,\s*$/, '');
  return [f.kind, entry && entry.name, clip(desc, 220)].filter(Boolean).join(', ');
}

function styleExtra(project, explicit) {
  // The story's own look is added only when nobody picked an art style.
  if (!explicit && !(project && project.settings && project.settings.artStyleId) && project && project.world && project.world.visualStyle) {
    return String(project.world.visualStyle);
  }
  return '';
}

/** The style part of a request: the art style, plus the story's own look when no style was picked. */
export function styleParts(project, style, explicit) {
  return { style: style.prompt || '', styleTags: style.tags || style.prompt || '', styleExtra: styleExtra(project, explicit) };
}

const splitTags = (text) => String(text || '').split(',').map((t) => t.trim()).filter(Boolean);

/**
 * Join comma-separated tag lists, dropping repeats (case-insensitive) and empties.
 * @param {...string} lists
 * @returns {string}
 */
export function mergeTags(...lists) {
  const seen = new Set();
  const out = [];
  for (const t of lists.flatMap(splitTags)) {
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out.join(', ');
}

/**
 * Turn request parts into the prompt text of a dialect.
 * natural: moment, subjects, expression, place, framing, style (the order the builders always used).
 * tags: subjects (character visual tags first, verbatim), framing, expression, place, moment, style,
 * de-duplicated.
 * parts: { moment, subjects: string[], expression, expressionTags, place, framing, framingTags,
 *   style, styleTags, styleExtra }
 * @param {object} parts
 * @param {'natural'|'tags'} [dialect]
 * @returns {string}
 */
/** The cast's visual lines in both dialects, for `parts.subjectsBy`. */
export function subjectsBy(cast) {
  const list = (cast || []).filter(Boolean);
  return { natural: list.map((c) => characterVisual(c, { dialect: 'natural' })), tags: list.map((c) => characterVisual(c, { dialect: 'tags' })) };
}

export function composePrompt(parts, dialect = 'natural') {
  const p = parts || {};
  // A request built in one dialect carries its subject lines in both, so recomposing for the
  // provider gives the same prompt as building for it directly.
  const both = p.subjectsBy && Array.isArray(p.subjectsBy[dialect]) ? p.subjectsBy[dialect] : null;
  const subjects = both || (Array.isArray(p.subjects) ? p.subjects : []);
  if (dialect === 'tags') {
    return mergeTags(...subjects, p.framingTags || p.framing, p.expressionTags || p.expression, p.place, p.moment, p.styleTags || p.style, p.styleExtra);
  }
  return [p.moment, ...subjects, p.expression, p.place, p.framing, [p.style, p.styleExtra].filter(Boolean).join(', ')].filter(Boolean).join(', ');
}

function finish(parts, dialect, rest) {
  return { prompt: composePrompt(parts, dialect), parts, dialect, ...rest };
}

/**
 * Image request for a character portrait or sprite.
 * `fromPortrait: true` makes the character's portrait (entry.imageAssetId) the look reference: the
 * request carries `init: { assetId, strength }` (LOOK_REFERENCE.strength unless given) and the same
 * seed and verbatim visual tags, so face, hair and clothes hold across pictures. Without a portrait
 * it is a normal request.
 * @param {object} project
 * @param {object|null} presets registry or null
 * @param {object} entry character entry
 * @param {{ frame?: string, expression?: string, artStyleId?: string, dialect?: 'natural'|'tags',
 *   fromPortrait?: boolean, strength?: number }} [opts]
 * @returns {{ prompt, negative, width, height, seed, parts, dialect, init?, reference? }}
 */
export function characterImageRequest(project, presets, entry, { frame = 'portrait', expression, artStyleId, dialect = 'natural', fromPortrait = false, strength } = {}) {
  const fr = IMAGE_FRAMES[frame] || IMAGE_FRAMES.portrait;
  const style = artStyleFor(presets, project, artStyleId);
  const ex = expression ? EXPRESSIONS.find((e) => e.id === expression) : null;
  const parts = {
    subjects: [characterVisual(entry, { dialect })], subjectsBy: subjectsBy([entry]), expression: ex ? ex.tags : '', expressionTags: ex ? ex.booru || ex.tags : '',
    framing: fr.prompt, framingTags: fr.tags || fr.prompt, ...styleParts(project, style, artStyleId)
  };
  const rest = { negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(entry && entry.id) };
  const portrait = entry && entry.imageAssetId;
  if (fromPortrait && portrait) {
    rest.init = { assetId: portrait, strength: Number.isFinite(Number(strength)) ? Number(strength) : LOOK_REFERENCE.strength };
    rest.reference = `${(entry && entry.name) || 'Character'}: painted from the portrait`;
  }
  return finish(parts, dialect, rest);
}

/**
 * Image request for one expression sprite of a character, painted from the character's portrait
 * (look reference) when there is one: bust frame, same seed, same visual tags.
 * @param {object} project
 * @param {object|null} presets
 * @param {object} entry character entry
 * @param {string} expression EXPRESSIONS id
 * @param {{ frame?: string, artStyleId?: string, dialect?: 'natural'|'tags', strength?: number }} [opts]
 */
export function expressionImageRequest(project, presets, entry, expression, { frame = 'bust', artStyleId, dialect = 'natural', strength } = {}) {
  // cutout: a provider that can (SwarmUI) removes the background, so the sprite stands on the stage.
  return { ...characterImageRequest(project, presets, entry, { frame, expression, artStyleId, dialect, fromPortrait: true, strength }), cutout: true };
}

/**
 * Image request for a location background. `fromPicture: true` paints from the location's own
 * picture (a time-of-day or weather variant keeps the place recognisable); `extra` adds words
 * such as "night, rain".
 * @returns {{ prompt, negative, width, height, seed, parts, dialect, init? }}
 */
export function locationImageRequest(project, presets, entry, { artStyleId, dialect = 'natural', fromPicture = false, extra = '', strength } = {}) {
  const fr = IMAGE_FRAMES.background;
  const style = artStyleFor(presets, project, artStyleId);
  const parts = { subjects: [], place: [locationVisual(entry), extra].filter(Boolean).join(', '), framing: fr.prompt, framingTags: fr.tags || fr.prompt, ...styleParts(project, style, artStyleId) };
  const rest = { negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(entry && entry.id) };
  if (fromPicture && entry && entry.imageAssetId) {
    rest.init = { assetId: entry.imageAssetId, strength: Number.isFinite(Number(strength)) ? Number(strength) : LOOK_REFERENCE.strength };
    rest.reference = `${entry.name || 'Place'}: painted from its picture`;
  }
  return finish(parts, dialect, rest);
}

/**
 * Rule-built scene prompt: first sentences of the text, each cast member's visual line, art
 * style and the scene frame.
 */
export function ruleSceneRequest(project, presets, { text = '', cast = [], artStyleId, dialect = 'natural' } = {}) {
  const fr = IMAGE_FRAMES.scene;
  const style = artStyleFor(presets, project, artStyleId);
  const parts = {
    moment: clip(firstSentences(text, 2), 300), subjects: cast.map((c) => characterVisual(c, { dialect })), subjectsBy: subjectsBy(cast),
    framing: fr.prompt, framingTags: fr.tags || fr.prompt, ...styleParts(project, style, artStyleId)
  };
  return finish(parts, dialect, { negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(clip(text, 64) || 'scene') });
}

function countWord(text, word) {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (text.match(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu')) || []).length;
}

/**
 * Living-image preset id for a prompt or scene text: LIVING_HINTS words counted as whole words
 * (case-insensitive); the best-scoring preset wins, ties go to the earlier hint; default 'gentle'.
 * @param {string} text
 * @returns {string}
 */
export function pickLivingPreset(text) {
  const t = String(text || '');
  if (!t.trim()) return 'gentle';
  let best = 'gentle';
  let bestScore = 0;
  for (const h of LIVING_HINTS) {
    let score = 0;
    for (const w of h.words) if (hasWord(t, w)) score += countWord(t, w);
    if (score > bestScore) {
      bestScore = score;
      best = h.preset;
    }
  }
  return best;
}

/**
 * The request that paints a stored picture again ("Same again"): the exact prompt, negative, seed
 * and size from its record, sent `raw` so nothing is recomposed. The model and sampling numbers are
 * kept only when `providerId` is the provider that painted it; a starting picture is kept as is.
 * Older pictures without a record fall back to `prompt` / `negative` and are composed normally.
 * @param {object} asset stored asset ({ prompt, seed, width, height, meta })
 * @param {{ providerId?: string, prompt?: string, negative?: string }} [opts]
 * @returns {object|null} null when there is no prompt to paint from
 */
export function repeatImageRequest(asset, { providerId = '', prompt: fallbackPrompt = '', negative: fallbackNegative = '' } = {}) {
  const a = asset || {};
  const m = a.meta || {};
  const prompt = m.prompt || fallbackPrompt || a.prompt || '';
  if (!String(prompt).trim()) return null;
  const req = {
    prompt, negative: m.prompt ? (m.negative || '') : fallbackNegative, raw: !!m.prompt,
    seed: Number.isFinite(Number(m.seed)) && m.seed !== null && m.seed !== '' ? Number(m.seed) : a.seed,
    width: m.width || a.width || 1024, height: m.height || a.height || 1024
  };
  if (m.provider && m.provider === providerId) {
    for (const k of ['steps', 'cfg', 'sampler', 'scheduler', 'shift', 'guidance']) if (m[k] !== null && m[k] !== undefined && m[k] !== '') req[k] = m[k];
    if (m.model) req.model = m.model;
  }
  if (m.init && m.initAssetId) req.init = { assetId: m.initAssetId, strength: m.strength };
  if (m.cutout) req.cutout = true; // a sprite stays a cut-out when it is painted again
  return req;
}

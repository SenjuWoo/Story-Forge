// Pure image-prompt builders: art style resolution, character and location visual lines, the two
// prompt dialects (natural sentences, booru tags), look-reference requests, stable seeds and the
// living-image preset picker. No network, no model.

import { ART_STYLES, DEFAULT_ART_STYLE_ID, IMAGE_FRAMES, EXPRESSIONS, LIVING_PRESETS, LIVING_HINTS, LOOK_REFERENCE } from '../data/visuals.js';
import { clip, firstSentences, hasWord } from './sim-names.js';
import {
  characterSubject, lookOf, outfitLeftovers, referenceFor, referenceStrength, looksOf, lookNegative, applyWeights, facePrompt, normLoras, lookSettings
} from './images-look.js';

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

/**
 * A compact image-prompt tag line for a character: fields.visual when set (verbatim for the
 * default outfit; identity + the chosen outfit otherwise, see images-look.js), else built from age,
 * species, pronouns and the first sentences of the appearance. With `{ dialect: 'tags' }` the built
 * line starts with a booru count tag (1girl / 1boy / 1other). Trigger words of the character's
 * LoRAs go first.
 * @param {object} entry character entry
 * @param {{ dialect?: 'natural'|'tags', outfitId?: string }} [opts]
 */
export function characterVisual(entry, { dialect = 'natural', outfitId = '' } = {}) {
  return characterSubject(entry, { dialect, outfitId }).line;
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
/**
 * The cast's visual lines in both dialects, for `parts.subjectsBy`. `outfits` maps a character id
 * to the outfit it wears in this picture. The result also carries `looks` (not enumerable, so the
 * object compares as `{ natural, tags }`): one subject record per character, which the provider
 * step reads for identity weights, opposites, negatives and LoRAs.
 * @param {object[]} cast
 * @param {{ outfits?: Record<string, string>|null }} [opts]
 */
export function subjectsBy(cast, { outfits = null } = {}) {
  const list = (cast || []).filter(Boolean);
  const pick = (c) => (outfits && c && typeof outfits[c.id] === 'string' ? outfits[c.id] : '');
  const out = {
    natural: list.map((c) => characterSubject(c, { dialect: 'natural', outfitId: pick(c) }).line),
    tags: list.map((c) => characterSubject(c, { dialect: 'tags', outfitId: pick(c) }).line)
  };
  Object.defineProperty(out, 'looks', { value: list.map((c) => characterSubject(c, { dialect: 'tags', outfitId: pick(c) })), enumerable: false });
  return out;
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

const finite = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

/**
 * Image request for a character portrait or sprite.
 * `fromPortrait: true` paints from the character's closest reference picture (`referenceFor`:
 * the portrait for portrait and bust frames, the full-body reference for full-body frames when
 * there is one): the request carries `init: { assetId, strength }` (the frame's strength from
 * LOOK_REFERENCE.frames unless given, raised for another outfit) and the same seed and visual
 * tags, so face, hair and clothes hold. Without a reference it is a normal request.
 * `outfitId` dresses the character in one of their outfits ('none' included); the default
 * outfit's clothes the new one does not wear go into the negative.
 * The request names the character (`charId`) and, when it starts from a picture and a portrait
 * exists, asks for a look check against the portrait (`lookCheck`).
 * @param {object} project
 * @param {object|null} presets registry or null
 * @param {object} entry character entry
 * @param {{ frame?: string, expression?: string, artStyleId?: string, dialect?: 'natural'|'tags',
 *   fromPortrait?: boolean, strength?: number, outfitId?: string }} [opts]
 * @returns {{ prompt, negative, width, height, seed, parts, dialect, charId, outfitId, frame, init?, reference?, lookCheck? }}
 */
export function characterImageRequest(project, presets, entry, { frame = 'portrait', expression, artStyleId, dialect = 'natural', fromPortrait = false, strength, outfitId = '' } = {}) {
  const fr = IMAGE_FRAMES[frame] || IMAGE_FRAMES.portrait;
  const style = artStyleFor(presets, project, artStyleId);
  const ex = expression ? EXPRESSIONS.find((e) => e.id === expression) : null;
  const look = lookOf(entry);
  const other = !!outfitId && outfitId !== look.defaultOutfitId;
  const by = subjectsBy([entry], { outfits: outfitId && entry ? { [entry.id]: outfitId } : null });
  const parts = {
    subjects: [characterVisual(entry, { dialect, outfitId })], subjectsBy: by, looks: by.looks, expression: ex ? ex.tags : '', expressionTags: ex ? ex.booru || ex.tags : '',
    framing: fr.prompt, framingTags: fr.tags || fr.prompt, ...styleParts(project, style, artStyleId)
  };
  const negative = other ? mergeTags(style.negative || '', outfitLeftovers(entry, outfitId)) : style.negative || '';
  const rest = {
    negative, width: fr.width, height: fr.height, seed: seedFor(entry && entry.id),
    charId: (entry && entry.id) || null, outfitId: by.looks[0] ? by.looks[0].outfitId : '', frame: IMAGE_FRAMES[frame] ? frame : 'portrait'
  };
  const ref = fromPortrait && entry ? referenceFor(entry, rest.frame) : null;
  if (ref) {
    rest.init = { assetId: ref.assetId, strength: finite(strength) ? Number(strength) : referenceStrength(rest.frame, { outfitChange: other }) };
    rest.reference = `${(entry && entry.name) || 'Character'}: painted from the ${ref.view === 'fullBody' ? 'full-body reference' : 'portrait'}`;
    // Full-body frames start from a reference only while "Paint from references" is on (shapeRequest).
    if (!['portrait', 'bust'].includes(rest.frame)) rest.initFrom = 'reference';
    if (entry.imageAssetId) rest.lookCheck = { referenceAssetId: entry.imageAssetId, identity: look.identity };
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
 * @param {{ frame?: string, artStyleId?: string, dialect?: 'natural'|'tags', strength?: number, outfitId?: string }} [opts]
 */
export function expressionImageRequest(project, presets, entry, expression, { frame = 'bust', artStyleId, dialect = 'natural', strength, outfitId = '' } = {}) {
  // cutout: a provider that can (SwarmUI) removes the background, so the sprite stands on the stage.
  return { ...characterImageRequest(project, presets, entry, { frame, expression, artStyleId, dialect, fromPortrait: true, strength, outfitId }), cutout: true };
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
  const rest = { negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(entry && entry.id), placeId: (entry && entry.id) || null, frame: 'background' };
  if (fromPicture && entry && entry.imageAssetId) {
    rest.init = { assetId: entry.imageAssetId, strength: finite(strength) ? Number(strength) : LOOK_REFERENCE.strength };
    rest.reference = `${entry.name || 'Place'}: painted from its picture`;
  }
  return finish(parts, dialect, rest);
}

/**
 * Rule-built scene prompt: first sentences of the text, each cast member's visual line (in the
 * outfit `outfits` names for them), the place's look when one is given, art style and the scene
 * frame. Starting picture: with exactly one character, their full-body reference when there is
 * one; with no characters and a place that has a picture, that picture (the place stays the same
 * place). Strength LOOK_REFERENCE.frames.scene.
 * @param {object} project
 * @param {object|null} presets
 * @param {{ text?: string, cast?: object[], artStyleId?: string, dialect?: 'natural'|'tags',
 *   outfits?: Record<string, string>|null, place?: object|null }} [opts]
 */
export function ruleSceneRequest(project, presets, { text = '', cast = [], artStyleId, dialect = 'natural', outfits = null, place = null } = {}) {
  const fr = IMAGE_FRAMES.scene;
  const style = artStyleFor(presets, project, artStyleId);
  const by = subjectsBy(cast, { outfits });
  const parts = {
    moment: clip(firstSentences(text, 2), 300), subjects: cast.map((c) => characterVisual(c, { dialect, outfitId: (outfits && c && outfits[c.id]) || '' })), subjectsBy: by, looks: by.looks,
    framing: fr.prompt, framingTags: fr.tags || fr.prompt, ...styleParts(project, style, artStyleId)
  };
  if (place) parts.place = locationVisual(place).split(',').slice(0, 5).map((t) => t.trim()).filter(Boolean).join(', ');
  const rest = { negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(clip(text, 64) || 'scene'), frame: 'scene' };
  if (place) rest.placeId = place.id || null;
  if (cast.length === 1) {
    const ref = referenceFor(cast[0], 'scene');
    if (ref) {
      rest.init = { assetId: ref.assetId, strength: referenceStrength('scene') };
      rest.reference = `${cast[0].name || 'Character'}: painted from the full-body reference`;
      rest.initFrom = 'reference';
    }
  } else if (!cast.length && place && place.imageAssetId) {
    rest.init = { assetId: place.imageAssetId, strength: referenceStrength('scene') };
    rest.reference = `${place.name || 'Place'}: painted from its picture`;
  }
  return finish(parts, dialect, rest);
}

/**
 * Shape a request for the provider that will paint it (what `generateImage` does before sending):
 * recompose `parts` in the provider's dialect, weight the identity tags where the profile reads
 * weights, put the quality prefix in front, add the look negative (opposites, each character's
 * negative, the single-character tags) and the profile negative, collect the characters' LoRAs
 * where the route takes them and plan the face pass. Pure.
 * @param {object} request
 * @param {{ dialect: 'natural'|'tags', quality?: string, negative?: string, weights?: boolean,
 *   caps?: object, look?: object, faceProven?: boolean }} opts
 * `dropInit` is true when "Paint from references" is off and the starting picture is only a look
 * reference for a full-body or scene frame (`initFrom: 'reference'`).
 * @returns {{ prompt: string, negative: string, loras: Array<{ name, weight }>, face: { prompt: string }|null, strength: number|null, weight: number, dropInit: boolean }}
 */
export function shapeRequest(request, { dialect = 'natural', quality = '', negative: profileNegative = '', weights = false, caps = {}, look = null, faceProven = false } = {}) {
  const req = request || {};
  const ls = look || lookSettings(null);
  const parts = req.parts || null;
  const looks = looksOf(req);
  const w = weights && ls.pressure ? Number(ls.weight) || 0 : 0;
  const emphasis = weights && parts && Array.isArray(parts.emphasis) ? parts.emphasis : [];
  let text = String(req.prompt || '').trim();
  if (parts && (req.dialect || 'natural') !== dialect) text = composePrompt(parts, dialect) || text;
  if (dialect === 'tags' && (w || emphasis.length)) text = applyWeights(text, w ? looks : [], w, emphasis);
  if (quality && !text.toLowerCase().startsWith(quality.toLowerCase())) text = `${quality}, ${text}`;
  const negative = mergeTags(req.negative || '', lookNegative(looks, { pressure: ls.pressure }), profileNegative || '');
  const loras = caps.lora ? normLoras(Array.isArray(req.loras) ? req.loras : looks.flatMap((l) => l.loras || [])) : [];
  let face = null;
  const frame = req.frame || '';
  if (caps.faceFix && req.face !== false && looks.length === 1 && ls.faceFix !== 'off' && (ls.faceFix === 'on' || faceProven) && frame !== 'background') {
    face = { prompt: facePrompt(looks[0], parts, dialect, w) };
  }
  // Frames painted for living sprites hold the picture tighter on models that read weights.
  const plain = req.init && finite(req.init.strengthPlain) && !weights ? Number(req.init.strengthPlain) : null;
  return { prompt: text, negative, loras, face, strength: plain, weight: w, dropInit: !ls.references && req.initFrom === 'reference' };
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

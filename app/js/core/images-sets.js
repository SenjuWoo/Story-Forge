// Picture sets built from one picture: a character's reference sheet (front, three-quarter,
// profile, full body, back), living frames (the same picture blinking and talking), place variants
// (time of day and weather) and the links between a picture and what was made from it
// (`project.assetLinks`). Pure request builders and record keepers: no network, no DOM.

import { IMAGE_FRAMES, REFERENCE_VIEWS, LIVING_FRAMES, PLACE_VARIANTS } from '../data/visuals.js';
import { characterImageRequest, locationImageRequest, composePrompt, mergeTags } from './images-prompts.js';
import { lookOf, splitTags, joinTags, hasWord } from './images-look.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

// ---------- links between pictures ----------

/**
 * Remember that `assetId` was made from `baseId` as `kind` ('blink', 'talk', 'video', ...). A null
 * assetId forgets it. Mutates the project; returns the links of baseId.
 * @param {object} project
 * @param {string} baseId
 * @param {string} kind
 * @param {string|null} assetId
 */
export function linkAsset(project, baseId, kind, assetId) {
  if (!project || !baseId || !kind) return {};
  if (!isObj(project.assetLinks)) project.assetLinks = {};
  const cur = isObj(project.assetLinks[baseId]) ? { ...project.assetLinks[baseId] } : {};
  if (assetId) cur[kind] = assetId;
  else delete cur[kind];
  if (Object.keys(cur).length) project.assetLinks[baseId] = cur;
  else delete project.assetLinks[baseId];
  return cur;
}

/** The asset made from `baseId` as `kind`, or null. */
export function linkedAsset(project, baseId, kind) {
  const links = project && isObj(project.assetLinks) && isObj(project.assetLinks[baseId]) ? project.assetLinks[baseId] : null;
  return links && typeof links[kind] === 'string' && links[kind] ? links[kind] : null;
}

/**
 * The living frames of a picture: `{ base, blink, talk }` (null where none was made).
 * @param {object} project
 * @param {string} assetId
 */
export function livingFramesFor(project, assetId) {
  return { base: assetId || null, blink: linkedAsset(project, assetId, 'blink'), talk: linkedAsset(project, assetId, 'talk') };
}

// ---------- reference sheet ----------

/**
 * Requests for a character's reference sheet: one per REFERENCE_VIEWS view (or the `views` asked
 * for), each with the character's seed and identity in the view's framing; views with a strength
 * are painted from the portrait (else the front view) and checked against it, views without one
 * (full body, back: img2img cannot turn a portrait round) from the prompt alone. Without any
 * picture yet the views that need one wait for the front view (`waits: true`). Each request carries
 * meta = { role: 'reference', view, of } so the gallery can tell sheet pictures apart.
 * @param {object} project
 * @param {object|null} presets
 * @param {object} entry character entry
 * @param {{ views?: string[], dialect?: 'natural'|'tags', artStyleId?: string, outfitId?: string }} [opts]
 * @returns {Array<{ view: object, request: object, waits: boolean }>}
 */
export function referenceSheetRequests(project, presets, entry, { views, dialect = 'natural', artStyleId, outfitId = '' } = {}) {
  const look = lookOf(entry);
  const base = (entry && entry.imageAssetId) || look.references.front || null;
  const list = Array.isArray(views) && views.length ? REFERENCE_VIEWS.filter((v) => views.includes(v.id)) : REFERENCE_VIEWS;
  return list.map((view) => {
    const req = characterImageRequest(project, presets, entry, { frame: view.frame, artStyleId, dialect, outfitId });
    const parts = { ...req.parts, framing: view.prompt, framingTags: view.tags };
    const fr = IMAGE_FRAMES[view.frame] || IMAGE_FRAMES.portrait;
    const request = {
      ...req, parts, prompt: composePrompt(parts, dialect), width: fr.width, height: fr.height,
      meta: { role: 'reference', view: view.id, of: base }
    };
    delete request.init;
    delete request.lookCheck;
    if (base && finite(view.strength)) {
      request.init = { assetId: base, strength: Number(view.strength) };
      request.reference = `${(entry && entry.name) || 'Character'}: ${view.name.toLowerCase()} view from the portrait`;
      if (entry && entry.imageAssetId) request.lookCheck = { referenceAssetId: entry.imageAssetId, identity: look.identity };
    }
    return { view, request, waits: !base && finite(view.strength) && view.id !== 'front' };
  });
}

// ---------- living frames ----------

/** Tags of a field without the ones a frame cannot keep (a wide-eyed expression cannot blink). */
function dropWords(text, words) {
  return splitTags(text).filter((t) => !(words || []).some((w) => hasWord(t, w))).join(', ');
}

/**
 * Requests for the living frames of a character picture: the same picture with the eyes closed
 * (blink) and with the mouth open (talk), painted from it at LIVING_FRAMES strengths with the same
 * seed and the frame tags weighted, so only the eyes or the mouth move. The base picture is
 * `assetId`, else the expression sprite for `expression`, else the portrait. Each request carries
 * meta = { role: 'frame', frame, of: baseAssetId }; the face pass and the look check stay off
 * (both would move the frame away from its base).
 * @param {object} project
 * @param {object|null} presets
 * @param {object} entry character entry
 * @param {{ expression?: string, assetId?: string, seed?: number, dialect?: 'natural'|'tags',
 *   artStyleId?: string, outfitId?: string }} [opts]
 * @returns {{ baseAssetId: string|null, blink: object|null, talk: object|null }}
 */
export function livingFramesRequest(project, presets, entry, { expression = '', assetId = '', seed, dialect = 'natural', artStyleId, outfitId = '' } = {}) {
  const f = (entry && entry.fields) || {};
  const sprites = isObj(f.expressions) ? f.expressions : {};
  const baseAssetId = assetId || (expression && sprites[expression]) || (entry && entry.imageAssetId) || null;
  if (!baseAssetId) return { baseAssetId: null, blink: null, talk: null };
  const sprite = !!expression;
  const frame = sprite ? 'bust' : 'portrait';
  const make = (kind) => {
    const lf = LIVING_FRAMES[kind];
    const req = characterImageRequest(project, presets, entry, { frame, expression: expression || undefined, artStyleId, dialect, outfitId });
    const p = req.parts;
    const parts = {
      ...p,
      expression: joinTags(dropWords(p.expression, lf.drop), lf.prompt),
      expressionTags: joinTags(dropWords(p.expressionTags, lf.drop), lf.tags),
      framing: dropWords(p.framing, lf.drop),
      framingTags: dropWords(p.framingTags, lf.drop),
      emphasis: splitTags(lf.tags).map((tag) => ({ tag, weight: lf.weight }))
    };
    const out = {
      ...req, parts, prompt: composePrompt(parts, dialect), negative: mergeTags(req.negative, lf.negative),
      init: { assetId: baseAssetId, strength: lf.strength, strengthPlain: lf.plain },
      reference: `${(entry && entry.name) || 'Character'}: ${lf.name.toLowerCase()} frame of the picture`,
      face: false, meta: { role: 'frame', frame: kind, of: baseAssetId, expression: expression || '' }
    };
    if (finite(seed)) out.seed = Number(seed);
    if (sprite) out.cutout = true;
    delete out.lookCheck;
    return out;
  };
  return { baseAssetId, blink: make('blink'), talk: make('talk') };
}

// ---------- places ----------

/**
 * Request for a variant of a place (PLACE_VARIANTS: dawn, day, dusk, night, rain, snow): painted
 * from the place's picture with its seed, so it stays the same place. Without a picture it is a
 * normal request with the variant's words. meta = { role: 'variant', variant, of }.
 * @param {object} project
 * @param {object|null} presets
 * @param {object} place location entry
 * @param {string} variantId
 * @param {{ dialect?: 'natural'|'tags', artStyleId?: string, strength?: number }} [opts]
 * @returns {object|null} null for an unknown variant
 */
export function placeVariantRequest(project, presets, place, variantId, { dialect = 'natural', artStyleId, strength } = {}) {
  const v = PLACE_VARIANTS.list.find((x) => x.id === variantId);
  if (!v) return null;
  const req = locationImageRequest(project, presets, place, {
    artStyleId, dialect, fromPicture: true, extra: dialect === 'tags' ? v.tags : v.prompt,
    strength: finite(strength) ? Number(strength) : PLACE_VARIANTS.strength
  });
  return {
    ...req, negative: mergeTags(req.negative, v.negative),
    meta: { role: 'variant', variant: v.id, of: (place && place.imageAssetId) || null }
  };
}

/** Record a variant picture on a place (`fields.variants[variantId]`); null forgets it. */
export function setPlaceVariant(place, variantId, assetId) {
  if (!place) return {};
  if (!isObj(place.fields)) place.fields = {};
  const cur = isObj(place.fields.variants) ? { ...place.fields.variants } : {};
  if (assetId) cur[variantId] = assetId;
  else delete cur[variantId];
  place.fields.variants = cur;
  return cur;
}

/** The picture of a place for a variant: the variant's when there is one, else the place picture. */
export function placePictureFor(place, variantId = '') {
  const v = place && isObj(place.fields) && isObj(place.fields.variants) ? place.fields.variants : {};
  return (variantId && v[variantId]) || (place && place.imageAssetId) || null;
}

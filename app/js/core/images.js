// Images (SPEC 6.11): provider calls (images-providers.js, images-local.js, images-comfy.js), pure
// prompt builders (images-prompts.js), the look lock (images-look.js, images-check.js,
// images-sets.js) and the model-assisted scene prompt. Everything public is exported here.

import { isAbortError } from './util.js';
import { IMAGE_FRAMES, TAG_BANK_RATINGS, tagBankText } from '../data/visuals.js';
import { namedIn, clip } from './sim-names.js';
import { artStyleFor, characterVisual, ruleSceneRequest, pickLivingPreset, seedFor } from './images-prompts.js';
import { looksOf } from './images-look.js';

export {
  ImageError, IMAGE_PROVIDERS, IMAGE_PROVIDER_DEFAULTS, generateImage, fitImageSize, sniffMime, blobToDataUrl, dataUrlToBytes, dataUrlMime,
  imageCaps, imageProfile, resolveImageSettings, listImageModels, listImageSamplers, describeComfyWorkflow, findLocalImageServers,
  listImageLoras, probeImageFeatures, videoSupport, generateVideo
} from './images-providers.js';
export { validateWorkflow, fillWorkflow, explainComfyErrors, COMFY_PLACEHOLDERS } from './images-comfy.js';
export { pickModel, swarmPromptText, videoFamily } from './images-local.js';
export {
  seedFor, artStyleFor, livingPresetFor, characterVisual, locationVisual, characterImageRequest, locationImageRequest,
  expressionImageRequest, ruleSceneRequest, pickLivingPreset, composePrompt, mergeTags, repeatImageRequest, subjectsBy, shapeRequest
} from './images-prompts.js';
export {
  classifyTag, splitVisual, lookOf, outfitById, setLook, setReference, characterSubject, outfitLeftovers, oppositesFor, lookNegative,
  weightTag, applyWeights, facePrompt, referenceFor, referenceStrength, lookSettings, currentOutfit, normLoras, loraName, DEFAULT_OUTFIT_ID
} from './images-look.js';
export { oklab, colourSignature, signatureSimilarity, compareLook, repaintSeed, scoreLook, askLook, canModelSee, lockLook } from './images-check.js';
export {
  linkAsset, linkedAsset, livingFramesFor, referenceSheetRequests, livingFramesRequest, placeVariantRequest, setPlaceVariant, placePictureFor
} from './images-sets.js';

const enabled = (project, type) => (Array.isArray(project && project.codex) ? project.codex : []).filter((e) => e && e.type === type && e.enabled !== false);

function sceneCast(project, castIds, text) {
  const chars = enabled(project, 'character');
  const ids = Array.isArray(castIds) ? castIds : [];
  const picked = ids.map((id) => chars.find((c) => c.id === id)).filter(Boolean);
  for (const c of namedIn(chars, text)) if (!picked.includes(c)) picked.push(c);
  return picked.slice(0, 4);
}

/** The place of a scene: the given location id, else the first location named in the text. */
function scenePlace(project, locationId, text) {
  const places = enabled(project, 'location');
  if (locationId) return places.find((p) => p.id === locationId) || null;
  return namedIn(places, text)[0] || null;
}

/**
 * Image request for a story moment. With useModel the image.prompt task writes the prompt (cast
 * visual lines in their current outfits and the art style are given to it); when the call fails or
 * useModel is false a rule-built prompt is used (first sentences + cast visual lines + the place +
 * art style + scene frame). Either way the request carries the cast's look records (`looks`) for
 * identity weights, negatives and LoRAs, and the rule request's starting picture (a single
 * character's full-body reference, or the place picture for a scene with nobody in it).
 * `outfits` maps character ids to the outfit they wear (a session's or scene's `outfits`).
 * Abort is rethrown.
 * @param {object} ctx
 * @param {object} project
 * @param {{ text: string, castIds?: string[], artStyleId?: string, useModel?: boolean, outfits?: Record<string, string>|null,
 *   locationId?: string, signal?: AbortSignal }} opts
 * @returns {Promise<{ prompt, negative, width, height, seed, source: 'model'|'rules', livingPresetId, error? }>}
 */
export async function sceneImageRequest(ctx, project, { text = '', castIds = [], artStyleId, useModel = true, outfits = null, locationId = '', signal } = {}) {
  const presets = ctx && ctx.presets;
  const cast = sceneCast(project, castIds, text);
  const place = scenePlace(project, locationId, text);
  const rule = ruleSceneRequest(project, presets, { text, cast, artStyleId, outfits, place });
  const finish = (req, source, error) => ({ ...req, source, livingPresetId: pickLivingPreset(`${req.prompt} ${text}`), ...(error ? { error } : {}) });
  if (!useModel || !ctx || typeof ctx.run !== 'function' || !String(text).trim()) return finish(rule, 'rules');
  const style = artStyleFor(presets, project, artStyleId);
  const outfitOf = (c) => (outfits && c && typeof outfits[c.id] === 'string' ? outfits[c.id] : '');
  try {
    const res = await ctx.run('image.prompt', {
      project, signal,
      vars: {
        subject: clip(text, 1500),
        style: `${style.name}: ${style.prompt}`,
        castVisuals: cast.map((c) => `${c.name}: ${characterVisual(c, { outfitId: outfitOf(c) })}`).join('\n') || '(no named characters)',
        tagBank: TAG_BANK_RATINGS.includes(String((project && project.settings && project.settings.ratingId) || 'unbound')) ? tagBankText() : ''
      }
    });
    const v = (res && res.value) || {};
    const prompt = String(v.prompt || '').trim();
    if (!prompt) return finish(rule, 'rules', 'The model returned no prompt');
    const fr = IMAGE_FRAMES.scene;
    const negative = [String(v.negative || '').trim(), style.negative || ''].filter(Boolean).join(', ');
    const full = prompt.toLowerCase().includes(String(style.prompt || '').toLowerCase().slice(0, 20)) ? prompt : `${prompt}, ${style.prompt}`;
    const req = { prompt: full, negative, width: fr.width, height: fr.height, seed: seedFor(clip(text, 64) || 'scene'), frame: 'scene', looks: looksOf(rule) };
    if (rule.init) {
      req.init = rule.init;
      req.reference = rule.reference;
    }
    if (rule.placeId) req.placeId = rule.placeId;
    return finish(req, 'model');
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw err;
    return finish(rule, 'rules', (err && err.message) || 'image.prompt failed');
  }
}

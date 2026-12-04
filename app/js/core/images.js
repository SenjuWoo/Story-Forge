// Images (SPEC 6.11): provider calls (images-providers.js, images-local.js, images-comfy.js), pure
// prompt builders (images-prompts.js) and the model-assisted scene prompt. Everything public is
// exported here.

import { isAbortError } from './util.js';
import { IMAGE_FRAMES } from '../data/visuals.js';
import { namedIn, clip } from './sim-names.js';
import { artStyleFor, characterVisual, ruleSceneRequest, pickLivingPreset, seedFor } from './images-prompts.js';

export {
  ImageError, IMAGE_PROVIDERS, IMAGE_PROVIDER_DEFAULTS, generateImage, fitImageSize, sniffMime, blobToDataUrl, dataUrlToBytes, dataUrlMime,
  imageCaps, imageProfile, resolveImageSettings, listImageModels, listImageSamplers, describeComfyWorkflow, findLocalImageServers
} from './images-providers.js';
export { validateWorkflow, fillWorkflow, explainComfyErrors, COMFY_PLACEHOLDERS } from './images-comfy.js';
export { pickModel } from './images-local.js';
export {
  seedFor, artStyleFor, livingPresetFor, characterVisual, locationVisual, characterImageRequest, locationImageRequest,
  expressionImageRequest, ruleSceneRequest, pickLivingPreset, composePrompt, mergeTags, repeatImageRequest
} from './images-prompts.js';

function sceneCast(project, castIds, text) {
  const chars = (Array.isArray(project && project.codex) ? project.codex : []).filter((e) => e && e.type === 'character' && e.enabled !== false);
  const ids = Array.isArray(castIds) ? castIds : [];
  const picked = ids.map((id) => chars.find((c) => c.id === id)).filter(Boolean);
  for (const c of namedIn(chars, text)) if (!picked.includes(c)) picked.push(c);
  return picked.slice(0, 4);
}

/**
 * Image request for a story moment. With useModel the image.prompt task writes the prompt (cast
 * visual lines and the art style are given to it); when the call fails or useModel is false a
 * rule-built prompt is used (first sentences + cast visual lines + art style + scene frame).
 * Abort is rethrown.
 * @param {object} ctx
 * @param {object} project
 * @param {{ text: string, castIds?: string[], artStyleId?: string, useModel?: boolean, signal?: AbortSignal }} opts
 * @returns {Promise<{ prompt, negative, width, height, seed, source: 'model'|'rules', livingPresetId, error? }>}
 */
export async function sceneImageRequest(ctx, project, { text = '', castIds = [], artStyleId, useModel = true, signal } = {}) {
  const presets = ctx && ctx.presets;
  const cast = sceneCast(project, castIds, text);
  const rule = ruleSceneRequest(project, presets, { text, cast, artStyleId });
  const finish = (req, source, error) => ({ ...req, source, livingPresetId: pickLivingPreset(`${req.prompt} ${text}`), ...(error ? { error } : {}) });
  if (!useModel || !ctx || typeof ctx.run !== 'function' || !String(text).trim()) return finish(rule, 'rules');
  const style = artStyleFor(presets, project, artStyleId);
  try {
    const res = await ctx.run('image.prompt', {
      project, signal,
      vars: {
        subject: clip(text, 1500),
        style: `${style.name}: ${style.prompt}`,
        castVisuals: cast.map((c) => `${c.name}: ${characterVisual(c)}`).join('\n') || '(no named characters)'
      }
    });
    const v = (res && res.value) || {};
    const prompt = String(v.prompt || '').trim();
    if (!prompt) return finish(rule, 'rules', 'The model returned no prompt');
    const fr = IMAGE_FRAMES.scene;
    const negative = [String(v.negative || '').trim(), style.negative || ''].filter(Boolean).join(', ');
    const full = prompt.toLowerCase().includes(String(style.prompt || '').toLowerCase().slice(0, 20)) ? prompt : `${prompt}, ${style.prompt}`;
    return finish({ prompt: full, negative, width: fr.width, height: fr.height, seed: seedFor(clip(text, 64) || 'scene') }, 'model');
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw err;
    return finish(rule, 'rules', (err && err.message) || 'image.prompt failed');
  }
}

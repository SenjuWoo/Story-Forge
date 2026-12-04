// Image providers (SPEC 6.11): Pollinations, AI Horde, OpenRouter, Automatic1111, SwarmUI, ComfyUI.
// This file holds the registry with capabilities, settings resolution (provider options, image
// profile, prompt dialect), generateImage and the model / sampler lists. The
// local servers live in images-local.js and images-comfy.js, the cloud ones in images-cloud.js, the
// network plumbing in images-net.js.
// Every result becomes an Asset with a `meta` record that is enough to paint it again.

import { uid, nowIso } from './util.js';
import { IMAGE_PROFILES, DEFAULT_IMAGE_PROFILE_ID, LOCAL_IMAGE_SERVERS } from '../data/visuals.js';
import { ImageError, dataUrlMime, imageState, nameTokens } from './images-net.js';
import { pollinations, horde, openrouter, hordeModels, pollinationsModels, openrouterModels } from './images-cloud.js';
import {
  pickModel, swarmui, a1111, swarmModels, a1111Models, a1111Samplers, probeServer, swarmLoras, a1111Loras, a1111Scripts, swarmVideo, videoFamily,
  SWARM_DEFAULT_URL, A1111_DEFAULT_URL
} from './images-local.js';
import { comfyui, comfyModels, comfySamplers, comfyPlan, comfyLoras, comfyVideo, COMFY_DEFAULT_URL, COMFY_NOT_IMAGE } from './images-comfy.js';
import { shapeRequest } from './images-prompts.js';
import { normLoras, lookSettings } from './images-look.js';
import { gpuQueue } from './gpu-queue.js';

export { ImageError, sniffMime, blobToDataUrl, dataUrlToBytes, dataUrlMime } from './images-net.js';

const caps = (listModels, img2img, negative, params, needsModel, cutout = false, more = {}) => Object.freeze({
  listModels, img2img, negative, params, needsModel, cutout, lora: false, faceFix: false, video: false, ...more
});

/**
 * Image providers the settings can pick (settings.roles.image.providerId).
 * caps: listModels (a model list can be fetched), img2img (paints from a starting picture),
 * negative (negative prompts are sent), params (steps, CFG, sampler and scheduler are sent),
 * needsModel (a model is required; local servers pick one when none is set), cutout (sprites come
 * back without their background), lora (character LoRAs are applied), faceFix (a face pass the
 * server can run: SwarmUI segments, Automatic1111 with ADetailer; Settings > Test proves it),
 * video (picture to video when the server has a video model or workflow; `videoSupport` says).
 */
export const IMAGE_PROVIDERS = Object.freeze([
  { id: 'pollinations', name: 'Pollinations', free: true, needsKey: false, local: false, note: 'Free, no key, no account. The default.', caps: caps(true, false, false, false, false) },
  { id: 'horde', name: 'AI Horde', free: true, needsKey: false, local: false, note: 'Free volunteer GPUs; anonymous works but queues can be long. A free key gets priority.', caps: caps(true, false, true, true, false) },
  { id: 'openrouter', name: 'OpenRouter', free: false, needsKey: true, local: false, note: 'Paid image models through your OpenRouter key.', caps: caps(true, false, false, false, true) },
  { id: 'a1111', name: 'Automatic1111 / Forge', free: true, needsKey: false, local: true, note: 'Your own Stable Diffusion WebUI started with --api.', caps: caps(true, true, true, true, false, false, { lora: true, faceFix: true }) },
  { id: 'swarmui', name: 'SwarmUI', free: true, needsKey: false, local: true, note: 'Your own SwarmUI server. It builds the right graph for every model family.', caps: caps(true, true, true, true, true, true, { lora: true, faceFix: true, video: true }) },
  { id: 'comfyui', name: 'ComfyUI', free: true, needsKey: false, local: true, note: 'Your own ComfyUI: a built-in graph for checkpoints, or your own workflow for any model.', caps: caps(true, true, true, true, true, false, { lora: true, video: true }) },
  { id: 'none', name: 'No images', free: true, needsKey: false, local: false, note: 'Image generation turned off.', caps: caps(false, false, false, false, false) }
]);

/** Defaults for settings.imageProviders (merged per provider; the stored values win). */
export const IMAGE_PROVIDER_DEFAULTS = Object.freeze({
  a1111: { baseUrl: A1111_DEFAULT_URL, useProxy: true },
  swarmui: { baseUrl: SWARM_DEFAULT_URL, useProxy: true },
  comfyui: { baseUrl: COMFY_DEFAULT_URL, useProxy: true, workflow: '', workflowImg2img: '', workflowVideo: '' },
  openrouter: { providerId: 'openrouter' }
});

/** Capabilities of a provider id (all false for an unknown one). */
export function imageCaps(providerId) {
  const p = IMAGE_PROVIDERS.find((x) => x.id === providerId);
  return p ? p.caps : caps(false, false, false, false, false);
}

/** Image profile by id (falls back to 'auto'). */
export function imageProfile(id) {
  return IMAGE_PROFILES.find((p) => p.id === id) || IMAGE_PROFILES.find((p) => p.id === DEFAULT_IMAGE_PROFILE_ID) || IMAGE_PROFILES[0];
}


const floorTo = (v, m) => Math.max(64, Math.floor(v / m) * m);
const num = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Fit a requested size to what a provider accepts. Horde: multiples of 64; anonymous at most 1024
 * on a side and 1024x1024 in area (scaled down proportionally); with a key 2048 a side and
 * 1536x1536 in area. SwarmUI and ComfyUI: multiples of 16 (transformer models patch the latent).
 * Others: multiples of 8, 64..2048.
 * @returns {{ width: number, height: number }}
 */
export function fitImageSize(providerId, width, height, { keyed = false } = {}) {
  let w = Math.max(64, Number(width) || 1024);
  let h = Math.max(64, Number(height) || 1024);
  const cap = (maxSide, maxArea) => {
    const side = Math.max(w, h);
    if (side > maxSide) {
      w = (w * maxSide) / side;
      h = (h * maxSide) / side;
    }
    if (w * h > maxArea) {
      const k = Math.sqrt(maxArea / (w * h));
      w *= k;
      h *= k;
    }
  };
  if (providerId === 'horde') {
    if (keyed) cap(2048, 1536 * 1536);
    else cap(1024, 1024 * 1024);
    return { width: floorTo(w, 64), height: floorTo(h, 64) };
  }
  cap(2048, 2048 * 2048);
  const step = providerId === 'swarmui' || providerId === 'comfyui' ? 16 : 8;
  return { width: floorTo(w, step), height: floorTo(h, step) };
}

/**
 * Effective picture settings for a provider: its options over the defaults, the image profile, the
 * prompt dialect and the sampling numbers (a number typed in Settings wins over the profile; null
 * means "server default"). Automatic1111 gets the profile's Automatic1111 sampler names.
 * @param {object} settings AppSettings
 * @param {string} [providerId] defaults to roles.image.providerId
 * @param {string} [profileId] use this profile instead of the stored one
 */
export function resolveImageSettings(settings, providerId, profileId) {
  const s = settings || {};
  const role = (s.roles && s.roles.image) || null;
  const pid = providerId || (role && role.providerId) || 'pollinations';
  const stored = (s.imageProviders && s.imageProviders[pid]) || {};
  const conf = { ...(IMAGE_PROVIDER_DEFAULTS[pid] || {}), ...stored };
  const profile = imageProfile(profileId || conf.profileId);
  const a = pid === 'a1111' ? (profile.a1111 || {}) : profile;
  const c = imageCaps(pid);
  const params = c.params
    ? {
      steps: num(conf.steps) ?? num(profile.steps), cfg: num(conf.cfg) ?? num(profile.cfg),
      sampler: str(conf.sampler) || str(a.sampler), scheduler: str(conf.scheduler) || str(a.scheduler),
      shift: num(conf.shift) ?? num(profile.shift), guidance: num(conf.guidance) ?? num(profile.guidance)
    }
    : { steps: null, cfg: null, sampler: '', scheduler: '', shift: null, guidance: null };
  if (pid === 'horde') {
    // Horde names samplers its own way (k_euler...): only numbers and a sampler typed by hand go out.
    params.sampler = str(conf.sampler);
    params.scheduler = '';
    params.shift = null;
    params.guidance = null;
  }
  return {
    providerId: pid, conf, profile, caps: c,
    dialect: conf.dialect === 'tags' || conf.dialect === 'natural' ? conf.dialect : profile.dialect || 'natural',
    model: str(conf.model) || str(role && role.providerId === pid ? role.model : '') || '',
    quality: profile.quality || '', negative: c.negative ? profile.negative || '' : '', params
  };
}

const RUNNERS = { pollinations, horde, openrouter, a1111, swarmui, comfyui };
const LABELS = { pollinations: 'Pollinations', horde: 'AI Horde', openrouter: 'OpenRouter', a1111: 'Automatic1111', swarmui: 'SwarmUI', comfyui: 'ComfyUI' };

/** The network environment of an image provider for core modules outside this file (0.3.0: sharper depth). */
export function imageEnv(ctx, providerId, extra = {}) {
  return makeEnv(ctx, (ctx && ctx.settings) || {}, providerId, extra).env;
}

/** Network environment for one provider call (key, base URL, proxy route, caches). */
function makeEnv(ctx, settings, providerId, extra = {}) {
  const r = resolveImageSettings(settings, providerId);
  const keyId = providerId === 'openrouter' ? r.conf.providerId || 'openrouter' : providerId;
  let key = '';
  try {
    key = (ctx && typeof ctx.getKey === 'function' && ctx.getKey(keyId)) || '';
  } catch {
    key = '';
  }
  let baseUrl = r.conf.baseUrl;
  if (providerId === 'openrouter') {
    const prov = Array.isArray(settings.providers) ? settings.providers.find((p) => p && p.id === keyId) : null;
    baseUrl = r.conf.baseUrl || (prov && prov.baseUrl) || 'https://openrouter.ai/api/v1';
  }
  const local = !!(IMAGE_PROVIDERS.find((p) => p.id === providerId) || {}).local;
  const env = {
    fetchImpl: (...a) => ((ctx && ctx.fetchImpl) ? ctx.fetchImpl(...a) : globalThis.fetch(...a)),
    proxyBase: (ctx && ctx.proxyBase) || null, viaProxy: local && r.conf.useProxy !== false,
    state: imageState(ctx), key, baseUrl, model: r.model, workflow: r.conf.workflow || '', workflowImg2img: r.conf.workflowImg2img || '', workflowVideo: r.conf.workflowVideo || '', label: LABELS[providerId] || providerId,
    maxPolls: ctx && ctx.imageMaxPolls, pollMs: 4000, ...extra
  };
  return { env, resolved: r };
}

async function loadInit(ctx, init) {
  if (!init || typeof init !== 'object') return null;
  const strength = Math.min(1, Math.max(0, Number.isFinite(Number(init.strength)) ? Number(init.strength) : 0.55));
  let dataUrl = typeof init.dataUrl === 'string' && init.dataUrl.startsWith('data:') ? init.dataUrl : '';
  if (!dataUrl && init.assetId) {
    try {
      if (ctx && typeof ctx.loadAsset === 'function') dataUrl = (await ctx.loadAsset(init.assetId)) || '';
      else if (ctx && ctx.store && typeof ctx.store.get === 'function') {
        const doc = await ctx.store.get('assets', init.assetId);
        dataUrl = (doc && doc.dataUrl) || '';
      }
    } catch {
      dataUrl = '';
    }
  }
  return dataUrl ? { dataUrl, strength, assetId: init.assetId || null } : { missing: true, assetId: init.assetId || null, strength };
}

/** The profile "Automatic" stands for with this model: the first whose `detect` words fit. */
export function detectImageProfile(family) {
  // Whole words only: "animalfur" is not Anima and "reflux" is not Flux.
  const words = new Set(nameTokens(family));
  if (!words.size) return null;
  return IMAGE_PROFILES.find((p) => (p.detect || []).some((k) => words.has(k)) && !(p.detectNot || []).some((k) => words.has(k))) || null;
}

/**
 * With the "Automatic" profile on a local server, look at the model that will paint (the chosen
 * one, else the one the app would pick) and use the profile that fits its family. A server that
 * does not answer leaves the settings as they are; the request itself reports that.
 */
async function fittedSettings(ctx, settings, providerId, env, resolved, signal) {
  const provider = IMAGE_PROVIDERS.find((p) => p.id === providerId);
  if (resolved.profile.id !== DEFAULT_IMAGE_PROFILE_ID || !provider || !provider.local || !resolved.caps.listModels) return resolved;
  let family = env.model;
  const workflow = providerId === 'comfyui' ? String((resolved.conf && resolved.conf.workflow) || '').trim() : '';
  // A workflow that names its own model file paints with that one, whatever the server lists.
  if (!family && workflow && !/%model%/.test(workflow)) return resolved;
  if (!family && resolved.caps.needsModel) {
    // The same (cached) list the provider picks its model from.
    try {
      let list = await listImageModels(ctx, providerId, { signal });
      // The built-in ComfyUI graph only loads checkpoints that paint.
      if (providerId === 'comfyui' && !workflow) list = list.filter((x) => x.kind === 'checkpoint' && !COMFY_NOT_IMAGE.test(x.id));
      const id = pickModel(list, []);
      const m = list.find((x) => x.id === id);
      family = m ? `${m.arch || ''} ${m.id}` : id;
    } catch {
      family = '';
    }
  }
  const fit = detectImageProfile(family);
  return fit ? resolveImageSettings(settings, providerId, fit.id) : resolved;
}

/**
 * Generate one image with the configured image provider and return it as an Asset.
 * Provider: ctx.settings.roles.image.providerId (null -> pollinations); options from
 * ctx.settings.imageProviders over IMAGE_PROVIDER_DEFAULTS; profile, dialect and sampling numbers
 * from resolveImageSettings; keys from ctx.getKey(providerId).
 *
 * Prompt handling (skipped with `raw: true`, which sends prompt and negative exactly as given, as
 * "Same again" does): a request with `parts` built for another dialect is recomposed in the
 * provider's dialect, the profile's quality prefix goes in front, the profile negative is added.
 *
 * `init: { dataUrl | assetId, strength }` paints from a starting picture where the provider can
 * (asset.meta.init says whether it did). steps/cfg/sampler/scheduler/model on the request override
 * the settings.
 * @param {object} ctx { settings, getKey?, fetchImpl?, proxyBase?, loadAsset?, store? }
 * @param {object} request
 * @returns {Promise<object>} Asset { id, kind: 'asset', mime, dataUrl, width, height, prompt, provider, model, createdAt, seed, meta }
 */
export async function generateImage(ctx, request = {}) {
  const { prompt, negative = '', width = 1024, height = 1024, seed, signal, onProgress, pollMs = 4000, raw = false, parts = null, reference = '' } = request;
  const settings = (ctx && ctx.settings) || {};
  const role = settings.roles && settings.roles.image;
  const providerId = (role && role.providerId) || 'pollinations';
  if (providerId === 'none') throw new ImageError('none', 'Image generation is turned off in Settings');
  const run = RUNNERS[providerId];
  if (!run) throw new ImageError('none', `Unknown image provider "${providerId}"`);
  let text = String(prompt || '').trim();
  if (!text && !parts) throw new ImageError('failed', 'An image needs a prompt');
  const { env, resolved } = makeEnv(ctx, settings, providerId, { signal, onProgress, pollMs: Math.max(0, Number(pollMs) || 0) });
  if (request.model) env.model = String(request.model);
  const r = raw ? resolved : await fittedSettings(ctx, settings, providerId, env, resolved, signal);
  let neg = String(negative || '').trim();
  let loras = r.caps.lora ? normLoras(request.loras) : [];
  let face = r.caps.faceFix && request.face && typeof request.face === 'object' && request.face.prompt ? { prompt: String(request.face.prompt) } : null;
  let strength = null;
  let dropInit = false;
  if (!raw) {
    // Look lock: dialect, identity weights, quality prefix, look negative, LoRAs, face pass.
    const shaped = shapeRequest(request, {
      dialect: r.dialect, quality: r.quality, negative: r.negative, weights: !!r.profile.weights, caps: r.caps,
      look: lookSettings(settings), faceProven: !!(r.conf.features && r.conf.features.faceFix === true)
    });
    text = shaped.prompt || text;
    neg = shaped.negative;
    loras = shaped.loras;
    face = shaped.face;
    strength = shaped.strength;
    dropInit = shaped.dropInit;
  }
  if (!text) throw new ImageError('failed', 'An image needs a prompt');
  const p = r.params;
  const pick = (k) => (num(request[k]) ?? p[k]);
  const params = r.caps.params
    ? { steps: pick('steps'), cfg: pick('cfg'), sampler: str(request.sampler) || p.sampler, scheduler: str(request.scheduler) || p.scheduler, shift: pick('shift'), guidance: pick('guidance') }
    : { steps: null, cfg: null, sampler: '', scheduler: '', shift: null, guidance: null };
  const size = fitImageSize(providerId, width, height, { keyed: !!env.key });
  const s = Number.isFinite(Number(seed)) ? Math.abs(Math.floor(Number(seed))) % 2147483647 : 1 + Math.floor((Date.now() % 2147483646));
  const wantInit = dropInit ? null : request.init;
  const init = r.caps.img2img ? await loadInit(ctx, strength !== null && wantInit ? { ...wantInit, strength } : wantInit) : null;
  const usable = init && !init.missing ? init : null;
  const req = {
    prompt: text, negative: r.caps.negative ? neg : '', width: size.width, height: size.height, seed: s, ...params, init: usable, family: r.profile.family || [],
    cutout: !!request.cutout && r.caps.cutout, loras, face
  };
  const started = Date.now();
  // A local server shares the GPU with music, sound effects and videos: one job at a time (gpu-queue.js).
  const local = !!(IMAGE_PROVIDERS.find((p) => p.id === providerId) || {}).local;
  const out = local
    ? await gpuQueue(ctx).run(() => run(env, req), { signal, label: 'picture', priority: Number(request.gpuPriority) || 0 })
    : await run(env, req);
  const result = typeof out === 'string' ? { dataUrl: out } : out;
  const usedSeed = Number.isFinite(Number(result.seed)) ? Number(result.seed) : s;
  // What the caller asked to be remembered (role, frame, view, the picture it belongs to...),
  // under the engine's own record, which always wins.
  const extra = request.meta && typeof request.meta === 'object' ? request.meta : {};
  const meta = {
    ...extra,
    charId: request.charId || extra.charId || null, outfitId: request.outfitId || extra.outfitId || '',
    loras: Array.isArray(result.loras) ? result.loras : loras, face: result.face === false ? null : face,
    provider: providerId, model: result.model || env.model || '', seed: usedSeed,
    steps: params.steps, cfg: params.cfg, sampler: params.sampler, scheduler: params.scheduler, shift: params.shift, guidance: params.guidance,
    width: size.width, height: size.height, prompt: text, negative: req.negative,
    init: !!(usable && result.init !== false), strength: usable && result.init !== false ? usable.strength : null,
    initAssetId: usable && result.init !== false ? usable.assetId : null,
    cutout: !!(request.cutout && r.caps.cutout && result.cutout !== false), profileId: r.profile.id, dialect: r.dialect, reference: String(reference || ''), seconds: Math.round((Date.now() - started) / 100) / 10
  };
  if (wantInit && !meta.init) {
    meta.initNote = !r.caps.img2img ? `${LABELS[providerId] || providerId} cannot paint from a picture, so this one was painted from the prompt alone`
      : init && init.missing ? 'The reference picture was not found, so this one was painted from the prompt alone'
        : 'This workflow has no %image% input, so this one was painted from the prompt alone';
  }
  if (result.workflow) meta.workflow = result.workflow;
  return {
    id: uid('ast_'), kind: 'asset', mime: dataUrlMime(result.dataUrl) || 'image/png', dataUrl: result.dataUrl, width: size.width, height: size.height,
    prompt: text, provider: providerId, model: meta.model, createdAt: nowIso(), seed: usedSeed, meta
  };
}

// ---------- picture to video ----------

/**
 * Can the configured image provider turn a still into a video? SwarmUI: when it lists a video
 * model that starts from a picture (VIDEO_FAMILIES); ComfyUI: when a video workflow with %image%
 * is set. Never throws.
 * @returns {Promise<{ ok: boolean, providerId: string, models: Array<{ id, name, family }>, reason: string }>}
 */
export async function videoSupport(ctx, { signal, refresh = false } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const providerId = (settings.roles && settings.roles.image && settings.roles.image.providerId) || 'pollinations';
  const none = (reason) => ({ ok: false, providerId, models: [], reason });
  if (!imageCaps(providerId).video) return none('This image source cannot make videos.');
  const { env, resolved } = makeEnv(ctx, settings, providerId, { signal });
  if (providerId === 'comfyui') {
    const text = String(resolved.conf.workflowVideo || '').trim();
    if (!text) return none('No ComfyUI video workflow is set.');
    const v = comfyPlan(text, true).check;
    return v && v.ok && v.canImg2img ? { ok: true, providerId, models: [{ id: 'workflow', name: 'Video workflow', family: 'workflow' }], reason: '' }
      : none('The ComfyUI video workflow needs %image% and a video output.');
  }
  try {
    const list = await swarmModels(env, { refresh });
    const models = list.map((m) => ({ m, f: videoFamily(m) })).filter((x) => x.f).map((x) => ({ id: x.m.id, name: x.m.name, family: x.f.name }));
    return models.length ? { ok: true, providerId, models, reason: '' } : none('SwarmUI has no video model that starts from a picture (Wan image-to-video, LTX Video, Hunyuan image-to-video, Stable Video Diffusion, Cosmos).');
  } catch (err) {
    if (signal && signal.aborted) throw err;
    return none((err && err.message) || 'SwarmUI did not answer.');
  }
}

/**
 * Bring a still to life as a short video where the image provider can (see `videoSupport`).
 * The result is a video asset (webm / mp4 / animated webp, as the server returns it) linked to
 * the still through `meta.of`.
 * @param {object} ctx
 * @param {{ init: { assetId?: string, dataUrl?: string }, prompt?: string, negative?: string, seed?: number,
 *   width?: number, height?: number, videoModel?: string, frames?: number, fps?: number, format?: string,
 *   signal?: AbortSignal, onProgress?: Function, meta?: object, gpuPriority?: number }} request
 *   gpuPriority: place in the GPU queue (higher first; "Animate scenes" uses -1 so it never holds up a picture)
 * @returns {Promise<object>} Asset with a video mime and meta.role 'video'
 */
export async function generateVideo(ctx, request = {}) {
  const settings = (ctx && ctx.settings) || {};
  const providerId = (settings.roles && settings.roles.image && settings.roles.image.providerId) || 'pollinations';
  if (!imageCaps(providerId).video) throw new ImageError('none', `${LABELS[providerId] || providerId} cannot turn a picture into a video`);
  const { env } = makeEnv(ctx, settings, providerId, { signal: request.signal, onProgress: request.onProgress, pollMs: 1000 });
  const init = await loadInit(ctx, { ...(request.init || {}), strength: 0 });
  if (!init || init.missing) throw new ImageError('failed', 'The picture to bring to life was not found');
  let videoModel = String(request.videoModel || '');
  if (providerId === 'swarmui' && !videoModel) {
    const v = await videoSupport(ctx, { signal: request.signal });
    if (!v.ok) throw new ImageError('failed', v.reason);
    videoModel = v.models[0].id;
  }
  const size = fitImageSize(providerId, request.width || 768, request.height || 1024);
  const seed = Number.isFinite(Number(request.seed)) ? Math.abs(Math.floor(Number(request.seed))) % 2147483647 : 1 + Math.floor(Date.now() % 2147483646);
  const req = {
    prompt: String(request.prompt || ''), negative: String(request.negative || ''), width: size.width, height: size.height, seed, init,
    videoModel, frames: request.frames, fps: request.fps, format: request.format, family: []
  };
  const started = Date.now();
  const out = await gpuQueue(ctx).run(() => (providerId === 'swarmui' ? swarmVideo(env, req) : comfyVideo(env, req)),
    { signal: request.signal, label: 'video', priority: Number(request.gpuPriority) || 0 });
  const extra = request.meta && typeof request.meta === 'object' ? request.meta : {};
  const meta = {
    ...extra, role: 'video', of: init.assetId || extra.of || null, provider: providerId, model: out.model || videoModel, seed, width: size.width, height: size.height,
    prompt: req.prompt, frames: req.frames || null, fps: req.fps || null, seconds: Math.round((Date.now() - started) / 100) / 10
  };
  return {
    id: uid('ast_'), kind: 'asset', mime: dataUrlMime(out.dataUrl) || 'video/webm', dataUrl: out.dataUrl, width: size.width, height: size.height,
    prompt: req.prompt, provider: providerId, model: meta.model, createdAt: nowIso(), seed, meta
  };
}

/**
 * LoRAs the image provider offers, for the character picker (A1111 /sdapi/v1/loras, SwarmUI
 * ListModels LoRA, ComfyUI LoraLoader). [] for routes without LoRAs.
 * @returns {Promise<Array<{ id: string, name: string, hint: string }>>}
 */
export async function listImageLoras(ctx, providerId, { refresh = false, signal } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const { env } = makeEnv(ctx, settings, providerId, { signal });
  if (providerId === 'swarmui') return swarmLoras(env, { refresh });
  if (providerId === 'a1111') return a1111Loras(env, { refresh });
  if (providerId === 'comfyui') return comfyLoras(env, { refresh });
  return [];
}

/**
 * What the current server can do for "Keeping characters consistent", asked after Test: LoRAs
 * (and how many), the face pass (A1111: ADetailer listed; SwarmUI: 'unproven' until a face test
 * picture came back, true after), picture to video and its models, identity weights (from the
 * profile that paints). Never throws except when stopped.
 * @returns {Promise<{ providerId, lora: boolean, loras: number, faceFix: boolean|'unproven', video: boolean, videoModels: string[], weights: boolean, checkedAt: string }>}
 */
export async function probeImageFeatures(ctx, providerId, { signal } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const c = imageCaps(providerId);
  const { env, resolved } = makeEnv(ctx, settings, providerId, { signal });
  const stored = resolved.conf.features || {};
  const out = { providerId, lora: false, loras: 0, faceFix: false, video: false, videoModels: [], weights: false, checkedAt: nowIso() };
  const stop = (err) => { if (signal && signal.aborted) throw err; };
  if (c.lora && (providerId !== 'comfyui' || !String(resolved.conf.workflow || '').trim() || /%loras%/.test(resolved.conf.workflow))) {
    try {
      out.loras = (await listImageLoras(ctx, providerId, { refresh: true, signal })).length;
      out.lora = true;
    } catch (err) {
      stop(err);
    }
  }
  if (providerId === 'a1111') {
    try {
      out.faceFix = (await a1111Scripts(env, { refresh: true })).adetailer;
    } catch (err) {
      stop(err);
    }
  } else if (c.faceFix) out.faceFix = stored.faceFix === true ? true : 'unproven';
  if (c.video) {
    const v = await videoSupport(ctx, { signal, refresh: true });
    out.video = v.ok;
    out.videoModels = v.models.map((m) => m.id);
  }
  try {
    const fitted = await fittedSettings(ctx, settings, providerId, env, resolved, signal);
    out.weights = !!(fitted.profile.weights && fitted.dialect === 'tags');
  } catch (err) {
    stop(err);
  }
  return out;
}

// ---------- lists ----------

/**
 * Models an image provider offers, cached for a minute per context.
 * @param {object} ctx
 * @param {string} providerId
 * @param {{ refresh?: boolean, signal?: AbortSignal }} [opts]
 * @returns {Promise<Array<{ id: string, name: string, hint: string, loaded: boolean, kind?: string }>>}
 */
export async function listImageModels(ctx, providerId, { refresh = false, signal } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const { env } = makeEnv(ctx, settings, providerId, { signal });
  if (providerId === 'swarmui') return swarmModels(env, { refresh });
  if (providerId === 'a1111') return a1111Models(env, { refresh });
  if (providerId === 'comfyui') return comfyModels(env, { refresh });
  if (providerId === 'horde') return hordeModels(env, refresh);
  if (providerId === 'openrouter') return openrouterModels(env, refresh);
  if (providerId === 'pollinations') return pollinationsModels(env, refresh);
  return [];
}

/**
 * Sampler and scheduler names a local server offers ({ samplers: [], schedulers: [] } when it
 * cannot say: SwarmUI and the cloud providers).
 */
export async function listImageSamplers(ctx, providerId, { signal } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const { env } = makeEnv(ctx, settings, providerId, { signal });
  if (providerId === 'comfyui') return comfySamplers(env);
  if (providerId === 'a1111') return a1111Samplers(env);
  return { samplers: [], schedulers: [] };
}

/**
 * Check a ComfyUI workflow for the given settings: which graph runs and what is missing.
 * @returns {{ custom: boolean, check: object|null }}
 */
export function describeComfyWorkflow(workflowText) {
  const plan = comfyPlan(workflowText, false);
  return { custom: plan.custom, check: plan.check };
}

/**
 * Ask the usual local ports (data/visuals.js LOCAL_IMAGE_SERVERS) whether SwarmUI, ComfyUI or
 * Automatic1111 is running. Through the launcher proxy when ctx.proxyBase is set. Never throws.
 * @param {object} ctx
 * @param {{ signal?: AbortSignal, timeoutMs?: number, servers?: Array<{ providerId, baseUrl }> }} [opts]
 * @returns {Promise<Array<{ providerId: string, baseUrl: string, name: string }>>}
 */
export async function findLocalImageServers(ctx, { signal, timeoutMs = 2500, servers = LOCAL_IMAGE_SERVERS } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const checks = servers.map(async (srv) => {
    const timer = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
    const sig = signal && timer && AbortSignal.any ? AbortSignal.any([signal, timer]) : (timer || signal);
    const { env } = makeEnv(ctx, settings, srv.providerId, { signal: sig, baseUrl: srv.baseUrl, viaProxy: true, state: imageState(null) });
    const ok = await probeServer(env, srv.providerId);
    return ok ? { providerId: srv.providerId, baseUrl: srv.baseUrl, name: (IMAGE_PROVIDERS.find((p) => p.id === srv.providerId) || {}).name || srv.providerId } : null;
  });
  return (await Promise.all(checks)).filter(Boolean);
}

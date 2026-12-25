// Generated sound (docs/AUDIO.md). DOM-free.
//
// - Music: ACE-Step 1.5 through ComfyUI. The graph is built here in API format (the same nodes,
//   wiring and sampler values as the Comfy-Org templates), the variant is read from the server
//   (/object_info: nodes and model lists), the job runs through the ComfyUI client of the picture
//   engine (images-comfy.js runGraph, the launcher proxy, cancel of its own job) and the file comes
//   back as an asset. Short by default (30 s), instrumental unless lyrics are given.
// - Sound effects: AssetForge (`assetforge run audio-sfx`) launched by the Story Forge launcher
//   (POST /api/sound/sfx), else ComfyUI with Stable Audio Open when the server has it.
// - Prompts: tasks `audio.music` (a scene to ACE-Step tags, bpm, key) and `audio.sfx` (a cue to a
//   caption-style effect prompt), with rules when no model answers.
// - A cache per project (`project.sound`): an effect is made once per cue text, a theme once per
//   scene signature and prompt; the same cue never costs a second model call or a second render.
// - Every local GPU job waits in the context's queue (gpu-queue.js).

import {
  ACE_VARIANTS, ACE_VARIANT_ORDER, ACE_ENCODER_DEFAULTS, ACE_NODES, ACE_INSTRUMENTAL, ACE_KEY_ROOTS, ACE_TIME_SIGNATURES,
  MUSIC_FORMAT, MUSIC_LOOP_TAGS, MUSIC_MOODS, STABLE_AUDIO, SFX_FORMAT
} from '../data/sound.js';
import { runGraph, COMFY_DEFAULT_URL } from './images-comfy.js';
import { ImageError, send, getJson, readText, imageState, cachedList, baseOf, comfyApi, wasAborted, aborted, blobToDataUrl } from './images-net.js';
import { gpuQueue } from './gpu-queue.js';
import { soundSettings } from './sound-settings.js';
import { uid, nowIso, isAbortError } from './util.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const LIST_MS = 60000;
const bare = (id) => String(id).split(/[\\/]/).pop().toLowerCase();

// ---------- hashing and the per-project cache ----------

/** Stable 16-hex hash of a text (two FNV-style lanes). */
export function soundHash(text) {
  const s = String(text);
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ c) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Cache key of an effect: one per cue text and length (case, spacing and stretched letters ignored). */
export function sfxKey(cue, seconds) {
  const norm = str(cue).toLowerCase().replace(/\s+/g, ' ').replace(/[!?.]+$/g, '').replace(/(\p{L})\1{2,}/gu, '$1$1');
  return `sfx_${soundHash(`${norm}|${Number(seconds) || 0}`)}`;
}

/** Cache key of a theme: one per full music prompt (tags, lyrics, length, tempo, key, variant, loop). */
export function musicKey(p) {
  const o = isObj(p) ? p : {};
  return `music_${soundHash(JSON.stringify([str(o.tags).toLowerCase(), str(o.lyrics), Number(o.seconds) || 0, Number(o.bpm) || 0, str(o.key), str(o.timeSignature), str(o.variant), !!o.loop]))}`;
}

/**
 * The project's sound record, created on first use: `{ cues: { [key]: { assetId, kind, text, prompt,
 * seconds, createdAt } }, scenes: { [signature]: key } }`.
 */
export function soundStore(project) {
  if (!isObj(project.sound)) project.sound = {};
  if (!isObj(project.sound.cues)) project.sound.cues = {};
  if (!isObj(project.sound.scenes)) project.sound.scenes = {};
  return project.sound;
}

/** The cached entry for a key, or null. */
export function cachedCue(project, key) {
  const c = project && isObj(project.sound) && isObj(project.sound.cues) ? project.sound.cues[key] : null;
  return isObj(c) && typeof c.assetId === 'string' && c.assetId ? c : null;
}

/** Remember a made sound under its key; returns the stored entry. */
export function rememberCue(project, key, entry) {
  const store = soundStore(project);
  const e = { kind: '', text: '', prompt: '', seconds: 0, ...entry, createdAt: (entry && entry.createdAt) || nowIso() };
  store.cues[key] = e;
  return e;
}

/**
 * The cached sound for `key`, or make it once. Two calls for the same key while it is being made
 * share one job (`inflight`, a Map the caller keeps). `exists(assetId)` (optional) says whether a
 * cached asset is still stored; a missing one is made again. `make()` resolves `{ assetId, ...entry }`
 * or null (stopped, failed: nothing is cached).
 * @returns {Promise<{ assetId: string, cached: boolean, entry: object }|null>}
 */
export async function ensureCue(project, key, make, { inflight = null, exists = null } = {}) {
  const hit = cachedCue(project, key);
  if (hit && (!exists || await exists(hit.assetId))) return { assetId: hit.assetId, cached: true, entry: hit };
  if (inflight && inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    const made = await make();
    if (!made || !made.assetId) return null;
    const entry = rememberCue(project, key, made);
    return { assetId: made.assetId, cached: false, entry };
  })();
  if (inflight) {
    inflight.set(key, job);
    job.finally(() => inflight.delete(key)).catch(() => {});
  }
  return job;
}

/**
 * The scene a theme belongs to: place, mood, genre and the length and loop setting. A theme is
 * made again only when this changes (and no theme for the new signature is cached).
 */
export function sceneSignature({ locationId = '', ambience = '', genreId = '', seconds = 30, loop = false } = {}) {
  return `scene_${soundHash([locationId || '', ambience || '', genreId || '', Number(seconds) || 0, !!loop].join('|'))}`;
}

// ---------- values the encoder accepts ----------

/** "Am", "a minor", "F#", "B♭ maj" -> "A minor" / "F# major" / "Bb major"; null when unreadable. */
export function normKey(text, options = null) {
  const s = str(text).replace(/♯/g, '#').replace(/♭/g, 'b');
  const m = /^([A-Ga-g])\s*([#b]?)\s*(.*)$/.exec(s);
  if (!m) return null;
  const root = m[1].toUpperCase() + m[2];
  const rest = m[3].toLowerCase().trim();
  // After the root only a mode may follow ("banana" is not B major).
  if (rest && !/^(m|maj|major|min|minor|-|mi|ma)\.?(\s*(key|scale))?$/.test(rest)) return null;
  const minor = /^(m(?!aj)|min|minor|-)/.test(rest) && !/^ma/.test(rest);
  const enh = { 'E#': 'F', 'B#': 'C', Fb: 'E', Cb: 'B' };
  const r = enh[root] || root;
  if (!ACE_KEY_ROOTS.includes(r)) return null;
  const key = `${r} ${minor ? 'minor' : 'major'}`;
  if (Array.isArray(options) && options.length && !options.includes(key)) return null;
  return key;
}

/** 10 to 300; a number inside text ("about 120 bpm") is read; d when there is none. */
export function normBpm(v, d = 100) {
  const n = typeof v === 'number' ? v : Number((/\d+(?:\.\d+)?/.exec(String(v || '')) || [])[0]);
  return Number.isFinite(n) && n > 0 ? Math.min(300, Math.max(10, Math.round(n))) : d;
}

/** "4/4" -> '4', "3/4" -> '3', "6/8" -> '6', "2/4" -> '2'; '4' otherwise. */
export function normTimeSignature(v, options = ACE_TIME_SIGNATURES) {
  const m = /^\s*(\d+)/.exec(String(v ?? ''));
  const n = m ? m[1] : '';
  const list = Array.isArray(options) && options.length ? options : ACE_TIME_SIGNATURES;
  return list.includes(n) ? n : (list.includes('4') ? '4' : list[0]);
}

// ---------- ACE-Step 1.5 graph ----------

/**
 * The ACE-Step 1.5 graph in API format (node id -> { class_type, inputs }). Same nodes, wiring and
 * sampler values as the Comfy-Org templates for each variant.
 * @param {string} variant a key of ACE_VARIANTS
 * @param {{ tags: string, lyrics?: string, seconds?: number, bpm?: number, key?: string, timeSignature?: string,
 *   language?: string, seed?: number, steps?: number, cfg?: number, shift?: number, format?: 'mp3'|'opus'|'flac',
 *   quality?: string, prefix?: string, lm?: object, audioCodes?: boolean,
 *   files?: { checkpoint?: string, unet?: string, clip?: [string, string], vae?: string }, save?: 'advanced'|'mp3'|'plain' }} p
 *   files: the names as the server lists them (a subfolder may lead); save: which save node the server has
 * @returns {object}
 */
export function buildAceGraph(variant, p = {}) {
  const spec = ACE_VARIANTS[variant];
  if (!spec) throw new ImageError('failed', `Unknown ACE-Step variant "${variant}"`);
  const tags = str(p.tags);
  if (!tags) throw new ImageError('failed', 'Music needs a style description (tags)');
  const seconds = Number(p.seconds ?? 30);
  if (!(seconds >= 1 && seconds <= 600)) throw new ImageError('failed', 'Music length must be 1 to 600 seconds');
  const files = isObj(p.files) ? p.files : {};
  const fmt = p.format || MUSIC_FORMAT.format;
  const encoder = { ...ACE_ENCODER_DEFAULTS, ...(spec.topP !== undefined ? { top_p: spec.topP } : {}), ...(isObj(p.lm) ? p.lm : {}) };
  const g = {};
  let model;
  let clip;
  let vae;
  if (spec.loader === 'checkpoint') {
    g['1'] = { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: files.checkpoint || spec.checkpoint } };
    model = ['1', 0];
    clip = ['1', 1];
    vae = ['1', 2];
  } else {
    const c = Array.isArray(files.clip) ? files.clip : spec.clip;
    g['1'] = { class_type: 'UNETLoader', inputs: { unet_name: files.unet || spec.unet, weight_dtype: 'default' } };
    g['2'] = { class_type: 'DualCLIPLoader', inputs: { clip_name1: c[0], clip_name2: c[1], type: 'ace', device: 'default' } };
    g['3'] = { class_type: 'VAELoader', inputs: { vae_name: files.vae || spec.vae } };
    model = ['1', 0];
    clip = ['2', 0];
    vae = ['3', 0];
  }
  const seed = Math.max(0, Math.floor(Number(p.seed) || 0));
  g['10'] = { class_type: 'ModelSamplingAuraFlow', inputs: { model, shift: Number(p.shift ?? spec.shift) } };
  g['11'] = {
    class_type: 'TextEncodeAceStepAudio1.5',
    inputs: {
      clip, tags, lyrics: str(p.lyrics) || ACE_INSTRUMENTAL, seed, bpm: normBpm(p.bpm, 120), duration: seconds,
      timesignature: normTimeSignature(p.timeSignature ?? '4'), language: str(p.language) || 'en', keyscale: normKey(p.key) || 'C major',
      generate_audio_codes: p.audioCodes !== false, ...encoder
    }
  };
  g['12'] = { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['11', 0] } };
  g['13'] = { class_type: 'EmptyAceStep1.5LatentAudio', inputs: { seconds, batch_size: 1 } };
  g['14'] = {
    class_type: 'KSampler',
    inputs: {
      model: ['10', 0], positive: ['11', 0], negative: ['12', 0], latent_image: ['13', 0], seed,
      steps: Math.round(Number(p.steps ?? spec.steps)), cfg: Number(p.cfg ?? spec.cfg), sampler_name: 'euler', scheduler: 'simple', denoise: 1.0
    }
  };
  g['15'] = { class_type: 'VAEDecodeAudio', inputs: { samples: ['14', 0], vae } };
  const prefix = p.prefix || 'audio/storyforge';
  const save = p.save || 'advanced';
  if (save === 'mp3') {
    g['16'] = { class_type: 'SaveAudioMP3', inputs: { audio: ['15', 0], filename_prefix: prefix, quality: p.quality || MUSIC_FORMAT.quality } };
  } else if (save === 'plain') {
    g['16'] = { class_type: 'SaveAudio', inputs: { audio: ['15', 0], filename_prefix: prefix } };
  } else {
    const inputs = { audio: ['15', 0], filename_prefix: prefix, format: fmt };
    if (fmt === 'mp3') inputs['format.quality'] = p.quality || 'V0';
    else if (fmt === 'opus') inputs['format.quality'] = p.quality || '128k';
    g['16'] = { class_type: 'SaveAudioAdvanced', inputs };
  }
  return g;
}

// ---------- Stable Audio Open graph (sound effects through ComfyUI) ----------

/**
 * Stable Audio Open 1.0 in API format (built from the node definitions ComfyUI reports; the model
 * itself has not been run here).
 * @param {{ prompt: string, negative?: string, seconds?: number, seed?: number, checkpoint: string, textEncoder: string, prefix?: string }} p
 */
export function buildStableAudioGraph(p = {}) {
  const prompt = str(p.prompt);
  if (!prompt) throw new ImageError('failed', 'A sound effect needs a prompt');
  const seconds = Math.min(STABLE_AUDIO.maxSeconds, Math.max(1, Number(p.seconds) || 3));
  const seed = Math.max(0, Math.floor(Number(p.seed) || 0));
  return {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: p.checkpoint } },
    2: { class_type: 'CLIPLoader', inputs: { clip_name: p.textEncoder, type: 'stable_audio' } },
    3: { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: prompt } },
    4: { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: str(p.negative) } },
    5: { class_type: 'ConditioningStableAudio', inputs: { positive: ['3', 0], negative: ['4', 0], seconds_start: 0, seconds_total: seconds } },
    6: { class_type: 'EmptyLatentAudio', inputs: { seconds, batch_size: 1 } },
    7: { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['5', 0], negative: ['5', 1], latent_image: ['6', 0], seed, steps: STABLE_AUDIO.steps, cfg: STABLE_AUDIO.cfg, sampler_name: STABLE_AUDIO.sampler, scheduler: STABLE_AUDIO.scheduler, denoise: 1.0 } },
    8: { class_type: 'VAEDecodeAudio', inputs: { samples: ['7', 0], vae: ['1', 2] } },
    9: { class_type: 'SaveAudio', inputs: { audio: ['8', 0], filename_prefix: p.prefix || 'audio/storyforge-sfx' } }
  };
}

// ---------- the network: launcher and ComfyUI ----------

/** Base of the Story Forge launcher ('' = same origin), or null when the app runs without it. */
export function launcherBase(ctx) {
  if (ctx && typeof ctx.launcherBase === 'string') return ctx.launcherBase.replace(/\/+$/, '');
  const p = ctx && typeof ctx.proxyBase === 'string' ? ctx.proxyBase : null;
  return p === null ? null : p.replace(/\/api\/proxy\/?$/, '');
}

/** The network environment for ComfyUI audio jobs (launcher proxy first: it is a local server). */
export function audioEnv(ctx, baseUrl, extra = {}) {
  return {
    fetchImpl: (...a) => ((ctx && typeof ctx.fetchImpl === 'function') ? ctx.fetchImpl(...a) : globalThis.fetch(...a)),
    proxyBase: (ctx && ctx.proxyBase) || null, viaProxy: true, state: imageState(ctx), baseUrl, label: 'ComfyUI',
    pollMs: 1000, maxPolls: (ctx && ctx.audioMaxPolls) || 900, ...extra
  };
}

function comboOf(spec) {
  if (!Array.isArray(spec)) return [];
  if (Array.isArray(spec[0])) return spec[0].map(String);
  if (spec[0] === 'COMBO' && isObj(spec[1]) && Array.isArray(spec[1].options)) return spec[1].options.map((o) => String(isObj(o) ? o.key : o));
  if (isObj(spec[1]) && Array.isArray(spec[1].options)) return spec[1].options.map((o) => String(isObj(o) ? o.key : o));
  return [];
}

async function nodeInfo(env, base, cls) {
  try {
    const j = await getJson(env, `${comfyApi(base)}/object_info/${encodeURIComponent(cls)}`, 'ComfyUI');
    const n = j && j[cls];
    return n && n.input ? { ...(n.input.required || {}), ...(n.input.optional || {}) } : null;
  } catch (err) {
    if (wasAborted(env, err) || err.code === 'network') throw err;
    return null;
  }
}

/** The listed file whose name (without folder) is `want`, or ''. */
function listed(list, want) {
  return list.find((x) => x === want) || list.find((x) => bare(x) === want.toLowerCase()) || '';
}

/**
 * Can this ComfyUI make music with ACE-Step 1.5, and with which variant? Reads the nodes and the
 * model lists (/object_info). Never throws except when stopped or unreachable.
 * @param {object} env audioEnv
 * @param {{ variant?: string }} [opts] variant: 'auto' or a key of ACE_VARIANTS
 * @returns {Promise<{ ok: boolean, base: string, variant: string, files: object, ready: string[], save: string,
 *   keys: string[], timeSignatures: string[], languages: string[], reason: string }>}
 */
export async function detectAce(env, { variant = 'auto' } = {}) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const out = { ok: false, base, variant: '', files: {}, ready: [], save: '', keys: [], timeSignatures: [], languages: [], reason: '' };
  const infos = {};
  for (const n of ACE_NODES) infos[n] = await nodeInfo(env, base, n);
  const missing = ACE_NODES.filter((n) => !infos[n]);
  if (missing.length) {
    out.reason = `This ComfyUI has no ${missing.join(', ')} node${missing.length > 1 ? 's' : ''} (update ComfyUI: ACE-Step 1.5 needs a recent build).`;
    return out;
  }
  const enc = infos['TextEncodeAceStepAudio1.5'];
  out.keys = comboOf(enc.keyscale);
  out.timeSignatures = comboOf(enc.timesignature);
  out.languages = comboOf(enc.language);
  if (await nodeInfo(env, base, 'SaveAudioAdvanced')) out.save = 'advanced';
  else if (await nodeInfo(env, base, 'SaveAudioMP3')) out.save = 'mp3';
  else if (await nodeInfo(env, base, 'SaveAudio')) out.save = 'plain';
  else {
    out.reason = 'This ComfyUI has no node that saves audio (SaveAudio).';
    return out;
  }
  const ck = comboOf((await nodeInfo(env, base, 'CheckpointLoaderSimple') || {}).ckpt_name);
  const un = comboOf((await nodeInfo(env, base, 'UNETLoader') || {}).unet_name);
  const dual = await nodeInfo(env, base, 'DualCLIPLoader') || {};
  const cl = [...new Set([...comboOf(dual.clip_name1), ...comboOf(dual.clip_name2)])];
  const va = comboOf((await nodeInfo(env, base, 'VAELoader') || {}).vae_name);
  const filesOf = (id) => {
    const s = ACE_VARIANTS[id];
    if (s.loader === 'checkpoint') {
      const c = listed(ck, s.checkpoint);
      return c ? { checkpoint: c } : null;
    }
    const u = listed(un, s.unet);
    const c1 = listed(cl, s.clip[0]);
    const c2 = listed(cl, s.clip[1]);
    const v = listed(va, s.vae);
    return u && c1 && c2 && v ? { unet: u, clip: [c1, c2], vae: v } : null;
  };
  const found = {};
  for (const id of ACE_VARIANT_ORDER) {
    const f = filesOf(id);
    if (f) found[id] = f;
  }
  out.ready = Object.keys(found);
  if (!out.ready.length) {
    out.reason = 'This ComfyUI has the ACE-Step nodes but none of the ACE-Step 1.5 model files (the all-in-one checkpoint is ace_step_1.5_turbo_aio.safetensors in models/checkpoints).';
    return out;
  }
  out.variant = variant !== 'auto' && found[variant] ? variant : out.ready[0];
  out.files = found[out.variant];
  out.ok = true;
  if (variant !== 'auto' && !found[variant]) out.reason = `The ${variant} files are not on this server; using ${out.variant}.`;
  return out;
}

/**
 * Can this ComfyUI make sound effects with Stable Audio Open? Needs the nodes, a checkpoint whose
 * name says Stable Audio and a T5 base text encoder for CLIPLoader. Never throws except when stopped.
 */
export async function detectStableAudio(env) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const out = { ok: false, base, checkpoint: '', textEncoder: '', reason: '' };
  for (const n of STABLE_AUDIO.nodes) {
    if (!(await nodeInfo(env, base, n))) {
      out.reason = `This ComfyUI has no ${n} node.`;
      return out;
    }
  }
  const ck = comboOf((await nodeInfo(env, base, 'CheckpointLoaderSimple') || {}).ckpt_name);
  const clipLoader = await nodeInfo(env, base, 'CLIPLoader') || {};
  const te = comboOf(clipLoader.clip_name);
  const types = comboOf(clipLoader.type);
  out.checkpoint = ck.find((x) => STABLE_AUDIO.checkpoint.test(bare(x))) || '';
  out.textEncoder = te.find((x) => STABLE_AUDIO.textEncoder.test(bare(x))) || '';
  if (!out.checkpoint) out.reason = 'This ComfyUI has no Stable Audio checkpoint in models/checkpoints.';
  else if (!out.textEncoder) out.reason = 'This ComfyUI has no T5 base text encoder (t5_base) for Stable Audio.';
  else if (types.length && !types.includes('stable_audio')) out.reason = 'This ComfyUI\'s CLIPLoader has no stable_audio type.';
  else out.ok = true;
  return out;
}

/**
 * What the launcher found for sound: AssetForge (found and ready, its version) and the ComfyUI
 * servers that answer on the usual ports. Cached for a minute per context. Never throws except when
 * stopped; without the launcher `{ launcher: false }`.
 * @returns {Promise<{ launcher: boolean, assetforge: { found: boolean, ready: boolean, version: string, reason: string }, comfyui: Array<{ url: string, version: string }> }>}
 */
export async function soundStatus(ctx, { refresh = false, signal } = {}) {
  const lb = launcherBase(ctx);
  const none = { launcher: false, assetforge: { found: false, ready: false, version: '', reason: 'The launcher is not running (start StoryForge.cmd).' }, comfyui: [] };
  if (lb === null) return none;
  const env = audioEnv(ctx, '', { signal, viaProxy: false, proxyBase: null, label: 'the launcher' });
  try {
    return await cachedList(env.state, 'sound-status', LIST_MS, refresh, async () => {
      const j = await getJson(env, `${lb}/api/sound`, 'the launcher');
      const af = isObj(j && j.assetforge) ? j.assetforge : {};
      return {
        launcher: true,
        assetforge: { found: !!af.found, ready: !!af.ready, version: str(af.version), reason: str(af.reason) },
        comfyui: (Array.isArray(j && j.comfyui) ? j.comfyui : []).filter((c) => isObj(c) && c.url).map((c) => ({ url: String(c.url), version: str(c.version) }))
      };
    });
  } catch (err) {
    if (signal && signal.aborted) throw err;
    // A launcher from before 0.4 answers 404 here: it runs, but has no sound endpoints.
    return { ...none, launcher: !!err && err.code !== 'network', assetforge: { ...none.assetforge, reason: err && err.status === 404 ? 'This launcher has no sound endpoints (update Story Forge).' : ((err && err.message) || 'The launcher did not answer.') } };
  }
}

/** ComfyUI addresses to try for sound, in order: the one set for sound, the picture one, the found ones. */
async function comfyCandidates(ctx, { signal } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const s = soundSettings(settings);
  const list = [];
  const add = (u) => { const b = baseOf(u, ''); if (b && !list.includes(b)) list.push(b); };
  add(s.comfyUrl);
  const ip = settings.imageProviders && settings.imageProviders.comfyui;
  if (ip && ip.baseUrl && settings.roles && settings.roles.image && settings.roles.image.providerId === 'comfyui') add(ip.baseUrl);
  if (!s.comfyUrl) {
    const st = await soundStatus(ctx, { signal });
    for (const c of st.comfyui) add(c.url);
    if (ip && ip.baseUrl) add(ip.baseUrl);
  }
  return list;
}

/**
 * The ComfyUI that makes music and how (detectAce of the first candidate that can). Cached for a
 * minute per context. `{ ok: false, reason }` when none can.
 */
export async function findMusicServer(ctx, { refresh = false, signal } = {}) {
  const s = soundSettings(ctx && ctx.settings);
  const state = imageState(ctx);
  return cachedList(state, `music-server:${s.comfyUrl}:${s.musicVariant}`, LIST_MS, refresh, async () => {
    const reasons = [];
    for (const base of await comfyCandidates(ctx, { signal })) {
      try {
        const d = await detectAce(audioEnv(ctx, base, { signal }), { variant: s.musicVariant });
        if (d.ok) return d;
        reasons.push(`${base}: ${d.reason}`);
      } catch (err) {
        if (signal && signal.aborted) throw err;
        reasons.push(`${base}: ${(err && err.message) || 'no answer'}`);
      }
    }
    return { ok: false, base: '', variant: '', files: {}, ready: [], save: '', keys: [], timeSignatures: [], languages: [], reason: reasons.length ? reasons.join(' ') : 'No ComfyUI answered. Start ComfyUI or SwarmUI, or set the music server address in Settings > Interface > Sound.' };
  });
}

/** The ComfyUI that makes sound effects with Stable Audio Open, or `{ ok: false, reason }`. */
export async function findStableAudioServer(ctx, { refresh = false, signal } = {}) {
  const state = imageState(ctx);
  return cachedList(state, 'sfx-comfy', LIST_MS, refresh, async () => {
    const reasons = [];
    for (const base of await comfyCandidates(ctx, { signal })) {
      try {
        const d = await detectStableAudio(audioEnv(ctx, base, { signal }));
        if (d.ok) return d;
        reasons.push(d.reason);
      } catch (err) {
        if (signal && signal.aborted) throw err;
      }
    }
    return { ok: false, base: '', checkpoint: '', textEncoder: '', reason: reasons[0] || 'No ComfyUI with Stable Audio Open answered.' };
  });
}

/** Fix a data URL whose mime the server left out (application/octet-stream) from its first bytes. */
export function audioMimeFix(dataUrl, fallback = 'audio/mpeg') {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(String(dataUrl || ''));
  if (!m) return dataUrl;
  if (/^audio\//i.test(m[1]) || /^video\/(ogg|webm)/i.test(m[1])) return dataUrl;
  let head = '';
  try {
    head = m[2] ? atob(m[3].slice(0, 16)) : decodeURIComponent(m[3].slice(0, 12));
  } catch {
    head = '';
  }
  const code = (i) => head.charCodeAt(i);
  let mime = fallback;
  if (head.startsWith('ID3') || (code(0) === 0xff && (code(1) & 0xe0) === 0xe0)) mime = 'audio/mpeg';
  else if (head.startsWith('fLaC')) mime = 'audio/flac';
  else if (head.startsWith('OggS')) mime = 'audio/ogg';
  else if (head.startsWith('RIFF')) mime = 'audio/wav';
  return `data:${mime}${m[2] || ''},${m[3]}`;
}

const mimeOf = (dataUrl) => (/^data:([^;,]+)/.exec(String(dataUrl || '')) || [])[1] || '';

function audioError(err) {
  if (err instanceof ImageError && /Errno 22/.test(err.message) && /progress bar/.test(err.message)) {
    // Seen live: a ComfyUI left running after SwarmUI closed fails every sampler this way.
    return new ImageError(err.code, `${err.message.replace(/ This ComfyUI cannot write.*$/s, '')} This ComfyUI lost its console (SwarmUI closed but left its backend running), so no sampler can run on it. Start SwarmUI again, start ComfyUI from a terminal, or set another ComfyUI address in Settings > Interface > Sound.`, { status: err.status });
  }
  if (err instanceof ImageError && /picture/.test(err.message)) {
    return new ImageError(err.code, err.message.replace(/a picture|the picture|painting/g, 'the sound').replace(/SaveImage or PreviewImage/g, 'SaveAudio'), { status: err.status });
  }
  return err;
}

// ---------- making music ----------

/**
 * Make a theme with ACE-Step 1.5 and return it as an asset (not filed in the gallery). Waits its turn
 * in the GPU queue.
 * @param {object} ctx { settings, fetchImpl?, proxyBase?, launcherBase? }
 * @param {{ tags: string, lyrics?: string, seconds?: number, bpm?: number, key?: string, timeSignature?: string, language?: string,
 *   seed?: number, loop?: boolean, signal?: AbortSignal, onProgress?: Function, meta?: object, server?: object }} req
 *   server: a detectAce result to use (else findMusicServer)
 * @returns {Promise<object>} Asset { id, kind: 'asset', mime, dataUrl, prompt, provider: 'comfyui', model, seed, meta: { role: 'music', ... } }
 */
export async function generateMusic(ctx, req = {}) {
  const s = soundSettings(ctx && ctx.settings);
  const signal = req.signal;
  const server = req.server && req.server.ok ? req.server : await findMusicServer(ctx, { signal });
  if (!server.ok) throw new ImageError('none', `Music cannot be made: ${server.reason}`);
  const seconds = Math.min(600, Math.max(1, Number(req.seconds ?? s.musicSeconds) || s.musicSeconds));
  const loop = req.loop ?? s.musicLoop;
  let tags = str(req.tags);
  if (loop && !/seamless loop/i.test(tags)) tags = `${tags}, ${MUSIC_LOOP_TAGS}`;
  const key = normKey(req.key, server.keys) || normKey(req.key) || 'C major';
  const seed = Number.isFinite(Number(req.seed)) && req.seed !== null && req.seed !== '' ? Math.abs(Math.floor(Number(req.seed))) % 2147483647 : 1 + Math.floor(Date.now() % 2147483646);
  const p = {
    tags, lyrics: str(req.lyrics), seconds, bpm: normBpm(req.bpm, 100), key, timeSignature: normTimeSignature(req.timeSignature, server.timeSignatures),
    language: server.languages.length && !server.languages.includes(str(req.language) || 'en') ? 'en' : (str(req.language) || 'en'),
    seed, files: server.files, save: server.save
  };
  const graph = buildAceGraph(server.variant, p);
  const env = audioEnv(ctx, server.base, { signal, onProgress: req.onProgress });
  const started = Date.now();
  let out;
  try {
    out = await gpuQueue(ctx).run(() => runGraph(env, server.base, graph, seed, ['audio']), { signal, label: 'music' });
  } catch (err) {
    if (isAbortError(err) || (signal && signal.aborted)) throw aborted(err);
    throw audioError(err);
  }
  const dataUrl = audioMimeFix(out.dataUrl, server.save === 'plain' ? 'audio/flac' : MUSIC_FORMAT.mime);
  const extra = isObj(req.meta) ? req.meta : {};
  const meta = {
    ...extra, role: 'music', tags, lyrics: p.lyrics, seconds, bpm: p.bpm, key: p.key, timeSignature: p.timeSignature, variant: server.variant,
    seed, loop: !!loop, hash: musicKey({ ...p, variant: server.variant, loop }), took: Math.round((Date.now() - started) / 100) / 10
  };
  return { id: uid('ast_'), kind: 'asset', mime: mimeOf(dataUrl), dataUrl, width: 0, height: 0, prompt: tags, provider: 'comfyui', model: `ace-step-1.5-${server.variant}`, createdAt: nowIso(), seed, meta };
}

// ---------- making sound effects ----------

/** Text safe to hand to another program: no control characters, one line, at most 400 characters. */
export function cleanSfxPrompt(text) {
  return str(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').slice(0, 400).trim();
}

/**
 * Which route makes sound effects now: 'assetforge' (the launcher has it and it is ready), else
 * 'comfyui' (Stable Audio Open found), else '' with the reason.
 * @returns {Promise<{ route: ''|'assetforge'|'comfyui', reason: string, server?: object }>}
 */
export async function sfxRoute(ctx, { signal, refresh = false } = {}) {
  const want = soundSettings(ctx && ctx.settings).sfxRoute;
  const reasons = [];
  if (want !== 'comfyui') {
    const st = await soundStatus(ctx, { signal, refresh });
    if (st.assetforge.ready) return { route: 'assetforge', reason: '' };
    reasons.push(st.assetforge.found ? `AssetForge is installed but its sound-effect runtime is not ready (${st.assetforge.reason || 'run assetforge audio-setup sfx'}).` : (st.assetforge.reason || 'AssetForge was not found.'));
  }
  if (want !== 'assetforge') {
    const sa = await findStableAudioServer(ctx, { signal, refresh });
    if (sa.ok) return { route: 'comfyui', reason: '', server: sa };
    reasons.push(sa.reason);
  }
  return { route: '', reason: reasons.join(' ') };
}

async function sfxViaLauncher(ctx, { prompt, seconds, takes, seed, signal }) {
  const lb = launcherBase(ctx);
  if (lb === null) throw new ImageError('none', 'Sound effects through AssetForge need the launcher (StoryForge.cmd).');
  const env = audioEnv(ctx, '', { signal, viaProxy: false, proxyBase: null, label: 'the launcher' });
  const job = uid('sfx_').replace(/[^A-Za-z0-9_-]/g, '');
  const cancel = () => send(env, `${lb}/api/sound/cancel`, { method: 'POST', signal: null, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job }) }).catch(() => null);
  let res;
  try {
    res = await send(env, `${lb}/api/sound/sfx`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, seconds, takes, seed, job }) });
  } catch (err) {
    if (wasAborted(env, err)) {
      await cancel();
      throw aborted(err);
    }
    throw err;
  }
  if (!res.ok) {
    const text = await readText(res);
    let msg = text.slice(0, 300);
    try {
      const j = JSON.parse(text);
      msg = (j && j.error && j.error.message) || msg;
    } catch {
      // raw text
    }
    throw new ImageError(res.status === 503 ? 'none' : 'failed', `AssetForge could not make the sound: ${msg || `HTTP ${res.status}`}`, { status: res.status });
  }
  let blob;
  try {
    blob = await res.blob();
  } catch (err) {
    if (wasAborted(env, err)) {
      await cancel();
      throw aborted(err);
    }
    throw err;
  }
  return audioMimeFix(await blobToDataUrl(blob), SFX_FORMAT.mime);
}

/**
 * Make one short sound effect and return it as an asset. Route from `sfxRoute` (AssetForge first).
 * Waits its turn in the GPU queue.
 * @param {object} ctx
 * @param {{ prompt: string, seconds?: number, takes?: number, seed?: number, signal?: AbortSignal, meta?: object }} req
 * @returns {Promise<object>} Asset with meta.role 'sfx'
 */
export async function generateSfx(ctx, req = {}) {
  const s = soundSettings(ctx && ctx.settings);
  const signal = req.signal;
  const prompt = cleanSfxPrompt(req.prompt);
  if (!prompt) throw new ImageError('failed', 'A sound effect needs a prompt');
  const seconds = Math.min(30, Math.max(1, Number(req.seconds ?? s.sfxSeconds) || s.sfxSeconds));
  const takes = Math.min(4, Math.max(1, Math.round(Number(req.takes ?? s.sfxTakes) || 1)));
  const seed = Number.isFinite(Number(req.seed)) && req.seed !== null && req.seed !== '' ? Math.abs(Math.floor(Number(req.seed))) % 2147483647 : 0;
  const r = await sfxRoute(ctx, { signal });
  if (!r.route) throw new ImageError('none', `Sound effects cannot be made: ${r.reason}`);
  const started = Date.now();
  let dataUrl;
  try {
    dataUrl = await gpuQueue(ctx).run(async () => {
      if (r.route === 'assetforge') return sfxViaLauncher(ctx, { prompt, seconds, takes, seed, signal });
      const graph = buildStableAudioGraph({ prompt, seconds, seed: seed || 1 + Math.floor(Date.now() % 2147483646), checkpoint: r.server.checkpoint, textEncoder: r.server.textEncoder });
      const out = await runGraph(audioEnv(ctx, r.server.base, { signal }), r.server.base, graph, seed, ['audio']);
      return audioMimeFix(out.dataUrl, 'audio/flac');
    }, { signal, label: 'sound effect' });
  } catch (err) {
    if (isAbortError(err) || (signal && signal.aborted)) throw aborted(err);
    throw audioError(err);
  }
  const extra = isObj(req.meta) ? req.meta : {};
  const meta = { ...extra, role: 'sfx', route: r.route, seconds, takes, seed, took: Math.round((Date.now() - started) / 100) / 10 };
  return {
    id: uid('ast_'), kind: 'asset', mime: mimeOf(dataUrl), dataUrl, width: 0, height: 0, prompt, provider: r.route,
    model: r.route === 'assetforge' ? 'moss-soundeffect-v2' : 'stable-audio-open-1.0', createdAt: nowIso(), seed, meta
  };
}

// ---------- prompts ----------

/**
 * Tags, tempo and key for a scene's theme: the `audio.music` task, else the rule table (MUSIC_MOODS)
 * when no model answers. Stops are rethrown.
 * @param {object} ctx
 * @param {object} project
 * @param {{ scene?: string, place?: string, mood?: string, ambience?: string, seconds?: number, signal?: AbortSignal }} opts
 * @returns {Promise<{ tags: string, bpm: number, key: string, timeSignature: string, source: 'model'|'rules', error?: string }>}
 */
export async function musicPrompt(ctx, project, { scene = '', place = '', mood = '', ambience = '', seconds = 30, signal } = {}) {
  const rule = MUSIC_MOODS[ambience] || MUSIC_MOODS.dust;
  const fallback = (error) => ({ tags: `${rule.tags}, instrumental, cinematic score`, bpm: rule.bpm, key: rule.key, timeSignature: '4', source: 'rules', ...(error ? { error } : {}) });
  if (!ctx || typeof ctx.run !== 'function') return fallback();
  try {
    const res = await ctx.run('audio.music', { project, signal, vars: { scene: str(scene).slice(0, 1500) || '(the scene has not started yet)', place: str(place) || '(no set place)', mood: str(mood) || ambience || 'neutral', seconds: String(seconds) } });
    const v = (res && res.value) || {};
    const tags = str(v.tags);
    if (!tags) return fallback('The model returned no tags');
    return { tags, bpm: normBpm(v.bpm, rule.bpm), key: normKey(v.key) || rule.key, timeSignature: normTimeSignature(v.timeSignature), source: 'model' };
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw err;
    return fallback((err && err.message) || 'audio.music failed');
  }
}

/**
 * A caption-style prompt for one sound cue: the `audio.sfx` task, else a rule. Stops are rethrown.
 * @param {object} ctx
 * @param {object} project
 * @param {{ cue?: string, context?: string, place?: string, loud?: boolean, seconds?: number, signal?: AbortSignal }} opts
 *   cue '' = pick the sound this moment needs (the "Sound for this" action on a message without cues)
 * @returns {Promise<{ prompt: string, seconds: number, cue: string, source: 'model'|'rules', error?: string }>}
 */
export async function sfxPrompt(ctx, project, { cue = '', context = '', place = '', loud, seconds = 3, signal } = {}) {
  const c = str(cue);
  const ctxText = str(context).slice(0, 800);
  const fallback = (error) => {
    const isLoud = loud ?? (/[A-Z]/.test(c) && !/[a-z]/.test(c));
    const what = c ? `${isLoud ? 'a loud, sharp' : 'a soft'} ${c.toLowerCase()} sound` : `the sound of: ${ctxText.slice(0, 160) || 'a quiet room'}`;
    return { prompt: cleanSfxPrompt(`${what}${place ? `, in ${place}` : ''}, close and clear, ${seconds} seconds`), seconds, cue: c, source: 'rules', ...(error ? { error } : {}) };
  };
  if (!ctx || typeof ctx.run !== 'function') return fallback();
  try {
    const res = await ctx.run('audio.sfx', { project, signal, vars: { cue: c || '(none named: choose the one sound this moment needs most)', context: ctxText || '(no text)', place: str(place) || '(no set place)', seconds: String(seconds) } });
    const v = (res && res.value) || {};
    const prompt = cleanSfxPrompt(v.prompt);
    if (!prompt) return fallback('The model returned no prompt');
    const n = Number(v.seconds);
    return { prompt, seconds: Number.isFinite(n) && n > 0 ? Math.min(seconds, Math.max(1, Math.round(n))) : seconds, cue: c || str(v.cue), source: 'model' };
  } catch (err) {
    if ((signal && signal.aborted) || isAbortError(err)) throw err;
    return fallback((err && err.message) || 'audio.sfx failed');
  }
}

// ---------- cached sound for a scene and a cue ----------

/**
 * The theme of a scene: cached by scene signature (place, mood, genre, length, loop) and by prompt
 * hash. A known scene costs nothing (no model call, no render); a new one asks `audio.music` for the
 * prompt, then renders only when no theme with that exact prompt exists. Concurrent calls for one
 * scene share one job (`inflight`).
 * @param {object} ctx
 * @param {object} project
 * @param {{ locationId?: string, ambience?: string, genreId?: string, scene?: string, place?: string, mood?: string,
 *   signal?: AbortSignal, save: (asset: object) => string|Promise<string>, exists?: (id: string) => Promise<boolean>, inflight?: Map }} opts
 * @returns {Promise<{ assetId: string, cached: boolean, sig: string, key: string, entry: object }|null>}
 */
export async function ensureSceneMusic(ctx, project, { locationId = '', ambience = '', genreId = '', scene = '', place = '', mood = '', signal, save, exists = null, inflight = null } = {}) {
  const s = soundSettings(ctx && ctx.settings);
  const sig = sceneSignature({ locationId, ambience, genreId, seconds: s.musicSeconds, loop: s.musicLoop });
  const store = soundStore(project);
  const known = store.scenes[sig];
  const hit = known ? cachedCue(project, known) : null;
  if (hit && (!exists || await exists(hit.assetId))) return { assetId: hit.assetId, cached: true, sig, key: known, entry: hit };
  if (inflight && inflight.has(sig)) return inflight.get(sig);
  const job = (async () => {
    // The server first: without one, no model call is spent on a prompt nobody can render.
    const server = await findMusicServer(ctx, { signal });
    if (!server.ok) throw new ImageError('none', `Music cannot be made: ${server.reason}`);
    const p = await musicPrompt(ctx, project, { scene, place, mood, ambience, seconds: s.musicSeconds, signal });
    const key = musicKey({ ...p, seconds: s.musicSeconds, variant: server.variant, loop: s.musicLoop });
    const r = await ensureCue(project, key, async () => {
      const asset = await generateMusic(ctx, { tags: p.tags, bpm: p.bpm, key: p.key, timeSignature: p.timeSignature, seconds: s.musicSeconds, loop: s.musicLoop, signal, server, meta: { scene: sig } });
      const assetId = await save(asset);
      return assetId ? { assetId, kind: 'music', text: sig, prompt: asset.prompt, seconds: s.musicSeconds, source: p.source } : null;
    }, { exists });
    if (!r) return null;
    store.scenes[sig] = key;
    return { ...r, sig, key };
  })();
  if (inflight) {
    inflight.set(sig, job);
    job.finally(() => inflight.delete(sig)).catch(() => {});
  }
  return job;
}

/**
 * The effect for one cue: made once per cue text and length, then always the cached file. The cache
 * is read before any model call. `cue` '' (the "Sound for this" action on a message without cues)
 * keys on the text instead.
 * @param {object} ctx
 * @param {object} project
 * @param {{ cue?: string, context?: string, place?: string, loud?: boolean, seconds?: number, signal?: AbortSignal,
 *   save: (asset: object) => string|Promise<string>, exists?: (id: string) => Promise<boolean>, inflight?: Map }} opts
 * @returns {Promise<{ assetId: string, cached: boolean, entry: object, key: string }|null>}
 */
export async function ensureCueSound(ctx, project, { cue = '', context = '', place = '', loud, seconds, signal, save, exists = null, inflight = null } = {}) {
  const s = soundSettings(ctx && ctx.settings);
  const secs = Number(seconds) > 0 ? Number(seconds) : s.sfxSeconds;
  const key = sfxKey(str(cue) || `text:${soundHash(str(context))}`, secs);
  const r = await ensureCue(project, key, async () => {
    // The route first: without one, no model call is spent on a prompt nobody can render.
    const route = await sfxRoute(ctx, { signal });
    if (!route.route) throw new ImageError('none', `Sound effects cannot be made: ${route.reason}`);
    const p = await sfxPrompt(ctx, project, { cue, context, place, loud, seconds: secs, signal });
    const asset = await generateSfx(ctx, { prompt: p.prompt, seconds: p.seconds, signal, meta: { cue: str(cue) } });
    const assetId = await save(asset);
    return assetId ? { assetId, kind: 'sfx', text: str(cue), prompt: p.prompt, seconds: p.seconds, source: p.source } : null;
  }, { inflight, exists });
  return r ? { ...r, key } : null;
}

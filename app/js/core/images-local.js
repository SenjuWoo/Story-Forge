// Local image servers driven through their own HTTP APIs: SwarmUI and Automatic1111 / Forge.
// Each runner takes (env, req) and resolves { dataUrl, model, init, seed? }. Cancelling interrupts the
// job on the server, not only the request. DOM-free.

import { sleep } from './util.js';
import {
  ImageError, send, sendQuiet, ensureOk, readJson, getJson, postJson, fetchImageData, b64ToDataUrl,
  wasAborted, aborted, whilePolling, cachedList, baseOf, familyText
} from './images-net.js';

const LIST_MS = 60000;

// ---------- SwarmUI ----------

export const SWARM_DEFAULT_URL = 'http://127.0.0.1:7801';

async function swarmSession(env, base, fresh = false) {
  const sessions = env.state.sessions;
  if (!fresh && sessions.has(base)) return sessions.get(base);
  const s = await postJson(env, `${base}/API/GetNewSession`, {}, 'SwarmUI');
  if (!s || !s.session_id) throw new ImageError('failed', `SwarmUI gave no session${s && s.error ? `: ${s.error}` : ''}`);
  sessions.set(base, s.session_id);
  return s.session_id;
}

/** One SwarmUI API call with the cached session; a session the server forgot is renewed once. */
async function swarmCall(env, base, route, body) {
  let sid = await swarmSession(env, base);
  let r = await postJson(env, `${base}/API/${route}`, { session_id: sid, ...body }, 'SwarmUI');
  if (r && r.error_id === 'invalid_session_id') {
    sid = await swarmSession(env, base, true);
    r = await postJson(env, `${base}/API/${route}`, { session_id: sid, ...body }, 'SwarmUI');
  }
  if (r && r.error) throw new ImageError('failed', `SwarmUI: ${r.error}`);
  return { r: r || {}, sid };
}

/**
 * SwarmUI checkpoints, shallowest folder first, then by name (the order its own tools use).
 * @returns {Promise<Array<{ id, name, hint, loaded, family }>>}
 */
export async function swarmModels(env, { refresh = false } = {}) {
  const base = baseOf(env.baseUrl, SWARM_DEFAULT_URL);
  return cachedList(env.state, `swarmui:${base}`, LIST_MS, refresh, async () => {
    const { r } = await swarmCall(env, base, 'ListModels', { path: '', depth: 10, subtype: 'Stable-Diffusion', sortBy: 'Name', allowRemote: true });
    const files = Array.isArray(r.files) ? r.files : [];
    return files
      .filter((f) => f && f.name)
      .map((f) => ({
        id: String(f.name), name: String(f.title || f.name), hint: [f.architecture || f.compat_class || '', f.loaded ? 'loaded' : ''].filter(Boolean).join(', '),
        loaded: !!f.loaded, family: familyText(f.name, f.architecture, f.compat_class, f.class), arch: [f.architecture, f.compat_class, f.class].filter(Boolean).join(' ')
      }))
      .sort((a, b) => a.id.split('/').length - b.id.split('/').length || a.id.localeCompare(b.id));
  });
}

/**
 * The model to use when none is set: of the models that fit the profile family (any model when
 * none fits or no family is given), the one already loaded, else the first.
 * @param {Array<{ id, loaded, family }>} list
 * @param {string[]} [family]
 */
export function pickModel(list, family = []) {
  const all = Array.isArray(list) ? list : [];
  if (!all.length) return '';
  const keys = (family || []).map((k) => familyText(k)).filter(Boolean);
  const fits = keys.length ? all.filter((m) => keys.some((k) => String(m.family || familyText(m.id)).includes(k))) : [];
  const pool = fits.length ? fits : all;
  return (pool.find((m) => m.loaded) || pool[0]).id;
}

function swarmViewUrl(base, path) {
  const p = String(path).replace(/^\/+/, '');
  const rel = /^View\//i.test(p) ? p : `View/${p}`;
  return `${base}/${rel.split('/').map((seg) => encodeURIComponent(seg)).join('/')}`;
}

/** Stop this app's render on the server and wait (briefly) until its session is idle. */
async function swarmStop(env, base) {
  // Stop the render on the server too; scoped to this app's session.
  const sid = env.state.sessions.get(base);
  if (sid) {
    const json = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
    await sendQuiet(env, `${base}/API/InterruptAll`, { ...json, body: JSON.stringify({ session_id: sid, other_sessions: false }) });
    // Wait (briefly) until this session has nothing running, so the caller sees a settled server.
    for (let i = 0; i < 20; i++) {
      const res = await sendQuiet(env, `${base}/API/GetCurrentStatus`, { ...json, body: JSON.stringify({ session_id: sid }) });
      let st = null;
      try {
        st = res && res.ok ? (await res.json()).status : null;
      } catch {
        st = null;
      }
      if (!st || (!st.live_gens && !st.waiting_gens)) break;
      await sleep(250);
    }
  }
}

/** SwarmUI text to image and image to image (`initimage` + `initimagecreativity`). */
export async function swarmui(env, req) {
  const base = baseOf(env.baseUrl, SWARM_DEFAULT_URL);
  let model = env.model;
  if (!model) {
    const list = await swarmModels(env);
    model = pickModel(list, req.family);
    if (!model) throw new ImageError('failed', 'SwarmUI lists no models. Put a checkpoint in its Models/Stable-Diffusion folder (or let SwarmUI download one), then refresh the list in Settings.');
  }
  const body = {
    images: 1, prompt: req.prompt, negativeprompt: req.negative || '', width: req.width, height: req.height, model, seed: req.seed,
    steps: req.steps ?? undefined, cfgscale: req.cfg ?? undefined, sampler: req.sampler || undefined, scheduler: req.scheduler || undefined,
    sigmashift: req.shift ?? undefined, fluxguidancescale: req.guidance ?? undefined
  };
  if (req.init) {
    body.initimage = req.init.dataUrl;
    body.initimagecreativity = req.init.strength;
  }
  let cutout = !!req.cutout;
  if (cutout) body.removebackground = true;
  if (typeof env.onProgress === 'function') env.onProgress({ processing: 1, queue: 0, wait: 0, done: false });
  let out;
  try {
    out = await swarmCall(env, base, 'GenerateText2Image', body);
  } catch (err) {
    if (wasAborted(env, err)) {
      await swarmStop(env, base);
      throw aborted(err);
    }
    // A SwarmUI without the background-removal extension refuses the option: paint without it.
    if (!body.removebackground || !/remove ?background|removebackground|background removal/i.test(String(err && err.message))) throw err;
    delete body.removebackground;
    cutout = false;
    try {
      out = await swarmCall(env, base, 'GenerateText2Image', body);
    } catch (again) {
      if (wasAborted(env, again)) {
        await swarmStop(env, base);
        throw aborted(again);
      }
      throw again;
    }
  }
  const path = Array.isArray(out.r.images) ? out.r.images[0] : null;
  if (!path) throw new ImageError('failed', 'SwarmUI returned no image');
  const dataUrl = /^data:/.test(path) ? path : await fetchImageData(env, /^https?:/i.test(path) ? path : swarmViewUrl(base, path), 'SwarmUI');
  return { dataUrl, model, init: !!req.init, cutout };
}

// ---------- Automatic1111 / Forge ----------

export const A1111_DEFAULT_URL = 'http://127.0.0.1:7860';

/** Automatic1111 checkpoints from /sdapi/v1/sd-models. */
export async function a1111Models(env, { refresh = false } = {}) {
  const base = baseOf(env.baseUrl, A1111_DEFAULT_URL);
  return cachedList(env.state, `a1111:${base}`, LIST_MS, refresh, async () => {
    const list = await getJson(env, `${base}/sdapi/v1/sd-models`, 'Automatic1111');
    return (Array.isArray(list) ? list : []).filter((m) => m && (m.title || m.model_name)).map((m) => ({
      id: String(m.title || m.model_name), name: String(m.model_name || m.title), hint: '', loaded: false, family: familyText(m.title, m.model_name)
    }));
  });
}

/** Sampler and scheduler names Automatic1111 offers. */
export async function a1111Samplers(env) {
  const base = baseOf(env.baseUrl, A1111_DEFAULT_URL);
  const names = (list, key) => (Array.isArray(list) ? list : []).map((x) => String((x && (x[key] || x.name)) || x)).filter(Boolean);
  const samplers = names(await getJson(env, `${base}/sdapi/v1/samplers`, 'Automatic1111'), 'name');
  let schedulers = [];
  try {
    schedulers = names(await getJson(env, `${base}/sdapi/v1/schedulers`, 'Automatic1111'), 'label');
  } catch (err) {
    if (wasAborted(env, err)) throw err; // older WebUIs have no scheduler list
  }
  return { samplers, schedulers };
}

/** Automatic1111 txt2img / img2img with model override, steps, CFG, sampler and scheduler. */
export async function a1111(env, req) {
  const base = baseOf(env.baseUrl, A1111_DEFAULT_URL);
  const body = {
    prompt: req.prompt, negative_prompt: req.negative || '', width: req.width, height: req.height, steps: req.steps ?? 24, seed: req.seed,
    cfg_scale: req.cfg ?? undefined, sampler_name: req.sampler || undefined, scheduler: req.scheduler || undefined,
    override_settings: env.model ? { sd_model_checkpoint: env.model } : undefined
  };
  let route = 'txt2img';
  if (req.init) {
    route = 'img2img';
    body.init_images = [req.init.dataUrl];
    body.denoising_strength = req.init.strength;
  }
  const request = send(env, `${base}/sdapi/v1/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let res;
  try {
    res = typeof env.onProgress === 'function'
      ? await whilePolling(request, async () => {
        const p = await getJson(env, `${base}/sdapi/v1/progress?skip_current_image=true`, 'Automatic1111');
        env.onProgress({ processing: 1, queue: 0, wait: Number(p && p.eta_relative) || 0, progress: Number(p && p.progress) || 0, done: false });
      }, Math.max(500, Math.min(env.pollMs || 1000, 2000)), env.signal)
      : await request;
  } catch (err) {
    if (wasAborted(env, err)) {
      await sendQuiet(env, `${base}/sdapi/v1/interrupt`, { method: 'POST' });
      throw aborted(err);
    }
    throw err;
  }
  const j = await readJson(await ensureOk(res, 'Automatic1111'), 'Automatic1111');
  const img = j && Array.isArray(j.images) ? j.images[0] : null;
  if (!img) throw new ImageError('failed', 'Automatic1111 returned no image');
  let info = {};
  try {
    info = typeof j.info === 'string' ? JSON.parse(j.info) : (j.info || {});
  } catch {
    info = {};
  }
  return { dataUrl: b64ToDataUrl(img, 'image/png'), model: env.model || info.sd_model_name || '', init: !!req.init, seed: Number.isFinite(Number(info.seed)) ? Number(info.seed) : undefined };
}

// ---------- probes ----------

/**
 * Does a local server of this kind answer at baseUrl? Resolves true/false, never throws.
 * @param {object} env
 * @param {'swarmui'|'a1111'|'comfyui'} providerId
 */
export async function probeServer(env, providerId) {
  const base = baseOf(env.baseUrl);
  try {
    if (providerId === 'swarmui') {
      const r = await postJson(env, `${base}/API/GetNewSession`, {}, 'SwarmUI');
      return !!(r && r.session_id);
    }
    if (providerId === 'a1111') {
      return Array.isArray(await getJson(env, `${base}/sdapi/v1/sd-models`, 'Automatic1111'));
    }
    if (providerId === 'comfyui') {
      const r = await getJson(env, `${base}/system_stats`, 'ComfyUI');
      return !!(r && r.system);
    }
  } catch {
    return false;
  }
  return false;
}

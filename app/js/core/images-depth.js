// Sharper depth (0.3.0): when the picture server is a ComfyUI with a depth preprocessor node
// (data/visuals.js DEPTH_NODES), ask it once for a depth map of a picture and keep it as a linked
// asset (`project.assetLinks[baseId].depth`); the living image then uses it instead of its own
// estimate. Absent when no such node is installed. DOM-free; docs/LIVING.md "Sharper depth".

import { DEPTH_NODES } from '../data/visuals.js';
import { getJson, baseOf, comfyApi, wasAborted } from './images-net.js';
import { upload, runGraph, COMFY_DEFAULT_URL } from './images-comfy.js';
import { imageEnv } from './images-providers.js';
import { uid, nowIso } from './util.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The first known depth node a ComfyUI offers, from its object_info answers (`{ [cls]: info }`,
 * as /object_info or several /object_info/<cls> merged). The node's other required inputs take
 * the value DEPTH_NODES sets, else the server's default, else the first choice of a list.
 * @param {object} objectInfo
 * @param {Array<{ cls: string, name: string, inputs?: object, verified?: boolean }>} [nodes]
 * @returns {{ cls: string, name: string, inputs: object, verified: boolean }|null}
 */
export function detectDepthNode(objectInfo, nodes = DEPTH_NODES) {
  if (!isObj(objectInfo)) return null;
  for (const n of nodes) {
    const info = objectInfo[n.cls];
    if (!isObj(info) || !isObj(info.input)) continue;
    const req = isObj(info.input.required) ? info.input.required : {};
    if (!('image' in req)) continue;
    const inputs = {};
    let ok = true;
    for (const [key, spec] of Object.entries(req)) {
      if (key === 'image') continue;
      if (n.inputs && key in n.inputs) { inputs[key] = n.inputs[key]; continue; }
      const choices = Array.isArray(spec) && Array.isArray(spec[0]) ? spec[0]
        : Array.isArray(spec) && spec[0] === 'COMBO' && isObj(spec[1]) && Array.isArray(spec[1].options) ? spec[1].options : null;
      const def = Array.isArray(spec) && isObj(spec[1]) && 'default' in spec[1] ? spec[1].default : undefined;
      if (def !== undefined) inputs[key] = def;
      else if (choices && choices.length) inputs[key] = choices[0];
      else { ok = false; break; } // a required input we cannot fill (a model loader link): skip this node
    }
    if (!ok) continue;
    // Keep the resolution the node allows.
    if ('resolution' in inputs && Array.isArray(req.resolution) && isObj(req.resolution[1])) {
      const { min, max } = req.resolution[1];
      if (Number.isFinite(min)) inputs.resolution = Math.max(min, inputs.resolution);
      if (Number.isFinite(max)) inputs.resolution = Math.min(max, inputs.resolution);
    }
    return { cls: n.cls, name: n.name, inputs, verified: !!n.verified };
  }
  return null;
}

/**
 * API-format graph: LoadImage -> depth node -> SaveImage.
 * @param {{ cls: string, inputs: object }} node from detectDepthNode
 * @param {string} imageName the uploaded picture's name on the server
 */
export function depthGraph(node, imageName) {
  return {
    1: { class_type: 'LoadImage', inputs: { image: imageName } },
    2: { class_type: node.cls, inputs: { ...node.inputs, image: ['1', 0] } },
    3: { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: 'storyforge-depth' } }
  };
}

const supportCache = new Map(); // baseUrl -> { at, node }
const SUPPORT_MS = 60000;

/**
 * Can the picture server make depth maps? Only a ComfyUI with a known depth node can. Asks
 * /object_info/<cls> for each known node (read-only) and remembers the answer for a minute.
 * @param {object} ctx app context { settings, fetchImpl?, proxyBase? }
 * @param {{ signal?: AbortSignal, refresh?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean, node: object|null, reason: string }>}
 */
export async function depthSupport(ctx, { signal, refresh = false } = {}) {
  const settings = (ctx && ctx.settings) || {};
  const providerId = (settings.roles && settings.roles.image && settings.roles.image.providerId) || '';
  if (providerId !== 'comfyui') return { ok: false, node: null, reason: 'Only a ComfyUI picture server can make depth maps.' };
  const env = imageEnv(ctx, 'comfyui', { signal });
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const hit = supportCache.get(base);
  if (hit && !refresh && Date.now() - hit.at < SUPPORT_MS) return hit.result;
  const info = {};
  for (const n of DEPTH_NODES) {
    try {
      const j = await getJson(env, `${comfyApi(base)}/object_info/${encodeURIComponent(n.cls)}`, 'ComfyUI');
      if (isObj(j) && isObj(j[n.cls])) { info[n.cls] = j[n.cls]; break; }
    } catch (err) {
      if (wasAborted(env, err)) throw err;
      if (err && err.code === 'network') {
        const result = { ok: false, node: null, reason: 'ComfyUI did not answer.' };
        supportCache.set(base, { at: Date.now(), result });
        return result;
      }
    }
  }
  const node = detectDepthNode(info);
  const result = node ? { ok: true, node, reason: '' } : { ok: false, node: null, reason: 'This ComfyUI has no depth node (comfyui_controlnet_aux adds them).' };
  supportCache.set(base, { at: Date.now(), result });
  return result;
}

/**
 * Ask ComfyUI for a depth map of a picture. Resolves an asset (`meta.role = 'depth'`) to store.
 * @param {object} ctx
 * @param {{ dataUrl: string, of?: string, node?: object, signal?: AbortSignal, onProgress?: Function }} req
 */
export async function makeDepthMap(ctx, { dataUrl, of = null, node = null, signal, onProgress } = {}) {
  const sup = node ? { ok: true, node } : await depthSupport(ctx, { signal });
  if (!sup.ok) throw new Error(sup.reason || 'No depth node');
  const env = imageEnv(ctx, 'comfyui', { signal, onProgress, pollMs: 700 });
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const name = await upload(env, base, dataUrl);
  const { dataUrl: out } = await runGraph(env, base, depthGraph(sup.node, name), Date.now() % 100000);
  const mime = (/^data:([^;,]+)/.exec(out) || [])[1] || 'image/png';
  return {
    id: uid('ast_'), kind: 'asset', mime, dataUrl: out, prompt: '', provider: 'comfyui', createdAt: nowIso(),
    meta: { role: 'depth', of, node: sup.node.cls }
  };
}

/** Forget the remembered answers (tests). */
export function resetDepthSupport() {
  supportCache.clear();
}

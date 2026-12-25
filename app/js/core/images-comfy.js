// Direct ComfyUI: built-in checkpoint graphs (data/visuals.js COMFY_WORKFLOWS) or a user workflow in
// API format with %placeholders%. Under /api it queues through /prompt, follows /history/<id>, fetches
// through /view, uploads the starting picture through /upload/image and cancels only its own job. DOM-free.

import { sleep } from './util.js';
import { COMFY_WORKFLOWS, COMFY_DEFAULTS } from '../data/visuals.js';
import {
  ImageError, send, ensureOk, readJson, readText, getJson, fetchImageData, dataUrlToBytes, dataUrlMime, sniffMime,
  wasAborted, aborted, cachedList, baseOf, comfyApi, familyText
} from './images-net.js';
import { pickModel } from './images-local.js';

export const COMFY_DEFAULT_URL = 'http://127.0.0.1:8188';
const LIST_MS = 60000;

/** Placeholders a workflow may use. Numeric ones become numbers when they fill a whole string. */
// start_step = the first step of an image-to-image pass for samplers that take steps instead of a
// denoise (KSamplerAdvanced, SwarmKSampler): steps - round(steps * denoise); 0 for a new picture.
// loras = the characters' LoRAs as `<lora:name:weight>` text, for nodes that read that syntax.
export const COMFY_PLACEHOLDERS = Object.freeze(['prompt', 'negative', 'seed', 'width', 'height', 'steps', 'cfg', 'sampler', 'scheduler', 'model', 'image', 'denoise', 'start_step', 'shift', 'guidance', 'loras']);
const NUMERIC = new Set(['seed', 'width', 'height', 'steps', 'cfg', 'denoise', 'start_step', 'shift', 'guidance']);
const OUTPUT_NODE = /^(SaveImage|PreviewImage)$|Save.*Image|Image.*Save|SaveAnimated|SaveVideo|SaveWEBM|VideoCombine/i;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function walkStrings(value, fn) {
  if (typeof value === 'string') fn(value);
  else if (Array.isArray(value)) value.forEach((v) => walkStrings(v, fn));
  else if (isObj(value)) Object.values(value).forEach((v) => walkStrings(v, fn));
}

/**
 * Check a ComfyUI workflow before it is used. Accepts the JSON text or an object (API format, or a
 * `/prompt` body with a `prompt` key). Explains what is missing in plain words.
 * @param {string|object} input
 * @returns {{ ok: boolean, graph: object|null, errors: string[], warnings: string[], placeholders: string[], canImg2img: boolean, nodes: number }}
 */
export function validateWorkflow(input) {
  const out = { ok: false, graph: null, errors: [], warnings: [], placeholders: [], canImg2img: false, nodes: 0 };
  let obj = input;
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) {
      out.errors.push('The workflow box is empty.');
      return out;
    }
    try {
      obj = JSON.parse(text);
    } catch (err) {
      out.errors.push(`This is not valid JSON (${err.message}).`);
      return out;
    }
  }
  if (!isObj(obj)) {
    out.errors.push('A workflow is a JSON object of nodes.');
    return out;
  }
  if (Array.isArray(obj.nodes) && Array.isArray(obj.links)) {
    out.errors.push('This is the ComfyUI editor format. In ComfyUI choose Workflow > Export (API) and paste that file instead.');
    return out;
  }
  if (isObj(obj.prompt) && !obj.class_type) obj = obj.prompt;
  const graph = {};
  for (const [id, node] of Object.entries(obj)) {
    if (isObj(node) && typeof node.class_type === 'string' && isObj(node.inputs)) graph[id] = node;
  }
  const ids = Object.keys(graph);
  out.nodes = ids.length;
  if (!ids.length) {
    out.errors.push('No nodes found. An API-format workflow maps node ids to { class_type, inputs }.');
    return out;
  }
  for (const id of ids) {
    const n = graph[id];
    for (const [name, v] of Object.entries(n.inputs)) {
      if (Array.isArray(v) && v.length === 2 && (typeof v[0] === 'string' || typeof v[0] === 'number') && Number.isInteger(v[1]) && !graph[String(v[0])]) {
        out.errors.push(`Node ${id} (${n.class_type}) takes "${name}" from node ${v[0]}, which is not in the workflow.`);
      }
    }
  }
  const found = new Set();
  const unknown = new Set();
  walkStrings(graph, (s) => {
    for (const m of s.matchAll(/%([a-z_]+)%/gi)) {
      const k = m[1].toLowerCase();
      if (COMFY_PLACEHOLDERS.includes(k)) found.add(k);
      else unknown.add(m[0]);
    }
  });
  out.placeholders = COMFY_PLACEHOLDERS.filter((k) => found.has(k));
  out.canImg2img = found.has('image');
  if (!found.has('prompt')) out.errors.push('Put %prompt% where the positive prompt goes (the text of the positive CLIPTextEncode or your model\'s text node).');
  if (!ids.some((id) => OUTPUT_NODE.test(graph[id].class_type))) out.errors.push('There is no SaveImage or PreviewImage node, so ComfyUI would make nothing to fetch.');
  if (!found.has('seed')) out.warnings.push('No %seed%: every picture from this workflow comes out the same.');
  if (!found.has('width') || !found.has('height')) out.warnings.push('No %width% / %height%: the size set in the workflow is used for every picture.');
  if (!found.has('negative')) out.warnings.push('No %negative%: negative prompts are not used.');
  for (const u of unknown) out.warnings.push(`${u} is not a known placeholder and is sent as it is.`);
  out.ok = out.errors.length === 0;
  out.graph = out.ok ? graph : null;
  return out;
}

/**
 * Copy a graph with the placeholders filled in. A string that is exactly one placeholder becomes
 * the value itself (a number for the numeric ones); a longer string gets the value spliced in.
 * Placeholders without a value are left as they are.
 * @param {object} graph
 * @param {Record<string, unknown>} values
 * @returns {object}
 */
export function fillWorkflow(graph, values) {
  const has = (k) => Object.prototype.hasOwnProperty.call(values, k) && values[k] !== undefined && values[k] !== null;
  const fill = (v) => {
    if (typeof v === 'string') {
      const whole = /^%([a-z_]+)%$/i.exec(v);
      if (whole) {
        const k = whole[1].toLowerCase();
        if (!has(k)) return v;
        return NUMERIC.has(k) && Number.isFinite(Number(values[k])) ? Number(values[k]) : values[k];
      }
      return v.replace(/%([a-z_]+)%/gi, (m, name) => (has(name.toLowerCase()) ? String(values[name.toLowerCase()]) : m));
    }
    if (Array.isArray(v)) return v.map(fill);
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    return v;
  };
  return fill(graph);
}

/** Plain-words explanation of a /prompt validation reply ({ error, node_errors }). */
export function explainComfyErrors(body) {
  const b = isObj(body) ? body : {};
  const parts = [];
  const e = b.error;
  if (isObj(e)) parts.push(String(e.message || e.type || 'The workflow was refused').replace(/\.$/, ''));
  else if (typeof e === 'string') parts.push(e.replace(/\.$/, ''));
  for (const [id, ne] of Object.entries(isObj(b.node_errors) ? b.node_errors : {})) {
    const list = Array.isArray(ne && ne.errors) ? ne.errors : [];
    const why = list.map((x) => {
      const input = x && x.extra_info && x.extra_info.input_name ? `${x.extra_info.input_name}: ` : '';
      return `${input}${x.message || x.type || 'error'}${x.details ? ` (${String(x.details).slice(0, 160)})` : ''}`;
    }).join('; ');
    parts.push(`node ${id} (${(ne && ne.class_type) || 'unknown'}): ${why || 'refused'}`);
  }
  return parts.length ? `ComfyUI refused the workflow: ${parts.join('. ')}.` : '';
}

function execError(status) {
  const msgs = Array.isArray(status && status.messages) ? status.messages : [];
  const hit = msgs.find((m) => Array.isArray(m) && m[0] === 'execution_error');
  const d = hit ? hit[1] || {} : {};
  if (d.exception_message) {
    const text = String(d.exception_message).trim().replace(/\s+/g, ' ').slice(0, 300);
    // A checkpoint without a text encoder or VAE (Anima, Flux and other transformer models).
    const trace = Array.isArray(d.traceback) ? d.traceback.join('') : '';
    let hint = '';
    if (/clip input is invalid|vae input is invalid|does not contain a valid (clip|vae)/i.test(text)) {
      hint = ' This model file has no text encoder or VAE inside, so the built-in graph cannot use it. Load a workflow for it in Settings (there is an Anima example) or use SwarmUI.';
    } else if (/Errno 22/.test(text) && /tqdm/.test(trace)) {
      // Seen on a ComfyUI that SwarmUI runs headless: its console is gone, so the progress bar of
      // the core samplers cannot be written.
      hint = ' This ComfyUI cannot write its progress bar (its console is gone, common when SwarmUI runs it in the background). Use SwarmUI for this server, or a workflow with SwarmKSampler.';
    }
    return `ComfyUI failed in node ${d.node_id || '?'} (${d.node_type || 'unknown'}): ${text}${hint}`;
  }
  return 'ComfyUI stopped with an error while painting';
}

function comboList(spec) {
  if (!Array.isArray(spec)) return [];
  if (Array.isArray(spec[0])) return spec[0].map(String);
  if (spec[0] === 'COMBO' && isObj(spec[1]) && Array.isArray(spec[1].options)) return spec[1].options.map(String);
  return [];
}

async function nodeInputs(env, base, nodeClass) {
  try {
    const j = await getJson(env, `${comfyApi(base)}/object_info/${nodeClass}`, 'ComfyUI');
    const n = j && j[nodeClass];
    return n && n.input ? { ...(n.input.required || {}), ...(n.input.optional || {}) } : null;
  } catch (err) {
    if (wasAborted(env, err) || err.code === 'network') throw err;
    return null; // that node is not installed
  }
}

export const COMFY_NOT_IMAGE = /ace[_-]?step|audio|music|\bvae\b|trellis/i;

/**
 * Models ComfyUI can load: checkpoints (CheckpointLoaderSimple, usable by the built-in graph) and
 * diffusion models (UNETLoader, for user workflows).
 * @returns {Promise<Array<{ id, name, hint, kind: 'checkpoint'|'diffusion', loaded: false, family }>>}
 */
export async function comfyModels(env, { refresh = false } = {}) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  return cachedList(env.state, `comfyui:${base}`, LIST_MS, refresh, async () => {
    const ck = await nodeInputs(env, base, 'CheckpointLoaderSimple');
    const un = await nodeInputs(env, base, 'UNETLoader');
    if (!ck && !un) throw new ImageError('failed', 'ComfyUI answered but lists no model loaders.');
    const short = (s) => s.split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|pt|pth|gguf|sft)$/i, '');
    return [
      ...comboList(ck && ck.ckpt_name).map((id) => ({ id, name: short(id), hint: 'checkpoint', kind: 'checkpoint', loaded: false, family: familyText(id) })),
      ...comboList(un && un.unet_name).map((id) => ({ id, name: short(id), hint: 'diffusion model, needs a workflow', kind: 'diffusion', loaded: false, family: familyText(id) }))
    ];
  });
}

/** Sampler and scheduler names from the KSampler node. */
export async function comfySamplers(env) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const ks = await nodeInputs(env, base, 'KSampler');
  return { samplers: comboList(ks && ks.sampler_name), schedulers: comboList(ks && ks.scheduler) };
}

function hashText(s) {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ c) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Upload the starting picture; a content-hashed name makes a repeat upload a no-op overwrite. */
export async function upload(env, base, dataUrl) {
  const bytes = dataUrlToBytes(dataUrl);
  const mime = dataUrlMime(dataUrl) || sniffMime(bytes) || 'image/png';
  const ext = /jpe?g/.test(mime) ? 'jpg' : /webp/.test(mime) ? 'webp' : 'png';
  const name = `storyforge-${hashText(String(dataUrl))}.${ext}`;
  const form = new FormData();
  form.append('image', new Blob([bytes], { type: mime }), name);
  form.append('type', 'input');
  form.append('overwrite', 'true');
  const j = await readJson(await ensureOk(await send(env, `${comfyApi(base)}/upload/image`, { method: 'POST', body: form }), 'ComfyUI upload'), 'ComfyUI upload');
  if (!j || !j.name) throw new ImageError('failed', 'ComfyUI did not accept the starting picture');
  return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
}

/** Remove our job from the queue, or interrupt it when it is the one running. Never throws. */
async function cancelJob(env, base, id) {
  try {
    const q = await getJson(env, `${comfyApi(base)}/queue`, 'ComfyUI', { signal: null });
    const has = (list) => (Array.isArray(list) ? list : []).some((x) => Array.isArray(x) && x[1] === id);
    const post = (path, body) => send(env, `${comfyApi(base)}${path}`, { method: 'POST', signal: null, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (has(q.queue_pending)) await post('/queue', { delete: [id] });
    if (has(q.queue_running)) {
      await post('/interrupt', { prompt_id: id });
      // The sampler stops at its next step; wait (briefly) until the job has left the queue so the
      // caller sees a settled server.
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const q2 = await getJson(env, `${comfyApi(base)}/queue`, 'ComfyUI', { signal: null });
        if (!has(q2.queue_running) && !has(q2.queue_pending)) break;
      }
    }
  } catch {
    // best effort
  }
}

function firstImage(outputs, keys = ['images']) {
  const all = [];
  for (const o of Object.values(isObj(outputs) ? outputs : {})) {
    for (const k of keys) for (const im of (o && Array.isArray(o[k]) ? o[k] : [])) if (im && im.filename) all.push(im);
  }
  return all.find((im) => im.type === 'output') || all[0] || null;
}

/**
 * Which graph a request runs and whether it can use the starting picture. With a user workflow, a
 * request with a starting picture uses the image-to-image workflow when one is set (it must
 * contain %image%), else the main workflow when that one has %image%, else the main workflow
 * without the picture.
 */
export function comfyPlan(workflowText, wantInit, img2imgText = '') {
  const custom = String(workflowText || '').trim();
  if (!custom) return { custom: false, graph: COMFY_WORKFLOWS[wantInit ? 'img2img' : 'txt2img'], init: !!wantInit, check: null };
  const second = String(img2imgText || '').trim();
  if (wantInit && second) {
    const check2 = validateWorkflow(second);
    if (check2.ok && check2.canImg2img) return { custom: true, graph: check2.graph, init: true, check: check2 };
  }
  const check = validateWorkflow(custom);
  return { custom: true, graph: check.graph, init: !!wantInit && check.canImg2img, check };
}

/** LoRA files ComfyUI's LoraLoader can load (/object_info/LoraLoader), as listed. */
export async function comfyLoras(env, { refresh = false } = {}) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  return cachedList(env.state, `comfyui-lora:${base}`, LIST_MS, refresh, async () => {
    const ll = await nodeInputs(env, base, 'LoraLoader');
    if (!ll) throw new ImageError('failed', 'This ComfyUI has no LoraLoader node.');
    const short = (x) => x.split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|pt|pth)$/i, '');
    return comboList(ll.lora_name).map((id) => ({ id, name: short(id), hint: '' }));
  });
}

/**
 * Chain one LoraLoader per LoRA between the checkpoint loader and everything that used its model
 * and clip outputs (the sampler and the text encoders). Returns a new graph; node ids continue
 * after the highest one.
 * @param {object} graph API-format graph
 * @param {Array<{ name: string, weight: number }>} loras
 * @param {{ model?: [string, number], clip?: [string, number] }} [from] where model and clip come from
 */
export function withLoras(graph, loras, { model = ['1', 0], clip = ['1', 1] } = {}) {
  const list = (loras || []).filter((l) => l && l.name);
  if (!list.length) return graph;
  const g = JSON.parse(JSON.stringify(graph));
  let next = Math.max(0, ...Object.keys(g).map(Number).filter(Number.isFinite)) + 1;
  let m = model;
  let c = clip;
  const added = new Set();
  for (const l of list) {
    const id = String(next++);
    g[id] = { class_type: 'LoraLoader', inputs: { model: m, clip: c, lora_name: l.name, strength_model: l.weight, strength_clip: l.weight } };
    added.add(id);
    m = [id, 0];
    c = [id, 1];
  }
  const same = (v, ref) => Array.isArray(v) && v.length === 2 && String(v[0]) === String(ref[0]) && v[1] === ref[1];
  for (const [id, node] of Object.entries(g)) {
    if (added.has(id)) continue;
    for (const [k, v] of Object.entries(node.inputs || {})) {
      if (same(v, model)) node.inputs[k] = m;
      else if (same(v, clip)) node.inputs[k] = c;
    }
  }
  return g;
}

/** The LoRAs a ComfyUI has, matched by file name with or without folder and extension; others are dropped. */
async function knownLoras(env, loras) {
  if (!loras || !loras.length) return [];
  let list = [];
  try {
    list = await comfyLoras(env);
  } catch (err) {
    if (wasAborted(env, err)) throw err;
    return []; // cannot tell which exist: a refused graph would cost the picture
  }
  const bare = (x) => String(x).split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|pt|pth)$/i, '').toLowerCase();
  return loras.map((l) => {
    const hit = list.find((x) => x.id === l.name) || list.find((x) => bare(x.id) === bare(l.name));
    return hit ? { name: hit.id, weight: l.weight } : null;
  }).filter(Boolean);
}

/**
 * Queue a filled graph, follow it to the end and fetch its first output file (`keys` = the output
 * lists to look in: images, and gifs / videos for video nodes). Cancels only its own job.
 */
export async function runGraph(env, base, graph, seed, keys = ['images']) {
  const res = await send(env, `${comfyApi(base)}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: graph, client_id: `storyforge-${seed}` }) });
  if (res.status === 400) {
    const text = await readText(res);
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    throw new ImageError('failed', explainComfyErrors(body) || `ComfyUI refused the workflow: ${text.slice(0, 300)}`, { status: 400 });
  }
  const queued = await readJson(await ensureOk(res, 'ComfyUI'), 'ComfyUI');
  if (queued && isObj(queued.node_errors) && Object.keys(queued.node_errors).length) throw new ImageError('failed', explainComfyErrors(queued));
  const id = queued && queued.prompt_id;
  if (!id) throw new ImageError('failed', 'ComfyUI did not queue the picture');
  const every = Math.max(20, Math.min(Number.isFinite(env.pollMs) ? env.pollMs : 1000, 1000));
  const maxPolls = env.maxPolls || 3600;
  let img = null;
  try {
    for (let i = 0; !img; i++) {
      if (i >= maxPolls) {
        await cancelJob(env, base, id);
        throw new ImageError('failed', 'ComfyUI took too long; the job was cancelled');
      }
      const h = await getJson(env, `${comfyApi(base)}/history/${encodeURIComponent(id)}`, 'ComfyUI');
      const entry = h && h[id];
      if (entry) {
        const st = entry.status || {};
        if (st.status_str === 'error') throw new ImageError('failed', execError(st));
        img = firstImage(entry.outputs, keys);
        if (!img && st.completed) throw new ImageError('failed', 'ComfyUI finished without a picture. Does the workflow end in a SaveImage or PreviewImage node?');
        if (img) break;
      } else if (typeof env.onProgress === 'function') {
        const q = await getJson(env, `${comfyApi(base)}/queue`, 'ComfyUI');
        const running = (q.queue_running || []).some((x) => Array.isArray(x) && x[1] === id);
        const pending = (q.queue_pending || []).filter(Array.isArray).sort((a, b) => a[0] - b[0]).findIndex((x) => x[1] === id);
        env.onProgress({ processing: running ? 1 : 0, queue: running ? 0 : pending + 1, wait: 0, done: false });
      }
      await sleep(every, env.signal);
    }
  } catch (err) {
    if (wasAborted(env, err)) {
      await cancelJob(env, base, id);
      throw aborted(err);
    }
    throw err;
  }
  const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' });
  return { file: img, dataUrl: await fetchImageData(env, `${comfyApi(base)}/view?${q.toString()}`, 'ComfyUI') };
}

/**
 * ComfyUI text to image / image to image through the built-in graph or the user workflow.
 * LoRAs: the built-in graph chains a LoraLoader per LoRA the server has; a user workflow gets them
 * only through a `%loras%` placeholder.
 */
export async function comfyui(env, req) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const plan = comfyPlan(env.workflow, !!req.init, env.workflowImg2img);
  if (plan.check && !plan.check.ok) throw new ImageError('failed', `The ComfyUI workflow in Settings cannot run. ${plan.check.errors.join(' ')}`);
  if (plan.custom && plan.check.canImg2img && !req.init) throw new ImageError('failed', 'This ComfyUI workflow loads a starting picture (%image%), so it can only repaint an existing picture. Use the built-in graph for new pictures.');
  let model = env.model || '';
  const needsModel = !plan.custom || plan.check.placeholders.includes('model');
  if (needsModel && !model) {
    const list = (await comfyModels(env)).filter((m) => m.kind === 'checkpoint' && !COMFY_NOT_IMAGE.test(m.id));
    model = pickModel(list, req.family);
    if (!model) throw new ImageError('failed', 'ComfyUI has no checkpoint the built-in graph can load (models/checkpoints is empty). Add one, or paste a workflow for your model in Settings.');
  }
  const wantLoras = Array.isArray(req.loras) ? req.loras : [];
  const takesLoras = !plan.custom || plan.check.placeholders.includes('loras');
  const loras = takesLoras ? (plan.custom ? wantLoras : await knownLoras(env, wantLoras)) : [];
  const image = plan.init ? await upload(env, base, req.init.dataUrl) : '';
  const values = {
    prompt: req.prompt, negative: req.negative || '', seed: req.seed, width: req.width, height: req.height,
    steps: req.steps ?? COMFY_DEFAULTS.steps, cfg: req.cfg ?? COMFY_DEFAULTS.cfg, sampler: req.sampler || COMFY_DEFAULTS.sampler, scheduler: req.scheduler || COMFY_DEFAULTS.scheduler,
    model, image, denoise: plan.init ? req.init.strength : 1, shift: req.shift ?? 3, guidance: req.guidance ?? 3.5,
    loras: loras.map((l) => `<lora:${l.name}:${l.weight}>`).join(' ')
  };
  values.start_step = plan.init ? Math.max(0, values.steps - Math.round(values.steps * values.denoise)) : 0;
  let graph = fillWorkflow(plan.graph, values);
  if (!plan.custom) graph = withLoras(graph, loras);
  const { dataUrl } = await runGraph(env, base, graph, req.seed);
  return { dataUrl, model, init: plan.init, workflow: plan.custom ? 'custom' : 'built-in', loras };
}

/**
 * ComfyUI picture to video through the user's video workflow (Settings > Pictures > ComfyUI): it
 * must load the still through %image%; its output node may be SaveAnimatedWEBP, SaveVideo,
 * SaveWEBM or a VideoCombine node. Resolves { dataUrl, model }.
 */
export async function comfyVideo(env, req) {
  const base = baseOf(env.baseUrl, COMFY_DEFAULT_URL);
  const check = validateWorkflow(env.workflowVideo || '');
  if (!check.ok) throw new ImageError('failed', `The ComfyUI video workflow cannot run. ${check.errors.join(' ')}`);
  if (!check.canImg2img) throw new ImageError('failed', 'The ComfyUI video workflow has no %image%, so it cannot start from the picture.');
  const image = await upload(env, base, req.init.dataUrl);
  const values = {
    prompt: req.prompt || '', negative: req.negative || '', seed: req.seed, width: req.width, height: req.height,
    steps: req.steps ?? COMFY_DEFAULTS.steps, cfg: req.cfg ?? COMFY_DEFAULTS.cfg, sampler: req.sampler || COMFY_DEFAULTS.sampler, scheduler: req.scheduler || COMFY_DEFAULTS.scheduler,
    model: env.model || '', image, denoise: 1, start_step: 0, shift: req.shift ?? 3, guidance: req.guidance ?? 3.5, loras: ''
  };
  const { dataUrl } = await runGraph(env, base, fillWorkflow(check.graph, values), req.seed, ['images', 'gifs', 'videos', 'animated']);
  return { dataUrl, model: 'workflow' };
}


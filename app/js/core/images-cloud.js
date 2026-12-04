// Cloud image providers: Pollinations, AI Horde and OpenRouter, plus their model lists. Each runner
// takes (env, req) and resolves { dataUrl, model, seed? }. Horde requests carry nsfw: true and
// censor_nsfw: false. DOM-free.

import { sleep } from './util.js';
import { VERSION } from '../version.js';
import {
  ImageError, send, sendQuiet, ensureOk, readJson, getJson, fetchImageData, b64ToDataUrl, wasAborted, aborted, cachedList, baseOf
} from './images-net.js';

const HORDE = 'https://aihorde.net/api/v2';
const POLLINATIONS = 'https://image.pollinations.ai/prompt/';
const POLLINATIONS_MODELS = 'https://image.pollinations.ai/models';
const ANON_HORDE_KEY = '0000000000';
const LIST_MS = 60000;

export async function pollinations(env, req) {
  const q = new URLSearchParams({
    width: String(req.width), height: String(req.height), seed: String(req.seed), nologo: 'true', private: 'true', model: env.model || ''
  });
  const url = `${POLLINATIONS}${encodeURIComponent(req.prompt)}?${q.toString()}`;
  return { dataUrl: await fetchImageData(env, url, 'Pollinations'), model: env.model || '' };
}

export async function horde(env, req) {
  const headers = { 'Content-Type': 'application/json', apikey: env.key || ANON_HORDE_KEY, 'Client-Agent': `StoryForge:${VERSION}:github` };
  const body = {
    prompt: req.negative ? `${req.prompt} ### ${req.negative}` : req.prompt,
    params: { width: req.width, height: req.height, steps: req.steps ?? 24, n: 1, seed: String(req.seed), cfg_scale: req.cfg ?? undefined, sampler_name: req.sampler || undefined },
    nsfw: true, censor_nsfw: false, r2: false, models: env.model ? [env.model] : []
  };
  const res = await ensureOk(await send(env, `${HORDE}/generate/async`, { method: 'POST', headers, body: JSON.stringify(body) }), 'AI Horde');
  const job = await readJson(res, 'AI Horde');
  const id = job && job.id;
  if (!id) throw new ImageError('failed', `AI Horde did not queue the image${job && job.message ? `: ${job.message}` : ''}`);
  const cancel = () => sendQuiet(env, `${HORDE}/generate/status/${id}`, { method: 'DELETE', headers });
  const maxPolls = env.maxPolls || 400;
  try {
    for (let i = 0; ; i++) {
      if (i >= maxPolls) {
        cancel();
        throw new ImageError('failed', 'AI Horde took too long; the request was cancelled');
      }
      const st = await getJson(env, `${HORDE}/generate/check/${id}`, 'AI Horde', { headers: { 'Client-Agent': headers['Client-Agent'] } });
      if (st.faulted) throw new ImageError('failed', 'An AI Horde worker failed on this image');
      if (st.is_possible === false) {
        cancel();
        throw new ImageError('failed', 'No AI Horde worker can make this image now (try a smaller size or another model)');
      }
      if (typeof env.onProgress === 'function') {
        env.onProgress({ wait: Number(st.wait_time) || 0, queue: Number(st.queue_position) || 0, done: !!st.done, processing: Number(st.processing) || 0 });
      }
      if (st.done) break;
      await sleep(env.pollMs, env.signal);
    }
  } catch (err) {
    if (wasAborted(env, err)) {
      cancel();
      throw aborted(err);
    }
    throw err;
  }
  const done = await getJson(env, `${HORDE}/generate/status/${id}`, 'AI Horde', { headers: { 'Client-Agent': headers['Client-Agent'] } });
  const gen = done && Array.isArray(done.generations) ? done.generations[0] : null;
  if (!gen || !gen.img) throw new ImageError('failed', 'AI Horde finished without an image');
  const dataUrl = /^https?:/i.test(gen.img) ? await fetchImageData(env, gen.img, 'AI Horde') : b64ToDataUrl(gen.img, 'image/webp');
  return { dataUrl, model: gen.model || env.model || '', seed: Number.isFinite(Number(gen.seed)) ? Number(gen.seed) : undefined };
}

export async function openrouter(env, req) {
  if (!env.key) throw new ImageError('auth', 'OpenRouter image generation needs an API key (Settings -> Providers)');
  const base = baseOf(env.baseUrl, 'https://openrouter.ai/api/v1');
  const res = await ensureOk(await send(env, `${base}/images`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.key}`, 'X-Title': 'Story Forge' },
    body: JSON.stringify({ model: env.model, prompt: req.prompt, size: `${req.width}x${req.height}` })
  }), 'OpenRouter');
  const j = await readJson(res, 'OpenRouter');
  const d = j && Array.isArray(j.data) ? j.data[0] : null;
  if (d && d.b64_json) return { dataUrl: b64ToDataUrl(d.b64_json, 'image/png'), model: env.model };
  if (d && d.url) return { dataUrl: /^data:/.test(d.url) ? d.url : await fetchImageData(env, d.url, 'OpenRouter'), model: env.model };
  throw new ImageError('failed', 'OpenRouter returned no image');
}

// ---------- lists ----------

export async function hordeModels(env, refresh) {
  return cachedList(env.state, 'horde', LIST_MS, refresh, async () => {
    const list = await getJson(env, `${HORDE}/status/models?type=image`, 'AI Horde', { headers: { 'Client-Agent': `StoryForge:${VERSION}:github` } });
    return (Array.isArray(list) ? list : []).filter((m) => m && m.name)
      .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0) || String(a.name).localeCompare(String(b.name)))
      .map((m) => ({ id: String(m.name), name: String(m.name), hint: `${Number(m.count) || 0} workers${Number(m.queued) ? `, ${Math.round(Number(m.queued) / 1e6)} Mpx queued` : ''}`, loaded: false, family: '' }));
  });
}

export async function pollinationsModels(env, refresh) {
  return cachedList(env.state, 'pollinations', LIST_MS, refresh, async () => {
    const list = await getJson(env, POLLINATIONS_MODELS, 'Pollinations');
    return (Array.isArray(list) ? list : []).map((m) => (typeof m === 'string' ? m : m && (m.name || m.id))).filter(Boolean)
      .map((id) => ({ id: String(id), name: String(id), hint: '', loaded: false, family: '' }));
  });
}

export async function openrouterModels(env, refresh) {
  const base = baseOf(env.baseUrl, 'https://openrouter.ai/api/v1');
  return cachedList(env.state, `openrouter:${base}`, LIST_MS, refresh, async () => {
    const headers = env.key ? { Authorization: `Bearer ${env.key}` } : {};
    let data = [];
    try {
      const j = await getJson(env, `${base}/images/models`, 'OpenRouter', { headers });
      data = Array.isArray(j && j.data) ? j.data : [];
    } catch (err) {
      if (wasAborted(env, err)) throw err;
      data = [];
    }
    if (!data.length) {
      const j = await getJson(env, `${base}/models?output_modalities=image`, 'OpenRouter', { headers });
      data = (Array.isArray(j && j.data) ? j.data : []).filter((m) => {
        const out = (m && m.architecture && m.architecture.output_modalities) || [];
        return !Array.isArray(out) || !out.length || out.includes('image');
      });
    }
    return data.filter((m) => m && m.id).map((m) => ({ id: String(m.id), name: String(m.name || m.id), hint: '', loaded: false, family: '' }));
  });
}

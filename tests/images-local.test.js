// Local image servers (SwarmUI, Automatic1111, ComfyUI) against fake fetches: request shapes, model
// lists and picking, image to image, cancel on the server, error explanations; ComfyUI workflow
// validation and placeholder filling; profiles and the tag dialect; look-reference requests; asset
// meta; picture settings helpers and the local-server probe.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  generateImage, listImageModels, listImageSamplers, findLocalImageServers, resolveImageSettings, imageProfile,
  validateWorkflow, fillWorkflow, explainComfyErrors, pickModel, composePrompt, mergeTags,
  characterImageRequest, expressionImageRequest, locationImageRequest, ruleSceneRequest, characterVisual, seedFor, repeatImageRequest
} from '../app/js/core/images.js';
import { comfyApi } from '../app/js/core/images-net.js';
import { setImageProvider, setImageOption, imageProviderOptions } from '../app/js/core/settings.js';
import { bytesToBase64 } from '../app/js/core/cards.js';
import { IMAGE_PROFILES, COMFY_WORKFLOWS, COMFY_WORKFLOW_EXAMPLES, LOOK_REFERENCE, IMAGE_FRAMES, EXPRESSIONS, ART_STYLES } from '../app/js/data/visuals.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_URL = `data:image/png;base64,${bytesToBase64(PNG)}`;

function fakeFetch(route) {
  const calls = [];
  const f = async (url, init = {}) => {
    let body = null;
    if (typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    } else if (init.body) body = init.body;
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body, signal: init.signal });
    const r = await route(String(url), init, calls.length, body);
    if (r instanceof Error) throw r;
    return r;
  };
  f.calls = calls;
  return f;
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const image = () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
const ctxFor = (fetchImpl, providerId, conf = {}, extra = {}) => ({ settings: { roles: { image: { providerId, model: '' } }, imageProviders: { [providerId]: conf } }, fetchImpl, ...extra });
const tick = () => new Promise((r) => setTimeout(r, 5));

// ---------- SwarmUI ----------

const SWARM_FILES = [
  { name: 'Flux/flux1-dev.safetensors', title: 'flux1-dev', architecture: 'flux-1-dev', loaded: false },
  { name: 'Anima/Anime/3.8B/Terra Unity.safetensors', title: 'Terra Unity', architecture: 'anima', compat_class: 'anima', loaded: false },
  { name: 'Anima/Anime/woomix.safetensors', title: 'woomix', architecture: 'anima', compat_class: 'anima', loaded: true }
];

function swarmServer({ files = SWARM_FILES, gen = { images: ['View/local/raw/2026-12-04/a b.png'] }, expireOnce = false } = {}) {
  let sessions = 0;
  let expired = false;
  return fakeFetch((url, init, n, body) => {
    if (url.endsWith('/API/GetNewSession')) return json({ session_id: `S${++sessions}` });
    if (expireOnce && !expired && body && body.session_id === 'S1') {
      expired = true;
      return json({ error: 'Invalid session ID.', error_id: 'invalid_session_id' });
    }
    if (url.endsWith('/API/ListModels')) return json({ folders: [], files });
    if (url.endsWith('/API/GenerateText2Image')) return typeof gen === 'function' ? gen(init, body) : json(gen);
    if (url.endsWith('/API/InterruptAll')) return json({ success: true });
    if (url.endsWith('/API/GetCurrentStatus')) return json({ status: { live_gens: 0, waiting_gens: 0 } });
    if (url.includes('/View/')) return image();
    return new Error(`unexpected ${url}`);
  });
}

test('swarmui: picks the loaded model of the profile family, sends profile params, encodes the image path', async () => {
  const f = swarmServer();
  const ctx = ctxFor(f, 'swarmui', { profileId: 'anima-tags' });
  const a = await generateImage(ctx, { prompt: 'adult woman, red hair', negative: 'blurry', width: 768, height: 1024, seed: 11 });
  assert.deepEqual(f.calls.map((c) => c.url.split('/API/')[1] || 'view'), ['GetNewSession', 'ListModels', 'GenerateText2Image', 'view']);
  assert.deepEqual(f.calls[1].body, { session_id: 'S1', path: '', depth: 10, subtype: 'Stable-Diffusion', sortBy: 'Name', allowRemote: true });
  const g = f.calls[2].body;
  const anima = IMAGE_PROFILES.find((p) => p.id === 'anima-tags');
  assert.equal(g.model, 'Anima/Anime/woomix.safetensors', 'loaded anima model wins');
  assert.equal(g.steps, anima.steps);
  assert.equal(g.cfgscale, anima.cfg);
  assert.equal(g.sampler, anima.sampler);
  assert.equal(g.scheduler, anima.scheduler);
  assert.equal(g.sigmashift, anima.shift);
  assert.ok(g.prompt.startsWith(`${anima.quality}, adult woman, red hair`), 'quality prefix in front');
  assert.ok(g.negativeprompt.startsWith('blurry, ') && g.negativeprompt.includes('chromatic aberration'), 'profile negative added');
  assert.equal(g.initimage, undefined);
  assert.equal(f.calls[3].url, 'http://127.0.0.1:7801/View/local/raw/2026-12-04/a%20b.png');
  assert.equal(a.meta.model, 'Anima/Anime/woomix.safetensors');
  assert.equal(a.meta.init, false);
  // The session and the model list are reused by the next picture.
  await generateImage(ctx, { prompt: 'x', seed: 2 });
  assert.equal(f.calls.filter((c) => c.url.endsWith('GetNewSession')).length, 1);
  assert.equal(f.calls.filter((c) => c.url.endsWith('ListModels')).length, 1);
});

test('swarmui: image to image through initimage, a model set by hand, an expired session renewed once', async () => {
  const f = swarmServer({ expireOnce: true, gen: { images: [PNG_URL] } });
  const ctx = ctxFor(f, 'swarmui', { model: 'SDXL/mine.safetensors', steps: 30 });
  const a = await generateImage(ctx, { prompt: 'p', seed: 5, init: { dataUrl: PNG_URL, strength: 0.4 } });
  const gens = f.calls.filter((c) => c.url.endsWith('GenerateText2Image'));
  assert.equal(gens.length, 2, 'retried after invalid_session_id');
  assert.equal(gens[1].body.session_id, 'S2');
  assert.equal(gens[1].body.model, 'SDXL/mine.safetensors');
  assert.equal(gens[1].body.initimage, PNG_URL);
  assert.equal(gens[1].body.initimagecreativity, 0.4);
  assert.equal(gens[1].body.steps, 30);
  assert.ok(!f.calls.some((c) => c.url.endsWith('ListModels')), 'no list when a model is set');
  assert.equal(a.meta.init, true);
  assert.equal(a.meta.strength, 0.4);
  assert.equal(a.dataUrl, PNG_URL, 'a data URL answer needs no extra fetch');
});

test('swarmui: no models explained; server errors surface; abort interrupts this session only', async () => {
  await assert.rejects(generateImage(ctxFor(swarmServer({ files: [] }), 'swarmui'), { prompt: 'x' }), (e) => e.code === 'failed' && /lists no models/.test(e.message));
  await assert.rejects(generateImage(ctxFor(swarmServer({ gen: { error: 'No model input given.' } }), 'swarmui', { model: 'm' }), { prompt: 'x' }), (e) => /No model input given/.test(e.message));
  const ac = new AbortController();
  const f = swarmServer({ gen: (init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))) });
  const p = generateImage(ctxFor(f, 'swarmui', { model: 'm' }), { prompt: 'x', signal: ac.signal });
  await tick();
  ac.abort();
  await assert.rejects(p, (e) => e.code === 'aborted');
  const stop = f.calls.find((c) => c.url.endsWith('/API/InterruptAll'));
  assert.ok(stop, 'InterruptAll sent');
  assert.deepEqual(stop.body, { session_id: 'S1', other_sessions: false });
  assert.equal(stop.signal, undefined, 'sent without the aborted signal');
});

test('swarmui: model list for Settings, shallow first; pickModel prefers family, then loaded', async () => {
  const list = await listImageModels(ctxFor(swarmServer(), 'swarmui'), 'swarmui');
  assert.deepEqual(list.map((m) => m.id), ['Flux/flux1-dev.safetensors', 'Anima/Anime/woomix.safetensors', 'Anima/Anime/3.8B/Terra Unity.safetensors']);
  assert.equal(list[1].name, 'woomix');
  assert.match(list[1].hint, /loaded/);
  assert.equal(pickModel(list, ['flux']), 'Flux/flux1-dev.safetensors');
  assert.equal(pickModel(list, ['anima']), 'Anima/Anime/woomix.safetensors');
  assert.equal(pickModel(list, ['nothing']), 'Anima/Anime/woomix.safetensors', 'no fit: the loaded one');
  assert.equal(pickModel([], ['x']), '');
});

// ---------- Automatic1111 ----------

test('a1111: model override, steps/CFG/sampler from the profile (A1111 names), img2img endpoint, interrupt on abort', async () => {
  const f = fakeFetch((url) => json({ images: [bytesToBase64(PNG)], info: JSON.stringify({ seed: 77, sd_model_name: 'dream' }) }));
  const ctx = ctxFor(f, 'a1111', { model: 'dream.safetensors [abc]', profileId: 'sdxl-tags' });
  const a = await generateImage(ctx, { prompt: 'castle', width: 512, height: 512, seed: 3 });
  const b = f.calls[0].body;
  assert.equal(f.calls[0].url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
  assert.deepEqual(b.override_settings, { sd_model_checkpoint: 'dream.safetensors [abc]' });
  assert.equal(b.steps, 28);
  assert.equal(b.cfg_scale, 4.5);
  assert.equal(b.sampler_name, 'Euler a');
  assert.equal(b.scheduler, 'SGM Uniform');
  assert.equal(a.meta.seed, 77, 'the seed the server reports');
  const g = fakeFetch(() => json({ images: [bytesToBase64(PNG)] }));
  const i = await generateImage(ctxFor(g, 'a1111', { steps: 12, cfg: 3, sampler: 'DPM++ 2M' }), { prompt: 'p', seed: 1, init: { dataUrl: PNG_URL, strength: 0.3 } });
  assert.equal(g.calls[0].url, 'http://127.0.0.1:7860/sdapi/v1/img2img');
  assert.deepEqual(g.calls[0].body.init_images, [PNG_URL]);
  assert.equal(g.calls[0].body.denoising_strength, 0.3);
  assert.equal(g.calls[0].body.steps, 12);
  assert.equal(g.calls[0].body.sampler_name, 'DPM++ 2M');
  assert.equal(i.meta.init, true);
  const ac = new AbortController();
  const h = fakeFetch((url, init) => (url.endsWith('/interrupt') ? json({}) : new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' }))))));
  const p = generateImage(ctxFor(h, 'a1111'), { prompt: 'x', signal: ac.signal });
  await tick();
  ac.abort();
  await assert.rejects(p, (e) => e.code === 'aborted');
  assert.ok(h.calls.some((c) => c.url.endsWith('/sdapi/v1/interrupt') && c.method === 'POST'));
});

test('a1111: model, sampler and scheduler lists', async () => {
  const f = fakeFetch((url) => {
    if (url.endsWith('/sd-models')) return json([{ title: 'a.safetensors [1]', model_name: 'a' }, { title: 'b.ckpt [2]', model_name: 'b' }]);
    if (url.endsWith('/samplers')) return json([{ name: 'Euler a' }, { name: 'DPM++ 2M' }]);
    if (url.endsWith('/schedulers')) return json([{ name: 'karras', label: 'Karras' }]);
    return new Error(url);
  });
  const ctx = ctxFor(f, 'a1111');
  assert.deepEqual((await listImageModels(ctx, 'a1111')).map((m) => [m.id, m.name]), [['a.safetensors [1]', 'a'], ['b.ckpt [2]', 'b']]);
  assert.deepEqual(await listImageSamplers(ctx, 'a1111'), { samplers: ['Euler a', 'DPM++ 2M'], schedulers: ['Karras'] });
});

// ---------- ComfyUI ----------

const OBJECT_INFO = {
  CheckpointLoaderSimple: { CheckpointLoaderSimple: { input: { required: { ckpt_name: [['ace_step_audio.safetensors', 'sdxl\\mine.safetensors']] } } } },
  UNETLoader: { UNETLoader: { input: { required: { unet_name: [['flux1-dev.safetensors']], weight_dtype: [['default']] } } } },
  KSampler: { KSampler: { input: { required: { sampler_name: [['euler', 'er_sde']], scheduler: ['COMBO', { options: ['normal', 'sgm_uniform'] }] } } } }
};

function comfyServer({ queueReply, history, onPrompt, running = false } = {}) {
  let polls = 0;
  const f = fakeFetch((url, init, n, body) => {
    const u = new URL(url);
    if (u.pathname.startsWith('/api/object_info/')) {
      const k = u.pathname.split('/').pop();
      return OBJECT_INFO[k] ? json(OBJECT_INFO[k]) : json({}, 404);
    }
    if (u.pathname === '/api/upload/image') return json({ name: 'storyforge-x.png', subfolder: '', type: 'input' });
    if (u.pathname === '/api/prompt') {
      if (onPrompt) onPrompt(body);
      return queueReply ? queueReply(body) : json({ prompt_id: 'P1', number: 1, node_errors: {} });
    }
    if (u.pathname === '/api/history/P1') {
      polls++;
      if (history) return history(polls);
      return json(polls < 2 ? {} : { P1: { status: { status_str: 'success', completed: true, messages: [] }, outputs: { 7: { images: [{ filename: 'StoryForge_0001.png', subfolder: '', type: 'output' }] } } } });
    }
    if (u.pathname === '/api/queue' && (init.method || 'GET') === 'GET') return json(running ? { queue_running: [[1, 'P1', {}]], queue_pending: [] } : { queue_running: [], queue_pending: [[1, 'P1', {}]] });
    if (u.pathname === '/api/queue' || u.pathname === '/api/interrupt') return json({});
    if (u.pathname === '/api/view') return image();
    return new Error(`unexpected ${url}`);
  });
  return f;
}

test('comfyui: every call goes to /api, also when the address already ends in it', () => {
  assert.equal(comfyApi('http://127.0.0.1:8188'), 'http://127.0.0.1:8188/api');
  assert.equal(comfyApi('http://127.0.0.1:7801/ComfyBackendDirect'), 'http://127.0.0.1:7801/ComfyBackendDirect/api');
  assert.equal(comfyApi('http://127.0.0.1:8188/api'), 'http://127.0.0.1:8188/api');
});

test('comfyui: built-in graph picks an image checkpoint, fills the numbers, polls history, fetches /view', async () => {
  let graph = null;
  const f = comfyServer({ onPrompt: (b) => { graph = b.prompt; } });
  const progress = [];
  const a = await generateImage(ctxFor(f, 'comfyui', { steps: 20, cfg: 5.5, sampler: 'er_sde' }), { prompt: 'a pier', negative: 'blurry', width: 770, height: 1030, seed: 42, pollMs: 0, onProgress: (p) => progress.push(p) });
  assert.equal(graph[1].inputs.ckpt_name, 'sdxl\\mine.safetensors', 'audio checkpoints are skipped');
  assert.equal(graph[2].inputs.text, 'a pier');
  assert.equal(graph[3].inputs.text, 'blurry');
  assert.deepEqual([graph[4].inputs.width, graph[4].inputs.height], [768, 1024], 'multiples of 16, as numbers');
  assert.equal(graph[5].inputs.seed, 42);
  assert.equal(graph[5].inputs.steps, 20);
  assert.equal(graph[5].inputs.cfg, 5.5);
  assert.equal(graph[5].inputs.sampler_name, 'er_sde');
  assert.equal(graph[5].inputs.scheduler, 'normal', 'built-in default');
  assert.equal(graph[5].inputs.denoise, 1);
  assert.equal(graph[4].class_type, 'EmptyLatentImage');
  const view = f.calls.find((c) => c.url.includes('/view?'));
  assert.equal(new URL(view.url).searchParams.get('filename'), 'StoryForge_0001.png');
  assert.equal(new URL(view.url).searchParams.get('type'), 'output');
  assert.ok(progress.length >= 1 && progress[0].queue === 1, 'queue position reported while pending');
  assert.equal(a.meta.workflow, 'built-in');
  assert.equal(a.meta.model, 'sdxl\\mine.safetensors');
  assert.deepEqual([a.width, a.height], [768, 1024]);
});

test('comfyui: image to image uploads the picture once under a content name and scales it to the asked size', async () => {
  let graph = null;
  const f = comfyServer({ onPrompt: (b) => { graph = b.prompt; } });
  const a = await generateImage(ctxFor(f, 'comfyui', { model: 'sdxl\\mine.safetensors' }), { prompt: 'p', width: 512, height: 768, seed: 1, pollMs: 0, init: { dataUrl: PNG_URL, strength: 0.45 } });
  const up = f.calls.find((c) => c.url.endsWith('/upload/image'));
  assert.ok(up.body instanceof FormData, 'multipart upload');
  assert.match(up.body.get('image').name, /^storyforge-[0-9a-f]{16}\.png$/);
  assert.equal(up.body.get('overwrite'), 'true');
  assert.equal(graph[4].class_type, 'LoadImage');
  assert.equal(graph[4].inputs.image, 'storyforge-x.png');
  assert.deepEqual([graph[8].inputs.width, graph[8].inputs.height], [512, 768]);
  assert.equal(graph[5].inputs.denoise, 0.45);
  assert.equal(graph[5].inputs.latent_image[0], '9');
  assert.ok(!f.calls.some((c) => c.url.includes('/object_info/')), 'model set: no list');
  assert.equal(a.meta.init, true);
});

test('comfyui: validation errors and execution errors are explained in plain words', async () => {
  const refused = comfyServer({
    queueReply: () => json({
      error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '' },
      node_errors: { 5: { class_type: 'KSampler', errors: [{ type: 'value_not_in_list', message: 'Value not in list', details: "sampler_name: 'bogus' not in [...]", extra_info: { input_name: 'sampler_name' } }] } }
    }, 400)
  });
  await assert.rejects(generateImage(ctxFor(refused, 'comfyui', { model: 'm', sampler: 'bogus' }), { prompt: 'x', pollMs: 0 }), (e) => {
    assert.equal(e.code, 'failed');
    assert.match(e.message, /^ComfyUI refused the workflow: Prompt outputs failed validation\. node 5 \(KSampler\): sampler_name: Value not in list/);
    return true;
  });
  const noClip = comfyServer({
    history: () => json({ P1: { status: { status_str: 'error', completed: false, messages: [['execution_error', { node_id: '3', node_type: 'CLIPTextEncode', exception_message: 'ERROR: clip input is invalid: None\n\nIf the clip is from a checkpoint loader node your checkpoint does not contain a valid clip or text encoder model.' }]] }, outputs: {} } })
  });
  await assert.rejects(generateImage(ctxFor(noClip, 'comfyui', { model: 'm' }), { prompt: 'x', pollMs: 0 }), (e) => /node 3 \(CLIPTextEncode\).*no text encoder or VAE inside.*Anima example/.test(e.message));
  assert.match(explainComfyErrors({ error: 'bad' }), /^ComfyUI refused the workflow: bad\.$/);
  assert.equal(explainComfyErrors(null), '');
  const empty = comfyServer({ history: () => json({ P1: { status: { status_str: 'success', completed: true, messages: [] }, outputs: {} } }) });
  await assert.rejects(generateImage(ctxFor(empty, 'comfyui', { model: 'm' }), { prompt: 'x', pollMs: 0 }), (e) => /without a picture/.test(e.message));
});

test('comfyui: abort deletes a pending job, interrupts a running one, both without the aborted signal', async () => {
  for (const running of [false, true]) {
    const ac = new AbortController();
    const f = comfyServer({ running, history: () => json({}) });
    const p = generateImage(ctxFor(f, 'comfyui', { model: 'm' }), { prompt: 'x', signal: ac.signal, pollMs: 5 });
    await tick();
    ac.abort();
    await assert.rejects(p, (e) => e.code === 'aborted');
    const del = f.calls.find((c) => c.url.endsWith('/queue') && c.method === 'POST');
    const intr = f.calls.find((c) => c.url.endsWith('/interrupt'));
    if (running) {
      assert.ok(intr && !del, 'running: interrupt');
      assert.deepEqual(intr.body, { prompt_id: 'P1' });
      assert.equal(intr.signal, undefined);
    } else {
      assert.ok(del && !intr, 'pending: delete from the queue');
      assert.deepEqual(del.body, { delete: ['P1'] });
    }
  }
});

test('comfyui: model list (checkpoints and diffusion models) and KSampler names', async () => {
  const ctx = ctxFor(comfyServer(), 'comfyui');
  const list = await listImageModels(ctx, 'comfyui');
  assert.deepEqual(list.map((m) => [m.name, m.kind]), [['ace_step_audio', 'checkpoint'], ['mine', 'checkpoint'], ['flux1-dev', 'diffusion']]);
  assert.deepEqual(await listImageSamplers(ctx, 'comfyui'), { samplers: ['euler', 'er_sde'], schedulers: ['normal', 'sgm_uniform'] });
  const down = fakeFetch(() => new TypeError('Failed to fetch'));
  await assert.rejects(listImageModels(ctxFor(down, 'comfyui'), 'comfyui'), (e) => e.code === 'network');
});

test('comfyui workflow: placeholders fill strings and numbers, validation explains what is missing', () => {
  const wf = {
    3: { class_type: 'KSampler', inputs: { seed: '%seed%', steps: '%steps%', cfg: '%cfg%', denoise: '%denoise%', start_at_step: '%start_step%', model: ['4', 0] } },
    4: { class_type: 'UNETLoader', inputs: { unet_name: '%model%' } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: 'masterpiece, %prompt%, %unknown%' } },
    9: { class_type: 'SaveImage', inputs: { images: ['3', 0], filename_prefix: 'x' } }
  };
  const v = validateWorkflow(JSON.stringify(wf));
  assert.equal(v.ok, true);
  assert.deepEqual(v.placeholders, ['prompt', 'seed', 'steps', 'cfg', 'model', 'denoise', 'start_step']);
  assert.ok(v.warnings.some((w) => /%unknown%/.test(w)));
  assert.ok(v.warnings.some((w) => /%width%/.test(w)));
  assert.equal(v.canImg2img, false);
  const filled = fillWorkflow(v.graph, { seed: 7, steps: '30', cfg: 4.5, denoise: 1, start_step: 0, model: 'flux.safetensors', prompt: 'a cat' });
  assert.strictEqual(filled[3].inputs.seed, 7);
  assert.strictEqual(filled[3].inputs.steps, 30, 'numeric placeholder becomes a number');
  assert.equal(filled[4].inputs.unet_name, 'flux.safetensors');
  assert.equal(filled[6].inputs.text, 'masterpiece, a cat, %unknown%');
  assert.deepEqual(filled[3].inputs.model, ['4', 0], 'links untouched');
  assert.equal(wf[3].inputs.seed, '%seed%', 'the source graph is not changed');
  // Errors
  assert.match(validateWorkflow('{nope').errors[0], /not valid JSON/);
  assert.match(validateWorkflow({ nodes: [], links: [] }).errors[0], /Export \(API\)/);
  assert.match(validateWorkflow('').errors[0], /empty/);
  const bad = validateWorkflow({ 1: { class_type: 'KSampler', inputs: { model: ['8', 0] } } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /node 8/.test(e)));
  assert.ok(bad.errors.some((e) => /%prompt%/.test(e)));
  assert.ok(bad.errors.some((e) => /SaveImage/.test(e)));
  assert.equal(validateWorkflow({ prompt: wf }).ok, true, 'a /prompt body is accepted');
  // The built-in graphs and the examples are valid workflows.
  for (const g of [COMFY_WORKFLOWS.txt2img, COMFY_WORKFLOWS.img2img, COMFY_WORKFLOW_EXAMPLES[0].txt2img, COMFY_WORKFLOW_EXAMPLES[0].img2img]) assert.equal(validateWorkflow(g).ok, true);
  assert.equal(validateWorkflow(COMFY_WORKFLOW_EXAMPLES[0].img2img).canImg2img, true);
});

test('comfyui user workflow: runs with the model placeholder, img2img workflow used for a starting picture, explained when invalid', async () => {
  let graph = null;
  const f = comfyServer({ onPrompt: (b) => { graph = b.prompt; } });
  const ex = COMFY_WORKFLOW_EXAMPLES[0];
  const conf = { model: 'Anima\\woomix.safetensors', profileId: 'anima-tags', workflow: JSON.stringify(ex.txt2img), workflowImg2img: JSON.stringify(ex.img2img) };
  const a = await generateImage(ctxFor(f, 'comfyui', conf), { prompt: 'adult woman', seed: 9, width: 768, height: 1024, pollMs: 0 });
  assert.equal(graph[1].inputs.ckpt_name, 'Anima\\woomix.safetensors');
  assert.equal(graph[4].inputs.shift, 3, 'profile shift');
  assert.equal(graph[8].inputs.scheduler, 'sgm_uniform');
  assert.match(graph[5].inputs.text, /^masterpiece, best quality, adult woman$/);
  assert.equal(a.meta.workflow, 'custom');
  const b = await generateImage(ctxFor(f, 'comfyui', conf), { prompt: 'p', seed: 9, pollMs: 0, init: { dataUrl: PNG_URL, strength: 0.5 } });
  assert.equal(graph[11].inputs.image, 'storyforge-x.png');
  assert.equal(graph[8].inputs.denoise, 0.5);
  assert.equal(b.meta.init, true);
  // Without an image-to-image workflow the starting picture is ignored, and the asset says so.
  const c = await generateImage(ctxFor(f, 'comfyui', { ...conf, workflowImg2img: '' }), { prompt: 'p', seed: 9, pollMs: 0, init: { dataUrl: PNG_URL, strength: 0.5 } });
  assert.equal(c.meta.init, false);
  assert.match(c.meta.initNote, /%image%/);
  await assert.rejects(generateImage(ctxFor(f, 'comfyui', { workflow: '{"nodes":[],"links":[]}' }), { prompt: 'p', pollMs: 0 }), (e) => /cannot run.*Export \(API\)/.test(e.message));
});

// ---------- cloud lists ----------

test('model lists: horde by worker count, openrouter image models, pollinations names; cached per context', async () => {
  const f = fakeFetch((url) => {
    if (url.includes('aihorde.net/api/v2/status/models')) return json([{ name: 'Small', count: 1, queued: 0 }, { name: 'Big', count: 9, queued: 2e6 }]);
    if (url.endsWith('/images/models')) return json({ data: [{ id: 'img/a', name: 'A' }] });
    if (url.includes('image.pollinations.ai/models')) return json(['flux', 'turbo']);
    return new Error(url);
  });
  const ctx = { settings: { roles: { image: null } }, fetchImpl: f };
  const h = await listImageModels(ctx, 'horde');
  assert.deepEqual(h.map((m) => m.id), ['Big', 'Small']);
  assert.match(h[0].hint, /9 workers/);
  assert.deepEqual((await listImageModels(ctx, 'openrouter')).map((m) => m.id), ['img/a']);
  assert.deepEqual((await listImageModels(ctx, 'pollinations')).map((m) => m.id), ['flux', 'turbo']);
  const n = f.calls.length;
  await listImageModels(ctx, 'horde');
  assert.equal(f.calls.length, n, 'cached');
  await listImageModels(ctx, 'horde', { refresh: true });
  assert.equal(f.calls.length, n + 1, 'refresh skips the cache');
  assert.deepEqual(await listImageModels(ctx, 'none'), []);
  const fallback = fakeFetch((url) => (url.endsWith('/images/models') ? json({}, 404) : json({ data: [{ id: 'txt', architecture: { output_modalities: ['text'] } }, { id: 'pic', architecture: { output_modalities: ['image', 'text'] } }] })));
  assert.deepEqual((await listImageModels({ settings: {}, fetchImpl: fallback }, 'openrouter')).map((m) => m.id), ['pic']);
});

// ---------- profiles and dialects ----------

test('resolveImageSettings: typed numbers win over the profile, A1111 names, Horde keeps only its own fields', () => {
  const s = { roles: { image: { providerId: 'swarmui', model: 'old' } }, imageProviders: { swarmui: { profileId: 'anima-tags', steps: 40, sampler: '' } } };
  const r = resolveImageSettings(s);
  assert.equal(r.providerId, 'swarmui');
  assert.equal(r.dialect, 'tags');
  assert.equal(r.params.steps, 40);
  assert.equal(r.params.sampler, 'euler');
  assert.equal(r.model, 'old', 'legacy role model still used when the provider has none');
  assert.equal(resolveImageSettings({ imageProviders: { swarmui: { profileId: 'anima-tags', dialect: 'natural' } } }, 'swarmui').dialect, 'natural');
  assert.equal(resolveImageSettings({ imageProviders: { a1111: { profileId: 'anima-tags' } } }, 'a1111').params.scheduler, 'SGM Uniform');
  const hz = resolveImageSettings({ imageProviders: { horde: { profileId: 'anima-tags' } } }, 'horde');
  assert.equal(hz.params.sampler, '');
  assert.equal(hz.params.steps, 28);
  const pz = resolveImageSettings({ imageProviders: { pollinations: { profileId: 'anima-tags' } } }, 'pollinations');
  assert.equal(pz.params.steps, null, 'no params for a provider without them');
  assert.equal(pz.negative, '', 'no negative for a provider without one');
  assert.equal(imageProfile('nope').id, 'auto');
});

test('tag dialect: character visual tags first and verbatim, then framing, expression, style; natural unchanged', () => {
  const project = { settings: { artStyleId: 'anime' }, world: {} };
  const entry = { id: 'c1', name: 'Isla', fields: { visual: 'adult woman, auburn hair tied back, grey eyes', pronouns: 'she/her' } };
  const nat = characterImageRequest(project, null, entry, { expression: 'happy' });
  const anime = ART_STYLES.find((s) => s.id === 'anime');
  assert.equal(nat.prompt, [entry.fields.visual, EXPRESSIONS[1].tags, IMAGE_FRAMES.portrait.prompt, anime.prompt].join(', '));
  const tags = characterImageRequest(project, null, entry, { expression: 'happy', dialect: 'tags' });
  assert.equal(tags.prompt, mergeTags(entry.fields.visual, IMAGE_FRAMES.portrait.tags, EXPRESSIONS[1].booru, anime.tags));
  assert.ok(tags.prompt.startsWith('adult woman, auburn hair tied back, grey eyes, solo, upper body'));
  assert.equal(composePrompt(tags.parts, 'natural'), nat.prompt, 'parts recompose to the natural prompt');
  // A character without visual tags gets a count tag in the tag dialect.
  assert.match(characterVisual({ fields: { pronouns: 'he/him', age: '45', appearance: 'Broad. Grey beard.' } }, { dialect: 'tags' }), /^1boy, middle-aged man, Broad, Grey beard/);
  const loc = locationImageRequest(project, null, { id: 'l1', name: 'Pier', fields: { visual: 'stone pier, fog' } }, { dialect: 'tags' });
  assert.ok(loc.prompt.startsWith('scenery, no humans') || loc.prompt.includes('stone pier'));
  const scene = ruleSceneRequest(project, null, { text: 'She waited. The tide came in.', cast: [entry], dialect: 'tags' });
  assert.ok(scene.prompt.startsWith(entry.fields.visual));
  assert.equal(mergeTags('a, B, c', 'b, d', ''), 'a, B, c, d');
});

test('generateImage recomposes parts in the provider dialect, adds the quality prefix once; raw sends as given', async () => {
  const f = swarmServer({ gen: { images: [PNG_URL] } });
  const ctx = ctxFor(f, 'swarmui', { model: 'm', profileId: 'anima-tags' });
  const entry = { id: 'c1', name: 'Isla', fields: { visual: 'adult woman, auburn hair' } };
  const req = characterImageRequest({ settings: {}, world: {} }, null, entry, {});
  const a = await generateImage(ctx, req);
  // Look lock: a profile with weights (anima-tags) leans on the identity tags.
  assert.ok(a.meta.prompt.startsWith('masterpiece, best quality, (adult woman:1.15), (auburn hair:1.15), solo, upper body'), a.meta.prompt);
  assert.equal(a.meta.dialect, 'tags');
  assert.equal(a.meta.profileId, 'anima-tags');
  // "Same again" (the gallery's request, rebuilt from the stored asset): the provider gets the
  // identical body, nothing is added twice.
  const again = await generateImage(ctx, repeatImageRequest(a, { providerId: 'swarmui' }));
  assert.equal(again.meta.prompt, a.meta.prompt);
  assert.equal(again.meta.negative, a.meta.negative);
  assert.equal(again.meta.seed, a.meta.seed);
  const [first, last] = f.calls.filter((c) => c.url.endsWith('GenerateText2Image')).map((c) => c.body);
  assert.deepEqual(last, first);
});

test('repeatImageRequest: raw from the record; model and numbers only on the same provider; old pictures fall back', () => {
  const asset = { prompt: 'shown', seed: 3, width: 512, height: 512, meta: { provider: 'comfyui', model: 'x.safetensors', seed: 9, steps: 20, cfg: 5, sampler: 'euler', scheduler: '', shift: null, width: 768, height: 1024, prompt: 'tags, here', negative: 'bad', init: true, initAssetId: 'ast_p', strength: 0.55 } };
  assert.deepEqual(repeatImageRequest(asset, { providerId: 'comfyui' }), { prompt: 'tags, here', negative: 'bad', raw: true, seed: 9, width: 768, height: 1024, steps: 20, cfg: 5, sampler: 'euler', model: 'x.safetensors', init: { assetId: 'ast_p', strength: 0.55 } });
  const other = repeatImageRequest(asset, { providerId: 'pollinations' });
  assert.equal(other.model, undefined);
  assert.equal(other.steps, undefined);
  assert.deepEqual(repeatImageRequest({ prompt: 'old', seed: 2, width: 640, height: 480 }, { providerId: 'horde', negative: 'style neg' }), { prompt: 'old', negative: 'style neg', raw: false, seed: 2, width: 640, height: 480 });
  assert.equal(repeatImageRequest({}, {}), null);
});

// ---------- look reference and meta ----------

test('look reference: sprites and re-poses come from the portrait with the same seed and visual tags', () => {
  const project = { settings: {}, world: {} };
  const withPortrait = { id: 'c9', name: 'Isla', imageAssetId: 'ast_portrait', fields: { visual: 'adult woman, auburn hair' } };
  const r = expressionImageRequest(project, null, withPortrait, 'angry');
  assert.deepEqual(r.init, { assetId: 'ast_portrait', strength: LOOK_REFERENCE.strength });
  assert.equal(r.seed, seedFor('c9'));
  assert.ok(r.prompt.startsWith('adult woman, auburn hair'));
  assert.ok(r.prompt.includes(EXPRESSIONS.find((e) => e.id === 'angry').tags));
  assert.equal(r.width, IMAGE_FRAMES.bust.width);
  assert.match(r.reference, /portrait/);
  assert.equal(characterImageRequest(project, null, withPortrait, { fromPortrait: true, strength: 0.3 }).init.strength, 0.3);
  assert.equal(characterImageRequest(project, null, withPortrait, {}).init, undefined, 'only when asked');
  assert.equal(expressionImageRequest(project, null, { ...withPortrait, imageAssetId: null }, 'sad').init, undefined, 'no portrait: plain request');
  const loc = locationImageRequest(project, null, { id: 'l', name: 'Pier', imageAssetId: 'ast_pier', fields: { visual: 'pier' } }, { fromPicture: true, extra: 'night, rain' });
  assert.equal(loc.init.assetId, 'ast_pier');
  assert.ok(loc.prompt.startsWith('pier, night, rain'));
});

test('asset meta records everything needed to repeat a picture; init from an asset id; ignored where unsupported', async () => {
  const f = swarmServer({ gen: { images: [PNG_URL] } });
  const store = { get: async (coll, id) => (coll === 'assets' && id === 'ast_p' ? { dataUrl: PNG_URL } : null) };
  const a = await generateImage(ctxFor(f, 'swarmui', { model: 'm', cfg: 6 }, { store }), { prompt: 'p', negative: 'n', seed: 4, width: 640, height: 960, init: { assetId: 'ast_p', strength: 0.5 }, reference: 'Isla: painted from the portrait' });
  for (const k of ['provider', 'model', 'seed', 'steps', 'cfg', 'sampler', 'width', 'height', 'prompt', 'negative', 'init']) assert.ok(k in a.meta, k);
  assert.deepEqual([a.meta.provider, a.meta.model, a.meta.seed, a.meta.cfg, a.meta.width, a.meta.height, a.meta.init, a.meta.initAssetId], ['swarmui', 'm', 4, 6, 640, 960, true, 'ast_p']);
  assert.equal(a.meta.reference, 'Isla: painted from the portrait');
  assert.equal(f.calls.find((c) => c.url.endsWith('GenerateText2Image')).body.initimage, PNG_URL);
  assert.equal(typeof a.meta.seconds, 'number');
  // Missing reference: painted from the prompt, and it says so.
  const b = await generateImage(ctxFor(f, 'swarmui', { model: 'm' }, { store }), { prompt: 'p', init: { assetId: 'ast_gone', strength: 0.5 } });
  assert.equal(b.meta.init, false);
  assert.match(b.meta.initNote, /not found/);
  // Pollinations cannot use a starting picture.
  const pol = fakeFetch(() => image());
  const c = await generateImage({ settings: { roles: { image: null } }, fetchImpl: pol }, { prompt: 'p', init: { dataUrl: PNG_URL, strength: 0.5 } });
  assert.equal(c.meta.init, false);
  assert.match(c.meta.initNote, /Pollinations cannot paint from a picture/);
  assert.equal(c.meta.steps, null);
});

// ---------- settings helpers and probe ----------

test('picture settings helpers keep the role model with its provider', () => {
  const s = { roles: { image: { providerId: 'pollinations', model: 'flux' } }, imageProviders: {} };
  setImageOption(s, 'pollinations', 'model', 'flux');
  setImageProvider(s, 'swarmui');
  assert.deepEqual(s.roles.image, { providerId: 'swarmui', model: '' }, 'the Pollinations model does not follow');
  setImageOption(s, 'swarmui', 'model', 'Anima/woomix.safetensors');
  assert.equal(s.roles.image.model, 'Anima/woomix.safetensors');
  setImageOption(s, 'swarmui', 'steps', '30');
  assert.strictEqual(s.imageProviders.swarmui.steps, 30);
  setImageOption(s, 'swarmui', 'steps', '');
  assert.ok(!('steps' in s.imageProviders.swarmui), 'cleared back to the profile');
  setImageProvider(s, 'pollinations');
  assert.equal(s.roles.image.model, 'flux');
  assert.equal(imageProviderOptions(s, 'comfyui'), s.imageProviders.comfyui);
});

test('findLocalImageServers asks the usual ports through the proxy and never throws', async () => {
  const f = fakeFetch((url) => {
    if (url.includes('127.0.0.1:7801/API/GetNewSession')) return json({ session_id: 'x' });
    if (url.includes('127.0.0.1:8188/api/system_stats')) return json({ system: { os: 'x' } });
    if (url.includes('127.0.0.1:7821')) return json({ error: { code: 'upstream_unreachable' } }, 502);
    return new TypeError('Failed to fetch');
  });
  const found = await findLocalImageServers({ settings: {}, fetchImpl: f, proxyBase: '/api/proxy' });
  assert.deepEqual(found.map((s) => [s.providerId, s.baseUrl]), [['swarmui', 'http://127.0.0.1:7801'], ['comfyui', 'http://127.0.0.1:8188']]);
  assert.ok(f.calls.every((c) => c.url.startsWith('/api/proxy/http/127.0.0.1:')), 'all through the launcher');
});

test('Automatic profile fits the local model family', async () => {
  const { detectImageProfile } = await import('../app/js/core/images-providers.js');
  assert.equal(detectImageProfile('Anima/Anime/woomixAnima_v180.safetensors').id, 'anima-tags');
  assert.equal(detectImageProfile('waiIllustriousSDXL_v15').id, 'sdxl-tags');
  assert.equal(detectImageProfile('flux1-dev-fp8').id, 'flux-natural');
  assert.equal(detectImageProfile('sd_xl_base_1.0 realism'), null, 'a photo SDXL model keeps sentences');
  assert.equal(detectImageProfile(''), null);
});

test('cut-out sprites: SwarmUI is asked to remove the background; other routes and a refusing server are not', async () => {
  const f = swarmServer({ gen: { images: [PNG_URL] } });
  const a = await generateImage(ctxFor(f, 'swarmui', { model: 'Anima/x.safetensors' }), { prompt: 'p', seed: 1, cutout: true });
  const g = f.calls.find((c) => c.url.endsWith('GenerateText2Image')).body;
  assert.equal(g.removebackground, true);
  assert.equal(a.meta.cutout, true);
  const plain = await generateImage(ctxFor(swarmServer({ gen: { images: [PNG_URL] } }), 'swarmui', { model: 'Anima/x.safetensors' }), { prompt: 'p', seed: 1 });
  assert.equal(plain.meta.cutout, false);
  // A SwarmUI without the extension refuses the option once; the picture is painted without it.
  let refused = 0;
  const base = swarmServer({ gen: { images: [PNG_URL] } });
  const picky = async (url, init = {}) => {
    if (String(url).endsWith('GenerateText2Image') && JSON.parse(init.body).removebackground) {
      refused++;
      return json({ error: 'Invalid value for parameter Remove Background: extension not installed' });
    }
    return base(url, init);
  };
  const b = await generateImage(ctxFor(picky, 'swarmui', { model: 'Anima/x.safetensors' }), { prompt: 'p', seed: 1, cutout: true });
  assert.equal(refused, 1);
  assert.equal(b.meta.cutout, false, 'the record says the background stayed');
});

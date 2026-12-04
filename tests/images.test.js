// Images: every provider against a fake fetch (request shapes, polling, progress, cancel, proxy
// retry, error codes), size fitting, prompt builders, the scene prompt with fallback and the
// living-preset picker.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  generateImage, ImageError, IMAGE_PROVIDERS, fitImageSize, blobToDataUrl, dataUrlToBytes, dataUrlMime, sniffMime,
  characterImageRequest, locationImageRequest, sceneImageRequest, seedFor, pickLivingPreset, characterVisual
} from '../app/js/core/images.js';
import { bytesToBase64 } from '../app/js/core/cards.js';
import { ART_STYLES, IMAGE_FRAMES, EXPRESSIONS } from '../app/js/data/visuals.js';
import { starterProject, fakeCtx } from './fixtures/world-project.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 9, 9]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

/** Fake fetch: routes(url, init, n) -> Response | Error (thrown). Records every call. */
function fakeFetch(route) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? (typeof init.body === 'string' ? safeJson(init.body) : init.body) : null, signal: init.signal });
    const r = await route(String(url), init, calls.length);
    if (r instanceof Error) throw r;
    return r;
  };
  f.calls = calls;
  return f;
}
function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });
const image = (bytes, type) => new Response(bytes, { status: 200, headers: type ? { 'content-type': type } : {} });
const ctxWith = (fetchImpl, settings = {}, extra = {}) => ({ settings: { roles: { image: null }, ...settings }, fetchImpl, ...extra });

test('IMAGE_PROVIDERS lists the seven providers with pollinations first and their capabilities', () => {
  assert.deepEqual(IMAGE_PROVIDERS.map((p) => p.id), ['pollinations', 'horde', 'openrouter', 'a1111', 'swarmui', 'comfyui', 'none']);
  for (const p of IMAGE_PROVIDERS) {
    for (const k of ['id', 'name', 'free', 'needsKey', 'local', 'note', 'caps']) assert.ok(k in p);
    for (const c of ['listModels', 'img2img', 'negative', 'params', 'needsModel']) assert.equal(typeof p.caps[c], 'boolean', `${p.id}.caps.${c}`);
  }
  const byId = Object.fromEntries(IMAGE_PROVIDERS.map((p) => [p.id, p.caps]));
  for (const id of ['a1111', 'swarmui', 'comfyui']) assert.ok(byId[id].img2img && byId[id].params && byId[id].listModels, id);
  assert.equal(byId.pollinations.img2img, false);
});

test('fitImageSize: horde anonymous budget, keyed limits, local multiples of 8', () => {
  const a = fitImageSize('horde', 1216, 832);
  assert.deepEqual(a, { width: 1024, height: 640 });
  const b = fitImageSize('horde', 2000, 2000);
  assert.deepEqual(b, { width: 1024, height: 1024 });
  const c = fitImageSize('horde', 1280, 720);
  assert.ok(c.width % 64 === 0 && c.height % 64 === 0 && c.width <= 1024 && c.width * c.height <= 1024 * 1024);
  const k = fitImageSize('horde', 1536, 1536, { keyed: true });
  assert.deepEqual(k, { width: 1536, height: 1536 });
  assert.deepEqual(fitImageSize('a1111', 771, 1003), { width: 768, height: 1000 });
  assert.deepEqual(fitImageSize('pollinations', 5000, 100), { width: 2048, height: 64 });
});

test('pollinations: GET with the documented query, blob -> data URL Asset', async () => {
  const f = fakeFetch(() => image(JPEG, 'image/jpeg'));
  const asset = await generateImage(ctxWith(f), { prompt: 'a lighthouse in fog, watercolour', width: 768, height: 1024, seed: 42 });
  const u = new URL(f.calls[0].url);
  assert.equal(u.origin + u.pathname.split('/').slice(0, 2).join('/'), 'https://image.pollinations.ai/prompt');
  assert.equal(decodeURIComponent(u.pathname.slice('/prompt/'.length)), 'a lighthouse in fog, watercolour');
  for (const [k, v] of Object.entries({ width: '768', height: '1024', seed: '42', nologo: 'true', private: 'true', model: '' })) assert.equal(u.searchParams.get(k), v, k);
  assert.equal(asset.kind, 'asset');
  assert.equal(asset.provider, 'pollinations');
  assert.equal(asset.mime, 'image/jpeg');
  assert.ok(asset.dataUrl.startsWith('data:image/jpeg;base64,'));
  assert.deepEqual(Array.from(dataUrlToBytes(asset.dataUrl)), Array.from(JPEG));
  assert.equal(asset.width, 768);
  assert.equal(asset.height, 1024);
  assert.equal(asset.prompt, 'a lighthouse in fog, watercolour');
  assert.ok(asset.id && asset.createdAt);
  const withModel = fakeFetch(() => image(PNG, 'image/png'));
  await generateImage(ctxWith(withModel, { roles: { image: { providerId: 'pollinations', model: 'flux' } } }), { prompt: 'x', seed: 1 });
  assert.equal(new URL(withModel.calls[0].url).searchParams.get('model'), 'flux');
  const text = fakeFetch(() => new Response('{"error":"bad"}', { headers: { 'content-type': 'application/json' } }));
  await assert.rejects(generateImage(ctxWith(text), { prompt: 'x' }), (e) => e instanceof ImageError && e.code === 'failed');
});

test('horde: async submit, polling with progress, base64 webp result', async () => {
  let checks = 0;
  const f = fakeFetch((url, init) => {
    if (url.endsWith('/generate/async')) return json({ id: 'job1' }, 202);
    if (url.includes('/generate/check/job1')) {
      checks++;
      return json(checks < 3 ? { done: false, wait_time: 30 - checks * 10, queue_position: 3 - checks, is_possible: true } : { done: true, wait_time: 0, queue_position: 0 });
    }
    if (url.includes('/generate/status/job1') && init.method === 'GET') return json({ generations: [{ img: bytesToBase64(WEBP), seed: '7' }] });
    return new Error(`unexpected ${url}`);
  });
  const progress = [];
  const asset = await generateImage(ctxWith(f, { roles: { image: { providerId: 'horde', model: 'AlbedoBase XL' } } }), {
    prompt: 'a knight', negative: 'blurry', width: 1216, height: 832, seed: 7, pollMs: 0, onProgress: (p) => progress.push(p)
  });
  const submit = f.calls[0];
  assert.equal(submit.method, 'POST');
  assert.equal(submit.url, 'https://aihorde.net/api/v2/generate/async');
  assert.equal(submit.headers.apikey, '0000000000');
  assert.match(submit.headers['Client-Agent'], /^StoryForge:/);
  assert.deepEqual(submit.body, {
    prompt: 'a knight ### blurry', params: { width: 1024, height: 640, steps: 24, n: 1, seed: '7' },
    nsfw: true, censor_nsfw: false, r2: false, models: ['AlbedoBase XL']
  });
  assert.equal(checks, 3);
  assert.deepEqual(progress.map((p) => [p.wait, p.queue, p.done]), [[20, 2, false], [10, 1, false], [0, 0, true]]);
  assert.equal(asset.mime, 'image/webp');
  assert.equal(asset.width, 1024);
  assert.equal(asset.height, 640);
  assert.equal(asset.provider, 'horde');
  // A key replaces the anonymous one.
  const g = fakeFetch((url) => (url.endsWith('/async') ? json({ id: 'j' }) : url.includes('/check/') ? json({ done: true }) : json({ generations: [{ img: bytesToBase64(PNG) }] })));
  await generateImage(ctxWith(g, { roles: { image: { providerId: 'horde', model: '' } } }, { getKey: (id) => (id === 'horde' ? 'mykey' : '') }), { prompt: 'x', pollMs: 0 });
  assert.equal(g.calls[0].headers.apikey, 'mykey');
  assert.deepEqual(g.calls[0].body.models, []);
});

test('horde: cancel stops polling and deletes the job', async () => {
  const ac = new AbortController();
  let checks = 0;
  const f = fakeFetch((url, init) => {
    if (url.endsWith('/generate/async')) return json({ id: 'job9' });
    if (url.includes('/generate/check/')) {
      checks++;
      return json({ done: false, wait_time: 99, queue_position: 50 });
    }
    if (init.method === 'DELETE') return json({ ok: true });
    return new Error('unexpected');
  });
  await assert.rejects(
    generateImage(ctxWith(f, { roles: { image: { providerId: 'horde' } } }), { prompt: 'x', pollMs: 5, signal: ac.signal, onProgress: () => ac.abort() }),
    (e) => e instanceof ImageError && e.code === 'aborted'
  );
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(checks, 1, 'no polling after cancel');
  const del = f.calls.find((c) => c.method === 'DELETE');
  assert.ok(del, 'DELETE sent');
  assert.equal(del.url, 'https://aihorde.net/api/v2/generate/status/job9');
  assert.equal(del.signal, undefined, 'the DELETE does not carry the aborted signal');
  // A faulted job fails cleanly.
  const bad = fakeFetch((url) => (url.endsWith('/async') ? json({ id: 'b' }) : json({ faulted: true })));
  await assert.rejects(generateImage(ctxWith(bad, { roles: { image: { providerId: 'horde' } } }), { prompt: 'x', pollMs: 0 }), (e) => e.code === 'failed');
});

test('openrouter: b64_json and url results, key required', async () => {
  const settings = { roles: { image: { providerId: 'openrouter', model: 'img-model' } }, providers: [{ id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' }] };
  const getKey = (id) => (id === 'openrouter' ? 'sk-or' : '');
  const f = fakeFetch(() => json({ data: [{ b64_json: bytesToBase64(PNG) }] }));
  const a = await generateImage(ctxWith(f, settings, { getKey }), { prompt: 'a pier', width: 1024, height: 768 });
  assert.equal(f.calls[0].url, 'https://openrouter.ai/api/v1/images');
  assert.equal(f.calls[0].headers.Authorization, 'Bearer sk-or');
  assert.deepEqual(f.calls[0].body, { model: 'img-model', prompt: 'a pier', size: '1024x768' });
  assert.equal(a.mime, 'image/png');
  const g = fakeFetch((url) => (url.endsWith('/images') ? json({ data: [{ url: 'https://cdn.example/x.webp' }] }) : image(WEBP, 'image/webp')));
  const b = await generateImage(ctxWith(g, settings, { getKey }), { prompt: 'a pier' });
  assert.equal(g.calls[1].url, 'https://cdn.example/x.webp');
  assert.equal(b.mime, 'image/webp');
  await assert.rejects(generateImage(ctxWith(f, settings), { prompt: 'x' }), (e) => e.code === 'auth');
});

test('a1111: txt2img request shape and base64 png', async () => {
  const f = fakeFetch(() => json({ images: [bytesToBase64(PNG)] }));
  const a = await generateImage(ctxWith(f, { roles: { image: { providerId: 'a1111' } }, imageProviders: { a1111: { baseUrl: 'http://127.0.0.1:7861/' } } }), {
    prompt: 'castle', negative: 'text', width: 768, height: 1152, seed: 5
  });
  assert.equal(f.calls[0].url, 'http://127.0.0.1:7861/sdapi/v1/txt2img');
  assert.deepEqual(f.calls[0].body, { prompt: 'castle', negative_prompt: 'text', width: 768, height: 1152, steps: 24, seed: 5 });
  assert.equal(a.mime, 'image/png');
  assert.equal(a.provider, 'a1111');
});

test('swarmui: session, generate, then fetch the image path', async () => {
  const f = fakeFetch((url) => {
    if (url.endsWith('/API/GetNewSession')) return json({ session_id: 'S1' });
    if (url.endsWith('/API/GenerateText2Image')) return json({ images: ['View/local/raw/2026-12-04/img.png'] });
    if (url.endsWith('/View/local/raw/2026-12-04/img.png')) return image(PNG, 'image/png');
    return new Error(`unexpected ${url}`);
  });
  const a = await generateImage(ctxWith(f, { roles: { image: { providerId: 'swarmui', model: 'sdxl' } } }), { prompt: 'marsh', negative: 'people', width: 1280, height: 720, seed: 3 });
  assert.equal(f.calls[0].url, 'http://127.0.0.1:7801/API/GetNewSession');
  assert.deepEqual(f.calls[1].body, { session_id: 'S1', images: 1, prompt: 'marsh', negativeprompt: 'people', width: 1280, height: 720, model: 'sdxl', seed: 3 });
  assert.equal(f.calls[2].url, 'http://127.0.0.1:7801/View/local/raw/2026-12-04/img.png');
  assert.equal(a.mime, 'image/png');
  const err = fakeFetch((url) => (url.endsWith('GetNewSession') ? json({ session_id: 'S' }) : json({ error: 'Model not found' })));
  await assert.rejects(generateImage(ctxWith(err, { roles: { image: { providerId: 'swarmui' } } }), { prompt: 'x' }), (e) => e.code === 'failed' && /Model not found/.test(e.message));
});

test('a blocked direct fetch is retried once through the proxy; local servers go straight through it', async () => {
  const f = fakeFetch((url, init, n) => (n === 1 ? new TypeError('Failed to fetch') : image(PNG, 'image/png')));
  const ctx = ctxWith(f, {}, { proxyBase: '/api/proxy' });
  await generateImage(ctx, { prompt: 'x', seed: 1 });
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1].url, /^\/api\/proxy\/https\/image\.pollinations\.ai\/prompt\/x\?/);
  // The origin that needed the proxy goes straight to it next time (one request, not two).
  await generateImage(ctx, { prompt: 'y', seed: 1 });
  assert.equal(f.calls.length, 3);
  assert.match(f.calls[2].url, /^\/api\/proxy\/https\/image\.pollinations\.ai\//);
  // Local servers with the launcher: one request through the proxy, like local text providers.
  const local = fakeFetch(() => json({ images: [bytesToBase64(PNG)] }));
  await generateImage(ctxWith(local, { roles: { image: { providerId: 'a1111' } } }, { proxyBase: '/api/proxy' }), { prompt: 'x', seed: 1 });
  assert.equal(local.calls.length, 1);
  assert.equal(local.calls[0].url, '/api/proxy/http/127.0.0.1:7860/sdapi/v1/txt2img');
  // useProxy: false goes direct first.
  const direct = fakeFetch(() => json({ images: [bytesToBase64(PNG)] }));
  await generateImage(ctxWith(direct, { roles: { image: { providerId: 'a1111' } }, imageProviders: { a1111: { useProxy: false } } }, { proxyBase: '/api/proxy' }), { prompt: 'x', seed: 1 });
  assert.equal(direct.calls[0].url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
  const noProxy = fakeFetch(() => new TypeError('Failed to fetch'));
  await assert.rejects(generateImage(ctxWith(noProxy, { roles: { image: { providerId: 'a1111' } } }), { prompt: 'x' }), (e) => e.code === 'network');
  assert.equal(noProxy.calls.length, 1);
  const bothFail = fakeFetch(() => new TypeError('Failed to fetch'));
  await assert.rejects(generateImage(ctxWith(bothFail, {}, { proxyBase: '/api/proxy' }), { prompt: 'x' }), (e) => e.code === 'network');
  assert.equal(bothFail.calls.length, 2);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(generateImage(ctxWith(f, {}, { proxyBase: '/api/proxy' }), { prompt: 'x', signal: ac.signal }), (e) => e.code === 'aborted');
});

test('HTTP errors map to ImageError codes', async () => {
  const cases = [[401, 'auth'], [403, 'auth'], [429, 'rate_limit'], [500, 'failed'], [404, 'failed']];
  for (const [status, code] of cases) {
    const f = fakeFetch(() => json({ message: 'nope' }, status, status === 429 ? { 'retry-after': '12' } : {}));
    await assert.rejects(generateImage(ctxWith(f), { prompt: 'x' }), (e) => {
      assert.equal(e.code, code);
      assert.equal(e.status, status);
      if (status === 429) assert.equal(e.retryAfter, 12);
      return true;
    });
  }
  await assert.rejects(generateImage(ctxWith(fakeFetch(() => null), { roles: { image: { providerId: 'none' } } }), { prompt: 'x' }), (e) => e.code === 'none');
  await assert.rejects(generateImage(ctxWith(fakeFetch(() => null)), { prompt: '  ' }), (e) => e.code === 'failed');
});

test('blobToDataUrl works in Node; mime from type or magic bytes', async () => {
  assert.equal(await blobToDataUrl(new Blob([PNG], { type: 'image/png' })), `data:image/png;base64,${bytesToBase64(PNG)}`);
  assert.ok((await blobToDataUrl(new Blob([WEBP]))).startsWith('data:image/webp;base64,'));
  assert.equal(sniffMime(JPEG), 'image/jpeg');
  assert.equal(dataUrlMime('data:image/gif;base64,AAAA'), 'image/gif');
  assert.deepEqual(Array.from(dataUrlToBytes(`data:image/png;base64,${bytesToBase64(PNG)}`)), Array.from(PNG));
});

test('characterImageRequest and locationImageRequest are pure and stable', () => {
  const p = starterProject('saltmarsh-lane');
  const maren = p.codex.find((e) => e.id === 'chr-maren-holt');
  const req = characterImageRequest(p, null, maren, { expression: 'happy', artStyleId: 'watercolor' });
  const style = ART_STYLES.find((s) => s.id === 'watercolor');
  assert.ok(req.prompt.startsWith(maren.fields.visual));
  assert.ok(req.prompt.includes(EXPRESSIONS.find((e) => e.id === 'happy').tags));
  assert.ok(req.prompt.includes(IMAGE_FRAMES.portrait.prompt));
  assert.ok(req.prompt.includes(style.prompt));
  assert.equal(req.negative, style.negative);
  assert.equal(req.width, 768);
  assert.equal(req.height, 1024);
  assert.equal(req.seed, seedFor(maren.id));
  assert.deepEqual(characterImageRequest(p, null, maren, { expression: 'happy', artStyleId: 'watercolor' }), req);
  const sprite = characterImageRequest(p, { get: (kind, id) => (kind === 'artStyle' ? { id, name: 'Mine', prompt: 'my style', negative: 'my neg' } : null) }, maren, { frame: 'sprite' });
  assert.equal(sprite.height, 1152);
  assert.match(sprite.prompt, /my style$/);
  assert.equal(sprite.negative, 'my neg');
  // No visual tags: built from age, pronouns and appearance.
  const bare = { id: 'x', name: 'Nell', fields: { age: '45', pronouns: 'she/her', species: 'human', appearance: 'Short and round. Grey braid. Always smiling.', visual: '' } };
  assert.match(characterVisual(bare), /^middle-aged woman, Short and round, Grey braid/);
  const loc = p.codex.find((e) => e.id === 'loc-the-harbour');
  const lr = locationImageRequest(p, null, loc, {});
  assert.ok(lr.prompt.startsWith(loc.fields.visual));
  assert.equal(lr.width, 1280);
  assert.equal(lr.height, 720);
  assert.equal(lr.seed, seedFor(loc.id));
  assert.ok(seedFor('a') > 0 && seedFor('a') < 2 ** 31 && seedFor('a') !== seedFor('b'));
});

test('sceneImageRequest uses image.prompt and falls back to rules', async () => {
  const p = starterProject('saltmarsh-lane');
  const text = 'Maren set the glass down. Outside, the fog had swallowed the harbour. Somewhere a gull cried.';
  const ctx = fakeCtx({ 'image.prompt': { prompt: 'woman behind a pub bar, fog at the window', negative: 'crowd' } });
  const r = await sceneImageRequest(ctx, p, { text, castIds: ['chr-tobias-renn'], artStyleId: 'noir' });
  assert.equal(r.source, 'model');
  assert.match(r.prompt, /^woman behind a pub bar, fog at the window, film noir/);
  assert.match(r.negative, /^crowd, colour/);
  assert.equal(r.width, IMAGE_FRAMES.scene.width);
  const vars = ctx.calls[0].opts.vars;
  assert.match(vars.castVisuals, /Tobias Renn: adult man/);
  assert.match(vars.castVisuals, /Maren Holt: adult woman/, 'named in the text');
  assert.match(vars.style, /^Noir: /);
  assert.match(vars.tagBank, /^SEX: vaginal_sex, /m, 'an unbound story gets the adult tag bank');
  assert.match(vars.tagBank, /^CLOTHES FAIL: visible_camel_toe/m);
  const tame = fakeCtx({ 'image.prompt': { prompt: 'a pub', negative: '' } });
  await sceneImageRequest(tame, { ...p, settings: { ...p.settings, ratingId: 'all-ages' } }, { text, artStyleId: 'noir' });
  assert.equal(tame.calls[0].opts.vars.tagBank, '', 'an all-ages story does not');
  const failing = fakeCtx({ 'image.prompt': new Error('model down') });
  const f = await sceneImageRequest(failing, p, { text, artStyleId: 'noir' });
  assert.equal(f.source, 'rules');
  assert.match(f.error, /model down/);
  assert.match(f.prompt, /^Maren set the glass down\. Outside, the fog had swallowed the harbour\./);
  assert.match(f.prompt, /dark auburn hair/);
  assert.match(f.prompt, /film noir/);
  assert.equal(f.livingPresetId, 'dread', 'fog picks the dread preset');
  const none = fakeCtx({});
  const n = await sceneImageRequest(none, p, { text, useModel: false });
  assert.equal(n.source, 'rules');
  assert.equal(none.calls.length, 0);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(sceneImageRequest(fakeCtx({ 'image.prompt': () => { const e = new Error('Aborted'); e.code = 'aborted'; return e; } }), p, { text, signal: ac.signal }), (e) => e.code === 'aborted');
});

test('pickLivingPreset scores whole-word hints', () => {
  assert.equal(pickLivingPreset('Rain against the window, a storm rolling in'), 'storm');
  assert.equal(pickLivingPreset('candle light, a hearth fire'), 'firelit');
  assert.equal(pickLivingPreset('SNOW on the roofs'), 'winter');
  assert.equal(pickLivingPreset('raining cats'), 'gentle', 'raining is not the word rain');
  assert.equal(pickLivingPreset(''), 'gentle');
  assert.equal(pickLivingPreset('neon arcade in the rain, neon signs'), 'neon-night', 'more hits win');
  assert.equal(pickLivingPreset('close-up portrait of a face'), 'portrait');
  assert.equal(pickLivingPreset('fire in the snow'), 'winter', 'ties go to the earlier hint');
});

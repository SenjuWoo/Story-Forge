// Look lock (0.3.0): identity vs outfit, identity pressure (weights, opposites, solo negative),
// per-character LoRAs on every route, the face pass, reference choice, the colour look check and
// automatic repaint, reference sheets, living frames, place variants, picture to video, and the
// feature probe. Fake fetches only; no server, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  generateImage, listImageLoras, probeImageFeatures, videoSupport, generateVideo, imageCaps,
  characterImageRequest, expressionImageRequest, locationImageRequest, ruleSceneRequest, sceneImageRequest, subjectsBy, shapeRequest, seedFor,
  classifyTag, splitVisual, lookOf, setLook, setReference, characterSubject, outfitLeftovers, oppositesFor, lookNegative, weightTag, applyWeights,
  referenceFor, referenceStrength, lookSettings, currentOutfit, normLoras, loraName, swarmPromptText, videoFamily,
  oklab, colourSignature, signatureSimilarity, compareLook, repaintSeed, scoreLook, lockLook, askLook,
  linkAsset, linkedAsset, livingFramesFor, referenceSheetRequests, livingFramesRequest, placeVariantRequest, setPlaceVariant, placePictureFor
} from '../app/js/core/images.js';
import { withLoras } from '../app/js/core/images-comfy.js';
import { bytesToBase64 } from '../app/js/core/cards.js';
import { newEntry } from '../app/js/core/schema.js';
import {
  LOOK_REFERENCE, LOOK_SETTINGS, LOOK_CHECK, LIVING_FRAMES, REFERENCE_VIEWS, PLACE_VARIANTS, FACE_PASS, IMAGE_PROFILES
} from '../app/js/data/visuals.js';
import { TASKS } from '../app/js/data/tasks.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_URL = `data:image/png;base64,${bytesToBase64(PNG)}`;
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);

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
    calls.push({ url: String(url), method: init.method || 'GET', body });
    const r = await route(String(url), init, body);
    if (r instanceof Error) throw r;
    return r;
  };
  f.calls = calls;
  return f;
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const bytes = (b, type) => new Response(b, { status: 200, headers: { 'content-type': type } });
const ctxFor = (fetchImpl, providerId, conf = {}, { settings = {}, ...extra } = {}) => ({
  settings: { roles: { image: { providerId, model: '' } }, imageProviders: { [providerId]: conf }, ...settings },
  fetchImpl, loadAsset: async () => PNG_URL, ...extra
});

const ISLA = () => ({
  id: 'c1', type: 'character', name: 'Isla',
  fields: { pronouns: 'she/her', visual: '1girl, adult woman, dark auburn hair, grey eyes, freckles, rolled sleeves, apron, burn scar on left forearm' }
});

function swarm({ files = [{ name: 'Anima/woomix.safetensors', title: 'woomix', architecture: 'anima', loaded: true }], loras = [], gen } = {}) {
  return fakeFetch((url, init, body) => {
    if (url.endsWith('/API/GetNewSession')) return json({ session_id: 'S1' });
    if (url.endsWith('/API/ListModels')) return json({ folders: [], files: body.subtype === 'LoRA' ? loras : files });
    if (url.endsWith('/API/GenerateText2Image')) return gen ? gen(body) : json({ images: ['View/local/raw/a.png'] });
    if (url.endsWith('/API/InterruptAll')) return json({ success: true });
    if (url.includes('/View/')) return url.endsWith('.webm') ? bytes(WEBM, 'application/octet-stream') : bytes(PNG, 'image/png');
    return new Error(`unexpected ${url}`);
  });
}

// ---------- identity vs outfit ----------

test('classifier: hair, eyes, body and marks are identity; clothes, held things and accessories are outfit', () => {
  for (const t of ['1girl', 'adult woman', 'dark auburn hair', 'grey eyes', 'freckles', 'burn scar on left forearm', 'tall', 'pointy ears']) assert.equal(classifyTag(t), 'identity', t);
  for (const t of ['rolled sleeves', 'apron', 'black evening dress', 'holding a lantern', 'pearl necklace', 'leather boots']) assert.equal(classifyTag(t), 'outfit', t);
  // the head decides: "hair ribbon" is worn, "ribbon in hair" too, "hair over one eye" is identity
  assert.equal(classifyTag('red hair ribbon'), 'outfit');
  assert.equal(classifyTag('unknown words here'), 'identity');
  const s = splitVisual(ISLA().fields.visual);
  assert.deepEqual(s.outfit, ['rolled sleeves', 'apron']);
  assert.ok(s.identity.includes('burn scar on left forearm') && s.identity.includes('1girl'));
});

test('lookOf derives identity and the default outfit from fields.visual; setLook composes the visual back; a hand edit wins', () => {
  const e = ISLA();
  const l = lookOf(e);
  assert.equal(l.saved, false);
  assert.equal(l.outfits[0].id, 'default');
  assert.equal(l.outfits[0].tags, 'rolled sleeves, apron');
  setLook(e, { outfits: [...l.outfits, { id: 'gala', name: 'Gala', tags: 'black evening dress, pearl necklace' }], negative: 'glasses', loras: [{ name: 'Isla_v2.safetensors', weight: 0.7 }], triggerWords: 'islachar' });
  const after = lookOf(e);
  assert.equal(after.saved, true);
  assert.equal(e.fields.visual, `${l.identity}, rolled sleeves, apron`);
  assert.equal(e.fields.look.composed, e.fields.visual);
  assert.deepEqual(after.loras, [{ name: 'Isla_v2.safetensors', weight: 0.7 }]);
  // editing the visual line by hand drops back to derived (the editor's outfits stay)
  e.fields.visual = '1girl, adult woman, silver hair, blue coat';
  const hand = lookOf(e);
  assert.equal(hand.saved, false);
  assert.equal(hand.identity, '1girl, adult woman, silver hair');
  assert.ok(hand.outfits.some((o) => o.id === 'gala'));
  // the schema default for a new character is an empty look
  assert.deepEqual(newEntry('character', { name: 'X' }).fields.look, {});
});

test('outfitId: identity + the chosen outfit, default-outfit leftovers in the negative, stronger repaint, trigger words first', () => {
  const e = ISLA();
  setLook(e, { outfits: [...lookOf(e).outfits, { id: 'gala', name: 'Gala', tags: 'black evening dress, pearl necklace' }], triggerWords: 'islachar' });
  e.imageAssetId = 'ast_portrait';
  const def = characterSubject(e, { dialect: 'tags' });
  assert.ok(def.line.startsWith('islachar, 1girl'));
  assert.equal(def.outfitId, 'default');
  const gala = characterSubject(e, { dialect: 'tags', outfitId: 'gala' });
  assert.ok(gala.line.includes('black evening dress') && !gala.line.includes('apron'));
  assert.equal(outfitLeftovers(e, 'gala'), 'rolled sleeves, apron');
  const none = characterSubject(e, { dialect: 'tags', outfitId: 'none' });
  assert.ok(none.line.includes('nude'));
  const req = characterImageRequest({ settings: {}, world: {} }, null, e, { dialect: 'tags', outfitId: 'gala', fromPortrait: true });
  assert.equal(req.outfitId, 'gala');
  assert.ok(req.negative.includes('apron'));
  assert.equal(req.init.strength, LOOK_REFERENCE.outfitChange);
  assert.equal(req.lookCheck.referenceAssetId, 'ast_portrait');
  const ex = expressionImageRequest({ settings: {}, world: {} }, null, e, 'happy', { dialect: 'tags', outfitId: 'gala' });
  assert.ok(ex.prompt.includes('black evening dress'));
  assert.equal(currentOutfit({ outfits: { c1: 'gala' } }, 'c1'), 'gala');
  assert.equal(currentOutfit({}, 'c1'), '');
  // scenes: each character in their outfit
  const scene = ruleSceneRequest({ settings: {}, world: {} }, null, { text: 'Isla walked in.', cast: [e], dialect: 'tags', outfits: { c1: 'gala' } });
  assert.ok(scene.prompt.includes('black evening dress'));
  assert.equal(subjectsBy([e], { outfits: { c1: 'gala' } }).looks[0].outfitId, 'gala');
});

// ---------- identity pressure ----------

test('opposites: other hair and eye colours, heterochromia, the other hair length; never what the identity shows', () => {
  const o = oppositesFor(['1girl', 'long red hair', 'green eyes']);
  assert.ok(o.some((t) => /blonde/.test(t)), 'other hair colours');
  assert.ok(o.some((t) => /blue eyes/.test(t)), 'other eye colours');
  assert.ok(o.includes('heterochromia'));
  assert.ok(o.some((t) => /short hair/.test(t)), 'other length');
  assert.ok(!o.some((t) => /red hair|green eyes|long hair/.test(t)));
  assert.deepEqual(oppositesFor(['1girl', 'red dress']), [], 'a colour outside a hair/eye tag is not hair colour');
  assert.ok(!oppositesFor(['heterochromia', 'blue eyes', 'green eyes']).includes('heterochromia'));
});

test('look negative: solo tags only with exactly one character; opposites only what the whole cast shares; own negative', () => {
  const a = characterSubject({ id: 'a', fields: { visual: '1girl, adult woman, red hair, green eyes' }, name: 'A' }, { dialect: 'tags' });
  const b = characterSubject({ id: 'b', fields: { visual: '1girl, adult woman, blonde hair, green eyes', look: {} }, name: 'B' }, { dialect: 'tags' });
  const one = lookNegative([a]);
  assert.ok(one.includes('2girls'));
  const two = lookNegative([a, b]);
  assert.ok(!two.includes('2girls'), 'no solo negative with two characters');
  assert.ok(!/blonde/.test(two) && !/red hair/.test(two), 'never push a cast member\'s hair away');
  assert.ok(/blue eyes/.test(two), 'shared green eyes still push blue away');
  assert.equal(lookNegative([a], { pressure: false }), '');
  const withOwn = { ...a, negative: 'glasses' };
  assert.ok(lookNegative([withOwn], { pressure: false }).includes('glasses'));
});

test('weights: only on profiles that read them, only identity tags, count and mood tags left alone, parentheses escaped', () => {
  assert.equal(IMAGE_PROFILES.find((p) => p.id === 'anima-tags').weights, true);
  assert.equal(IMAGE_PROFILES.find((p) => p.id === 'flux-natural').weights, false);
  assert.equal(weightTag('hair (red)', 1.2), '(hair \\(red\\):1.2)');
  const look = characterSubject(ISLA(), { dialect: 'tags' });
  const w = applyWeights('1girl, adult woman, dark auburn hair, apron, smiling', [look], 1.15);
  assert.ok(w.startsWith('1girl, (adult woman:1.15), (dark auburn hair:1.15), apron'));
  const req = characterImageRequest({ settings: {}, world: {} }, null, ISLA(), { dialect: 'tags' });
  const on = shapeRequest(req, { dialect: 'tags', weights: true, caps: {} });
  assert.ok(on.prompt.includes('(grey eyes:1.15)'));
  const off = shapeRequest(req, { dialect: 'tags', weights: false, caps: {} });
  assert.ok(!off.prompt.includes(':1.15'));
  const noPressure = shapeRequest(req, { dialect: 'tags', weights: true, caps: {}, look: lookSettings({ imageLook: { pressure: false } }) });
  assert.ok(!noPressure.prompt.includes(':1.15') && !noPressure.negative.includes('2girls'));
  assert.ok(on.negative.includes('2girls'), 'solo negative');
});

test('look settings: defaults from data, each value checked', () => {
  assert.deepEqual(lookSettings(null), { ...LOOK_SETTINGS });
  const s = lookSettings({ imageLook: { weight: 9, faceFix: 'maybe', lookCheck: 'model', repaints: -3 } });
  assert.equal(s.weight, 1.6);
  assert.equal(s.faceFix, 'auto');
  assert.equal(s.lookCheck, 'model');
  assert.equal(s.repaints, 0);
});

// ---------- LoRAs ----------

test('LoRA names per route and the SwarmUI prompt order (prompt, LoRAs, face segment)', () => {
  assert.deepEqual(normLoras([{ name: ' a ', weight: 5 }, 'b', { name: 'a' }]), [{ name: 'a', weight: 2 }, { name: 'b', weight: 0.8 }]);
  assert.equal(loraName('Anima/Styles/x.safetensors', 'swarmui'), 'Anima/Styles/x');
  assert.equal(loraName('Anima/Styles/x.safetensors', 'a1111'), 'x');
  assert.equal(loraName('Anima\\x.safetensors', 'comfyui'), 'Anima\\x.safetensors');
  const F = FACE_PASS.swarm;
  assert.equal(swarmPromptText('1girl, red hair', [{ name: 'S/x.safetensors', weight: 0.7 }], { prompt: '1girl, red hair' }),
    `1girl, red hair <lora:S/x:0.7> <segment:${F.target},${F.creativity},${F.threshold}> 1girl, red hair`);
  assert.equal(swarmPromptText('a', [], null), 'a');
});

test('swarmui: a character\'s LoRAs and trigger words reach the prompt; no LoRA capability, no LoRA', async () => {
  assert.equal(imageCaps('swarmui').lora, true);
  assert.equal(imageCaps('pollinations').lora, false);
  const e = ISLA();
  setLook(e, { loras: [{ name: 'Chars/Isla.safetensors', weight: 0.75 }], triggerWords: 'islachar' });
  const f = swarm();
  const a = await generateImage(ctxFor(f, 'swarmui', { profileId: 'anima-tags' }), characterImageRequest({ settings: {}, world: {} }, null, e, {}));
  const body = f.calls.find((c) => c.url.endsWith('GenerateText2Image')).body;
  assert.ok(body.prompt.includes('<lora:Chars/Isla:0.75>'), body.prompt);
  assert.ok(body.prompt.includes('islachar'));
  assert.ok(!body.prompt.includes('<segment:'), 'face pass is unproven by default, so off in auto');
  assert.deepEqual(a.meta.loras, [{ name: 'Chars/Isla.safetensors', weight: 0.75 }]);
  assert.equal(a.meta.charId, 'c1');
  assert.equal(a.meta.outfitId, 'default');
});

test('swarmui face pass: auto needs a proven face test; on forces it; off and two characters never', async () => {
  const req = characterImageRequest({ settings: {}, world: {} }, null, ISLA(), { dialect: 'tags' });
  const seg = (f) => f.calls.find((c) => c.url.endsWith('GenerateText2Image')).body.prompt.includes('<segment:face');
  let f = swarm();
  const a = await generateImage(ctxFor(f, 'swarmui', { profileId: 'anima-tags', features: { faceFix: true } }), req);
  assert.ok(seg(f), 'proven -> on in auto');
  assert.ok(a.meta.face && a.meta.face.prompt.includes('grey eyes'));
  f = swarm();
  await generateImage(ctxFor(f, 'swarmui', { profileId: 'anima-tags' }, { settings: { imageLook: { faceFix: 'on' } } }), req);
  assert.ok(seg(f), 'on');
  f = swarm();
  await generateImage(ctxFor(f, 'swarmui', { profileId: 'anima-tags', features: { faceFix: true } }, { settings: { imageLook: { faceFix: 'off' } } }), req);
  assert.ok(!seg(f), 'off');
  const two = ruleSceneRequest({ settings: {}, world: {} }, null, { text: 'x', cast: [ISLA(), { ...ISLA(), id: 'c2', name: 'Mara' }], dialect: 'tags' });
  f = swarm();
  await generateImage(ctxFor(f, 'swarmui', { profileId: 'anima-tags', features: { faceFix: true } }), two);
  assert.ok(!seg(f), 'two characters: no single face to sharpen');
});

test('a1111: LoRA tags by bare name; ADetailer only when /sdapi/v1/scripts lists it', async () => {
  const run = async (scripts) => {
    const f = fakeFetch((url, init, body) => {
      if (url.endsWith('/sdapi/v1/scripts')) return json(scripts);
      if (url.endsWith('/sdapi/v1/txt2img')) return json({ images: [bytesToBase64(PNG)], info: '{"seed":5}' });
      if (url.endsWith('/sdapi/v1/sd-models')) return json([{ title: 'sdxl.safetensors', model_name: 'sdxl' }]);
      return new Error(`unexpected ${url}`);
    });
    const e = ISLA();
    setLook(e, { loras: [{ name: 'chars/Isla.safetensors', weight: 0.6 }] });
    const a = await generateImage(ctxFor(f, 'a1111', { profileId: 'sdxl-tags' }, { settings: { imageLook: { faceFix: 'on' } } }), characterImageRequest({ settings: {}, world: {} }, null, e, {}));
    return { a, body: f.calls.find((c) => c.url.endsWith('txt2img')).body };
  };
  const yes = await run({ txt2img: ['ADetailer', 'X/Y/Z plot'], img2img: [] });
  assert.ok(yes.body.prompt.endsWith('<lora:Isla:0.6>'));
  assert.equal(yes.body.alwayson_scripts.ADetailer.args[2].ad_model, FACE_PASS.adetailer.model);
  assert.ok(yes.body.alwayson_scripts.ADetailer.args[2].ad_prompt.includes('grey eyes'));
  assert.ok(yes.a.meta.face);
  const no = await run({ txt2img: [], img2img: [] });
  assert.equal(no.body.alwayson_scripts, undefined);
  assert.equal(no.a.meta.face, null, 'no ADetailer: meta says no face pass ran');
});

test('comfyui: LoraLoader chain rewires model and clip; unknown LoRAs are dropped; a custom workflow only takes %loras%', async () => {
  const g = withLoras({ 1: { class_type: 'CheckpointLoaderSimple', inputs: {} }, 2: { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1] } }, 5: { class_type: 'KSampler', inputs: { model: ['1', 0] } } },
    [{ name: 'a.safetensors', weight: 0.5 }, { name: 'b.safetensors', weight: 1 }]);
  assert.deepEqual(g[6].inputs.model, ['1', 0]);
  assert.deepEqual(g[7].inputs.model, ['6', 0]);
  assert.deepEqual(g[5].inputs.model, ['7', 0]);
  assert.deepEqual(g[2].inputs.clip, ['7', 1]);
  let graph = null;
  const f = fakeFetch((url, init, body) => {
    const u = new URL(url);
    if (u.pathname === '/api/object_info/CheckpointLoaderSimple') return json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sdxl.safetensors']] } } } });
    if (u.pathname === '/api/object_info/LoraLoader') return json({ LoraLoader: { input: { required: { lora_name: [['chars\\Isla.safetensors']] } } } });
    if (u.pathname.startsWith('/api/object_info/')) return json({}, 404);
    if (u.pathname === '/api/prompt') {
      graph = body.prompt;
      return json({ prompt_id: 'P1', node_errors: {} });
    }
    if (u.pathname === '/api/history/P1') return json({ P1: { status: { status_str: 'success', completed: true }, outputs: { 7: { images: [{ filename: 'x.png', type: 'output' }] } } } });
    if (u.pathname === '/api/view') return bytes(PNG, 'image/png');
    return new Error(`unexpected ${url}`);
  });
  const e = ISLA();
  setLook(e, { loras: [{ name: 'Isla', weight: 0.8 }, { name: 'missing', weight: 1 }] });
  const a = await generateImage(ctxFor(f, 'comfyui', {}), { ...characterImageRequest({ settings: {}, world: {} }, null, e, {}), pollMs: 0 });
  const loaders = Object.values(graph).filter((n) => n.class_type === 'LoraLoader');
  assert.equal(loaders.length, 1);
  assert.equal(loaders[0].inputs.lora_name, 'chars\\Isla.safetensors');
  assert.deepEqual(a.meta.loras, [{ name: 'chars\\Isla.safetensors', weight: 0.8 }]);
});

test('LoRA lists: SwarmUI ListModels LoRA, A1111 /sdapi/v1/loras, ComfyUI LoraLoader; cloud routes none', async () => {
  const s = swarm({ loras: [{ name: 'Anima/Styles/x.safetensors', title: 'X style', architecture: 'anima' }] });
  assert.deepEqual(await listImageLoras(ctxFor(s, 'swarmui'), 'swarmui'), [{ id: 'Anima/Styles/x', name: 'X style', hint: 'anima' }]);
  const a = fakeFetch((url) => (url.endsWith('/sdapi/v1/loras') ? json([{ name: 'isla', alias: 'Isla' }]) : new Error(url)));
  assert.deepEqual(await listImageLoras(ctxFor(a, 'a1111'), 'a1111'), [{ id: 'isla', name: 'Isla', hint: '' }]);
  const c = fakeFetch((url) => (url.endsWith('/api/object_info/LoraLoader') ? json({ LoraLoader: { input: { required: { lora_name: [['d\\isla.safetensors']] } } } }) : new Error(url)));
  assert.deepEqual(await listImageLoras(ctxFor(c, 'comfyui'), 'comfyui'), [{ id: 'd\\isla.safetensors', name: 'isla', hint: '' }]);
  assert.deepEqual(await listImageLoras(ctxFor(null, 'pollinations'), 'pollinations'), []);
});

// ---------- references ----------

test('reference choice per frame and strengths from data', () => {
  const e = ISLA();
  assert.equal(referenceFor(e, 'portrait'), null);
  e.imageAssetId = 'p';
  assert.deepEqual(referenceFor(e, 'bust'), { assetId: 'p', view: 'portrait' });
  assert.deepEqual(referenceFor(e, 'sprite'), { assetId: 'p', view: 'portrait' });
  assert.equal(referenceFor(e, 'scene'), null);
  setReference(e, 'fullBody', 'fb');
  assert.deepEqual(referenceFor(e, 'scene'), { assetId: 'fb', view: 'fullBody' });
  assert.deepEqual(referenceFor(e, 'sprite'), { assetId: 'fb', view: 'fullBody' });
  assert.equal(referenceStrength('scene'), LOOK_REFERENCE.frames.scene);
  assert.equal(referenceStrength('portrait', { outfitChange: true }), LOOK_REFERENCE.outfitChange);
  const scene = ruleSceneRequest({ settings: {}, world: {} }, null, { text: 'x', cast: [e], dialect: 'tags' });
  assert.deepEqual(scene.init, { assetId: 'fb', strength: LOOK_REFERENCE.frames.scene });
  assert.equal(scene.initFrom, 'reference');
  // "Paint from references" off: a full-body or scene frame drops the look reference; a bust keeps it
  assert.equal(shapeRequest(scene, { dialect: 'tags', caps: {}, look: lookSettings({ imageLook: { references: false } }) }).dropInit, true);
  assert.equal(shapeRequest(scene, { dialect: 'tags', caps: {} }).dropInit, false);
  const bust = characterImageRequest({ settings: {}, world: {} }, null, e, { frame: 'bust', fromPortrait: true });
  assert.equal(shapeRequest(bust, { dialect: 'tags', caps: {}, look: lookSettings({ imageLook: { references: false } }) }).dropInit, false);
});

test('reference sheet: five views, each from the portrait with its own strength, framing and meta; front first without a portrait', () => {
  const e = ISLA();
  const before = referenceSheetRequests({ settings: {}, world: {} }, null, e, { dialect: 'tags' });
  assert.equal(before.length, REFERENCE_VIEWS.length);
  assert.equal(before[0].waits, false);
  assert.ok(before.filter((x) => x.view.strength !== null && x.view.id !== 'front').every((x) => x.waits));
  assert.ok(before.filter((x) => x.view.strength === null).every((x) => !x.waits), 'prompt-only views never wait');
  assert.equal(before[0].request.init, undefined);
  e.imageAssetId = 'p';
  const sheet = referenceSheetRequests({ settings: {}, world: {} }, null, e, { dialect: 'tags' });
  for (const { view, request } of sheet) {
    if (view.strength === null) {
      assert.equal(request.init, undefined, `${view.id}: painted fresh`);
      assert.equal(request.lookCheck, undefined);
    } else {
      assert.deepEqual(request.init, { assetId: 'p', strength: view.strength });
      assert.equal(request.lookCheck.referenceAssetId, 'p');
    }
    assert.equal(request.seed, seedFor('c1'));
    assert.deepEqual(request.meta, { role: 'reference', view: view.id, of: 'p' });
    assert.ok(request.prompt.includes(view.tags.split(',')[1].trim()), view.id);
  }
  const back = sheet.find((x) => x.view.id === 'back').request;
  assert.ok(back.height > back.width, 'full-body views are tall');
});

// ---------- look check ----------

const solid = (w, h, [r, g, b], a = 255) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([r, g, b, a], i * 4);
  return { data: d, width: w, height: h };
};

test('colour signature: Oklab white/black, the same picture scores 1, another hair colour scores low, transparent pixels skipped', () => {
  const [L] = oklab(255, 255, 255);
  assert.ok(Math.abs(L - 1) < 1e-3);
  assert.ok(Math.abs(oklab(0, 0, 0)[0]) < 1e-6);
  const red = solid(40, 40, [170, 60, 40]);
  const blue = solid(40, 40, [40, 70, 200]);
  assert.equal(compareLook(red, red), 1);
  assert.ok(compareLook(red, blue) < LOOK_CHECK.pass);
  const sig = colourSignature(red.data, 40, 40);
  assert.ok(sig.count > 0);
  assert.ok(Math.abs(sig.hist.reduce((s, v) => s + v, 0) - 1) < 1e-9, 'normalised');
  // a cut-out: transparent pixels do not count
  const cut = solid(40, 40, [40, 70, 200], 0);
  assert.equal(colourSignature(cut.data, 40, 40).count, 0);
  assert.equal(signatureSimilarity(colourSignature(cut.data, 40, 40), sig), 0);
  assert.equal(colourSignature(null, 0, 0).count, 0);
});

test('scoreLook: colours; model traits averaged in; a failing model leaves the colours; off -> null', async () => {
  const red = solid(20, 20, [170, 60, 40]);
  assert.equal(await scoreLook({ mode: 'off' }), null);
  const c = await scoreLook({ refPixels: red, candPixels: red, mode: 'colours' });
  assert.equal(c.passed, true);
  assert.equal(c.colours, 1);
  const m = await scoreLook({ refPixels: red, candPixels: red, mode: 'model', ask: async () => ({ hairColour: false, eyeColour: true, hairLength: true, skinTone: true, marks: true }) });
  assert.equal(m.model, 0.8);
  assert.equal(m.score, 0.9);
  const broken = await scoreLook({ refPixels: red, candPixels: red, mode: 'model', ask: async () => { throw new Error('no vision'); } });
  assert.equal(broken.model, null);
  assert.equal(broken.passed, true);
  assert.match(broken.note, /colours only/);
  assert.ok(TASKS['look.check'] && TASKS['look.check'].role === 'vision' && TASKS['look.check'].kind === 'json');
});

test('askLook: the reference goes first, as the task text says', async () => {
  let seen = null;
  const ctx = { run: async (task, opts) => { seen = { task, ...opts }; return { value: { hairColour: true } }; } };
  const v = await askLook(ctx, { image: 'data:new', reference: 'data:ref', identity: 'red hair' });
  assert.deepEqual(v, { hairColour: true });
  assert.equal(seen.task, 'look.check');
  assert.deepEqual(seen.images, ['data:ref', 'data:new']);
  assert.match(TASKS['look.check'].instruction, /first picture is the reference/);
  await askLook(ctx, { image: 'data:new' });
  assert.deepEqual(seen.images, ['data:new']);
});

test('lockLook: repaints a failing picture with new seeds and lower strength, keeps the best, stops on a pass', async () => {
  const scores = [0.5, 0.7, 0.9];
  const painted = [];
  const asset = await lockLook({
    request: { prompt: 'x', seed: 10, init: { assetId: 'p', strength: 0.6 } },
    paint: async (r) => {
      painted.push(r);
      return { id: `a${painted.length}`, seed: r.seed, meta: { strength: r.init.strength } };
    },
    score: async () => {
      const s = scores[painted.length - 1];
      return { score: s, passed: s >= 0.85, colours: s, model: null, traits: null };
    },
    repaints: 2
  });
  assert.equal(painted.length, 3);
  assert.deepEqual(painted.map((r) => r.init.strength), [0.6, 0.5, 0.4]);
  assert.equal(painted[1].seed, repaintSeed(10, 1));
  assert.notEqual(painted[1].seed, painted[2].seed);
  assert.equal(asset.id, 'a3');
  assert.equal(asset.meta.look.score, 0.9);
  assert.equal(asset.meta.look.tries.length, 3);
});

test('lockLook: never blocks: a failed repaint or a stop keeps the best so far; a first paint that passes is not repainted', async () => {
  let n = 0;
  const kept = await lockLook({
    request: { prompt: 'x', seed: 1, init: { assetId: 'p', strength: 0.5 } },
    paint: async () => {
      n += 1;
      if (n === 2) throw new Error('server gone');
      return { id: `a${n}`, seed: n, meta: {} };
    },
    score: async () => ({ score: 0.3, passed: false, colours: 0.3, model: null, traits: null }),
    repaints: 3
  });
  assert.equal(kept.id, 'a1');
  assert.equal(kept.meta.look.passed, false);
  const ctl = new AbortController();
  ctl.abort();
  const stopped = await lockLook({ request: { prompt: 'x' }, paint: async () => ({ id: 'only', meta: {} }), score: async () => ({ score: 0.1, passed: false }), signal: ctl.signal });
  assert.equal(stopped.id, 'only');
  let calls = 0;
  await lockLook({ request: { prompt: 'x' }, paint: async () => { calls += 1; return { id: 'ok', meta: {} }; }, score: async () => ({ score: 0.99, passed: true }) });
  assert.equal(calls, 1);
  await assert.rejects(lockLook({ request: {}, paint: async () => { throw new Error('first fails'); }, score: async () => null }), /first fails/);
  // floor: strength never goes under LOOK_REFERENCE.repaintFloor
  const seen = [];
  await lockLook({ request: { init: { strength: 0.35 } }, paint: async (r) => { seen.push(r.init.strength); return { meta: {} }; }, score: async () => ({ score: 0, passed: false }), repaints: 3 });
  assert.ok(seen.every((s) => s >= LOOK_REFERENCE.repaintFloor));
});

// ---------- living frames ----------

test('living frames: blink and talk from the same picture, weighted frame tags, low strength, links, sprite cut-out', () => {
  const e = ISLA();
  assert.deepEqual(livingFramesRequest({ settings: {}, world: {} }, null, e), { baseAssetId: null, blink: null, talk: null });
  e.imageAssetId = 'p';
  const { baseAssetId, blink, talk } = livingFramesRequest({ settings: {}, world: {} }, null, e, { dialect: 'tags', seed: 77 });
  assert.equal(baseAssetId, 'p');
  assert.deepEqual(blink.init, { assetId: 'p', strength: LIVING_FRAMES.blink.strength, strengthPlain: LIVING_FRAMES.blink.plain });
  assert.deepEqual(blink.meta, { role: 'frame', frame: 'blink', of: 'p', expression: '' });
  assert.equal(blink.seed, 77);
  assert.equal(blink.face, false);
  assert.ok(blink.prompt.includes('closed eyes') && !blink.prompt.includes('looking at viewer'));
  assert.ok(blink.prompt.includes('grey eyes'), 'identity stays');
  assert.ok(blink.negative.includes('open eyes'));
  assert.ok(talk.prompt.includes('open mouth') && talk.negative.includes('closed mouth'));
  const shaped = shapeRequest(blink, { dialect: 'tags', weights: true, caps: {} });
  assert.ok(shaped.prompt.includes(`(closed eyes:${LIVING_FRAMES.blink.weight})`));
  assert.equal(shaped.strength, null);
  assert.equal(shapeRequest(blink, { dialect: 'tags', weights: false, caps: {} }).strength, LIVING_FRAMES.blink.plain, 'no weights: stronger repaint');
  e.fields.expressions = { happy: 'sp_happy' };
  const sp = livingFramesRequest({ settings: {}, world: {} }, null, e, { expression: 'happy', dialect: 'tags' });
  assert.equal(sp.baseAssetId, 'sp_happy');
  assert.equal(sp.blink.cutout, true);
  const project = {};
  linkAsset(project, 'p', 'blink', 'b1');
  linkAsset(project, 'p', 'talk', 't1');
  assert.deepEqual(livingFramesFor(project, 'p'), { base: 'p', blink: 'b1', talk: 't1' });
  linkAsset(project, 'p', 'video', 'v1');
  assert.equal(linkedAsset(project, 'p', 'video'), 'v1');
  linkAsset(project, 'p', 'blink', null);
  assert.equal(livingFramesFor(project, 'p').blink, null);
  assert.deepEqual(livingFramesFor({}, 'x'), { base: 'x', blink: null, talk: null });
});

// ---------- places ----------

test('place variants: from the place picture with its seed; scenes with nobody start from the place picture', async () => {
  const pier = { id: 'l1', type: 'location', name: 'Pier', fields: { visual: 'stone pier, fog' }, imageAssetId: 'pl' };
  const night = placeVariantRequest({ settings: {}, world: {} }, null, pier, 'night', { dialect: 'tags' });
  assert.deepEqual(night.init, { assetId: 'pl', strength: PLACE_VARIANTS.strength });
  assert.equal(night.seed, seedFor('l1'));
  assert.ok(night.prompt.includes('night sky'));
  assert.ok(night.negative.includes('blue sky'));
  assert.deepEqual(night.meta, { role: 'variant', variant: 'night', of: 'pl' });
  assert.equal(placeVariantRequest({}, null, pier, 'nope'), null);
  setPlaceVariant(pier, 'night', 'pl_night');
  assert.equal(placePictureFor(pier, 'night'), 'pl_night');
  assert.equal(placePictureFor(pier, 'rain'), 'pl');
  const empty = ruleSceneRequest({ settings: {}, world: {} }, null, { text: 'The tide came in.', cast: [], place: pier });
  assert.deepEqual(empty.init, { assetId: 'pl', strength: LOOK_REFERENCE.frames.scene });
  // sceneImageRequest finds the place by name and passes the cast's looks on the model path
  const project = { settings: {}, world: {}, codex: [pier, { ...ISLA(), enabled: true }] };
  const rules = await sceneImageRequest(null, project, { text: 'Fog over the Pier.' });
  assert.equal(rules.placeId, 'l1');
  assert.deepEqual(rules.init, { assetId: 'pl', strength: LOOK_REFERENCE.frames.scene });
  const ctx = { run: async () => ({ value: { prompt: 'Isla on the Pier at night', negative: '' } }) };
  const model = await sceneImageRequest(ctx, project, { text: 'Isla stood on the Pier.', outfits: { c1: 'none' } });
  assert.equal(model.source, 'model');
  assert.equal(model.looks.length, 1);
  assert.equal(model.looks[0].outfitId, 'none');
  assert.equal(model.frame, 'scene');
});

// ---------- picture to video ----------

test('video: SwarmUI video models by family; generateVideo sends the still with creativity 0 and links the video to it', async () => {
  assert.equal(videoFamily('Wan/wan2.1_i2v_480p_14B.safetensors').id, 'wan');
  assert.equal(videoFamily('Wan/wan2.1_t2v_1.3B.safetensors'), null, 'text-to-video builds cannot start from a picture');
  assert.equal(videoFamily('ltxv-2b-0.9.6.safetensors').id, 'ltx');
  assert.equal(videoFamily('Anima/woomix.safetensors'), null);
  const files = [
    { name: 'Anima/woomix.safetensors', title: 'woomix', architecture: 'anima', loaded: true },
    { name: 'Wan/wan2.1_i2v_480p_14B.safetensors', title: 'Wan i2v', architecture: 'wan-2_1-image2video-14b' }
  ];
  const f = swarm({ files, gen: () => json({ images: ['View/local/raw/v.webm'] }) });
  const ctx = ctxFor(f, 'swarmui', {});
  const v = await videoSupport(ctx);
  assert.equal(v.ok, true);
  assert.equal(v.models[0].id, 'Wan/wan2.1_i2v_480p_14B.safetensors');
  const asset = await generateVideo(ctx, { init: { assetId: 'p' }, prompt: 'she smiles', frames: 25 });
  const body = f.calls.find((c) => c.url.endsWith('GenerateText2Image')).body;
  assert.equal(body.initimagecreativity, 0);
  assert.equal(body.videomodel, 'Wan/wan2.1_i2v_480p_14B.safetensors');
  assert.equal(body.videoframes, 25);
  assert.equal(body.model, 'Anima/woomix.safetensors', 'the image model is not the video model');
  assert.equal(asset.mime, 'video/webm');
  assert.equal(asset.meta.role, 'video');
  assert.equal(asset.meta.of, 'p');
  const none = await videoSupport(ctxFor(swarm(), 'swarmui', {}));
  assert.equal(none.ok, false);
  assert.match(none.reason, /video model/);
  assert.equal((await videoSupport(ctxFor(null, 'a1111', {}))).ok, false);
  const comfy = await videoSupport(ctxFor(null, 'comfyui', {}));
  assert.equal(comfy.ok, false);
  await assert.rejects(generateVideo(ctxFor(null, 'pollinations', {}), { init: { assetId: 'p' } }), /cannot turn a picture into a video/);
});

// ---------- feature probe ----------

test('probeImageFeatures: LoRAs counted, the face pass unproven on SwarmUI until a face test, ADetailer on A1111, video and weights', async () => {
  const files = [{ name: 'Anima/woomix.safetensors', title: 'woomix', architecture: 'anima', loaded: true }];
  const s = swarm({ files, loras: [{ name: 'a.safetensors' }, { name: 'b.safetensors' }] });
  const p = await probeImageFeatures(ctxFor(s, 'swarmui', {}), 'swarmui');
  assert.equal(p.lora, true);
  assert.equal(p.loras, 2);
  assert.equal(p.faceFix, 'unproven');
  assert.equal(p.video, false);
  assert.equal(p.weights, true, 'automatic profile on an Anima model reads weights');
  const proven = await probeImageFeatures(ctxFor(swarm({ files }), 'swarmui', { features: { faceFix: true } }), 'swarmui');
  assert.equal(proven.faceFix, true);
  const a = fakeFetch((url) => {
    if (url.endsWith('/sdapi/v1/loras')) return json([]);
    if (url.endsWith('/sdapi/v1/scripts')) return json({ txt2img: ['adetailer'], img2img: [] });
    if (url.endsWith('/sdapi/v1/sd-models')) return json([{ title: 'sdxl_base.safetensors', model_name: 'sdxl_base' }]);
    return new Error(url);
  });
  const pa = await probeImageFeatures(ctxFor(a, 'a1111', {}), 'a1111');
  assert.equal(pa.faceFix, true);
  assert.equal(pa.lora, true);
  const down = fakeFetch(() => new Error('refused'));
  const pd = await probeImageFeatures(ctxFor(down, 'a1111', {}), 'a1111');
  assert.equal(pd.lora, false);
  assert.equal(pd.faceFix, false);
});

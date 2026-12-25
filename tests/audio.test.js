// Generated sound (docs/AUDIO.md): the ACE-Step graph against comfy-forge's music.py output, server
// detection, cue extraction, the per-project cache, the GPU queue and the launcher SFX client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildAceGraph, buildStableAudioGraph, detectAce, audioEnv, normKey, normBpm, normTimeSignature, sfxKey, musicKey, soundHash,
  ensureCue, cachedCue, sceneSignature, ensureCueSound, ensureSceneMusic, generateSfx, generateMusic, audioMimeFix, cleanSfxPrompt
} from '../app/js/core/audio-gen.js';
import { extractCues } from '../app/js/core/sound-cues.js';
import { createGpuQueue, gpuQueue } from '../app/js/core/gpu-queue.js';
import { normSound } from '../app/js/core/sound-settings.js';
import { SOUND_DEFAULTS, ACE_NODES } from '../app/js/data/sound.js';
import { newAppSettings } from '../app/js/core/schema.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

// ---------- the graph ----------

test('ACE-Step graph equals comfy-forge music.py build output (aio, turbo, xl-sft)', () => {
  const p30 = { tags: 'dark ambient drone, low strings', seconds: 30, bpm: 90, key: 'A minor', seed: 7, timeSignature: '3', format: 'mp3' };
  assert.deepEqual(buildAceGraph('aio', p30), fixture('ace-aio.json'));
  assert.deepEqual(buildAceGraph('turbo', p30), fixture('ace-turbo.json'));
  assert.deepEqual(buildAceGraph('xl-sft', { tags: 'orchestral, heroic', lyrics: '[Verse] hold the line', seconds: 15, bpm: 140, key: 'Eb major', seed: 3, format: 'opus' }), fixture('ace-xl-sft.json'));
});

test('ACE-Step graph: the node set, instrumental default, save node choices, files from the server', () => {
  const g = buildAceGraph('aio', { tags: 'x', seconds: 30, seed: 1 });
  const types = Object.values(g).map((n) => n.class_type);
  for (const t of ['CheckpointLoaderSimple', 'ModelSamplingAuraFlow', 'TextEncodeAceStepAudio1.5', 'ConditioningZeroOut', 'EmptyAceStep1.5LatentAudio', 'KSampler', 'VAEDecodeAudio', 'SaveAudioAdvanced']) {
    assert.ok(types.includes(t), t);
  }
  const enc = Object.values(g).find((n) => n.class_type === 'TextEncodeAceStepAudio1.5').inputs;
  assert.equal(enc.lyrics, '[Instrumental]');
  assert.equal(enc.duration, 30);
  const mp3 = buildAceGraph('aio', { tags: 'x', seconds: 15, save: 'mp3' });
  assert.ok(Object.values(mp3).some((n) => n.class_type === 'SaveAudioMP3'));
  const plain = buildAceGraph('aio', { tags: 'x', seconds: 15, save: 'plain' });
  assert.ok(Object.values(plain).some((n) => n.class_type === 'SaveAudio'));
  const split = buildAceGraph('turbo', { tags: 'x', files: { unet: 'sub/acestep_v1.5_turbo.safetensors', clip: ['a.safetensors', 'b.safetensors'], vae: 'v.safetensors' } });
  assert.equal(Object.values(split).find((n) => n.class_type === 'UNETLoader').inputs.unet_name, 'sub/acestep_v1.5_turbo.safetensors');
  const sa = buildStableAudioGraph({ prompt: 'door slam', seconds: 3, seed: 2, checkpoint: 'stable-audio-open-1.0.safetensors', textEncoder: 't5_base.safetensors' });
  assert.ok(Object.values(sa).some((n) => n.class_type === 'EmptyLatentAudio'));
});

test('encoder values: keys, tempo, time signature are normalised and junk is rejected', () => {
  assert.equal(normKey('Am'), 'A minor');
  assert.equal(normKey('f# maj'), 'F# major');
  assert.equal(normKey('B♭ major'), 'Bb major');
  assert.equal(normKey('banana'), null);
  assert.equal(normKey('A minor', ['C major']), null);
  assert.equal(normBpm('fast'), 100);
  assert.equal(normBpm(9999), 300);
  assert.equal(normTimeSignature('6/8'), '6');
  assert.equal(normTimeSignature('weird'), '4');
});

// ---------- detection ----------

function fakeComfy({ nodes = ACE_NODES, ckpts = ['ace_step_1.5_turbo_aio.safetensors'], save = ['SaveAudioAdvanced'], calls = [] } = {}) {
  const info = {
    'TextEncodeAceStepAudio1.5': { input: { required: { keyscale: [['C major', 'A minor', 'D major']], timesignature: [['2', '3', '4', '6']], language: [['en', 'ja']] } } },
    CheckpointLoaderSimple: { input: { required: { ckpt_name: [ckpts] } } },
    UNETLoader: { input: { required: { unet_name: [[]] } } },
    DualCLIPLoader: { input: { required: { clip_name1: [[]], clip_name2: [[]] } } },
    VAELoader: { input: { required: { vae_name: [[]] } } }
  };
  return async (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url}`);
    const m = /\/api\/object_info\/(.+)$/.exec(url);   // without /api: deprecated since ComfyUI 0.50.0
    if (m) {
      const cls = decodeURIComponent(m[1]);
      const known = nodes.includes(cls) || save.includes(cls) || cls in info;
      if (!known || (ACE_NODES.includes(cls) && !nodes.includes(cls))) return json({});
      return json({ [cls]: info[cls] || { input: { required: {} } } });
    }
    if (url.endsWith('/api/prompt')) return json({ prompt_id: 'p1', number: 1, node_errors: {} });
    if (url.includes('/api/history/p1')) return json({ p1: { status: { completed: true, status_str: 'success' }, outputs: { 17: { audio: [{ filename: 'storyforge_00001_.mp3', subfolder: 'audio', type: 'output' }] } } } });
    if (url.includes('/api/view?')) return new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    return json({}, 404);
  };
}

test('detectAce: the all-in-one checkpoint, the save node, keys from the server; missing nodes and files say why', async () => {
  const env = (f) => audioEnv({ fetchImpl: f }, 'http://127.0.0.1:8188', { viaProxy: false, proxyBase: null });
  const d = await detectAce(env(fakeComfy()));
  assert.equal(d.ok, true);
  assert.equal(d.variant, 'aio');
  assert.equal(d.save, 'advanced');
  assert.deepEqual(d.keys, ['C major', 'A minor', 'D major']);
  const mp3 = await detectAce(env(fakeComfy({ save: ['SaveAudioMP3'] })));
  assert.equal(mp3.save, 'mp3');
  const old = await detectAce(env(fakeComfy({ nodes: ACE_NODES.filter((n) => n !== 'TextEncodeAceStepAudio1.5') })));
  assert.equal(old.ok, false);
  assert.match(old.reason, /TextEncodeAceStepAudio1\.5/);
  const nofiles = await detectAce(env(fakeComfy({ ckpts: ['sdxl.safetensors'] })));
  assert.equal(nofiles.ok, false);
  assert.match(nofiles.reason, /ace_step_1\.5_turbo_aio/);
});

test('generateMusic: queues the ACE graph, collects the audio, returns a music asset (fake ComfyUI)', async () => {
  const calls = [];
  const ctx = { settings: { sound: { comfyUrl: 'http://127.0.0.1:8188' } }, fetchImpl: fakeComfy({ calls }), proxyBase: null };
  const asset = await generateMusic(ctx, { tags: 'calm lute', seconds: 10, bpm: 96, key: 'D major', seed: 5 });
  assert.equal(asset.meta.role, 'music');
  assert.equal(asset.mime, 'audio/mpeg');
  assert.equal(asset.meta.seconds, 10);
  assert.equal(asset.model, 'ace-step-1.5-aio');
  const posted = calls.filter((c) => c.startsWith('POST') && c.endsWith('/prompt'));
  assert.equal(posted.length, 1);
});

// ---------- cues ----------

test('cues: em-dash sounds inside narration, CAPS onomatopoeia, no dialogue stutters or shouting', () => {
  const cues = (t, o) => extractCues(t, o).map((c) => c.cue);
  assert.deepEqual(cues('*The door shuts with a hard —SLAM— behind him.*'), ['SLAM']);
  assert.deepEqual(cues('*She hums —hmh— and looks away.* "I—I don\'t know—"'), ['hmh']);
  assert.deepEqual(cues('*He turned—slowly—and stared.* "NO WAY, FBI!"'), []);
  assert.deepEqual(cues('*CRASH! Then BANG BANG from the yard.*'), ['CRASH', 'BANG BANG']);
  assert.deepEqual(cues('BOOM, the wall gives way. "STOP IT," she yells.', { narrator: true }), ['BOOM']);
  assert.equal(extractCues('*—THUD— —THUD— —CRACK— —HISS— —POP—*', { max: 2 }).length, 2);
  assert.equal(extractCues('*—SLAM—*')[0].loud, true);
});

// ---------- cache ----------

test('cache keys: one per cue text and length (case and stretched letters ignored); music per full prompt', () => {
  assert.equal(sfxKey('SLAM', 3), sfxKey('slam', 3));
  assert.equal(sfxKey('Slaaaam!', 3), sfxKey('slaam', 3));
  assert.notEqual(sfxKey('SLAM', 3), sfxKey('SLAM', 4));
  assert.notEqual(musicKey({ tags: 'a', seconds: 30 }), musicKey({ tags: 'a', seconds: 30, loop: true }));
  assert.equal(soundHash('x').length, 16);
  assert.notEqual(sceneSignature({ locationId: 'a' }), sceneSignature({ locationId: 'b' }));
});

test('ensureCue: concurrent calls share one job, the result is cached, a missing asset is made again', async () => {
  const project = {};
  let made = 0;
  const inflight = new Map();
  const make = async () => { made++; await new Promise((r) => setTimeout(r, 10)); return { assetId: `ast_${made}`, kind: 'sfx' }; };
  const [a, b] = await Promise.all([ensureCue(project, 'k', make, { inflight }), ensureCue(project, 'k', make, { inflight })]);
  assert.equal(made, 1);
  assert.equal(a.assetId, b.assetId);
  const c = await ensureCue(project, 'k', make);
  assert.equal(c.cached, true);
  assert.equal(made, 1);
  const d = await ensureCue(project, 'k', make, { exists: async () => false });
  assert.equal(d.cached, false);
  assert.equal(made, 2);
  assert.equal(cachedCue(project, 'k').assetId, 'ast_2');
  const none = await ensureCue(project, 'z', async () => null);
  assert.equal(none, null);
  assert.equal(cachedCue(project, 'z'), null);
});

// ---------- GPU queue ----------

test('GPU queue: one job at a time, priority among waiting jobs, stop while waiting removes the job', async () => {
  const q = createGpuQueue();
  const order = [];
  let running = 0;
  let peak = 0;
  const job = (name, ms) => async () => { running++; peak = Math.max(peak, running); order.push(`start ${name}`); await new Promise((r) => setTimeout(r, ms)); order.push(`end ${name}`); running--; return name; };
  const first = q.run(job('picture', 20), { label: 'picture' });
  const low = q.run(job('clip', 5), { priority: -1, label: 'clip' });
  const ctl = new AbortController();
  const stopped = q.run(job('stopped', 5), { signal: ctl.signal });
  const music = q.run(job('music', 5), { label: 'music' });
  assert.deepEqual(q.snapshot().waiting, ['clip', '', 'music']);
  ctl.abort();
  await assert.rejects(stopped, (e) => e.name === 'AbortError');
  assert.deepEqual(await Promise.all([first, music, low]), ['picture', 'music', 'clip']);
  assert.equal(peak, 1);
  assert.deepEqual(order, ['start picture', 'end picture', 'start music', 'end music', 'start clip', 'end clip']);
  assert.equal(q.busy, false);
});

test('GPU queue: a failing job does not block the next; one queue per context', async () => {
  const q = createGpuQueue();
  await assert.rejects(q.run(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await q.run(() => 'next'), 'next');
  const ctx = {};
  assert.equal(gpuQueue(ctx), gpuQueue(ctx));
  assert.notEqual(gpuQueue({}), gpuQueue(ctx));
});

test('GPU queue wiring: a local picture and a theme on one app context never overlap', async () => {
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  let busy = 0;
  let peak = 0;
  const order = [];
  const comfy = fakeComfy();
  const fetchImpl = async (url, opts = {}) => {
    if (url.includes('/sdapi/v1/txt2img')) {
      busy++; peak = Math.max(peak, busy); order.push('picture');
      await new Promise((r) => setTimeout(r, 40));
      busy--;
      return json({ images: [PNG_B64], info: JSON.stringify({ seed: 1 }) });
    }
    if (url.endsWith('/prompt')) { busy++; peak = Math.max(peak, busy); order.push('music'); }
    const res = await comfy(url, opts);
    if (url.includes('/view?')) { await new Promise((r) => setTimeout(r, 40)); busy--; }
    return res;
  };
  const ctx = {
    settings: { roles: { image: { providerId: 'a1111', model: '' } }, imageProviders: { a1111: { model: 'dream.safetensors', profileId: 'sdxl-tags' } }, sound: { comfyUrl: 'http://127.0.0.1:8188' } },
    fetchImpl
  };
  const { generateImage } = await import('../app/js/core/images.js');
  const server = await (await import('../app/js/core/audio-gen.js')).findMusicServer(ctx);
  const [pic, music, pic2] = await Promise.all([
    generateImage(ctx, { prompt: 'castle', width: 512, height: 512, seed: 3 }),
    generateMusic(ctx, { tags: 'lute', seconds: 10, seed: 1, server }),
    generateImage(ctx, { prompt: 'tower', width: 512, height: 512, seed: 4 })
  ]);
  assert.ok(pic.dataUrl && pic2.dataUrl && music.dataUrl);
  assert.equal(peak, 1, 'one GPU job at a time');
  assert.deepEqual([...order].sort(), ['music', 'picture', 'picture'], 'all three ran (order: whoever reached the queue first)');
});

// ---------- settings ----------

test('sound settings: GPU work off by default, scenes Living, clamped, unknown keys kept; app settings carry them', () => {
  assert.deepEqual(normSound(null), SOUND_DEFAULTS);
  assert.equal(SOUND_DEFAULTS.music || SOUND_DEFAULTS.sfx, false);
  assert.equal(SOUND_DEFAULTS.animate, 'living', 'living scenes need no GPU job, so they are on');
  assert.equal(normSound({ animate: true }).animate, 'video', "an earlier build's true meant clips");
  assert.equal(normSound({ animate: 'off' }).animate, 'off');
  assert.equal(normSound({ animate: 'nope' }).animate, 'living');
  assert.equal(SOUND_DEFAULTS.musicSeconds, 30);
  assert.equal(SOUND_DEFAULTS.sfxSeconds, 3);
  const s = normSound({ musicSeconds: 999, sfxSeconds: 0, sfxTakes: 9, musicVariant: 'nope', sfxRoute: 'x', musicVolume: 3, extra: 1 });
  assert.equal(s.musicSeconds, 120);
  assert.equal(s.sfxSeconds, 1);
  assert.equal(s.sfxTakes, 4);
  assert.equal(s.musicVariant, 'auto');
  assert.equal(s.sfxRoute, 'auto');
  assert.equal(s.musicVolume, 1);
  assert.equal(s.extra, 1);
  assert.deepEqual(newAppSettings({}).sound, SOUND_DEFAULTS);
});

// ---------- the launcher SFX client and the cached cue ----------

function fakeLauncher({ ready = true, calls = [], status = 200 } = {}) {
  return async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/api/sound')) return json({ app: 'storyforge', ok: true, assetforge: { found: true, ready, version: '0.26.0', reason: ready ? '' : 'no runtime' }, comfyui: [] });
    if (url.endsWith('/api/sound/sfx')) {
      if (status !== 200) return json({ error: { code: 'sfx_failed', message: 'it broke' } }, status);
      return new Response(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2]), { status: 200, headers: { 'Content-Type': 'audio/ogg' } });
    }
    if (url.endsWith('/api/sound/cancel')) return json({ ok: true });
    return json({}, 404);
  };
}

test('generateSfx through the launcher: prompt, length, takes and a job id are posted; the bytes come back as an asset', async () => {
  const calls = [];
  const ctx = { settings: {}, launcherBase: '', proxyBase: '/api/proxy', fetchImpl: fakeLauncher({ calls }) };
  const asset = await generateSfx(ctx, { prompt: 'a door slams\nin a hall', seconds: 2 });
  assert.equal(asset.meta.role, 'sfx');
  assert.equal(asset.provider, 'assetforge');
  assert.equal(asset.mime, 'audio/ogg');
  const post = calls.find((c) => c.url.endsWith('/api/sound/sfx'));
  assert.equal(post.body.prompt, 'a door slams in a hall');
  assert.equal(post.body.seconds, 2);
  assert.equal(post.body.takes, 1);
  assert.match(post.body.job, /^[A-Za-z0-9_-]+$/);
  const bad = { ...ctx, fetchImpl: fakeLauncher({ status: 500 }) };
  await assert.rejects(generateSfx(bad, { prompt: 'x' }), /it broke/);
  const notReady = { ...ctx, settings: { sound: { sfxRoute: 'assetforge' } }, fetchImpl: fakeLauncher({ ready: false }) };
  await assert.rejects(generateSfx(notReady, { prompt: 'x' }), /not ready/);
});

test('ensureCueSound: the cache is read before any model call; a cue is made once', async () => {
  const calls = [];
  let runs = 0;
  const ctx = {
    settings: {}, launcherBase: '', fetchImpl: fakeLauncher({ calls }),
    run: async (task, o) => { runs++; assert.equal(task, 'audio.sfx'); assert.equal(o.vars.cue, 'SLAM'); return { value: { prompt: 'A heavy door slams shut, one hit, short echo', loud: true } }; }
  };
  const project = {};
  const saved = [];
  const save = (asset) => { saved.push(asset); return `ast_saved${saved.length}`; };
  const a = await ensureCueSound(ctx, project, { cue: 'SLAM', context: '*The door —SLAM—*', save });
  assert.equal(a.cached, false);
  assert.equal(runs, 1);
  const before = calls.length;
  const b = await ensureCueSound(ctx, project, { cue: 'slam', context: 'other', save });
  assert.equal(b.cached, true);
  assert.equal(b.assetId, a.assetId);
  assert.equal(runs, 1, 'no second model call');
  assert.equal(calls.length, before, 'no second request');
  assert.equal(saved.length, 1);
  assert.equal(project.sound.cues[a.key].prompt, 'A heavy door slams shut, one hit, short echo');
});

test('ensureSceneMusic: a known scene costs nothing; the rule prompt is used without a model', async () => {
  const calls = [];
  const ctx = { settings: { sound: { comfyUrl: 'http://127.0.0.1:8188', musicSeconds: 15 } }, fetchImpl: fakeComfy({ calls }) };
  const project = {};
  const save = () => 'ast_theme1';
  const a = await ensureSceneMusic(ctx, project, { locationId: 'loc1', ambience: 'rain', save });
  assert.equal(a.cached, false);
  assert.equal(a.entry.source, 'rules');
  assert.equal(project.sound.scenes[a.sig], a.key);
  const n = calls.length;
  const b = await ensureSceneMusic(ctx, project, { locationId: 'loc1', ambience: 'rain', save });
  assert.equal(b.cached, true);
  assert.equal(calls.length, n);
});

test('small helpers: mime from the first bytes, prompts made safe for another program', () => {
  assert.match(audioMimeFix('data:application/octet-stream;base64,T2dnUwAC'), /^data:audio\/ogg/);
  assert.match(audioMimeFix('data:application/octet-stream;base64,SUQzBAAA'), /^data:audio\/mpeg/);
  assert.equal(cleanSfxPrompt('a\u0000b\r\nc   d'), 'a b c d');
  assert.equal(cleanSfxPrompt('x'.repeat(900)).length, 400);
});

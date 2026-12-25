// Sharper depth (core/images-depth.js) against fake ComfyUI answers: which depth node is used and
// how its inputs are filled, the graph, the support probe (only ComfyUI, remembered, a server that
// is down), the depth map as a linked asset of its picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectDepthNode, depthGraph, depthSupport, makeDepthMap, resetDepthSupport } from '../app/js/core/images-depth.js';
import { linkAsset, linkedAsset } from '../app/js/core/images.js';
import { newProject } from '../app/js/core/schema.js';
import { bytesToBase64 } from '../app/js/core/cards.js';
import { DEPTH_NODES } from '../app/js/data/visuals.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
const PNG_URL = `data:image/png;base64,${bytesToBase64(PNG)}`;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

// object_info answers, shaped like comfyui_controlnet_aux's nodes.
const DA2 = {
  input: {
    required: {
      image: ['IMAGE'],
      ckpt_name: [['depth_anything_v2_vitl.pth', 'depth_anything_v2_vits.pth'], { default: 'depth_anything_v2_vitl.pth' }],
      resolution: ['INT', { default: 512, min: 64, max: 16384, step: 64 }]
    }
  },
  output: ['IMAGE']
};
const MIDAS = {
  input: { required: { image: ['IMAGE'], a: ['FLOAT', { default: 6.28 }], bg_threshold: ['FLOAT', { default: 0.1 }], resolution: ['INT', { default: 512, min: 64, max: 384 }] } },
  output: ['IMAGE']
};
const NEEDS_MODEL = { input: { required: { image: ['IMAGE'], model: ['DEPTH_MODEL'] } }, output: ['IMAGE'] };

function fakeFetch(route) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    const r = await route(new URL(String(url)), init);
    if (r instanceof Error) throw r;
    return r;
  };
  f.calls = calls;
  return f;
}
const ctxFor = (fetchImpl, providerId = 'comfyui', baseUrl = 'http://127.0.0.1:8188') => ({
  settings: { roles: { image: { providerId, model: '' } }, imageProviders: { [providerId]: { baseUrl, useProxy: false } } }, fetchImpl
});

function comfy(info = { DepthAnythingV2Preprocessor: DA2 }, { onPrompt } = {}) {
  let polls = 0;
  return fakeFetch((u, init) => {
    if (u.pathname.startsWith('/api/object_info/')) {
      const k = decodeURIComponent(u.pathname.split('/').pop());
      return info[k] ? json({ [k]: info[k] }) : json({});
    }
    if (u.pathname === '/api/upload/image') return json({ name: 'storyforge-in.png', subfolder: '', type: 'input' });
    if (u.pathname === '/api/prompt') {
      onPrompt?.(JSON.parse(init.body).prompt);
      return json({ prompt_id: 'D1', number: 1, node_errors: {} });
    }
    if (u.pathname === '/api/history/D1') {
      polls++;
      return json(polls < 2 ? {} : { D1: { status: { status_str: 'success', completed: true }, outputs: { 3: { images: [{ filename: 'storyforge-depth_0001.png', subfolder: '', type: 'output' }] } } } });
    }
    if (u.pathname === '/api/view') return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    return new Error(`unexpected ${u}`);
  });
}

test('detectDepthNode: the first known node, inputs from the data, else the server default, else the first choice', () => {
  const n = detectDepthNode({ DepthAnythingV2Preprocessor: DA2 });
  assert.equal(n.cls, 'DepthAnythingV2Preprocessor');
  assert.deepEqual(n.inputs, { ckpt_name: 'depth_anything_v2_vitl.pth', resolution: 512 });
  assert.equal(n.verified, false, 'shipped unverified');
  const noDefault = { input: { required: { image: ['IMAGE'], ckpt_name: [['b.pth', 'c.pth']] } } };
  assert.equal(detectDepthNode({ DepthAnythingV2Preprocessor: noDefault }).inputs.ckpt_name, 'b.pth');
  // Order follows DEPTH_NODES; resolution stays inside what the node allows.
  const both = detectDepthNode({ 'MiDaS-DepthMapPreprocessor': MIDAS, DepthAnythingV2Preprocessor: DA2 });
  assert.equal(both.cls, DEPTH_NODES[0].cls);
  const midas = detectDepthNode({ 'MiDaS-DepthMapPreprocessor': MIDAS }, [{ cls: 'MiDaS-DepthMapPreprocessor', name: 'MiDaS', inputs: { resolution: 1024 } }]);
  assert.equal(midas.inputs.resolution, 384);
  assert.equal(midas.inputs.a, 6.28);
});

test('detectDepthNode: nothing known, an input it cannot fill, or no image input: null', () => {
  assert.equal(detectDepthNode({}), null);
  assert.equal(detectDepthNode(null), null);
  assert.equal(detectDepthNode({ SomethingElse: DA2 }), null);
  assert.equal(detectDepthNode({ DepthAnythingV2Preprocessor: NEEDS_MODEL }), null);
  assert.equal(detectDepthNode({ DepthAnythingV2Preprocessor: { input: { required: { pixels: ['IMAGE'] } } } }), null);
});

test('depthGraph: LoadImage -> depth node -> SaveImage', () => {
  const g = depthGraph({ cls: 'DepthAnythingV2Preprocessor', inputs: { resolution: 512 } }, 'in.png');
  assert.deepEqual(g[1], { class_type: 'LoadImage', inputs: { image: 'in.png' } });
  assert.deepEqual(g[2], { class_type: 'DepthAnythingV2Preprocessor', inputs: { resolution: 512, image: ['1', 0] } });
  assert.equal(g[3].class_type, 'SaveImage');
  assert.deepEqual(g[3].inputs.images, ['2', 0]);
});

test('depthSupport: only for ComfyUI, read-only probes, remembered; a server that is down says so', async () => {
  resetDepthSupport();
  const f = comfy();
  const yes = await depthSupport(ctxFor(f));
  assert.equal(yes.ok, true);
  assert.equal(yes.node.cls, 'DepthAnythingV2Preprocessor');
  assert.ok(f.calls.every((c) => c.method === 'GET' && c.url.includes('/object_info/')), 'only GET object_info');
  const n = f.calls.length;
  await depthSupport(ctxFor(f));
  assert.equal(f.calls.length, n, 'remembered');
  const off = await depthSupport(ctxFor(f, 'swarmui'));
  assert.equal(off.ok, false);
  assert.match(off.reason, /ComfyUI/);
  resetDepthSupport();
  const none = await depthSupport(ctxFor(comfy({})));
  assert.equal(none.ok, false);
  assert.match(none.reason, /no depth node/);
  resetDepthSupport();
  const down = await depthSupport(ctxFor(fakeFetch(() => new TypeError('fetch failed'))));
  assert.equal(down.ok, false);
  resetDepthSupport();
});

test('makeDepthMap: uploads, runs the graph, returns a depth asset; linked to its picture it is found again', async () => {
  resetDepthSupport();
  let graph = null;
  const f = comfy(undefined, { onPrompt: (g) => { graph = g; } });
  const asset = await makeDepthMap(ctxFor(f), { dataUrl: PNG_URL, of: 'ast_base' });
  assert.equal(graph[2].class_type, 'DepthAnythingV2Preprocessor');
  assert.equal(graph[1].inputs.image, 'storyforge-in.png');
  assert.equal(asset.meta.role, 'depth');
  assert.equal(asset.meta.of, 'ast_base');
  assert.match(asset.dataUrl, /^data:image\/png;base64,/);
  const p = newProject({ title: 'Depth' });
  linkAsset(p, 'ast_base', 'depth', asset.id);
  assert.equal(linkedAsset(p, 'ast_base', 'depth'), asset.id);
  linkAsset(p, 'ast_base', 'depth', null);
  assert.equal(linkedAsset(p, 'ast_base', 'depth'), null);
  await assert.rejects(makeDepthMap(ctxFor(comfy({}), 'swarmui'), { dataUrl: PNG_URL }), /ComfyUI/);
  resetDepthSupport();
});

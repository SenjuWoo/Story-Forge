// Settings > Models > Pictures: the image provider, its server URL, a model picker filled from the
// server, the image profile and prompt dialect, sampling numbers (only where the provider takes
// them), the ComfyUI workflow boxes, "Test" with the picture inline, and a search for local servers
// on the usual ports. Everything is stored through core/settings.js picture helpers; prompts are
// never built here.

import { h, signal, computed, untrack, Button, IconButton, Field, TextInput, TextArea, Select, Toggle, Segmented, Spinner, Menu, icon, toast, pickFile, readFileAsText } from './kit.js';
import { imageProviderOptions, setImageProvider, setImageOption } from '../core/settings.js';
import { IMAGE_PROFILES, COMFY_WORKFLOW_EXAMPLES, IMAGE_TEST_PROMPT } from '../data/index.js';

const FALLBACK = [
  { id: 'pollinations', name: 'Pollinations', note: 'Free, no key, no account. The default.', local: false, free: true, caps: {} },
  { id: 'none', name: 'No images', note: 'Image generation turned off.', local: false, free: true, caps: {} }
];

let enginePromise = null;
/** The image engine, loaded on first use (Settings opens without it). */
function engine() {
  if (!enginePromise) enginePromise = import('../core/images.js').catch(() => null);
  return enginePromise;
}

const shortName = (s) => String(s || '').split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|gguf|pt|pth|sft)$/i, '');

/** Plain words for a failed list or test against a provider. */
function explainImageError(app, err, providerName, conf, local) {
  if (err && err.code === 'network') {
    const where = conf && conf.baseUrl ? ` at ${conf.baseUrl}` : '';
    const hint = local && !app.isLauncher ? ' This page is not running under the Story Forge launcher, so the browser may not be allowed to reach it: start Story Forge with StoryForge.cmd.' : '';
    return `${providerName} did not answer${where}. Is it running?${hint}`;
  }
  return (err && err.message) || String(err || 'Something went wrong');
}

/**
 * The Pictures section body.
 * @param {object} app
 * @param {(title: string, sub: string, ...children: any[]) => HTMLElement} section
 * @returns {HTMLElement}
 */
export function picturesSection(app, section) {
  const s = app.settings;
  const current = () => (s.roles.image && s.roles.image.providerId) || 'pollinations';
  const pid = signal(current());
  const providers = signal(FALLBACK);
  const found = signal(null); // null | { busy } | { list }
  const rev = signal(0);
  engine().then((m) => { if (m && Array.isArray(m.IMAGE_PROVIDERS)) providers.set(m.IMAGE_PROVIDERS); });
  const save = () => app.saveSettings();
  const meta = (id) => providers.get().find((p) => p.id === id) || { id, name: id, caps: {}, note: '' };

  const choose = (id) => {
    setImageProvider(s, id);
    pid.set(id);
    save();
  };

  const findServers = async () => {
    found.set({ busy: true });
    const m = await engine();
    const list = m ? await m.findLocalImageServers(app.ctx).catch(() => []) : [];
    found.set({ list });
  };

  const useServer = (srv) => {
    setImageOption(s, srv.providerId, 'baseUrl', srv.baseUrl);
    choose(srv.providerId);
    rev.update((n) => n + 1); // rebuild even when the provider was already chosen (new URL, new list)
    toast(`Pictures now come from ${srv.name} at ${srv.baseUrl}`, { tone: 'ok' });
  };

  const foundBox = () => {
    const f = found.get();
    if (!f) return null;
    if (f.busy) return h('p.set-result', { 'data-ok': 'busy' }, Spinner({ size: 12 }), 'Asking the usual ports...');
    if (!f.list.length) {
      return h('p.set-note.dim.set-found-none', null, icon('info', { size: 14 }),
        h('span', null, `Nothing answered on the usual ports (SwarmUI 7801, ComfyUI 8188 and 7821, Automatic1111 7860).${app.isLauncher ? '' : ' Without the launcher a browser usually cannot reach local servers.'}`));
    }
    return h('ul.set-found', null, f.list.map((srv) => h('li.set-found-item', { dataset: { providerId: srv.providerId } },
      icon('check', { size: 14 }), h('span', null, `Found ${srv.name} running at `, h('span.mono', null, srv.baseUrl)),
      Button({ label: 'Use it', size: 'sm', variant: 'primary', class: 'set-found-use', onClick: () => useServer(srv) }))));
  };

  const body = () => {
    const id = pid.get();
    providers.get();
    rev.get();
    // Only the provider (and the provider list) rebuild this block; its own signals stay local.
    return untrack(() => providerBlock(app, id, meta(id), save));
  };

  const el = section('Pictures', 'Which service paints portraits, scenes, panels and covers, and how it is asked.',
    h('div.set-grid', null,
      Field({ label: 'Image provider' }, Select({
        value: pid, ariaLabel: 'Image provider',
        options: computed(() => providers.get().map((p) => ({ value: p.id, label: p.name, hint: p.local && !app.isLauncher ? 'needs the launcher' : p.free ? 'free' : '' }))),
        onChange: choose
      })),
      h('div.set-img-find', null,
        Button({ label: 'Look for local servers', icon: 'search', size: 'sm', variant: 'ghost', class: 'set-img-findbtn', onClick: findServers }),
        h('span.faint', null, 'SwarmUI, ComfyUI, Automatic1111'))),
    foundBox,
    body);
  el.dataset.pictures = '';
  return el;
}

function providerBlock(app, id, p, save) {
  const s = app.settings;
  if (id === 'none') return h('p.set-note.dim', null, p.note || 'Image generation turned off.');
  const caps = p.caps || {};
  const conf = imageProviderOptions(s, id);
  const prof = signal(conf.profileId || 'auto');
  const profile = () => IMAGE_PROFILES.find((x) => x.id === prof.get()) || IMAGE_PROFILES[0];
  const local = !!p.local;
  const set = (key, value) => { setImageOption(s, id, key, value); save(); };

  const parts = [h('p.set-note.dim', null, p.note || '')];
  if (local && !app.isLauncher) {
    parts.push(h('p.set-note.set-warn', null, icon('info', { size: 14 }),
      h('span', null, 'This page is not running under the Story Forge launcher, so the browser may be blocked from reaching a local server. Start Story Forge with StoryForge.cmd.')));
  }
  if (local) {
    parts.push(h('div.set-grid', null,
      Field({ label: `${p.name} URL` }, TextInput({ value: conf.baseUrl || '', mono: true, ariaLabel: `${p.name} URL`, class: 'set-img-url', onChange: (v) => { set('baseUrl', v.trim()); models.load(true); } })),
      Field({ label: 'Use the launcher proxy', inline: true, hint: 'Local servers are reached through the launcher, like local text models.' },
        Toggle({ checked: conf.useProxy !== false, onChange: (v) => set('useProxy', v) }))));
  }
  if (id === 'openrouter') {
    parts.push(Field({ label: 'Key from provider', hint: 'Uses the API key saved for this chat provider.' }, Select({
      value: conf.providerId || 'openrouter', options: s.providers.filter((x) => x.kind === 'openrouter').map((x) => ({ value: x.id, label: x.name })),
      onChange: (v) => set('providerId', v)
    })));
  }

  const models = modelPicker(app, id, p, conf, set);
  parts.push(models.el);

  parts.push(h('div.set-grid', null,
    Field({ label: 'Image profile', hint: 'How this kind of model wants to be prompted and sampled.' }, Select({
      value: prof, ariaLabel: 'Image profile', class: 'set-img-profile',
      options: IMAGE_PROFILES.map((x) => ({ value: x.id, label: x.name })),
      onChange: (v) => { set('profileId', v === 'auto' ? '' : v); prof.set(v); }
    })),
    Field({ label: 'Prompt dialect' }, Select({
      value: conf.dialect || '', ariaLabel: 'Prompt dialect', class: 'set-img-dialect',
      options: [
        { value: '', label: 'From the profile' },
        { value: 'natural', label: 'Sentences' }, { value: 'tags', label: 'Comma-separated tags' }
      ],
      onChange: (v) => set('dialect', v)
    }))),
  () => h('p.set-note.dim.set-img-profile-note', null, profile().note || ''));

  if (caps.params) parts.push(paramsBlock(app, id, conf, profile, set, models));
  if (id === 'comfyui') parts.push(workflowBlock(app, conf, set, prof), videoWorkflowBlock(app, conf, set));
  const support = signal(null); // what "Test" found for the consistency block
  parts.push(testRow(app, id, p, conf, support));
  parts.push(consistencyBlock(app, id, p, conf, set, support));
  if (local) models.load(false);
  return h('div.set-img-provider', { dataset: { imageProvider: id } }, ...parts);
}

function modelPicker(app, id, p, conf, set) {
  const caps = p.caps || {};
  const state = signal({ state: 'idle', list: [], error: '' });
  const samplers = signal({ samplers: [], schedulers: [] });
  const value = signal(conf.model || '');
  const load = async (refresh) => {
    if (!caps.listModels) return;
    state.set({ state: 'loading', list: state.peek().list, error: '' });
    const m = await engine();
    if (!m) { state.set({ state: 'error', list: [], error: 'The image engine is not available in this build.' }); return; }
    try {
      const list = await m.listImageModels(app.ctx, id, { refresh });
      state.set({ state: 'ok', list, error: '' });
      if (id === 'comfyui' || id === 'a1111') samplers.set(await m.listImageSamplers(app.ctx, id).catch(() => ({ samplers: [], schedulers: [] })));
    } catch (err) {
      state.set({ state: 'error', list: [], error: explainImageError(app, err, p.name, conf, !!p.local) });
    }
  };
  const pick = (v) => {
    value.set(v || '');
    set('model', v || '');
  };
  const autoLabel = p.local ? 'Automatic (the server picks one that fits the profile)' : 'Automatic (the provider chooses)';
  const control = () => {
    const st = state.get();
    const cur = value.get();
    if (st.state === 'ok' && st.list.length) {
      const opts = [{ value: '', label: autoLabel }, ...st.list.map((x) => ({ value: x.id, label: x.name, hint: x.hint || '' }))];
      if (cur && !st.list.some((x) => x.id === cur)) opts.push({ value: cur, label: shortName(cur), hint: 'not on the server' });
      return Select({ value: cur, options: opts, ariaLabel: 'Image model', class: 'set-img-model-select', onChange: pick });
    }
    return TextInput({ value: cur, mono: true, placeholder: 'automatic', ariaLabel: 'Image model', class: 'set-img-model-input', onChange: (v) => pick(v.trim()) });
  };
  const status = () => {
    const st = state.get();
    if (st.state === 'loading') return h('p.set-result.set-img-status', { 'data-ok': 'busy' }, Spinner({ size: 12 }), 'Asking for the model list...');
    if (st.state === 'error') return h('p.set-result.set-img-status', { 'data-ok': 'false' }, icon('warn', { size: 14 }), h('span', null, st.error));
    if (st.state === 'ok') {
      const n = st.list.length;
      const ck = st.list.filter((x) => x.kind === 'checkpoint').length;
      const text = !n ? `${p.name} lists no models.` : id === 'comfyui' ? `${n} models (${ck} checkpoints for the built-in graph).` : `${n} model${n === 1 ? '' : 's'} listed.`;
      return h('p.set-result.set-img-status', { 'data-ok': n ? 'true' : 'false' }, icon(n ? 'check' : 'warn', { size: 14 }), h('span', null, text));
    }
    return caps.listModels ? h('p.set-note.faint.set-img-status', null, 'Refresh to list the models.') : null;
  };
  const el = h('div.set-img-model', null,
    Field({ label: 'Image model', hint: caps.needsModel && !p.local ? 'This provider needs a model.' : '' },
      h('div.set-img-model-row', null, control,
        caps.listModels ? IconButton({ icon: 'refresh', title: 'Refresh the model list', size: 'sm', variant: 'ghost', class: 'set-img-refresh', onClick: () => load(true) }) : null)),
    status);
  return { el, load, samplers };
}

function paramsBlock(app, id, conf, profile, set, models) {
  const swarmish = id === 'swarmui' || id === 'comfyui';
  const listId = `set-img-samplers-${id}`;
  const schedId = `set-img-schedulers-${id}`;
  const a1111 = id === 'a1111';
  const hint = (k) => {
    const pr = profile();
    const v = a1111 && (k === 'sampler' || k === 'scheduler') ? (pr.a1111 || {})[k] : pr[k];
    return v === null || v === undefined || v === '' ? 'server default' : `${v} (profile)`;
  };
  const field = (key, label, { list, number = false } = {}) => {
    const input = TextInput({
      value: conf[key] === undefined || conf[key] === null ? '' : String(conf[key]), size: 'sm', mono: true, type: number ? 'number' : 'text',
      ariaLabel: label, onChange: (v) => set(key, v)
    });
    if (number) input.setAttribute('step', key === 'steps' ? '1' : '0.1');
    if (list) input.setAttribute('list', list);
    // The placeholder follows the profile.
    const wrap = h('div.set-img-param', { dataset: { imageParam: key } }, Field({ label }, input));
    const sync = () => { input.placeholder = hint(key); };
    sync();
    return { wrap, sync };
  };
  const fields = [field('steps', 'Steps', { number: true }), field('cfg', 'CFG', { number: true }), field('sampler', 'Sampler', { list: listId })];
  if (id !== 'horde') fields.push(field('scheduler', 'Scheduler', { list: schedId })); // Horde takes no scheduler
  if (swarmish) fields.push(field('shift', 'Shift', { number: true }));
  if (id === 'swarmui') fields.push(field('guidance', 'Flux guidance', { number: true }));
  const datalists = () => {
    const sm = models.samplers.get();
    return [h('datalist', { id: listId }, sm.samplers.map((x) => h('option', { value: x }))), h('datalist', { id: schedId }, sm.schedulers.map((x) => h('option', { value: x })))];
  };
  const refreshHints = () => { profile(); fields.forEach((f) => f.sync()); return null; };
  return h('div.set-img-params-wrap', null,
    h('div.set-img-params', null, ...fields.map((f) => f.wrap)),
    h('p.set-note.faint', null, 'Empty fields use the profile, or the server when the profile has no value.'),
    datalists, refreshHints);
}

function workflowBlock(app, conf, set, prof) {
  const mode = signal(String(conf.workflow || '').trim() ? 'custom' : 'builtin');
  const text = signal(conf.workflow || conf.workflowDraft || '');
  const text2 = signal(conf.workflowImg2img || conf.workflowImg2imgDraft || '');
  const check = signal(null);
  const runCheck = async () => {
    const m = await engine();
    if (!m) return;
    const a = text.peek().trim() ? m.validateWorkflow(text.peek()) : null;
    const b = text2.peek().trim() ? m.validateWorkflow(text2.peek()) : null;
    if (b && b.ok && !b.canImg2img) b.errors = [...b.errors, 'This one has no %image%, so it cannot repaint a picture.'];
    check.set({ a, b });
  };
  const setMode = (v) => {
    mode.set(v);
    if (v === 'builtin') {
      set('workflowDraft', text.peek());
      set('workflowImg2imgDraft', text2.peek());
      set('workflow', '');
      set('workflowImg2img', '');
    } else {
      set('workflow', text.peek());
      set('workflowImg2img', text2.peek());
    }
    runCheck();
  };
  const commit = (which, v) => {
    (which === 2 ? text2 : text).set(v);
    if (mode.peek() === 'custom') set(which === 2 ? 'workflowImg2img' : 'workflow', v);
    runCheck();
  };
  const loadFile = async (which) => {
    const [file] = await pickFile({ accept: '.json,application/json' });
    if (!file) return;
    commit(which, await readFileAsText(file));
  };
  const example = (e) => Menu(e.currentTarget, COMFY_WORKFLOW_EXAMPLES.map((x) => ({
    label: x.name,
    onClick: () => {
      commit(1, JSON.stringify(x.txt2img, null, 2));
      commit(2, x.img2img ? JSON.stringify(x.img2img, null, 2) : '');
      if (x.profileId) { set('profileId', x.profileId); prof.set(x.profileId); }
      toast(`${x.name} loaded. Check the text encoder and VAE file names against your ComfyUI.`, { tone: 'ok' });
    }
  })), { label: 'Examples' });
  const report = (r, label) => {
    if (!r) return null;
    return h('div.set-img-check', { 'data-ok': String(!!r.ok) },
      h('p.set-result', { 'data-ok': String(!!r.ok) }, icon(r.ok ? 'check' : 'warn', { size: 14 }),
        h('span', null, r.ok ? `${label}: ${r.nodes} nodes, uses ${r.placeholders.map((x) => `%${x}%`).join(' ') || 'no placeholders'}.` : `${label} cannot run yet.`)),
      r.errors.length ? h('ul.set-img-errors', null, r.errors.map((x) => h('li', null, x))) : null,
      r.warnings.length ? h('ul.set-img-warnings.faint', null, r.warnings.map((x) => h('li', null, x))) : null);
  };
  runCheck();
  return h('div.set-img-comfy', null,
    Field({ label: 'ComfyUI graph' }, Segmented({
      value: mode, ariaLabel: 'ComfyUI graph', class: 'set-img-comfy-mode',
      options: [{ value: 'builtin', label: 'Use the built-in graph' }, { value: 'custom', label: 'My workflow' }],
      onChange: setMode
    })),
    () => (mode.get() === 'builtin'
      ? h('p.set-note.dim', null, 'Checkpoints with their text encoder and VAE inside (SD 1.5, SDXL, Illustrious, Pony) work with the built-in graph. Models that keep them in separate files (Flux, Anima and other new families) need a workflow.')
      : h('div.set-img-workflows', null,
        h('p.set-note.dim', null, 'Paste a workflow exported from ComfyUI with Workflow > Export (API). Put placeholders where Story Forge fills in values: %prompt% %negative% %seed% %width% %height% %steps% %cfg% %sampler% %scheduler% %model% %shift% %guidance%, and %image% %denoise% %start_step% for repainting a picture.'),
        h('div.set-row', null,
          Button({ label: 'Examples', icon: 'chevron-down', size: 'sm', variant: 'ghost', class: 'set-img-examples', onClick: example }),
          Button({ label: 'Load a file', icon: 'upload', size: 'sm', variant: 'quiet', onClick: () => loadFile(1) })),
        Field({ label: 'Workflow for new pictures' }, TextArea({ value: text, rows: 6, maxRows: 16, autosize: true, mono: true, class: 'set-img-workflow', ariaLabel: 'ComfyUI workflow', placeholder: '{ "3": { "class_type": "KSampler", "inputs": { "seed": "%seed%", ... } } }', onChange: (v) => commit(1, v) })),
        () => report((check.get() || {}).a, 'Workflow'),
        h('div.set-row', null, Button({ label: 'Load a file', icon: 'upload', size: 'sm', variant: 'quiet', onClick: () => loadFile(2) })),
        Field({ label: 'Workflow for repainting (optional)', hint: 'Used for sprites from a portrait and variations. Needs %image%; without it those are painted from the prompt alone.' },
          TextArea({ value: text2, rows: 4, maxRows: 16, autosize: true, mono: true, class: 'set-img-workflow2', ariaLabel: 'ComfyUI image-to-image workflow', onChange: (v) => commit(2, v) })),
        () => report((check.get() || {}).b, 'Repaint workflow'))));
}

/** ComfyUI picture to video: the user's video workflow (it loads the still through %image%). */
function videoWorkflowBlock(app, conf, set) {
  const text = signal(conf.workflowVideo || '');
  const check = signal(null);
  const runCheck = async () => {
    const m = await engine();
    if (!m) return;
    const r = text.peek().trim() ? m.validateWorkflow(text.peek()) : null;
    if (r && r.ok && !r.canImg2img) r.errors = [...r.errors, 'It has no %image%, so it cannot start from the picture.'];
    if (r && r.errors.length) r.ok = false;
    check.set(r);
  };
  const commit = (v) => { text.set(v); set('workflowVideo', v); runCheck(); };
  runCheck();
  return h('details.set-img-video', { open: !!String(conf.workflowVideo || '').trim() || null },
    h('summary', null, 'Picture to video (optional)'),
    h('p.set-note.dim', null, 'A ComfyUI workflow that turns a still into a short video (Wan image-to-video, LTX Video and the like), exported with Workflow > Export (API). It loads the picture with %image% and ends in a video or animated output node (SaveAnimatedWEBP, SaveVideo, SaveWEBM, VideoCombine). %prompt% %negative% %seed% %width% %height% %steps% %cfg% work too. With it set, pictures in the gallery get "Bring it to life as a video".'),
    h('div.set-row', null, Button({
      label: 'Load a file', icon: 'upload', size: 'sm', variant: 'quiet',
      onClick: async () => { const [file] = await pickFile({ accept: '.json,application/json' }); if (file) commit(await readFileAsText(file)); }
    })),
    Field({ label: 'Video workflow' }, TextArea({ value: text, rows: 4, maxRows: 16, autosize: true, mono: true, class: 'set-img-workflow-video', ariaLabel: 'ComfyUI video workflow', onChange: commit })),
    () => {
      const r = check.get();
      if (!r) return null;
      return h('div.set-img-check', { 'data-ok': String(!!r.ok) },
        h('p.set-result', { 'data-ok': String(!!r.ok) }, icon(r.ok ? 'check' : 'warn', { size: 14 }), h('span', null, r.ok ? `Video workflow: ${r.nodes} nodes, uses ${r.placeholders.map((x) => `%${x}%`).join(' ')}.` : 'The video workflow cannot run yet.')),
        r.errors.length ? h('ul.set-img-errors', null, r.errors.map((x) => h('li', null, x))) : null);
    });
}

const FACE_TEST_PROMPT = 'portrait of an adult woman, face in focus, upper body, looking at viewer, simple background';

/**
 * "Keeping characters consistent": the look lock switches (stored in settings.imageLook) and,
 * after Test, what this server supports (LoRAs, face sharpening, picture to video, weights).
 */
function consistencyBlock(app, id, p, conf, set, support) {
  const s = app.settings;
  if (!s.imageLook || typeof s.imageLook !== 'object') s.imageLook = {};
  const look = s.imageLook;
  const save = () => app.saveSettings();
  const put = (key, value) => { look[key] = value; save(); };
  const ls = signal(null);
  engine().then((m) => { if (m) ls.set(m.lookSettings(s)); });
  const v = (key, fallback) => { const x = ls.get(); return x ? x[key] : fallback; };
  const caps = p.caps || {};
  const faceBusy = signal(false);
  const testFace = () => app.task('Test face sharpening', async (sig) => {
    faceBusy.set(true);
    try {
      const m = await engine();
      // Forced on: the picture comes back only when the server ran the face pass.
      await m.generateImage(app.ctx, { prompt: FACE_TEST_PROMPT, width: 512, height: 640, seed: 7, signal: sig, raw: true, face: { prompt: 'adult woman, detailed face' } });
      set('features', { ...(conf.features || {}), faceFix: true });
      support.set({ ...(support.peek() || {}), faceFix: true });
      toast('Face sharpening works on this server: it is on for single-character pictures.', { tone: 'ok' });
    } catch (err) {
      if (!sig.aborted) toast(`Face sharpening did not work here: ${(err && err.message) || err}`, { tone: 'warn' });
    } finally {
      faceBusy.set(false);
    }
  }, { silent: true });

  const line = (ok, text) => h('li', { 'data-ok': String(ok) }, icon(ok === true ? 'check' : ok === 'maybe' ? 'info' : 'x', { size: 13 }), h('span', null, text));
  const supportList = () => {
    const r = support.get();
    if (!r) return h('p.set-note.dim', null, 'Press Test above to see what this server supports.');
    if (r.busy) return h('p.set-result', { 'data-ok': 'busy' }, Spinner({ size: 12 }), 'Asking the server what it supports...');
    return h('ul.set-look-support', null,
      line(!!r.weights, r.weights ? 'Identity weights: this model reads (tag:1.15)' : 'Identity weights: not for this model (natural sentences); opposites and the never-list still go into the negative'),
      caps.lora ? line(!!r.lora, r.lora ? `LoRAs: ${r.loras} on the server` : (id === 'comfyui' ? 'LoRAs: your workflow has no %loras%' : 'LoRAs: the server did not list them')) : line(false, 'LoRAs: not on this image source'),
      caps.faceFix ? line(r.faceFix === true ? true : r.faceFix === 'unproven' ? 'maybe' : false,
        r.faceFix === true ? 'Face sharpening: works here' : r.faceFix === 'unproven' ? 'Face sharpening: not proven yet (SwarmUI fetches its face finder on first use)' : 'Face sharpening: ADetailer is not installed') : line(false, 'Face sharpening: not on this image source'),
      caps.video ? line(!!r.video, r.video ? `Picture to video: ${r.videoModels.map(shortName).join(', ')}` : (id === 'comfyui' ? 'Picture to video: set a video workflow below' : 'Picture to video: no video model that starts from a picture')) : line(false, 'Picture to video: not on this image source'));
  };

  return h('div.set-look', { dataset: { look: '' } },
    h('h4.set-look-title', null, 'Keeping characters consistent'),
    h('p.set-note.dim', null, 'Each character keeps one identity in every picture: identity tags leaned on, the opposite hair and eye colours and a second figure in the negative, their LoRAs, a face pass, and a look check that repaints a picture that drifted. Each switch falls back quietly where the server cannot do it.'),
    () => h('div.set-grid', null,
      Field({ label: 'Lean on identity', inline: true, hint: 'Weights the identity tags where the model reads weights; opposites in the negative.' },
        Toggle({ checked: v('pressure', true), class: 'set-look-pressure', onChange: (b) => put('pressure', b) })),
      Field({ label: 'Identity weight' }, TextInput({ value: String(v('weight', 1.15)), type: 'number', size: 'sm', ariaLabel: 'Identity weight', class: 'set-look-weight', onChange: (x) => put('weight', Number(x)) })),
      Field({ label: 'Sharpen faces', hint: 'Auto: on where Test proved the server can.' }, Select({
        value: v('faceFix', 'auto'), size: 'sm', ariaLabel: 'Sharpen faces', class: 'set-look-face',
        options: [{ value: 'auto', label: 'Auto' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }], onChange: (x) => put('faceFix', x)
      })),
      Field({ label: 'Look check', hint: 'Compares a new picture with the portrait and repaints it when it drifted.' }, Select({
        value: v('lookCheck', 'colours'), size: 'sm', ariaLabel: 'Look check', class: 'set-look-check',
        options: [{ value: 'off', label: 'Off' }, { value: 'colours', label: 'Colours' }, { value: 'model', label: 'Colours and a vision model' }], onChange: (x) => { put('lookCheck', x); ls.set({ ...ls.peek(), lookCheck: x }); }
      })),
      Field({ label: 'Repaints', hint: 'At most this many automatic repaints; the best picture is kept.' }, Select({
        value: v('repaints', 2), size: 'sm', ariaLabel: 'Repaints', class: 'set-look-repaints',
        options: [0, 1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })), onChange: (x) => put('repaints', x)
      })),
      Field({ label: 'Paint from references', inline: true, hint: 'Full-body pictures and scenes start from the full-body reference.' },
        Toggle({ checked: v('references', true), class: 'set-look-refs', onChange: (b) => put('references', b) })),
      v('lookCheck') === 'model' ? Field({ label: 'My vision model can see pictures', inline: true, hint: 'For local servers that do not say so. The vision role in Models answers the look question.' },
        Toggle({ checked: v('writerSees', false), class: 'set-look-sees', onChange: (b) => put('writerSees', b) })) : null),
    h('div.set-look-support-wrap', null, h('span.set-look-sub', null, 'This server'), supportList),
    caps.faceFix && id === 'swarmui' ? h('div.set-row', null,
      Button({ label: 'Test face sharpening', icon: 'user', size: 'sm', variant: 'ghost', class: 'set-look-facetest', busy: faceBusy, onClick: testFace }),
      h('span.faint', null, 'Paints one small portrait with the face pass. The first run may take longer while SwarmUI fetches its face finder.')) : null);
}

function testRow(app, id, p, conf, support = null) {
  const out = signal(null);
  const test = () => app.task('Test image', async (sig) => {
    out.set({ busy: true });
    const m = await engine();
    if (!m || typeof m.generateImage !== 'function') { out.set({ ok: false, text: 'The image engine is not available in this build.' }); return; }
    const size = p.local ? 512 : 256;
    try {
      const asset = await m.generateImage(app.ctx, { prompt: IMAGE_TEST_PROMPT, width: size, height: size, seed: 7, signal: sig });
      const mm = asset.meta || {};
      out.set({
        ok: true, src: asset.dataUrl,
        text: `${asset.width}x${asset.height} in ${mm.seconds ?? '?'} s${mm.model ? ` by ${shortName(mm.model)}` : ''} · seed ${mm.seed ?? asset.seed}`
      });
      // What this server supports for keeping characters consistent (never fails the test).
      if (support && typeof m.probeImageFeatures === 'function') {
        support.set({ busy: true });
        support.set(await m.probeImageFeatures(app.ctx, id, { signal: sig }).catch(() => null));
      }
    } catch (err) {
      if (sig.aborted) { out.set(null); return; }
      out.set({ ok: false, text: explainImageError(app, err, p.name, conf, !!p.local) });
    }
  }, { silent: true });
  return h('div.set-row.set-img-test-row', null,
    Button({ label: p.local ? 'Test with a 512 px picture' : 'Test with a 256 px picture', icon: 'image', variant: 'ghost', size: 'sm', class: 'set-img-test', onClick: test }),
    () => {
      const r = out.get();
      if (!r) return null;
      if (r.busy) return h('span.set-result', { 'data-ok': 'busy' }, Spinner({ size: 12 }), 'Painting...');
      return h('span.set-result.set-img-result', { 'data-ok': String(!!r.ok) },
        r.src ? h('img.set-test-img', { src: r.src, alt: 'Test picture' }) : icon('warn', { size: 14 }), h('span', null, r.text));
    });
}

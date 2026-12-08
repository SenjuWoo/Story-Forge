// Setup (SPEC 6.21): what runs on this PC (GET /api/detect through the launcher), a plan that picks
// the best route for words, pictures and voice, applying it to the settings without touching keys,
// and the two proofs (one short line, one small picture). DOM-free; the screens are ui/setup.js.

import { providerFromTemplate, PROVIDER_TEMPLATES } from './llm-providers.js';
import { chat, LLMError } from './llm.js';
import { demoHandler } from './demo.js';
import { setImageProvider, setImageOption } from './settings.js';
import { modelSizeB } from './context.js';
import { deepClone } from './util.js';
import { MODEL_HINTS, SETUP_WORDS, IMAGE_TEST_PROMPT, VOICE_SERVERS } from '../data/index.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const shortModel = (id) => str(id).split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|gguf|pt|pth|sft)$/i, '');

// Servers that load a listed model on the first request (no model needs to be loaded beforehand).
const LOADS_ON_DEMAND = new Set(['lmstudio', 'ollama']);
// Picture servers in order of preference.
const PICTURE_ORDER = ['swarmui', 'comfyui', 'a1111'];

/**
 * Ask the launcher what runs on this PC. Null without the launcher (static hosting) or when the
 * call fails; never throws.
 * @param {{ fetchImpl?: Function, base?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, ms: number, servers: object[] }|null>}
 */
export async function detectServers({ fetchImpl, base = 'api', signal, timeoutMs = 12000 } = {}) {
  const f = fetchImpl || (typeof globalThis.fetch === 'function' ? (...a) => globalThis.fetch(...a) : null);
  if (!f) return null;
  const timer = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
  const sig = signal && timer && AbortSignal.any ? AbortSignal.any([signal, timer]) : (signal || timer);
  try {
    const res = await f(`${String(base).replace(/\/+$/, '')}/detect`, { headers: { Accept: 'application/json' }, signal: sig });
    if (!res || !res.ok) return null;
    const j = await res.json();
    return j && Array.isArray(j.servers) ? { ok: true, ms: Number(j.ms) || 0, servers: j.servers } : null;
  } catch {
    return null;
  }
}

/**
 * The best text model in a server's list for writing and roleplay (MODEL_HINTS): embedding, speech,
 * vision-encoder and picture models are never picked, tiny ones are skipped, chat and roleplay
 * names score higher. '' when nothing fits.
 * @param {string[]} models
 * @param {{ hints?: object }} [opts]
 * @returns {string}
 */
export function pickTextModel(models, { hints = MODEL_HINTS } = {}) {
  const avoid = (hints.avoid || []).map((p) => new RegExp(p, 'i'));
  const prefer = (hints.prefer || []).map((p) => ({ re: new RegExp(p.pattern, 'i'), weight: Number(p.weight) || 0 }));
  const [lo, hi] = hints.goodSizeB || [0, Infinity];
  let best = '';
  let bestScore = -Infinity;
  (Array.isArray(models) ? models : []).forEach((raw) => {
    const id = str(raw && typeof raw === 'object' ? raw.id : raw).trim();
    if (!id || avoid.some((re) => re.test(id))) return;
    const size = modelSizeB(id);
    if (size !== null && size < (hints.minSizeB || 0)) return;
    let score = prefer.reduce((n, p) => n + (p.re.test(id) ? p.weight : 0), 0);
    if (size !== null && size >= lo && size <= hi) score += Number(hints.sizeBonus) || 0;
    if (score > bestScore) { best = id; bestScore = score; }
  });
  return best;
}

function textChoice(server) {
  const loaded = str(server.loadedModel);
  const model = loaded || pickTextModel(server.models);
  const template = PROVIDER_TEMPLATES.find((t) => t.id === server.provider);
  return {
    route: 'local', server, providerId: server.source === 'settings' ? server.provider : (template ? template.id : 'custom'),
    templateId: template ? template.id : 'custom', baseUrl: server.url, model, loaded: !!loaded, context: Number(server.context) || 0,
    sentence: `found ${server.name}${model ? ` with ${shortModel(model)}` : ''}`
  };
}

/**
 * A plan for this PC: the best route for words, pictures and voice, the text candidates in order
 * (the screen proves them one by one), what was found, and one problem line with a fix for each
 * thing that stands in the way. Pure.
 *
 * Words: a local server with a loaded model, then one that loads a listed model on demand (LM
 * Studio, Ollama), then OpenRouter when a key is saved, then AI Horde (free), and the offline demo
 * last. Pictures: SwarmUI, then ComfyUI with a checkpoint, then Automatic1111, else Pollinations.
 * Voice: a speech server that answers, else the browser's voice.
 * @param {{ servers: object[] }|null} detect from detectServers (null without the launcher)
 * @param {object} settings AppSettings
 * @param {{ hasKey?: (providerId: string) => boolean }} [opts]
 * @returns {object} plan
 */
export function makePlan(detect, settings, { hasKey = () => false } = {}) {
  const servers = detect && Array.isArray(detect.servers) ? detect.servers : [];
  const launcher = !!detect;
  const up = (kind) => servers.filter((s) => s && s.ok && s.kind === kind);
  const problems = [];
  const sentences = [];

  // ----- words
  // 0.5.0: a llama-server that reads pictures (the Hermes forge) or the Backroom advisor is never
  // a writer candidate; they become the picture reader and the second opinion instead.
  const helpers = { critic: null, reader: null };
  const textServers = up('text').filter((s) => {
    if (s.role !== 'vision' && s.role !== 'critic') return true;
    const slot = s.role === 'critic' ? 'critic' : 'reader';
    if (!helpers[slot] && !s.needsKey) helpers[slot] = { ...textChoice(s), sentence: `found ${s.name}` };
    return false;
  });
  const candidates = [];
  const later = [];
  for (const s of textServers) {
    if (s.needsKey) {
      problems.push({ area: 'words', server: s.name, message: `${s.name} is running but wants its key.`, fix: `Paste the ${s.name} key in Settings > Models (where the words come from), then check again.` });
      continue;
    }
    const c = textChoice(s);
    if (c.loaded) candidates.push(c);
    else if (c.model && LOADS_ON_DEMAND.has(s.id)) later.push(c);
    else problems.push({ area: 'words', server: s.name, message: `${s.name} is running but has no model loaded.`, fix: `Load a model in ${s.name}, then press "Check everything again".` });
  }
  candidates.push(...later);
  if (hasKey('openrouter')) {
    candidates.push({ route: 'openrouter', providerId: 'openrouter', templateId: 'openrouter', model: '', sentence: 'OpenRouter with your key (its free router)' });
  }
  candidates.push({ route: 'horde', providerId: 'horde', templateId: 'horde', model: '', sentence: SETUP_WORDS.freeText });
  candidates.push({ route: 'demo', providerId: 'mock', templateId: 'mock', model: '', sentence: SETUP_WORDS.demoText });
  const text = candidates[0];

  // ----- pictures
  let picture = null;
  for (const id of PICTURE_ORDER) {
    for (const s of up('image').filter((x) => x.provider === id)) {
      if (picture) break;
      if (id === 'comfyui' && !(s.models || []).length) {
        problems.push({ area: 'pictures', server: s.name, message: `${s.name} is running but has no checkpoint model.`, fix: 'Put a checkpoint in ComfyUI\'s models/checkpoints folder, or paste a workflow for your model in Settings > Models > Pictures.' });
        continue;
      }
      const model = str(s.loadedModel) || str((s.models || [])[0]);
      picture = { providerId: id, baseUrl: s.url, model: str(s.loadedModel), server: s, sentence: `found ${s.name}${model ? ` with ${shortModel(model)}` : ''}` };
    }
  }
  for (const s of servers.filter((x) => x && x.kind === 'image' && !x.ok && x.note && /--api/.test(x.note))) {
    problems.push({ area: 'pictures', server: s.name, message: `${s.name} is running without its API.`, fix: 'Start it with --api (add it to COMMANDLINE_ARGS in webui-user.bat), then check again.' });
  }
  if (!picture) picture = { providerId: 'pollinations', baseUrl: '', model: '', server: null, sentence: SETUP_WORDS.freePictures };

  // ----- voice
  const voiceServer = up('voice')[0] || null;
  const voiceData = voiceServer ? VOICE_SERVERS.find((v) => v.id === voiceServer.id) : null;
  const voice = voiceServer
    // The base URL core/voice.js expects (data/voices.js) wins over the probe path.
    ? { engine: 'server', server: voiceServer, baseUrl: voiceData ? voiceData.baseUrl : voiceServer.url, kind: voiceData ? voiceData.kind : 'openai', model: voiceData ? voiceData.model : '', sentence: `found ${voiceServer.name}` }
    : { engine: 'browser', server: null, sentence: SETUP_WORDS.browserVoice };

  if (!launcher) problems.push({ area: 'launcher', message: 'Opened without the launcher: programs on this PC cannot be found.', fix: 'Start Story Forge with StoryForge.cmd (or `python server/storyforge.py serve`).' });
  sentences.push(`${SETUP_WORDS.words}: ${text.sentence}.`, `${SETUP_WORDS.pictures}: ${picture.sentence}.`, `${SETUP_WORDS.voice}: ${voice.sentence}.`);
  if (!launcher) sentences.push(SETUP_WORDS.noLauncher);
  if (helpers.critic) sentences.push(`${SETUP_WORDS.critic}: ${helpers.critic.sentence}.`);
  if (helpers.reader) sentences.push(`${SETUP_WORDS.reader}: ${helpers.reader.sentence}.`);
  return {
    launcher, text, textCandidates: candidates, picture, voice, problems, sentences, critic: helpers.critic, reader: helpers.reader,
    found: { text: textServers, image: up('image'), voice: up('voice') }
  };
}

function ensureProvider(s, choice) {
  const list = Array.isArray(s.providers) ? s.providers : (s.providers = []);
  let p = list.find((x) => x && x.id === choice.providerId && (!choice.baseUrl || !x.baseUrl || x.baseUrl === choice.baseUrl));
  if (!p && choice.baseUrl) p = list.find((x) => x && x.templateId === choice.templateId && x.baseUrl === choice.baseUrl);
  if (!p) {
    const ids = new Set(list.map((x) => x && x.id));
    let id = choice.providerId || choice.templateId;
    for (let i = 2; ids.has(id); i++) id = `${choice.providerId || choice.templateId}-${i}`;
    p = providerFromTemplate(choice.templateId, { id }) || providerFromTemplate('custom', { id });
    if (choice.baseUrl) p.baseUrl = choice.baseUrl;
    if (choice.templateId === 'custom' && choice.server) {
      p.name = choice.server.name;
      p.useProxy = true;
    }
    list.push(p);
  }
  return p;
}

/**
 * New settings with a plan applied (the input is not changed). Keys are never read, written or
 * removed: they live outside the settings. The context budget is set from the server only while it
 * is on Automatic.
 * @param {object} settings
 * @param {object} plan from makePlan (or one text candidate in `plan.text`)
 * @param {{ text?: boolean, picture?: boolean, voice?: boolean }} [which]
 * @returns {object}
 */
export function applyPlan(settings, plan, { text = true, picture = true, voice = true } = {}) {
  const s = deepClone(settings || {});
  s.roles = s.roles || {};
  if (text && plan && plan.text) {
    const p = ensureProvider(s, plan.text);
    s.roles.writer = { providerId: p.id, model: str(plan.text.model) };
    const ctxTokens = Number(plan.text.context) || 0;
    if (ctxTokens > 0 && !(Number(s.contextBudget) > 0)) s.contextBudget = Math.min(131072, Math.floor(ctxTokens / 1024) * 1024 || ctxTokens);
  }
  // The second opinion and the picture reader: set when found and the role is still empty, so a
  // choice the user made is never replaced.
  if (text && plan && plan.critic && !(s.roles.critic && s.roles.critic.providerId)) {
    const p = ensureProvider(s, plan.critic);
    s.roles.critic = { providerId: p.id, model: str(plan.critic.model) };
  }
  if (text && plan && plan.reader && !(s.roles.vision && s.roles.vision.providerId)) {
    const p = ensureProvider(s, plan.reader);
    s.roles.vision = { providerId: p.id, model: str(plan.reader.model) };
  }
  if (picture && plan && plan.picture) {
    const pic = plan.picture;
    if (pic.baseUrl) setImageOption(s, pic.providerId, 'baseUrl', pic.baseUrl);
    if (pic.model) setImageOption(s, pic.providerId, 'model', pic.model);
    setImageProvider(s, pic.providerId);
  }
  if (voice && plan && plan.voice && plan.voice.engine === 'server') {
    s.speech = { ...(s.speech && typeof s.speech === 'object' ? s.speech : {}), engine: 'server' };
    const providers = s.speechProviders && typeof s.speechProviders === 'object' ? s.speechProviders : {};
    s.speechProviders = { ...providers, server: { ...(providers.server || {}), kind: plan.voice.kind || 'openai', baseUrl: plan.voice.baseUrl, model: str(plan.voice.model), useProxy: true } };
  }
  return s;
}

/** Plain words for a failed text proof. */
export function textCause(err, provider) {
  const name = (provider && (provider.name || provider.id)) || 'The model';
  const local = provider && /^https?:\/\/(127\.|localhost|\[::1\])/.test(str(provider.baseUrl));
  const code = err && err.code;
  if (code === 'network') return local ? `${name} did not answer. Is it running? Start it, then check again.` : `${name} could not be reached. Is the internet connection up?`;
  if (code === 'auth') return `${name} refused the key. Paste a new key in Settings > Models.`;
  if (code === 'credits') return `${name} says the account is out of credits.`;
  if (code === 'rate_limit') return `${name} says too many requests right now. Wait a minute and check again.`;
  if (code === 'aborted') return 'It took too long to answer (or it was stopped).';
  if (code === 'empty') return `${name} answered with no text. Try another model.`;
  if (code === 'bad_request' && /no model/i.test(str(err.message))) return `${name} has no model loaded. Load one, then check again.`;
  return str(err && err.message) || 'Something went wrong.';
}

function withTimeout(signal, ms) {
  const timer = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
  return signal && timer && AbortSignal.any ? AbortSignal.any([signal, timer]) : (signal || timer);
}

/**
 * Prove the writer works: send one short line, return the reply or the cause in plain words.
 * Never throws.
 * @param {object} ctx app context (core/context.js)
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, reply?: string, model?: string, seconds?: number, cause?: string }>}
 */
export async function proveText(ctx, { signal, timeoutMs = 60000 } = {}) {
  let provider = null;
  const sig = withTimeout(signal, timeoutMs);
  const started = Date.now();
  try {
    const r = await ctx.resolve('writer', { signal: sig });
    provider = r.provider;
    const res = await chat({
      provider: provider.kind === 'mock' ? { ...provider, handler: provider.handler || demoHandler } : provider,
      model: r.model || '', models: r.models && r.models.length ? r.models : undefined,
      messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
      params: { max_tokens: 64, temperature: 0 }, stream: false, signal: sig,
      meta: { task: 'setup.prove', kind: 'text', vars: {}, project: { title: 'Setup', premise: '' } }
    });
    const reply = str(res && res.text).trim();
    if (!reply) throw new LLMError('empty');
    return { ok: true, reply: reply.slice(0, 120), model: str(res.model || r.model), seconds: Math.round((Date.now() - started) / 100) / 10 };
  } catch (err) {
    // A thinking model can spend a short budget on reasoning alone: it answered, so it works.
    if (err && err.code === 'empty' && /reasoning/i.test(str(err.message))) {
      return { ok: true, reply: '(it thought about it; real replies get a bigger budget)', model: '', seconds: Math.round((Date.now() - started) / 100) / 10 };
    }
    return { ok: false, cause: textCause(err, provider) };
  }
}

/**
 * Prove pictures work: one small picture through the image engine (the same request as Settings >
 * Pictures > Test). Never throws.
 * @param {object} ctx app context with settings, proxyBase, getKey, fetchImpl
 * @param {{ signal?: AbortSignal, size?: number, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, asset?: object, model?: string, seconds?: number, cause?: string }>}
 */
export async function provePicture(ctx, { signal, size, timeoutMs = 240000 } = {}) {
  let engine;
  try {
    engine = await import('./images.js');
  } catch {
    return { ok: false, cause: 'The picture engine is not in this copy of Story Forge.' };
  }
  const role = ctx && ctx.settings && ctx.settings.roles && ctx.settings.roles.image;
  const pid = (role && role.providerId) || 'pollinations';
  if (pid === 'none') return { ok: false, cause: 'Pictures are turned off.' };
  const local = ['swarmui', 'comfyui', 'a1111'].includes(pid);
  const px = size || (local ? 512 : 256);
  const started = Date.now();
  try {
    const asset = await engine.generateImage(ctx, { prompt: IMAGE_TEST_PROMPT, width: px, height: px, seed: 7, signal: withTimeout(signal, timeoutMs) });
    const meta = (asset && asset.meta) || {};
    return { ok: true, asset, model: str(meta.model), seconds: Number(meta.seconds) || Math.round((Date.now() - started) / 1000) };
  } catch (err) {
    const code = err && err.code;
    const name = (engine.IMAGE_PROVIDERS.find((p) => p.id === pid) || {}).name || pid;
    if (code === 'network') return { ok: false, cause: `${name} did not answer. Is it running?` };
    if (code === 'aborted') return { ok: false, cause: 'It took too long to paint (or it was stopped).' };
    return { ok: false, cause: str(err && err.message) || 'The picture failed.' };
  }
}

/**
 * What works, from the settings and the last check (no network). Each area: { ok, state, label, fix }
 * with state 'ok' | 'unchecked' | 'problem' | 'off'. `last` is the record ui/setup.js keeps after a
 * check: { at, text: { ok, cause }, picture: { ok, cause }, plan }.
 * @param {object} settings
 * @param {object|null} last
 * @param {{ launcher?: boolean, hasKey?: (id: string) => boolean }} [opts]
 * @returns {{ words: object, pictures: object, voice: object, problems: object[], checkedAt: string|null }}
 */
export function statusFrom(settings, last, { launcher = false, hasKey = () => false } = {}) {
  const s = settings || {};
  const writerId = s.roles && s.roles.writer && s.roles.writer.providerId;
  const writer = (s.providers || []).find((p) => p && p.id === writerId) || null;
  const imageId = (s.roles && s.roles.image && s.roles.image.providerId) || 'pollinations';
  const problems = [];
  const words = { area: 'words', ok: true, state: 'unchecked', label: writer ? (writer.name || writer.id) : 'not set', fix: '' };
  if (!writer) Object.assign(words, { ok: false, state: 'problem', fix: 'Pick where the words come from in Settings > Models.' });
  else if (writer.kind === 'openrouter' && !hasKey(writer.id)) Object.assign(words, { ok: false, state: 'problem', fix: 'OpenRouter needs a key: sign in with OpenRouter or paste a key in Settings > Models.' });
  else if (writer.useProxy && !launcher) Object.assign(words, { ok: false, state: 'problem', fix: 'This server is on your PC: start Story Forge with StoryForge.cmd so the page can reach it (the launcher proxy).' });
  else if (last && last.text) Object.assign(words, last.text.ok ? { state: 'ok' } : { ok: false, state: 'problem', fix: last.text.cause });
  else if (writer.kind === 'horde' || writer.kind === 'mock') words.state = 'ok';
  const pictures = { area: 'pictures', ok: true, state: 'unchecked', label: imageId, fix: '' };
  if (imageId === 'none') Object.assign(pictures, { ok: false, state: 'off', fix: 'Pictures are turned off: pick a picture service in Settings > Models > Pictures.' });
  else if (['swarmui', 'comfyui', 'a1111'].includes(imageId) && !launcher) Object.assign(pictures, { ok: false, state: 'problem', fix: 'This picture server is on your PC: start Story Forge with StoryForge.cmd so the page can reach it.' });
  else if (last && last.picture) Object.assign(pictures, last.picture.ok ? { state: 'ok' } : { ok: false, state: 'problem', fix: last.picture.cause });
  else if (imageId === 'pollinations') pictures.state = 'ok';
  const engine = s.speech && s.speech.engine === 'server' ? 'server' : 'browser';
  const server = s.speechProviders && s.speechProviders.server;
  const voice = { area: 'voice', ok: true, state: 'ok', label: engine === 'server' ? str(server && server.baseUrl) || 'speech server' : SETUP_WORDS.browserVoice, fix: '' };
  if (engine === 'server' && !launcher) Object.assign(voice, { ok: false, state: 'problem', fix: 'The speech server is on your PC: start Story Forge with StoryForge.cmd.' });
  for (const a of [words, pictures, voice]) if (!a.ok) problems.push({ area: a.area, message: a.fix, fix: a.fix });
  for (const p of (last && last.plan && last.plan.problems) || []) if (!problems.some((x) => x.message === p.message)) problems.push(p);
  return { words, pictures, voice, problems, checkedAt: (last && last.at) || null };
}

// The app context: the single door to a model. ctx.run(taskId, opts) resolves the task's role to a
// provider and model, builds the messages, calls chat(), auto-continues cut-off prose, retries bad
// JSON, cleans text, accounts usage and emits events. SPEC 6.4 + 6.15.

import { chat, listModels, embed, LLMError, configureLLM, isLocalProvider } from './llm.js';
import { recallFor, recallQuery } from './recall.js';
import { normRecall } from './lore-settings.js';
import { generateJson } from './json.js';
import { resolveRole, getKey, firstRunSettings } from './settings.js';
import { createPresets } from './presets.js';
import { buildProse, buildUtility, explicitLaneSamplerId, presetLane, resolveSamplerId, resolveStack, sessionHistory, storyHistory } from './prompt.js';
import { formatProfileOf } from './prompt-render.js';
import { newProject } from './schema.js';
import { wordCount, estimateTokens } from './util.js';
import { LENGTHS, UTILITY_PARAMS } from '../data/index.js';
import { demoHandler } from './demo.js';
import { cleanProse, cleanText, joinContinuation, completeProse, looksCutOff, projectMeta } from './context-text.js';

export { cleanProse, cleanText, joinContinuation, completeProse, stripOverlap } from './context-text.js';

const MAX_CONTINUATIONS = 3;
const DEFAULT_CONTEXT = 8192;
// The most context "Automatic" uses: a whole novel (about 96,000 words). A bigger one is a choice
// (the Settings budget, a preset or a mode's own size), because every call pays for it.
const CONTEXT_CAP = 131072;
// Room for a model that reasons before it answers: its thinking counts against the reply cap.
const THINK_ROOM = 8192;

/**
 * Size in billions of parameters parsed from a model id ("L3-8B" -> 8, "8x7B" -> 56,
 * "Qwen2.5-1.5B" -> 1.5, "270M" -> 0.27), or null when the id does not say.
 * @param {string} id
 * @returns {number|null}
 */
export function modelSizeB(id) {
  const s = String(id || '').toLowerCase();
  let m = /(?:^|[^a-z0-9.])(\d+)x(\d+(?:\.\d+)?)b(?![a-z0-9])/.exec(s);
  if (m) return Number(m[1]) * Number(m[2]);
  m = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z0-9])/.exec(s);
  if (m) return Number(m[1]);
  m = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)m(?![a-z0-9])/.exec(s);
  if (m) return Number(m[1]) / 1000;
  return null;
}

/**
 * Choose AI Horde text models for an empty model id: drop ids matching "debug", embedding models
 * and sizes under 3B; prefer models with a context of 4096 or more (falling back to the rest when
 * none qualify); sort by workers (most first), then queue (shortest first). Returns the top
 * `count` ModelInfo objects (send their ids as `models`).
 * @param {object[]} list ModelInfo[] from listModels
 * @param {{ count?: number }} [opts]
 * @returns {object[]}
 */
export function pickHordeModels(list, { count = 3 } = {}) {
  const usable = (Array.isArray(list) ? list : []).filter((m) => {
    if (!m || !m.id) return false;
    if (/debug/i.test(m.id) || /embed/i.test(m.id)) return false;
    const size = modelSizeB(m.id);
    return size === null || size >= 3;
  });
  const big = usable.filter((m) => (Number(m.context) || 0) >= 4096);
  const pool = big.length ? big : usable;
  const workers = (m) => (m.queue && Number(m.queue.workers)) || 0;
  const queued = (m) => (m.queue && Number(m.queue.queued)) || 0;
  return pool.map((m, i) => ({ m, i }))
    .sort((a, b) => workers(b.m) - workers(a.m) || queued(a.m) - queued(b.m) || a.i - b.i)
    .slice(0, Math.max(1, count)).map((x) => x.m);
}

function mergeInfos(infos) {
  const list = infos.filter(Boolean);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const pos = (k) => list.map((m) => Number(m[k]) || 0).filter((n) => n > 0);
  return {
    ...list[0],
    context: pos('context').length ? Math.min(...pos('context')) : 0,
    maxOutput: pos('maxOutput').length ? Math.min(...pos('maxOutput')) : 0,
    vision: list.every((m) => m.vision),
    reasons: list.some((m) => m.reasons),
    ids: list.map((m) => m.id)
  };
}

// Providers whose model lists report image input reliably; elsewhere `vision: false` means unknown.
const VISION_REPORTED = new Set(['openrouter', 'horde']);

// Model ids that read pictures, for servers whose model list does not say (LM Studio, Ollama,
// KoboldCpp, llama.cpp ...). Matched on whole name parts.
export const VISION_MODEL_NAME = /(?:^|[^a-z0-9])(?:llava|bakllava|vl|vision|visual|pixtral|moondream|minicpm-?v|minicpm-?o|gemma-?3|gemma-?4|internvl|cogvlm|molmo|idefics|smolvlm|phi-?3\.5-?vision|phi-?4-?multimodal|mistral-small-3\.[12]|llama-?4|qwen\d(?:\.\d)?-?(?:vl|omni)|glm-?4\.?\dv|kimi-vl|joycaption|florence)(?=$|[^a-z])/i;

/**
 * Can this model read pictures? true / false when the list says so, else a guess from the name
 * (null when the name says nothing either).
 * @param {object|null} info ModelInfo
 * @param {object} provider
 * @returns {boolean|null}
 */
export function seesPictures(info, provider) {
  if (!info) return null;
  if (info.vision === true) return true;
  if (VISION_MODEL_NAME.test(String(info.id || '')) || VISION_MODEL_NAME.test(String(info.name || ''))) return true;
  if (provider && VISION_REPORTED.has(provider.kind)) return false;
  return null;
}

function addUsage(total, u) {
  total.promptTokens += Number(u && u.promptTokens) || 0;
  total.completionTokens += Number(u && u.completionTokens) || 0;
  total.cost += Number(u && u.cost) || 0;
}

/**
 * Create the app context.
 * @param {{ store?: object, settings?: object, presets?: object, fetchImpl?: Function,
 *   keyStorage?: object, log?: Function }} [opts]
 * @returns {object} ctx: run, models, modelInfo, contextLength, resolve, on, settings, presets, store
 */
const hasContent = (v) => !!v && typeof v === 'object' && Object.values(v).some((x) => x !== undefined && x !== null && (typeof x !== 'object' || Object.keys(x).length));

/**
 * After a successful prose turn, keep what the turn changed: lore timers (sticky / cooldown) and
 * {{setvar}} variables, on the chat for a session, else on the story; global variables on the
 * project memory. A key is only written when there is something to keep or it already exists,
 * so projects without lore state stay byte-identical.
 */
export function persistTurnState(project, session, built) {
  if (!built || !built.loreState) return;
  const put = (obj, key, value) => {
    if (!obj) return;
    if (hasContent(value) || Object.prototype.hasOwnProperty.call(obj, key)) obj[key] = value;
  };
  const plain = (v) => (v && typeof v === 'object' && Object.keys(v).length ? v : {});
  if (session) {
    put(session, 'loreState', built.loreState);
    if (built.macroVars) put(session, 'vars', plain(built.macroVars.local));
  } else {
    if (project.memory) put(project.memory, 'loreState', built.loreState);
    if (built.macroVars && project.story) put(project.story, 'vars', plain(built.macroVars.local));
  }
  if (built.macroVars && project.memory) put(project.memory, 'vars', plain(built.macroVars.global));
}

export function createContext({ store = null, settings, presets, fetchImpl, keyStorage, log, proxyBase } = {}) {
  const thinkers = new Set(); // models seen to reason, as `provider|model`
  const listeners = new Map();
  const modelCache = new Map();

  const emit = (event, data) => {
    for (const fn of listeners.get(event) || []) {
      try {
        fn(data);
      } catch (err) {
        if (typeof log === 'function') log({ type: 'listener-error', event, message: String(err && err.message || err) });
      }
    }
  };

  const configure = () => {
    const c = {};
    if (fetchImpl) c.fetchImpl = fetchImpl;
    if (log) c.log = log;
    if (proxyBase !== undefined) c.proxyBase = proxyBase;
    if (Object.keys(c).length) configureLLM(c);
  };

  // Runtime copy of a provider: key attached in memory only, offline demo for a bare mock.
  const runtimeProvider = (p) => {
    const rp = { ...p };
    if (rp.kind === 'mock') {
      if (typeof rp.handler !== 'function') rp.handler = demoHandler;
    } else {
      const key = getKey(rp.id, keyStorage);
      if (key) rp.apiKey = key;
    }
    return rp;
  };

  const ctx = {
    store,
    settings: settings || firstRunSettings(),
    presets: presets || createPresets(),
    /** Report of the most recent run (for the context meter). */
    lastReport: null,

    /** Subscribe to 'call' events ({ phase: start|end|error, taskId, ... }). Returns unsubscribe. */
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event) && listeners.get(event).delete(fn);
    },

    /** Model list of a provider (cached per provider; failures are not cached). */
    async models(providerId, { refresh = false, signal } = {}) {
      const p = (ctx.settings.providers || []).find((x) => x && x.id === providerId);
      if (!p) throw new LLMError('bad_request', `Unknown provider "${providerId}"`);
      if (p.kind === 'mock' && Array.isArray(p.models)) return p.models;
      if (!refresh && modelCache.has(providerId)) return modelCache.get(providerId);
      configure();
      const pending = listModels(runtimeProvider(p), { signal });
      modelCache.set(providerId, pending);
      try {
        return await pending;
      } catch (err) {
        modelCache.delete(providerId);
        throw err;
      }
    },

    /**
     * Provider, model and capability info for a role. An empty model id is resolved (SPEC 6.15):
     * horde -> pickHordeModels (top three as `models`), openrouter -> 'openrouter/free', others ->
     * the first listed model. Rejects with LLMError('bad_request') when nothing can be chosen.
     */
    async resolve(role = 'writer', { signal, route = null } = {}) {
      // `route` ({ providerId, model }) picks a provider and model for one call (the picture reader).
      const routed = route && route.providerId ? (ctx.settings.providers || []).find((p) => p && p.id === route.providerId) : null;
      const r = routed ? { provider: routed, model: String(route.model || ''), role } : resolveRole(ctx.settings, role);
      const provider = r.provider;
      const tryList = async () => {
        try {
          return await ctx.models(provider.id, { signal });
        } catch (err) {
          if (err && err.code === 'aborted') throw err;
          return null;
        }
      };
      let model = r.model || '';
      let models = null;
      let infos = [];
      if (model) {
        const list = await tryList();
        infos = [(list || []).find((m) => m.id === model) || null];
      } else if (provider.kind === 'horde') {
        const list = await ctx.models(provider.id, { signal });
        const picks = pickHordeModels(list);
        if (!picks.length) throw new LLMError('bad_request', 'AI Horde has no suitable text model online right now. Pick a model in Settings or try again shortly.');
        models = picks.map((m) => m.id);
        infos = picks;
      } else if (provider.kind === 'openrouter') {
        model = 'openrouter/free';
        const list = await tryList();
        infos = [(list || []).find((m) => m.id === model) || null];
      } else {
        const list = provider.kind === 'mock' ? await tryList() : await ctx.models(provider.id, { signal });
        const first = (list || [])[0];
        if (!first && provider.kind !== 'mock') {
          throw new LLMError('bad_request', `No model is available from ${provider.name || provider.id}. Start the server and load a model, or pick a model in Settings.`);
        }
        model = first ? first.id : '';
        infos = [first || null];
      }
      const info = mergeInfos(infos);
      return { role: r.role, provider, model, models, info, contextTokens: ctx.contextLengthFor(info) };
    },

    /**
     * A model that can actually read a picture, or null when none is set up (SPEC 6.6). Order: the
     * vision role when the user set one (trusted, unless its list says it cannot see); the vision
     * route when its model is known to see; then every configured provider: a free OpenRouter model
     * with image input, a paid one only when OpenRouter is the user's writer, a local model whose
     * name marks it as a vision model. Resolves to { providerId, model, name, label } (providerId
     * '' = the vision role as configured).
     * @param {{ signal?: AbortSignal }} [opts]
     * @returns {Promise<{ providerId: string, model: string, name: string, label: string }|null>}
     */
    async pictureReader({ signal } = {}) {
      const providers = (ctx.settings.providers || []).filter(Boolean);
      const byId = (id) => providers.find((p) => p.id === id) || null;
      const roles = ctx.settings.roles || {};
      const set = roles.vision && roles.vision.providerId && byId(roles.vision.providerId);
      const tryList = async (p) => {
        try { return await ctx.models(p.id, { signal }); } catch (err) { if (err && err.code === 'aborted') throw err; return []; }
      };
      let current = null;
      try { current = await ctx.resolve('vision', { signal }); } catch (err) { if (err && err.code === 'aborted') throw err; }
      if (current) {
        const sees = seesPictures(current.info, current.provider);
        if (sees === true || (set && sees !== false)) {
          return { providerId: '', model: current.model, name: current.provider.name || current.provider.id, label: `${current.provider.name || current.provider.id}${current.model ? ` / ${current.model}` : ''}` };
        }
      }
      const writer = roles.writer && byId(roles.writer.providerId);
      const ranked = [...providers].sort((a, b) => (isLocalProvider(b) ? 1 : 0) - (isLocalProvider(a) ? 1 : 0));
      for (const p of ranked) {
        if (p.kind === 'mock' || p.kind === 'horde') continue;
        if (p.kind === 'openrouter' && !getKey(p.id, keyStorage)) continue;
        const list = await tryList(p);
        const seeing = list.filter((m) => seesPictures(m, p) === true);
        if (!seeing.length) continue;
        const free = seeing.filter((m) => m.free);
        const pick = (p.kind === 'openrouter' ? (free[0] || (writer && writer.id === p.id ? seeing[0] : null)) : seeing[0]);
        if (pick) return { providerId: p.id, model: pick.id, name: p.name || p.id, label: `${p.name || p.id} / ${pick.name || pick.id}` };
      }
      return null;
    },

    /** Context length for a ModelInfo: a set budget wins (bounded by the model), else the model's, else 8192; up to 128k without a budget. */
    contextLengthFor(info) {
      const budget = Number(ctx.settings && ctx.settings.contextBudget) || 0;
      const model = info && Number(info.context) > 0 ? Number(info.context) : 0;
      if (budget > 0) return model ? Math.min(budget, model) : budget;
      return Math.min(model || DEFAULT_CONTEXT, CONTEXT_CAP);
    },

    /**
     * Embedding vectors through the utility role's provider (else the writer's). The model is
     * `opts.model`, else the first listed model whose id says "embed"; without one it rejects
     * with LLMError('bad_request') and recall falls back to keywords.
     * @param {string[]} texts
     * @param {{ model?: string, signal?: AbortSignal }} [opts]
     * @returns {Promise<{ vectors: number[][], model: string }>}
     */
    async embed(texts, { model = '', signal } = {}) {
      const r = resolveRole(ctx.settings, 'utility');
      const provider = r.provider;
      if (!provider) throw new LLMError('bad_request', 'No provider for embeddings');
      let id = String(model || '').trim();
      if (!id && provider.kind !== 'mock') {
        let list = [];
        try {
          list = await ctx.models(provider.id, { signal });
        } catch (err) {
          if (err && err.code === 'aborted') throw err;
        }
        const found = (list || []).find((m) => /embed/i.test(m.id));
        if (!found) throw new LLMError('bad_request', `No embedding model is listed by ${provider.name || provider.id}. Name one in the recall settings.`);
        id = found.id;
      }
      configure();
      return embed({ provider: runtimeProvider(provider), model: id, input: texts, signal });
    },

    /** Context length for a role (never rejects; 8192 when the model is unknown). */
    async contextLength(role = 'writer') {
      try {
        return (await ctx.resolve(role)).contextTokens;
      } catch {
        return ctx.contextLengthFor(null);
      }
    },

    /** Cached ModelInfo for a role's model, or null. */
    async modelInfo(role = 'writer') {
      try {
        return (await ctx.resolve(role)).info || null;
      } catch {
        return null;
      }
    },

    /**
     * Run a task. See SPEC 6.4. Extra opts: chapterId, validate (json), retries (json), extraSystem,
     * extra (fields merged into the request body last, e.g. a llama-server's chat_template_kwargs).
     * @returns {Promise<{ text: string, value: unknown, usage: object, model: string, report: object,
     *   attempts: number, finishReason: string, reasoning: string }>}
     */
    async run(taskId, opts = {}) {
      const started = Date.now();
      const task = ctx.presets.task(taskId);
      const kind = task.kind || 'text';
      const images = (opts.images || []).filter(Boolean);
      const base = { taskId, kind, role: task.role };
      let resolved;
      try {
        resolved = await ctx.resolve(task.role, { signal: opts.signal, route: opts.route || null });
        const { provider, info } = resolved;
        if ((task.role === 'vision' || images.length) && info && info.vision === false
          && (VISION_REPORTED.has(provider.kind) || (provider.kind === 'mock' && Array.isArray(provider.models)))) {
          throw new LLMError('bad_request', `The selected model cannot read images (${info.id || resolved.model || 'unknown model'}). Pick a vision model for the vision role in Settings.`);
        }
      } catch (err) {
        emit('call', { ...base, phase: 'error', error: err });
        throw err;
      }
      const { provider, info, contextTokens } = resolved;
      const project = opts.project || null;
      const vars = { ...(opts.vars || {}) };

      // Output length: words -> tokens, or the task's ceiling; clamped to the model.
      let words = Number(opts.words) || 0;
      if (kind === 'prose') {
        if (!words) words = Number(vars.words) || 0;
        if (!words) {
          const len = LENGTHS.find((l) => l.id === (project && project.settings && project.settings.responseLength));
          words = len ? len.words : 350;
        }
        if (vars.words === undefined || vars.words === '') vars.words = words;
      }
      // Per-mode samplers (0.4.4 lanes, 0.4.6 task lanes): writing, chat, adventure, RPG, the
      // living world and visual novels each carry their own; opts.session/taskId decides the lane.
      // JSON tasks keep the utility base unless their lane was set explicitly (vn/sim/rpg), in
      // which case the lane sampler's values override the task's built-in temperatures (its
      // max_tokens ceiling still stands).
      const laneSettings = project && project.settings;
      const laneExplicitId = explicitLaneSamplerId(laneSettings, opts.session, taskId);
      const laneIsJsonLane = ['vn', 'sim', 'rpg'].includes(presetLane(taskId, opts.session));
      const laneSampler = laneExplicitId
        ? ((ctx.presets.get('sampler', laneExplicitId) || {}).params || {})
        : null;
      const sampler = kind === 'prose'
        ? ((ctx.presets.get('sampler', resolveSamplerId(laneSettings, opts.session, taskId)) || {}).params || {})
        : (laneSampler && laneIsJsonLane ? laneSampler : UTILITY_PARAMS);
      const params = { ...sampler, ...(task.params || {}), ...(opts.params || {}) };
      if (kind !== 'prose' && laneSampler && laneIsJsonLane) {
        for (const k of ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'frequency_penalty', 'presence_penalty', 'reasoning_effort']) {
          if (sampler[k] !== undefined) params[k] = sampler[k];
        }
        if (opts.params) for (const k of Object.keys(opts.params)) params[k] = opts.params[k];
      }
      // Context size for this call (0.4.7 preset, 0.4.8 per-mode setting): the story's own
      // per-mode context size wins, then the preset sampler's `max_context`, then the resolved
      // model context under the global Settings budget. An explicit size may exceed the
      // automatic 128k cap; the global budget still caps everything.
      const laneCtxKeys = { write: 'contextWrite', chat: 'contextChat', call: 'contextChat', play: 'contextPlay', rpg: 'contextRpg', sim: 'contextSim', vn: 'contextVn' };
      const laneCtx = Number(laneSettings && laneSettings[laneCtxKeys[presetLane(taskId, opts.session)]]) || 0;
      const presetCtx = Number(sampler && sampler.max_context) || 0;
      let effectiveCtx = contextTokens;
      const modelCtx = info && Number(info.context) > 0 ? Number(info.context) : 0;
      const budgetCap = Number(ctx.settings && ctx.settings.contextBudget) || 0;
      const capBy = (n) => {
        let v = Math.min(n, modelCtx || n);
        if (budgetCap > 0) v = Math.min(v, budgetCap);
        return v;
      };
      if (laneCtx > 0) effectiveCtx = capBy(laneCtx);
      else if (presetCtx > 0) effectiveCtx = capBy(presetCtx);
      // Reply length (0.4.7): caller, then the task's ceiling, then the preset sampler's
      // max_tokens (WooJuice runs 40000 so reasoning models have room to think), then the
      // passage-length setting. Built-in samplers set no max_tokens, so this changes nothing
      // until a preset carries one.
      const samplerMax = (kind === 'prose' || laneSampler) ? (Number(sampler.max_tokens) || 0) : 0;
      let maxTokens = (opts.params && opts.params.max_tokens)
        || (Number(task.params && task.params.max_tokens) || 0)
        || samplerMax
        || (words ? Math.round(words * 1.5 + 64) : 600);
      const replyRoom = (n) => Math.max(16, Math.min(n, (info && Number(info.maxOutput)) || Infinity, Math.floor(effectiveCtx / 2)));
      // A ceiling sized for the answer starves a model that thinks first, so one known to reason
      // (its model list says so, or it did earlier) starts with room for that.
      const modelKey = `${provider.id}|${resolved.model || (resolved.models || [])[0] || ''}`;
      if ((info && info.reasons) || thinkers.has(modelKey)) maxTokens = Math.max(maxTokens, Math.min(THINK_ROOM, Math.floor(effectiveCtx / 4)));
      maxTokens = replyRoom(maxTokens);
      params.max_tokens = maxTokens;

      let built;
      if (kind === 'prose') {
        const proj = project || newProject();
        const session = opts.session || null;
        // Meaning recall needs an async embeddings call, so it runs here; keyword recall runs
        // inside buildProse. A failed embeddings call falls back to keywords, never fails the turn.
        let recall = opts.recall;
        if (recall === undefined && project && normRecall(project.settings && project.settings.recall).mode === 'meaning') {
          try {
            const turns = opts.history || (session ? sessionHistory(project, session, { presets: ctx.presets }) : storyHistory(project, { chapterId: opts.chapterId }));
            recall = await recallFor(ctx, project, session, {
              query: recallQuery(turns, vars), castIds: opts.castIds || (session && session.castIds) || [], chapterId: opts.chapterId,
              contextTokens: effectiveCtx, signal: opts.signal,
              fmtProfile: (() => { try { return formatProfileOf(resolveStack(ctx.presets, project, null, session, taskId)); } catch { return 'generic'; } })()
            });
          } catch (err) {
            if (err && err.code === 'aborted') {
              emit('call', { ...base, phase: 'error', providerId: provider.id, error: err });
              throw err;
            }
            recall = undefined;
          }
        }
        built = buildProse({
          project: proj, presets: ctx.presets, taskId, vars, history: opts.history, stackId: opts.stackId,
          castIds: opts.castIds, session, chapterId: opts.chapterId, contextTokens: effectiveCtx, maxOutputTokens: maxTokens,
          extraSystem: opts.extraSystem, model: resolved.model || (resolved.models || [])[0] || '', recall,
          turn: opts.turn, loreState: opts.loreState, macroVars: opts.macroVars, now: opts.now,
          regexGlobal: ctx.settings && ctx.settings.regexScripts
        });
      } else {
        built = buildUtility({
          project, presets: ctx.presets, taskId, vars, images, tail: opts.tail, session: opts.session, chapterId: opts.chapterId,
          ratingId: ctx.settings.defaults && ctx.settings.defaults.ratingId, contextTokens: effectiveCtx, maxOutputTokens: maxTokens,
          extraSystem: opts.extraSystem
        });
      }
      const report = { ...built.report, provider: provider.id, model: resolved.model || (resolved.models || [])[0] || '', messages: built.messages };
      ctx.lastReport = report;
      emit('call', { ...base, phase: 'start', providerId: provider.id, model: report.model, models: resolved.models, report });

      const usage = { promptTokens: 0, completionTokens: 0, cost: 0 };
      let calls = 0;
      let lastModel = report.model;
      let reasoning = ''; // 0.5.0: the model's thinking, kept for the folded "Thoughts" view
      const rp = runtimeProvider(provider);
      const meta = { task: taskId, kind, role: task.role, shape: task.shape, vars, project: projectMeta(project) };
      const call = async (messages, onDelta, attempt) => {
        configure();
        calls++;
        const r = await chat({
          provider: rp, model: resolved.model, models: resolved.models || undefined, messages, params, signal: opts.signal,
          onDelta, onReasoning: opts.onReasoning, onStatus: opts.onStatus, meta: { ...meta, attempt },
          extra: opts.extra && typeof opts.extra === 'object' ? opts.extra : undefined
        });
        if (r.reasoning) thinkers.add(modelKey);
        if (r.reasoning) reasoning = reasoning ? `${reasoning}\n\n${r.reasoning}` : r.reasoning;
        if (r.usage && (Number(r.usage.promptTokens) || Number(r.usage.completionTokens))) {
          addUsage(usage, r.usage);
        } else {
          // Providers that report no usage (AI Horde, some local servers): estimate, and say so.
          const sent = messages.map((m) => (typeof m.content === 'string' ? m.content
            : (Array.isArray(m.content) ? m.content.map((p) => (p && p.text) || '').join(' ') : ''))).join('\n');
          addUsage(usage, { promptTokens: estimateTokens(sent), completionTokens: estimateTokens(r.text || ''), cost: r.usage && r.usage.cost });
          usage.estimated = true;
        }
        if (r.model) lastModel = r.model;
        return r;
      };

      // Empty/reasoning-only replies (0.4.7): retry once with more headroom. Reasoning models
      // can spend a small reply cap entirely on hidden thinking and answer nothing; a second
      // attempt at double the cap (context-capped) usually lands the answer. Still empty after
      // that, the 'empty' error stands with its guidance.
      const callWithEmptyRetry = async (messages, onDelta, attempt) => {
        try {
          return await call(messages, onDelta, attempt);
        } catch (err) {
          if (!(err instanceof LLMError) || err.code !== 'empty') throw err;
          params.max_tokens = replyRoom(Math.max(params.max_tokens * 2, THINK_ROOM));
          return call(messages, onDelta, attempt + 1);
        }
      };

      // A JSON or text reply that ran into its ceiling is half an answer (a sheet with its last
      // fields gone, a summary that stops mid-sentence). Ask once more with room; the second reply
      // replaces the first, so it is not streamed on top of it. One-word answers are left alone.
      const callWhole = async (messages, attempt) => {
        const first = await callWithEmptyRetry(messages, opts.onDelta, attempt);
        const room = replyRoom(Math.max(params.max_tokens * 4, first.reasoning ? THINK_ROOM : 0));
        if (first.finishReason !== 'length' || params.max_tokens < 100 || room <= params.max_tokens) return first;
        params.max_tokens = room;
        try {
          return await call(messages, undefined, attempt + 1);
        } catch (err) {
          if (err && err.code === 'aborted') throw err;
          return first;
        }
      };

      let text = '';
      let value;
      let attempts = 1;
      let finishReason = '';
      try {
        if (kind === 'json') {
          let lastRaw = '';
          const result = await generateJson({
            shape: task.shape,
            retries: opts.retries === undefined ? 1 : opts.retries,
            validate: opts.validate,
            run: async (correction) => {
              const msgs = correction
                ? [...built.messages, { role: 'assistant', content: lastRaw || '(no reply)' }, { role: 'user', content: correction }]
                : built.messages;
              try {
                const r = await callWhole(msgs, calls + 1);
                finishReason = r.finishReason;
                lastRaw = r.text;
              } catch (err) {
                // Still empty with headroom: the correction attempt gets its turn.
                if (!(err instanceof LLMError) || err.code !== 'empty') throw err;
                lastRaw = '';
              }
              return lastRaw;
            }
          });
          value = result.value;
          text = result.raw;
          attempts = result.attempts;
        } else if (kind === 'prose') {
          const first = await callWithEmptyRetry(built.messages, opts.onDelta, 1);
          text = first.text;
          finishReason = first.finishReason;
          let cont = 0;
          while (finishReason === 'length' && words && wordCount(text) < 0.8 * words && cont < MAX_CONTINUATIONS) {
            cont++;
            let sep = null;
            const soFar = text;
            const onDelta = opts.onDelta ? (chunk) => {
              if (sep === null) {
                sep = joinContinuation(soFar, chunk);
                if (sep) opts.onDelta(sep);
              }
              opts.onDelta(chunk);
            } : null;
            const more = await call([...built.messages, { role: 'assistant', content: soFar }], onDelta, cont + 1);
            if (sep === null) sep = joinContinuation(soFar, more.text);
            text = soFar + sep + more.text;
            finishReason = more.finishReason;
          }
          attempts = cont + 1;
          text = cleanProse(text, task.instruction);
          // Still cut off: end on the last whole sentence instead of a fragment.
          // A reply can stop mid-sentence without the provider saying "length" (seen once on a
          // community worker), so plain cut-off prose counts too.
          if (opts.trimIncomplete !== false && (finishReason === 'length' || looksCutOff(text))) text = completeProse(text);
        } else {
          const r = await callWhole(built.messages, 1);
          finishReason = r.finishReason;
          text = cleanText(r.text);
        }
      } catch (err) {
        if (project && calls) project.stats.llmCalls = (Number(project.stats.llmCalls) || 0) + calls;
        emit('call', { ...base, phase: 'error', providerId: provider.id, model: lastModel, error: err, ms: Date.now() - started });
        throw err;
      }

      if (kind === 'prose' && project && opts.persistLore !== false) persistTurnState(project, opts.session || null, built);
      if (project && project.stats) {
        const s = project.stats;
        s.llmCalls = (Number(s.llmCalls) || 0) + calls;
        s.promptTokens = (Number(s.promptTokens) || 0) + usage.promptTokens;
        s.completionTokens = (Number(s.completionTokens) || 0) + usage.completionTokens;
        s.cost = (Number(s.cost) || 0) + usage.cost;
      }
      report.calls = calls;
      emit('call', { ...base, phase: 'end', providerId: provider.id, model: lastModel, usage, attempts, calls, ms: Date.now() - started, report });
      return { text, value, usage, model: lastModel, report, attempts, finishReason, reasoning };
    }
  };
  return ctx;
}

// Project data model (schema 1): constructors, migration, indexing and text helpers.
// Every constructor doubles as a normalizer: pass a partial (or a stored document) and get a
// complete object back with unknown fields preserved. migrateProject builds on that.

import { uid, nowIso, wordCount, deepClone } from './util.js';
import { PROVIDER_TEMPLATES } from './llm-providers.js';
import {
  DEFAULT_RATING_ID, DEFAULT_STYLE_ID, DEFAULT_STACK_ID, DEFAULT_SAMPLER_ID, DEFAULT_ART_STYLE_ID
} from '../data/index.js';
import { normProjectLore, normRecall, normDocuments, normLoreState } from './lore-settings.js';
import { normAssetMarks } from './face.js';
import { normSpeech, normSpeechProviders, normVoice } from './voice.js';
import { normSound } from './sound-settings.js';

/** Current project/settings schema version. */
export const SCHEMA_VERSION = 1;

/** Characters of a reply's reasoning kept with a message version (0.5.0). */
export const REASONING_KEEP = 20000;

/** Thrown by migrateProject/migrateSettings for non-objects or a schema newer than this build. */
export class SchemaError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SchemaError';
    this.code = code; // 'not_object' | 'too_new'
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (isObj(v) ? v : {});

/**
 * Merge `partial` over `defaults`: missing or null values take the default (unless the default
 * itself is null), containers of the wrong type are replaced by the default, unknown keys are
 * kept. Shallow; nested normalisation is done by each constructor.
 */
function fill(defaults, partial) {
  const p = obj(partial);
  const out = { ...p };
  for (const [k, d] of Object.entries(defaults)) {
    const v = p[k];
    if (v === undefined || (v === null && d !== null)) out[k] = d;
    else if (Array.isArray(d) && !Array.isArray(v)) out[k] = d;
    else if (isObj(d) && !isObj(v)) out[k] = d;
  }
  return out;
}

const ENTRY_TYPES = ['character', 'location', 'faction', 'item', 'lore'];

const FIELD_DEFAULTS = {
  character: () => ({
    age: '', species: '', role: '', pronouns: '', occupation: '', appearance: '', visual: '',
    voice: '', personality: '', drives: '', secrets: '', backstory: '', intimacy: '',
    speechSamples: [], scenario: '', firstMessage: '', alternateGreetings: [], goals: [], relations: [],
    isPlayer: false, homeId: null, schedule: '', expressions: {}, ext: {},
    // 0.3.0 look lock (core/images-look.js): identity, outfits, negative, LoRAs, trigger words, reference sheet.
    look: {}
  }),
  // variants (0.3.0): place pictures per time of day / weather, { dawn: assetId, ... }.
  location: () => ({ kind: '', description: '', atmosphere: '', visual: '', parentId: null, links: [], features: [], x: null, y: null, variants: {} }),
  faction: () => ({ goals: '', methods: '', memberIds: [], rivalIds: [] }),
  item: () => ({ description: '', properties: '', ownerId: null }),
  lore: () => ({ category: '' })
};

/** Entry types in display order. */
export { ENTRY_TYPES };

function normFields(type, fields) {
  const make = FIELD_DEFAULTS[type];
  const f = make ? fill(make(), fields) : { ...obj(fields) };
  if (type === 'character') {
    f.relations = f.relations.map((r) => fill({ targetId: null, targetName: '', kind: '', note: '' }, r));
    // 0.3.0: the voice they speak with (core/voice.js), present only once chosen. `voice` stays the
    // written description of how they talk.
    if (f.speechVoice !== undefined) {
      if (isObj(f.speechVoice)) f.speechVoice = normVoice(f.speechVoice);
      else delete f.speechVoice;
    }
  }
  return f;
}

/**
 * New (or normalised) codex entry. Unknown types are kept as given with no type-specific fields.
 * @param {string} type character | location | faction | item | lore
 * @param {object} [partial]
 */
export function newEntry(type, partial = {}) {
  const p = obj(partial);
  const t = type || p.type || 'lore';
  const now = nowIso();
  const e = fill({
    id: '', type: t, name: '', aliases: [], keys: [], always: false, enabled: true, priority: 50,
    summary: '', body: '', tags: [], imageAssetId: null, fields: {}, createdAt: now, updatedAt: now
  }, p);
  if (!e.id) e.id = uid('ent_');
  e.type = t;
  e.fields = normFields(t, e.fields);
  // 0.3.0: optional lore activation settings, stored sparse (core/lore-settings.js fills defaults).
  if (e.lore !== undefined) {
    if (isObj(e.lore)) e.lore = { ...e.lore };
    else delete e.lore;
  }
  return e;
}

function versions(list, fallbackText) {
  const v = arr(list).filter(isObj).map((x) => fill({ text: '', ts: nowIso(), model: '' }, x));
  if (!v.length) v.push({ text: fallbackText || '', ts: nowIso(), model: '' });
  return v;
}

function clampActive(n, len) {
  const i = Math.floor(Number(n));
  return Number.isFinite(i) && i >= 0 && i < len ? i : len - 1;
}

/**
 * New (or normalised) story block. kind: prose | direction | note | image.
 * @param {string} kind
 * @param {string} [text]
 * @param {object} [partial]
 */
export function newBlock(kind, text = '', partial = {}) {
  const p = obj(partial);
  const b = fill({ id: '', kind: kind || p.kind || 'prose', versions: [], active: 0, assetId: null }, p);
  if (!b.id) b.id = uid('blk_');
  if (kind) b.kind = kind;
  b.versions = versions(b.versions, text);
  b.active = clampActive(p.active === undefined ? 0 : p.active, b.versions.length);
  return b;
}

/** New (or normalised) chapter; blocks are normalised too. */
export function newChapter(partial = {}) {
  const c = fill({ id: '', title: '', summary: '', blocks: [], createdAt: nowIso() }, partial);
  if (!c.id) c.id = uid('chp_');
  c.blocks = c.blocks.filter(isObj).map((b) => newBlock(b.kind || 'prose', '', b));
  return c;
}

/** New (or normalised) outline beat. */
export function newBeat(partial = {}) {
  const b = fill({ id: '', title: '', summary: '', done: false, chapterId: null }, partial);
  if (!b.id) b.id = uid('beat_');
  return b;
}

/**
 * New (or normalised) roleplay message. role: narrator | character | player | system.
 * @param {string} role
 * @param {string} [text]
 * @param {object} [partial]
 */
export function newMsg(role, text = '', partial = {}) {
  const p = obj(partial);
  const m = fill({ id: '', role: role || p.role || 'narrator', charId: null, inputMode: null, versions: [], active: 0 }, p);
  if (!m.id) m.id = uid('msg_');
  if (role) m.role = role;
  m.versions = versions(m.versions, text);
  m.active = clampActive(p.active === undefined ? 0 : p.active, m.versions.length);
  return m;
}

/** New (or normalised) play session (mode adventure | chat). */
export function newSession(partial = {}) {
  const now = nowIso();
  const s = fill({
    id: '', title: '', mode: 'adventure', playerId: null, persona: {}, castIds: [], locationId: null,
    scenario: '', messages: [], summary: '', summarizedUpTo: 0, continuity: '', createdAt: now, updatedAt: now,
    outfits: {} // 0.3.0: { charId: outfitId } the cast wears in this session
  }, partial);
  if (!s.id) s.id = uid('ses_');
  s.persona = fill({ name: 'You', description: '' }, s.persona);
  s.messages = s.messages.filter(isObj).map((m) => newMsg(m.role || 'narrator', '', m));
  // 0.3.0, optional: lore timers (sticky / cooldown) and {{setvar}} variables of this chat.
  if (s.loreState !== undefined) s.loreState = normLoreState(s.loreState);
  if (s.vars !== undefined) s.vars = { ...obj(s.vars) };
  return s;
}

/**
 * New (or normalised) visual-novel line.
 * type: bg | music | enter | exit | say | narrate | choice | sfx | cg
 */
export function newVNLine(type, partial = {}) {
  const p = obj(partial);
  const l = fill({
    id: '', type: type || p.type || 'narrate', charId: null, name: '', text: '', expression: '', position: '',
    locationId: null, visual: '', assetId: null, options: []
  }, p);
  if (!l.id) l.id = uid('vnl_');
  if (type) l.type = type;
  l.options = l.options.filter(isObj).map((o) => fill({ text: '', next: null }, o));
  return l;
}

/** New (or normalised) visual-novel scene. */
export function newVNScene(partial = {}) {
  const s = fill({ id: '', title: '', sourceLink: null, lines: [], cursor: 0, createdAt: nowIso(), outfits: {} }, partial);
  if (!s.id) s.id = uid('vns_');
  s.lines = s.lines.filter(isObj).map((l) => newVNLine(l.type || 'narrate', l));
  return s;
}

/** New (or normalised) manga page with panels and bubbles. */
export function newMangaPage(partial = {}) {
  const pg = fill({ id: '', title: '', layout: '', panels: [], createdAt: nowIso() }, partial);
  if (!pg.id) pg.id = uid('pg_');
  pg.panels = pg.panels.filter(isObj).map((pn) => {
    const panel = fill({ id: '', shot: '', visual: '', assetId: null, motion: '', bubbles: [] }, pn);
    if (!panel.id) panel.id = uid('pnl_');
    panel.bubbles = panel.bubbles.filter(isObj).map((b) => {
      const bub = fill({ id: '', kind: 'speech', speaker: '', text: '', x: 0.5, y: 0.2 }, b);
      if (!bub.id) bub.id = uid('bub_');
      return bub;
    });
    return panel;
  });
  return pg;
}

/** New (or normalised) simulation agent for a codex character. */
export function newAgent(charId, partial = {}) {
  const p = obj(partial);
  const a = fill({
    charId: charId || p.charId || null, locationId: null, activity: '', mood: '', goal: '', asleep: false,
    busyUntil: 0, needs: {}, plan: [], memories: [], relations: {}, importanceSince: 0
  }, p);
  if (charId) a.charId = charId;
  a.needs = fill({ energy: 80, hunger: 20, social: 50, fun: 50, drive: 30 }, a.needs);
  a.plan = a.plan.filter(isObj).map((x) => fill({ start: 0, end: 0, activity: '', locationId: null }, x));
  a.memories = a.memories.filter(isObj).map((x) => {
    const mem = fill({ id: '', t: 0, kind: 'event', text: '', importance: 1, lastAccess: 0 }, x);
    if (!mem.id) mem.id = uid('mem_');
    return mem;
  });
  const rel = {};
  for (const [k, v] of Object.entries(a.relations)) rel[k] = fill({ affinity: 0, trust: 0, attraction: 0, note: '' }, v);
  a.relations = rel;
  return a;
}

/**
 * New (or normalised) simulation state. 0.3.0 adds (all optional in stored documents): `id`, `name`,
 * `scale` (house|town|city|country|world, default town), `role` (watch|live|god, default god),
 * `playerId`, `playerSessionId`, `focusId` (the place the user is zoomed into), `castIds` /
 * `placeIds` (null = everyone / everywhere), `worldRngState` (second rng stream for society and
 * events), `factions`, `crowds`, `items`, `states`, `modifiers`, `weather`, `scaleRules`,
 * `customEvents`, `checkpoints`.
 */
export function newSim(partial = {}) {
  const s = fill({
    schema: 1, seed: 1, rngState: 1, clock: {}, tickMinutes: 30, settings: {}, agents: {}, log: [], stats: {},
    id: '', name: '', scale: 'town', role: 'god', playerId: null, playerSessionId: null, focusId: null, castIds: null, placeIds: null,
    worldRngState: 0, factions: {}, crowds: {}, items: {}, states: [], modifiers: [], weather: null, scaleRules: {}, customEvents: [], checkpoints: []
  }, partial);
  if (!s.id) s.id = uid('sim_');
  if (!s.worldRngState) s.worldRngState = ((Number(s.seed) >>> 0) ^ 0x9e3779b9) >>> 0 || 7;
  if (s.castIds !== null && !Array.isArray(s.castIds)) s.castIds = null;
  if (s.placeIds !== null && !Array.isArray(s.placeIds)) s.placeIds = null;
  s.states = s.states.filter(isObj);
  s.modifiers = s.modifiers.filter(isObj);
  s.customEvents = s.customEvents.filter(isObj);
  s.checkpoints = s.checkpoints.filter((c) => isObj(c) && typeof c.state === 'string');
  s.clock = fill({ day: 1, minute: 480 }, s.clock);
  s.settings = fill({ mode: 'llm', callCap: 200, maxLog: 2000, focusLocationId: null, directorNote: '' }, s.settings);
  const agents = {};
  for (const [k, v] of Object.entries(s.agents)) agents[k] = newAgent(k, v);
  s.agents = agents;
  s.log = s.log.filter(isObj).map((e) => {
    const ev = fill({ id: '', t: 0, type: 'system', actorId: null, targetId: null, locationId: null, text: '' }, e);
    if (!ev.id) ev.id = uid('ev_');
    return ev;
  });
  s.stats = fill({ ticks: 0, llmCalls: 0 }, s.stats);
  return s;
}

/**
 * New (or normalised) project. Every array and object of the data model is present.
 * @param {object} [partial]
 */
export function newProject(partial = {}) {
  const now = nowIso();
  const p = fill({
    schema: SCHEMA_VERSION, kind: 'project', id: '', title: 'Untitled story', createdAt: now, updatedAt: now,
    premise: '', logline: '', coverAssetId: null, settings: {}, world: {}, codex: [], story: {}, play: {}, vn: {},
    manga: {}, sim: null, sims: [], memory: {}, gallery: [], stats: {}, index: {},
    assetLinks: {}, // 0.3.0: { baseAssetId: { blink, talk, video, depth } } pictures made from a picture
    assetMarks: {} // 0.3.0: { assetId: { eyes: [[x,y],[x,y]], mouth: [x,y], size } } faces marked by hand (core/face.js)
  }, partial);
  p.assetMarks = normAssetMarks(p.assetMarks);
  if (!p.id) p.id = uid('prj_');
  p.schema = SCHEMA_VERSION;
  p.kind = 'project';
  p.settings = fill({
    genreIds: [], ratingId: DEFAULT_RATING_ID, styleId: DEFAULT_STYLE_ID, stackId: DEFAULT_STACK_ID,
    samplerId: DEFAULT_SAMPLER_ID, pov: 'third-limited', tense: 'past', language: 'English', responseLength: 'medium',
    customDirective: '', themeId: null, artStyleId: DEFAULT_ART_STYLE_ID, livingPresetId: null,
    // Per-mode lanes (0.4.4 writing/chat/play/call, 0.4.6 rpg/sim/vn task lanes): null = the
    // lane's built-in default (stacks) or the writing setting (samplers, styles). Set in Bible >
    // Presets by mode; resolved in core/prompt.js.
    chatStackId: null, playStackId: null, chatSamplerId: null, playSamplerId: null, callSamplerId: null,
    chatStyleId: null, playStyleId: null,
    rpgStackId: null, rpgSamplerId: null, rpgStyleId: null,
    simStackId: null, simSamplerId: null, simStyleId: null, vnSamplerId: null,
    vnStackId: null, vnStyleId: null,
    // Per-mode context sizes (0.4.8): tokens, null = automatic (preset sampler's size, else the
    // model under the global budget). The story's own setting wins over the preset's size.
    contextWrite: null, contextChat: null, contextPlay: null, contextRpg: null, contextSim: null, contextVn: null
  }, p.settings);
  p.world = fill({ name: '', summary: '', era: '', tone: '', rules: '', themes: [], visualStyle: '' }, p.world);
  p.codex = p.codex.filter(isObj).map((e) => newEntry(e.type || 'lore', e));
  p.story = fill({ outline: [], chapters: [], activeChapterId: null }, p.story);
  p.story.outline = p.story.outline.filter(isObj).map(newBeat);
  p.story.chapters = p.story.chapters.filter(isObj).map(newChapter);
  p.play = fill({ sessions: [], activeSessionId: null }, p.play);
  p.play.sessions = p.play.sessions.filter(isObj).map(newSession);
  p.vn = fill({ scenes: [], activeSceneId: null }, p.vn);
  p.vn.scenes = p.vn.scenes.filter(isObj).map(newVNScene);
  p.manga = fill({ pages: [], style: '' }, p.manga);
  p.manga.pages = p.manga.pages.filter(isObj).map(newMangaPage);
  p.sim = isObj(p.sim) ? newSim(p.sim) : null;
  // Worlds that are not the active one (project.sim is the active world; switching swaps them).
  p.sims = p.sims.filter(isObj).map(newSim).filter((s) => !p.sim || s.id !== p.sim.id);
  p.memory = fill({ pinned: [], continuity: '' }, p.memory);
  p.memory.pinned = p.memory.pinned.filter(isObj).map((x) => {
    const pin = fill({ id: '', text: '' }, x);
    if (!pin.id) pin.id = uid('pin_');
    return pin;
  });
  p.gallery = p.gallery.filter(isObj).map((g) => {
    const it = fill({ id: '', assetId: null, caption: '', prompt: '', link: null, createdAt: now }, g);
    if (!it.id) it.id = uid('gal_');
    return it;
  });
  p.stats = fill({ llmCalls: 0, promptTokens: 0, completionTokens: 0, cost: 0 }, p.stats);
  // 0.3.0 lore, recall and macro state, all optional and normalised only when present.
  if (p.settings.lore !== undefined) p.settings.lore = normProjectLore(p.settings.lore);
  if (p.settings.recall !== undefined) p.settings.recall = normRecall(p.settings.recall);
  if (p.settings.cardPrompts !== undefined) p.settings.cardPrompts = p.settings.cardPrompts !== false;
  if (p.memory.documents !== undefined) p.memory.documents = normDocuments(p.memory.documents, uid);
  if (p.memory.loreState !== undefined) p.memory.loreState = normLoreState(p.memory.loreState);
  if (p.memory.vars !== undefined) p.memory.vars = { ...obj(p.memory.vars) };
  if (p.memory.embeddings !== undefined && !isObj(p.memory.embeddings)) delete p.memory.embeddings;
  if (p.story.vars !== undefined) p.story.vars = { ...obj(p.story.vars) };
  p.index = indexProject(p);
  return p;
}

/**
 * Bring any stored project up to the current schema. Never throws on partial input; preserves
 * unknown fields. Throws SchemaError when the input is not an object or comes from a newer build.
 * @param {unknown} input
 * @returns {object} Project
 */
export function migrateProject(input) {
  if (!isObj(input)) throw new SchemaError('not_object', 'A project must be a JSON object');
  const schema = Number(input.schema) || 0;
  if (schema > SCHEMA_VERSION) {
    throw new SchemaError('too_new', `This project was saved by a newer Story Forge (schema ${schema}); update the app to open it`);
  }
  // Schema 1 is the first schema; future upgrades go here as `if (schema < N) { ... }` steps.
  // Schema-less input is treated as schema 1 and normalised (unknown fields kept).
  return newProject(deepClone(input));
}

function defaultProviders() {
  const t = PROVIDER_TEMPLATES.find((x) => x.id === 'horde');
  return [{ id: t.id, kind: t.kind, name: t.name, baseUrl: t.baseUrl, useProxy: t.useProxy, streaming: t.streaming, headers: {}, templateId: t.id }];
}

function normRole(r, fallback) {
  if (r === null) return null; // null = use the writer's provider and model
  if (!isObj(r)) return fallback === null ? null : { ...fallback };
  return fill({ providerId: null, model: '' }, r);
}

/**
 * New (or normalised) app settings. Roles other than `writer` default to null (meaning "same as
 * writer"); an object with providerId null means the same. Providers never carry `apiKey`.
 * @param {object} [partial]
 */
export function newAppSettings(partial = {}) {
  const s = fill({ schema: SCHEMA_VERSION, providers: null, roles: {}, contextBudget: 0, ui: {}, onboarded: false }, partial);
  s.schema = SCHEMA_VERSION;
  s.providers = (Array.isArray(s.providers) ? s.providers : defaultProviders()).filter(isObj).map((pr) => {
    const p = fill({ id: '', kind: 'openai', name: '', baseUrl: '', useProxy: false, streaming: true, headers: {} }, pr);
    if (!p.id) p.id = uid('prv_');
    delete p.apiKey;
    delete p.key;
    return p;
  });
  const roles = obj(s.roles);
  s.roles = {
    ...roles,
    writer: normRole(roles.writer, { providerId: s.providers[0] ? s.providers[0].id : null, model: '' }) || { providerId: null, model: '' },
    utility: normRole(roles.utility, null),
    vision: normRole(roles.vision, null),
    image: normRole(roles.image, null)
  };
  s.ui = fill({
    themeId: 'oled', font: 'serif', textSize: 18, reduceMotion: false, typewriter: true, tts: false, ttsVoice: '',
    livingImages: true, soundscape: false, immersive: false
  }, s.ui);
  // Image provider endpoints (SPEC 6.11) and the defaults the UI applies to new projects.
  // Merged per provider, so a stored provider object gains keys added in later versions. Optional
  // per-provider keys (model, profileId, dialect, steps, cfg, sampler, scheduler) stay absent until set.
  const imageDefaults = {
    a1111: { baseUrl: 'http://127.0.0.1:7860', useProxy: true },
    swarmui: { baseUrl: 'http://127.0.0.1:7801', useProxy: true },
    comfyui: { baseUrl: 'http://127.0.0.1:8188', useProxy: true, workflow: '', workflowImg2img: '', workflowVideo: '' },
    openrouter: { providerId: 'openrouter' }
  };
  s.imageProviders = obj(s.imageProviders);
  for (const [k, d] of Object.entries(imageDefaults)) s.imageProviders[k] = fill(d, s.imageProviders[k]);
  // 0.3.0 look lock switches, stored sparse (core/images-look.js lookSettings fills LOOK_SETTINGS).
  s.imageLook = obj(s.imageLook);
  // 0.3.0 voices (core/voice.js): engine, narrator voice, how dialogue is split, speed; the speech
  // server entry (its key lives with the other keys, never here).
  s.speech = normSpeech(s.speech);
  s.speechProviders = normSpeechProviders(s.speechProviders);
  s.sound = normSound(s.sound); // generated music, sound effects, animated scenes (docs/AUDIO.md)
  s.defaults = fill({
    ratingId: DEFAULT_RATING_ID, styleId: DEFAULT_STYLE_ID, artStyleId: DEFAULT_ART_STYLE_ID,
    // Per-mode preset defaults for new stories (0.4.8): null = the lane built-in / writing pick.
    stackId: null, samplerId: null,
    chatStackId: null, chatSamplerId: null, chatStyleId: null,
    playStackId: null, playSamplerId: null, playStyleId: null,
    rpgStackId: null, rpgSamplerId: null, rpgStyleId: null,
    simStackId: null, simSamplerId: null, simStyleId: null,
    vnStackId: null, vnSamplerId: null, vnStyleId: null,
    callSamplerId: null,
    contextWrite: null, contextChat: null, contextPlay: null, contextRpg: null, contextSim: null, contextVn: null
  }, s.defaults);
  return s;
}

/**
 * Normalise stored settings (strips any apiKey that slipped in). Throws SchemaError for
 * non-objects or a newer schema.
 * @param {unknown} input
 */
export function migrateSettings(input) {
  if (input === null || input === undefined) return newAppSettings();
  if (!isObj(input)) throw new SchemaError('not_object', 'Settings must be a JSON object');
  if ((Number(input.schema) || 0) > SCHEMA_VERSION) throw new SchemaError('too_new', 'Settings come from a newer Story Forge');
  return newAppSettings(deepClone(input));
}

/** Active version text of a block ('' if none). */
export function blockText(block) {
  if (!block || !Array.isArray(block.versions) || !block.versions.length) return '';
  const v = block.versions[clampActive(block.active, block.versions.length)];
  return v && typeof v.text === 'string' ? v.text : '';
}

/** Active version text of a message ('' if none). */
export function msgText(msg) {
  return blockText(msg);
}

/**
 * Chapter prose: prose blocks joined by blank lines. Directions are included as
 * "[Direction: ...]" lines only with includeDirections; notes and images never.
 */
export function chapterText(chapter, { includeDirections = false } = {}) {
  if (!chapter || !Array.isArray(chapter.blocks)) return '';
  const parts = [];
  for (const b of chapter.blocks) {
    const t = blockText(b).trim();
    if (!t) continue;
    if (b.kind === 'prose') parts.push(t);
    else if (b.kind === 'direction' && includeDirections) parts.push(`[Direction: ${t}]`);
  }
  return parts.join('\n\n');
}

/** Whole story: chapters with their titles as "# Title" headings. */
export function storyText(project) {
  const chapters = (project && project.story && project.story.chapters) || [];
  return chapters
    .map((c, i) => {
      const body = chapterText(c);
      const title = c.title || `Chapter ${i + 1}`;
      return body ? `# ${title}\n\n${body}` : `# ${title}`;
    })
    .join('\n\n');
}

/**
 * Derived listing index: { chapters, words, characters, entries, sessions, pages, simDay }.
 * Words count story prose plus play messages.
 */
export function indexProject(project) {
  const p = project || {};
  const chapters = arr(p.story && p.story.chapters);
  const codex = arr(p.codex);
  const sessions = arr(p.play && p.play.sessions);
  let words = 0;
  for (const c of chapters) words += wordCount(chapterText(c));
  for (const s of sessions) for (const m of arr(s.messages)) if (m.role !== 'system') words += wordCount(msgText(m));
  return {
    chapters: chapters.length,
    words,
    characters: codex.filter((e) => e && e.type === 'character').length,
    entries: codex.length,
    sessions: sessions.length,
    pages: arr(p.manga && p.manga.pages).length,
    simDay: p.sim && p.sim.clock ? Number(p.sim.clock.day) || 0 : 0
  };
}

/** Codex entry by id, or null. */
export function getEntry(project, id) {
  return arr(project && project.codex).find((e) => e.id === id) || null;
}

/** All codex entries of a type. */
export function entriesOfType(project, type) {
  return arr(project && project.codex).filter((e) => e.type === type);
}

/** Codex entry whose name or alias matches (case-insensitive, trimmed), or null. */
export function findEntryByName(project, name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  return arr(project && project.codex).find((e) =>
    String(e.name || '').trim().toLowerCase() === n || arr(e.aliases).some((a) => String(a).trim().toLowerCase() === n)) || null;
}

/** Set updatedAt and recompute index. Mutates and returns the project. */
export function touch(project) {
  project.updatedAt = nowIso();
  project.index = indexProject(project);
  return project;
}

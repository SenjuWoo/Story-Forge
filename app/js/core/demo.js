// Offline demo writer: a deterministic, task-aware stand-in for a model so the whole product can
// be explored with no network. It is not a model: JSON tasks get valid values in the task's shape
// built from the project's names, genre seeds and small word tables; prose and text tasks get
// templated story text that mentions the supplied names. Same request -> same reply. SPEC 6.13.

import { createRng } from './util.js';
import { GENRES } from '../data/index.js';
import { genName, genPlaceName, demoJsonValue } from './demo-json.js';
import { MOVES, SENSES } from './demo-data.js';

export { DEMO_JSON_TASKS, fillShape } from './demo-json.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** FNV-1a 32-bit hash of a string (stable seed for the demo). */
export function hashString(s) {
  let h = 0x811c9dc5;
  const t = String(s);
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function genreFrom(meta) {
  const ids = (meta.project && meta.project.genreIds) || [];
  if (ids[0]) return ids[0];
  const names = str(meta.vars && meta.vars.genres).toLowerCase();
  const g = GENRES.find((x) => names.includes(x.name.toLowerCase()));
  return g ? g.id : 'default';
}

/**
 * Generation environment for a request: meta, vars, project names and a seeded RNG.
 * @param {object} request chat() request carrying `meta`
 * @returns {object}
 */
export function demoEnv(request) {
  const meta = (request && request.meta) || {};
  const vars = meta.vars || {};
  const proj = meta.project || {};
  const seed = hashString(`${meta.task || ''}|${JSON.stringify(vars)}|${proj.title || ''}|${proj.premise || ''}|${(request.messages || []).length}`);
  const rng = createRng(seed);
  const cast = (proj.cast || []).map((c) => (typeof c === 'string' ? c : c && c.name)).map(str).filter(Boolean);
  const places = (proj.places || []).map(str).filter(Boolean);
  return { meta, vars, proj, rng, task: meta.task || '', genreId: genreFrom(meta), cast, places, worldName: str(proj.world) || genPlaceName(createRng(seed ^ 0x9e3779b9)) };
}

function varText(vars) {
  return Object.values(vars || {}).filter((v) => typeof v === 'string').join('\n');
}

/** Cast names mentioned in the request vars, else the first two of the cast, else invented. */
function namesInPlay(env) {
  const text = varText(env.vars).toLowerCase();
  const hit = env.cast.filter((n) => text.includes(n.toLowerCase()) || text.includes(n.split(' ')[0].toLowerCase()));
  const names = [...hit];
  if (!names.length && str(env.vars.name)) names.push(str(env.vars.name));
  for (const n of env.cast) if (names.length < 2 && !names.includes(n)) names.push(n);
  while (names.length < 2) names.push(genName(env.rng, names));
  return names;
}

const first = (n) => String(n).split(' ')[0];

function sentences(env, count, names) {
  const { rng } = env;
  const place = env.places[0] || env.worldName;
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = first(names[i % names.length]);
    const b = first(names[(i + 1) % names.length]);
    const forms = [
      () => `${a} ${rng.pick(MOVES)}.`,
      () => `${cap(rng.pick(SENSES.sight))}, and ${rng.pick(SENSES.sound)}.`,
      () => `The air in ${place} carried ${rng.pick(SENSES.smell)}.`,
      () => `${b} watched ${a} and said nothing for a long moment.`,
      () => `"${rng.pick(['You came back', 'Not here', 'Say it plainly', 'I know what you did', 'Then we wait'])}," ${a} said.`,
      () => `${cap(rng.pick(SENSES.metaphor))}.`,
      () => `${a} felt ${rng.pick(SENSES.touch)}.`
    ];
    out.push(forms[i % forms.length]());
  }
  return out;
}

function paragraphs(list, per = 4) {
  const out = [];
  for (let i = 0; i < list.length; i += per) out.push(list.slice(i, i + per).join(' '));
  return out.join('\n\n');
}

function splitSentences(text) {
  return str(text).replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["'”’]?|[^.!?]+$/g) || [];
}

function proseFor(env) {
  const words = Math.max(60, Math.min(1500, Number(env.vars.words) || 200));
  const count = Math.max(4, Math.min(48, Math.round(words / 13)));
  const names = namesInPlay(env);
  const lines = sentences(env, count, names);
  if (env.task === 'play.turn' && str(env.vars.input)) {
    lines.unshift(`${first(names[0])} took that in. ${str(env.vars.input).split(/\s+/).length > 2 ? 'Every word of it landed.' : ''}`.trim());
  }
  if (env.task === 'sim.novelise' && str(env.vars.events)) {
    lines.unshift(splitSentences(env.vars.events).slice(0, 2).join(' '));
  }
  if ((env.task === 'rpg.turn' || env.task === 'rpg.story') && str(env.vars.actions)) {
    lines.unshift(`${first(str(env.vars.actors).split(/,| and /)[0] || names[0])} acts, and the world answers.`);
  }
  const text = paragraphs(lines.filter(Boolean));
  return env.task === 'rpg.turn' ? `${text}\n\n${demoStateLine(env)}` : text;
}

/** RPG mode: the state line a game master ends a turn with (a failed check hurts, else XP and loot). */
function demoStateLine(env) {
  const who = first(str(env.vars.actors).split(/,| and /)[0]) || 'You';
  const failed = /failure/i.test(str(env.vars.outcome));
  const loot = env.rng.pick(['Rusty key', 'Strange coin', 'Bandage', 'Map scrap', 'Flask of oil']);
  return failed
    ? `[[hp:${who} -3; xp:+10; cond:+Bruised]]`
    : `[[xp:+${20 + env.rng.int(3) * 5}; gold:${who} +${5 + env.rng.int(10)}; item:${who} +${loot}]]`;
}

function textFor(env) {
  const v = env.vars;
  const sel = str(v.selection);
  const sents = splitSentences(sel);
  const names = namesInPlay(env);
  switch (env.task) {
    case 'vision.describe':
      return `SUBJECTS: Offline demo, so no model has looked at this picture. Imagine a figure in the foreground, caught mid-gesture.\nSETTING: ${env.worldName}, evening light.\nMOOD: expectant.\nART STYLE: unknown (offline demo).\nSTORY: Someone has just arrived with news nobody wants. The next minute decides who they trust.`;
    case 'vision.character':
      return 'Offline demo: no model has looked at this picture. Adult figure, build and features unknown; posture alert, expression guarded (a guess).\nVISUAL TAGS: adult, portrait, upper body, guarded expression, dark coat, dramatic lighting, detailed face, soft rim light, plain background, painterly, high detail, looking at viewer';
    case 'write.rewrite':
      return sents.map((s) => s.replace(/\bsaid\b/g, 'murmured').replace(/\bvery\s+/gi, '').replace(/\blooked\b/g, 'glanced')).join(' ') || sel;
    case 'write.expand':
      return sents.map((s, i) => (i % 2 ? `${s} ${cap(env.rng.pick(SENSES.sight))}.` : `${s} ${cap(env.rng.pick(SENSES.sound))}.`)).join(' ') || sel;
    case 'write.shorten':
      return sents.filter((_, i) => i === 0 || i === sents.length - 1 || i % 2 === 0).slice(0, Math.max(1, Math.ceil(sents.length / 2))).join(' ') || sel;
    case 'write.feedback': {
      const q = (i) => `"${(sents[i] || sents[0] || 'the opening line').trim().slice(0, 90)}"`;
      return `WHAT WORKS\n- ${q(0)}: a concrete image that sets the scene.\nWHAT DRAGS OR CONFUSES\n- ${q(Math.min(1, sents.length - 1))}: says what the reader already knows.\nCHARACTER AND VOICE\n- ${first(names[0])} needs one line only they would say.\nPACING\n- The middle lingers; cut a beat.\nTHREE CONCRETE FIXES\n1. Open on action.\n2. Give ${first(names[1])} a want in this scene.\n3. End on a turn, not a summary.\n(Offline demo feedback, templated.)`;
    }
    case 'write.custom':
      return sents.length ? sents.join(' ') : `${first(names[0])} considered it. (Offline demo: no model ran "${str(v.instruction).slice(0, 60)}".)`;
    case 'memory.summarize': {
      const prev = str(v.previous).replace(/^\(nothing yet\)$/i, '');
      const fresh = splitSentences(v.text).slice(0, 3).join(' ');
      return [prev, fresh].filter(Boolean).join(' ').split(/\s+/).slice(0, Number(v.words) || 250).join(' ') || 'Nothing has happened yet.';
    }
    case 'memory.continuity': {
      const here = names.slice(0, 3).map((n) => `${n}: present, as last described`).join('; ');
      return `TIME AND PLACE: ${env.places[0] || env.worldName}, now\nPRESENT: ${here}\nOBJECTS IN PLAY: whatever was last mentioned\nSTATE OF THE ROOM: unchanged\nWHO KNOWS WHAT: nothing new\nOPEN THREADS: ${splitSentences(v.text).slice(-1)[0] || 'none yet'}`;
    }
    default:
      return proseFor(env);
  }
}

/**
 * Handler for the mock provider: reads `request.meta` (task, kind, shape, vars, project) and
 * returns a deterministic reply: valid JSON in the task's shape for json tasks, templated story
 * text for prose and text tasks. Without meta it returns a short paragraph.
 * @param {object} request
 * @returns {string}
 */
export function demoHandler(request) {
  const env = demoEnv(request || {});
  const kind = env.meta.kind;
  if (kind === 'json') return JSON.stringify(demoJsonValue(env.task, env, env.meta.shape));
  if (kind === 'text') return textFor(env);
  if (!env.task) return paragraphs(sentences(env, 4, namesInPlay(env)));
  return proseFor(env);
}

/**
 * The offline demo provider: `{ id: 'mock', kind: 'mock', name: 'Offline demo', handler }`.
 * @returns {object} Provider
 */
export function createDemoProvider() {
  return { id: 'mock', kind: 'mock', name: 'Offline demo', baseUrl: '', useProxy: false, streaming: true, headers: {}, handler: demoHandler };
}

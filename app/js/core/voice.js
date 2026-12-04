// Voices (0.3.0): who speaks with which voice, how a reply is split between the narrator and the
// speaker, sentence queues, and requests to speech servers. DOM-free: the browser side (speech
// synthesis, audio playback, levels, the microphone) lives in ui/voice.js. docs/VOICE.md.
//
// Speech server keys live with the other keys (core/settings.js getKey/setKey) under
// SPEECH_KEY_ID; they never enter settings, projects, exports or logs.

import { VOICE_SERVERS, OPENAI_VOICES, VOICE_GENDER_WORDS, SPEECH_DEFAULTS, SPEECH_SERVER_DEFAULTS, LANGUAGE_CODES } from '../data/voices.js';
import { proxyUrl } from './llm-providers.js';
import { hashString } from './face.js';

/** Key-store id of the speech server key (`storyforge.key.speech-server`). */
export const SPEECH_KEY_ID = 'speech-server';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const numIn = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, n)) : d;
};

// ---------- settings ----------

/**
 * A character's or the narrator's voice choice, normalised: `{ engine: ''|'browser'|'server',
 * voiceId, rate, pitch, style }` ('' engine = the app's engine; '' voiceId = automatic).
 * @param {unknown} v
 */
export function normVoice(v) {
  const o = isObj(v) ? v : {};
  return {
    engine: o.engine === 'browser' || o.engine === 'server' ? o.engine : '',
    voiceId: str(o.voiceId),
    rate: numIn(o.rate, 0.5, 2, 1),
    pitch: numIn(o.pitch, 0, 2, 1),
    style: str(o.style)
  };
}

/** settings.speech, normalised over SPEECH_DEFAULTS (a missing block gives the defaults). */
export function normSpeech(s) {
  const o = isObj(s) ? s : {};
  return {
    ...o,
    engine: o.engine === 'server' ? 'server' : 'browser',
    split: o.split === 'one' ? 'one' : 'narrator',
    rate: numIn(o.rate, 0.5, 2, SPEECH_DEFAULTS.rate),
    narrator: normVoice(o.narrator),
    mic: o.mic === 'hold' ? 'hold' : 'toggle'
  };
}

/** settings.speechProviders, normalised: `{ server: { kind, baseUrl, model, format, useProxy } }`; keys dropped. */
export function normSpeechProviders(p) {
  const o = isObj(p) ? p : {};
  const out = {};
  for (const [id, conf] of Object.entries({ server: {}, ...o })) {
    const c = isObj(conf) ? conf : {};
    const clean = { ...SPEECH_SERVER_DEFAULTS, ...c };
    delete clean.apiKey; delete clean.key; delete clean.token;
    clean.kind = clean.kind === 'xtts' ? 'xtts' : 'openai';
    clean.baseUrl = str(clean.baseUrl).replace(/\/+$/, '');
    clean.model = str(clean.model);
    clean.format = ['mp3', 'wav', 'opus', 'aac', 'flac', 'pcm'].includes(clean.format) ? clean.format : 'mp3';
    clean.useProxy = clean.useProxy !== false;
    out[id] = clean;
  }
  return out;
}

/** The speech settings of an app settings object (normalised copy). */
export function speechSettings(settings) {
  return normSpeech(settings && settings.speech);
}

/** The speech server entry of an app settings object (normalised copy). */
export function speechServer(settings) {
  return normSpeechProviders(settings && settings.speechProviders).server;
}

/** BCP 47 tag for a story language name ('English' -> 'en-US'); '' when unknown. */
export function languageTag(name) {
  const s = String(name || '').trim();
  if (!s) return '';
  if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(s)) return s;
  return LANGUAGE_CODES[s.toLowerCase()] || '';
}

// ---------- text ----------

/**
 * Split text into speakable chunks (sentences, joined up to ~maxLen chars). Asterisks go.
 * @param {string} text
 * @param {number} [maxLen=220]
 * @returns {string[]}
 */
export function speechChunks(text, maxLen = 220) {
  const clean = String(text || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…]+[.!?…]+["'”’)\]]*|[^.!?…]+$/g) || [clean];
  const out = [];
  let cur = '';
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length > maxLen) {
      if (cur) { out.push(cur); cur = ''; }
      for (let i = 0; i < s.length; i += maxLen) out.push(s.slice(i, i + maxLen));
      continue;
    }
    if ((cur + ' ' + s).trim().length > maxLen) { out.push(cur); cur = s; } else cur = (cur ? `${cur} ` : '') + s;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Sentences one by one (short first chunk so playback starts quickly): the first sentence on its
 * own, the rest joined up to maxLen.
 * @param {string} text
 * @param {number} [maxLen=220]
 */
export function sentenceQueue(text, maxLen = 220) {
  const clean = String(text || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = (clean.match(SENTENCE) || [clean]).map((s) => s.trim()).filter(Boolean);
  const first = sentences.shift();
  return [...speechChunks(first, maxLen), ...speechChunks(sentences.join(' '), maxLen)];
}

const SENTENCE = /[^.!?…]+[.!?…]+["'”’)\]]*|[^.!?…]+$/g;

// Opening quote -> its closer. A straight double quote closes itself.
const QUOTES = { '"': '"', '“': '”', '«': '»', '„': '“', '「': '」', '『': '』', '‹': '›' };

/**
 * Split a reply into narration and quoted dialogue, in order. Straight and curly double quotes,
 * guillemets and corner brackets open dialogue; only the matching closer ends it, so quotes
 * nested inside (‘single’ or another kind) stay in the dialogue. *Asterisk actions* outside quotes
 * are narration (asterisks removed). An unclosed quote runs to the end. Adjacent pieces of the
 * same kind are joined; empty and punctuation-only pieces are dropped. A reply in the WooJuice chat
 * format (*narration*, bare speech, (thoughts), "> " written lines, "VC:" lines) is split by that
 * format instead: bare text is dialogue, the rest narration.
 * @param {string} text
 * @returns {Array<{ kind: 'narration'|'dialogue', text: string }>}
 */
export function splitSpeakers(text) {
  const s = String(text || '');
  if (isLockFormat(s)) return splitLockFormat(s);
  const out = [];
  let buf = '';
  let kind = 'narration';
  let closer = '';
  const flush = () => {
    const t = buf.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    buf = '';
    if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text = `${last.text} ${t}`;
    else out.push({ kind, text: t });
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (kind === 'narration') {
      if (Object.prototype.hasOwnProperty.call(QUOTES, ch)) {
        flush();
        kind = 'dialogue';
        closer = QUOTES[ch];
        continue;
      }
      buf += ch;
    } else {
      if (ch === closer) {
        flush();
        kind = 'narration';
        closer = '';
        continue;
      }
      buf += ch;
    }
  }
  flush();
  return out;
}

// The WooJuice chat format (data/stacks.js, CHAT_LOCK): *narration*, bare speech, (thoughts),
// "> " written lines, "VC:" voice lines. Recognised when some text outside asterisks, thoughts and
// written lines is neither empty nor opened by a quote mark.
const LOCK_TOKEN = /\*[^*]*(?:\*|$)|\([^()\n]*\)|^[ \t]*>.*$/gm;
const QUOTE_OPEN = new RegExp(`^[${Object.keys(QUOTES).join('')}]`);

// A quoted span of four or more words: classic dialogue (the chat format quotes single words only).
const QUOTE_WORD = `[^\\s${Object.values(QUOTES).join('')}]+`;
const QUOTED_SENTENCE = new RegExp(`[${Object.keys(QUOTES).join('')}]\\s*${QUOTE_WORD}(?:[ \\t]+${QUOTE_WORD}){3}`);

function isLockFormat(s) {
  // The chat format keeps narration in its own line: a whole line in *asterisks*. An *italic* word
  // inside classic prose is not that.
  if (!/^[ \t]*\*[^*\n]+\*[ \t]*$/m.test(s)) return false;
  if (QUOTED_SENTENCE.test(s)) return false;
  const rest = s.replace(LOCK_TOKEN, '\n').split('\n').map((x) => x.replace(/^VC:\s*/i, '').trim());
  return rest.some((x) => /[\p{L}\p{N}]/u.test(x) && !QUOTE_OPEN.test(x));
}

function splitLockFormat(s) {
  const out = [];
  const push = (kind, raw) => {
    const t = String(raw).replace(/^[ \t]*>[ \t]?/gm, '').replace(/^\s*VC:\s*/gim, '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text = `${last.text} ${t}`;
    else out.push({ kind, text: t });
  };
  let at = 0;
  for (const m of s.matchAll(LOCK_TOKEN)) {
    push('dialogue', s.slice(at, m.index));
    push('narration', m[0]);
    at = m.index + m[0].length;
  }
  push('dialogue', s.slice(at));
  return out;
}

// ---------- voices ----------

/** 'female' | 'male' | '' from a character's pronouns (she/her, he/him; anything else: ''). */
export function pronounGender(entry) {
  const p = String((entry && entry.fields && entry.fields.pronouns) || '').toLowerCase();
  if (/\b(she|her|hers)\b/.test(p)) return 'female';
  if (/\b(he|him|his)\b/.test(p)) return 'male';
  return '';
}

/** 'female' | 'male' | '' from a voice's name or id (VOICE_GENDER_WORDS; whole words or a xx_ prefix). */
export function voiceGender(voice) {
  const name = String((voice && (voice.name || voice.id)) || '').toLowerCase();
  const id = String((voice && voice.id) || '').toLowerCase();
  const words = new Set(name.split(/[^a-z]+/).filter(Boolean));
  const has = (list) => list.some((w) => (w.endsWith('_') ? id.startsWith(w) || name.startsWith(w) : words.has(w)));
  const f = has(VOICE_GENDER_WORDS.female), m = has(VOICE_GENDER_WORDS.male);
  if (f && !m) return 'female';
  if (m && !f) return 'male';
  if (f && m) return words.has('female') ? 'female' : words.has('male') ? 'male' : '';
  return '';
}

/**
 * Give every character a voice automatically: stable (the same character keeps its voice when
 * others are added after it, since the roster is walked in its own order) and distinct while there
 * are enough voices. A character starts from the voice its id hashes to among the voices named for
 * its pronouns (then voices that do not say, then any voice) and takes the next free one. Voices of the story's language come
 * first when `lang` is given; `exclude` (the narrator's voice) is used last.
 * @param {object[]} roster character entries in codex order
 * @param {Array<{ id: string, name?: string, lang?: string, gender?: string }>} voices
 * @param {{ lang?: string, exclude?: string[] }} [opts]
 * @returns {Map<string, string>} entry id -> voice id
 */
export function assignVoices(roster, voices, { lang = '', exclude = [] } = {}) {
  const out = new Map();
  let list = (Array.isArray(voices) ? voices : []).filter((v) => v && v.id);
  if (!list.length) return out;
  const want = String(lang || '').toLowerCase().slice(0, 2);
  if (want) {
    const same = list.filter((v) => String(v.lang || '').toLowerCase().startsWith(want));
    if (same.length) list = same;
  }
  const ex = new Set(exclude.filter(Boolean));
  if (list.some((v) => !ex.has(v.id))) {
    const keep = list.filter((v) => !ex.has(v.id));
    if (keep.length >= 1) list = keep;
  }
  const g = new Map(list.map((v) => [v.id, v.gender || voiceGender(v)]));
  const used = new Set();
  for (const e of (Array.isArray(roster) ? roster : []).filter((x) => x && x.id)) {
    const want2 = pronounGender(e);
    // Voices named for the pronouns first, then voices that do not say, then any voice.
    const exact = want2 ? list.filter((v) => g.get(v.id) === want2) : [];
    const loose = want2 ? list.filter((v) => g.get(v.id) === want2 || !g.get(v.id)) : list;
    const pools = [exact, loose, list].filter((p) => p.length);
    let pick = '';
    for (const pool of pools) {
      const start = hashString(e.id) % pool.length;
      for (let k = 0; k < pool.length; k++) {
        const v = pool[(start + k) % pool.length];
        if (!used.has(v.id)) { pick = v.id; break; }
      }
      if (pick) break;
    }
    if (!pick) { const pool = pools[0]; pick = pool[hashString(e.id) % pool.length].id; }
    used.add(pick);
    out.set(e.id, pick);
  }
  return out;
}

function rosterOf(project) {
  return ((project && project.codex) || []).filter((e) => e && e.type === 'character' && !(e.fields && e.fields.isPlayer));
}

/**
 * The narrator's voice: settings.speech.narrator, else (browser engine) the older ui.ttsVoice.
 * @param {object} app { settings, listVoices?(engine) }
 * @returns {{ engine: 'browser'|'server', voiceId: string, rate: number, pitch: number, style: string }}
 */
export function narratorVoice(app) {
  const settings = (app && app.settings) || {};
  const s = speechSettings(settings);
  const n = s.narrator;
  const engine = n.engine || s.engine;
  const voiceId = n.voiceId || (engine === 'browser' ? str(settings.ui && settings.ui.ttsVoice) : '');
  return { engine, voiceId, rate: n.rate !== 1 ? n.rate : s.rate, pitch: n.pitch, style: n.style };
}

/**
 * The voice a character speaks with: their own choice (`fields.speechVoice`), else a voice
 * picked automatically for them (assignVoices over the open story's characters, the narrator's
 * voice used last). Engine, rate and pitch fall back to Settings > Voices.
 * Signature used by the chat package: voiceFor(app, entry) -> { engine, voiceId, rate, pitch }.
 * @param {object} app { settings, project?: signal, listVoices?(engine): Array<{ id, name, lang }> }
 * @param {object|null} entry character entry (null: the narrator)
 * @returns {{ engine: 'browser'|'server', voiceId: string, rate: number, pitch: number, style: string, auto: boolean }}
 */
export function voiceFor(app, entry) {
  if (!entry) return { ...narratorVoice(app), auto: false };
  const settings = (app && app.settings) || {};
  const s = speechSettings(settings);
  const own = normVoice(entry.fields && entry.fields.speechVoice);
  const engine = own.engine || s.engine;
  const rate = own.rate !== 1 ? own.rate : s.rate;
  if (own.voiceId) return { engine, voiceId: own.voiceId, rate, pitch: own.pitch, style: own.style, auto: false };
  let voices = [];
  try { voices = (app && typeof app.listVoices === 'function' && app.listVoices(engine)) || []; } catch { voices = []; }
  const project = app && app.project ? (typeof app.project.peek === 'function' ? app.project.peek() : app.project) : null;
  const roster = rosterOf(project);
  if (!roster.some((e) => e.id === entry.id)) roster.push(entry);
  const lang = languageTag(project && project.settings && project.settings.language);
  const nar = narratorVoice(app);
  const map = assignVoices(roster, voices, { lang, exclude: nar.engine === engine ? [nar.voiceId] : [] });
  return { engine, voiceId: map.get(entry.id) || '', rate, pitch: own.pitch, style: own.style, auto: true };
}

/** Store a character's voice choice (`fields.speechVoice`); null or an empty voiceId with no other choice clears it. */
export function setCharacterVoice(entry, voice) {
  if (!entry) return null;
  if (!isObj(entry.fields)) entry.fields = {};
  const v = voice ? normVoice(voice) : null;
  if (!v || (!v.voiceId && !v.engine && v.rate === 1 && v.pitch === 1 && !v.style)) {
    delete entry.fields.speechVoice;
    return null;
  }
  entry.fields.speechVoice = v;
  return v;
}

/**
 * The pieces of a message to read and the voice of each: with an entry and split 'narrator', quoted
 * dialogue in the character's voice and the rest in the narrator's; otherwise the whole text in the
 * entry's voice (or the narrator's). Each piece's text is split into a sentence queue.
 * @param {object} app
 * @param {string} text
 * @param {{ entry?: object|null, split?: ''|'narrator'|'one' }} [opts] split: overrides the setting
 *   for this text ('one': all of it in the entry's voice, as for a line a character says)
 * @returns {Array<{ text: string, voice: object, kind: 'narration'|'dialogue' }>}
 */
export function speechPlan(app, text, { entry = null, split = '' } = {}) {
  const s = speechSettings(app && app.settings);
  const mode = split === 'one' || split === 'narrator' ? split : s.split;
  const pieces = entry && mode === 'narrator' ? splitSpeakers(text) : [{ kind: entry ? 'dialogue' : 'narration', text: String(text || '') }];
  const nar = narratorVoice(app);
  const own = entry ? voiceFor(app, entry) : null;
  const out = [];
  for (const p of pieces) {
    const voice = p.kind === 'dialogue' && own ? own : nar;
    for (const chunk of sentenceQueue(p.text)) out.push({ text: chunk, voice, kind: p.kind });
  }
  return out;
}

// ---------- speech servers ----------

const LOOPBACK = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i;

/**
 * The HTTP request for one sentence: OpenAI-compatible `POST {base}/v1/audio/speech` with
 * `{ model, voice, input, response_format[, speed][, instructions] }`, or xtts-api-server's
 * `POST {base}/tts_to_audio/` with `{ text, speaker_wav, language }`.
 * @param {object} conf speech server entry
 * @param {{ text: string, voice?: string, speed?: number, style?: string, language?: string, key?: string }} opts
 * @returns {{ url: string, init: { method: string, headers: object, body: string } }}
 */
export function speechRequest(conf, { text, voice = '', speed = 1, style = '', language = 'en', key = '' } = {}) {
  const c = normSpeechProviders({ server: conf }).server;
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (c.kind === 'xtts') {
    return { url: `${c.baseUrl}/tts_to_audio/`, init: { method: 'POST', headers, body: JSON.stringify({ text: String(text || ''), speaker_wav: voice || '', language: String(language || 'en').slice(0, 2) }) } };
  }
  const body = { model: c.model || 'tts-1', voice: voice || OPENAI_VOICES[0], input: String(text || ''), response_format: c.format };
  if (Number.isFinite(Number(speed)) && Number(speed) !== 1) body.speed = Math.min(4, Math.max(0.25, Number(speed)));
  if (style) body.instructions = style;
  return { url: `${c.baseUrl}/v1/audio/speech`, init: { method: 'POST', headers, body: JSON.stringify(body) } };
}

/**
 * fetch through the launcher proxy when the server is local and the proxy is there (local
 * servers rarely send CORS headers), else direct and once more through the proxy on a network
 * error. env = { fetchImpl, proxyBase?, signal? }.
 */
export async function speechFetch(env, conf, url, init = {}) {
  const f = env && typeof env.fetchImpl === 'function' ? env.fetchImpl : globalThis.fetch;
  if (typeof f !== 'function') throw new Error('No fetch is available');
  const opts = { ...init };
  if (env && env.signal) opts.signal = env.signal;
  const base = env && env.proxyBase;
  const viaProxy = base && conf && conf.useProxy !== false && LOOPBACK.test(url);
  if (viaProxy) return f(proxyUrl(url, base), opts);
  try {
    return await f(url, opts);
  } catch (err) {
    if (env && env.signal && env.signal.aborted) throw err;
    if (base && /^https?:/i.test(url)) return f(proxyUrl(url, base), opts);
    throw err;
  }
}

/**
 * Speak one sentence on the speech server. Resolves `{ bytes: ArrayBuffer, mime }`.
 * @param {{ fetchImpl?: Function, proxyBase?: string, signal?: AbortSignal, key?: string }} env
 * @param {object} conf speech server entry
 * @param {{ text: string, voice?: string, speed?: number, style?: string, language?: string }} opts
 */
export async function synthesize(env, conf, opts) {
  const { url, init } = speechRequest(conf, { ...opts, key: (env && env.key) || '' });
  const res = await speechFetch(env, conf, url, init);
  if (!res || !res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 200); } catch { detail = ''; }
    const err = new Error(`The voice server answered ${res ? res.status : 'nothing'}${detail ? `: ${detail}` : ''}`);
    err.status = res ? res.status : 0;
    throw err;
  }
  const mime = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || (normSpeechProviders({ server: conf }).server.format === 'wav' ? 'audio/wav' : 'audio/mpeg');
  return { bytes: await res.arrayBuffer(), mime: String(mime).split(';')[0] };
}

/** Voice names from a list answer: `{ voices: [...] }`, `[...]`, `{ data: [{ id|name|voice_id }] }`. */
export function parseVoiceList(json) {
  const arr = Array.isArray(json) ? json : isObj(json) ? (Array.isArray(json.voices) ? json.voices : Array.isArray(json.data) ? json.data : Array.isArray(json.speakers) ? json.speakers : []) : [];
  const out = [];
  for (const v of arr) {
    const id = typeof v === 'string' ? v : isObj(v) ? str(v.id || v.voice_id || v.name || v.voice) : '';
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * The voices a speech server offers: `{ voices: string[], listed: boolean }`. OpenAI-compatible
 * servers are asked at /v1/audio/voices, then /v1/voices; when neither lists anything the six
 * OpenAI voice names are offered (listed: false). xtts-api-server: /speakers_list.
 * @param {object} env
 * @param {object} conf
 */
export async function listServerVoices(env, conf) {
  const c = normSpeechProviders({ server: conf }).server;
  if (!c.baseUrl) return { voices: [], listed: false };
  const headers = env && env.key ? { Authorization: `Bearer ${env.key}` } : {};
  const paths = c.kind === 'xtts' ? ['/speakers_list'] : ['/v1/audio/voices', '/v1/voices'];
  for (const p of paths) {
    try {
      const res = await speechFetch(env, c, `${c.baseUrl}${p}`, { method: 'GET', headers });
      if (!res || !res.ok) continue;
      const list = parseVoiceList(await res.json());
      if (list.length) return { voices: list, listed: true };
    } catch (err) {
      if (env && env.signal && env.signal.aborted) throw err;
    }
  }
  return { voices: c.kind === 'xtts' ? [] : OPENAI_VOICES.slice(), listed: false };
}

/**
 * Ask the usual local ports (VOICE_SERVERS) which speech servers answer. Read-only GETs on their
 * voice lists; never throws. Resolves the ones that answered, with their voices.
 * @param {object} env { fetchImpl, proxyBase?, signal? }
 * @param {{ servers?: object[], timeoutMs?: number }} [opts]
 */
export async function findVoiceServers(env, { servers = VOICE_SERVERS, timeoutMs = 2500 } = {}) {
  const checks = servers.map(async (srv) => {
    const timer = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
    const signal = env && env.signal && timer && AbortSignal.any ? AbortSignal.any([env.signal, timer]) : (timer || (env && env.signal));
    const conf = { kind: srv.kind, baseUrl: srv.baseUrl, model: srv.model, useProxy: true };
    const paths = srv.kind === 'xtts' ? ['/speakers_list'] : ['/v1/audio/voices', '/v1/voices', '/v1/models'];
    for (const p of paths) {
      try {
        const res = await speechFetch({ ...env, signal }, conf, `${srv.baseUrl}${p}`, { method: 'GET' });
        if (res && res.ok) {
          let voices = [];
          try { voices = parseVoiceList(await res.json()); } catch { voices = []; }
          return { id: srv.id, name: srv.name, kind: srv.kind, baseUrl: srv.baseUrl, model: srv.model, voice: srv.voice, voices };
        }
      } catch {
        // not there
      }
    }
    return null;
  });
  return (await Promise.all(checks)).filter(Boolean);
}

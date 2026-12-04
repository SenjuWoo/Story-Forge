// Voices in the browser (0.3.0): `app.speak` with per-character voices, the narrator, a speech server
// (fetched sentence by sentence, the next one while the current one plays) and the browser's own
// speechSynthesis; levels for talking portraits (an AnalyserNode on server audio, word boundaries of
// the browser voice); and the microphone button (SpeechRecognition). Importing touches nothing.
// The choices themselves (who gets which voice, splitting a reply) are core/voice.js. docs/VOICE.md.

import { h, toast } from './kit.js';
import { icon } from './icons.js';
import {
  speechPlan, speechSettings, speechServer, synthesize, listServerVoices, findVoiceServers, voiceGender, voiceFor, narratorVoice,
  languageTag, SPEECH_KEY_ID
} from '../core/voice.js';
import { getKey } from '../core/settings.js';
import { OPENAI_VOICES } from '../data/voices.js';

export { voiceFor, narratorVoice };

const synthOf = () => globalThis.speechSynthesis || null;
let audioCtx = null;

/** The browser's speech voices as `{ id, name, lang, gender }` (id = the voice name). */
export function browserVoices() {
  const synth = synthOf();
  let list = [];
  try { list = synth ? synth.getVoices() : []; } catch { list = []; }
  return list.map((v) => ({ id: v.name, name: v.name, lang: v.lang || '', gender: voiceGender({ id: v.name, name: v.name }), local: !!v.localService }));
}

/** The network environment of the speech server (launcher proxy, key from the key store). */
export function speechEnv(app, signal) {
  const ctx = app.ctx || {};
  return {
    fetchImpl: (...a) => (typeof ctx.fetchImpl === 'function' ? ctx.fetchImpl(...a) : globalThis.fetch(...a)),
    proxyBase: ctx.proxyBase !== undefined ? ctx.proxyBase : (app.isLauncher ? '/api/proxy' : null),
    key: getKey(SPEECH_KEY_ID, app.keyStorage || undefined),
    signal
  };
}

/** True when the speech server is set up (an address). */
export function hasSpeechServer(app) {
  return !!speechServer(app.settings).baseUrl;
}

/** True when anything can speak: the browser has voices or a speech server is set up. */
export function canSpeak(app) {
  return !!synthOf() || hasSpeechServer(app);
}

function level01(analyser, buf) {
  analyser.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.min(1, Math.sqrt(s / buf.length) * 4.5);
}

/**
 * Install the speech side on the app: `app.speak`, `app.stopSpeaking`, `app.listVoices(engine)`,
 * `app.refreshServerVoices()`, `app.findVoiceServers()`. Called by createApp.
 * @param {object} app
 */
export function installVoice(app) {
  let run = 0;
  let active = null; // { controller, audio, timer, finish }
  let serverList = [];
  let serverListed = false;
  let warned = false;

  app.listVoices = (engine) => {
    if (engine === 'server') {
      const ids = serverList.length ? serverList : (speechServer(app.settings).kind === 'xtts' ? [] : OPENAI_VOICES);
      return ids.map((id) => ({ id, name: id, lang: '', gender: voiceGender({ id, name: id }) }));
    }
    return browserVoices();
  };

  /** Ask the speech server for its voices. Resolves `{ voices, listed }`; never throws. */
  app.refreshServerVoices = async () => {
    const conf = speechServer(app.settings);
    if (!conf.baseUrl) { serverList = []; serverListed = false; return { voices: [], listed: false }; }
    try {
      const r = await listServerVoices(speechEnv(app), conf);
      serverList = r.voices; serverListed = r.listed;
      app.emit('voices:changed', { engine: 'server' });
      return r;
    } catch {
      return { voices: serverList, listed: serverListed };
    }
  };

  /** Probe the usual local ports for speech servers (read-only). */
  app.findVoiceServers = () => findVoiceServers(speechEnv(app));

  const stopActive = () => {
    const a = active;
    active = null;
    if (!a) return;
    try { a.controller.abort(); } catch { /* ignore */ }
    if (a.audio) { try { a.audio.pause(); a.audio.removeAttribute('src'); a.audio.load(); } catch { /* ignore */ } }
    if (a.timer) clearInterval(a.timer);
    for (const url of a.urls) { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }
    try { synthOf()?.cancel(); } catch { /* ignore */ }
  };

  /**
   * Read text aloud. Resolves true when it finished, false when it was stopped (a newer speak,
   * stopSpeaking, the signal) or nothing can speak.
   * @param {string} text
   * @param {{ voice?: string, rate?: number, entry?: object|null, split?: ''|'narrator'|'one',
   *   onLevel?: (v: number) => void, onStart?: () => void, onEnd?: (finished: boolean) => void, signal?: AbortSignal }} [opts]
   *   voice / rate: browser voice name and speed for the narrator (older callers).
   *   entry: the speaking character; quoted dialogue takes their voice (Settings > Voices).
   *   split: 'one' reads all of it in the entry's voice (a line the character says); default: the setting.
   *   onLevel: 0..1 while audio plays (server audio) or on each word (browser voices).
   */
  app.speak = (text, opts = {}) => {
    const { voice, rate, entry = null, split = '', onLevel, onStart, onEnd, signal } = opts;
    stopActive();
    const mine = ++run;
    let plan = speechPlan(app, text, { entry, split });
    if (!entry && (voice || rate)) {
      // Older callers name a browser voice and a speed for the whole text.
      const over = { ...(voice ? { engine: 'browser', voiceId: voice } : {}), ...(rate ? { rate: Number(rate) || 1 } : {}) };
      plan = plan.map((p) => ({ ...p, voice: { ...p.voice, ...over } }));
    }
    const synth = synthOf();
    const server = speechServer(app.settings);
    const usable = (p) => (p.voice.engine === 'server' && server.baseUrl) || synth;
    if ((!synth && !server.baseUrl) || (plan.length && !plan.some(usable))) return Promise.resolve(false);
    const controller = new AbortController();
    const rec = { controller, audio: null, timer: null, urls: [] };
    active = rec;
    const open = app.project && app.project.peek ? app.project.peek() : null;
    const lang = languageTag(open && open.settings && open.settings.language);
    let started = false;
    const begin = () => { if (!started) { started = true; try { onStart?.(); } catch { /* listener */ } } };
    const level = (v) => { try { onLevel?.(v); } catch { /* listener */ } };
    const alive = () => run === mine && !controller.signal.aborted && !(signal && signal.aborted);
    if (signal) signal.addEventListener('abort', () => { if (active === rec) stopActive(); }, { once: true });

    // Server audio, fetched one sentence ahead.
    const fetched = new Map();
    const fetchAt = (i) => {
      const p = plan[i];
      if (!p || p.voice.engine !== 'server' || !server.baseUrl) return null;
      if (!fetched.has(i)) {
        fetched.set(i, synthesize(speechEnv(app, controller.signal), server, { text: p.text, voice: p.voice.voiceId, speed: p.voice.rate, style: p.voice.style, language: lang || 'en' })
          .then((r) => { const url = URL.createObjectURL(new Blob([r.bytes], { type: r.mime })); rec.urls.push(url); return url; }));
        fetched.get(i).catch(() => {});
      }
      return fetched.get(i);
    };

    const playServer = async (i) => {
      const url = await fetchAt(i);
      fetchAt(i + 1);
      if (!alive()) return false;
      const audio = new Audio();
      audio.src = url;
      rec.audio = audio;
      let analyser = null, buf = null;
      try {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (AC) {
          if (!audioCtx || audioCtx.state === 'closed') audioCtx = new AC();
          if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
          const src = audioCtx.createMediaElementSource(audio);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          buf = new Float32Array(analyser.fftSize);
          src.connect(analyser);
          analyser.connect(audioCtx.destination);
        }
      } catch { analyser = null; }
      await new Promise((resolve) => {
        audio.onended = resolve;
        audio.onerror = resolve;
        controller.signal.addEventListener('abort', resolve, { once: true });
        audio.play().then(() => {
          begin();
          if (analyser) rec.timer = setInterval(() => { if (alive()) level(level01(analyser, buf)); }, 33);
        }, resolve);
      });
      if (rec.timer) { clearInterval(rec.timer); rec.timer = null; }
      level(0);
      return alive();
    };

    const playBrowser = (p) => new Promise((resolve) => {
      const Utter = globalThis.SpeechSynthesisUtterance;
      if (!synth || !Utter) { resolve(alive()); return; }
      const u = new Utter(p.text);
      const want = p.voice.voiceId;
      const v = want ? synth.getVoices().find((x) => x.name === want || x.voiceURI === want) : null;
      if (v) u.voice = v;
      else if (lang) u.lang = lang;
      if (p.voice.rate && p.voice.rate !== 1) u.rate = p.voice.rate;
      if (p.voice.pitch && p.voice.pitch !== 1) u.pitch = p.voice.pitch;
      let decay = 0;
      u.onstart = () => begin();
      u.onboundary = (e) => {
        if (e && e.name && e.name !== 'word') return;
        level(1);
        clearTimeout(decay);
        decay = setTimeout(() => level(0.12), 110);
      };
      const done = () => { clearTimeout(decay); level(0); resolve(alive()); };
      u.onend = done;
      u.onerror = done;
      controller.signal.addEventListener('abort', () => resolve(false), { once: true });
      synth.speak(u);
    });

    return (async () => {
      let ok = true;
      for (let i = 0; i < plan.length; i++) {
        if (!alive()) { ok = false; break; }
        const p = plan[i];
        let went = false;
        if (p.voice.engine === 'server' && server.baseUrl) {
          try {
            went = await playServer(i);
          } catch (err) {
            if (!alive()) { ok = false; break; }
            if (!warned) {
              warned = true;
              toast(`The voice server did not answer (${(err && err.message) || err}). Using the browser's voice for now.`, { tone: 'warn' });
            }
            went = await playBrowser({ ...p, voice: { ...narratorVoice(app), engine: 'browser', voiceId: '' } });
          }
        } else went = await playBrowser(p);
        if (!went) { ok = false; break; }
      }
      ok = ok && alive();
      if (active === rec) {
        for (const url of rec.urls) { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }
        active = null;
      }
      level(0);
      try { onEnd?.(ok); } catch { /* listener */ }
      return ok;
    })();
  };

  app.stopSpeaking = () => {
    run++;
    stopActive();
  };

  /** Speech settings with defaults (read-only copy). */
  app.speechSettings = () => speechSettings(app.settings);
  return app;
}

// ---------- speech input ----------

const Recognition = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;

/** True when the browser can turn speech into text (Chrome, Edge, Safari; not Firefox). */
export function speechInputSupported() {
  return !!Recognition();
}

/** Why speech input is missing, in plain words ('' when it is there). */
export function speechInputNote() {
  if (speechInputSupported()) return '';
  return 'This browser cannot turn speech into text. Chrome, Edge and Safari can; Firefox cannot yet.';
}

/**
 * A microphone button: tap to start and tap again to stop, or hold it down and let go to stop
 * (push to talk). Text arrives through onText (final) and onPartial (while speaking). Hidden when
 * the browser has no speech recognition. Language: the open story's language, else the browser's.
 * @param {object} app
 * @param {{ onText?: (text: string) => void, onPartial?: (text: string) => void, lang?: string,
 *   label?: string, class?: string }} [opts]
 * @returns {{ el: HTMLButtonElement, start(): void, stop(): void, readonly listening: boolean, destroy(): void }}
 */
export function micButton(app, { onText, onPartial, lang = '', label = 'Speak', class: cls = '' } = {}) {
  const R = Recognition();
  const el = h('button.voice-mic', {
    type: 'button', class: cls, 'aria-label': label, title: R ? `${label} (tap to start and stop, or hold while you talk)` : speechInputNote(),
    'aria-pressed': 'false', hidden: !R, dataset: { state: 'idle' }
  }, h('span.voice-mic-dot', { 'aria-hidden': 'true' }), icon('mic', { size: 16, class: 'voice-mic-icon' }), h('span.voice-mic-label', null, label));
  let rec = null;
  let listening = false;
  let downAt = 0;
  let holding = false;
  const project = () => (app.project && app.project.peek ? app.project.peek() : null);
  const language = () => lang || languageTag(project() && project().settings && project().settings.language) || globalThis.navigator?.language || 'en-US';
  const setState = (s) => {
    listening = s === 'listening';
    el.dataset.state = s;
    el.setAttribute('aria-pressed', String(listening));
    el.classList.toggle('is-listening', listening);
  };
  const start = () => {
    if (!R || listening) return;
    try {
      rec = new R();
      rec.lang = language();
      rec.interimResults = true;
      rec.continuous = true;
      rec.onresult = (e) => {
        let final = '', partial = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) final += r[0].transcript; else partial += r[0].transcript;
        }
        if (partial) { try { onPartial?.(partial.trim()); } catch { /* listener */ } }
        if (final.trim()) { try { onText?.(final.trim()); } catch { /* listener */ } }
      };
      rec.onerror = (e) => {
        const why = e && e.error === 'not-allowed' ? 'The browser was not allowed to use the microphone.' : e && e.error === 'no-speech' ? '' : `Speech input stopped (${(e && e.error) || 'error'}).`;
        if (why) toast(why, { tone: 'warn' });
      };
      rec.onend = () => { rec = null; setState('idle'); };
      rec.start();
      setState('listening');
    } catch (err) {
      rec = null;
      setState('idle');
      toast(`Speech input could not start (${(err && err.message) || err}).`, { tone: 'warn' });
    }
  };
  const stop = () => {
    if (rec) { try { rec.stop(); } catch { /* ignore */ } }
    setState('idle');
  };
  el.addEventListener('pointerdown', (e) => {
    if (!R || e.button > 0) return;
    downAt = Date.now();
    holding = !listening;
    if (!listening) start();
  });
  el.addEventListener('pointerup', () => {
    if (!R) return;
    const held = Date.now() - downAt;
    if (holding && held > 450) stop(); // push to talk: let go to stop
    else if (!holding && listening) stop(); // tap again to stop
    holding = false;
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (listening) stop(); else start(); }
  });
  return {
    el,
    start,
    stop,
    get listening() { return listening; },
    destroy() { stop(); rec = null; }
  };
}

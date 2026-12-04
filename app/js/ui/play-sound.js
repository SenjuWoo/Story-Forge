// Generated sound in Play (docs/AUDIO.md): scene music and sound effects. The engines live in
// core/audio-gen.js; this module only decides when to ask for a sound and plays what comes back.
//
// - Scene music: when the scene changes (place, mood, genre, length or loop setting) its theme is
//   looked up in the project's cache, else made once; themes cross-fade.
// - Sound effects: cues in a new reply (—SLAM— inside narration, CAPS onomatopoeia) are looked up in
//   the cache, else made once. A cached cue plays as the message shows; a new one plays when it is
//   ready if the message is still the latest (rendering takes longer than reading).
// - "Sound for this" on a message: its cues now, or the one sound the moment needs.
// Both are off by default (Settings > Interface > Sound) and never block the chat.

import { IconButton, toast } from './kit.js';
import { extractCues } from '../core/sound-cues.js';
import { ensureSceneMusic, ensureCueSound, sceneSignature } from '../core/audio-gen.js';
import { soundSettings } from '../core/sound-settings.js';
import { getEntry, msgText } from '../core/schema.js';
import { ambienceFor } from './play-logic.js';

const FADE_MS = 2500;
const STAGGER_MS = 650;      // between two effects of one reply
const LATE_MS = 120000;      // a fresh effect older than this is kept for next time, not played

/** Two audio elements that cross-fade; the old theme fades out while the new one fades in. */
function musicPlayer() {
  let cur = null;
  let timer = null;
  const fade = (el, from, to, ms, done) => {
    const start = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      el.volume = Math.max(0, Math.min(1, from + (to - from) * t));
      if (t < 1) el._fade = requestAnimationFrame(step);
      else if (done) done();
    };
    cancelAnimationFrame(el._fade);
    el._fade = requestAnimationFrame(step);
  };
  const retire = (el) => {
    if (!el) return;
    fade(el, el.volume, 0, FADE_MS, () => { el.pause(); el.removeAttribute('src'); el.load(); });
  };
  return {
    get url() { return cur ? cur.dataset.url : ''; },
    play(url, { loop = false, volume = 0.45 } = {}) {
      if (cur && cur.dataset.url === url) {
        cur.loop = loop;
        fade(cur, cur.volume, volume, 400);
        return;
      }
      retire(cur);
      const el = new Audio();
      el.dataset.url = url;
      el.src = url;
      el.loop = loop;
      el.volume = 0;
      // Without loop the theme plays once and fades out before its end.
      el.addEventListener('timeupdate', () => {
        if (!el.loop && el.duration && el.duration - el.currentTime < FADE_MS / 1000 && !el._ending) {
          el._ending = true;
          fade(el, el.volume, 0, FADE_MS);
        }
      });
      cur = el;
      el.play().then(() => fade(el, 0, volume, FADE_MS)).catch(() => { /* autoplay refused until the page is clicked */ });
    },
    volume(v) { if (cur) fade(cur, cur.volume, v, 400); },
    stop() { clearTimeout(timer); retire(cur); cur = null; }
  };
}

/** One effect at a time per call; a short gap between effects of one reply. */
function playEffect(url, volume) {
  const el = new Audio(url);
  el.volume = Math.max(0, Math.min(1, volume));
  return el.play().then(() => new Promise((r) => { el.onended = r; setTimeout(r, 15000); })).catch(() => {});
}

/**
 * Sound for a Play view. Mount once; `dispose()` on leave.
 * @param {object} app
 * @param {{ project: object, session: () => object|null }} opts
 * @returns {{ dispose(): void, soundButton(m: object): HTMLElement|null, refresh(): void }}
 */
export function createPlaySound(app, { project, session }) {
  const inflight = new Map();
  const music = musicPlayer();
  let alive = true;
  let playingSig = '';
  const failedSigs = new Set();
  const told = new Set();
  const settings = () => soundSettings(app.settings);
  const exists = async (id) => !!(await app.asset(id));
  const save = (asset) => app.saveAsset(asset);
  // One quiet note per reason, so a missing server does not toast on every reply.
  const tell = (err, what) => {
    const msg = (err && err.message) || `${what} could not be made.`;
    if (told.has(msg)) return;
    told.add(msg);
    toast(msg, { tone: 'warn', ms: 7000 });
  };

  const placeOf = (s) => {
    const loc = s && s.locationId ? getEntry(project, s.locationId) : null;
    return loc ? [loc.name, loc.summary].filter(Boolean).join(': ') : '';
  };
  const recentText = (s, n = 3) => (s.messages || []).filter((m) => m.role !== 'system' && !m.hidden).slice(-n).map((m) => msgText(m)).join('\n\n');
  const genreOf = () => (project.settings && (project.settings.genreIds || [])[0]) || '';

  async function updateMusic() {
    const st = settings();
    if (!st.music) {
      if (playingSig) music.stop();
      playingSig = '';
      return;
    }
    const s = session();
    if (!s) return;
    const ambience = ambienceFor(project, app.presets, s);
    const scene = { locationId: s.locationId || '', ambience, genreId: genreOf() };
    const sig = sceneSignature({ ...scene, seconds: st.musicSeconds, loop: st.musicLoop });
    if (sig === playingSig) { music.volume(st.musicVolume); return; }
    if (failedSigs.has(sig)) return;
    playingSig = sig;
    let r = null;
    try {
      r = await app.task('Scoring the scene', (signal) => ensureSceneMusic(app.ctx, project, {
        ...scene, scene: recentText(s), place: placeOf(s), mood: ambience, signal, save, exists, inflight
      }), { silent: true });
    } catch (err) {
      failedSigs.add(sig);
      tell(err, 'Scene music');
    }
    if (!alive) return;
    if (!r) {
      // Stopped (or failed): not asked again for this scene until the settings change.
      failedSigs.add(sig);
      if (playingSig === sig) playingSig = '';
      return;
    }
    if (!r.cached) app.saveProject();
    if (playingSig !== sig || !settings().music) return;
    const url = await app.asset(r.assetId);
    if (url && alive && playingSig === sig) music.play(url, { loop: settings().musicLoop, volume: settings().musicVolume });
  }

  /** Make (or fetch) and play the cues of one message. `force`: from the button, always play. */
  async function soundsFor(m, { force = false, max } = {}) {
    const st = settings();
    const s = session();
    const text = msgText(m);
    const narrator = m.role === 'narrator' || (!m.charId && m.role !== 'player');
    let cues = extractCues(text, { narrator, max: max || st.sfxPerReply });
    if (!cues.length && force) cues = [{ cue: '', context: text.slice(0, 800), loud: undefined }];
    if (!cues.length) return 0;
    const shownAt = Date.now();
    const place = placeOf(s);
    const urls = [];
    for (const c of cues) {
      let r = null;
      try {
        r = await app.task(force ? 'Making the sound' : 'Making a sound effect', (signal) => ensureCueSound(app.ctx, project, {
          cue: c.cue, context: c.context || text, place, loud: c.loud, signal, save, exists, inflight
        }), { silent: !force });
      } catch (err) {
        if (!force) tell(err, 'The sound effect');
        continue;
      }
      if (!r || !alive) continue;
      if (!r.cached) app.saveProject();
      const latest = s && s.messages && s.messages[s.messages.length - 1] === m;
      if (force || r.cached || (latest && Date.now() - shownAt < LATE_MS)) urls.push(await app.asset(r.assetId));
      else urls.push(null);
      // Cached ones play straight away, in order; a fresh one plays as soon as it is ready.
      const url = urls[urls.length - 1];
      if (url) {
        await playEffect(url, settings().sfxVolume);
        await new Promise((res) => setTimeout(res, STAGGER_MS));
      }
    }
    return urls.filter(Boolean).length;
  }

  const onReply = ({ sessionId, messages } = {}) => {
    const s = session();
    if (!alive || !s || s.id !== sessionId) return;
    updateMusic();
    if (!settings().sfx) return;
    let left = settings().sfxPerReply;
    (async () => {
      for (const m of messages || []) {
        if (left <= 0 || !alive) break;
        const cues = extractCues(msgText(m), { narrator: m.role === 'narrator' || !m.charId, max: left });
        if (!cues.length) continue;
        left -= cues.length;
        await soundsFor(m, { max: cues.length });
      }
    })().catch(() => { /* a failed effect is already reported once */ });
  };

  const offs = [
    app.on('play:reply', onReply),
    app.on('project:saved', () => { if (alive) updateMusic(); }),
    app.on('settings:changed', () => { if (alive) { failedSigs.clear(); updateMusic(); } })
  ];
  setTimeout(() => { if (alive) updateMusic(); }, 0);

  return {
    refresh: () => updateMusic(),
    soundButton(m) {
      // Shown while "Sound effects" is on (Settings is its own view, so the list is rebuilt after a change).
      if (!m || m.role === 'player' || m.role === 'system' || !settings().sfx) return null;
      return IconButton({
        icon: 'zap', title: 'Sound for this (makes its sound effects once, then plays them from the cache)', size: 'sm', class: 'play-sound-btn',
        onClick: async () => {
          const n = await soundsFor(m, { force: true, max: 4 }).catch((err) => { tell(err, 'The sound'); return 0; });
          if (!n && alive) toast('No sound came back. Check Settings > Interface > Sound.', { tone: 'info', ms: 4000 });
        }
      });
    },
    dispose() {
      alive = false;
      for (const off of offs) { try { off(); } catch { /* gone */ } }
      music.stop();
    }
  };
}

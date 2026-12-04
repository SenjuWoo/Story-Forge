// Play: scene beats on the scene picture (docs/LIVING.md "Scene beats"). After each reply its beats
// play on the banner and the stage background: lightning, impacts, the lights going out, rain
// starting. The scene state is kept on the session per place (`session.beats`), so it holds across
// new pictures of the same place and after a reload, and starts fresh in a new place.
// "Animate scenes" (Settings > Interface > Sound) set to Off turns it off; no GPU job either way.

import { sceneBeats, mergeBeatState } from '../core/scene-beats.js';
import { soundSettings } from '../core/sound-settings.js';
import { msgText } from '../core/schema.js';
import { BEAT_MAX_SHOTS } from '../data/visuals.js';

const on = (app) => soundSettings(app.settings).animate !== 'off';

/** The scene state a session's picture opens in (empty in another place or when off). */
export function sessionBeat(app, s) {
  if (!s || !on(app) || !s.beats || typeof s.beats !== 'object') return {};
  return (s.beats.place || null) === (s.locationId || null) && s.beats.state && typeof s.beats.state === 'object' ? s.beats.state : {};
}

/**
 * Read the beats of new replies, keep the scene state on the session and play them on `frames`
 * (LivingFrame-like objects with `beat`).
 * @returns {{ shots: Array<object>, state: object, changed: boolean }}
 */
export function playBeats(app, s, messages, frames) {
  if (!s || !on(app)) return { shots: [], state: {}, changed: false };
  const before = sessionBeat(app, s);
  let state = before;
  const shots = [];
  for (const m of messages || []) {
    if (!m || m.role === 'player' || m.role === 'system') continue;
    const b = sceneBeats(msgText(m), { narrator: m.role === 'narrator' || !m.charId });
    state = mergeBeatState(state, b.state);
    shots.push(...b.shots);
  }
  const changed = JSON.stringify(state) !== JSON.stringify(before);
  if (changed) s.beats = { place: s.locationId || null, state };
  const b = { shots: shots.slice(0, BEAT_MAX_SHOTS), state: changed ? state : undefined };
  if (b.shots.length || changed) for (const f of frames) if (f && typeof f.beat === 'function') f.beat(b);
  return { shots: b.shots, state, changed };
}

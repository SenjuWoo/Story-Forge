// Play view helpers without a DOM: input modes, previews, who speaks, deleting from a message on,
// the scene picture, the soundscape id and the manuscript conversion. Tested in
// tests/view-play.test.js. Imports only core/ and data/.

import { msgText, getEntry, newBlock } from '../core/schema.js';
import { playerName } from '../core/play.js';
import { pickLivingPreset } from '../core/images.js';
import { LIVING_PRESETS } from '../data/index.js';

/** The three input modes, in Tab order. */
export const INPUT_MODES = [
  { value: 'do', label: 'Do', title: 'An action: what you do' },
  { value: 'say', label: 'Say', title: 'Speech: what you say out loud' },
  { value: 'story', label: 'Story', title: 'Narration: write what happens, as written' }
];

/**
 * The mode after `mode` in Tab order (or before it with dir -1), wrapping around.
 * @param {string} mode
 * @param {number} [dir=1]
 * @returns {string}
 */
export function nextMode(mode, dir = 1) {
  const ids = INPUT_MODES.map((m) => m.value);
  const i = Math.max(0, ids.indexOf(mode));
  return ids[(i + (dir < 0 ? ids.length - 1 : 1)) % ids.length];
}

/**
 * Placeholder text for the input box in a mode.
 * @param {string} mode
 * @param {string} [name] the player's name
 * @returns {string}
 */
export function placeholderFor(mode, name = 'You') {
  if (mode === 'story') return 'Write what happens next, in your own words';
  const verb = mode === 'say' ? 'say' : 'do';
  const n = String(name || '').trim();
  return !n || n === 'You' ? `What do you ${verb}?` : `What does ${n} ${verb}?`;
}

/**
 * The input mode a suggested action belongs to, and the text to put in the box: quoted speech
 * becomes Say (without the quotes), "Say ..." / "Tell ..." / "Ask ..." with a quote too, anything
 * else is an action (Do).
 * @param {string} suggestion
 * @returns {{ mode: string, text: string }}
 */
export function modeForSuggestion(suggestion) {
  const s = String(suggestion || '').trim();
  const quoted = /^["“'‘](.+?)["”'’]$/.exec(s);
  if (quoted) return { mode: 'say', text: quoted[1].trim() };
  const said = /^(?:say|tell \w+|reply|answer|whisper|shout)\s*[:,]?\s*["“](.+?)["”]\.?$/i.exec(s);
  if (said) return { mode: 'say', text: said[1].trim() };
  return { mode: 'do', text: s };
}

/**
 * Name shown above a message: the character's name, the player's name, or '' for narration.
 * @param {object} project
 * @param {object} session
 * @param {object} msg
 * @returns {string}
 */
export function speakerName(project, session, msg) {
  if (!msg) return '';
  if (msg.role === 'player') return String(msg.name || '').trim() || playerName(project, session);
  if (msg.role === 'character' && msg.charId) return (getEntry(project, msg.charId) || {}).name || '';
  return '';
}

/**
 * One-line preview of a session's last message ("Name: text"), clipped.
 * @param {object} project
 * @param {object} session
 * @param {number} [max=90]
 * @returns {string}
 */
export function lastLine(project, session, max = 90) {
  const msgs = (session && session.messages) || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const t = msgText(msgs[i]).replace(/\s+/g, ' ').trim();
    if (!t || msgs[i].role === 'system') continue;
    const who = speakerName(project, session, msgs[i]);
    const line = who ? `${who}: ${t}` : t;
    return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
  }
  return '';
}

/**
 * Number of player turns in a session.
 * @param {object} session
 * @returns {number}
 */
export function playerTurns(session) {
  return ((session && session.messages) || []).filter((m) => m.role === 'player').length;
}

/**
 * Delete a message and everything after it. Keeps `summarizedUpTo` inside the new length so a
 * later regenerate takes the right branch. Mutates the session.
 * @param {object} session
 * @param {string} msgId
 * @returns {number} how many messages were removed (0 when the id is unknown)
 */
export function truncateFrom(session, msgId) {
  const msgs = (session && session.messages) || [];
  const i = msgs.findIndex((m) => m.id === msgId);
  if (i < 0) return 0;
  const removed = msgs.length - i;
  msgs.splice(i);
  session.summarizedUpTo = Math.min(Math.max(0, Number(session.summarizedUpTo) || 0), msgs.length);
  return removed;
}

/**
 * The scene picture for the banner: the place's picture, else the newest illustrated message
 * (illustrations also show inline, so the place wins), else null.
 * @param {object} project
 * @param {object} session
 * @returns {string|null} asset id
 */
export function sceneBannerAsset(project, session) {
  const loc = session && session.locationId ? getEntry(project, session.locationId) : null;
  if (loc && loc.imageAssetId) return loc.imageAssetId;
  const msgs = (session && session.messages) || [];
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].assetId) return msgs[i].assetId;
  // No place set and nothing illustrated: the picture of where the cast lives, so the stage is never
  // an empty backdrop when the codex has one.
  if (!loc) {
    const homes = ((session && session.castIds) || []).map((id) => getEntry(project, id)).map((c) => c && c.fields && c.fields.homeId).filter(Boolean);
    for (const id of homes) { const home = getEntry(project, id); if (home && home.imageAssetId) return home.imageAssetId; }
  }
  return null;
}

/**
 * Soundscape id for a session: the place's living-image particles when the place's words pick a
 * moving preset, else the project's first genre ambience, else 'dust'.
 * @param {object} project
 * @param {object|null} presets app.presets (genre lookup), optional
 * @param {object} session
 * @returns {string}
 */
export function ambienceFor(project, presets, session) {
  const loc = session && session.locationId ? getEntry(project, session.locationId) : null;
  if (loc) {
    const text = [loc.name, loc.summary, loc.fields && loc.fields.atmosphere, loc.fields && loc.fields.visual].filter(Boolean).join(' ');
    const id = pickLivingPreset(text);
    const preset = LIVING_PRESETS.find((p) => p.id === id);
    if (id !== 'gentle' && preset && preset.particles && preset.particles !== 'none') return preset.particles;
  }
  const genreId = project && project.settings && (project.settings.genreIds || [])[0];
  let genre = null;
  try { genre = genreId && presets && typeof presets.get === 'function' ? presets.get('genre', genreId) : null; } catch { genre = null; }
  if (genre && genre.ambience && genre.ambience !== 'none') return genre.ambience;
  return 'dust';
}

/**
 * The first letter of a name for avatar placeholders.
 * @param {string} name
 * @returns {string}
 */
export function initialOf(name) {
  const m = String(name || '').match(/\p{L}|\p{N}/u);
  return m ? m[0].toUpperCase() : '?';
}

/**
 * Plain manuscript conversion of a session: narrator messages become prose blocks as written;
 * runs of spoken lines (characters and the player) become one prose block of `Name: text`
 * paragraphs. System messages are skipped.
 * @param {object} project
 * @param {object} session
 * @returns {object[]} new prose Blocks
 */
export function sessionToBlocks(project, session) {
  const blocks = [];
  let lines = [];
  const flush = () => {
    if (lines.length) blocks.push(newBlock('prose', lines.join('\n\n')));
    lines = [];
  };
  for (const m of (session && session.messages) || []) {
    const t = msgText(m).trim();
    if (!t || m.role === 'system') continue;
    if (m.role === 'narrator' || (m.role === 'player' && m.inputMode === 'story')) {
      flush();
      blocks.push(newBlock('prose', t));
      continue;
    }
    const who = speakerName(project, session, m);
    lines.push(who && !t.startsWith(`${who}:`) ? `${who}: ${t}` : t);
  }
  flush();
  return blocks;
}

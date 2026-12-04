// Visual novel view helpers without a DOM: stepping past stage cues, skip, backlog, ambience
// cues, missing pictures, duplicate scenes, auto-advance timing. Tested in tests/view-play.test.js.
// Imports only core/ and data/.

import { advance, stageAt } from '../core/vn.js';
import { newVNScene, newVNLine, getEntry } from '../core/schema.js';
import { AMBIENCE } from '../data/index.js';

/** Lines that show something in the text box (or a full-stage picture). */
export const TEXT_TYPES = ['say', 'narrate', 'choice', 'cg'];

/** Lines that only change the stage or the sound; the player steps past them. */
export const CUE_TYPES = ['bg', 'enter', 'exit', 'music', 'sfx'];

const arr = (v) => (Array.isArray(v) ? v : []);

/** True when a line shows text (say, narrate, choice, cg). */
export function isTextLine(line) {
  return !!line && TEXT_TYPES.includes(line.type);
}

/** True when the cursor sits on a choice nobody answered yet. */
export function openChoice(scene) {
  const l = arr(scene && scene.lines)[Math.floor(Number(scene && scene.cursor) || 0)];
  return !!l && l.type === 'choice' && !Number.isInteger(l.chosen);
}

/**
 * Move the cursor forward past stage cues until it rests on a text line or the last line.
 * Returns the cue lines passed over (music and sfx cues drive captions and ambience).
 * @param {object} scene
 * @returns {object[]} cue lines stepped over, including the one at the start when it is a cue
 */
export function settle(scene) {
  const lines = arr(scene && scene.lines);
  const cues = [];
  if (!lines.length) return cues;
  if (!Number.isInteger(scene.cursor) || scene.cursor < 0) scene.cursor = 0;
  if (scene.cursor >= lines.length) scene.cursor = lines.length - 1;
  let guard = lines.length + 1;
  while (guard-- > 0 && !isTextLine(lines[scene.cursor])) {
    cues.push(lines[scene.cursor]);
    if (!advance(scene)) break;
  }
  return cues;
}

/**
 * One reader step: advance once, then past any cues. `moved` is false at the end of the lines
 * or while an unanswered choice shows.
 * @param {object} scene
 * @returns {{ moved: boolean, cues: object[] }}
 */
export function step(scene) {
  if (!advance(scene)) return { moved: false, cues: [] };
  return { moved: true, cues: settle(scene) };
}

/**
 * Fast-forward to the next unanswered choice or the end. Returns the cues passed (the caller
 * may want the last music cue) and how many lines were skipped.
 * @param {object} scene
 * @returns {{ skipped: number, cues: object[] }}
 */
export function skipAhead(scene) {
  const cues = [];
  let skipped = 0;
  let guard = arr(scene && scene.lines).length + 1;
  while (guard-- > 0 && !openChoice(scene)) {
    const r = step(scene);
    if (!r.moved) break;
    skipped++;
    cues.push(...r.cues);
  }
  return { skipped, cues };
}

/**
 * Every shown text line up to the cursor, for the backlog.
 * @param {object} project
 * @param {object} scene
 * @returns {{ index: number, type: string, name: string, text: string }[]}
 */
export function backlogEntries(project, scene) {
  const lines = arr(scene && scene.lines);
  const cur = Math.min(lines.length - 1, Math.floor(Number(scene && scene.cursor) || 0));
  const out = [];
  for (let i = 0; i <= cur; i++) {
    const l = lines[i];
    if (!isTextLine(l)) continue;
    const name = l.type === 'say' ? ((l.charId && (getEntry(project, l.charId) || {}).name) || l.name || '') : '';
    let text = l.text || '';
    if (l.type === 'choice') text = Number.isInteger(l.chosen) ? `You chose: ${l.text}` : `Choice: ${arr(l.options).map((o) => o.text).join(' / ')}`;
    if (l.type === 'cg') text = l.text || l.visual || 'A picture';
    if (!String(text).trim()) continue;
    out.push({ index: i, type: l.type, name, text });
  }
  return out;
}

const AMBIENCE_WORDS = {
  rain: ['rain', 'storm', 'thunder', 'downpour', 'drizzle'],
  embers: ['ember', 'embers', 'fire', 'fireplace', 'hearth', 'crackle', 'crackling', 'flames', 'campfire'],
  snow: ['snow', 'blizzard', 'winter'],
  fog: ['fog', 'mist', 'foghorn'],
  stars: ['stars', 'space', 'cosmos', 'hum'],
  fireflies: ['fireflies', 'crickets', 'night', 'forest'],
  petals: ['petals', 'wind', 'breeze'],
  neon: ['neon', 'synth', 'club', 'city'],
  ash: ['ash', 'smoke', 'ruins'],
  dust: ['dust', 'quiet', 'silence', 'clock']
};

/**
 * The ambience id a music/sfx cue names: an AMBIENCE id as a word, else a known sound word, else null.
 * @param {string} text
 * @returns {string|null}
 */
export function ambienceForCue(text) {
  const words = String(text || '').toLowerCase().match(/\p{L}+/gu) || [];
  if (!words.length) return null;
  for (const id of Object.keys(AMBIENCE)) if (id !== 'none' && words.includes(id)) return id;
  for (const [id, list] of Object.entries(AMBIENCE_WORDS)) if (list.some((w) => words.includes(w))) return id;
  return null;
}

/**
 * Backgrounds a scene shows without a picture, one item per place (a codex location or a
 * free-text visual), with the bg line ids that use it.
 * @param {object} project
 * @param {object} scene
 * @returns {{ key: string, locationId: string|null, name: string, visual: string, lineIds: string[], assetId: string|null }[]}
 */
export function backgroundItems(project, scene) {
  const map = new Map();
  for (const l of arr(scene && scene.lines)) {
    if (!l || l.type !== 'bg') continue;
    const loc = l.locationId ? getEntry(project, l.locationId) : null;
    const key = loc ? `loc:${loc.id}` : `vis:${String(l.visual || l.name || '').trim().toLowerCase()}`;
    if (key === 'vis:') continue;
    const item = map.get(key) || {
      key, locationId: loc ? loc.id : null, name: (loc && loc.name) || l.name || l.visual || 'Place', visual: l.visual || '', lineIds: [], assetId: null
    };
    item.lineIds.push(l.id);
    item.assetId = item.assetId || (loc && loc.imageAssetId) || l.assetId || null;
    map.set(key, item);
  }
  return [...map.values()];
}

/**
 * Sprites a scene needs: neutral plus every expression it uses, per codex character on stage.
 * `assetId` is the stored sprite for that expression (null when missing).
 * @param {object} project
 * @param {object} scene
 * @returns {{ charId: string, name: string, expression: string, assetId: string|null }[]}
 */
export function spriteItems(project, scene) {
  const lines = arr(scene && scene.lines);
  const used = new Map(); // charId -> Set(expressions)
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l || !['enter', 'say'].includes(l.type) || !l.charId || !getEntry(project, l.charId)) continue;
    if (!used.has(l.charId)) used.set(l.charId, new Set(['neutral']));
    if (l.expression) used.get(l.charId).add(l.expression);
  }
  // Expressions the replay settles on (a say without an expression keeps the last one).
  for (let i = 0; i < lines.length; i++) {
    for (const c of stageAt(project, scene, i).cast) if (c.charId && used.has(c.charId)) used.get(c.charId).add(c.expression || 'neutral');
  }
  const out = [];
  for (const [charId, exprs] of used) {
    const entry = getEntry(project, charId);
    const ex = (entry.fields && entry.fields.expressions) || {};
    for (const expression of exprs) out.push({ charId, name: entry.name, expression, assetId: ex[expression] || null });
  }
  return out;
}

/**
 * The picture a bust shows: the expression, else neutral, else the portrait, else null.
 * @param {object|null} entry
 * @param {string} [expression]
 * @returns {string|null}
 */
export function spriteFor(entry, expression = 'neutral') {
  if (!entry) return null;
  const ex = (entry.fields && entry.fields.expressions) || {};
  return ex[expression] || ex.neutral || entry.imageAssetId || null;
}

/**
 * A copy of a scene with new ids (choice `next` links follow the new line ids), cursor at 0.
 * @param {object} scene
 * @returns {object} VNScene
 */
export function duplicateScene(scene) {
  const idMap = new Map();
  const lines = arr(scene && scene.lines).map((l) => {
    const { id, ...rest } = l;
    const copy = newVNLine(l.type, JSON.parse(JSON.stringify(rest)));
    idMap.set(id, copy.id);
    return copy;
  });
  for (const l of lines) for (const o of l.options) if (o.next && idMap.has(o.next)) o.next = idMap.get(o.next);
  return newVNScene({ title: `${(scene && scene.title) || 'Scene'} (copy)`, sourceLink: scene && scene.sourceLink ? { ...scene.sourceLink } : null, lines, cursor: 0 });
}

/**
 * How long Auto waits on a fully shown line: a base pause plus reading time, divided by speed.
 * @param {object} line
 * @param {number} [speed=1] 0.5 slow .. 3 fast
 * @returns {number} milliseconds
 */
export function autoDelay(line, speed = 1) {
  const chars = String((line && (line.text || line.visual)) || '').length;
  const s = Math.min(4, Math.max(0.25, Number(speed) || 1));
  return Math.round((900 + chars * 38) / s);
}

/**
 * Move a line within a scene (script editor reorder). Keeps the cursor on the same line.
 * @param {object} scene
 * @param {number} from
 * @param {number} to
 * @returns {boolean} true when moved
 */
export function moveLine(scene, from, to) {
  const lines = arr(scene && scene.lines);
  if (from < 0 || from >= lines.length || to < 0 || to >= lines.length || from === to) return false;
  const current = lines[scene.cursor];
  const [l] = lines.splice(from, 1);
  lines.splice(to, 0, l);
  const ci = lines.indexOf(current);
  scene.cursor = ci >= 0 ? ci : 0;
  return true;
}

/**
 * Delete a line (script editor). Keeps the cursor in range and on the same line when it survives.
 * @param {object} scene
 * @param {number} index
 * @returns {boolean}
 */
export function deleteLine(scene, index) {
  const lines = arr(scene && scene.lines);
  if (index < 0 || index >= lines.length) return false;
  const current = lines[scene.cursor];
  const [gone] = lines.splice(index, 1);
  for (const l of lines) for (const o of arr(l.options)) if (o.next === gone.id) o.next = null;
  const ci = lines.indexOf(current);
  scene.cursor = ci >= 0 ? ci : Math.max(0, Math.min(index, lines.length - 1));
  return true;
}

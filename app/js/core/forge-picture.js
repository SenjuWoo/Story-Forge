// The forge from a picture: read the picture into facts (people, place, objects, writing, mood,
// the situation it implies, and anchors a reader would recognise), turn the facts into notes the
// concept, cast and places are built on, and measure how much of the picture a concept kept.
// DOM-free. SPEC 6.6.

import { isAbortError } from './util.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const list = (v) => (Array.isArray(v) ? v : []).map((x) => str(x)).filter(Boolean);
const aborted = (err, signal) => (signal && signal.aborted) || (err && err.code === 'aborted') || isAbortError(err);

const PEOPLE = new Set(['person', 'human', 'man', 'woman', 'people', 'character', 'robot', 'android', 'creature', 'humanoid', '']);

/**
 * A vision.read answer, cleaned: missing parts empty, lists of strings, anchors made from the
 * other facts when the model gave none.
 * @param {unknown} value
 * @returns {{ subjects: object[], setting: object, objects: string[], text: string[], mood: string,
 *   artStyle: string, genre: string, situation: string, anchors: string[] }}
 */
export function normalizeRead(value) {
  const v = value && typeof value === 'object' ? value : {};
  const subjects = (Array.isArray(v.subjects) ? v.subjects : []).filter((s) => s && typeof s === 'object').map((s) => ({
    label: str(s.label), kind: str(s.kind).toLowerCase(), age: str(s.age), appearance: str(s.appearance),
    clothing: str(s.clothing), expression: str(s.expression), pose: str(s.pose), doing: str(s.doing), visualTags: str(s.visualTags)
  })).filter((s) => s.label || s.appearance);
  const st = v.setting && typeof v.setting === 'object' ? v.setting : {};
  const setting = { place: str(st.place), era: str(st.era), time: str(st.time), weather: str(st.weather), light: str(st.light) };
  const read = {
    subjects, setting, objects: list(v.objects), text: list(v.text), mood: str(v.mood), artStyle: str(v.artStyle),
    genre: str(v.genre), situation: str(v.situation), anchors: list(v.anchors)
  };
  if (!read.anchors.length) {
    read.anchors = [...subjects.map((s) => s.label), setting.place, ...read.objects.slice(0, 4)].filter(Boolean).slice(0, 8);
  }
  return read;
}

/**
 * The pictured figures that can be cast members (people, robots, creatures that act), in order.
 * @param {object|null} read
 * @returns {object[]}
 */
export function picturedPeople(read) {
  return ((read && read.subjects) || []).filter((s) => PEOPLE.has(s.kind) || !s.kind || /person|human|robot|creature|android/.test(s.kind));
}

/**
 * Plain notes from a read, for the concept and later prompts.
 * @param {object} read
 * @returns {string}
 */
export function pictureNotes(read) {
  if (!read) return '';
  const lines = [];
  const people = picturedPeople(read);
  if (people.length) {
    lines.push(`PEOPLE IN THE PICTURE (${people.length}), left to right:`);
    people.forEach((s, i) => {
      const bits = [s.age && `age ${s.age}`, s.appearance, s.clothing && `wearing ${s.clothing}`, s.expression && `expression: ${s.expression}`, s.pose && `pose: ${s.pose}`, s.doing && `doing: ${s.doing}`].filter(Boolean);
      lines.push(`${i + 1}. ${s.label || `figure ${i + 1}`}: ${bits.join('; ')}`);
    });
  }
  const others = (read.subjects || []).filter((s) => !people.includes(s));
  if (others.length) lines.push(`ALSO PICTURED: ${others.map((s) => [s.label, s.appearance].filter(Boolean).join(': ')).join('; ')}`);
  const st = read.setting || {};
  const place = [st.place, st.era && `era: ${st.era}`, st.time && `time: ${st.time}`, st.weather && `weather: ${st.weather}`, st.light && `light: ${st.light}`].filter(Boolean);
  if (place.length) lines.push(`PLACE: ${place.join('; ')}`);
  if (read.objects.length) lines.push(`OBJECTS: ${read.objects.join('; ')}`);
  if (read.text.length) lines.push(`WRITING IN THE PICTURE: ${read.text.map((t) => `"${t}"`).join('; ')}`);
  if (read.mood) lines.push(`MOOD: ${read.mood}`);
  if (read.artStyle) lines.push(`ART STYLE: ${read.artStyle}`);
  if (read.genre) lines.push(`GENRE IT SUGGESTS: ${read.genre}`);
  if (read.situation) lines.push(`SITUATION: ${read.situation}`);
  if (read.anchors.length) lines.push(`MUST KEEP: ${read.anchors.join('; ')}`);
  return lines.join('\n');
}

const STOP = new Set(['the', 'and', 'with', 'for', 'from', 'into', 'over', 'under', 'her', 'his', 'their', 'its', 'one', 'two', 'that', 'this', 'very', 'has', 'have', 'wearing', 'holding', 'left', 'right', 'side', 'small', 'large', 'big']);
const stem = (w) => w.replace(/(?:ies)$/, 'y').replace(/(?:es|s)$/, '');
const words = (s) => str(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w)).map(stem);

/**
 * How much of the picture a text kept: an anchor counts when at least half of its content words
 * appear in the text.
 * @param {string[]} anchors
 * @param {string} text
 * @returns {{ share: number, kept: string[], missing: string[] }}
 */
export function anchorCoverage(anchors, text) {
  const have = new Set(words(text));
  const kept = [];
  const missing = [];
  for (const a of list(anchors)) {
    const w = words(a);
    if (!w.length) continue;
    const hit = w.filter((x) => have.has(x)).length;
    (hit * 2 >= w.length ? kept : missing).push(a);
  }
  const total = kept.length + missing.length;
  return { share: total ? kept.length / total : 1, kept, missing };
}

/**
 * Read a picture: vision.read (facts as JSON), else vision.describe (plain text). `route` sends
 * the call to a chosen picture reader (ctx.pictureReader). A model that cannot see is an error,
 * never a made-up description.
 * @param {object} ctx
 * @param {string} dataUrl
 * @param {{ signal?: AbortSignal, project?: object|null, route?: object|null }} [opts]
 * @returns {Promise<{ read: object|null, notes: string }>}
 */
export async function readPicture(ctx, dataUrl, { signal, project = null, route = null } = {}) {
  try {
    const r = await ctx.run('vision.read', { project, images: [dataUrl], signal, route, retries: 1 });
    const read = normalizeRead(r.value);
    if (read.subjects.length || read.situation || read.setting.place) return { read, notes: pictureNotes(read) };
  } catch (err) {
    if (aborted(err, signal)) throw err;
    if (err && /cannot read images/i.test(str(err.message))) throw err;
  }
  const r = await ctx.run('vision.describe', { project, images: [dataUrl], signal, route });
  return { read: null, notes: str(r.text) };
}

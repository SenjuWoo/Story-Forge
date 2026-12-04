// Pure image-prompt builders: art style resolution, character and location visual lines, stable
// seeds and the living-image preset picker. No network, no model.

import { ART_STYLES, DEFAULT_ART_STYLE_ID, IMAGE_FRAMES, EXPRESSIONS, LIVING_PRESETS, LIVING_HINTS } from '../data/visuals.js';
import { clip, firstSentences, hasWord } from './sim-names.js';

/**
 * Stable 31-bit positive seed for an id or text (FNV-1a), never 0.
 * @param {unknown} id
 * @returns {number}
 */
export function seedFor(id) {
  let h = 2166136261;
  for (const ch of String(id ?? '')) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return (h % 2147483646) + 1;
}

/**
 * Art style preset: presets.get('artStyle', id) when a registry is given, else data/visuals.
 * Resolution order of the id: explicit, project.settings.artStyleId, DEFAULT_ART_STYLE_ID.
 */
export function artStyleFor(presets, project, artStyleId) {
  const id = artStyleId || (project && project.settings && project.settings.artStyleId) || DEFAULT_ART_STYLE_ID;
  let style = null;
  try {
    style = presets && typeof presets.get === 'function' ? presets.get('artStyle', id) : null;
  } catch {
    style = null;
  }
  return style || ART_STYLES.find((s) => s.id === id) || ART_STYLES.find((s) => s.id === DEFAULT_ART_STYLE_ID) || ART_STYLES[0];
}

/** Living preset object by id (registry first, then data/visuals, then 'gentle'). */
export function livingPresetFor(presets, id) {
  let p = null;
  try {
    p = presets && typeof presets.get === 'function' ? presets.get('livingPreset', id) : null;
  } catch {
    p = null;
  }
  return p || LIVING_PRESETS.find((x) => x.id === id) || LIVING_PRESETS.find((x) => x.id === 'gentle');
}

function genderWord(pronouns) {
  const p = String(pronouns || '').toLowerCase();
  if (/\bshe\b|\bher\b/.test(p)) return 'woman';
  if (/\bhe\b|\bhim\b/.test(p)) return 'man';
  return 'person';
}

/**
 * A compact image-prompt tag line for a character: fields.visual when set, else built from age,
 * species, pronouns and the first sentences of the appearance.
 * @param {object} entry character entry
 */
export function characterVisual(entry) {
  const f = (entry && entry.fields) || {};
  if (String(f.visual || '').trim()) return String(f.visual).trim();
  const age = parseInt(f.age, 10);
  const ageWord = Number.isFinite(age) ? (age >= 60 ? 'elderly' : age >= 40 ? 'middle-aged' : 'adult') : 'adult';
  const species = f.species && !/^human\b/i.test(f.species) ? clip(f.species, 30) : '';
  const head = [ageWord, species, genderWord(f.pronouns)].filter(Boolean).join(' ');
  const look = firstSentences(f.appearance || (entry && entry.summary) || '', 2)
    .replace(/[.;:!?]+/g, ',').replace(/\s*,\s*/g, ', ').replace(/,\s*$/, '');
  return [head, clip(look, 220)].filter(Boolean).join(', ');
}

/** A background tag line for a location: fields.visual, else kind + description. */
export function locationVisual(entry) {
  const f = (entry && entry.fields) || {};
  if (String(f.visual || '').trim()) return String(f.visual).trim();
  const desc = firstSentences(f.description || (entry && entry.summary) || '', 2).replace(/[.;:!?]+/g, ',').replace(/,\s*$/, '');
  return [f.kind, entry && entry.name, clip(desc, 220)].filter(Boolean).join(', ');
}

function styleTail(project, style, explicit) {
  const tail = [style.prompt];
  // The story's own look is added only when nobody picked an art style.
  if (!explicit && !(project && project.settings && project.settings.artStyleId) && project && project.world && project.world.visualStyle) {
    tail.push(project.world.visualStyle);
  }
  return tail.filter(Boolean).join(', ');
}

/**
 * Image request for a character portrait or sprite.
 * @param {object} project
 * @param {object|null} presets registry or null
 * @param {object} entry character entry
 * @param {{ frame?: string, expression?: string, artStyleId?: string }} [opts]
 * @returns {{ prompt: string, negative: string, width: number, height: number, seed: number }}
 */
export function characterImageRequest(project, presets, entry, { frame = 'portrait', expression, artStyleId } = {}) {
  const fr = IMAGE_FRAMES[frame] || IMAGE_FRAMES.portrait;
  const style = artStyleFor(presets, project, artStyleId);
  const ex = expression ? EXPRESSIONS.find((e) => e.id === expression) : null;
  const prompt = [characterVisual(entry), ex ? ex.tags : '', fr.prompt, styleTail(project, style, artStyleId)].filter(Boolean).join(', ');
  return { prompt, negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(entry && entry.id) };
}

/**
 * Image request for a location background.
 * @returns {{ prompt, negative, width, height, seed }}
 */
export function locationImageRequest(project, presets, entry, { artStyleId } = {}) {
  const fr = IMAGE_FRAMES.background;
  const style = artStyleFor(presets, project, artStyleId);
  const prompt = [locationVisual(entry), fr.prompt, styleTail(project, style, artStyleId)].filter(Boolean).join(', ');
  return { prompt, negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(entry && entry.id) };
}

/**
 * Rule-built scene prompt: first sentences of the text, each cast member's visual line, art
 * style and the scene frame.
 */
export function ruleSceneRequest(project, presets, { text = '', cast = [], artStyleId } = {}) {
  const fr = IMAGE_FRAMES.scene;
  const style = artStyleFor(presets, project, artStyleId);
  const moment = clip(firstSentences(text, 2), 300);
  const prompt = [moment, ...cast.map((c) => characterVisual(c)), fr.prompt, styleTail(project, style, artStyleId)].filter(Boolean).join(', ');
  return { prompt, negative: style.negative || '', width: fr.width, height: fr.height, seed: seedFor(clip(text, 64) || 'scene') };
}

function countWord(text, word) {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (text.match(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu')) || []).length;
}

/**
 * Living-image preset id for a prompt or scene text: LIVING_HINTS words counted as whole words
 * (case-insensitive); the best-scoring preset wins, ties go to the earlier hint; default 'gentle'.
 * @param {string} text
 * @returns {string}
 */
export function pickLivingPreset(text) {
  const t = String(text || '');
  if (!t.trim()) return 'gentle';
  let best = 'gentle';
  let bestScore = 0;
  for (const h of LIVING_HINTS) {
    let score = 0;
    for (const w of h.words) if (hasWord(t, w)) score += countWord(t, w);
    if (score > bestScore) {
      bestScore = score;
      best = h.preset;
    }
  }
  return best;
}

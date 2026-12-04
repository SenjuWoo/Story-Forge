// Look lock (SPEC 6.19): a character's look split into identity (body, face, hair, eyes, skin,
// marks: never changes) and named outfits, the tags that hold the identity in place (weights,
// opposites, a single-character negative), the per-character negative and LoRAs, and which
// reference picture a new picture starts from. Pure and DOM-free; every word list and number lives
// in data/visuals.js. Nothing here removes or softens what a prompt asks for.

import { LOOK_WORDS, LOOK_NONE_OUTFIT, LOOK_OPPOSITES, LOOK_SETTINGS, LOOK_REFERENCE, FACE_PASS } from '../data/visuals.js';
import { clip, firstSentences } from './sim-names.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const lc = (s) => String(s ?? '').toLowerCase();
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Comma-separated text (or an array) -> trimmed non-empty tags. */
export const splitTags = (text) => (Array.isArray(text) ? text : String(text ?? '').split(',')).map((t) => String(t ?? '').trim()).filter(Boolean);

/** Join tag lists, dropping repeats (case-insensitive) and empties. */
export function joinTags(...lists) {
  const seen = new Set();
  const out = [];
  for (const t of lists.flatMap(splitTags)) {
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out.join(', ');
}

const RX = new Map();
function wordRx(word) {
  let r = RX.get(word);
  if (!r) {
    r = new RegExp(`(?<![a-z0-9])${esc(lc(word))}(?![a-z0-9])`, 'g');
    RX.set(word, r);
  }
  r.lastIndex = 0;
  return r;
}
/** Whole word or phrase (lowercase text). */
export const hasWord = (text, word) => wordRx(word).test(text);
const hasAny = (text, words) => (words || []).some((w) => hasWord(text, w));

/** The match that ends last in text ({ end, len }), a longer one winning a tie; null when none. */
function lastMatch(text, words) {
  let best = null;
  for (const w of words) {
    const r = wordRx(w);
    let m;
    while ((m = r.exec(text))) {
      const end = m.index + m[0].length;
      if (!best || end > best.end || (end === best.end && m[0].length > best.len)) best = { end, len: m[0].length };
    }
  }
  return best;
}

let splitRx = null;
/**
 * Identity or outfit for one visual tag (LOOK_WORDS): read by its head, the words before the first
 * split word; the known word that ends last in the head decides; unknown stays identity.
 * @param {string} tag
 * @returns {'identity'|'outfit'}
 */
export function classifyTag(tag) {
  const t = lc(tag).trim();
  if (!t) return 'identity';
  if (LOOK_WORDS.props.some((p) => t.startsWith(`${p} `))) return 'outfit';
  if (!splitRx) splitRx = new RegExp(`\\s(?:${LOOK_WORDS.split.map(esc).join('|')})\\s`);
  const head = t.split(splitRx)[0];
  const id = lastMatch(head, LOOK_WORDS.identity);
  const out = lastMatch(head, LOOK_WORDS.outfit);
  if (out && (!id || out.end > id.end || (out.end === id.end && out.len > id.len))) return 'outfit';
  return 'identity';
}

/**
 * Split a visual tag line into identity and outfit tags, each keeping its order.
 * @param {string} visual
 * @returns {{ identity: string[], outfit: string[] }}
 */
export function splitVisual(visual) {
  const identity = [];
  const outfit = [];
  for (const t of splitTags(visual)) (classifyTag(t) === 'outfit' ? outfit : identity).push(t);
  return { identity, outfit };
}

export const DEFAULT_OUTFIT_ID = 'default';

function normOutfit(o, i) {
  const x = isObj(o) ? o : {};
  return { id: String(x.id || `outfit${i + 1}`), name: String(x.name || `Outfit ${i + 1}`), tags: joinTags(x.tags), note: String(x.note || '') };
}

/**
 * LoRA list in a fixed shape: [{ name, weight }], names trimmed and unique, weight a number
 * (0.8 when missing), clamped to -2..2.
 */
export function normLoras(list) {
  const seen = new Set();
  const out = [];
  for (const l of Array.isArray(list) ? list : []) {
    const name = String((isObj(l) ? l.name : l) || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const w = Number(isObj(l) ? l.weight : NaN);
    out.push({ name, weight: Number.isFinite(w) ? Math.max(-2, Math.min(2, Math.round(w * 100) / 100)) : 0.8 });
  }
  return out;
}

/**
 * A LoRA name as a route wants it: ComfyUI's LoraLoader takes the file name as listed (with its
 * folder and extension); SwarmUI the model path without the extension; Automatic1111 the bare name.
 * @param {string} name
 * @param {'swarmui'|'a1111'|'comfyui'} route
 */
export function loraName(name, route) {
  const n = String(name || '').trim();
  if (route === 'comfyui') return n;
  const bare = n.replace(/\.(safetensors|ckpt|pt|bin)$/i, '');
  return route === 'a1111' ? bare.split(/[\\/]/).pop() : bare;
}

/**
 * A character's look. `fields.look` holds what the identity / outfits editor saved; it is used as
 * long as `fields.visual` still equals the line it composed (`look.composed`). When the visual tags
 * were edited by hand (or never split), identity and the default outfit are derived from them by
 * the tag classifier, and outfits added in the editor are kept.
 * @param {object} entry character entry
 * @returns {{ identity: string, outfits: Array<{ id, name, tags, note }>, defaultOutfitId: string,
 *   negative: string, loras: Array<{ name, weight }>, triggerWords: string, references: object, saved: boolean }}
 */
export function lookOf(entry) {
  const f = (entry && entry.fields) || {};
  const look = isObj(f.look) ? f.look : {};
  const visual = String(f.visual || '').trim();
  const seen = new Set();
  const saved = (Array.isArray(look.outfits) ? look.outfits : []).map(normOutfit).filter((o) => !seen.has(o.id) && seen.add(o.id));
  const valid = typeof look.identity === 'string' && typeof look.composed === 'string' && look.composed !== '' && look.composed === visual;
  let identity;
  let outfits;
  let defaultOutfitId;
  if (valid && saved.length) {
    identity = joinTags(look.identity);
    outfits = saved;
    defaultOutfitId = saved.some((o) => o.id === look.defaultOutfitId) ? look.defaultOutfitId : saved[0].id;
  } else {
    const s = splitVisual(visual);
    identity = s.identity.join(', ');
    defaultOutfitId = saved.some((o) => o.id === look.defaultOutfitId) ? look.defaultOutfitId : DEFAULT_OUTFIT_ID;
    const base = saved.find((o) => o.id === defaultOutfitId) || { id: defaultOutfitId, name: 'Usual clothes', note: '' };
    outfits = [{ ...base, tags: s.outfit.join(', ') }, ...saved.filter((o) => o.id !== defaultOutfitId)];
  }
  return {
    identity, outfits, defaultOutfitId, negative: joinTags(look.negative), loras: normLoras(look.loras),
    triggerWords: joinTags(look.triggerWords), references: isObj(look.references) ? { ...look.references } : {}, saved: !!(valid && saved.length)
  };
}

/** The outfit for an id: the character's own, the built-in "none", else the default outfit. */
export function outfitById(look, id) {
  const l = look || { outfits: [], defaultOutfitId: '' };
  const own = l.outfits.find((o) => o.id === id);
  if (own) return own;
  if (id === LOOK_NONE_OUTFIT.id) return { ...LOOK_NONE_OUTFIT };
  return l.outfits.find((o) => o.id === l.defaultOutfitId) || l.outfits[0] || null;
}

/**
 * Save a look edit and compose `fields.visual` from identity + the default outfit, so everything
 * that reads the visual line keeps working. Mutates the entry; returns the new look.
 * @param {object} entry
 * @param {{ identity?, outfits?, defaultOutfitId?, negative?, loras?, triggerWords? }} patch
 */
export function setLook(entry, patch = {}) {
  if (!entry.fields || typeof entry.fields !== 'object') entry.fields = {};
  const cur = lookOf(entry);
  const next = { ...cur, ...patch };
  const seen = new Set();
  let outfits = (Array.isArray(next.outfits) ? next.outfits : []).map(normOutfit).filter((o) => !seen.has(o.id) && seen.add(o.id));
  if (!outfits.length) outfits = [{ id: DEFAULT_OUTFIT_ID, name: 'Usual clothes', tags: '', note: '' }];
  const defaultOutfitId = outfits.some((o) => o.id === next.defaultOutfitId) ? next.defaultOutfitId : outfits[0].id;
  const identity = joinTags(next.identity);
  const visual = joinTags(identity, (outfits.find((o) => o.id === defaultOutfitId) || {}).tags || '');
  const old = isObj(entry.fields.look) ? entry.fields.look : {};
  entry.fields.look = {
    ...old, identity, outfits, defaultOutfitId, negative: joinTags(next.negative), loras: normLoras(next.loras),
    triggerWords: joinTags(next.triggerWords), references: isObj(next.references) ? next.references : {}, composed: visual
  };
  entry.fields.visual = visual;
  entry.updatedAt = new Date().toISOString();
  return lookOf(entry);
}

/** Record a reference-sheet picture on the character (view id from REFERENCE_VIEWS). */
export function setReference(entry, viewId, assetId) {
  if (!entry.fields || typeof entry.fields !== 'object') entry.fields = {};
  const look = isObj(entry.fields.look) ? entry.fields.look : {};
  const refs = isObj(look.references) ? { ...look.references } : {};
  if (assetId) refs[viewId] = assetId;
  else delete refs[viewId];
  entry.fields.look = { ...look, references: refs };
  return refs;
}

function genderWord(pronouns) {
  const p = lc(pronouns);
  if (/\bshe\b|\bher\b/.test(p)) return 'woman';
  if (/\bhe\b|\bhim\b/.test(p)) return 'man';
  return 'person';
}

export const COUNT_TAG = { woman: '1girl', man: '1boy', person: '1other' };

/**
 * The visual line of a character without visual tags: age, species and pronouns, then the first
 * sentences of the appearance. In tags it starts with a booru count tag.
 */
export function derivedVisual(entry, dialect = 'natural') {
  const f = (entry && entry.fields) || {};
  const age = parseInt(f.age, 10);
  const ageWord = Number.isFinite(age) ? (age >= 60 ? 'elderly' : age >= 40 ? 'middle-aged' : 'adult') : 'adult';
  const species = f.species && !/^human\b/i.test(f.species) ? clip(f.species, 30) : '';
  const g = genderWord(f.pronouns);
  const head = dialect === 'tags'
    ? [COUNT_TAG[g], ageWord === 'adult' ? `adult ${g}` : `${ageWord} ${g}`, species].filter(Boolean).join(', ')
    : [ageWord, species, g].filter(Boolean).join(' ');
  const look = firstSentences(f.appearance || (entry && entry.summary) || '', 2)
    .replace(/[.;:!?]+/g, ',').replace(/\s*,\s*/g, ', ').replace(/,\s*$/, '');
  return [head, clip(look, 220)].filter(Boolean).join(', ');
}

function countOf(identity, pronouns) {
  const text = lc(identity.join(', '));
  if (hasAny(text, ['woman', 'girl', 'female', '1girl'])) return 'woman';
  if (hasAny(text, ['man', 'boy', 'male', '1boy'])) return 'man';
  return genderWord(pronouns);
}

/**
 * One character as a subject of a picture: the prompt line (identity and outfit; the visual tags
 * verbatim for the default outfit) and the structured record the provider step uses for weights,
 * opposites, the negative and LoRAs.
 * @param {object} entry
 * @param {{ dialect?: 'natural'|'tags', outfitId?: string }} [opts]
 * @returns {{ id, name, line, identity: string[], outfit: string[], outfitId, count, negative, loras, triggers: string[] }}
 */
export function characterSubject(entry, { dialect = 'natural', outfitId = '' } = {}) {
  const f = (entry && entry.fields) || {};
  const look = lookOf(entry);
  const visual = String(f.visual || '').trim();
  const other = !!outfitId && outfitId !== look.defaultOutfitId;
  const outfit = other ? outfitById(look, outfitId) : outfitById(look, look.defaultOutfitId);
  const outfitTags = splitTags(outfit ? outfit.tags : '');
  let identity;
  let line;
  if (visual) {
    identity = splitTags(look.identity);
    line = other ? joinTags(identity, outfitTags) : visual;
  } else {
    const built = derivedVisual(entry, dialect);
    identity = splitTags(built);
    line = joinTags(built, outfitTags);
  }
  const triggers = splitTags(look.triggerWords);
  if (triggers.length) line = joinTags(triggers, line);
  return {
    id: (entry && entry.id) || '', name: (entry && entry.name) || '', line, identity, outfit: outfitTags, outfitId: (outfit && outfit.id) || '',
    count: countOf(identity, f.pronouns), negative: look.negative, loras: look.loras, triggers
  };
}

/** The tags of the default outfit that the chosen outfit does not wear: they go into the negative. */
export function outfitLeftovers(entry, outfitId) {
  const look = lookOf(entry);
  if (!outfitId || outfitId === look.defaultOutfitId) return '';
  const now = new Set(splitTags((outfitById(look, outfitId) || {}).tags).map(lc));
  const before = splitTags((outfitById(look, look.defaultOutfitId) || {}).tags);
  return before.filter((t) => !now.has(lc(t))).join(', ');
}

/** Subject records carried by request parts (or a request): `looks`, else `subjectsBy.looks`. */
export function looksOf(holder) {
  const h = holder || {};
  if (Array.isArray(h.looks)) return h.looks;
  const p = h.parts || h;
  if (Array.isArray(p.looks)) return p.looks;
  if (p.subjectsBy && Array.isArray(p.subjectsBy.looks)) return p.subjectsBy.looks;
  return [];
}

// ---------- identity pressure ----------

function colourIds(tag, table) {
  return table.filter((c) => hasAny(tag, c.words)).map((c) => c.id);
}

function pushAway(ids, table) {
  const keep = new Set(ids);
  for (const id of ids) for (const a of (table.find((c) => c.id === id) || {}).allows || []) keep.add(a);
  return table.filter((c) => c.tag && !keep.has(c.id)).map((c) => c.tag);
}

/**
 * Negative tags that rule out the opposite of an identity (LOOK_OPPOSITES): other hair colours,
 * other eye colours and heterochromia, the other hair length, the other skin tone. A colour counts
 * only inside a tag with a hair (eye, skin) word. Never returns a tag the identity contains.
 * @param {string[]|string} identity
 * @returns {string[]}
 */
export function oppositesFor(identity) {
  const O = LOOK_OPPOSITES;
  const tags = splitTags(identity).map(lc);
  const out = [];
  // "red highlights", "black roots": a second hair colour named without the word hair.
  const hairTags = tags.filter((t) => hasAny(t, O.hairWords) || hasAny(t, O.hairAccentWords || []));
  const hair = [...new Set(hairTags.flatMap((t) => colourIds(t, O.hair)))];
  if (hair.length) out.push(...pushAway(hair, O.hair));
  const eyeTags = tags.filter((t) => hasAny(t, O.eyeWords));
  if (!eyeTags.some((t) => hasAny(t, O.eyesSkip)) && !tags.some((t) => hasWord(t, 'heterochromia'))) {
    const eyes = [...new Set(eyeTags.flatMap((t) => colourIds(t, O.eyes)))];
    if (eyes.length) {
      out.push(...pushAway(eyes, O.eyes));
      if (eyes.length === 1 && O.singleEyeColour) out.push(O.singleEyeColour);
    }
  }
  const lengths = O.hairLength.filter((rule) => hairTags.some((t) => hasAny(t, rule.words)));
  if (lengths.length === 1) out.push(lengths[0].negative);
  else if (!lengths.length && O.bareHead && tags.some((t) => hasAny(t, O.bareHead.words))) out.push(O.bareHead.negative);
  const skinTags = tags.filter((t) => hasAny(t, O.skinWords));
  const skins = O.skin.filter((rule) => skinTags.some((t) => hasAny(t, rule.words)));
  if (skins.length === 1) out.push(skins[0].negative);
  const flat = splitTags(out.join(', '));
  return [...new Set(flat)].filter((n) => !tags.some((t) => t.includes(lc(n))));
}

/**
 * The look part of a picture's negative: opposites (only those every character in the picture
 * shares, so two characters never push each other's hair colour away), each character's own
 * negative (minus anything another character in the picture shows) and, with exactly one
 * character, the tags that keep a second one out.
 * @param {Array<object>} looks subject records (characterSubject)
 * @param {{ pressure?: boolean }} [opts]
 * @returns {string}
 */
export function lookNegative(looks, { pressure = true } = {}) {
  const list = (looks || []).filter(Boolean);
  if (!list.length) return '';
  const shown = (except) => new Set(list.filter((l) => l !== except).flatMap((l) => [...(l.identity || []), ...(l.outfit || [])]).map(lc));
  const own = list.flatMap((l) => {
    const others = shown(l);
    return splitTags(l.negative).filter((t) => !others.has(lc(t)));
  });
  let opp = [];
  if (pressure) {
    const sets = list.map((l) => oppositesFor(l.identity || []));
    opp = sets[0].filter((t) => sets.every((s) => s.includes(t)));
    const all = shown(null);
    opp = opp.filter((t) => ![...all].some((x) => x.includes(lc(t))));
  }
  const solo = pressure && list.length === 1 ? (LOOK_OPPOSITES.solo[list[0].count] || '') : '';
  return joinTags(opp, own, solo);
}

const COUNT_RX = /^\d+(girl|boy|other)s?$/i;
const WEIGHTED_RX = /^\(.*:\s*-?[\d.]+\)$/;

/** `(tag:1.15)`, with parentheses inside the tag escaped (A1111 / ComfyUI emphasis syntax). */
export function weightTag(tag, weight) {
  return `(${String(tag).replace(/([\\()])/g, '\\$1')}:${weight})`;
}

function weightable(tag) {
  const t = String(tag).trim();
  return !!t && !COUNT_RX.test(t) && !WEIGHTED_RX.test(t) && !/[<>]/.test(t) && !hasAny(lc(t), LOOK_WORDS.unweighted);
}

/**
 * Weight the identity tags of the characters in a tag prompt (the rest stays as it is), plus any
 * `emphasis` tags with their own weight.
 * @param {string} prompt comma-separated tags
 * @param {Array<object>} looks
 * @param {number} weight
 * @param {Array<{ tag: string, weight: number }>} [emphasis]
 */
export function applyWeights(prompt, looks, weight, emphasis = []) {
  const ids = new Set((looks || []).flatMap((l) => (l.identity || []).filter(weightable).map(lc)));
  const extra = new Map((emphasis || []).filter((e) => e && e.tag).map((e) => [lc(e.tag), e.weight]));
  if ((!weight || weight === 1 || !ids.size) && !extra.size) return prompt;
  return splitTags(prompt).map((t) => {
    const k = lc(t);
    if (extra.has(k)) return weightTag(t, extra.get(k));
    return weight && weight !== 1 && ids.has(k) ? weightTag(t, weight) : t;
  }).join(', ');
}

/**
 * The prompt for the face pass: the count tag, the identity tags about the face region (hair,
 * eyes, skin, marks) and the picture's expression, so sharpening never resets the expression.
 */
export function facePrompt(look, parts, dialect = 'tags', weight = 0) {
  const l = look || {};
  const face = (l.identity || []).filter((t) => hasAny(lc(t), FACE_PASS.faceWords) && !COUNT_RX.test(t));
  const p = parts || {};
  const ex = dialect === 'tags' ? (p.expressionTags || p.expression || '') : (p.expression || '');
  const tags = weight && dialect === 'tags' ? face.map((t) => (weightable(t) ? weightTag(t, weight) : t)) : face;
  return joinTags(dialect === 'tags' ? COUNT_TAG[l.count] || '' : '', tags, ex);
}

// ---------- references ----------

const FULL_FRAMES = new Set(['sprite', 'scene', 'panel', 'cover']);

/**
 * The picture a new picture of this character starts from. Portrait and bust frames: the
 * portrait. Full body, scene, panel, cover: the full-body reference when there is one; a sprite
 * without one falls back to the portrait; a scene without one starts from nothing.
 * @param {object} entry
 * @param {string} frame IMAGE_FRAMES id
 * @returns {{ assetId: string, view: 'portrait'|'fullBody'|'front' }|null}
 */
export function referenceFor(entry, frame = 'portrait') {
  const refs = lookOf(entry).references;
  const portrait = (entry && entry.imageAssetId) || null;
  if (FULL_FRAMES.has(frame)) {
    if (refs.fullBody) return { assetId: refs.fullBody, view: 'fullBody' };
    if (frame === 'sprite' && portrait) return { assetId: portrait, view: 'portrait' };
    return null;
  }
  if (portrait) return { assetId: portrait, view: 'portrait' };
  return refs.front ? { assetId: refs.front, view: 'front' } : null;
}

/** Reference strength for a frame (LOOK_REFERENCE.frames), raised for a change of outfit. */
export function referenceStrength(frame, { outfitChange = false } = {}) {
  const base = Number((LOOK_REFERENCE.frames || {})[frame]);
  const s = Number.isFinite(base) ? base : LOOK_REFERENCE.strength;
  return outfitChange ? Math.max(s, LOOK_REFERENCE.outfitChange) : s;
}

/** The look-lock switches: stored `settings.imageLook` over LOOK_SETTINGS, each value checked. */
export function lookSettings(settings) {
  const s = isObj(settings && settings.imageLook) ? settings.imageLook : {};
  const d = LOOK_SETTINGS;
  const num = (v, lo, hi, def) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.max(lo, Math.min(hi, Number(v))) : def);
  return {
    pressure: typeof s.pressure === 'boolean' ? s.pressure : d.pressure,
    weight: num(s.weight, 1, 1.6, d.weight),
    faceFix: ['auto', 'on', 'off'].includes(s.faceFix) ? s.faceFix : d.faceFix,
    lookCheck: ['off', 'colours', 'model'].includes(s.lookCheck) ? s.lookCheck : d.lookCheck,
    repaints: Math.round(num(s.repaints, 0, 5, d.repaints)),
    writerSees: typeof s.writerSees === 'boolean' ? s.writerSees : d.writerSees,
    references: typeof s.references === 'boolean' ? s.references : d.references
  };
}

/** The outfit a play session or visual novel scene has chosen for a character ('' = default). */
export function currentOutfit(container, charId) {
  const map = container && isObj(container.outfits) ? container.outfits : {};
  return typeof map[charId] === 'string' ? map[charId] : '';
}

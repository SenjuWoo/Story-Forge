// The forge: idea (and/or pictures) -> a complete, linked project in resilient stages, one small
// model call per character and per place so free models can cope. SPEC 6.6.

import { newProject, newChapter, newBlock, newEntry, touch } from './schema.js';
import { createRng, nowIso, isAbortError } from './util.js';
import { LLMError } from './llm.js';
import { GENRES, DEFAULT_RATING_ID, DEFAULT_STYLE_ID, DEFAULT_ART_STYLE_ID, NEW_CHARACTER, NEW_PLACE } from '../data/index.js';
import { ensureChapter } from './write.js';
import {
  linkRelations, linkLocations, characterFromSheet, locationFromData, loreFromData, beatsFromData, resolveName, normalizeName
} from './forge-link.js';

import { readPicture, picturedPeople, anchorCoverage } from './forge-picture.js';

export { readPicture, normalizeRead, pictureNotes, picturedPeople, anchorCoverage } from './forge-picture.js';
export { linkRelations, linkLocations, resolveName, normalizeName, characterFromSheet, locationFromData, loreFromData, beatsFromData } from './forge-link.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const aborted = (err, signal) => (signal && signal.aborted) || (err && err.code === 'aborted') || isAbortError(err);
function genreNames(ctx, genreIds) {
  const names = (genreIds || []).map((id) => {
    if (ctx && ctx.presets && ctx.presets.has('genre', id)) return ctx.presets.get('genre', id).name;
    const g = GENRES.find((x) => x.id === id);
    return g ? g.name : '';
  }).filter(Boolean);
  return names.length ? names.join(', ') : 'any (choose what fits the idea)';
}

const TITLE_SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'nor', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'as', 'from', 'into']);

/** Title from the first words of a premise ("A tax collector discovers..." -> "A Tax Collector Discovers"). */
export function titleFromPremise(premise, words = 5) {
  const w = str(premise).replace(/[^\p{L}\p{N}'\s-]+/gu, ' ').split(/\s+/).filter(Boolean).slice(0, words);
  if (!w.length) return 'Untitled story';
  return w.map((x, i) => (i === 0 || !TITLE_SMALL.has(x.toLowerCase()) ? x[0].toUpperCase() + x.slice(1) : x)).join(' ');
}

/**
 * Apply a forge.concept result to a project: title, logline, world (name, summary, era, rules,
 * visualStyle, tone, themes). Empty values do not overwrite existing ones.
 * @param {object} project
 * @param {object} concept
 * @returns {object} project
 */
export function applyConcept(project, concept) {
  const c = concept && typeof concept === 'object' ? concept : {};
  const w = c.world && typeof c.world === 'object' ? c.world : {};
  if (str(c.title)) project.title = str(c.title);
  if (str(c.logline)) project.logline = str(c.logline);
  const world = project.world;
  for (const k of ['name', 'summary', 'era', 'rules', 'visualStyle']) if (str(w[k])) world[k] = str(w[k]);
  if (str(c.tone)) world.tone = str(c.tone);
  const themes = (Array.isArray(c.themes) ? c.themes : []).map(str).filter(Boolean);
  if (themes.length) world.themes = themes;
  project.updatedAt = nowIso();
  return project;
}

/**
 * Add an entry to the project's codex (normalised with newEntry). Returns the stored entry.
 * @param {object} project
 * @param {object} entry
 * @returns {object}
 */
export function addEntry(project, entry) {
  const e = newEntry(entry && entry.type, entry);
  project.codex.push(e);
  project.updatedAt = nowIso();
  return e;
}

/**
 * Describe a picture with the vision role (vision.describe, or vision.character for mode 'character').
 * @param {object} ctx
 * @param {string} dataUrl
 * @param {{ mode?: 'story'|'character', signal?: AbortSignal, project?: object }} [opts]
 * @returns {Promise<string>}
 */
export async function describeImage(ctx, dataUrl, { mode = 'story', signal, project = null, route = null } = {}) {
  const r = await ctx.run(mode === 'character' ? 'vision.character' : 'vision.describe', { project, images: [dataUrl], signal, route });
  return r.text;
}

/**
 * Premises from genre seeds (no model): `count` seeds of the given genres (all genres when none),
 * shuffled with `seed`.
 * @param {string[]} genreIds
 * @param {number} [count]
 * @param {number} [seed]
 * @returns {{ title: string, premise: string }[]}
 */
export function seedIdeas(genreIds = [], count = 4, seed = 1) {
  const pool = GENRES.filter((g) => !genreIds.length || genreIds.includes(g.id));
  const seeds = (pool.length ? pool : GENRES).flatMap((g) => g.seeds);
  return createRng(seed).shuffle(seeds).slice(0, Math.max(1, count)).map((premise) => ({ title: titleFromPremise(premise, 4), premise }));
}

/**
 * Story premises from the model (idea.spark); any failure other than abort falls back to genre seeds.
 * @param {object} ctx
 * @param {{ genreIds?: string[], count?: number, hint?: string, signal?: AbortSignal, seed?: number }} [opts]
 * @returns {Promise<{ title: string, premise: string }[]>}
 */
export async function sparkIdeas(ctx, { genreIds = [], count = 4, hint = '', signal, seed } = {}) {
  const fallback = () => seedIdeas(genreIds, count, seed === undefined ? Date.now() : seed);
  if (!ctx) return fallback();
  try {
    const r = await ctx.run('idea.spark', { vars: { count, genres: genreNames(ctx, genreIds), hint: str(hint) }, signal });
    const ideas = (Array.isArray(r.value) ? r.value : []).map((x) => ({ title: str(x && x.title), premise: str(x && x.premise) }))
      .filter((x) => x.premise).map((x) => ({ ...x, title: x.title || titleFromPremise(x.premise, 4) }));
    return ideas.length ? ideas.slice(0, count) : fallback();
  } catch (err) {
    if (aborted(err, signal)) throw err;
    return fallback();
  }
}

/**
 * Full character sheet (forge.character) -> Entry, not yet added to the project.
 * @param {object} ctx
 * @param {object} project
 * @param {{ name: string, role?: string, oneLine?: string, notes?: string, signal?: AbortSignal }} opts
 * @returns {Promise<object>} Entry
 */
export async function genCharacter(ctx, project, { name = '', role = '', oneLine = '', notes = '', signal } = {}) {
  const invent = !str(name);
  const r = await ctx.run('forge.character', {
    project, signal,
    vars: {
      name: invent ? NEW_CHARACTER : name, role: role || 'supporting',
      oneLine: oneLine || 'someone this story still needs, unlike anyone already in the cast', notes
    }
  });
  const sheet = r.value && typeof r.value === 'object' ? r.value : {};
  if (invent && (!str(sheet.name) || normalizeName(sheet.name) === normalizeName(NEW_CHARACTER))) throw new Error('The model did not name the new character');
  return characterFromSheet(sheet, { name, role, oneLine });
}

/**
 * Detailed location (forge.location) -> Entry with links as names (linkLocations resolves them).
 * @param {object} ctx
 * @param {object} project
 * @param {{ name: string, kind?: string, oneLine?: string, otherPlaces?: string[], signal?: AbortSignal }} opts
 * @returns {Promise<object>} Entry
 */
export async function genLocation(ctx, project, { name = '', kind = '', oneLine = '', otherPlaces = [], signal } = {}) {
  const known = [...project.codex.filter((e) => e.type === 'location').map((e) => e.name), ...otherPlaces]
    .filter((n) => n && normalizeName(n) !== normalizeName(name));
  const invent = !str(name);
  const r = await ctx.run('forge.location', {
    project, signal,
    vars: {
      name: invent ? NEW_PLACE : name, kind: kind || 'place',
      oneLine: oneLine || 'somewhere scenes of this story will happen, unlike the places already known',
      otherPlaces: [...new Set(known)].join(', ') || 'none yet'
    }
  });
  const data = r.value && typeof r.value === 'object' ? r.value : {};
  if (invent && (!str(data.name) || normalizeName(data.name) === normalizeName(NEW_PLACE))) throw new Error('The model did not name the new place');
  return locationFromData(data, { name, kind, oneLine });
}

/**
 * Lore, faction and item entries (forge.lore), not yet added.
 * @param {object} ctx
 * @param {object} project
 * @param {{ count?: number, focus?: string, signal?: AbortSignal }} [opts]
 * @returns {Promise<object[]>} Entry[]
 */
export async function genLore(ctx, project, { count = 4, focus = '', signal } = {}) {
  const r = await ctx.run('forge.lore', { project, vars: { count, focus: str(focus) ? `Focus: ${str(focus)}` : '' }, signal });
  return (Array.isArray(r.value) ? r.value : []).map(loreFromData).filter(Boolean);
}

/**
 * Outline beats (forge.outline), not yet stored.
 * @param {object} ctx
 * @param {object} project
 * @param {{ count?: number, direction?: string, signal?: AbortSignal }} [opts]
 * @returns {Promise<object[]>} Beat[]
 */
export async function genOutline(ctx, project, { count = 8, direction = '', signal } = {}) {
  const ask = () => ctx.run('forge.outline', { project, vars: { count, direction: str(direction) ? `Direction: ${str(direction)}` : '' }, signal });
  const usable = (list) => list.filter((b) => b.title && b.summary);
  // More than one beat was asked for and one object came back holding a list of beats (a story
  // overview with its own title and summary around the outline): the outline is that list.
  const beatsOf = (value) => {
    const only = Array.isArray(value) && value.length === 1 && count > 1 ? value[0] : null;
    const inner = only && typeof only === 'object'
      ? Object.values(only).filter((x) => Array.isArray(x) && x.length > 1 && x.every((b) => b && typeof b === 'object' && (str(b.title) || str(b.summary))))
      : [];
    inner.sort((a, b) => b.length - a.length);
    return beatsFromData(inner.length ? inner[0] : value);
  };
  let list = beatsOf((await ask()).value);
  // A model that answers with one beat, or with titles only, gets one more try; the fuller list wins.
  if (usable(list).length < Math.min(count, Math.max(2, Math.ceil(count / 2)))) {
    try {
      const again = beatsOf((await ask()).value);
      if (usable(again).length > usable(list).length) list = again;
    } catch (err) {
      if (isAbortError(err) || !list.length) throw err;
    }
  }
  return list;
}

/**
 * Forge a project. Stages: vision (only with images) -> concept -> characters -> places -> lore ->
 * outline -> opening. onStage({ stage, status, detail, project, skip }) with status start |
 * progress | done | failed | skipped; calling `skip()` during a stage cancels just that stage.
 * A failed stage is reported and skipped; a failed concept falls back to a minimal one from the
 * premise. Rejects only on abort of `signal`.
 * @param {object} ctx
 * @param {object} opts see SPEC 6.6
 * @returns {Promise<object>} Project
 */
export async function forgeProject(baseCtx, opts = {}) {
  const {
    images = [], genreIds = [], placeCount = 4, withLore = true, withOutline = true, withOpening = true,
    beats = 8, signal, onStage, onDelta, onStatus, pictureRoute = null
  } = opts;
  let castCount = Number.isFinite(opts.castCount) ? opts.castCount : 4;
  // onStatus (queue position on community providers) reaches every model call of the forge.
  const ctx = baseCtx && onStatus
    ? Object.create(baseCtx, { run: { value: (taskId, o = {}) => baseCtx.run(taskId, { onStatus, ...o }) } })
    : baseCtx;
  let premise = str(opts.premise);
  const defaults = (ctx && ctx.settings && ctx.settings.defaults) || {};
  const project = newProject({
    premise,
    settings: {
      ...(opts.settings && typeof opts.settings === 'object' ? opts.settings : {}),
      genreIds: [...genreIds],
      ratingId: opts.ratingId || defaults.ratingId || DEFAULT_RATING_ID,
      styleId: opts.styleId || defaults.styleId || DEFAULT_STYLE_ID,
      artStyleId: (opts.settings && opts.settings.artStyleId) || defaults.artStyleId || DEFAULT_ART_STYLE_ID
    }
  });
  const report = (ev) => {
    if (typeof onStage !== 'function') return;
    try {
      onStage({ project, ...ev });
    } catch {
      /* a broken listener must not stop the forge */
    }
  };
  const runStage = async (stage, fn) => {
    if (signal && signal.aborted) throw new LLMError('aborted');
    const ctrl = new AbortController();
    const relay = () => ctrl.abort();
    if (signal) signal.addEventListener('abort', relay, { once: true });
    let skipped = false;
    const skip = () => {
      skipped = true;
      ctrl.abort();
    };
    report({ stage, status: 'start', skip });
    try {
      const detail = await fn(ctrl.signal, (d, extra = {}) => report({ stage, status: 'progress', detail: d, skip, ...extra }));
      report({ stage, status: 'done', detail: detail || '' });
      return true;
    } catch (err) {
      if (signal && signal.aborted) throw new LLMError('aborted');
      if (skipped) {
        report({ stage, status: 'skipped', detail: 'Skipped' });
        return false;
      }
      report({ stage, status: 'failed', detail: str(err && err.message) || 'failed', error: err });
      return false;
    } finally {
      if (signal) signal.removeEventListener('abort', relay);
    }
  };

  // Pictures are read into facts first; the concept, the cast and the places are built on them.
  let imageNotes = '';
  const reads = [];
  if (images.length) {
    await runStage('vision', async (sig, progress) => {
      const notes = [];
      for (const [i, img] of images.entries()) {
        const got = await readPicture(ctx, img, { signal: sig, project, route: pictureRoute });
        if (got.read) reads.push(got.read);
        notes.push(images.length > 1 ? `PICTURE ${i + 1}:\n${got.notes}` : got.notes);
        progress(`Picture ${i + 1} of ${images.length} read`);
      }
      imageNotes = notes.filter(Boolean).join('\n\n');
      if (!premise && imageNotes) {
        premise = (reads[0] && reads[0].situation) || imageNotes;
        project.premise = premise;
      }
      if (imageNotes) {
        addEntry(project, newEntry('lore', {
          name: images.length > 1 ? 'The pictures' : 'The picture', always: true,
          summary: 'What the picture this story was forged from shows. Keep it true.',
          body: imageNotes, fields: { category: 'source' }
        }));
      }
      const people = reads.flatMap(picturedPeople).length;
      return people ? `${notes.length} picture${notes.length === 1 ? '' : 's'} read: ${people} ${people === 1 ? 'person' : 'people'}` : `${notes.length} picture${notes.length === 1 ? '' : 's'} read`;
    });
  }
  const people = reads.flatMap(picturedPeople).slice(0, 8);
  const anchors = [...new Set(reads.flatMap((r) => r.anchors))];
  if (people.length > castCount) castCount = people.length;
  const pictureBlock = (extra = '') => (imageNotes
    ? `PICTURE: this story is built on the picture described below. Keep every fact in it: who is there, how they look, what they wear, the place, the objects, the writing, the mood.${people.length ? ` The ${people.length === 1 ? 'person pictured is the first cast member' : `${people.length} people pictured are the first ${people.length} cast members, in this order`}, with exactly these looks.` : ''}${extra}\n${imageNotes}`
    : '');

  let concept = null;
  const askConcept = (sig, extra = '') => ctx.run('forge.concept', {
    project, signal: sig, onDelta,
    vars: {
      premise: premise || 'Surprise me: invent an original premise.',
      imageNotes: pictureBlock(extra),
      genres: genreNames(ctx, genreIds), castCount, placeCount
    },
    validate: (v) => (!str(v && v.title) ? 'the title is empty' : (castCount > 0 && !(v.cast || []).some((c) => str(c && c.name)) ? 'the cast list is empty' : null))
  });
  const okConcept = await runStage('concept', async (sig, progress) => {
    concept = (await askConcept(sig)).value;
    // A concept that dropped most of the picture is asked for once more, naming what it left out;
    // the answer that kept more of the picture wins.
    if (anchors.length >= 3) {
      const first = anchorCoverage(anchors, JSON.stringify(concept || {}));
      if (first.share < 0.5) {
        progress(`Kept ${first.kept.length} of ${anchors.length} picture details: asking again`);
        try {
          const again = (await askConcept(sig, ` Your first answer left out: ${first.missing.join('; ')}. Put every one of them in.`)).value;
          if (anchorCoverage(anchors, JSON.stringify(again || {})).share > first.share) concept = again;
        } catch (err) {
          if (aborted(err, sig)) throw err;
        }
      }
    }
    applyConcept(project, concept);
    return project.title;
  });
  if (!okConcept || !concept) {
    concept = { title: titleFromPremise(premise), logline: '', cast: [], places: [] };
    if (!project.title || project.title === 'Untitled story') project.title = concept.title;
  }
  if (!premise && concept.logline) project.premise = concept.logline;

  const sketches = (list, max) => (Array.isArray(list) ? list : []).filter((x) => x && str(x.name)).slice(0, Math.max(0, max));
  // A model may return fewer sketches than asked (a cut-off or lazy concept): the missing ones are
  // invented one by one, so the cast and the map always reach the size the user chose. Not after a
  // failed concept: the model is not answering, and the fallback project stays minimal.
  const topUp = (list, want, blank) => (okConcept ? [...list, ...Array.from({ length: Math.max(0, want - list.length) }, (_, i) => blank(list.length + i))] : list);
  const castSketch = topUp(sketches(concept.cast, castCount), castCount, (i) => ({ name: '', role: i === 0 ? 'protagonist' : '', oneLine: '', invent: true }));
  const placeSketch = topUp(sketches(concept.places, placeCount), placeCount, () => ({ name: '', kind: '', oneLine: '', invent: true }));
  people.forEach((p, i) => { if (castSketch[i]) castSketch[i].pictured = p; });
  const setting = reads[0] && reads[0].setting;
  if (setting && setting.place && placeSketch[0]) placeSketch[0].pictured = setting;
  const taken = (type) => new Set(project.codex.filter((e) => e.type === type).map((e) => normalizeName(e.name)));

  const perItem = async (stage, items, label, make) => {
    if (!items.length) {
      report({ stage, status: 'skipped', detail: `No ${label} in the concept` });
      return;
    }
    await runStage(stage, async (sig, progress) => {
      let failed = 0;
      let lastErr = null;
      for (const item of items) {
        try {
          const made = await make(item, sig);
          if (item.invent && taken(made.type).has(normalizeName(made.name))) throw new Error(`${made.name} already exists`);
          const e = addEntry(project, made);
          progress(e.name, { entry: e });
        } catch (err) {
          if (aborted(err, sig)) throw err;
          failed++;
          lastErr = err;
          if (item.invent) {
            progress(`One of the ${label} could not be invented: ${str(err && err.message)}`, { error: err });
            continue;
          }
          const e = addEntry(project, label === 'characters'
            ? characterFromSheet({}, { name: item.name, role: item.role, oneLine: item.oneLine })
            : locationFromData({}, { name: item.name, kind: item.kind, oneLine: item.oneLine }));
          progress(`${e.name} (sketch only: ${str(err && err.message)})`, { entry: e, error: err });
        }
      }
      if (failed === items.length) throw lastErr || new Error(`No ${label} could be generated`);
      return `${items.length - failed} of ${items.length} ${label}`;
    });
  };

  await perItem('characters', castSketch, 'characters', async (c, sig) => {
    const p = c.pictured;
    const look = p ? [p.age && `apparent age ${p.age}`, p.appearance, p.clothing && `wearing ${p.clothing}`, p.expression && `expression ${p.expression}`, p.doing && `seen ${p.doing}`].filter(Boolean).join('; ') : '';
    const e = await genCharacter(ctx, project, {
      name: c.name, role: c.role, oneLine: c.oneLine, signal: sig,
      notes: [
        c.invent ? 'Invent this character from nothing: give them a name, a role in this story and an agenda of their own.' : '',
        p ? `This character is the one in the picture (${p.label}). Their look is fixed by it: ${look}. The appearance field describes exactly this look; the visual tags reproduce it.` : ''
      ].filter(Boolean).join('\n')
    });
    if (p) {
      // The picture is the truth about their look: its tags lead, the model's add what it saw.
      const tags = [...new Set([...str(p.visualTags).split(','), ...str(e.fields.visual).split(',')].map((t) => t.trim()).filter(Boolean))];
      if (tags.length) e.fields.visual = tags.slice(0, 28).join(', ');
      if (!str(e.fields.appearance)) e.fields.appearance = look;
      e.fields.ext = { ...(e.fields.ext || {}), pictured: people.indexOf(p) };
    }
    return e;
  });
  linkRelations(project);
  await perItem('places', placeSketch, 'places', (p, sig) => genLocation(ctx, project, {
    name: p.name, kind: p.kind, signal: sig, otherPlaces: placeSketch.map((x) => x.name).filter(Boolean),
    oneLine: p.pictured
      ? `${p.oneLine ? `${p.oneLine}. ` : ''}This is the place in the picture: ${[p.pictured.place, p.pictured.era, p.pictured.time, p.pictured.weather, p.pictured.light].filter(Boolean).join('; ')}`
      : p.oneLine
  }));
  linkLocations(project);

  if (withLore) {
    await runStage('lore', async (sig) => {
      const entries = await genLore(ctx, project, { count: 4, signal: sig });
      for (const e of entries) addEntry(project, e);
      return `${entries.length} entries`;
    });
  }
  if (withOutline) {
    await runStage('outline', async (sig) => {
      const list = await genOutline(ctx, project, { count: beats, signal: sig });
      if (!list.length) throw new Error('The outline came back empty');
      project.story.outline = list;
      return `${list.length} beat${list.length === 1 ? '' : 's'}`;
    });
  }
  if (withOpening) {
    await runStage('opening', async (sig) => {
      const chapter = ensureChapter(project);
      const beat = project.story.outline[0];
      const r = await ctx.run('forge.opening', {
        project, chapterId: chapter.id, history: [], signal: sig, onDelta,
        vars: { beat: beat ? `Open with this beat: ${beat.title}${beat.summary ? `: ${beat.summary}` : ''}` : '' }
      });
      chapter.blocks.push(newBlock('prose', '', { versions: [{ text: r.text, ts: nowIso(), model: r.model || '' }] }));
      if (beat && !beat.chapterId) beat.chapterId = chapter.id;
      return `${r.text.split(/\s+/).filter(Boolean).length} words`;
    });
  }
  return touch(project);
}

const PRIORITY_BY_ROLE = { protagonist: 70, antagonist: 60 };

/**
 * A complete project from a data/starters seed: characters (relations, homeId and
 * fields.ext.workId resolved), two-way linked places, lore with keys, outline beats, a first
 * chapter holding the opening as one prose block, world, genre and style settings, default rating.
 * @param {object} starter
 * @returns {object} Project
 */
export function projectFromStarter(starter) {
  const s = starter || {};
  const project = newProject({
    title: str(s.title) || 'Untitled story', premise: str(s.premise), logline: str(s.logline),
    settings: { genreIds: [...(s.genreIds || [])], styleId: s.styleId || DEFAULT_STYLE_ID, ratingId: DEFAULT_RATING_ID },
    world: { ...(s.world || {}), themes: [...((s.world && s.world.themes) || [])] }
  });
  project.starterId = s.id || null;
  for (const c of s.cast || []) {
    const e = characterFromSheet(c);
    e.priority = PRIORITY_BY_ROLE[str(c.role).toLowerCase()] || 50;
    addEntry(project, e);
  }
  for (const p of s.places || []) addEntry(project, locationFromData(p));
  for (const l of s.lore || []) {
    const e = loreFromData(l);
    if (e) addEntry(project, e);
  }
  linkRelations(project);
  linkLocations(project);
  project.story.outline = beatsFromData(s.outline);
  const chapter = newChapter({ title: 'Chapter 1', blocks: str(s.opening) ? [newBlock('prose', str(s.opening))] : [] });
  project.story.chapters.push(chapter);
  project.story.activeChapterId = chapter.id;
  if (project.story.outline[0]) project.story.outline[0].chapterId = chapter.id;
  return touch(project);
}

/**
 * Find a starter seed's character by loose name (helper for UIs offering "play as").
 * @param {object} project
 * @param {string} name
 * @returns {object|null}
 */
export function findCharacter(project, name) {
  return resolveName(project, name, { types: ['character'] });
}

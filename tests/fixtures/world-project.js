// Test fixture: a full Project from a data/starters seed, built with schema.js constructors only
// (no forge.js). Ids are deterministic slugs so runs are comparable. Mirrors what
// projectFromStarter does: links -> ids (two-way), home/work -> homeId / fields.ext.workId,
// relations -> targetId, first chapter = the opening.

import { newProject, newEntry, newChapter, newBlock, newBeat } from '../../app/js/core/schema.js';
import { STARTERS } from '../../app/js/data/starters.js';

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * @param {string|object} starterOrId a STARTERS id or seed object
 * @returns {object} Project
 */
export function starterProject(starterOrId) {
  const st = typeof starterOrId === 'string' ? STARTERS.find((s) => s.id === starterOrId) : starterOrId;
  if (!st) throw new Error(`unknown starter ${starterOrId}`);
  const locs = st.places.map((p) => newEntry('location', {
    id: `loc-${slug(p.name)}`, name: p.name, summary: p.summary,
    fields: {
      kind: p.kind, description: p.description, atmosphere: p.atmosphere, visual: p.visual, features: p.features, links: [],
      ...(p.controlledBy || p.population ? { ext: { ...(p.controlledBy ? { controlledBy: p.controlledBy } : {}), ...(p.population ? { population: p.population } : {}) } } : {})
    }
  }));
  const locByName = new Map(locs.map((l) => [l.name.toLowerCase(), l]));
  // 0.3.0: nested places (parent name -> parentId).
  st.places.forEach((p, i) => { if (p.parent && locByName.get(String(p.parent).toLowerCase())) locs[i].fields.parentId = locByName.get(String(p.parent).toLowerCase()).id; });
  st.places.forEach((p, i) => {
    for (const n of p.links || []) {
      const other = locByName.get(String(n).toLowerCase());
      if (!other) continue;
      if (!locs[i].fields.links.includes(other.id)) locs[i].fields.links.push(other.id);
      if (!other.fields.links.includes(locs[i].id)) other.fields.links.push(locs[i].id);
    }
  });
  const chars = st.cast.map((c) => newEntry('character', {
    id: `chr-${slug(c.name)}`, name: c.name, summary: c.summary,
    fields: {
      age: c.age, species: c.species, role: c.role, pronouns: c.pronouns, occupation: c.occupation, appearance: c.appearance,
      visual: c.visual, voice: c.voice, personality: c.personality, drives: c.drives, secrets: c.secrets, backstory: c.backstory,
      intimacy: c.intimacy, speechSamples: c.speechSamples, goals: c.goals, firstMessage: c.firstMessage, schedule: c.schedule,
      homeId: (locByName.get(String(c.home || '').toLowerCase()) || {}).id || null,
      ext: { workId: (locByName.get(String(c.work || '').toLowerCase()) || {}).id || null },
      relations: (c.relations || []).map((r) => ({ targetId: null, targetName: r.targetName, kind: r.kind, note: r.note })),
      ...(c.faction ? { factionId: `fac-${slug(c.faction)}` } : {}), ...(c.factionRole ? { factionRole: c.factionRole } : {})
    }
  }));
  const charByName = new Map(chars.map((c) => [c.name.toLowerCase(), c]));
  for (const c of chars) for (const r of c.fields.relations) r.targetId = (charByName.get(String(r.targetName).toLowerCase()) || {}).id || null;
  // Lore with category "faction" becomes a faction entry (as projectFromStarter does); 0.3.0 faction fields.
  const lore = st.lore.map((l) => (String(l.category).toLowerCase() === 'faction'
    ? newEntry('faction', {
      id: `fac-${slug(l.name)}`, name: l.name, keys: l.keys, summary: l.summary, body: l.body,
      fields: { category: l.category, goals: l.goals || '', methods: l.methods || '', rivalIds: (l.rivals || []).map((r) => `fac-${slug(r)}`), ...(l.start ? { ext: { start: { ...l.start } } } : {}) }
    })
    : newEntry('lore', { id: `lore-${slug(l.name)}`, name: l.name, keys: l.keys, summary: l.summary, body: l.body, fields: { category: l.category } })));
  for (const l of locs) {
    const by = l.fields.ext && l.fields.ext.controlledBy;
    if (by && lore.some((x) => x.id === `fac-${slug(by)}`)) l.fields.ext.controlledBy = `fac-${slug(by)}`;
  }
  const chapter = newChapter({ id: 'chp-1', title: 'Chapter 1', blocks: [newBlock('prose', st.opening, { id: 'blk-1' })] });
  return newProject({
    id: `prj-${st.id}`, title: st.title, premise: st.premise, logline: st.logline,
    settings: { genreIds: st.genreIds, styleId: st.styleId },
    world: st.world, codex: [...chars, ...locs, ...lore],
    story: { outline: st.outline.map((b, i) => newBeat({ id: `beat-${i + 1}`, ...b })), chapters: [chapter], activeChapterId: chapter.id }
  });
}

/** Every starter as a project, in STARTERS order. */
export function allStarterProjects() {
  return STARTERS.map((s) => starterProject(s.id));
}

/** Script helper: answer the n-th call with values[n-1] (the last one repeats). */
export function seq(...values) {
  return (opts, n) => values[Math.min(n - 1, values.length - 1)];
}

/**
 * Scripted fake ctx. `script[taskId]` is a value (arrays are values too) or a function
 * (opts, n) -> value | Promise (see seq). A value that is an Error is thrown.
 * Values are returned as { value } for json tasks and { text } when they are strings.
 * @param {object} script
 * @param {object} [extra] merged into the ctx (settings, presets, fetchImpl ...)
 */
export function fakeCtx(script = {}, extra = {}) {
  const calls = [];
  const counters = {};
  const ctx = {
    calls,
    settings: { roles: {}, providers: [] },
    presets: null,
    async run(taskId, opts = {}) {
      const n = counters[taskId] = (counters[taskId] || 0) + 1;
      calls.push({ taskId, opts, n });
      let s = script[taskId];
      if (s === undefined) throw new Error(`fake ctx: no script for ${taskId}`);
      const v = typeof s === 'function' ? await s(opts, n) : s;
      if (v instanceof Error) throw v;
      if (typeof v === 'string') {
        if (opts.onDelta) opts.onDelta(v);
        return { text: v, value: null, usage: {}, model: 'fake', report: null, attempts: 1 };
      }
      return { text: JSON.stringify(v), value: v, usage: {}, model: 'fake', report: null, attempts: 1 };
    },
    ...extra
  };
  return ctx;
}

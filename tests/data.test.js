// Contract checks for the built-in content in app/js/data/. These guard the things other code
// relies on: ids are unique, defaults exist, task prompts declare their macros, JSON formats and
// shapes agree, starters are internally consistent and every character is an adult.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../app/js/data/index.js';

const unique = (list, label) => {
  const ids = list.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, `${label}: duplicate id`);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/, `${label}: bad id ${id}`);
};

test('ids are unique and defaults resolve', () => {
  for (const [label, list] of Object.entries({
    RATINGS: D.RATINGS, STYLES: D.STYLES, GENRES: D.GENRES, STACKS: D.STACKS, SAMPLERS: D.SAMPLERS,
    ART_STYLES: D.ART_STYLES, EXPRESSIONS: D.EXPRESSIONS, MANGA_LAYOUTS: D.MANGA_LAYOUTS,
    LIVING_PRESETS: D.LIVING_PRESETS, STARTERS: D.STARTERS, POVS: D.POVS, LENGTHS: D.LENGTHS, NEEDS: D.NEEDS
  })) unique(list, label);
  assert.ok(D.RATINGS.some((r) => r.id === D.DEFAULT_RATING_ID));
  assert.ok(D.STYLES.some((s) => s.id === D.DEFAULT_STYLE_ID));
  assert.ok(D.STACKS.some((s) => s.id === D.DEFAULT_STACK_ID));
  assert.ok(D.STACKS.some((s) => s.id === D.DEFAULT_PLAY_STACK_ID));
  assert.ok(D.SAMPLERS.some((s) => s.id === D.DEFAULT_SAMPLER_ID));
  assert.ok(D.ART_STYLES.some((s) => s.id === D.DEFAULT_ART_STYLE_ID));
});

test('every directive has substance', () => {
  for (const list of [D.RATINGS, D.STYLES, D.GENRES]) {
    for (const p of list) {
      assert.ok(p.name && p.directive && p.directive.length > 40, `${p.id}: thin directive`);
    }
  }
  for (const g of D.GENRES) {
    assert.equal(g.seeds.length, 3, `${g.id}: three seeds`);
    assert.match(g.accent, /^#[0-9a-f]{6}$/i);
    assert.ok(g.ambience === 'none' || D.AMBIENCE[g.ambience], `${g.id}: unknown ambience ${g.ambience}`);
  }
});

test('adult ratings keep the adults-only line', () => {
  for (const id of ['mature', 'explicit', 'unbound']) {
    const r = D.RATINGS.find((x) => x.id === id);
    assert.match(r.directive, /every character involved in sexual content is an adult/i, id);
  }
});

test('prompt stacks are well formed', () => {
  const slots = new Set(['rating', 'style', 'genre', 'custom', 'world', 'cast', 'lore', 'memory', 'continuity', 'persona', 'task']);
  for (const stack of D.STACKS) {
    const ids = stack.blocks.map((b) => b.id);
    assert.equal(new Set(ids).size, ids.length, `${stack.id}: duplicate block id`);
    assert.ok(stack.blocks.some((b) => b.slot === 'task'), `${stack.id}: no task slot`);
    assert.ok(stack.blocks.some((b) => b.slot === 'rating'), `${stack.id}: no rating slot`);
    for (const b of stack.blocks) {
      assert.ok(['text', 'slot'].includes(b.kind));
      assert.ok(['system', 'post_history', 'depth'].includes(b.position));
      if (b.kind === 'slot') assert.ok(slots.has(b.slot), `${stack.id}: unknown slot ${b.slot}`);
      else assert.ok(b.content.length > 20, `${stack.id}/${b.id}: empty text block`);
    }
    assert.equal(stack.blocks.find((b) => b.slot === 'task').position, 'post_history');
  }
  for (const slot of slots) assert.ok(slot in D.SLOT_HEADINGS, `no heading for ${slot}`);
});

// Collect the keys a shape expects and the keys a format string mentions.
const shapeKeys = (shape, out = new Set()) => {
  if (Array.isArray(shape)) shapeKeys(shape[0], out);
  else if (shape && typeof shape === 'object') for (const [k, v] of Object.entries(shape)) { out.add(k); shapeKeys(v, out); }
  return out;
};

test('task prompts declare their macros and their JSON contract', () => {
  const builtin = new Set(['player', 'language', 'title', 'world', 'char', 'user']);
  for (const [id, t] of Object.entries(D.TASKS)) {
    assert.ok(['prose', 'json', 'text'].includes(t.kind), `${id}: kind`);
    assert.ok(['writer', 'utility', 'vision', 'critic'].includes(t.role), `${id}: role`);
    const used = [...t.instruction.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    for (const v of used) assert.ok(builtin.has(v) || t.vars.includes(v), `${id}: undeclared macro ${v}`);
    for (const v of t.vars) assert.ok(used.includes(v), `${id}: declared but unused macro ${v}`);
    if (t.kind === 'json') {
      assert.ok(t.format && t.shape, `${id}: json task needs format and shape`);
      for (const key of shapeKeys(t.shape)) assert.ok(t.format.includes(`"${key}"`), `${id}: format lacks "${key}"`);
    } else {
      assert.ok(!t.format && !t.shape, `${id}: only json tasks carry format/shape`);
    }
    if (t.kind !== 'prose') assert.ok(['none', 'digest', 'scene'].includes(t.context), `${id}: context`);
  }
  for (const m of D.REWRITE_MODES) assert.ok(m.how.length > 20);
});

test('manga layouts fit the 6 x 6 grid without overlap', () => {
  for (const layout of D.MANGA_LAYOUTS) {
    const cells = new Map();
    layout.panels.forEach(([c, r, w, hgt], i) => {
      assert.ok(c >= 1 && r >= 1 && c + w - 1 <= 6 && r + hgt - 1 <= 6, `${layout.id}: panel ${i} out of grid`);
      if (layout.inset && i > 0) return;
      for (let x = c; x < c + w; x++) for (let y = r; y < r + hgt; y++) {
        const k = `${x},${y}`;
        assert.ok(!cells.has(k), `${layout.id}: panels ${cells.get(k)} and ${i} overlap`);
        cells.set(k, i);
      }
    });
    assert.equal(cells.size, 36, `${layout.id}: grid not fully covered`);
  }
});

test('living presets and hints reference real things', () => {
  for (const p of D.LIVING_PRESETS) {
    assert.ok(p.particles in D.AMBIENCE, `${p.id}: unknown particles ${p.particles}`);
    for (const k of ['depth', 'breathe', 'sway', 'flicker']) assert.ok(p[k] >= 0 && p[k] <= 1, `${p.id}.${k}`);
    assert.ok(['none', 'warm', 'cold', 'noir', 'neon', 'dusk'].includes(p.grade));
  }
  const ids = new Set(D.LIVING_PRESETS.map((p) => p.id));
  for (const hint of D.LIVING_HINTS) assert.ok(ids.has(hint.preset), `hint -> ${hint.preset}`);
});

test('simulation rules are coherent', () => {
  const needIds = new Set(D.NEEDS.map((n) => n.id));
  const parts = new Set(D.DAY_PARTS.map((p) => p.id));
  let covered = 0;
  for (const p of D.DAY_PARTS) covered += p.to - p.from;
  assert.equal(covered, 1440, 'day parts cover 24 hours');
  for (const a of D.ACTIVITIES) {
    if (a.need) assert.ok(needIds.has(a.need), `${a.id}: need`);
    for (const k of Object.keys(a.effects)) assert.ok(needIds.has(k), `${a.id}: effect ${k}`);
    for (const p of a.parts || []) assert.ok(parts.has(p), `${a.id}: part ${p}`);
    assert.ok(a.lines.length >= 3);
  }
});

test('starter worlds are complete, linked and adult', () => {
  for (const s of D.STARTERS) {
    const names = new Set(s.cast.map((c) => c.name));
    const places = new Set(s.places.map((p) => p.name));
    assert.ok(s.premise && s.logline && s.opening.length > 200, `${s.id}: text`);
    for (const g of s.genreIds) assert.ok(D.GENRES.some((x) => x.id === g), `${s.id}: genre ${g}`);
    assert.ok(D.STYLES.some((x) => x.id === s.styleId));
    assert.ok(s.cast.length >= 3 && s.places.length >= 4 && s.outline.length >= 4);
    for (const c of s.cast) {
      assert.ok(Number(c.age) >= 18, `${s.id}/${c.name}: adult`);
      assert.ok(places.has(c.home) && places.has(c.work), `${s.id}/${c.name}: home/work`);
      for (const r of c.relations) assert.ok(names.has(r.targetName), `${s.id}/${c.name}: relation ${r.targetName}`);
      for (const f of ['summary', 'appearance', 'visual', 'voice', 'personality', 'secrets', 'schedule', 'firstMessage']) {
        assert.ok(c[f] && c[f].length > 10, `${s.id}/${c.name}: ${f}`);
      }
      assert.ok(c.speechSamples.length >= 3 && c.goals.length >= 2);
    }
    for (const p of s.places) for (const l of p.links) assert.ok(places.has(l), `${s.id}/${p.name}: link ${l}`);
    for (const l of s.lore) assert.ok(l.keys.length && l.body.length > 40);
  }
});

// DOM-free helpers of the Codex and Presets views (app/js/ui/codex-data.js, presets-data.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  typeCounts, entryMatches, filterEntries, sortEntries, entryKindLine, splitList, joinList, getField, setField,
  duplicateEntry, linkPlaces, unlinkPlaces, setPlaceLinks, removeEntryRefs, relationRows, relationGraph, safeFileName,
  moveItem, missingExpressions, initials, firstLine
} from '../app/js/ui/codex-data.js';
import {
  adultsLine, hasAdultsLine, ensureAdultsLine, macrosIn, taskVariables, presetName, samePreset, presetExport,
  presetImport, stImportReport, newTextBlock, newSlotBlock, SLOT_IDS, projectSettingKey, defaultSettingKey
} from '../app/js/ui/presets-data.js';
import { projectFromStarter, linkLocations } from '../app/js/core/forge.js';
import { newEntry } from '../app/js/core/schema.js';
import { importSTPreset } from '../app/js/core/cards.js';
import { RATINGS, STARTERS, TASKS, EXPRESSIONS } from '../app/js/data/index.js';

const starter = () => projectFromStarter(STARTERS[0]);

test('counts, search and sort over a starter codex', () => {
  const p = starter();
  const counts = typeCounts(p.codex);
  assert.equal(counts.all, p.codex.length);
  assert.equal(counts.character, p.codex.filter((e) => e.type === 'character').length);
  assert.ok(counts.location > 0);
  const c = p.codex.find((e) => e.type === 'character');
  assert.ok(entryMatches(c, c.name.split(' ')[0].toLowerCase()));
  assert.ok(entryMatches(c, ''));
  assert.ok(!entryMatches(c, 'zzqx-not-a-word'));
  const chars = filterEntries(p.codex, { type: 'character' });
  assert.equal(chars.length, counts.character);
  assert.ok(chars.every((e, i) => i === 0 || chars[i - 1].name.localeCompare(e.name, undefined, { sensitivity: 'base' }) <= 0));
  const narrowed = filterEntries(p.codex, { query: c.name });
  assert.ok(narrowed.length >= 1 && narrowed.length < p.codex.length);
});

test('search covers aliases, keys and tags; sort by priority and recent', () => {
  const a = newEntry('lore', { name: 'Tide Law', keys: ['salt oath'], tags: ['legal'], priority: 10, updatedAt: '2026-01-01T00:00:00Z' });
  const b = newEntry('character', { name: 'Brann', aliases: ['the Ferryman'], priority: 90, updatedAt: '2026-03-01T00:00:00Z' });
  assert.ok(entryMatches(a, 'salt'));
  assert.ok(entryMatches(a, 'LEGAL'));
  assert.ok(entryMatches(b, 'ferryman'));
  assert.deepEqual(sortEntries([a, b], 'priority').map((e) => e.name), ['Brann', 'Tide Law']);
  assert.deepEqual(sortEntries([a, b], 'recent').map((e) => e.name), ['Brann', 'Tide Law']);
  assert.deepEqual(sortEntries([b, a], 'name').map((e) => e.name), ['Brann', 'Tide Law']);
  assert.equal(entryKindLine(newEntry('location', { fields: { kind: 'harbour' } })), 'harbour');
  assert.equal(entryKindLine(newEntry('faction', {})), 'Faction');
});

test('form <-> entry mapping and list text', () => {
  const e = newEntry('character', { name: 'A' });
  setField(e, 'fields.age', '34');
  setField(e, 'fields.ext.workId', 'ent_x');
  assert.equal(getField(e, 'fields.age'), '34');
  assert.equal(getField(e, 'fields.ext.workId'), 'ent_x');
  assert.equal(getField(e, 'fields.nope.deeper'), undefined);
  assert.deepEqual(splitList(' a, b ,\nA, c,, '), ['a', 'b', 'c']);
  assert.equal(joinList(['x', '', 'y']), 'x, y');
  assert.equal(firstLine('one two three four', 9), 'one two...');
  assert.equal(initials('Mira Lark'), 'ML');
  assert.equal(initials(''), '?');
});

test('duplicate keeps content, gets a new id and drops the player flag', () => {
  const e = newEntry('character', { name: 'Iva', fields: { isPlayer: true, expressions: { happy: 'ast_1' } } });
  const d = duplicateEntry(e);
  assert.notEqual(d.id, e.id);
  assert.equal(d.name, 'Iva (copy)');
  assert.equal(d.fields.isPlayer, false);
  assert.equal(d.fields.expressions.happy, 'ast_1');
  d.fields.expressions.sad = 'x';
  assert.equal(e.fields.expressions.sad, undefined);
});

test('place links stay two-way through link, unlink and set', () => {
  const p = starter();
  const [a, b, c] = p.codex.filter((e) => e.type === 'location');
  unlinkPlaces(p, a.id, b.id);
  assert.ok(!a.fields.links.includes(b.id) && !b.fields.links.includes(a.id));
  linkLocations(p);
  assert.ok(!a.fields.links.includes(b.id), 'linkLocations does not bring an unlinked pair back');
  assert.ok(linkPlaces(p, a.id, b.id));
  assert.ok(a.fields.links.includes(b.id) && b.fields.links.includes(a.id));
  const r = setPlaceLinks(p, a.id, [c.id]);
  assert.ok(r.removed >= 1);
  assert.deepEqual(a.fields.links, [c.id]);
  assert.ok(c.fields.links.includes(a.id) && !b.fields.links.includes(a.id));
  assert.ok(!linkPlaces(p, a.id, a.id));
});

test('removing references cleans relations, links, homes, factions, items, sessions and agents', () => {
  const p = starter();
  const chars = p.codex.filter((e) => e.type === 'character');
  const target = chars.find((c) => chars.some((o) => o.fields.relations.some((r) => r.targetId === c.id)));
  assert.ok(target, 'the starter has a linked relation');
  const place = p.codex.find((e) => e.type === 'location' && e.fields.links.length);
  const fac = newEntry('faction', { name: 'F', fields: { memberIds: [target.id], rivalIds: [] } });
  const item = newEntry('item', { name: 'I', fields: { ownerId: target.id } });
  p.codex.push(fac, item);
  p.play.sessions.push({ id: 's1', castIds: [target.id], playerId: target.id, locationId: place.id });
  p.sim = { agents: { [target.id]: { relations: {} }, other: { relations: { [target.id]: {} }, locationId: place.id } } };
  const n = removeEntryRefs(p, target.id);
  assert.ok(n >= 5);
  for (const c of chars) assert.ok(!c.fields.relations.some((r) => r.targetId === target.id));
  assert.deepEqual(fac.fields.memberIds, []);
  assert.equal(item.fields.ownerId, null);
  assert.deepEqual(p.play.sessions[0].castIds, []);
  assert.equal(p.play.sessions[0].playerId, null);
  assert.ok(!p.sim.agents[target.id] && !p.sim.agents.other.relations[target.id]);
  removeEntryRefs(p, place.id);
  assert.ok(p.codex.filter((e) => e.type === 'location').every((l) => !l.fields.links.includes(place.id)));
  assert.ok(p.codex.filter((e) => e.type === 'character').every((c) => c.fields.homeId !== place.id));
  assert.equal(p.play.sessions[0].locationId, null);
});

test('relation rows and the radial graph', () => {
  const p = starter();
  const rows = relationRows(p);
  assert.ok(rows.length > 0 && rows.every((r) => r.fromName && r.toName));
  const g = relationGraph(p, { size: 400 });
  const chars = p.codex.filter((e) => e.type === 'character');
  assert.equal(g.nodes.length, chars.length);
  assert.ok(g.edges.length > 0);
  for (const n of g.nodes) {
    const d = Math.hypot(n.x - 200, n.y - 200);
    assert.ok(Math.abs(d - 144) < 1, 'nodes sit on one ring');
  }
  for (const e of g.edges) assert.ok(e.a !== e.b && e.kinds.length >= 1);
  const focused = relationGraph(p, { size: 400, focusId: chars[0].id });
  assert.deepEqual([focused.nodes[0].x, focused.nodes[0].y], [200, 200]);
});

test('file names, reordering and missing expressions', () => {
  assert.equal(safeFileName('Mira: "The Lark"/v2', 'png'), 'Mira The Lark v2.png');
  assert.equal(safeFileName('', 'json'), 'untitled.json');
  assert.equal(safeFileName('Élodie', 'json'), 'Elodie.json');
  assert.deepEqual(moveItem([1, 2, 3, 4], 3, 1), [1, 4, 2, 3]);
  assert.deepEqual(moveItem([1, 2, 3], 0, 9), [2, 3, 1]);
  assert.deepEqual(moveItem([1, 2, 3], 5, 0), [1, 2, 3]);
  const ids = EXPRESSIONS.map((x) => x.id);
  const e = newEntry('character', { fields: { expressions: { neutral: 'a', happy: 'b' } } });
  assert.deepEqual(missingExpressions(e, ids), ids.filter((x) => x !== 'neutral' && x !== 'happy'));
});

test('adults-only line is derived from the built-ins and survives edits of a built-in', () => {
  const line = adultsLine();
  assert.ok(line.length > 20 && /adult/i.test(line));
  const adult = RATINGS.filter((r) => hasAdultsLine(r.directive, line));
  assert.ok(adult.length >= 2);
  assert.ok(RATINGS.some((r) => !hasAdultsLine(r.directive, line)), 'all-ages has no such line');
  const builtin = adult[0].directive;
  const stripped = builtin.replace(line, '').trim();
  const fixed = ensureAdultsLine(builtin, `${stripped} Extra.`, line);
  assert.ok(fixed.endsWith(line) && fixed.includes('Extra.'));
  assert.equal(ensureAdultsLine(builtin, builtin, line), builtin);
  const allAges = RATINGS.find((r) => !hasAdultsLine(r.directive, line));
  assert.equal(ensureAdultsLine(allAges.directive, 'anything', line), 'anything');
});

test('task variables, names and preset equality', () => {
  assert.deepEqual(macrosIn('a {{x}} b {{ y }} {{x}} {{// note}}'), ['x', 'y']);
  const v = taskVariables({ vars: ['words'], instruction: 'Write {{words}} for {{player}} about {{mystery}}' });
  assert.deepEqual(v.unknown, ['mystery']);
  assert.equal(presetName('task', { id: 'write.continue' }), 'Write: continue');
  assert.equal(presetName('style', { id: 'x', name: 'Noir' }), 'Noir');
  assert.ok(samePreset({ a: 1, b: [1, { c: 2 }], updatedAt: 'x' }, { b: [1, { c: 2 }], a: 1 }));
  assert.ok(!samePreset({ a: 1 }, { a: 2 }));
  for (const id of Object.keys(TASKS)) assert.deepEqual(taskVariables({ id, ...TASKS[id] }).unknown, [], `${id} uses only known variables`);
});

test('preset export/import round trip never overwrites silently', () => {
  const file = presetExport('style', { id: 'cinematic', name: 'Cinematic', directive: 'x' });
  const taken = (k, id) => k === 'style' && id === 'cinematic';
  const r = presetImport(JSON.stringify(file), { has: taken });
  assert.equal(r.kind, 'style');
  assert.ok(r.renamed && r.preset.id !== 'cinematic');
  const bare = presetImport({ name: 'Mine', blocks: [] }, { kind: 'stack' });
  assert.equal(bare.kind, 'stack');
  assert.ok(bare.preset.id);
  assert.throws(() => presetImport(file, { kind: 'stack' }), /style preset/);
  assert.throws(() => presetImport('nope'), /not JSON/);
  const task = presetImport(presetExport('task', { id: 'write.continue', kind: 'prose', instruction: 'x' }));
  assert.equal(task.preset.id, 'write.continue');
});

test('stack blocks and the SillyTavern import report', () => {
  const t = newTextBlock({ content: 'Hi' });
  assert.equal(t.kind, 'text');
  assert.equal(newSlotBlock('task').position, 'post_history');
  assert.ok(SLOT_IDS.includes('lore') && SLOT_IDS.includes('persona'));
  const st = {
    temperature: 1.1, openai_max_tokens: 500, stream_openai: true, wrap_in_quotes: false,
    prompts: [
      { identifier: 'main', name: 'Main Prompt', role: 'system', content: 'Write {{char}}.' },
      { identifier: 'chatHistory', name: 'Chat History', marker: true },
      { identifier: 'dialogueExamples', name: 'Chat Examples', marker: true },
      { identifier: 'worldInfoBefore', name: 'World Info (before)', marker: true },
      { identifier: 'jailbreak', name: 'Post-History Instructions', role: 'system', content: 'Stay in character.' }
    ],
    prompt_order: [{ character_id: 100001, order: [
      { identifier: 'main', enabled: true }, { identifier: 'worldInfoBefore', enabled: true }, { identifier: 'dialogueExamples', enabled: true },
      { identifier: 'chatHistory', enabled: true }, { identifier: 'jailbreak', enabled: true }] }]
  };
  const result = importSTPreset(st);
  const rep = stImportReport(st, result);
  assert.equal(rep.blocks, result.stack.blocks.length);
  assert.ok(rep.slots.includes('lore'));
  assert.ok(rep.ignoredPrompts.some((x) => x.startsWith('Chat Examples')));
  assert.ok(rep.ignoredSettings.includes('stream_openai') && !rep.ignoredSettings.includes('temperature'));
  assert.ok(rep.sampler.includes('max_tokens'));
});

test('settings keys for "use in this story" and "use for new stories"', () => {
  assert.equal(projectSettingKey('genre'), 'genreIds');
  assert.equal(projectSettingKey('livingPreset'), 'livingPresetId');
  assert.equal(projectSettingKey('task'), null);
  assert.equal(defaultSettingKey('artStyle'), 'artStyleId');
  assert.equal(defaultSettingKey('stack'), 'stackId', '0.4.8: stacks/samplers set the writing-lane default for new stories');
  assert.equal(defaultSettingKey('sampler'), 'samplerId');
});

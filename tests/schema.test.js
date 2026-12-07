import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as schema from '../app/js/core/schema.js';
import {
  SCHEMA_VERSION, SchemaError, newProject, newEntry, newChapter, newBlock, newBeat, newSession, newMsg, newVNScene,
  newVNLine, newMangaPage, newSim, newAgent, newAppSettings, migrateProject, migrateSettings, indexProject,
  blockText, msgText, chapterText, storyText, getEntry, entriesOfType, findEntryByName, touch
} from '../app/js/core/schema.js';

test('exports the frozen names', () => {
  assert.equal(schema.SCHEMA_VERSION, 1);
  for (const n of ['newProject', 'newEntry', 'newChapter', 'newBlock', 'newBeat', 'newSession', 'newMsg', 'newVNScene', 'newVNLine',
    'newMangaPage', 'newSim', 'newAgent', 'newAppSettings', 'migrateProject', 'migrateSettings', 'indexProject', 'blockText',
    'msgText', 'chapterText', 'storyText', 'getEntry', 'entriesOfType', 'findEntryByName', 'touch']) {
    assert.equal(typeof schema[n], 'function', n);
  }
});

test('newProject has every array and object of the data model', () => {
  const p = newProject({ title: 'Ash' });
  assert.equal(p.schema, SCHEMA_VERSION);
  assert.equal(p.kind, 'project');
  assert.match(p.id, /^prj_[a-z0-9]{12}$/);
  assert.equal(p.title, 'Ash');
  assert.deepEqual(p.settings, {
    genreIds: [], ratingId: 'unbound', styleId: 'cinematic', stackId: 'forge', samplerId: 'woojuice', pov: 'third-limited',
    tense: 'past', language: 'English', responseLength: 'medium', customDirective: '', themeId: null,
    artStyleId: 'anime', livingPresetId: null,
    chatStackId: null, playStackId: null, chatSamplerId: null, playSamplerId: null, callSamplerId: null,
    chatStyleId: null, playStyleId: null,
    rpgStackId: null, rpgSamplerId: null, rpgStyleId: null,
    simStackId: null, simSamplerId: null, simStyleId: null, vnSamplerId: null,
    vnStackId: null, vnStyleId: null,
    contextWrite: null, contextChat: null, contextPlay: null, contextRpg: null, contextSim: null, contextVn: null
  });
  assert.deepEqual(p.world, { name: '', summary: '', era: '', tone: '', rules: '', themes: [], visualStyle: '' });
  assert.deepEqual(p.codex, []);
  assert.deepEqual(p.story, { outline: [], chapters: [], activeChapterId: null });
  assert.deepEqual(p.play, { sessions: [], activeSessionId: null });
  assert.deepEqual(p.vn, { scenes: [], activeSceneId: null });
  assert.deepEqual(p.manga, { pages: [], style: '' });
  assert.equal(p.sim, null);
  assert.deepEqual(p.memory, { pinned: [], continuity: '' });
  assert.deepEqual(p.gallery, []);
  assert.deepEqual(p.stats, { llmCalls: 0, promptTokens: 0, completionTokens: 0, cost: 0 });
  assert.deepEqual(p.index, { chapters: 0, words: 0, characters: 0, entries: 0, sessions: 0, pages: 0, simDay: 0 });
  assert.equal(p.premise, '');
  assert.equal(p.coverAssetId, null);
});

test('newEntry fields by type', () => {
  const c = newEntry('character', { name: 'Mara', fields: { age: '29', relations: [{ targetName: 'Bo' }] } });
  assert.equal(c.type, 'character');
  assert.equal(c.fields.age, '29');
  assert.deepEqual(c.fields.relations, [{ targetId: null, targetName: 'Bo', kind: '', note: '' }]);
  for (const k of ['species', 'visual', 'intimacy', 'firstMessage', 'schedule']) assert.equal(c.fields[k], '', k);
  for (const k of ['speechSamples', 'alternateGreetings', 'goals']) assert.deepEqual(c.fields[k], [], k);
  assert.deepEqual(c.fields.expressions, {});
  assert.deepEqual(c.fields.ext, {});
  assert.equal(c.fields.isPlayer, false);
  assert.equal(c.priority, 50);
  assert.equal(c.enabled, true);
  assert.deepEqual(c.fields.look, {}, '0.3.0 look lock');
  assert.deepEqual(newEntry('location').fields, { kind: '', description: '', atmosphere: '', visual: '', parentId: null, links: [], features: [], x: null, y: null, variants: {} });
  assert.deepEqual(newEntry('faction').fields, { goals: '', methods: '', memberIds: [], rivalIds: [] });
  assert.deepEqual(newEntry('item').fields, { description: '', properties: '', ownerId: null });
  assert.deepEqual(newEntry('lore').fields, { category: '' });
});

test('blocks and messages: versions, active clamp, text helpers', () => {
  const b = newBlock('prose', 'Hello');
  assert.equal(b.kind, 'prose');
  assert.equal(b.versions.length, 1);
  assert.equal(blockText(b), 'Hello');
  const b2 = newBlock('prose', '', { versions: [{ text: 'a' }, { text: 'b' }], active: 7 });
  assert.equal(b2.active, 1);
  assert.equal(blockText(b2), 'b');
  assert.equal(blockText(null), '');
  assert.equal(blockText({ versions: [] }), '');
  const m = newMsg('player', 'I open the door', { inputMode: 'do' });
  assert.equal(m.role, 'player');
  assert.equal(m.inputMode, 'do');
  assert.equal(msgText(m), 'I open the door');
});

test('chapterText, storyText', () => {
  const ch = newChapter({
    title: 'Arrival',
    blocks: [
      newBlock('prose', 'Rain fell.'),
      newBlock('direction', 'Make it tense'),
      newBlock('note', 'author only'),
      newBlock('image', 'a caption'),
      newBlock('prose', 'She ran.')
    ]
  });
  assert.equal(chapterText(ch), 'Rain fell.\n\nShe ran.');
  assert.equal(chapterText(ch, { includeDirections: true }), 'Rain fell.\n\n[Direction: Make it tense]\n\nShe ran.');
  const p = newProject({ story: { chapters: [ch, newChapter({ blocks: [newBlock('prose', 'End.')] })] } });
  assert.equal(storyText(p), '# Arrival\n\nRain fell.\n\nShe ran.\n\n# Chapter 2\n\nEnd.');
});

test('other constructors', () => {
  const s = newSession({ mode: 'chat', messages: [{ role: 'narrator', versions: [{ text: 'Hi' }] }] });
  assert.deepEqual(s.persona, { name: 'You', description: '' });
  assert.equal(s.messages[0].versions[0].text, 'Hi');
  assert.match(s.messages[0].id, /^msg_/);
  const sc = newVNScene({ lines: [{ type: 'choice', options: [{ text: 'Go' }] }] });
  assert.deepEqual(sc.lines[0].options, [{ text: 'Go', next: null }]);
  assert.equal(newVNLine('say', { text: 'x' }).type, 'say');
  const pg = newMangaPage({ panels: [{ bubbles: [{ text: 'Hey' }] }] });
  assert.equal(pg.panels[0].bubbles[0].kind, 'speech');
  assert.equal(pg.panels[0].bubbles[0].x, 0.5);
  const sim = newSim({ agents: { c1: { mood: 'calm' } } });
  assert.deepEqual(sim.clock, { day: 1, minute: 480 });
  assert.equal(sim.agents.c1.charId, 'c1');
  assert.deepEqual(sim.agents.c1.needs, { energy: 80, hunger: 20, social: 50, fun: 50, drive: 30 });
  const ag = newAgent('c2', { relations: { c1: { trust: 10 } } });
  assert.deepEqual(ag.relations.c1, { affinity: 0, trust: 10, attraction: 0, note: '' });
  assert.equal(newBeat({ title: 'Inciting' }).done, false);
});

test('migrateProject fills missing fields, preserves unknown ones, never throws on partial input', () => {
  const raw = {
    schema: 1, kind: 'project', id: 'p1', title: 'Old', custom: { keep: true },
    codex: [{ type: 'character', name: 'Ann', fields: { age: '30', mystery: 'x' } }, 'garbage'],
    story: { chapters: [{ title: 'One', blocks: [{ kind: 'prose', versions: [{ text: 'Hello world' }] }] }] },
    settings: { ratingId: 'explicit' },
    sim: { clock: { day: 3 } },
    stats: null,
    gallery: 'bad'
  };
  const p = migrateProject(raw);
  assert.equal(p.id, 'p1');
  assert.deepEqual(p.custom, { keep: true });
  assert.equal(p.codex.length, 1);
  assert.equal(p.codex[0].fields.mystery, 'x');
  assert.equal(p.codex[0].fields.species, '');
  assert.equal(p.settings.ratingId, 'explicit');
  assert.equal(p.settings.styleId, 'cinematic');
  assert.equal(p.sim.clock.day, 3);
  assert.equal(p.sim.clock.minute, 480);
  assert.deepEqual(p.stats, { llmCalls: 0, promptTokens: 0, completionTokens: 0, cost: 0 });
  assert.deepEqual(p.gallery, []);
  assert.equal(p.index.words, 2);
  assert.notEqual(p.codex, raw.codex, 'input not mutated');
  assert.equal(raw.gallery, 'bad');
  // minimal, schema-less input: normalised, unknown fields kept
  const tiny = migrateProject({ title: 'Draft', characters: [{ name: 'Zed' }] });
  assert.equal(tiny.title, 'Draft');
  assert.deepEqual(tiny.characters, [{ name: 'Zed' }]);
  assert.equal(migrateProject({}).kind, 'project');
});

test('migrateProject throws SchemaError only for non-objects and newer schemas', () => {
  for (const bad of [null, 'x', 5, [1]]) assert.throws(() => migrateProject(bad), (e) => e instanceof SchemaError && e.code === 'not_object');
  assert.throws(() => migrateProject({ schema: 99 }), (e) => e.code === 'too_new');
});

test('app settings: defaults, null roles, apiKey stripped', () => {
  const s = newAppSettings();
  assert.equal(s.schema, 1);
  assert.equal(s.providers[0].id, 'horde');
  assert.equal(s.providers[0].baseUrl, 'https://oai.aihorde.net/v1');
  assert.deepEqual(s.roles.writer, { providerId: 'horde', model: '' });
  assert.equal(s.roles.utility, null);
  assert.equal(s.roles.vision, null);
  assert.equal(s.roles.image, null);
  assert.equal(s.contextBudget, 0);
  assert.deepEqual(s.ui, {
    themeId: 'oled', font: 'serif', textSize: 18, reduceMotion: false, typewriter: true, tts: false, ttsVoice: '',
    livingImages: true, soundscape: false, immersive: false
  });
  assert.equal(s.onboarded, false);
  // SPEC 6.15: image provider endpoints and new-project defaults
  assert.deepEqual(s.imageProviders, {
    a1111: { baseUrl: 'http://127.0.0.1:7860', useProxy: true }, swarmui: { baseUrl: 'http://127.0.0.1:7801', useProxy: true },
    comfyui: { baseUrl: 'http://127.0.0.1:8188', useProxy: true, workflow: '', workflowImg2img: '', workflowVideo: '' }, openrouter: { providerId: 'openrouter' }
  });
  assert.deepEqual(s.imageLook, {}, '0.3.0 look lock switches, sparse');
  assert.equal(s.defaults.ratingId, 'unbound');
  assert.equal(s.defaults.styleId, 'cinematic');
  assert.equal(s.defaults.artStyleId, 'anime');
  assert.equal(s.defaults.chatSamplerId, null, 'per-mode defaults start unset (lane built-ins)');
  assert.equal(s.defaults.contextChat, null);
  const kept = newAppSettings({ defaults: { ratingId: 'teen' }, imageProviders: { a1111: { baseUrl: 'http://box:7860' } } });
  assert.equal(kept.defaults.ratingId, 'teen');
  assert.equal(kept.defaults.styleId, 'cinematic');
  assert.equal(kept.imageProviders.a1111.baseUrl, 'http://box:7860');
  assert.equal(kept.imageProviders.swarmui.baseUrl, 'http://127.0.0.1:7801');
  // Per-provider merge: a stored provider keeps its values and gains keys added later.
  const older = newAppSettings({ imageProviders: { swarmui: { baseUrl: 'http://box:7801', model: 'm', profileId: 'anima-tags' } } });
  assert.deepEqual(older.imageProviders.swarmui, { baseUrl: 'http://box:7801', model: 'm', profileId: 'anima-tags', useProxy: true });
  assert.equal(older.imageProviders.comfyui.workflow, '');
  const m = migrateSettings({
    providers: [{ id: 'openrouter', kind: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-secret' }],
    roles: { writer: { providerId: 'openrouter', model: 'x' }, utility: { providerId: null, model: '' } },
    ui: { themeId: 'light' }
  });
  assert.equal(m.providers[0].apiKey, undefined);
  assert.equal(JSON.stringify(m).includes('sk-secret'), false);
  assert.deepEqual(m.roles.utility, { providerId: null, model: '' }, 'object form accepted');
  assert.equal(m.roles.vision, null);
  assert.equal(m.ui.themeId, 'light');
  assert.equal(m.ui.textSize, 18);
  assert.deepEqual(migrateSettings(null), newAppSettings());
  assert.throws(() => migrateSettings('x'), (e) => e.code === 'not_object');
});

test('lookups and touch', () => {
  const ann = newEntry('character', { name: 'Ann Vale', aliases: ['The Widow'] });
  const port = newEntry('location', { name: 'Port' });
  const p = newProject({ codex: [ann, port], play: { sessions: [{ messages: [{ role: 'narrator', versions: [{ text: 'one two three' }] }] }] } });
  assert.equal(getEntry(p, ann.id).name, 'Ann Vale');
  assert.equal(getEntry(p, 'nope'), null);
  assert.deepEqual(entriesOfType(p, 'location').map((e) => e.name), ['Port']);
  assert.equal(findEntryByName(p, '  ann vale ').id, ann.id);
  assert.equal(findEntryByName(p, 'the widow').id, ann.id);
  assert.equal(findEntryByName(p, 'Bob'), null);
  const before = p.updatedAt;
  p.story.chapters.push(newChapter({ blocks: [newBlock('prose', 'four five')] }));
  const same = touch(p);
  assert.equal(same, p);
  assert.ok(p.updatedAt >= before);
  assert.deepEqual(p.index, { chapters: 1, words: 5, characters: 1, entries: 2, sessions: 1, pages: 0, simDay: 0 });
  assert.deepEqual(indexProject(p), p.index);
});

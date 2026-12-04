// Regressions found by running the engines against a real community model (AI Horde):
// a concept that sketches fewer people and places than asked, prose cut off mid-sentence,
// a continuation that restates the last line, and providers that report no token usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeProse, stripOverlap } from '../app/js/core/context-text.js';
import { forgeProject } from '../app/js/core/forge.js';
import { continueStory } from '../app/js/core/write.js';
import { newProject, newChapter, newBlock, entriesOfType, blockText } from '../app/js/core/schema.js';
import { scriptedContext, byTask } from './fixtures/engine-helpers.js';

test('completeProse trims a dangling fragment and leaves finished text alone', () => {
  assert.equal(completeProse('He knocked. County file was correct. But the door was shut'), 'He knocked. County file was correct.');
  assert.equal(completeProse('He stopped on the landing. She said, "Stay." And then the lights'), 'He stopped on the landing. She said, "Stay."');
  assert.equal(completeProse('She said, "Stay." And then the lights went'), 'She said, "Stay." And then the lights went', 'never drops most of a short text');
  assert.equal(completeProse('It ended here.'), 'It ended here.');
  assert.equal(completeProse('"Is anyone there?"  '), '"Is anyone there?"');
  assert.equal(completeProse('The hall went dark—'), 'The hall went dark—');
  assert.equal(completeProse('*She laughed.* Then the'), '*She laughed.*');
  const long = `Short. ${'word '.repeat(80)}and no end`;
  assert.equal(completeProse(long), long.trimEnd(), 'one long unfinished sentence is kept');
  assert.equal(completeProse('no sentence end at all'), 'no sentence end at all');
  assert.equal(completeProse('Dr. Vance paid $3.50 for it. Then she'), 'Dr. Vance paid $3.50 for it.');
  assert.equal(completeProse(''), '');
});

test('stripOverlap drops a restated ending and nothing else', () => {
  const prev = 'County file was correct. But the door was shut';
  assert.equal(stripOverlap(prev, 'But the door was shut, and the gap beneath it breathed.'), ', and the gap beneath it breathed.');
  assert.equal(stripOverlap('He waited. The door opened by itself.', 'The door opened by itself. Nobody stood behind it.'), 'Nobody stood behind it.');
  assert.equal(stripOverlap('He waited by the door.', 'The door opened.'), 'The door opened.', 'short shared words are not an echo');
  assert.equal(stripOverlap('', 'Fresh text.'), 'Fresh text.');
  assert.equal(stripOverlap('She counted the understanding', 'the understandings of men bored her.'), 'the understandings of men bored her.', 'a shared prefix inside a word is kept');
});

test('a continuation that echoes the last line is stored without the echo', async () => {
  const { ctx } = scriptedContext(['The door was shut and the gap beneath it breathed. He knelt and listened.']);
  const p = newProject();
  const ch = newChapter({ title: 'One' });
  ch.blocks.push(newBlock('prose', 'He climbed the stairs. The door was shut and the gap beneath it breathed.'));
  p.story.chapters.push(ch);
  const block = await continueStory(ctx, p, {});
  assert.equal(blockText(block), 'He knelt and listened.');
});

test('forge invents the people and places a thin concept left out', async () => {
  let people = 0;
  let places = 0;
  const { ctx, requests } = scriptedContext(byTask({
    'forge.concept': { title: 'The Unlocked Mouth', logline: 'A locksmith opens a door.', world: { name: 'Block 2', summary: 'A condemned block.' }, cast: [{ name: 'Soren Kade', role: 'protagonist', oneLine: 'a disgraced locksmith' }], places: [] },
    'forge.character': (req) => {
      const invent = /a new character/.test(req.messages[req.messages.length - 1].content);
      people++;
      return JSON.stringify(invent ? { name: `Invented ${people}`, role: 'rival', summary: 'Made up to fill the cast.' } : { name: 'Soren Kade', role: 'protagonist', summary: 'A locksmith.' });
    },
    'forge.location': () => JSON.stringify({ name: `Place ${++places}`, kind: 'room', summary: 'Somewhere.' }),
    'forge.lore': [], 'forge.outline': [{ title: 'The call', summary: 'It comes at night.' }], 'forge.opening': 'The rain came off the gutters. He parked the van.'
  }));
  const stages = [];
  const project = await forgeProject(ctx, {
    premise: 'A night-shift locksmith is hired to open a door that was never locked.', castCount: 3, placeCount: 2, beats: 1,
    onStage: (s) => stages.push(`${s.stage}:${s.status}`)
  });
  assert.deepEqual(entriesOfType(project, 'character').map((e) => e.name), ['Soren Kade', 'Invented 2', 'Invented 3']);
  assert.deepEqual(entriesOfType(project, 'location').map((e) => e.name), ['Place 1', 'Place 2']);
  assert.ok(stages.includes('places:done'), stages.join(' '));
  const invented = requests.filter((r) => r.meta.task === 'forge.character').map((r) => r.messages[r.messages.length - 1].content);
  assert.ok(invented[1].includes('Invent this character'), 'the top-up call says to invent');
  assert.ok(!invented[0].includes('Invent this character'));
});

test('an invented entry without a name, or a duplicate, is dropped instead of stored as a stub', async () => {
  const { ctx } = scriptedContext(byTask({
    'forge.concept': { title: 'Thin', logline: 'x', cast: [{ name: 'Ada Vale', role: 'protagonist', oneLine: 'a diver' }], places: [] },
    'forge.character': (req) => JSON.stringify(/a new character/.test(req.messages[req.messages.length - 1].content) ? { name: 'Ada Vale', summary: 'dup' } : { name: 'Ada Vale', summary: 'A diver.' }),
    'forge.location': { name: '', summary: 'nameless' }
  }));
  const project = await forgeProject(ctx, { premise: 'A diver.', castCount: 2, placeCount: 1, withLore: false, withOutline: false, withOpening: false });
  assert.deepEqual(entriesOfType(project, 'character').map((e) => e.name), ['Ada Vale']);
  assert.equal(entriesOfType(project, 'location').length, 0);
});

test('token usage is estimated when the provider reports none', async () => {
  const { ctx } = scriptedContext(['The fog came in at four and stayed until the boats gave up.']);
  const p = newProject();
  const r = await ctx.run('write.continue', { project: p, history: [] });
  assert.ok(r.usage.promptTokens > 20 && r.usage.completionTokens > 5, JSON.stringify(r.usage));
  assert.equal(p.stats.promptTokens, r.usage.promptTokens);
});

test('offline writer names an entry when the forge asks it to invent one', async () => {
  const { createContext } = await import('../app/js/core/context.js');
  const { genCharacter, genLocation } = await import('../app/js/core/forge.js');
  const { newProject } = await import('../app/js/core/schema.js');
  const { NEW_CHARACTER, NEW_PLACE } = await import('../app/js/data/index.js');
  const { firstRunSettings } = await import('../app/js/core/settings.js');
  const { createPresets } = await import('../app/js/core/presets.js');
  const { MemoryStore } = await import('../app/js/core/store.js');
  const settings = firstRunSettings();
  settings.roles.writer = { providerId: 'mock', model: '' };
  const ctx = createContext({ store: new MemoryStore(), settings, presets: createPresets() });
  const p = newProject({ title: 'T', premise: 'A harbour town with a secret.' });
  const c = await genCharacter(ctx, p, { name: '', role: 'ally' });
  const l = await genLocation(ctx, p, { name: '' });
  assert.ok(c.name && c.name !== NEW_CHARACTER, c.name);
  assert.ok(l.name && l.name !== NEW_PLACE, l.name);
});

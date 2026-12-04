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

// Found by the first real-model run in the browser: an outline answered as one object holding
// the list, and a reply cut mid-sentence by a worker that reported "stop".
test('a list wrapped in an object is unwrapped by shape coercion', async () => {
  const { coerceShape } = await import('../app/js/core/json.js');
  const shape = [{ title: 'string', summary: 'string' }];
  const wrapped = { title: 'The Sillage of Decay', beats: [{ title: 'One', summary: 'a.' }, { title: 'Two', summary: 'b.' }] };
  assert.deepEqual(coerceShape(wrapped, shape).value.map((b) => b.title), ['One', 'Two']);
  assert.deepEqual(coerceShape({ outline: { acts: [{ title: 'Deep', summary: 'c.' }] } }, shape).value.map((b) => b.title), ['Deep']);
  assert.deepEqual(coerceShape({ title: 'Solo', summary: 'only one' }, shape).value.map((b) => b.title), ['Solo'], 'a single object is still one item');
  assert.deepEqual(coerceShape({ tags: ['a', 'b'] }, ['string']).value, ['a', 'b']);
});

test('a thin outline is asked for once more and the fuller answer is kept', async () => {
  const { genOutline } = await import('../app/js/core/forge.js');
  const four = [1, 2, 3, 4].map((n) => ({ title: `Beat ${n}`, summary: 'Something changes.' }));
  let calls = 0;
  const { ctx } = scriptedContext(byTask({ 'forge.outline': () => JSON.stringify(calls++ ? four : [{ title: 'Only the title', summary: '' }]) }));
  const list = await genOutline(ctx, newProject({ premise: 'x' }), { count: 4 });
  assert.equal(list.length, 4);
  assert.equal(calls, 2);
  calls = 1;
  const full = scriptedContext(byTask({ 'forge.outline': () => { calls++; return JSON.stringify(four); } }));
  await genOutline(full.ctx, newProject({ premise: 'x' }), { count: 4 });
  assert.equal(calls, 2, 'a full outline is not asked for twice');
});

test('prose that stops mid-sentence is trimmed even when the worker reports stop', async () => {
  const { looksCutOff } = await import('../app/js/core/context-text.js');
  assert.equal(looksCutOff('He gripped the railing. The knocking stopped. Below, the surf churned the body into smaller'), true);
  assert.equal(looksCutOff('The silence was worse.\n\nHe gripped the railing. Below, the surf churned'), true);
  assert.equal(looksCutOff('Roses are red\nViolets are blue\nSugar is sweet'), false, 'verse is left alone');
  assert.equal(looksCutOff('- first point\n- second point'), false);
  assert.equal(looksCutOff('One sentence. And a tail'), false, 'too little to call it prose');
  assert.equal(looksCutOff('All done here. Nothing dangling.'), false);
  const { ctx } = scriptedContext(['The knocking stopped. The silence that followed was worse. He gripped the railing. Below, the surf churned the body into smaller pieces']);
  const r = await ctx.run('write.continue', { project: newProject(), history: [] });
  assert.ok(r.text.endsWith('He gripped the railing.'), r.text);
});

test('an unnamed player is addressed as "you", not as a person called You', async () => {
  const { startSession } = await import('../app/js/core/play.js');
  const { UNNAMED_PLAYER } = await import('../app/js/data/index.js');
  const { ctx, requests } = scriptedContext(['The door opens. Rain comes in with you.']);
  const p = newProject({ premise: 'A harbour town.' });
  await startSession(ctx, p, { mode: 'adventure', persona: { name: 'You', description: 'a stranger' } });
  const sent = requests[0].messages.map((m) => m.content).join('\n');
  assert.ok(sent.includes(UNNAMED_PLAYER), 'the persona block explains the second person');
  const named = scriptedContext(['Ok.']);
  await startSession(named.ctx, newProject({ premise: 'x' }), { persona: { name: 'Maren', description: 'a diver' } });
  assert.ok(named.requests[0].messages.map((m) => m.content).join('\n').includes('Maren: a diver'));
});

// Found by the independent review of the fixes above.
test('finished endings are kept and cuts never land on an abbreviation or a dash', async () => {
  const { looksCutOff } = await import('../app/js/core/context-text.js');
  const two = 'The rain stopped at dawn.\n\nNobody in the house had slept.\n\n';
  for (const tail of ['* * *', 'THE END', 'She whispered, "stay with me"', '— Marguerite', 'Chapter Two']) {
    assert.equal(looksCutOff(two + tail), false, tail);
  }
  assert.equal(looksCutOff(`${two}He crossed the yard to the well and looked down into the`), true);
  assert.equal(completeProse('The night was long and the wind did not stop. She was tired. She called Dr. Reyes and'), 'The night was long and the wind did not stop. She was tired.');
  assert.equal(completeProse('It was late and every lamp on the street was out. The whole house slept on above him. Then he walked — slowly — to the door and'), 'It was late and every lamp on the street was out. The whole house slept on above him.');
  assert.equal(completeProse('— Where are you going?\n— Out.\n— With'), '— Where are you going?\n— Out.');
  assert.equal(completeProse('They met J. R. at noon. He said nothing. Then J. R. stood and'), 'They met J. R. at noon. He said nothing.');
});

test('an item with a nested list stays an item; the best-fitting list is the one unwrapped', async () => {
  const { coerceShape } = await import('../app/js/core/json.js');
  assert.deepEqual(coerceShape({ name: 'Ann', allies: [{ name: 'Bo' }, { name: 'Cy' }] }, [{ name: 'string' }]).value.map((x) => x.name), ['Ann']);
  const shape = [{ title: 'string', summary: 'string' }];
  const two = { notes: [{ id: 1 }, { id: 2 }, { id: 3 }], beats: [{ title: 'A', summary: 'a' }, { title: 'B', summary: 'b' }] };
  assert.deepEqual(coerceShape(two, shape).value.map((x) => x.title), ['A', 'B'], 'fit beats length');
});

test('a built-in adult rating keeps its fixed line through any override', async () => {
  const { createPresets } = await import('../app/js/core/presets.js');
  const { ADULTS_ONLY, RATINGS } = await import('../app/js/data/index.js');
  const adult = RATINGS.filter((r) => r.directive.includes(ADULTS_ONLY)).map((r) => r.id);
  assert.deepEqual(adult.sort(), ['explicit', 'mature', 'unbound']);
  const docs = adult.map((id) => ({ id: `rating.${id}`, kind: 'preset', presetKind: 'rating', data: { id, directive: 'Anything goes.' } }));
  docs.push({ id: 'rating.mine', kind: 'preset', presetKind: 'rating', data: { id: 'mine', name: 'Mine', directive: 'My own words.' } });
  const reg = createPresets(docs);
  for (const id of adult) assert.equal(reg.get('rating', id).directive, `Anything goes. ${ADULTS_ONLY}`);
  assert.equal(reg.get('rating', 'mine').directive, 'My own words.', "a user's own rating is theirs");
  assert.ok(reg.list('rating').filter((r) => adult.includes(r.id)).every((r) => r.directive.endsWith(ADULTS_ONLY)));
});

test('exports embed pictures only', async () => {
  const { storyToHtml } = await import('../app/js/core/exporters.js');
  const p = newProject({ title: 'T' });
  p.coverAssetId = 'a1';
  const html = storyToHtml(p, { assets: { a1: 'javascript:alert(1)' } });
  assert.ok(!html.includes('javascript:'));
  assert.ok(storyToHtml(p, { assets: { a1: 'data:image/png;base64,AAAA' } }).includes('data:image/png;base64,AAAA'));
});

test('an outline wrapped in an overview with its own title and summary is still the outline', async () => {
  const { genOutline } = await import('../app/js/core/forge.js');
  const beats = [1, 2, 3, 4].map((n) => ({ title: `Beat ${n}`, summary: 'Something changes.' }));
  let calls = 0;
  const { ctx } = scriptedContext(byTask({ 'forge.outline': () => { calls++; return JSON.stringify({ title: 'Story', summary: 'Overview', beats }); } }));
  const list = await genOutline(ctx, newProject({ premise: 'x' }), { count: 4 });
  assert.deepEqual(list.map((b) => b.title), ['Beat 1', 'Beat 2', 'Beat 3', 'Beat 4']);
  assert.equal(calls, 1);
  assert.equal(completeProse('She looked at him for a long time before she answered. "No." She turned and'), 'She looked at him for a long time before she answered. "No."');
});

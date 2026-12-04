import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WriteError, ensureChapter, continueStory, writeBeat, regenerateBlock, rewriteSelection, expandSelection, shortenSelection,
  describeSelection, brainstorm, twists, suggestNext, feedback, runTool, finishChapter, newChapter
} from '../app/js/core/write.js';
import { newProject, newBlock, newEntry, blockText } from '../app/js/core/schema.js';
import { REWRITE_MODES } from '../app/js/data/index.js';
import { LLMError } from '../app/js/core/llm.js';
import { scriptedContext, byTask, lastMessage } from './fixtures/engine-helpers.js';

function storyProject() {
  const p = newProject({ title: 'Harbour', premise: 'A keeper hides a ledger.' });
  p.codex.push(newEntry('character', { name: 'Maren Holt', summary: 'The keeper.' }));
  const ch = ensureChapter(p);
  ch.blocks.push(newBlock('prose', 'The fog came in at four, and Maren Holt locked the ledger away.'));
  return { p, ch };
}

const allText = (req) => req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');

test('ensureChapter creates Chapter 1 once and keeps the active one', () => {
  const p = newProject();
  const a = ensureChapter(p);
  assert.equal(a.title, 'Chapter 1');
  assert.equal(p.story.activeChapterId, a.id);
  assert.equal(ensureChapter(p), a);
  const b = newChapter(p, { title: '' });
  assert.equal(b.title, 'Chapter 2');
  assert.equal(ensureChapter(p), b);
});

test('continueStory: direction goes into the task, not the history; blocks added only on success', async () => {
  const { p, ch } = storyProject();
  const { ctx, requests } = scriptedContext(['Ines knocked twice.', new LLMError('server', 'down')]);
  const block = await continueStory(ctx, p, { direction: 'Ines arrives at the door', words: 120 });
  const req = requests[0];
  assert.equal(req.meta.task, 'write.continue');
  assert.ok(lastMessage(req).content.includes('Direction: Ines arrives at the door'));
  assert.ok(!allText(req).includes('[Direction: Ines arrives'), 'the new direction is not replayed as history');
  assert.ok(req.messages.some((m) => m.role === 'assistant' && m.content.includes('locked the ledger away')), 'earlier prose is history');
  assert.deepEqual(ch.blocks.map((b) => b.kind), ['prose', 'direction', 'prose']);
  assert.equal(blockText(ch.blocks[1]), 'Ines arrives at the door');
  assert.equal(block, ch.blocks[2]);
  assert.equal(blockText(block), 'Ines knocked twice.');
  assert.equal(block.versions.length, 1);
  await assert.rejects(continueStory(ctx, p, { direction: 'Something else' }), (e) => e.code === 'server');
  assert.equal(ch.blocks.length, 3, 'a failed call adds nothing');
  // the stored direction now shows up as history for the next turn
  const { ctx: c2, requests: r2 } = scriptedContext(['More.']);
  await continueStory(c2, p, {});
  assert.ok(allText(r2[0]).includes('[Direction: Ines arrives at the door]'));
  assert.ok(!lastMessage(r2[0]).content.includes('Direction:'), 'no direction -> no direction line');
  await assert.rejects(continueStory(c2, p, { chapterId: 'nope' }), (e) => e instanceof WriteError && e.code === 'not_found');
});

test('writeBeat writes the beat and marks it done', async () => {
  const { p, ch } = storyProject();
  p.story.outline.push({ id: 'b1', title: 'The ledger', summary: 'Ines finds it.', done: false, chapterId: null });
  const { ctx, requests } = scriptedContext(['Ines lifted the loose board.']);
  const block = await writeBeat(ctx, p, { beatId: 'b1' });
  assert.ok(lastMessage(requests[0]).content.includes('The ledger: Ines finds it.'));
  assert.equal(p.story.outline[0].done, true);
  assert.equal(p.story.outline[0].chapterId, ch.id);
  assert.equal(ch.blocks[ch.blocks.length - 1], block);
  await assert.rejects(writeBeat(ctx, p, { beatId: 'missing' }), (e) => e.code === 'not_found');
});

test('regenerateBlock adds an active version; failure leaves the block untouched', async () => {
  const { p, ch } = storyProject();
  ch.blocks.push(newBlock('direction', 'Make it rain'), newBlock('prose', 'It did not rain.'));
  const target = ch.blocks[2];
  const { ctx, requests } = scriptedContext(['Rain hammered the glass.', new LLMError('network'), 'Second opening.']);
  await regenerateBlock(ctx, p, { blockId: target.id });
  assert.equal(target.versions.length, 2);
  assert.equal(target.active, 1);
  assert.equal(blockText(target), 'Rain hammered the glass.');
  assert.equal(target.versions[0].text, 'It did not rain.', 'the old version is kept');
  const req = requests[0];
  assert.equal(req.meta.task, 'write.continue');
  assert.ok(lastMessage(req).content.includes('Direction: Make it rain'), 'the preceding direction steers');
  assert.ok(!allText(req).includes('[Direction: Make it rain]'), 'and is not duplicated as history');
  assert.ok(!allText(req).includes('It did not rain.'), 'the block itself is not history');
  const before = JSON.stringify(target);
  await assert.rejects(regenerateBlock(ctx, p, { blockId: target.id }), (e) => e.code === 'network');
  assert.equal(JSON.stringify(target), before);
  // the first block of chapter 1 regenerates as an opening
  await regenerateBlock(ctx, p, { blockId: ch.blocks[0].id });
  assert.equal(requests[2].meta.task, 'forge.opening');
  assert.equal(ch.blocks[0].active, 1);
  await assert.rejects(regenerateBlock(ctx, p, { blockId: ch.blocks[1].id }), (e) => e.code === 'bad_block');
  await assert.rejects(regenerateBlock(ctx, p, { blockId: 'gone' }), (e) => e.code === 'not_found');
});

test('selection tools send the passage with the right task and phrasing', async () => {
  const { p } = storyProject();
  const { ctx, requests } = scriptedContext(byTask({
    'write.rewrite': '"The fog rolled in."',
    'write.expand': 'Longer passage.',
    'write.shorten': 'Short.',
    'write.describe': { sight: ['grey fog', ''], sound: 'a bell', smell: [], taste: [], touch: ['damp'], metaphor: [] },
    'write.brainstorm': ['one', 'two', 'three', ''],
    'write.twist': [{ twist: 'Maren is the thief', setup: 'the key', fallout: 'trust breaks' }, { twist: '' }],
    'write.suggest': ['Go to the pub', 'Search the tower', 'Wait'],
    'write.feedback': 'Strong opening; slow middle.',
    'write.custom': 'Rhymed.'
  }));
  const mode = REWRITE_MODES.find((m) => m.id === 'show');
  assert.equal(await rewriteSelection(ctx, p, { text: 'Fog came.', modeId: 'show' }), 'The fog rolled in.', 'wrapping quotes stripped');
  assert.ok(lastMessage(requests[0]).content.includes(mode.how));
  assert.ok(lastMessage(requests[0]).content.includes('PASSAGE:\nFog came.'));
  assert.ok(requests[0].messages[0].content.includes('LATEST STORY TEXT'), 'scene context sent');
  await rewriteSelection(ctx, p, { text: 'x', how: 'In pirate speak.' });
  assert.ok(lastMessage(requests[1]).content.includes('In pirate speak.'));
  assert.equal(await expandSelection(ctx, p, { text: 'Fog.' }), 'Longer passage.');
  assert.equal(await shortenSelection(ctx, p, { text: 'Fog.' }), 'Short.');
  assert.deepEqual(await describeSelection(ctx, p, { text: 'Fog.' }), { sight: ['grey fog'], sound: ['a bell'], smell: [], taste: [], touch: ['damp'], metaphor: [] });
  assert.deepEqual(await brainstorm(ctx, p, { topic: 'the ledger', count: 2 }), ['one', 'two']);
  assert.deepEqual(await twists(ctx, p), [{ twist: 'Maren is the thief', setup: 'the key', fallout: 'trust breaks' }]);
  assert.deepEqual(await suggestNext(ctx, p), ['Go to the pub', 'Search the tower', 'Wait']);
  assert.equal(await feedback(ctx, p, {}), 'Strong opening; slow middle.');
  const fb = requests.find((r) => r.meta.task === 'write.feedback');
  assert.ok(lastMessage(fb).content.includes('locked the ledger away'), 'feedback defaults to the chapter');
  assert.deepEqual(requests.map((r) => r.meta.task), [
    'write.rewrite', 'write.rewrite', 'write.expand', 'write.shorten', 'write.describe', 'write.brainstorm', 'write.twist', 'write.suggest', 'write.feedback'
  ]);
});

test('runTool by object and by preset id; finishChapter titles and summarises', async () => {
  const { p, ch } = storyProject();
  const { ctx, requests } = scriptedContext(byTask({
    'write.custom': 'Done.',
    'memory.chapter': { title: 'Fog at Four', summary: 'Maren hides the ledger.' }
  }));
  assert.equal(await runTool(ctx, p, { tool: { instruction: 'Make it rhyme.' }, text: 'The fog.' }), 'Done.');
  assert.ok(lastMessage(requests[0]).content.includes('Make it rhyme.'));
  assert.ok(lastMessage(requests[0]).content.includes('The fog.'));
  ctx.presets.upsert('tool', { id: 'pirate', name: 'Pirate', instruction: 'Say it like a pirate.' });
  await runTool(ctx, p, { tool: 'pirate' });
  assert.ok(lastMessage(requests[1]).content.includes('Say it like a pirate.'));
  assert.ok(lastMessage(requests[1]).content.includes('locked the ledger away'), 'chapter text when nothing is selected');
  const done = await finishChapter(ctx, p, ch.id);
  assert.equal(done, ch);
  assert.equal(ch.title, 'Fog at Four');
  assert.equal(ch.summary, 'Maren hides the ledger.');
});

test('newChapter assigns a beat and becomes active', () => {
  const { p } = storyProject();
  p.story.outline.push({ id: 'b2', title: 'Storm', summary: '', done: false, chapterId: null });
  const ch = newChapter(p, { title: 'The Storm', beatId: 'b2' });
  assert.equal(p.story.activeChapterId, ch.id);
  assert.equal(p.story.outline[0].chapterId, ch.id);
  assert.equal(p.story.chapters.length, 2);
});

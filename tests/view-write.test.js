// Pure helpers of the Write / Forge / Bible views (app/js/ui/write-model.js, forge-model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  versionLabel, activeIndex, stepVersion, applyEdit, normalizeRange, rangeStillValid, replaceRange, insertAfter,
  mapNodesToRaw, findPassage, chapterWords, storyWords, readingTime, wordsLabel, exportFileName, exportAssetIds,
  backdropAssetId, moveItem, tailText, pickChapter, chapterBlurb, elapsed
} from '../app/js/ui/write-model.js';
import { stagesFor, applyStageEvent, forgeProgress, runningStage, streamTail, clampCount, FORGE_STAGES } from '../app/js/ui/forge-model.js';
import { newBlock, newChapter, newProject, blockText } from '../app/js/core/schema.js';

const block = (...texts) => {
  const b = newBlock('prose', texts[0]);
  for (const t of texts.slice(1)) b.versions.push({ text: t, ts: '', model: '' });
  b.active = b.versions.length - 1;
  return b;
};

test('versionLabel and stepVersion move between versions without wrapping', () => {
  const b = block('one', 'two', 'three');
  assert.equal(versionLabel(b), '3 / 3');
  assert.equal(stepVersion(b, 1), false);
  assert.equal(stepVersion(b, -1), true);
  assert.equal(versionLabel(b), '2 / 3');
  stepVersion(b, -1);
  assert.equal(stepVersion(b, -1), false);
  assert.equal(blockText(b), 'one');
  assert.equal(versionLabel(block('only')), '');
  b.active = 99;
  assert.equal(activeIndex(b), 2);
});

test('applyEdit adds a version only when the text changed', () => {
  const b = block('The door opened.');
  assert.equal(applyEdit(b, 'The door opened.  \n'), false);
  assert.equal(b.versions.length, 1);
  assert.equal(applyEdit(b, 'The door slammed.'), true);
  assert.equal(b.versions.length, 2);
  assert.equal(b.active, 1);
  assert.equal(blockText(b), 'The door slammed.');
  assert.equal(b.versions[0].text, 'The door opened.', 'older versions stay');
  assert.equal(applyEdit(b, 'Line one\r\nLine two'), true);
  assert.equal(blockText(b), 'Line one\nLine two');
});

test('normalizeRange orders, clamps and trims selections', () => {
  const t = 'Hello brave new world';
  assert.deepEqual(normalizeRange(t, 11, 6), { start: 6, end: 11, text: 'brave' });
  assert.deepEqual(normalizeRange(t, 5, 12), { start: 6, end: 11, text: 'brave' });
  assert.equal(normalizeRange(t, 3, 3), null);
  assert.equal(normalizeRange(t, 5, 6), null, 'whitespace only');
  assert.deepEqual(normalizeRange(t, -4, 999), { start: 0, end: t.length, text: t });
});

test('replaceRange, insertAfter and rangeStillValid', () => {
  const t = 'She waited. The rain kept on. Nobody came.';
  const r = normalizeRange(t, 12, 29);
  assert.equal(r.text, 'The rain kept on.');
  assert.ok(rangeStillValid(t, r));
  assert.equal(replaceRange(t, r.start, r.end, ' Rain hammered the glass. '), 'She waited. Rain hammered the glass. Nobody came.');
  assert.equal(insertAfter(t, r.end, 'Cold, too.'), 'She waited. The rain kept on. Cold, too. Nobody came.');
  assert.equal(insertAfter(t, t.length, 'Then a knock.'), `${t}\n\nThen a knock.`);
  assert.equal(insertAfter('A.\n\nB.', 2, 'New.'), 'A.\n\nNew.\n\nB.');
  assert.equal(insertAfter(t, 11, 'One.\n\nTwo.'), 'She waited.\n\nOne.\n\nTwo.\n\nThe rain kept on. Nobody came.');
  assert.equal(rangeStillValid('Something else entirely here', r), false);
  assert.equal(insertAfter(t, 5, ''), t);
});

test('mapNodesToRaw places rendered text nodes back in the raw text', () => {
  // prose() drops * and ** markers, scene-break lines and newlines; text stays literal.
  const raw = 'He *ran* home.\nThe **door** was open.\n\n***\n\nHe ran home again.';
  const nodes = ['He ', 'ran', ' home.', 'The ', 'door', ' was open.', 'He ran home again.'];
  const starts = mapNodesToRaw(raw, nodes);
  assert.deepEqual(starts, [0, 4, 8, 15, 21, 27, 44]);
  starts.forEach((s, i) => assert.equal(raw.slice(s, s + nodes[i].length), nodes[i]));
  // A repeated phrase maps to its own occurrence, in order.
  const rep = 'Again. Again. Again.';
  assert.deepEqual(mapNodesToRaw(rep, ['Again. ', 'Again. ', 'Again.']), [0, 7, 14]);
  // A node that cannot be found is -1 and does not move the cursor.
  assert.deepEqual(mapNodesToRaw('abc def', ['zzz', 'def']), [-1, 4]);
});

test('findPassage falls back to a markup- and whitespace-insensitive match', () => {
  const raw = 'He *ran*   home\nfast.';
  assert.deepEqual(findPassage(raw, 'home'), { start: 11, end: 15 });
  const r = findPassage(raw, 'ran home fast');
  assert.ok(r);
  assert.equal(raw.slice(r.start, r.end), 'ran*   home\nfast');
  assert.equal(findPassage(raw, 'nowhere'), null);
  assert.equal(findPassage(raw, '  '), null);
});

test('word counts, reading time and labels', () => {
  const ch = newChapter({ blocks: [newBlock('prose', 'one two three'), newBlock('note', 'not counted at all'), newBlock('direction', 'nor this')] });
  assert.equal(chapterWords(ch), 3);
  const p = newProject({ story: { chapters: [ch, newChapter({ blocks: [newBlock('prose', 'four five')] })], outline: [], activeChapterId: null } });
  assert.equal(storyWords(p), 5);
  assert.equal(readingTime(0), '');
  assert.equal(readingTime(100), 'under a minute');
  assert.equal(readingTime(2300), '10 min read');
  assert.equal(wordsLabel(1), '1 word');
  assert.equal(wordsLabel(12345), '12,345 words');
});

test('export names, asset ids and backdrop picks', () => {
  assert.equal(exportFileName({ title: 'The Ninth Ward: Café Noir!' }, 'epub'), 'the-ninth-ward-cafe-noir.epub');
  assert.equal(exportFileName({ title: '' }, '.md'), 'story.md');
  const img1 = newBlock('image', '', { assetId: 'ast_a' });
  const img2 = newBlock('image', '', { assetId: 'ast_b' });
  const ch = newChapter({ blocks: [newBlock('prose', 'x'), img1, newBlock('prose', 'y'), img2, newBlock('prose', 'z'), newBlock('image', '', { assetId: 'ast_a' })] });
  const p = newProject({ coverAssetId: 'ast_cover', story: { chapters: [ch], outline: [], activeChapterId: null } });
  assert.deepEqual(exportAssetIds(p), ['ast_cover', 'ast_a', 'ast_b']);
  assert.equal(backdropAssetId(p, ch, 0), 'ast_cover', 'above the first picture: the cover');
  assert.equal(backdropAssetId(p, ch, 2), 'ast_a');
  assert.equal(backdropAssetId(p, ch, 4), 'ast_b');
  assert.equal(backdropAssetId({ coverAssetId: null }, newChapter({}), 3), null);
});

test('moveItem, tailText, pickChapter, chapterBlurb, elapsed', () => {
  const list = ['a', 'b', 'c'];
  assert.equal(moveItem(list, 0, 2), true);
  assert.deepEqual(list, ['b', 'c', 'a']);
  assert.equal(moveItem(list, 1, 1), false);
  assert.equal(moveItem(list, 5, 0), false);
  assert.equal(moveItem(list, 2, -3), true);
  assert.deepEqual(list, ['a', 'b', 'c']);

  const long = `${'Filler words go here. '.repeat(80)}The last sentence matters.`;
  const tail = tailText(long, 200);
  assert.ok(tail.length <= 200 && tail.endsWith('The last sentence matters.'));
  assert.match(tail, /^[A-Z]/, 'starts at a sentence');
  assert.equal(tailText('short', 200), 'short');

  const p = newProject({ story: { chapters: [newChapter({ title: 'A' }), newChapter({ title: 'B' })], outline: [], activeChapterId: null } });
  const [a, b] = p.story.chapters;
  p.story.activeChapterId = a.id;
  assert.equal(pickChapter(p, b.id), b);
  assert.equal(pickChapter(p, 'nope'), a);
  p.story.activeChapterId = null;
  assert.equal(pickChapter(p), b);
  assert.equal(pickChapter(newProject({})), null);

  assert.equal(chapterBlurb(newChapter({ summary: 'It ends badly.' })), 'It ends badly.');
  assert.ok(chapterBlurb(newChapter({ blocks: [newBlock('prose', 'word '.repeat(60))] }), 40).endsWith('…'));
  assert.equal(elapsed(0), '0:00');
  assert.equal(elapsed(65_400), '1:05');
});

test('forge stages follow the options and onStage events', () => {
  assert.deepEqual(stagesFor({}).map((s) => s.id), ['concept', 'characters', 'places', 'lore', 'outline', 'opening']);
  assert.deepEqual(stagesFor({ images: 2, castCount: 0, withLore: false, withOpening: false }).map((s) => s.id), ['vision', 'concept', 'places', 'outline']);
  let s = stagesFor({ castCount: 2 });
  s = applyStageEvent(s, { stage: 'concept', status: 'start' }, 1000);
  assert.equal(runningStage(s).id, 'concept');
  s = applyStageEvent(s, { stage: 'concept', status: 'done', detail: 'The Salt Debt' }, 3000);
  assert.equal(s[0].status, 'done');
  assert.equal(s[0].detail, 'The Salt Debt');
  assert.equal(s[0].ended - s[0].started, 2000);
  s = applyStageEvent(s, { stage: 'characters', status: 'progress', detail: 'Mira', entry: { name: 'Mira' } }, 3500);
  s = applyStageEvent(s, { stage: 'characters', status: 'progress', detail: 'Tobias', entry: { name: 'Tobias' } }, 4000);
  assert.equal(s[1].status, 'running');
  assert.deepEqual(s[1].items, ['Mira', 'Tobias']);
  s = applyStageEvent(s, { stage: 'characters', status: 'failed', detail: '' });
  assert.equal(s[1].detail, 'This stage failed');
  s = applyStageEvent(s, { stage: 'places', status: 'skipped' });
  assert.equal(s[2].detail, 'Skipped');
  assert.equal(forgeProgress(s), 3 / 6);
  const before = s;
  assert.equal(applyStageEvent(s, { stage: 'lore', status: 'weird' }), before, 'unknown status: unchanged');
  const extra = applyStageEvent(s, { stage: 'music', status: 'start' });
  assert.equal(extra.at(-1).id, 'music', 'an unknown stage is appended');
  assert.equal(FORGE_STAGES.length, 7);
});

test('streamTail and clampCount', () => {
  assert.equal(streamTail('  short   text '), 'short text');
  const t = streamTail(`${'x '.repeat(300)}the end`, 40);
  assert.ok(t.startsWith('…') && t.endsWith('the end') && t.length <= 41);
  assert.equal(clampCount('3', 0, 8, 4), 3);
  assert.equal(clampCount(99, 0, 8, 4), 8);
  assert.equal(clampCount('x', 0, 8, 4), 4);
});

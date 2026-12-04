import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nextMode, placeholderFor, modeForSuggestion, speakerName, lastLine, playerTurns, truncateFrom, sceneBannerAsset,
  ambienceFor, initialOf, sessionToBlocks
} from '../app/js/ui/play-logic.js';
import {
  isTextLine, openChoice, settle, step, skipAhead, backlogEntries, ambienceForCue, backgroundItems, spriteItems, spriteFor,
  duplicateScene, autoDelay, moveLine, deleteLine
} from '../app/js/ui/vn-logic.js';
import { newProject, newEntry, newSession, newMsg, newVNScene, newVNLine, blockText } from '../app/js/core/schema.js';
import { choose } from '../app/js/core/vn.js';

function world() {
  const p = newProject({ title: 'Harbour' });
  const maren = newEntry('character', { name: 'Maren Holt', fields: { expressions: { neutral: 'ast_n' } } });
  const tom = newEntry('character', { name: 'Tom', imageAssetId: 'ast_tom' });
  const pub = newEntry('location', { name: 'The Anchor', summary: 'A crooked pub by a roaring hearth fire.' });
  p.codex.push(maren, tom, pub);
  return { p, maren, tom, pub };
}

test('input modes cycle and placeholders follow the player name', () => {
  assert.equal(nextMode('do'), 'say');
  assert.equal(nextMode('say'), 'story');
  assert.equal(nextMode('story'), 'do');
  assert.equal(nextMode('do', -1), 'story');
  assert.equal(nextMode('nonsense'), 'say');
  assert.equal(placeholderFor('do'), 'What do you do?');
  assert.equal(placeholderFor('say', 'Ines'), 'What does Ines say?');
  assert.match(placeholderFor('story'), /in your own words/);
});

test('modeForSuggestion: quotes become Say, everything else Do', () => {
  assert.deepEqual(modeForSuggestion('"Where were you last night?"'), { mode: 'say', text: 'Where were you last night?' });
  assert.deepEqual(modeForSuggestion('Say: "Not here."'), { mode: 'say', text: 'Not here.' });
  assert.deepEqual(modeForSuggestion('Grab the letter and run'), { mode: 'do', text: 'Grab the letter and run' });
});

test('speaker names, previews and turn counts', () => {
  const { p, maren } = world();
  const s = newSession({ persona: { name: 'Kit' } });
  s.messages.push(newMsg('narrator', 'Rain.'), newMsg('player', 'I wave', { inputMode: 'do' }), newMsg('character', 'Evening.   You look  soaked through and through, friend, come in and sit by the fire before you catch your death', { charId: maren.id }));
  assert.equal(speakerName(p, s, s.messages[0]), '');
  assert.equal(speakerName(p, s, s.messages[1]), 'Kit');
  assert.equal(speakerName(p, s, s.messages[2]), 'Maren Holt');
  const prev = lastLine(p, s, 40);
  assert.ok(prev.startsWith('Maren Holt: Evening. You look'));
  assert.ok(prev.length <= 40 && prev.endsWith('…'));
  assert.equal(playerTurns(s), 1);
  assert.equal(lastLine(p, newSession()), '');
});

test('truncateFrom removes the message and everything after, and clamps summarizedUpTo', () => {
  const s = newSession();
  for (let i = 0; i < 6; i++) s.messages.push(newMsg(i % 2 ? 'player' : 'narrator', `m${i}`));
  s.summarizedUpTo = 5;
  assert.equal(truncateFrom(s, s.messages[2].id), 4);
  assert.equal(s.messages.length, 2);
  assert.equal(s.summarizedUpTo, 2);
  assert.equal(truncateFrom(s, 'nope'), 0);
});

test('scene banner and ambience', () => {
  const { p, pub } = world();
  const s = newSession({ locationId: pub.id });
  assert.equal(sceneBannerAsset(p, s), null);
  s.messages.push(newMsg('narrator', 'x', { assetId: 'ast_m' }), newMsg('narrator', 'y'));
  assert.equal(sceneBannerAsset(p, s), 'ast_m', 'the newest illustration when the place has no picture');
  pub.imageAssetId = 'ast_pub';
  assert.equal(sceneBannerAsset(p, s), 'ast_pub', 'the place wins');
  assert.equal(ambienceFor(p, null, s), 'embers', 'the hearth picks fire');
  const presets = { get: (kind, id) => (kind === 'genre' && id === 'scifi' ? { ambience: 'stars' } : null) };
  p.settings.genreIds = ['scifi'];
  assert.equal(ambienceFor(p, presets, newSession()), 'stars');
  assert.equal(ambienceFor(newProject(), null, newSession()), 'dust');
  assert.equal(initialOf('  ëlla'), 'Ë');
  assert.equal(initialOf(''), '?');
});

test('sessionToBlocks: narration as prose, spoken runs as Name: text paragraphs', () => {
  const { p, maren } = world();
  const s = newSession({ persona: { name: 'Kit' } });
  s.messages.push(
    newMsg('narrator', 'The door bangs.'),
    newMsg('player', 'Hello?', { inputMode: 'say' }),
    newMsg('character', 'Maren Holt: Shut it.', { charId: maren.id }),
    newMsg('system', 'hidden'),
    newMsg('player', 'The lamp gutters.', { inputMode: 'story' })
  );
  const blocks = sessionToBlocks(p, s);
  assert.deepEqual(blocks.map((b) => blockText(b)), ['The door bangs.', 'Kit: Hello?\n\nMaren Holt: Shut it.', 'The lamp gutters.']);
  assert.ok(blocks.every((b) => b.kind === 'prose' && b.id));
});

function scene(p, maren, tom, pub) {
  const later = newVNLine('narrate', { text: 'Later.' });
  return newVNScene({
    lines: [
      newVNLine('bg', { locationId: pub.id }),
      newVNLine('music', { text: 'Rain on the roof' }),
      newVNLine('enter', { charId: maren.id, position: 'left' }),
      newVNLine('say', { charId: maren.id, text: 'Hello.', expression: 'happy' }),
      newVNLine('narrate', { text: 'The fire pops.' }),
      newVNLine('enter', { charId: tom.id, position: 'right' }),
      newVNLine('say', { charId: tom.id, text: 'Evening.' }),
      newVNLine('choice', { options: [{ text: 'Stay' }, { text: 'Go', next: later.id }] }),
      newVNLine('bg', { visual: 'a dark street' }),
      later
    ]
  });
}

test('settle, step and skipAhead walk past stage cues and stop at choices', () => {
  const { p, maren, tom, pub } = world();
  const sc = scene(p, maren, tom, pub);
  const cues = settle(sc);
  assert.equal(sc.cursor, 3, 'rests on the first say');
  assert.deepEqual(cues.map((c) => c.type), ['bg', 'music', 'enter']);
  assert.ok(isTextLine(sc.lines[sc.cursor]));
  assert.equal(step(sc).moved, true);
  assert.equal(sc.cursor, 4);
  const sk = skipAhead(sc);
  assert.equal(sc.cursor, 7);
  assert.ok(openChoice(sc));
  assert.ok(sk.skipped >= 2);
  assert.equal(step(sc).moved, false, 'an open choice blocks');
  choose(sc, 0);
  assert.ok(!openChoice(sc));
  step(sc);
  assert.equal(sc.cursor, 9, 'past the bg cue to the narration');
  assert.equal(step(sc).moved, false, 'end');
  const empty = newVNScene();
  assert.deepEqual(settle(empty), []);
});

test('backlog lists shown text lines with names', () => {
  const { p, maren, tom, pub } = world();
  const sc = scene(p, maren, tom, pub);
  sc.cursor = 7;
  const b = backlogEntries(p, sc);
  assert.deepEqual(b.map((x) => x.index), [3, 4, 6, 7]);
  assert.equal(b[0].name, 'Maren Holt');
  assert.match(b[3].text, /^Choice: Stay \/ Go/);
});

test('ambienceForCue maps sound words to ambience ids', () => {
  assert.equal(ambienceForCue('Rain on the roof'), 'rain');
  assert.equal(ambienceForCue('A crackling fire'), 'embers');
  assert.equal(ambienceForCue('snow'), 'snow');
  assert.equal(ambienceForCue('a violin'), null);
  assert.equal(ambienceForCue(''), null);
});

test('backgroundItems and spriteItems list what needs a picture', () => {
  const { p, maren, tom, pub } = world();
  const sc = scene(p, maren, tom, pub);
  const bgs = backgroundItems(p, sc);
  assert.equal(bgs.length, 2);
  assert.equal(bgs[0].locationId, pub.id);
  assert.equal(bgs[1].name, 'a dark street');
  const sprites = spriteItems(p, sc);
  const m = sprites.filter((s) => s.charId === maren.id).map((s) => s.expression).sort();
  assert.deepEqual(m, ['happy', 'neutral']);
  assert.equal(sprites.find((s) => s.charId === maren.id && s.expression === 'neutral').assetId, 'ast_n');
  assert.equal(spriteFor(maren, 'happy'), 'ast_n', 'falls back to neutral');
  assert.equal(spriteFor(tom, 'sad'), 'ast_tom', 'falls back to the portrait');
  assert.equal(spriteFor(null), null);
});

test('duplicateScene, moveLine, deleteLine, autoDelay', () => {
  const { p, maren, tom, pub } = world();
  const sc = scene(p, maren, tom, pub);
  const copy = duplicateScene(sc);
  assert.notEqual(copy.id, sc.id);
  assert.equal(copy.lines.length, sc.lines.length);
  assert.ok(copy.lines.every((l, i) => l.id !== sc.lines[i].id));
  assert.equal(copy.lines[7].options[1].next, copy.lines[9].id, 'choice links follow the copy');
  sc.cursor = 3;
  const cur = sc.lines[3];
  assert.ok(moveLine(sc, 4, 0));
  assert.equal(sc.lines[sc.cursor], cur);
  assert.ok(!moveLine(sc, 0, 99));
  const target = sc.lines.find((l) => l.text === 'Later.');
  assert.ok(deleteLine(sc, sc.lines.indexOf(target)));
  assert.ok(sc.lines.every((l) => l.options.every((o) => o.next !== target.id)));
  assert.ok(autoDelay({ text: 'x'.repeat(100) }, 2) < autoDelay({ text: 'x'.repeat(100) }, 1));
});

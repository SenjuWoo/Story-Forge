// Visual novel engine: stage replay (implied enters, exits, positions), segment normalisation from
// messy model output, cursor and choices, scenes from chapters and sessions.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  stageAt, advance, choose, generateSegment, normalizeSegment, sceneFromChapter, sceneFromSession, sceneWithCharacter, normExpression, normPosition, VNError
} from '../app/js/core/vn.js';
import { newVNScene, newVNLine, newSession, newMsg } from '../app/js/core/schema.js';
import { starterProject, fakeCtx } from './fixtures/world-project.js';

const MAREN = 'chr-maren-holt';
const TOBIAS = 'chr-tobias-renn';
const INES = 'chr-ines-okafor';
const EDDA = 'chr-edda-vane';
const PUB = 'loc-the-gull-lantern';

const project = () => starterProject('saltmarsh-lane');

function scene(lines) {
  return newVNScene({ lines: lines.map(([type, p]) => newVNLine(type, p)) });
}

test('sceneWithCharacter starts a scene with that character on stage (0.4.9)', () => {
  const p = project();
  const maren = p.codex.find((e) => e.id === MAREN);
  const s = sceneWithCharacter(p, maren);
  assert.equal(s.title, maren.name);
  assert.equal(s.lines.length, 1);
  assert.equal(s.lines[0].type, 'enter');
  assert.equal(s.lines[0].charId, MAREN);
  assert.equal(s.lines[0].name, maren.name);
  assert.equal(s.cursor, 0);
  const st = stageAt(p, s, 0);
  assert.ok(st.cast.some((c) => c.charId === MAREN), 'she is on stage from the first frame');
  const empty = sceneWithCharacter(p, null);
  assert.equal(empty.title, 'Scene');
  assert.equal(empty.lines[0].charId, null);
});

test('stageAt replays bg, enters, exits and says up to the cursor', () => {
  const p = project();
  p.codex.find((e) => e.id === MAREN).fields.expressions = { neutral: 'ast_n', happy: 'ast_h' };
  const s = scene([
    ['bg', { locationId: PUB }],
    ['enter', { charId: MAREN, position: 'left', expression: 'happy' }],
    ['say', { charId: TOBIAS, text: 'Evening.' }], // implied enter
    ['narrate', { text: 'The fire spits.' }],
    ['exit', { charId: MAREN }],
    ['say', { charId: TOBIAS, text: 'She left.', expression: 'sad' }],
    ['choice', { options: [{ text: 'Follow her' }, { text: 'Stay' }] }]
  ]);
  const st0 = stageAt(p, s, 0);
  assert.equal(st0.bg.locationId, PUB);
  assert.match(st0.bg.visual, /pub interior/);
  assert.deepEqual(st0.cast, []);
  const st2 = stageAt(p, s, 2);
  assert.equal(st2.cast.length, 2);
  const maren = st2.cast.find((c) => c.charId === MAREN);
  const tob = st2.cast.find((c) => c.charId === TOBIAS);
  assert.equal(maren.position, 'left');
  assert.equal(maren.assetId, 'ast_h');
  assert.equal(maren.name, 'Maren Holt');
  assert.ok(tob.speaking && !maren.speaking);
  assert.ok(['center', 'right'].includes(tob.position));
  const st5 = stageAt(p, s, 5);
  assert.deepEqual(st5.cast.map((c) => c.charId), [TOBIAS]);
  assert.equal(st5.cast[0].expression, 'sad');
  const st6 = stageAt(p, s, 6);
  assert.ok(st6.isChoice && st6.atEnd);
  assert.equal(stageAt(p, s).line.type, 'bg', 'defaults to scene.cursor');
});

test('stageAt is total on odd data', () => {
  const p = project();
  assert.doesNotThrow(() => stageAt(p, {}, 3));
  assert.doesNotThrow(() => stageAt(null, null, 'x'));
  const odd = { lines: [null, 5, { type: 'enter' }, { type: 'say', name: 'Ghost', text: 'Boo' }, { type: 'enter', name: 'Ghost', position: 'nowhere' }, { type: 'exit', name: 'nobody' }, { type: 'bg' }], cursor: 99 };
  const st = stageAt(p, odd, 99);
  assert.equal(st.cast.length, 1);
  assert.equal(st.cast[0].name, 'Ghost');
  assert.equal(st.cast[0].position, 'center');
  assert.ok(st.atEnd);
  const empty = stageAt(p, { lines: [] }, 0);
  assert.equal(empty.line, null);
  assert.ok(empty.atEnd);
});

test('positions are de-duplicated across left, center and right', () => {
  const p = project();
  const s = scene([
    ['enter', { charId: MAREN, position: 'left' }],
    ['enter', { charId: TOBIAS, position: 'left' }],
    ['enter', { charId: INES, position: 'LEFT' }]
  ]);
  const pos = stageAt(p, s, 2).cast.map((c) => c.position).sort();
  assert.deepEqual(pos, ['center', 'left', 'right']);
});

test('normalizeSegment turns messy model output into valid lines', () => {
  const p = project();
  const s = newVNScene();
  const raw = [
    { type: 'background', name: 'the gull and lantern pub' },
    { type: 'bg', name: 'The Old Mill', visual: 'ruined watermill, moss' },
    { type: 'enter', name: 'maren', position: 'centre', expression: 'grinning' },
    { type: 'narration', text: 'Rain hammers the glass.' },
    { type: 'say', name: 'Tobias Renn', expression: 'furious', text: '"Shut the door."' },
    { type: 'dialogue', speaker: 'Old Sailor', text: 'Aye.' },
    { type: 'say', name: 'Narrator', text: 'Nobody moves.' },
    { type: 'say', name: 'Ines', text: '' },
    { type: 'exit', name: 'Edda' },
    { type: 'choice', options: ['Ask about the light'] },
    { type: 'wiggle' },
    'A loose string line.',
    { type: 'say', name: 'Ines', expression: '???', text: 'Hello?' },
    { type: 'enter', name: 'Edda Vane', position: 'left' },
    { type: 'choice', options: ['Ask about the light', { text: 'Leave' }, '', 'Buy a round'] },
    { type: 'music', name: 'sea shanty' },
    { type: 'sfx', text: 'thunder' }
  ];
  const out = normalizeSegment(p, s, raw);
  const types = out.map((l) => l.type);
  assert.equal(types.filter((t) => t === 'choice').length, 1);
  assert.equal(types.at(-1), 'choice', 'exactly one choice, at the end');
  assert.deepEqual(out.at(-1).options.map((o) => o.text), ['Ask about the light', 'Leave', 'Buy a round']);
  assert.equal(out[0].locationId, PUB);
  assert.equal(out[1].locationId, null);
  assert.equal(out[1].visual, 'ruined watermill, moss');
  const enterMaren = out.find((l) => l.type === 'enter' && l.charId === MAREN);
  assert.equal(enterMaren.position, 'center');
  assert.equal(enterMaren.expression, 'smug', 'grin -> smug');
  const tobSay = out.findIndex((l) => l.type === 'say' && l.charId === TOBIAS);
  assert.equal(out[tobSay - 1].type, 'enter', 'implied enter inserted before the line');
  assert.equal(out[tobSay - 1].charId, TOBIAS);
  assert.equal(out[tobSay].text, 'Shut the door.');
  assert.equal(out[tobSay].expression, 'angry');
  const sailor = out.find((l) => l.type === 'say' && l.name === 'Old Sailor');
  assert.equal(sailor.charId, null, 'unknown names stay free text');
  assert.ok(out.some((l) => l.type === 'narrate' && l.text === 'Nobody moves.'));
  assert.ok(out.some((l) => l.type === 'narrate' && l.text === 'A loose string line.'));
  assert.ok(!out.some((l) => l.type === 'exit' && l.charId === EDDA), 'exit of someone not on stage dropped');
  const inesSay = out.find((l) => l.type === 'say' && l.charId === INES);
  assert.equal(inesSay.expression, 'neutral', 'unknown expression -> neutral');
  // Four characters: stage holds three, so the least recent speaker steps off first.
  const exitAt = out.findIndex((l) => l.type === 'exit');
  assert.ok(exitAt > 0 && out[exitAt + 1].type === 'enter' && out[exitAt + 1].charId === EDDA, 'someone steps off for Edda');
  assert.equal(out[exitAt].charId, MAREN, 'Maren never spoke, so she leaves first');
  const stage = stageAt(p, { lines: out }, out.length - 1);
  assert.ok(stage.cast.filter((c) => c.charId).length <= 3);
  const positions = stage.cast.map((c) => c.position);
  assert.equal(new Set(positions).size, positions.length);
  assert.ok(out.some((l) => l.type === 'music' && l.text === 'sea shanty'));
  for (const l of out) assert.ok(l.id && l.type);
});

test('no options -> no choice; existing stage seeds the normaliser', () => {
  const p = project();
  const s = scene([['enter', { charId: MAREN, position: 'center' }]]);
  const out = normalizeSegment(p, s, { lines: [{ type: 'say', name: 'Maren', text: 'Hm.' }, { type: 'choice', options: [] }] });
  assert.deepEqual(out.map((l) => l.type), ['say'], 'Maren is already on stage: no second enter');
  const out2 = normalizeSegment(p, s, [{ type: 'enter', name: 'Tobias', position: 'center' }]);
  assert.notEqual(out2[0].position, 'center', 'taken slot -> free slot');
});

test('generateSegment calls vn.script with the right vars and appends lines', async () => {
  const p = project();
  const s = newVNScene();
  const ctx = fakeCtx({ 'vn.script': [{ type: 'bg', name: 'The Harbour' }, { type: 'say', name: 'Tobias', text: 'Glass is dropping.' }, { type: 'choice', options: ['Go out', 'Stay in'] }] });
  const added = await generateSegment(ctx, p, s, { direction: 'tense', sourceText: 'The fog came in at four.', lines: 10 });
  assert.equal(s.lines.length, added.length);
  assert.equal(added.length, 4);
  const { vars } = ctx.calls[0].opts;
  assert.equal(ctx.calls[0].taskId, 'vn.script');
  assert.match(vars.source, /fog came in at four/);
  assert.equal(vars.direction, 'Direction: tense');
  assert.match(vars.castNames, /Maren Holt/);
  assert.match(vars.placeNames, /The Harbour/);
  assert.match(vars.expressions, /neutral, happy/);
  assert.equal(vars.lines, 10);
  // Move to the choice, choose, then continue with the choice text.
  while (advance(s)) { /* step to the end */ }
  assert.equal(stageAt(p, s).isChoice, true);
  assert.equal(advance(s), null, 'an unanswered choice blocks advance');
  const text = choose(s, 1);
  assert.equal(text, 'Stay in');
  assert.equal(s.lines.at(-1).text, 'Stay in');
  assert.equal(s.lines.at(-1).chosen, 1);
  const ctx2 = fakeCtx({ 'vn.script': [{ type: 'narrate', text: 'You stay.' }] });
  await generateSegment(ctx2, p, s, { choiceText: text });
  assert.match(ctx2.calls[0].opts.vars.source, /The reader chose: "Stay in"/);
  assert.match(ctx2.calls[0].opts.vars.source, /Tobias Renn: Glass is dropping/);
  assert.equal(advance(s).text, 'You stay.');
  assert.throws(() => choose(s, 0), (e) => e instanceof VNError && e.code === 'bad_choice');
  await assert.rejects(generateSegment(fakeCtx({ 'vn.script': [] }), p, s), (e) => e.code === 'empty');
});

test('sceneFromChapter and sceneFromSession build an active scene from text', async () => {
  const p = project();
  const ctx = fakeCtx({ 'vn.script': [{ type: 'narrate', text: 'Fog.' }] });
  const sc = await sceneFromChapter(ctx, p, 'chp-1');
  assert.deepEqual(sc.sourceLink, { type: 'chapter', id: 'chp-1' });
  assert.equal(p.vn.activeSceneId, sc.id);
  assert.match(ctx.calls[0].opts.vars.source, /Gull & Lantern/);
  const ses = newSession({ playerId: INES, messages: [newMsg('narrator', 'The pub is quiet.'), newMsg('player', 'I order a drink.'), newMsg('character', 'Coming up.', { charId: MAREN })] });
  p.play.sessions.push(ses);
  const sc2 = await sceneFromSession(ctx, p, ses.id);
  assert.equal(p.vn.scenes.length, 2);
  assert.match(ctx.calls[1].opts.vars.source, /Ines Okafor: I order a drink\./);
  assert.match(ctx.calls[1].opts.vars.source, /Maren Holt: Coming up\./);
  assert.equal(sc2.sourceLink.type, 'session');
  await assert.rejects(sceneFromChapter(ctx, p, 'nope'), (e) => e.code === 'not_found');
  const failing = fakeCtx({ 'vn.script': new Error('down') });
  await assert.rejects(sceneFromChapter(failing, p, 'chp-1'));
  assert.equal(p.vn.scenes.length, 2, 'a failed generation adds no scene');
});

test('expression and position normalisers', () => {
  assert.equal(normExpression('Happy'), 'happy');
  assert.equal(normExpression('blushing deeply'), 'flustered');
  assert.equal(normExpression(''), 'neutral');
  assert.equal(normExpression('', { keepEmpty: true }), '');
  assert.equal(normPosition('Centre'), 'center');
  assert.equal(normPosition('far right'), 'right');
  assert.equal(normPosition('up'), '');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PlayError, pickSpeakers, startSession, playTurn, continueScene, regenerateReply, suggestActions, sceneCast, playerName, formatInput
} from '../app/js/core/play.js';
import { newProject, newEntry, newSession, newMsg, msgText } from '../app/js/core/schema.js';
import { sayBubbleText } from '../app/js/core/prompt-render.js';
import { LLMError } from '../app/js/core/llm.js';
import { scriptedContext, byTask, lastMessage } from './fixtures/engine-helpers.js';

function cast() {
  const p = newProject({ title: 'Harbour' });
  const maren = newEntry('character', { name: 'Maren Holt', summary: 'The keeper.', fields: { firstMessage: 'Evening, {{user}}. {{char}} pours you a drink.', scenario: 'At the bar.' } });
  const ines = newEntry('character', { name: 'Ines Duarte', summary: 'The visitor.' });
  const tom = newEntry('character', { name: 'Tom Reyes', summary: 'The fisherman.' });
  const pub = newEntry('location', { name: 'The Anchor', summary: 'A crooked pub.' });
  p.codex.push(maren, ines, tom, pub);
  return { p, maren, ines, tom, pub };
}

const allText = (req) => req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');

test('formatInput and playerName', () => {
  assert.equal(formatInput('I open the door', 'do', 'Ines'), 'Ines open the door');
  assert.equal(formatInput('Open the door', 'do', 'Ines'), 'Ines open the door');
  assert.equal(formatInput('Ines waves', 'do', 'Ines'), 'Ines waves', 'already starts with the name');
  assert.equal(formatInput('"Hello there"', 'say', 'Ines'), 'Ines says: "Hello there"');
  assert.equal(formatInput('"Hello there"', 'say', 'Ines', 'woojuice'), 'Ines says: Hello there', 'lock presets: plain bare dialogue (0.4.10)');
  assert.equal(formatInput('open the door', 'do', 'Ines', 'woojuice'), '*Ines open the door*', 'lock presets: asterisked actions');
  assert.equal(formatInput('open the door', 'do', 'Ines', 'generic'), 'Ines open the door');
  assert.equal(sayBubbleText('sup', 'woojuice'), 'sup', 'bubble display follows the WooJuice lock: bare (0.4.12)');
  assert.equal(sayBubbleText('"sup"', 'woojuice'), 'sup', 'typed outer quotes are stripped either way');
  assert.equal(sayBubbleText('sup', 'generic'), '“sup”', 'generic presets keep quoted display');
  assert.equal(sayBubbleText('sup'), '“sup”');
  assert.equal(formatInput('The bell rings.', 'story', 'Ines'), 'The bell rings.');
  assert.equal(formatInput('  ', 'do', 'Ines'), '');
  const { p, ines } = cast();
  assert.equal(playerName(p, newSession({ playerId: ines.id })), 'Ines Duarte');
  assert.equal(playerName(p, newSession({ persona: { name: 'Kit' } })), 'Kit');
  assert.equal(playerName(p, newSession()), 'You');
  assert.equal(playerName(p, null), 'the reader');
});

test('pickSpeakers: named first, then the last speaker, then the first cast member; never the player', () => {
  const { p, maren, ines, tom } = cast();
  const s = newSession({ castIds: [maren.id, tom.id], playerId: ines.id });
  assert.deepEqual(pickSpeakers(p, s, 'I ask Tom about the boat').map((e) => e.id), [tom.id]);
  assert.deepEqual(pickSpeakers(p, s, 'Ines looks around').map((e) => e.id), [maren.id], 'the player is never picked');
  s.messages.push(newMsg('character', 'Aye.', { charId: tom.id }));
  assert.deepEqual(pickSpeakers(p, s, 'nothing named').map((e) => e.id), [tom.id]);
  assert.deepEqual(pickSpeakers(p, s, 'Maren and Tom argue').map((e) => e.name), ['Maren Holt', 'Tom Reyes']);
  assert.deepEqual(pickSpeakers(p, newSession(), 'hello'), []);
});

test('startSession: chat first message verbatim; adventure opens with play.open', async () => {
  const { p, maren, pub } = cast();
  const { ctx, requests } = scriptedContext(['The Anchor creaked in the wind. Tom looked up.', new LLMError('server', 'down')]);
  const chat = await startSession(ctx, p, { mode: 'chat', castIds: [maren.id], persona: { name: 'Kit' } });
  assert.equal(requests.length, 0, 'no model call for a first message');
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].role, 'character');
  assert.equal(chat.messages[0].charId, maren.id);
  assert.equal(msgText(chat.messages[0]), 'Evening, Kit. Maren Holt pours you a drink.');
  assert.equal(chat.title, 'Maren Holt');
  const adv = await startSession(ctx, p, { mode: 'adventure', locationId: pub.id, scenario: 'A storm is coming.' });
  assert.equal(p.play.activeSessionId, adv.id);
  assert.equal(p.play.sessions.length, 2);
  assert.equal(requests[0].meta.task, 'play.open');
  assert.ok(lastMessage(requests[0]).content.includes('A storm is coming. The scene is set at The Anchor: A crooked pub.'));
  assert.equal(adv.messages[0].role, 'narrator');
  assert.equal(adv.castIds.length, 3, 'default cast: first three characters');
  await assert.rejects(startSession(ctx, p, { mode: 'adventure' }), (e) => e.code === 'server' && e.session && e.session.messages.length === 0);
});

test('playTurn: raw input stored, history excludes it, chat reply is the character with its label stripped', async () => {
  const { p, maren, ines } = cast();
  const s = newSession({ mode: 'chat', castIds: [maren.id], playerId: ines.id });
  s.messages.push(newMsg('character', 'Evening.', { charId: maren.id }));
  p.play.sessions.push(s);
  const { ctx, requests } = scriptedContext(byTask({ 'play.turn': '**Maren Holt:** "Ledger? Never heard of it."' }));
  const res = await playTurn(ctx, p, s, { input: 'Where is the ledger?', inputMode: 'say' });
  await res.summary;
  const req = requests[0];
  assert.equal(req.meta.task, 'play.turn');
  assert.ok(lastMessage(req).content.includes('Ines Duarte says: Where is the ledger?'), 'WooJuice chat profile: speech is bare plain text (0.4.10)');
  assert.ok(lastMessage(req).content.includes('Maren Holt is the one most likely to respond'));
  assert.equal(allText(req).split('Where is the ledger?').length - 1, 1, 'the new input appears exactly once (not also as history)');
  assert.equal(res.player.role, 'player');
  assert.equal(msgText(res.player), 'Where is the ledger?', 'raw text stored');
  assert.equal(res.player.inputMode, 'say');
  assert.equal(res.player.charId, ines.id);
  assert.equal(res.reply.role, 'character');
  assert.equal(res.reply.charId, maren.id);
  assert.equal(msgText(res.reply), '"Ledger? Never heard of it."');
  assert.deepEqual(s.messages.map((m) => m.role), ['character', 'player', 'character']);
  await assert.rejects(playTurn(ctx, p, s, { input: '   ' }), (e) => e instanceof PlayError && e.code === 'empty_input');
});

test('playTurn failure removes the player message again', async () => {
  const { p, maren } = cast();
  const s = newSession({ castIds: [maren.id] });
  s.messages.push(newMsg('narrator', 'Fog.'));
  const { ctx } = scriptedContext([new LLMError('rate_limit', 'slow down')]);
  await assert.rejects(playTurn(ctx, p, s, { input: 'I wait' }), (e) => e.code === 'rate_limit');
  assert.equal(s.messages.length, 1);
});

test('regenerateReply versions the reply; a failure changes nothing; player messages are refused', async () => {
  const { p, maren } = cast();
  const s = newSession({ castIds: [maren.id] });
  const open = newMsg('narrator', 'Fog over the harbour.');
  const player = newMsg('player', 'I knock on the door', { inputMode: 'do' });
  const reply = newMsg('narrator', 'Nobody answers.');
  s.messages.push(open, player, reply);
  const { ctx, requests } = scriptedContext(['Maren opens it a crack.', new LLMError('network'), 'The fog lifts.']);
  const m = await regenerateReply(ctx, p, s, {});
  assert.equal(m, reply);
  assert.equal(reply.versions.length, 2);
  assert.equal(reply.active, 1);
  assert.equal(msgText(reply), 'Maren opens it a crack.');
  assert.equal(requests[0].meta.task, 'play.turn');
  assert.ok(lastMessage(requests[0]).content.includes('You knock on the door'));
  assert.ok(!allText(requests[0]).includes('Nobody answers.'), 'the old reply is not history');
  const before = JSON.stringify(reply);
  await assert.rejects(regenerateReply(ctx, p, s, { msgId: reply.id }), (e) => e.code === 'network');
  assert.equal(JSON.stringify(reply), before);
  await regenerateReply(ctx, p, s, { msgId: open.id });
  assert.equal(requests[2].meta.task, 'play.open');
  assert.equal(msgText(open), 'The fog lifts.');
  await assert.rejects(regenerateReply(ctx, p, s, { msgId: player.id }), (e) => e.code === 'bad_message');
  await assert.rejects(regenerateReply(ctx, p, s, { msgId: 'gone' }), (e) => e.code === 'not_found');
});

test('summary roll-up runs after a turn once history outgrows half the context', async () => {
  const { p, maren } = cast();
  const s = newSession({ castIds: [maren.id], persona: { name: 'Kit' } });
  for (let i = 0; i < 20; i++) {
    s.messages.push(newMsg('player', `I ask Maren question ${i} about the lighthouse, the ledger and the missing boat`, { inputMode: 'do' }));
    s.messages.push(newMsg('narrator', `Maren answers question ${i} with a long and winding story about storms, debts, the cannery and the fog.`));
  }
  const { ctx, requests } = scriptedContext(byTask({ 'play.turn': 'Maren sighs.', 'memory.summarize': 'Kit kept asking; Maren kept dodging.' }), { settings: { contextBudget: 1200 } });
  const res = await playTurn(ctx, p, s, { input: 'I ask one more question' });
  const sum = await res.summary;
  assert.equal(sum.updated, true);
  assert.equal(s.summary, 'Kit kept asking; Maren kept dodging.');
  assert.equal(s.summarizedUpTo, s.messages.length - 12);
  assert.deepEqual([...new Set(requests.map((r) => r.meta.task))], ['play.turn', 'memory.summarize'], 'the roll-up follows the turn');
  // a failing roll-up never rejects
  const { ctx: bad } = scriptedContext(byTask({ 'play.turn': 'Ok.', 'memory.summarize': new LLMError('server') }), { settings: { contextBudget: 600 } });
  for (let i = 0; i < 20; i++) s.messages.push(newMsg('narrator', `More filler number ${i} about the harbour and its many quiet troubles.`));
  const r2 = await playTurn(bad, p, s, { input: 'I listen' });
  const sum2 = await r2.summary;
  assert.equal(sum2.updated, false);
  assert.equal(sum2.error.code, 'server');
});

test('continueScene, suggestActions and sceneCast', async () => {
  const { p, maren, tom } = cast();
  const s = newSession({ mode: 'chat', castIds: [maren.id], persona: { name: 'Kit' } });
  s.messages.push(newMsg('character', 'Evening.', { charId: maren.id }), newMsg('player', 'I wave at Tom Reyes', { inputMode: 'do' }));
  const { ctx, requests } = scriptedContext(byTask({
    'play.continue': 'Maren Holt: She wipes the bar.',
    'play.suggest': ['Ask about the ledger', 'Order a drink', '', 'Leave']
  }));
  const m = await continueScene(ctx, p, s);
  assert.equal(m.role, 'character');
  assert.equal(m.charId, maren.id);
  assert.equal(msgText(m), 'She wipes the bar.');
  assert.equal(requests[0].meta.task, 'play.continue');
  const ideas = await suggestActions(ctx, p, s);
  assert.deepEqual(ideas, ['Ask about the ledger', 'Order a drink', 'Leave']);
  const sug = requests.find((r) => r.meta.task === 'play.suggest');
  assert.ok(allText(sug).includes('Kit wave at Tom Reyes'), 'transcript formats player lines');
  const present = sceneCast(p, s).map((e) => e.id);
  assert.ok(present.includes(maren.id) && present.includes(tom.id));
});

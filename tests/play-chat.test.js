// Chat and group chat (SPEC 6.20): speaker choice, group prompts, message actions, greetings,
// notes, commands, quick replies, expressions, place following, personas, 0.2.0 sessions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chooseSpeakers, directorPick, groupMembers, isGroupChat, talkativeness, setGroup, muteMember, NARRATOR_ID, stopStrings, trimToSpeaker,
  playTurn, continueScene, speakNow, autoReply, regenerateReply, continueMessage, writeForMe, startSession, addMember, removeMember,
  editMessage, swipeMessage, deleteMessage, deleteFrom, setHidden, branchSession, addCheckpoint, jumpToCheckpoint, duplicateSession,
  removeSession, chatsByMember, searchChats, reportFor, markStaleAfter, clearStale,
  noteOf, setNote, setCharNote, noteDue, notePlacement, spliceDepth,
  savePersona, lockPersona, lockedPersona, applyPersona, syncPersona, removePersona,
  parseCommand, commandSuggestions, runCommand, parseTime, quickRepliesFor, setQuickReplies, resolveQuickReply,
  scoreExpression, readExpression, chooseExpression, expressionAsset, followPlace, placeNamedIn, illustrateDue, setLive,
  fixMessage, rewriteMessage, checkContinuity, askOoc
} from '../app/js/core/play.js';
import { quickRepliesFromSillyTavern, mergeQuickReplies } from '../app/js/core/play-commands.js';
import { contextMeter, messageTime, keepReport } from '../app/js/core/play-actions.js';
import { newProject, newEntry, newSession, newMsg, msgText, migrateProject } from '../app/js/core/schema.js';
import { sessionHistory, buildProse } from '../app/js/core/prompt.js';
import { transcript } from '../app/js/core/memory.js';
import { createRng } from '../app/js/core/util.js';
import { LLMError } from '../app/js/core/llm.js';
import { scriptedContext, byTask, lastMessage } from './fixtures/engine-helpers.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const allText = (req) => req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');

function harbour() {
  const p = newProject({ title: 'Harbour' });
  const maren = newEntry('character', { id: 'ent_maren', name: 'Maren Holt', summary: 'The keeper.', fields: { firstMessage: 'Evening, {{user}}.', alternateGreetings: ['Back again, {{user}}?', ''], personality: 'Dry.' } });
  const tom = newEntry('character', { id: 'ent_tom', name: 'Tom Reyes', summary: 'The fisherman.', fields: { ext: { extensions: { talkativeness: '0.9' } } } });
  const ines = newEntry('character', { id: 'ent_ines', name: 'Ines Duarte', summary: 'The visitor.' });
  const pub = newEntry('location', { id: 'ent_pub', name: 'The Anchor', summary: 'A crooked pub.' });
  const pier = newEntry('location', { id: 'ent_pier', name: 'North Pier', summary: 'Wet planks.' });
  p.codex.push(maren, tom, ines, pub, pier);
  return { p, maren, tom, ines, pub, pier };
}

function group(p, extra = {}) {
  const s = newSession({ mode: 'chat', castIds: ['ent_maren', 'ent_tom', 'ent_ines'], persona: { name: 'Kit', description: '' }, ...extra });
  p.play.sessions.push(s);
  p.play.activeSessionId = s.id;
  return s;
}

// ---------- who speaks ----------

test('natural order: the addressed member answers; otherwise talkativeness; never the same one twice in a row', () => {
  const { p } = harbour();
  const s = group(p);
  assert.equal(isGroupChat(p, s), true);
  assert.equal(talkativeness(p, s, 'ent_tom'), 90, 'card talkativeness 0.9 -> 90');
  assert.equal(talkativeness(p, s, 'ent_maren'), 50);
  assert.deepEqual(chooseSpeakers(p, s, { input: 'Ines, what do you think?', fromPlayer: true, rng: createRng(1) }).map((m) => m.id), ['ent_ines']);
  assert.deepEqual(chooseSpeakers(p, s, { input: 'Tom and Maren, both of you', fromPlayer: true, rng: createRng(1) }).map((m) => m.id), ['ent_tom', 'ent_maren']);
  // distribution: talkativeness 90 / 10 / 0 over many seeded rolls (first speaker without the player)
  setGroup(s, { talk: { ent_maren: 10, ent_ines: 0 } });
  const counts = { ent_maren: 0, ent_tom: 0, ent_ines: 0 };
  const rng = createRng(42);
  for (let i = 0; i < 400; i++) for (const m of chooseSpeakers(p, s, { fromPlayer: true, rng })) counts[m.id]++;
  assert.ok(counts.ent_tom > 300, `Tom talks most (${counts.ent_tom})`);
  assert.ok(counts.ent_maren > 10 && counts.ent_maren < 120, `Maren sometimes (${counts.ent_maren})`);
  assert.equal(counts.ent_ines, 0, 'talkativeness 0 never rolls');
  // no double turn without the player
  s.messages.push(newMsg('character', 'Aye.', { charId: 'ent_tom' }));
  for (let i = 0; i < 50; i++) assert.notEqual(chooseSpeakers(p, s, { fromPlayer: false, rng })[0].id, 'ent_tom');
  setGroup(s, { selfReply: true, talk: { ent_maren: 0, ent_ines: 0, ent_tom: 100 } });
  assert.equal(chooseSpeakers(p, s, { fromPlayer: false, rng })[0].id, 'ent_tom', 'self-reply allows it');
});

test('in turn, random, mute, manual and the narrator member', () => {
  const { p } = harbour();
  const s = group(p, { group: { order: 'list' } });
  assert.deepEqual(chooseSpeakers(p, s, { fromPlayer: true }).map((m) => m.id), ['ent_maren', 'ent_tom', 'ent_ines']);
  s.messages.push(newMsg('character', 'x', { charId: 'ent_tom' }));
  assert.deepEqual(chooseSpeakers(p, s, { fromPlayer: false }).map((m) => m.id), ['ent_ines'], 'next after the last speaker');
  muteMember(s, 'ent_ines');
  assert.deepEqual(chooseSpeakers(p, s, { fromPlayer: true }).map((m) => m.id), ['ent_maren', 'ent_tom'], 'muted never answers by itself');
  setGroup(s, { order: 'random' });
  for (let i = 0; i < 30; i++) assert.equal(chooseSpeakers(p, s, { fromPlayer: false, rng: createRng(i) })[0].id, 'ent_maren', 'not muted, not the last speaker');
  setGroup(s, { order: 'manual' });
  assert.deepEqual(chooseSpeakers(p, s, { fromPlayer: true }), []);
  setGroup(s, { narrator: true, order: 'natural' });
  assert.ok(groupMembers(p, s).some((m) => m.id === NARRATOR_ID));
  assert.deepEqual(chooseSpeakers(p, s, { input: 'Narrator, describe the storm', fromPlayer: true }).map((m) => m.id), [NARRATOR_ID]);
  const solo = newSession({ mode: 'chat', castIds: ['ent_maren'] });
  assert.equal(isGroupChat(p, solo), false, 'one member is a one-to-one chat');
});

test('director: names the next speaker, can let the scene wait, falls back to natural order on failure', async () => {
  const { p } = harbour();
  const s = group(p, { group: { order: 'director' } });
  s.messages.push(newMsg('player', 'Hello all', { inputMode: 'say' }));
  const { ctx, requests } = scriptedContext(['Tom Reyes', 'PLAYER', new LLMError('server', 'down'), 'Nobody in particular']);
  assert.deepEqual((await directorPick(ctx, p, s, { fromPlayer: true })).speakers.map((m) => m.id), ['ent_tom']);
  assert.equal(requests[0].meta.task, 'play.director');
  assert.ok(lastMessage(requests[0]).content.includes('Maren Holt, Tom Reyes, Ines Duarte'));
  const wait = await directorPick(ctx, p, s, { fromPlayer: true });
  assert.equal(wait.wait, true);
  const failed = await directorPick(ctx, p, s, { fromPlayer: true, rng: createRng(3) });
  assert.equal(failed.fallback, true);
  assert.equal(failed.speakers.length, 1);
  assert.equal((await directorPick(ctx, p, s, { fromPlayer: true, rng: createRng(3) })).fallback, true, 'an answer naming nobody falls back');
});

// ---------- group prompts ----------

test('a group turn: each member answers as itself in its own message, the speaker leads, stops and trimming', async () => {
  const { p } = harbour();
  const s = group(p, { group: { order: 'list' } });
  s.messages.push(newMsg('character', 'Evening.', { charId: 'ent_maren' }));
  const replies = {
    'Maren Holt': 'Maren Holt: "Sit."\nTom Reyes: "I was sitting there."',
    'Tom Reyes': '**Tom Reyes:** "Fine, fine."',
    'Ines Duarte': 'Kit: "Thanks."\nInes watches.'
  };
  const { ctx, requests } = scriptedContext((req) => replies[req.meta.vars.speaker] || 'x');
  const order = [];
  const res = await playTurn(ctx, p, s, { input: 'Can I sit?', inputMode: 'say', onSpeaker: (m) => order.push(m.id) });
  await res.summary;
  assert.deepEqual(order, ['ent_maren', 'ent_tom', 'ent_ines']);
  assert.deepEqual(res.replies.map((m) => m.charId), ['ent_maren', 'ent_tom', 'ent_ines']);
  assert.equal(res.reply, res.replies[0]);
  assert.deepEqual(res.replies.map(msgText), ['"Sit."', '"Fine, fine."', 'Ines watches.'], 'labels stripped, another speaker\'s line cut');
  assert.deepEqual(requests.map((r) => r.meta.task), ['play.reply', 'play.reply', 'play.reply']);
  assert.ok(lastMessage(requests[0]).content.includes('Kit says: Can I sit?'), 'the first speaker gets the input (bare speech, WooJuice profile)');
  assert.equal(allText(requests[0]).split('Can I sit?').length - 1, 1, 'the input appears once');
  assert.ok(!lastMessage(requests[1]).content.includes('Kit acts'), 'later speakers read it from the history');
  assert.ok(allText(requests[1]).includes('Maren Holt: "Sit."'), 'and see the earlier replies');
  const stop = requests[1].params.stop;
  assert.ok(stop.includes('\nKit:') && stop.includes('\nMaren Holt:') && !stop.includes('\nTom Reyes:') && stop.length <= 4);
  assert.ok(requests.every((r) => r.messages[0].content.includes('### ')), 'sheets in the system message');
  // only the speaker's sheet
  assert.ok(requests[1].messages[0].content.includes('### Maren Holt'), 'everyone\'s sheet by default');
  setGroup(s, { sheets: 'speaker', order: 'natural' });
  const n = requests.length;
  await playTurn(ctx, p, s, { input: 'Tom, a word?' });
  assert.equal(requests.length, n + 1, 'the addressed member answers alone');
  const sys = requests[n].messages[0].content;
  assert.ok(sys.includes('### Tom Reyes') && !sys.includes('### Maren Holt') && !sys.includes('### Ines Duarte'), 'only the speaker\'s sheet');
});

test('a failed speaker does not lose the turn; a stop with no reply gives the input back', async () => {
  const { p } = harbour();
  const s = group(p, { group: { order: 'list' } });
  const { ctx } = scriptedContext((req) => { if (req.meta.vars.speaker === 'Tom Reyes') throw new LLMError('server', 'down'); return 'Fine.'; });
  const res = await playTurn(ctx, p, s, { input: 'Hello' });
  assert.equal(res.replies.length, 2);
  assert.deepEqual(res.failed.map((f) => f.name), ['Tom Reyes']);
  assert.equal(s.messages[0].role, 'player', 'the player message stays');
  const { ctx: stopper } = scriptedContext(() => { throw new LLMError('aborted', 'stopped'); });
  const before = s.messages.length;
  await assert.rejects(playTurn(stopper, p, s, { input: 'Again' }), (e) => e.code === 'aborted');
  assert.equal(s.messages.length, before, 'nothing came back: the player message is removed');
  // A stop AFTER a member already answered wipes the whole turn (0.4.9): no player message,
  // no partial replies, no lore progress — resending starts from the exact pre-turn state.
  s.loreState = { maren: { turns: 2 } };
  const { ctx: partial } = scriptedContext((req) => {
    if (req.meta.vars.speaker === 'Tom Reyes') { s.loreState = { mutated: true }; throw new LLMError('aborted', 'stopped'); }
    return 'First reply.';
  });
  const beforePartial = s.messages.length;
  await assert.rejects(playTurn(partial, p, s, { input: 'Both of you?' }), (e) => e.code === 'aborted');
  assert.equal(s.messages.length, beforePartial, 'the partial turn left nothing behind');
  assert.deepEqual(s.loreState, { maren: { turns: 2 } }, 'lore timers rolled back with the turn');
  // retry the one who failed
  const { ctx: ok } = scriptedContext(() => 'Back now.');
  const m = await speakNow(ok, p, s, { speakerId: 'ent_tom' });
  assert.equal(m.charId, 'ent_tom');
});

test('manual order waits; tapping a face makes that member speak; auto-play stops at the cap', async () => {
  const { p } = harbour();
  const s = group(p, { group: { order: 'manual' } });
  const { ctx, requests } = scriptedContext(() => 'Hm.');
  const res = await playTurn(ctx, p, s, { input: 'Anyone?' });
  assert.equal(res.replies.length, 0);
  assert.equal(res.waiting, true);
  assert.equal(requests.length, 0);
  const m = await speakNow(ctx, p, s, { speakerId: 'ent_ines' });
  assert.equal(m.charId, 'ent_ines');
  assert.ok(lastMessage(requests[0]).content.includes('Kit acts'), 'answers the unanswered line');
  setGroup(s, { order: 'natural', autoPlay: true, autoCap: 2 });
  const a1 = await autoReply(ctx, p, s, { rng: createRng(5) });
  assert.ok(a1);
  assert.equal(await autoReply(ctx, p, s, { rng: createRng(6) }), null, 'two replies since the player: the cap');
  setGroup(s, { autoPlay: false });
  const cont = await continueScene(ctx, p, s, { rng: createRng(2) });
  assert.ok(cont.charId);
});

test('members join and leave mid-chat; a newcomer may greet', () => {
  const { p } = harbour();
  const s = newSession({ mode: 'chat', castIds: ['ent_tom'], persona: { name: 'Kit' } });
  const hi = addMember(p, s, 'ent_maren', { greet: true });
  assert.deepEqual(s.castIds, ['ent_tom', 'ent_maren']);
  assert.equal(hi.versions.length, 2, 'greetings as swipes');
  assert.equal(msgText(hi), 'Evening, Kit.');
  assert.equal(removeMember(s, 'ent_tom'), true);
  assert.deepEqual(s.castIds, ['ent_maren']);
});

// ---------- greetings ----------

test('greetings are swipes; a group may have its own opening', async () => {
  const { p } = harbour();
  const { ctx, requests } = scriptedContext([]);
  const s = await startSession(ctx, p, { mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Kit' } });
  assert.equal(requests.length, 0);
  assert.deepEqual(s.messages[0].versions.map((v) => v.text), ['Evening, Kit.', 'Back again, Kit?']);
  const g = await startSession(ctx, p, { mode: 'chat', castIds: ['ent_tom', 'ent_maren'], persona: { name: 'Kit' } });
  assert.equal(g.messages[0].charId, 'ent_maren', 'the first member with a greeting greets');
  const own = await startSession(ctx, p, { mode: 'chat', castIds: ['ent_tom', 'ent_maren'], persona: { name: 'Kit' }, greeting: 'The door swings shut behind {{user}}.' });
  assert.equal(own.messages[0].role, 'narrator');
  assert.equal(msgText(own.messages[0]), 'The door swings shut behind Kit.');
  const tmp = await startSession(ctx, p, { mode: 'chat', castIds: ['ent_maren'], temporary: true });
  assert.ok(tmp.temp && !p.play.sessions.includes(tmp), 'a temporary chat is not saved');
});

// ---------- message actions ----------

test('edit keeps the earlier text as a version; swipe anywhere; delete one vs. this and after', () => {
  const s = newSession();
  const ids = [];
  for (let i = 0; i < 5; i++) { const m = newMsg(i % 2 ? 'player' : 'narrator', `m${i}`); s.messages.push(m); ids.push(m.id); }
  assert.equal(editMessage(s, ids[1], 'm1 edited'), true);
  assert.deepEqual(s.messages[1].versions.map((v) => v.text), ['m1', 'm1 edited']);
  assert.equal(s.messages[1].active, 1);
  assert.ok(s.messages.slice(2).every((m) => m.stale), 'later messages marked');
  clearStale(s);
  assert.equal(editMessage(s, ids[1], 'm1 edited'), false, 'same text: nothing');
  assert.equal(swipeMessage(s, ids[1], 'prev'), 0);
  assert.equal(msgText(s.messages[1]), 'm1');
  assert.ok(s.messages[2].stale);
  s.summarizedUpTo = 3;
  assert.equal(deleteMessage(s, ids[0]), true);
  assert.equal(s.messages.length, 4);
  assert.equal(s.summarizedUpTo, 2, 'a message before the fold moves it back');
  assert.equal(deleteFrom(s, ids[2]), 3);
  assert.equal(s.messages.length, 1);
  assert.equal(s.summarizedUpTo, 1);
});

test('hidden messages stay but never reach the model, the summary or the transcript', () => {
  const { p } = harbour();
  const s = group(p);
  s.messages.push(newMsg('character', 'Visible line.', { charId: 'ent_maren' }), newMsg('player', 'SECRET OOC', { inputMode: 'story' }), newMsg('character', 'Another.', { charId: 'ent_tom' }));
  setHidden(s, s.messages[1].id, true);
  assert.equal(s.messages.length, 3);
  assert.ok(!sessionHistory(p, s).some((t) => t.content.includes('SECRET')));
  assert.ok(!transcript(p, s).includes('SECRET'));
  const built = buildProse({ project: p, taskId: 'play.continue', session: s, vars: { speakers: '' } });
  assert.ok(!built.messages.some((m) => String(m.content).includes('SECRET')));
  setHidden(s, s.messages[1].id, false);
  assert.ok(sessionHistory(p, s).some((t) => t.content.includes('SECRET')));
});

test('regenerating a middle message keeps what follows and marks it; continue extends; reports are kept', async () => {
  const { p } = harbour();
  const s = newSession({ mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Kit' } });
  p.play.sessions.push(s);
  const a = newMsg('character', 'Evening.', { charId: 'ent_maren' });
  const q = newMsg('player', 'Ledger?', { inputMode: 'say' });
  const r1 = newMsg('character', 'No ledger.', { charId: 'ent_maren' });
  const q2 = newMsg('player', 'Liar.', { inputMode: 'say' });
  s.messages.push(a, q, r1, q2);
  const { ctx, requests } = scriptedContext(['Which ledger?', 'and she smiles, slowly.', 'I say hello.']);
  await regenerateReply(ctx, p, s, { msgId: r1.id });
  assert.equal(msgText(r1), 'Which ledger?');
  assert.equal(s.messages.length, 4);
  assert.ok(q2.stale);
  assert.ok(!allText(requests[0]).includes('Liar.'), 'history stops before the message');
  assert.ok(reportFor(r1.id) && reportFor(r1.id).taskId === 'play.turn', '"why this reply" report kept');
  await continueMessage(ctx, p, s, { msgId: r1.id });
  assert.equal(requests[1].meta.task, 'play.extend');
  assert.match(msgText(r1), /^Which ledger\? and she smiles, slowly\.$/);
  const draft = await writeForMe(ctx, p, s);
  assert.equal(draft, 'I say hello.');
  assert.equal(requests[2].meta.task, 'play.impersonate');
  assert.equal(s.messages.length, 4, 'write for me adds nothing to the chat');
});

test('branch and checkpoint: lineage, nothing destroyed, the fold handled', () => {
  const { p } = harbour();
  const s = group(p);
  for (let i = 0; i < 6; i++) s.messages.push(newMsg(i % 2 ? 'player' : 'character', `line ${i}`, { charId: i % 2 ? null : 'ent_maren' }));
  s.summary = 'Folded lines 0-3.';
  s.summarizedUpTo = 4;
  const b = branchSession(p, s, s.messages[1].id);
  assert.equal(b.parentId, s.id);
  assert.equal(b.branchMsgId, s.messages[1].id);
  assert.equal(b.messages.length, 2);
  assert.notEqual(b.messages[0].id, s.messages[0].id, 'copies have their own ids');
  assert.equal(b.summary, '', 'a cut before the fold drops the summary');
  assert.equal(b.summarizedUpTo, 0);
  assert.equal(s.messages.length, 6, 'the parent is unchanged');
  assert.equal(p.play.sessions.indexOf(b), p.play.sessions.indexOf(s) + 1);
  const cp = addCheckpoint(s, s.messages[4].id, 'Before the fight');
  const back = jumpToCheckpoint(p, s, cp.id);
  assert.equal(back.messages.length, 5);
  assert.equal(back.title.endsWith('Before the fight'), true);
  assert.equal(back.summary, 'Folded lines 0-3.', 'a cut after the fold keeps it');
  assert.equal(s.messages.length, 6);
  const listed = chatsByMember(p);
  const rows = listed[0].sessions;
  assert.equal(rows[0].session, s);
  assert.ok(rows.filter((r) => r.depth === 1).length === 2, 'branches listed under their parent');
  const copy = duplicateSession(p, s);
  assert.equal(copy.messages.length, 6);
  assert.equal(copy.checkpoints.length, 1);
  assert.ok(!copy.parentId);
  removeSession(p, s);
  assert.ok(!b.parentId, 'branches outlive their parent');
});

test('chats by member and search across chats', () => {
  const { p } = harbour();
  const a = group(p, { title: 'Night at the Anchor' });
  a.messages.push(newMsg('character', 'The lighthouse keeper owes me money.', { charId: 'ent_tom' }));
  const b = newSession({ mode: 'chat', castIds: ['ent_maren'], title: 'Alone with Maren', pinned: true });
  b.messages.push(newMsg('character', 'Quiet tonight.', { charId: 'ent_maren' }));
  p.play.sessions.push(b);
  const groups = chatsByMember(p);
  assert.equal(groups[0].label, 'Maren Holt', 'pinned group first');
  assert.equal(chatsByMember(p, { charId: 'ent_tom' }).length, 1);
  const hits = searchChats(p, 'lighthouse money');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].session, a);
  assert.match(hits[0].snippet, /lighthouse/);
  assert.equal(searchChats(p, 'alone')[0].session, b, 'titles match too');
});

// ---------- notes ----------

test('the note for a chat: placement, depth, interval, role, macros, and a character\'s own note', () => {
  const { p } = harbour();
  const s = group(p);
  assert.equal(noteOf(s).position, 'depth');
  setNote(s, { text: 'Rain all night. {{char}} is tired.', depth: 1, interval: 2, role: 'user' });
  assert.equal(noteDue(noteOf(s), 1), false);
  assert.equal(noteDue(noteOf(s), 2), true);
  const pl = notePlacement(p, s, { speakerId: 'ent_maren', turns: 2 });
  assert.deepEqual(pl.depth, [{ depth: 1, role: 'user', text: 'Rain all night. Maren Holt is tired.' }]);
  assert.equal(pl.vars.authorsNote, 'Rain all night. {{char}} is tired.');
  const hist = spliceDepth([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], pl.depth);
  assert.deepEqual(hist.map((t) => t.content), ['a', 'Rain all night. Maren Holt is tired.', 'b']);
  setNote(s, { position: 'instructions' });
  assert.equal(notePlacement(p, s, { turns: 4 }).extraSystem, 'Rain all night. {{char}} is tired.');
  setCharNote(p, 'ent_maren', { text: 'Maren never says the word ledger.', depth: 0 });
  const both = notePlacement(p, s, { speakerId: 'ent_maren', turns: 4 });
  assert.equal(both.vars.charAuthorsNote, 'Maren never says the word ledger.');
  assert.deepEqual(both.depth.map((d) => d.text), ['Maren never says the word ledger.']);
  setNote(s, { text: '', position: 'depth', depth: 4, interval: 1, role: 'system' });
  assert.equal(s.note, undefined, 'a cleared note leaves nothing behind');
});

test('the note reaches the prompt at its depth during a turn', async () => {
  const { p } = harbour();
  const s = newSession({ mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Kit' }, note: { text: 'NOTE-HERE', depth: 0, role: 'system' } });
  s.messages.push(newMsg('character', 'Evening.', { charId: 'ent_maren' }));
  const { ctx, requests } = scriptedContext(byTask({ 'play.turn': 'Hm.' }));
  await (await playTurn(ctx, p, s, { input: 'Hello' })).summary;
  const msgs = requests[0].messages;
  const at = msgs.findIndex((m) => m.content === 'NOTE-HERE');
  assert.ok(at > 0 && msgs[at].role === 'system', 'inserted as a system turn');
});

// ---------- commands and quick replies ----------

test('slash commands: parse, autocomplete, every handler, unknown sends nothing', () => {
  const { p } = harbour();
  const s = group(p);
  s.messages.push(newMsg('character', 'Evening.', { charId: 'ent_maren', versions: [{ text: 'Evening.' }, { text: 'Hi.' }], active: 0 }));
  assert.deepEqual(parseCommand('/as Tom Reyes hello'), { name: 'as', args: 'Tom Reyes hello' });
  assert.equal(parseCommand('hello'), null);
  assert.deepEqual(commandSuggestions('/ch').map((c) => c.name), ['check', 'checkpoint']);
  assert.equal(commandSuggestions('/as x').length, 0);
  const bad = runCommand(p, s, '/dance');
  assert.equal(bad.ok, false);
  assert.match(bad.message, /Unknown command \/dance/);
  assert.equal(s.messages.length, 1);
  assert.deepEqual(runCommand(p, s, '/continue').action, { type: 'continue' });
  assert.equal(runCommand(p, s, '/regenerate').action.type, 'regenerate');
  assert.equal(runCommand(p, s, '/swipe').ok, true);
  assert.equal(s.messages[0].active, 1);
  assert.equal(runCommand(p, s, '/swipe next').action.type, 'regenerate', 'past the last version writes a new one');
  const as = runCommand(p, s, '/as Tom Reyes Not a chance.');
  assert.equal(as.added.charId, 'ent_tom');
  assert.equal(msgText(as.added), 'Not a chance.');
  assert.equal(runCommand(p, s, '/as Tom Sure.').added.charId, 'ent_tom', 'first names work');
  assert.equal(runCommand(p, s, '/sys The lamp gutters.').added.role, 'narrator');
  runCommand(p, s, '/note Keep it tense.');
  assert.equal(noteOf(s).text, 'Keep it tense.');
  runCommand(p, s, '/hide 2');
  assert.deepEqual(s.messages.slice(-2).map((m) => !!m.hidden), [true, true]);
  runCommand(p, s, '/checkpoint Here');
  assert.equal(s.checkpoints[0].name, 'Here');
  const br = runCommand(p, s, '/branch');
  assert.equal(br.action.type, 'open');
  assert.equal(p.play.sessions.find((x) => x.id === br.action.sessionId).parentId, s.id);
  savePersona(p, { name: 'Wren', description: 'A courier.' });
  runCommand(p, s, '/persona Wren');
  assert.equal(s.persona.name, 'Wren');
  runCommand(p, s, '/persona Ines Duarte');
  assert.equal(s.playerId, 'ent_ines');
  assert.ok(!s.castIds.includes('ent_ines'));
  runCommand(p, s, '/member add Ines Duarte');
  assert.ok(!s.castIds.includes('ent_ines'), 'not the one you play');
  runCommand(p, s, '/member mute Tom');
  assert.ok(s.group.muted.includes('ent_tom'));
  runCommand(p, s, '/member unmute Tom');
  assert.ok(!s.group.muted.includes('ent_tom'));
  runCommand(p, s, '/member remove Tom Reyes');
  assert.ok(!s.castIds.includes('ent_tom'));
  runCommand(p, s, '/member add Tom Reyes');
  assert.ok(s.castIds.includes('ent_tom'));
  const go = runCommand(p, s, '/go North Pier');
  assert.equal(s.locationId, 'ent_pier');
  assert.equal(go.moved.to, 'ent_pier');
  assert.equal(runCommand(p, s, '/go Atlantis').ok, false);
  runCommand(p, s, '/time 21:30');
  assert.equal(s.time, '21:30');
  runCommand(p, s, '/time +2h');
  assert.equal(s.time, '23:30');
  assert.equal(parseTime('+1h30m', '23:00'), '00:30');
  assert.equal(parseTime('soon'), null);
  const roll = runCommand(p, s, '/roll 2d6', { rng: createRng(1) });
  assert.match(msgText(roll.added), /^Ines Duarte rolls 2d6: \d+\.$/);
  assert.equal(runCommand(p, s, '/roll banana').ok, false);
  assert.deepEqual(runCommand(p, s, '/imagine the storm over the pier').action, { type: 'imagine', text: 'the storm over the pier' });
  runCommand(p, s, '/outfit Maren nothing');
  assert.equal(s.outfits.ent_maren, 'none');
  runCommand(p, s, '/outfit Maren red evening dress');
  assert.equal(s.outfits.ent_maren, 'red evening dress', 'an outfit the look does not know is kept by name');
  runCommand(p, s, '/outfit Maren usual');
  assert.equal(s.outfits.ent_maren, undefined);
  runCommand(p, s, '/setvar mood stormy');
  assert.equal(s.vars.mood, 'stormy');
  assert.equal(runCommand(p, s, '/getvar mood').message, 'mood = stormy');
  assert.match(runCommand(p, s, '/help').message, /\/checkpoint <name>/);
});

test('quick replies: built-in sets per kind, the user\'s own set, macros filled', () => {
  const { p } = harbour();
  const chat = group(p);
  chat.messages.push(newMsg('character', 'Hi.', { charId: 'ent_tom' }));
  const list = quickRepliesFor(p, chat);
  assert.ok(list.some((q) => q.label === 'Continue'));
  const thinking = resolveQuickReply(p, chat, list.find((q) => q.id === 'qr_thinking'));
  assert.equal(thinking.label, 'What is Tom Reyes thinking?');
  assert.ok(thinking.text.includes('Tom Reyes'));
  assert.equal(resolveQuickReply(p, chat, list[0]).command, true);
  const adv = newSession({ mode: 'adventure' });
  assert.ok(quickRepliesFor(p, adv).some((q) => q.label === 'Search the place'));
  setQuickReplies(p, 'chat', [{ id: 'mine', label: 'Wave', text: 'I wave at {{char}}, {{random::grinning::scowling}}.', send: false, mode: 'do' }]);
  const own = resolveQuickReply(p, chat, quickRepliesFor(p, chat)[0], { rng: createRng(2) });
  assert.match(own.text, /^I wave at Tom Reyes, (grinning|scowling)\.$/);
  assert.equal(own.send, false);
  setQuickReplies(p, 'chat', null);
  assert.equal(p.play.quickReplies, undefined);
});

test('a SillyTavern Quick Reply set: plain lines and single commands come in, scripts and hidden ones are named', () => {
  const set = quickRepliesFromSillyTavern({ name: 'Moves', qrList: [
    { label: 'Lean in', title: 'Get closer', message: 'I lean in close to {{char}}.' },
    { label: 'Go on', message: '/continue' },
    { label: 'Secret', message: 'Nothing.', isHidden: true },
    { label: 'Piped', message: '/gen Describe | /sendas name={{char}} {{pipe}}' },
    { label: 'Two lines', message: '/continue\n/continue' },
    { label: 'Bg', message: '/bgcol' },
    { label: '', message: '' }
  ] });
  assert.equal(set.name, 'Moves');
  assert.deepEqual(set.items.map((q) => q.label), ['Lean in', 'Go on']);
  assert.equal(set.items[0].title, 'Get closer');
  assert.ok(set.items.every((q) => q.send === true && q.mode === 'do' && /^qr_st_/.test(q.id)));
  assert.deepEqual(set.skipped.map((x) => x.label), ['Secret', 'Piped', 'Two lines', 'Bg']);
  assert.match(set.skipped[1].reason, /script/);
  assert.match(set.skipped[3].reason, /\/bgcol is not/);
  // A set that only fills the box keeps send off; the same input gives the same ids.
  const fill = quickRepliesFromSillyTavern({ injectInput: true, qrList: [{ label: 'Lean in', message: 'I lean in close to {{char}}.' }] });
  assert.equal(fill.items[0].send, false);
  assert.equal(fill.items[0].id, set.items[0].id);
  assert.deepEqual(quickRepliesFromSillyTavern(null), { name: 'Quick replies', items: [], skipped: [] });
  // Merge: the same label and text never comes in twice; the input list is not changed.
  const base = [{ id: 'a', label: 'Wave', text: 'I wave.', send: true }];
  const once = mergeQuickReplies(base, set.items);
  assert.equal(once.added, 2);
  assert.equal(base.length, 1);
  const twice = mergeQuickReplies(once.list, set.items);
  assert.equal(twice.added, 0);
  assert.equal(twice.list.length, 3);
});

// ---------- alive ----------

test('expression scorer on sample lines, the model answer, the picture', async () => {
  assert.equal(scoreExpression('She laughs and grins at you. 😄').id, 'happy');
  assert.equal(scoreExpression('Tears roll down her cheeks. She sobs...').id, 'sad');
  assert.equal(scoreExpression('He slams the table and glares. "Get out!"').id, 'angry');
  assert.equal(scoreExpression('She blushes and stammers, looking away.').id, 'flustered');
  assert.equal(scoreExpression('A slow smirk. She winks. 😏').id, 'smug');
  assert.equal(scoreExpression('He trembles, terrified.').id, 'afraid');
  assert.equal(scoreExpression('She pants, breathless, lips parted. Ahhn~').id, 'heated');
  assert.equal(scoreExpression('She yawns, exhausted.').id, 'tired');
  assert.equal(scoreExpression('"What?!" She gasps.').id, 'surprised');
  assert.equal(scoreExpression('The ledger is on the shelf.').id, 'neutral');
  assert.equal(readExpression('Flustered.'), 'flustered');
  assert.equal(readExpression('no idea'), null);
  const { p } = harbour();
  const s = group(p);
  const m = newMsg('character', 'She smiles.', { charId: 'ent_maren' });
  const { ctx } = scriptedContext(['angry', new LLMError('server')]);
  assert.equal(await chooseExpression(ctx, p, s, m, { ask: true }), 'angry');
  assert.equal(await chooseExpression(ctx, p, s, m, { ask: true }), 'happy', 'a failed call falls back to the rule');
  assert.equal(await chooseExpression(null, p, s, m), 'happy');
  const e = newEntry('character', { name: 'X', imageAssetId: 'ast_p', fields: { expressions: { happy: 'ast_h' } } });
  assert.equal(expressionAsset(e, 'happy'), 'ast_h');
  assert.equal(expressionAsset(e, 'sad'), 'ast_p');
});

test('the scene follows a place named in the last turn, with undo; illustration cadence', () => {
  const { p } = harbour();
  const s = group(p, { locationId: 'ent_pub' });
  assert.equal(placeNamedIn(p, 'We walk out to the North Pier.', { exclude: 'ent_pub' }).id, 'ent_pier');
  assert.equal(placeNamedIn(p, 'Pier pressure', {}), null, 'whole names only');
  s.messages.push(newMsg('player', 'Let us go to the North Pier', { inputMode: 'say' }));
  const moved = followPlace(p, s);
  assert.deepEqual(moved, { from: 'ent_pub', to: 'ent_pier' });
  s.locationId = moved.from;
  setLive(s, { followPlace: false });
  assert.equal(followPlace(p, s), null);
  setLive(s, { autoIllustrate: 'every', illustrateEvery: 2 });
  s.messages.push(newMsg('character', 'a', { charId: 'ent_tom' }));
  assert.equal(illustrateDue(s), false);
  s.messages.push(newMsg('character', 'b', { charId: 'ent_tom' }));
  assert.equal(illustrateDue(s), true);
  setLive(s, { autoIllustrate: 'scene' });
  assert.equal(illustrateDue(s, { sceneChanged: true }), true);
  assert.equal(illustrateDue(s, { sceneChanged: false }), false);
});

test('a turn moves the scene when the reply names a place', async () => {
  const { p } = harbour();
  const s = newSession({ mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Kit' }, locationId: 'ent_pub' });
  const { ctx } = scriptedContext(byTask({ 'play.turn': 'Come, the North Pier is quieter.' }));
  const res = await playTurn(ctx, p, s, { input: 'Somewhere quieter?' });
  assert.deepEqual(res.moved, { from: 'ent_pub', to: 'ent_pier' });
  assert.equal(s.locationId, 'ent_pier');
});

// ---------- personas ----------

test('personas: saved, picked per chat, locked to a character, synced, removed', async () => {
  const { p } = harbour();
  const lore = newEntry('lore', { id: 'ent_scar', name: 'The scar', body: 'Wren has a burn scar on the left hand.' });
  p.codex.push(lore);
  const wren = savePersona(p, { name: 'Wren', description: 'A courier.', loreId: 'ent_scar' });
  const vex = savePersona(p, { name: 'Vex', description: 'A smuggler.' });
  lockPersona(p, 'ent_tom', vex.id);
  assert.equal(lockedPersona(p, ['ent_maren', 'ent_tom']).id, vex.id);
  const { ctx } = scriptedContext([]);
  const s = await startSession(ctx, p, { mode: 'chat', castIds: ['ent_tom', 'ent_maren'] });
  assert.equal(s.persona.name, 'Vex', 'the lock picks the persona');
  assert.equal(s.personaId, vex.id);
  applyPersona(p, s, wren.id);
  assert.match(s.persona.description, /burn scar/);
  savePersona(p, { id: wren.id, name: 'Wren Ash', description: 'A courier.' });
  syncPersona(p, s);
  assert.equal(s.persona.name, 'Wren Ash');
  removePersona(p, vex.id);
  assert.equal(p.play.personaLocks, undefined);
  assert.equal(lockedPersona(p, ['ent_tom']), null);
  assert.ok(JSON.parse(JSON.stringify(p)).play.personas.length === 1, 'personas travel with the project');
});

// ---------- 0.2.0 sessions ----------

test('a 0.2.0 session opens and plays unchanged', async () => {
  const { p } = harbour();
  const legacy = JSON.parse(fixture('play-0.2.0-session.json'));
  const before = JSON.stringify(legacy);
  const proj = migrateProject({ ...JSON.parse(JSON.stringify(p)), play: { sessions: [legacy], activeSessionId: legacy.id } });
  const s = proj.play.sessions[0];
  for (const k of ['group', 'note', 'live', 'checkpoints', 'personaId', 'parentId', 'temp', 'pinned']) assert.equal(s[k], undefined, `${k} stays absent`);
  assert.equal(JSON.stringify(legacy), before);
  assert.equal(msgText(s.messages[2]), "Tom: Who's asking?");
  assert.equal(isGroupChat(proj, s), true, 'two members: a group chat now');
  const { ctx, requests } = scriptedContext(() => 'Aye.');
  const res = await playTurn(ctx, proj, s, { input: 'Tom, sit down.', rng: createRng(1) });
  assert.equal(res.replies[0].charId, 'ent_tom', 'the addressed member answers');
  assert.equal(requests[0].meta.task, 'play.reply');
  assert.ok(stopStrings(proj, s, 'ent_tom').includes('\nWren:'));
  assert.equal(trimToSpeaker('Tom Reyes: Aye.\nWren: no', 'Tom Reyes', ['Wren']), 'Aye.');
});

test('WooJuice presets: chats on the chat stack and its format lock, voice calls on speech, adventures on the game master', async () => {
  const { p } = harbour();
  const chat = newSession({ mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Kit' } });
  p.play.sessions.push(chat);
  chat.messages.push(newMsg('player', 'Evening.', { inputMode: 'say' }));
  const a = buildProse({ project: p, taskId: 'play.reply', session: chat, castIds: ['ent_maren'], vars: { speaker: 'Maren Holt', others: '' } });
  assert.equal(a.report.stackId, 'chat');
  assert.ok(a.messages[0].content.includes("Write Maren Holt's next reply from Maren Holt's perspective only"), 'WooJuice main with {{char}} = the speaker');
  assert.ok(a.messages[0].content.includes('Content: unbound adult fiction'), 'the rating carries the NSFW craft');
  assert.ok(a.messages[0].content.includes('Kit'), 'the persona reaches the prompt');
  const tail = a.messages[a.messages.length - 1].content;
  assert.ok(tail.includes('FORMAT LOCK: apply to this reply only.') && tail.includes('Maren Holt ONLY perceives'), 'the format lock is post-history');
  assert.ok(!a.messages[0].content.includes('You are the author of an ongoing work'), 'one job: no prose author in a chat');
  // voice call
  assert.equal(runCommand(p, chat, '/call').ok, true);
  assert.equal(chat.call, true);
  const b = buildProse({ project: p, taskId: 'play.reply', session: chat, castIds: ['ent_maren'], vars: { speaker: 'Maren Holt', others: '' } });
  assert.equal(b.report.stackId, 'speech');
  assert.ok(b.messages[b.messages.length - 1].content.includes('spoken dialogue only'));
  runCommand(p, chat, '/call off');
  assert.equal(chat.call, false);
  // adventure, and a writing-only project stack does not leak into play
  p.settings.stackId = 'novelist';
  const adv = newSession({ mode: 'adventure', castIds: ['ent_tom'], persona: { name: 'Kit' } });
  const c = buildProse({ project: p, taskId: 'play.turn', session: adv, vars: { input: 'I look around', speakers: '' } });
  assert.equal(c.report.stackId, 'roleplay');
  assert.ok(c.messages[0].content.includes('wait until the reader explicitly does it'));
  const w = buildProse({ project: p, taskId: 'write.continue', vars: { direction: '', words: 200 } });
  assert.equal(w.report.stackId, 'novelist');
  assert.ok(w.messages[0].content.includes('Senses (every scene, when present)'), 'the Story preset in the writing author');
  const run = runCommand(p, adv, '/call');
  assert.equal(run.ok, false, 'a voice call is for chats');
});

test('chat tools: /fix and /rewrite add versions, /check answers without changing the chat, /ooc asks and resumes', async () => {
  const { p } = harbour();
  const s = newSession({ mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Kit' } });
  p.play.sessions.push(s);
  const q = newMsg('player', 'Ledger?', { inputMode: 'say' });
  const r = newMsg('character', '"No ledger," she says.', { charId: 'ent_maren' });
  s.messages.push(q, r);
  assert.deepEqual(runCommand(p, s, '/fix').action, { type: 'fix', msgId: r.id });
  assert.deepEqual(runCommand(p, s, '/rewrite').action, { type: 'rewrite', msgId: r.id });
  assert.deepEqual(runCommand(p, s, '/check').action, { type: 'check' });
  assert.deepEqual(runCommand(p, s, '/ooc are you ok?').action, { type: 'ooc', text: 'are you ok?' });
  assert.equal(runCommand(p, s, '/ooc').ok, false);
  const { ctx, requests } = scriptedContext(byTask({
    'play.fix': 'No ledger. *She shrugs.*',
    'play.rewrite': '*She leans on the bar, damp cloth over one shoulder.* No ledger, Kit.',
    'play.check': 'contradictions: none',
    'play.ooc': 'OOC: All good.\n\n*Maren wipes the bar.* Where were we?'
  }));
  await fixMessage(ctx, p, s, { msgId: r.id });
  assert.equal(msgText(r), 'No ledger. *She shrugs.*');
  assert.equal(r.versions.length, 2);
  assert.ok(allText(requests[0]).includes('FORMAT LOCK: apply to this reply only.'), 'the fix gets the chat\'s format lock');
  await rewriteMessage(ctx, p, s, { msgId: r.id });
  assert.equal(r.versions.length, 3);
  assert.ok(!allText(requests[1]).includes('damp cloth over one shoulder'));
  const report = await checkContinuity(ctx, p, s);
  assert.equal(report, 'contradictions: none');
  assert.equal(s.messages.length, 2, 'the check changes nothing');
  const reply = await askOoc(ctx, p, s, { question: 'are you ok?' });
  assert.equal(s.messages.length, 4);
  assert.equal(msgText(s.messages[2]), 'OOC: are you ok?');
  assert.match(msgText(reply), /^OOC: All good\./);
});

test('0.5.0 commands: unhide, del, addswipe, delswipe, comment, renamechat, tokens, impersonate, sendas', () => {
  const { p } = harbour();
  const s = group(p);
  s.messages.push(newMsg('player', 'Hello.'));
  s.messages.push(newMsg('character', 'Evening.', { charId: 'ent_maren' }));
  runCommand(p, s, '/hide 2');
  assert.equal(runCommand(p, s, '/unhide').ok, true);
  assert.deepEqual(s.messages.map((m) => !!m.hidden), [true, false], '/unhide shows the last hidden one');
  runCommand(p, s, '/unhide all');
  assert.ok(s.messages.every((m) => !m.hidden));
  const add = runCommand(p, s, '/addswipe Evening, stranger.');
  assert.equal(add.ok, true);
  const reply = s.messages[1];
  assert.equal(reply.versions.length, 2);
  assert.equal(msgText(reply), 'Evening, stranger.');
  runCommand(p, s, '/delswipe');
  assert.equal(reply.versions.length, 1);
  assert.equal(runCommand(p, s, '/delswipe').ok, false, 'the last version is always kept');
  const c = runCommand(p, s, '/comment Remember the knife.');
  assert.equal(c.added.hidden, true);
  assert.equal(sessionHistory(p, s).some((t) => /knife/.test(String(t.content))), false, 'the model never sees a comment');
  assert.equal(runCommand(p, s, '/unhide all').message, 'Nothing is hidden.', 'comments are not unhidden');
  runCommand(p, s, '/renamechat The Anchor at dusk');
  assert.equal(s.title, 'The Anchor at dusk');
  assert.match(runCommand(p, s, '/tokens').message, /About \d+ tokens in 2 messages/);
  assert.deepEqual(runCommand(p, s, '/impersonate').action, { type: 'impersonate' });
  assert.equal(runCommand(p, s, '/sendas Tom Aye.').added.charId, 'ent_tom');
  runCommand(p, s, '/del 2');
  assert.equal(s.messages.length, 2);
});

test('composer meter and message times', () => {
  const s = newSession({ mode: 'chat' });
  s.messages.push(newMsg('player', 'Hello.'), newMsg('character', 'Hi.', { charId: 'ent_tom' }));
  assert.deepEqual(contextMeter(s, ''), { input: 0, prompt: 0, budget: 0 });
  assert.equal(contextMeter(s, 'x'.repeat(36)).input, 10);
  keepReport(s.messages[1].id, { tokens: { total: 3420 }, budget: 8000 });
  assert.deepEqual(contextMeter(s, ''), { input: 0, prompt: 3420, budget: 8000 });
  assert.deepEqual(contextMeter(null, 'abc'), { input: 1, prompt: 0, budget: 0 });
  const now = new Date(2026, 11, 8, 18, 0);
  assert.equal(messageTime(new Date(2026, 11, 8, 9, 5).toISOString(), now), '09:05');
  assert.equal(messageTime(new Date(2026, 2, 3, 14, 32).toISOString(), now), 'Mar 3, 14:32');
  assert.equal(messageTime(new Date(2025, 11, 3, 14, 32).toISOString(), now), 'Dec 3 2025, 14:32');
  assert.equal(messageTime('', now), '');
  assert.equal(messageTime('not a time', now), '');
});


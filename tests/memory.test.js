import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenize, lexicalSimilarity, scoreMemories, addMemory, pruneMemories, summarizeChapter, updateSessionSummary, updateContinuity
} from '../app/js/core/memory.js';
import { newAgent, newProject, newChapter, newBlock, newSession, newMsg, newEntry } from '../app/js/core/schema.js';
import { sessionHistory } from '../app/js/core/prompt.js';
import { scriptedContext, byTask } from './fixtures/engine-helpers.js';

test('tokenize and lexical similarity', () => {
  assert.deepEqual(tokenize('The lighthouse was dark, and Maren\'s ledger was LOCKED.'), ['lighthouse', 'dark', 'maren', 'ledger', 'locked']);
  assert.ok(tokenize('Мара пришла').includes('мара'));
  assert.ok(Math.abs(lexicalSimilarity('lighthouse keeper', 'lighthouse keeper') - 1) < 1e-9);
  assert.equal(lexicalSimilarity('lighthouse', 'bakery'), 0);
  assert.equal(lexicalSimilarity('', 'x'), 0);
  const s = lexicalSimilarity('the dark lighthouse keeper', 'a keeper of bees');
  assert.ok(s > 0 && s < 1);
});

test('scoreMemories: normalised components, top-k, lastAccess updated', () => {
  const agent = newAgent('c1');
  const a = addMemory(agent, { t: 0, text: 'Saw a light on the point', importance: 9 });
  const b = addMemory(agent, { t: 600, text: 'Ate soup at the pub', importance: 2 });
  const c = addMemory(agent, { t: 1200, text: 'Talked about the weather', importance: 3 });
  const ranked = scoreMemories(agent.memories, { nowT: 1440, query: 'light on the point', top: 2 });
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].memory, a, 'importance + relevance beat recency');
  for (const r of ranked) {
    for (const k of ['recency', 'relevance']) assert.ok(r[k] >= 0 && r[k] <= 1, k);
    assert.ok(r.importance >= 1 && r.importance <= 10, 'raw importance');
    assert.ok(r.score >= 0 && r.score <= 3, 'score is the sum of three normalised components');
  }
  assert.equal(a.lastAccess, 1440);
  assert.ok([b, c].some((m) => m.lastAccess !== 1440), 'only the top get touched');
  assert.deepEqual(scoreMemories([], { nowT: 1 }), []);
});

test('addMemory clamps importance and counts toward reflection; pruneMemories keeps reflections longer', () => {
  const agent = newAgent('c1');
  assert.equal(addMemory(agent, { t: 1, text: 'x', importance: 40 }).importance, 10);
  assert.equal(addMemory(agent, { t: 2, text: 'y', importance: -3 }).importance, 1);
  assert.equal(agent.importanceSince, 11);
  addMemory(agent, { t: 3, kind: 'reflection', text: 'I am lonely', importance: 2, count: false });
  assert.equal(agent.importanceSince, 11, 'count: false keeps a reflection from triggering another');
  for (let i = 0; i < 6; i++) addMemory(agent, { t: 10 + i, text: `filler ${i}`, importance: 3 });
  const dropped = pruneMemories(agent, 4);
  assert.equal(dropped, 5);
  assert.equal(agent.memories.length, 4);
  assert.ok(agent.memories.some((m) => m.kind === 'reflection'), 'reflection survives');
  assert.ok(agent.memories.some((m) => m.importance === 10));
  assert.ok(!agent.memories.some((m) => m.importance === 1), 'least important goes first');
  const ts = agent.memories.map((m) => m.t);
  assert.deepEqual(ts, [...ts].sort((x, y) => x - y), 'order kept');
});

test('summarizeChapter sets summary and a missing title', async () => {
  const { ctx, requests } = scriptedContext([JSON.stringify({ title: 'Fog at Four', summary: 'Ines arrived and asked about the light.' })]);
  const p = newProject();
  const ch = newChapter({ title: 'Chapter 1' });
  ch.blocks.push(newBlock('prose', 'The fog came in at four.'), newBlock('note', 'secret note'));
  p.story.chapters.push(ch);
  const r = await summarizeChapter(ctx, p, ch);
  assert.deepEqual(r, { title: 'Fog at Four', summary: 'Ines arrived and asked about the light.' });
  assert.equal(ch.title, 'Fog at Four');
  assert.equal(ch.summary, 'Ines arrived and asked about the light.');
  assert.ok(requests[0].messages[1].content.includes('The fog came in at four.'));
  assert.ok(!requests[0].messages[1].content.includes('secret note'), 'notes are never sent');
  const named = newChapter({ title: 'My Title' });
  const { ctx: c2 } = scriptedContext([JSON.stringify({ title: 'Other', summary: 'S.' })]);
  await summarizeChapter(c2, p, named);
  assert.equal(named.title, 'My Title', 'a real title is kept');
});

test('updateSessionSummary rolls up when history exceeds half the context, and history then skips it', async () => {
  const { ctx, requests } = scriptedContext(byTask({ 'memory.summarize': 'Ines asked many questions; Maren dodged them.' }), { settings: { contextBudget: 1200 } });
  const p = newProject();
  const maren = newEntry('character', { name: 'Maren Holt' });
  p.codex.push(maren);
  const s = newSession({ persona: { name: 'Ines' }, castIds: [maren.id] });
  for (let i = 0; i < 30; i++) {
    s.messages.push(newMsg('player', `I ask question number ${i} about the lighthouse and its keeper`, { inputMode: 'do' }));
    s.messages.push(newMsg('narrator', `Maren answers question ${i} with a long, evasive story about the harbour, the cannery and the fog.`));
  }
  const res = await updateSessionSummary(ctx, p, s, { keepTurns: 12 });
  const calls = requests.length;
  assert.equal(res.updated, true);
  assert.equal(s.summarizedUpTo, 48);
  assert.equal(s.summary, 'Ines asked many questions; Maren dodged them.');
  assert.equal(sessionHistory(p, s).length, 12);
  const sent = requests.map((r) => r.messages[1].content).join('\n');
  assert.ok(sent.includes('Ines ask question number 0'), 'player lines formatted with the persona name');
  assert.ok(!sent.includes('question number 29'), 'the kept turns are not folded');
  assert.ok(sent.includes('EXISTING SUMMARY:\n(nothing yet)'));
  const again = await updateSessionSummary(ctx, p, s, { keepTurns: 12 });
  assert.equal(again.updated, false, 'nothing left to fold');
  const short = newSession();
  short.messages.push(newMsg('player', 'hi'), newMsg('narrator', 'hello'));
  assert.equal((await updateSessionSummary(ctx, p, short)).updated, false);
  assert.equal(requests.length, calls);
});

test('a long chat or chapter is folded whole: every message reaches the summary, in order', async () => {
  const folded = (reqs) => reqs.filter((r) => r.meta.task === 'memory.summarize').map((r) => r.messages[1].content);
  const mk = () => scriptedContext(byTask({
    'memory.summarize': (r, i) => `Summary number ${i}.`,
    'memory.chapter': { title: 'T', summary: 'S.' }
  }), { settings: { contextBudget: 4096 } });
  const p = newProject();
  const s = newSession();
  for (let i = 0; i < 400; i++) s.messages.push(newMsg('narrator', `Mark ${i}: the keeper walks the wall and counts the lamps, the boats and the bells before the tide turns again.`));
  const a = mk();
  const res = await updateSessionSummary(a.ctx, p, s, { keepTurns: 12 });
  const seen = folded(a.requests);
  assert.ok(seen.length > 1, 'more than one call can read');
  assert.deepEqual(seen.join('\n').match(/Mark \d+:/g), Array.from({ length: 388 }, (_, i) => `Mark ${i}:`));
  assert.ok(seen[1].includes('EXISTING SUMMARY:\nSummary number 0.'), 'each call builds on the one before');
  assert.equal(s.summarizedUpTo, 388);
  assert.equal(s.summary, res.summary);

  const ch = newChapter({ title: '' });
  for (let i = 0; i < 300; i++) ch.blocks.push(newBlock('prose', `Mark ${i}: the keeper walks the wall and counts the lamps, the boats and the bells before the tide turns.`));
  const b = mk();
  await summarizeChapter(b.ctx, p, ch);
  assert.deepEqual(b.requests.map((r) => r.messages[1].content).join('\n').match(/Mark \d+:/g), Array.from({ length: 300 }, (_, i) => `Mark ${i}:`));

  // A fold that dies half way leaves the chat as it was: nothing is marked as summarised.
  const t = newSession();
  t.messages.push(...s.messages.map((m) => newMsg('narrator', m.versions ? m.versions[0].text : 'x')));
  const c = scriptedContext((r, i) => { if (i) throw new Error('gone'); return 'Half.'; }, { settings: { contextBudget: 4096 } });
  await assert.rejects(updateSessionSummary(c.ctx, p, t, { keepTurns: 12 }));
  assert.equal(t.summary || '', '');
  assert.equal(Number(t.summarizedUpTo) || 0, 0);
});

test('updateContinuity writes the ledger to the target', async () => {
  const { ctx, requests } = scriptedContext(['TIME AND PLACE: pub, night\nPRESENT: Maren behind the bar']);
  const p = newProject();
  const ledger = await updateContinuity(ctx, p, p.memory, 'Maren poured a drink.');
  assert.equal(p.memory.continuity, ledger);
  assert.match(ledger, /^TIME AND PLACE/);
  assert.ok(requests[0].messages[1].content.includes('PREVIOUS LEDGER:\n(empty)'));
});

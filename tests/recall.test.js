import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recallTokens, chunkText, recallChunks, bm25Scores, cosine, recallQuery, selectRecall, keywordRecall, recallFor
} from '../app/js/core/recall.js';
import { buildProse } from '../app/js/core/prompt.js';
import { createContext, persistTurnState } from '../app/js/core/context.js';
import { embed, configureLLM, LLMError } from '../app/js/core/llm.js';
import { newProject, newEntry, newSession, newMsg, newChapter, newBlock, newAppSettings } from '../app/js/core/schema.js';
import { fakeFetch, jsonResponse } from './fixtures/http.js';

function chatProject() {
  const p = newProject();
  const s = newSession({ title: 'Night shift', summarizedUpTo: 4, summary: 'They met at the docks.' });
  s.messages.push(
    newMsg('player', 'I ask about the smuggler ledger hidden under the floorboards.'),
    newMsg('narrator', 'Maren says the ledger burned in the warehouse fire last winter.'),
    newMsg('player', 'I order a drink.'),
    newMsg('narrator', 'The ale is warm and flat.'),
    newMsg('player', 'Where is the ledger now?')
  );
  p.play.sessions.push(s);
  p.memory.documents = [
    { id: 'd1', name: 'Harbor notes', scope: 'project', text: 'The harbor master keeps a second ledger of every ship.' },
    { id: 'd2', name: 'Ann diary', scope: 'character', ownerId: 'ann', text: 'Ann hides the key in her boot.' },
    { id: 'd3', name: 'Other chat', scope: 'session', ownerId: 'nope', text: 'Unrelated ledger text.' }
  ];
  return { p, s };
}

test('tokens and chunks: CJK as pairs, paragraphs first, sentence cuts for long ones', () => {
  assert.deepEqual(recallTokens('灯台守'), ['灯台', '台守']);
  assert.ok(recallTokens('The Lighthouse keeper').includes('lighthouse'));
  const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const chunks = chunkText(`Short para.\n\n${long}`, { maxTokens: 60 });
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every((c) => c.length > 0));
});

test('chunks come from summarized messages, earlier chapters and documents in scope', () => {
  const { p, s } = chatProject();
  const chunks = recallChunks(p, s);
  const texts = chunks.map((c) => c.text).join('\n');
  assert.ok(texts.includes('smuggler ledger'), 'summarized messages');
  assert.ok(!texts.includes('Where is the ledger now?'), 'live messages stay out');
  assert.ok(texts.includes('harbor master'));
  assert.ok(!texts.includes('Ann hides'), 'character notes only while she is in the scene');
  assert.ok(!texts.includes('Unrelated'), 'another chat\'s notes stay out');
  assert.ok(recallChunks(p, s, { castIds: ['ann'] }).some((c) => c.text.includes('Ann hides')));
  assert.equal(chunks.find((c) => c.source === 'document').label, '[From the notes "Harbor notes"]');

  const story = newProject();
  const c1 = newChapter({ title: 'One' });
  c1.blocks.push(newBlock('prose', 'The bell tower fell.'));
  const c2 = newChapter({ title: 'Two' });
  c2.blocks.push(newBlock('prose', 'Rain.'));
  story.story.chapters.push(c1, c2);
  story.story.activeChapterId = c2.id;
  const sc = recallChunks(story, null);
  assert.deepEqual(sc.map((c) => [c.source, c.label, c.text]), [['chapter', '[Earlier in the story: One]', 'The bell tower fell.']]);
});

test('BM25 ranks the matching chunk first; selection keeps budget, count and story order', () => {
  const chunks = [
    { id: 'a', label: 'A', text: 'The ledger burned in the fire.', order: 0 },
    { id: 'b', label: 'B', text: 'Warm ale and a quiet night.', order: 1 },
    { id: 'c', label: 'C', text: 'A second ledger lists every ship and every ledger entry.', order: 2 }
  ];
  const scores = bm25Scores('where is the ledger', chunks);
  assert.equal(scores[1], 0);
  assert.ok(scores[0] > 0 && scores[2] > 0);
  const picked = selectRecall(chunks, scores, { budgetTokens: 1000, maxChunks: 5 });
  assert.deepEqual(picked.map((c) => c.id), ['a', 'c'], 'story order');
  assert.equal(selectRecall(chunks, scores, { budgetTokens: 1000, maxChunks: 1 }).length, 1);
  assert.equal(selectRecall(chunks, scores, { budgetTokens: 3 }).length, 0);
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(recallQuery([{ content: 'one' }, { content: 'two' }], { input: 'three' }), 'one\ntwo\nthree');
});

test('keyword recall: off, on by default, weak matches dropped', () => {
  const { p, s } = chatProject();
  const r = keywordRecall(p, s, { query: 'Where is the ledger now?' });
  assert.equal(r.mode, 'keywords');
  assert.ok(r.chunks.length >= 1);
  assert.ok(r.chunks.some((c) => c.text.includes('ledger')));
  p.settings.recall = { mode: 'off' };
  assert.deepEqual(keywordRecall(p, s, { query: 'ledger' }), { chunks: [], mode: 'off', note: '' });
});

test('meaning recall: embeddings cached per chunk and model; failures fall back to keywords; abort passes through', async () => {
  const { p, s } = chatProject();
  p.settings.recall = { mode: 'meaning', model: 'emb-1' };
  const calls = [];
  const vec = (t) => (/ledger/i.test(t) ? [1, 0, 0] : [0, 1, 0]);
  const ctx = { embed: async (texts, opts) => { calls.push({ texts, opts }); return { vectors: texts.map(vec), model: 'emb-1' }; } };
  const r = await recallFor(ctx, p, s, { query: 'the ledger' });
  assert.equal(r.mode, 'meaning');
  assert.ok(r.chunks.length && r.chunks.every((c) => /ledger/i.test(c.text)));
  assert.equal(calls[0].opts.model, 'emb-1');
  assert.equal(p.memory.embeddings.model, 'emb-1');
  const cached = Object.keys(p.memory.embeddings.vectors).length;
  assert.ok(cached >= 2);
  await recallFor(ctx, p, s, { query: 'the ledger' });
  assert.equal(calls[1].texts.length, 1, 'only the query is embedded again');

  const broken = { embed: async () => { throw new LLMError('bad_request', 'no embeddings here'); } };
  const fb = await recallFor(broken, p, s, { query: 'Where is the ledger now?' });
  assert.equal(fb.mode, 'keywords');
  assert.match(fb.note, /no embeddings here/);
  await assert.rejects(recallFor({ embed: async () => { throw new LLMError('aborted'); } }, p, s, { query: 'ledger' }), (e) => e.code === 'aborted');
  const none = await recallFor({}, p, s, { query: 'ledger' });
  assert.equal(none.mode, 'keywords');
});

test('llm.embed: OpenAI shape, native api/embed fallback, mock embed, no route for AI Horde', async () => {
  const f = fakeFetch((call) => jsonResponse({ model: 'nomic', data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }));
  configureLLM({ fetchImpl: f });
  const provider = { id: 'x', kind: 'openai', baseUrl: 'https://api.example.com/v1', headers: {} };
  const r = await embed({ provider, model: 'nomic', input: ['a', 'b'] });
  assert.deepEqual(r, { vectors: [[1, 0], [0, 1]], model: 'nomic' }, 'ordered by index');
  assert.equal(f.calls[0].url, 'https://api.example.com/v1/embeddings');
  assert.deepEqual(f.calls[0].body, { model: 'nomic', input: ['a', 'b'] });

  const g = fakeFetch((call) => (call.url.endsWith('/v1/embeddings') ? new Response('not found', { status: 404 }) : jsonResponse({ model: 'nomic', embeddings: [[0.5, 0.5]] })));
  configureLLM({ fetchImpl: g });
  const local = { id: 'o', kind: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', headers: {} };
  assert.deepEqual(await embed({ provider: local, model: 'nomic', input: ['a'] }), { vectors: [[0.5, 0.5]], model: 'nomic' });
  assert.equal(g.calls[1].url, 'http://127.0.0.1:11434/api/embed');

  const mock = { id: 'm', kind: 'mock', embed: async ({ input }) => input.map(() => [1]) };
  assert.deepEqual(await embed({ provider: mock, input: ['a', 'b'] }), { vectors: [[1], [1]], model: 'mock' });
  await assert.rejects(embed({ provider: { id: 'm2', kind: 'mock' }, input: ['a'] }), (e) => e.code === 'bad_request');
  await assert.rejects(embed({ provider: { id: 'h', kind: 'horde', baseUrl: 'https://aihorde.net/api/v2' }, input: ['a'] }), (e) => e.code === 'bad_request');
  configureLLM();
});

test('ctx.embed picks a listed embedding model; ctx.run keeps lore timers and variables after a good turn', async () => {
  const f = fakeFetch((call) => {
    if (call.url.endsWith('/models')) return jsonResponse({ data: [{ id: 'chat-7b' }, { id: 'text-embedding-small' }] });
    if (call.url.endsWith('/embeddings')) return jsonResponse({ data: call.body.input.map((_, i) => ({ index: i, embedding: [i, 1] })) });
    return jsonResponse({ choices: [{ message: { content: 'The rain kept on.' }, finish_reason: 'stop' }] });
  });
  const provider = { id: 'c1', kind: 'openai', name: 'Remote', baseUrl: 'https://llm.example.com/v1', streaming: false, headers: {} };
  const ctx = createContext({ settings: newAppSettings({ providers: [provider], roles: { writer: { providerId: 'c1', model: 'chat-7b' } } }), fetchImpl: f });
  const e = await ctx.embed(['a', 'b']);
  assert.deepEqual(e.vectors, [[0, 1], [1, 1]]);
  assert.equal(f.calls.find((c) => c.url.endsWith('/embeddings')).body.model, 'text-embedding-small');

  const p = newProject();
  p.codex.push(newEntry('lore', { name: 'Storm', keys: ['storm'], body: 'Rain {{setvar::wet::yes}}{{setglobalvar::storms::1}}', lore: { sticky: 2 } }));
  const s = newSession({ messages: [newMsg('player', 'A storm rolls in.')] });
  p.play.sessions.push(s);
  await ctx.run('play.turn', { project: p, session: s });
  assert.ok(s.loreState.sticky[p.codex[0].id]);
  assert.deepEqual(s.vars, { wet: 'yes' });
  assert.deepEqual(p.memory.vars, { storms: 1 });
  configureLLM();
});

test('persistTurnState writes only what there is to keep', () => {
  const p = newProject();
  persistTurnState(p, null, { loreState: { sticky: {}, cooldown: {} }, macroVars: { local: {}, global: {} } });
  assert.equal(p.memory.loreState, undefined);
  assert.equal(p.story.vars, undefined);
  assert.equal(p.memory.vars, undefined);
  persistTurnState(p, null, { loreState: { sticky: { a: { start: 1, end: 2 } }, cooldown: {} }, macroVars: { local: { x: 1 }, global: {} } });
  assert.deepEqual(p.memory.loreState.sticky.a, { start: 1, end: 2 });
  assert.deepEqual(p.story.vars, { x: 1 });
});

test('buildProse: recall lands at the end of the system message on stacks without a recall slot, and is cut before lore', () => {
  const { p, s } = chatProject();
  p.codex.push(newEntry('lore', { name: 'Fog', always: true, body: 'Fog everywhere.' }));
  const { messages, report } = buildProse({ project: p, taskId: 'play.turn', session: s, contextTokens: 32000 });
  const sys = messages[0].content;
  assert.ok(sys.includes('## Recalled from earlier'));
  assert.ok(sys.indexOf('## Recalled from earlier') > sys.indexOf('Fog everywhere.'));
  assert.ok(report.recall.length >= 1);
  assert.equal(report.recallMode, 'keywords');
  assert.ok(report.sections.some((x) => x.slot === 'recall' && x.included));

  const given = buildProse({
    project: p, taskId: 'play.turn', session: s, contextTokens: 32000,
    recall: { chunks: [{ id: 'z', source: 'document', name: 'N', label: '[From the notes "N"]', text: 'GIVEN {{user}} TEXT', order: 0, score: 0.9, tokens: 8 }], mode: 'meaning', note: 'embeddings: e' }
  });
  assert.ok(given.messages[0].content.includes('GIVEN {{user}} TEXT'), 'recalled text is sent as written');
  assert.equal(given.report.recallNote, 'embeddings: e');

  const tight = buildProse({
    project: p, taskId: 'play.turn', session: s, contextTokens: 1100, maxOutputTokens: 100,
    recall: [{ id: 'big', source: 'document', name: 'Big', label: '[Big]', text: 'filler '.repeat(400), order: 0, score: 1, tokens: 400 }]
  });
  const i = tight.report.cuts.findIndex((c) => c.startsWith('recall:'));
  assert.ok(i >= 0, tight.report.cuts.join('\n'));
  const lore = tight.report.cuts.findIndex((c) => c.startsWith('lore:'));
  assert.ok(lore === -1 || lore > i, 'recall goes before lore');
});

test('buildProse: a stack with a recall slot gets recall in that place, once', async () => {
  const { createPresets } = await import('../app/js/core/presets.js');
  const { STACKS } = await import('../app/js/data/stacks.js');
  const base = STACKS.find((x) => x.id === 'roleplay') || STACKS[0];
  const first = base.blocks.findIndex((b) => b.kind === 'text');
  const recallSlot = { id: 'slot-recall', name: 'Recall', kind: 'slot', slot: 'recall', role: 'system', position: 'system', depth: 0, enabled: true, content: 'OLDER:\n{{content}}' };
  const blocks = [...base.blocks.slice(0, first + 1), recallSlot, ...base.blocks.slice(first + 1)];
  const presets = createPresets([{ id: 'stack--rc', kind: 'preset', presetKind: 'stack', data: { id: 'rc', name: 'With recall', blocks } }]);
  const { p, s } = chatProject();
  p.codex.push(newEntry('lore', { name: 'Fog', always: true, body: 'Fog everywhere.' }));
  const { messages, report } = buildProse({ project: p, taskId: 'play.turn', session: s, contextTokens: 32000, presets, stackId: 'rc' });
  const sys = messages[0].content;
  assert.equal(sys.split('OLDER:').length, 2, 'the slot wrapper is used once');
  assert.ok(!sys.includes('## Recalled from earlier'), 'no fallback section when the stack has the slot');
  assert.ok(sys.indexOf('OLDER:') < sys.indexOf('Fog everywhere.'), 'recall sits where the slot is, before the lore');
  assert.ok(sys.slice(sys.indexOf('OLDER:')).includes('ledger'), 'the recalled chunk is inside');
  assert.ok(report.sections.some((x) => x.slot === 'recall' && x.included));
});

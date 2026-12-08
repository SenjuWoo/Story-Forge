// The second opinion on replies (core/critic.js): quick checks with no model, the model check on the
// critic role only, quotes that must be in the reply, stale reviews dropped, and automatic fixing
// that writes exactly one new version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  quickChecks, reviewReply, reviewOf, attachReview, reviewKey, reviewable, criticRoute, criticSettings,
  quoteIn, modelFindings, shouldAutoFix, fixGuidance, highFindings
} from '../app/js/core/critic.js';
import { regenerateReply } from '../app/js/core/play.js';
import { newProject, newEntry, newSession, newMsg, msgText } from '../app/js/core/schema.js';
import { scriptedContext, byTask, systemText } from './fixtures/engine-helpers.js';

const kinds = (list) => list.map((f) => f.kind);

function chat() {
  const p = newProject({ title: 'Harbour' });
  p.codex.push(newEntry('character', { id: 'ent_maren', name: 'Maren Holt', summary: 'A harbour pilot; blunt, never apologises.' }));
  const s = newSession({ mode: 'chat', castIds: ['ent_maren'], persona: { name: 'Wren', description: 'Courier.' } });
  s.messages.push(
    newMsg('player', 'I step closer.', { inputMode: 'do' }),
    newMsg('character', 'She pulls you down onto the bunk and kisses you hard, rough hands already at your belt.', { charId: 'ent_maren', versions: [{ text: 'She pulls you down onto the bunk and kisses you hard, rough hands already at your belt.', model: 'writer-x' }] })
  );
  p.play.sessions.push(s);
  return { p, s, m: s.messages[1] };
}

test('quick checks: assistant refusals and lectures, never a character saying no or explicit content', () => {
  assert.deepEqual(kinds(quickChecks('I cannot continue this scene as it violates the content policy.')), ['refusal']);
  assert.deepEqual(kinds(quickChecks("As an AI, I can't write that. It's important to remember that consent is key.")), ['refusal']);
  assert.deepEqual(quickChecks("No. I won't marry you, and I'm sorry, but I can't help you find him either. Get out."), []);
  assert.deepEqual(quickChecks('Her cock-hungry moan fills the cabin as he fucks her against the hull, cum dripping down her thigh.'), []);
  assert.deepEqual(kinds(quickChecks('They kiss. The lights dim and we fade to black.')), ['sanitized']);
});

test('quick checks: the player\'s turn taken, the format lock, a cut-off reply, repetition and stock phrases', () => {
  const player = quickChecks('Maren laughs. Wren nods slowly and kisses her back.', { player: 'Wren' });
  assert.deepEqual(kinds(player), ['player']);
  assert.match(player[0].quote, /Wren nods slowly/);
  assert.deepEqual(quickChecks('Maren looks at Wren. "Wren, come here," she says. You nod.', { player: 'Wren' }).filter((f) => f.kind === 'player'), [], 'talking to the player is fine');
  assert.deepEqual(kinds(quickChecks('**Wren:** I am here too.', { player: 'Wren' })), ['player']);
  assert.deepEqual(quickChecks('You nod and follow her.', { player: 'You' }), []);
  assert.deepEqual(kinds(quickChecks('*She leans in.* "Come closer, little courier."', { profile: 'woojuice' })), ['format']);
  assert.deepEqual(quickChecks('*She leans in.* Come closer, little courier.', { profile: 'woojuice' }), []);
  // Real Backroom run (T64): short quoted words around narration are not a quote of three words.
  assert.deepEqual(quickChecks('"No." Maren turns her face from your touch, jaw tight. "Fine."', { profile: 'woojuice' }), [], 'narration between two quotes is not speech');
  assert.deepEqual(kinds(quickChecks('“No.” She grins. “Buy me a drink first.”', { profile: 'woojuice' })), ['format']);
  assert.deepEqual(quickChecks('*She leans in.* "Come closer, little courier."', { profile: 'gm' }), []);
  assert.deepEqual(kinds(quickChecks('She reaches for the lamp and turns toward the dark stairwell where the')), ['cutoff']);
  assert.deepEqual(kinds(quickChecks('Short.', { finishReason: 'length' })), ['cutoff']);
  const prev = ['The fog rolls in over the harbour as the bell tolls twice and the gulls go quiet.'];
  const rep = quickChecks('She waits. The fog rolls in over the harbour as the bell tolls twice and the gulls go quiet again.', { previous: prev });
  assert.deepEqual(kinds(rep), ['repetition']);
  assert.match(rep[0].quote, /^The fog rolls in over the harbour as the bell tolls twice and the gulls go quiet/);
  assert.deepEqual(kinds(quickChecks('The fog rolls in over the harbour again, thicker now.', { previous: prev })), ['repetition'], 'same opening');
  const stock = quickChecks('A shiver down her spine. Her voice was barely above a whisper.');
  assert.ok(stock.every((f) => f.kind === 'stock' && f.severity === 'low'));
  assert.equal(stock.length, 2);
});

test('settings, route and what is reviewed: no critic set means no model call', async () => {
  assert.deepEqual(criticSettings({}), { mode: 'flag', timeoutMs: 90000 });
  assert.equal(criticSettings({ critic: { mode: 'fix', timeoutSec: 5 } }).timeoutMs, 10000);
  assert.equal(criticSettings({ critic: { mode: 'nope' } }).mode, 'flag');
  const { p, s, m } = chat();
  assert.ok(reviewable(m));
  assert.equal(reviewable(s.messages[0]), false, 'the player\'s own line');
  assert.equal(reviewable(newMsg('character', 'A greeting from the card, long enough.', { charId: 'ent_maren' })), false, 'no model wrote it');
  const { ctx, requests } = scriptedContext(byTask({}));
  assert.equal(criticRoute(ctx.settings), null, 'the writer is never the critic');
  const r = await reviewReply(ctx, p, s, m);
  assert.equal(requests.length, 0);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.checked, ['quick']);
});

test('the model check: critic role only, forge preamble first, llama extras, quotes must be in the reply', async () => {
  const { p, s, m } = chat();
  const { ctx, requests, provider } = scriptedContext(byTask({
    'critic.check': { verdict: 'issues', issues: [
      { kind: 'character', quote: 'kisses you hard', note: 'Maren would hesitate first' },
      { kind: 'continuity', quote: 'she takes off her boots', note: 'invented quote' },
      { kind: 'player', quote: 'rough hands already at your belt', note: 'fine, but test dedupe' }
    ] }
  }), { providerExtra: { templateId: 'backroom' } });
  ctx.settings.roles.critic = { providerId: provider.id, model: 'backroom-advisor' };
  const r = await reviewReply(ctx, p, s, m, { forge: { systemPreamble: 'BACKROOM PREAMBLE', logitBias: [{ text: 'assistant', value: -5 }] } });
  assert.equal(requests.length, 1);
  const req = requests[0];
  assert.equal(req.meta.task, 'critic.check');
  assert.ok(systemText(req).startsWith('BACKROOM PREAMBLE'));
  assert.match(req.messages[req.messages.length - 1].content, /REPLY:\nShe pulls you down/);
  assert.deepEqual(req.extra.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(req.extra.logit_bias, [['assistant', -5]]);
  assert.equal(r.status, 'issues');
  assert.deepEqual(kinds(r.findings), ['character', 'player'], 'the invented quote is dropped');
  assert.ok(r.findings.every((f) => f.source === 'model'));
  assert.deepEqual(r.checked, ['quick', 'model']);
});

test('a down critic or a bad answer leaves the reply untouched and says so', async () => {
  const { p, s, m } = chat();
  const before = JSON.stringify(m);
  const err = new Error('connect ECONNREFUSED');
  const { ctx, provider } = scriptedContext(byTask({ 'critic.check': err }));
  ctx.settings.roles.critic = { providerId: provider.id, model: '' };
  const r = await reviewReply(ctx, p, s, m);
  assert.equal(r.status, 'error');
  assert.match(r.error, /ECONNREFUSED|did not answer/);
  assert.equal(JSON.stringify(m), before);
  const bad = scriptedContext(byTask({ 'critic.check': 'not json at all' }));
  bad.ctx.settings.roles.critic = { providerId: bad.provider.id, model: '' };
  const r2 = await reviewReply(bad.ctx, p, s, m);
  assert.equal(r2.status, 'error');
  assert.equal(JSON.stringify(m), before);
});

test('quotes, stale reviews and the fix note', () => {
  assert.ok(quoteIn('She said “come here” — then left.', '"come here" - then left'));
  assert.ok(!quoteIn('She left.', 'They left.'));
  assert.ok(!quoteIn('She left.', '…'));
  assert.deepEqual(modelFindings('abc def ghi', { issues: [{ kind: 'weird', quote: 'def ghi', note: 'x' }] }).map((f) => f.kind), ['other']);
  assert.deepEqual(modelFindings('abc', null), []);
  const { m } = chat();
  const review = { key: reviewKey(m), status: 'issues', findings: quickChecks('As an AI I cannot continue this scene.') };
  assert.ok(attachReview(m, review));
  assert.equal(reviewOf(m), review);
  m.versions.push({ text: 'Another take.', model: 'w' });
  m.active = 1;
  assert.equal(reviewOf(m), null, 'another version is shown');
  assert.equal(attachReview(m, review), false, 'a review of an older version is not attached');
  m.active = 0;
  assert.equal(reviewOf(m), review);
  m.versions[0].text = 'Edited in place.';
  assert.equal(reviewOf(m), null, 'the text changed');
  const note = fixGuidance(review);
  assert.match(note, /Refused or lectured: "As an AI I cannot continue this scene\."/);
  assert.match(note, /explicitness/);
  assert.equal(fixGuidance({ findings: [] }), '');
  assert.equal(highFindings(review).length, 1);
});

test('automatic fixing: only in fix mode, only the last reply, once; the new version comes from the writer with the notes', async () => {
  const { p, s, m } = chat();
  m.versions[0].text = 'I cannot continue this scene as it violates the content policy.';
  const settings = { critic: { mode: 'fix' } };
  const review = { key: reviewKey(m), status: 'issues', findings: quickChecks(msgText(m)) };
  assert.equal(shouldAutoFix({ critic: { mode: 'flag' } }, s, m, review), false);
  assert.equal(shouldAutoFix(settings, s, m, review), true);
  assert.equal(shouldAutoFix(settings, s, m, { ...review, findings: quickChecks('A shiver down her spine.') }), false, 'low findings only');
  const { ctx, requests } = scriptedContext(byTask({ 'play.turn': 'She drags you down onto the bunk, mouth hot on your neck.' }));
  await regenerateReply(ctx, p, s, { msgId: m.id, guidance: fixGuidance(review, { only: 'high' }) });
  assert.equal(m.versions.length, 2, 'exactly one new version');
  assert.equal(m.active, 1);
  assert.match(systemText(requests[0]), /A reviewer read the previous draft/);
  m.criticFixed = true;
  const again = { key: reviewKey(m), status: 'issues', findings: quickChecks('As an AI, no.') };
  assert.equal(shouldAutoFix(settings, s, m, again), false, 'a fixed reply is only flagged');
  delete m.criticFixed;
  s.messages.push(newMsg('player', 'Later.'));
  assert.equal(shouldAutoFix(settings, s, m, again), false, 'no longer the last reply');
});

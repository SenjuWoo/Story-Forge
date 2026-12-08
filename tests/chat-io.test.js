// Chat files in and out (core/chat-io.js): SillyTavern JSONL round trips for single and group
// chats with swipes, hidden messages and the note; readable text and Markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  toSillyTavernJsonl, fromSillyTavernJsonl, importChatFile, chatToText, chatToMarkdown, chatFileName, ChatFileError
} from '../app/js/core/chat-io.js';
import { newProject, newEntry, newSession, newMsg, msgText } from '../app/js/core/schema.js';
import { sessionHistory } from '../app/js/core/prompt.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function harbour() {
  const p = newProject({ title: 'Harbour' });
  p.codex.push(
    newEntry('character', { id: 'ent_maren', name: 'Maren Holt' }),
    newEntry('character', { id: 'ent_tom', name: 'Tom Reyes' })
  );
  return p;
}

test('a SillyTavern single chat imports with swipes, hidden messages, narration and the note', () => {
  const p = harbour();
  const { session: s, members, unknownNames } = fromSillyTavernJsonl(p, fixture('st-chat-single.jsonl'));
  assert.deepEqual(members, ['Maren Holt']);
  assert.deepEqual(unknownNames, []);
  assert.deepEqual(s.castIds, ['ent_maren']);
  assert.equal(s.mode, 'chat');
  assert.equal(s.persona.name, 'Kit');
  assert.equal(s.title, 'Maren Holt');
  assert.deepEqual(s.messages.map((m) => m.role), ['character', 'player', 'character', 'narrator']);
  assert.equal(s.messages[0].versions.length, 2);
  assert.equal(s.messages[2].active, 1, 'swipe_id kept');
  assert.match(msgText(s.messages[2]), /What ledger/);
  assert.equal(s.messages[2].versions[1].model, 'other-model');
  assert.equal(s.messages[2].hidden, true, 'is_system = hidden');
  assert.equal(s.messages[1].inputMode, 'story', 'the player\'s words as written');
  assert.deepEqual(s.note, { text: 'Keep it slow and tense. {{char}} hides the ledger.', position: 'depth', depth: 3, interval: 2, role: 'system' });
  assert.ok(!sessionHistory(p, s).some((t) => t.content.includes('ledger?') && t.role === 'assistant'), 'the hidden reply is not sent');
});

test('a group chat imports: codex names become members, other names stay plain names', () => {
  const p = harbour();
  const before = p.play.sessions.length;
  const { session: s, members, unknownNames } = importChatFile(p, fixture('st-chat-group.jsonl'));
  assert.equal(p.play.sessions.length, before + 1);
  assert.equal(p.play.activeSessionId, s.id);
  assert.deepEqual(members, ['Maren Holt', 'Tom Reyes']);
  assert.deepEqual(unknownNames, ['Old Harl']);
  assert.deepEqual(s.castIds, ['ent_maren', 'ent_tom']);
  const harl = s.messages.find((m) => m.name === 'Old Harl');
  assert.equal(harl.charId, null);
  assert.equal(s.persona.name, 'Kit', '"unused" header names fall back to the player messages');
  assert.equal(s.messages[s.messages.length - 1].hidden, true);
  assert.equal(s.note, undefined, 'an empty note is not kept');
  assert.ok(sessionHistory(p, s).some((t) => t.content.startsWith('Old Harl: ')), 'plain names label their lines');
});

test('round trip: single and group, swipes, hidden and the note survive', () => {
  for (const name of ['st-chat-single.jsonl', 'st-chat-group.jsonl']) {
    const p = harbour();
    const a = fromSillyTavernJsonl(p, fixture(name)).session;
    const out = toSillyTavernJsonl(p, a);
    const lines = out.trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(lines[0].chat_metadata && 'user_name' in lines[0] && 'character_name' in lines[0] && 'create_date' in lines[0], 'header line');
    for (const l of lines.slice(1)) for (const k of ['name', 'is_user', 'is_system', 'send_date', 'mes', 'extra']) assert.ok(k in l, `${name}: ${k}`);
    const b = fromSillyTavernJsonl(p, out).session;
    const shape = (s) => s.messages.map((m) => ({ role: m.role, charId: m.charId, name: m.name, hidden: !!m.hidden, active: m.active, texts: m.versions.map((v) => v.text) }));
    assert.deepEqual(shape(b), shape(a), name);
    assert.deepEqual(b.castIds, a.castIds);
    assert.deepEqual(b.note, a.note);
    assert.equal(b.title, a.title);
  }
});

test('Story Forge chats export their own fields and read back losslessly', () => {
  const p = harbour();
  const s = newSession({ mode: 'chat', title: 'Two at the bar', castIds: ['ent_maren', 'ent_tom'], persona: { name: 'Wren', description: 'Courier.' }, note: { text: 'N', position: 'instructions', depth: 2, interval: 3, role: 'assistant' } });
  s.messages.push(
    newMsg('character', 'Hi.', { charId: 'ent_maren', versions: [{ text: 'Hi.' }, { text: 'Hello.' }], active: 1 }),
    newMsg('player', 'Evening', { inputMode: 'say' }),
    newMsg('system', 'It is now 21:00.'),
    newMsg('character', 'Hm.', { charId: 'ent_tom' })
  );
  s.messages[3].hidden = true;
  s.messages[0].expression = 'happy';
  const back = fromSillyTavernJsonl(p, toSillyTavernJsonl(p, s)).session;
  assert.equal(back.title, 'Two at the bar');
  assert.deepEqual(back.messages.map((m) => m.role), ['character', 'player', 'system', 'character']);
  assert.equal(back.messages[1].inputMode, 'say');
  assert.equal(back.messages[0].active, 1);
  assert.equal(back.messages[0].expression, 'happy');
  assert.equal(back.messages[3].hidden, true);
  assert.deepEqual(back.note, { text: 'N', position: 'instructions', depth: 2, interval: 3, role: 'assistant' });
  assert.equal(back.persona.name, 'Wren');
});

test('the model\'s thoughts travel with each swipe (SillyTavern extra.reasoning) and are capped', () => {
  const p = harbour();
  const s = newSession({ mode: 'chat', castIds: ['ent_maren'] });
  s.messages.push(newMsg('character', 'B', { charId: 'ent_maren', versions: [{ text: 'A', reasoning: 'think A' }, { text: 'B', reasoning: 'think B' }], active: 1 }));
  const text = toSillyTavernJsonl(p, s);
  const line = JSON.parse(text.trim().split('\n')[1]);
  assert.equal(line.extra.reasoning, 'think B');
  assert.deepEqual(line.swipe_info.map((x) => x.extra.reasoning), ['think A', 'think B']);
  const back = fromSillyTavernJsonl(p, text).session;
  assert.deepEqual(back.messages[0].versions.map((v) => v.reasoning), ['think A', 'think B']);
  // A SillyTavern chat with only extra.reasoning on the shown swipe; a huge one is cut.
  const st = [JSON.stringify({ user_name: 'You', character_name: 'Maren Holt' }),
    JSON.stringify({ name: 'Maren Holt', is_user: false, mes: 'Hi', swipes: ['Yo', 'Hi'], swipe_id: 1, extra: { reasoning: 'x'.repeat(30000) } })].join('\n');
  const got = fromSillyTavernJsonl(p, st).session.messages[0].versions;
  assert.equal(got[0].reasoning, undefined);
  assert.equal(got[1].reasoning.length, 20000);
});

test('bad files are refused; text and Markdown read like a script', () => {
  const p = harbour();
  assert.throws(() => fromSillyTavernJsonl(p, ''), (e) => e instanceof ChatFileError && e.code === 'empty');
  assert.throws(() => fromSillyTavernJsonl(p, '{"a":1}\nnot json'), (e) => e.code === 'bad_file');
  const s = fromSillyTavernJsonl(p, fixture('st-chat-single.jsonl')).session;
  const txt = chatToText(p, s);
  assert.ok(txt.startsWith('Maren Holt\n\nMaren Holt: Evening, Kit.'));
  assert.ok(txt.includes('(hidden from the model)'));
  assert.ok(txt.includes('Thunder rolls over the harbour.'));
  const md = chatToMarkdown(p, s);
  assert.ok(md.startsWith('# Maren Holt'));
  assert.ok(md.includes('**Maren Holt:** Evening, Kit.'));
  assert.equal(chatFileName({ title: 'A: "night"/2' }, 'jsonl'), 'A night 2.jsonl');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32 as zlibCrc32, inflateSync } from 'node:zlib';
import * as cards from '../app/js/core/cards.js';
import {
  crc32, readPngText, writePngText, cardFromPng, cardToPng, parseCard, toCardV2, toCardV3, importWorldInfo,
  exportWorldInfo, importSTPreset, bytesToBase64, base64ToBytes, utf8Encode, utf8Decode, CardError
} from '../app/js/core/cards.js';
import { newEntry, newProject, newSession } from '../app/js/core/schema.js';
import { cardFields, setCardField, greetingsFor, characterValues, mesExamples, toCharacterBook } from '../app/js/core/cards.js';
import { buildProse } from '../app/js/core/prompt.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('exports the frozen names', () => {
  for (const n of ['crc32', 'readPngText', 'writePngText', 'cardFromPng', 'cardToPng', 'parseCard', 'toCardV2', 'toCardV3',
    'importWorldInfo', 'exportWorldInfo', 'importSTPreset', 'bytesToBase64', 'base64ToBytes', 'utf8Encode', 'utf8Decode']) {
    assert.equal(typeof cards[n], 'function', n);
  }
});

// ---- a minimal valid PNG built from scratch (independent of the code under test) ----

function u32(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

function chunk(type, data) {
  const typeBytes = [...type].map((c) => c.charCodeAt(0));
  const body = Uint8Array.from([...typeBytes, ...data]);
  return [...u32(data.length), ...body, ...u32(zlibCrc32(body))];
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** 1x1 red RGB PNG: signature, IHDR, IDAT (zlib stored block), IEND - all CRCs correct. */
function tinyPng() {
  const raw = [0, 255, 0, 0]; // filter byte + one RGB pixel
  const zlib = [0x78, 0x01, 0x01, raw.length, 0, (~raw.length) & 255, ((~raw.length) >> 8) & 255, ...raw, ...u32(adler32(raw))];
  const ihdr = [...u32(1), ...u32(1), 8, 2, 0, 0, 0];
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', ihdr), ...chunk('IDAT', zlib), ...chunk('IEND', [])]);
}

/** Walk chunks and verify every CRC with node:zlib; returns chunk types in order. */
function verifyPng(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const types = [];
  let p = 8;
  while (p < bytes.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const crc = dv.getUint32(p + 8 + len);
    assert.equal(crc, zlibCrc32(bytes.subarray(p + 4, p + 8 + len)), `CRC of ${type}`);
    types.push(type);
    p += 12 + len;
  }
  assert.equal(p, bytes.length);
  return types;
}

test('the hand-built PNG is valid (CRCs, IDAT inflates)', () => {
  const png = tinyPng();
  assert.deepEqual(verifyPng(png), ['IHDR', 'IDAT', 'IEND']);
  assert.deepEqual([...inflateSync(png.subarray(41, 41 + 15))], [0, 255, 0, 0]);
});

test('crc32 matches zlib', () => {
  for (const s of ['', 'a', 'IEND', 'The quick brown fox', '日本語🙂']) {
    const b = utf8Encode(s);
    assert.equal(crc32(b), zlibCrc32(b), s);
  }
});

test('base64 and UTF-8 helpers round-trip all byte values and non-ASCII text', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let n = 0; n <= 5; n++) {
    const slice = all.subarray(0, n);
    assert.equal(bytesToBase64(slice), Buffer.from(slice).toString('base64'));
    assert.deepEqual([...base64ToBytes(bytesToBase64(slice))], [...slice]);
  }
  assert.equal(bytesToBase64(all), Buffer.from(all).toString('base64'));
  assert.deepEqual(base64ToBytes(Buffer.from(all).toString('base64url')), all, 'url-safe, no padding');
  assert.deepEqual([...base64ToBytes('data:image/png;base64,AAEC\n')], [0, 1, 2]);
  const text = '桜の下で 🌸 — naïve café';
  assert.equal(utf8Decode(base64ToBytes(bytesToBase64(utf8Encode(text)))), text);
  assert.throws(() => base64ToBytes('@@@'), (e) => e instanceof CardError);
});

test('writePngText / readPngText: tEXt for Latin-1, iTXt for Unicode, replacement', () => {
  const png = tinyPng();
  let out = writePngText(png, 'Comment', 'hello');
  out = writePngText(out, 'Title', '物語 🙂');
  assert.deepEqual(readPngText(out), { Comment: 'hello', Title: '物語 🙂' });
  const types = verifyPng(out);
  assert.deepEqual(types, ['IHDR', 'IDAT', 'tEXt', 'iTXt', 'IEND']);
  out = writePngText(out, 'Comment', 'replaced');
  assert.deepEqual(readPngText(out), { Comment: 'replaced', Title: '物語 🙂' });
  assert.equal(verifyPng(out).filter((t) => t === 'tEXt').length, 1, 'same keyword replaced, not duplicated');
  assert.equal(verifyPng(out).at(-1), 'IEND');
  assert.deepEqual(readPngText(png), {});
  assert.throws(() => readPngText(utf8Encode('GIF89a not a png')), (e) => e.code === 'bad_png');
});

test('cardToPng -> cardFromPng round-trip with Japanese and emoji', () => {
  const entry = newEntry('character', {
    name: '桜井 ハル',
    tags: ['日本', '🌸'],
    body: 'Notes ✨',
    fields: { appearance: '黒髪、赤い瞳。Smiles a lot 😊', personality: '優しい', firstMessage: 'こんにちは！🙂', speechSamples: ['{{char}}: ねえ…'] }
  });
  const png = cardToPng(tinyPng(), entry);
  verifyPng(png);
  const texts = readPngText(png);
  assert.ok(texts.chara && texts.ccv3, 'writes chara and ccv3');
  assert.match(texts.chara, /^[A-Za-z0-9+/=]+$/, 'base64 payload');
  const card = cardFromPng(png);
  assert.equal(card.spec, 'chara_card_v3', 'prefers ccv3');
  assert.equal(card.data.name, '桜井 ハル');
  const v2 = JSON.parse(utf8Decode(base64ToBytes(texts.chara)));
  assert.equal(v2.spec, 'chara_card_v2');
  const { character } = parseCard(card);
  assert.equal(character.name, '桜井 ハル');
  assert.equal(character.fields.appearance, '黒髪、赤い瞳。Smiles a lot 😊');
  assert.equal(character.fields.firstMessage, 'こんにちは！🙂');
  assert.deepEqual(character.fields.speechSamples, ['{{char}}: ねえ…']);
  assert.deepEqual(character.tags, ['日本', '🌸']);
  assert.equal(character.body, 'Notes ✨');
  // writing again replaces the old card instead of stacking chunks
  const again = cardToPng(png, { ...entry, name: 'Haru' });
  assert.equal(verifyPng(again).filter((t) => t === 'tEXt').length, 2);
  assert.equal(cardFromPng(again).data.name, 'Haru');
  assert.equal(cardFromPng(tinyPng()), null, 'no card -> null');
});

test('cardFromPng falls back to chara when ccv3 is unreadable', () => {
  let png = writePngText(tinyPng(), 'chara', bytesToBase64(utf8Encode(JSON.stringify(fixture('card-v1.json')))));
  png = writePngText(png, 'ccv3', 'not base64 json!!');
  assert.equal(cardFromPng(png).name, 'Old Tom');
});

test('parseCard V1 flat', () => {
  const { character, lore } = parseCard(fixture('card-v1.json'));
  assert.equal(character.type, 'character');
  assert.equal(character.name, 'Old Tom');
  assert.equal(character.fields.appearance, 'A grizzled lighthouse keeper with one glass eye.');
  assert.equal(character.fields.personality, 'gruff, kind underneath');
  assert.equal(character.fields.scenario, '{{user}} washes ashore near the lighthouse.');
  assert.match(character.fields.firstMessage, /^\*Tom squints/);
  assert.deepEqual(character.fields.speechSamples, ['{{user}}: Who are you?\n{{char}}: The one who keeps the light.', "{{char}}: Storm's coming."]);
  assert.deepEqual(character.fields.ext.data, { metadata: { source: 'tavernai' } });
  assert.deepEqual(lore, []);
  // legacy TavernAI names
  const legacy = parseCard({ char_name: 'Lia', char_persona: 'shy', char_greeting: 'Hi.' }).character;
  assert.equal(legacy.name, 'Lia');
  assert.equal(legacy.fields.personality, 'shy');
  assert.equal(legacy.fields.firstMessage, 'Hi.');
});

test('parseCard V2: fields, book, unknown extensions preserved through toCardV2', () => {
  const src = fixture('card-v2.json');
  const { character, lore } = parseCard(JSON.stringify(src));
  assert.equal(character.name, 'Seraphine Vale');
  assert.equal(character.fields.appearance, src.data.description);
  assert.deepEqual(character.fields.alternateGreetings, src.data.alternate_greetings);
  assert.equal(character.body, 'Works best with slow-burn stories.');
  assert.deepEqual(character.tags, ['fantasy', 'duelist']);
  assert.deepEqual(character.fields.ext.extensions, src.data.extensions);
  assert.equal(character.fields.ext.data.system_prompt, 'Stay in character as {{char}}.');
  assert.equal(character.fields.ext.data.x_unknown_field, 'kept');
  assert.equal(lore.length, 2);
  assert.equal(lore[0].name, 'Crimson Court');
  assert.deepEqual(lore[0].keys, ['Crimson Court']);
  assert.equal(lore[0].priority, 100);
  assert.equal(lore[1].enabled, false);
  assert.equal(lore[1].always, true);

  const out = toCardV2(character, lore);
  assert.equal(out.spec, 'chara_card_v2');
  assert.equal(out.spec_version, '2.0');
  const d = out.data;
  for (const k of ['name', 'description', 'personality', 'scenario', 'first_mes', 'creator_notes', 'system_prompt',
    'post_history_instructions', 'alternate_greetings', 'tags', 'creator', 'character_version', 'x_unknown_field']) {
    assert.deepEqual(d[k], src.data[k], k);
  }
  assert.equal(d.mes_example, '<START>\n{{user}}: Why fight?\n{{char}}: Because someone has to.');
  for (const [k, v] of Object.entries(src.data.extensions)) assert.deepEqual(d.extensions[k], v, `extension ${k}`);
  assert.equal(d.extensions.storyforge.fields.appearance, src.data.description);
  assert.equal(d.character_book.entries.length, 2);
  assert.deepEqual(d.character_book.entries[0].extensions, { depth: 4 });
  assert.equal(d.character_book.entries[0].priority, 10);
  assert.equal(d.character_book.entries[1].enabled, false);

  // full round trip: parse(export(parse(card))) is stable
  const again = parseCard(out);
  assert.deepEqual(again.character.fields, character.fields);
  assert.equal(again.lore.length, 2);
});

test('parseCard V3 and toCardV3', () => {
  const { character } = parseCard(fixture('card-v3.json'));
  assert.equal(character.name, 'Kaito');
  assert.deepEqual(character.aliases, ['Kai'], 'nickname becomes an alias');
  assert.deepEqual(character.fields.ext.data.group_only_greetings, ['Kai waves at everyone.']);
  assert.deepEqual(character.fields.ext.data.creator_notes_multilingual, { ja: '配達人です。' });
  assert.equal(character.fields.ext.spec, 'chara_card_v3');
  const v3 = toCardV3(character);
  assert.equal(v3.spec, 'chara_card_v3');
  assert.equal(v3.spec_version, '3.0');
  assert.deepEqual(v3.data.group_only_greetings, ['Kai waves at everyone.']);
  assert.equal(v3.data.nickname, 'Kai');
  assert.equal(v3.data.creation_date, 1760000000);
  assert.ok(Number.isInteger(v3.data.modification_date));
  assert.deepEqual(v3.data.source, ['https://example.invalid/kaito']);
  assert.ok(Array.isArray(v3.data.assets));
});

test('structured Story Forge characters export a readable description and restore exactly', () => {
  const e = newEntry('character', {
    name: 'Mara', summary: 'Smuggler captain.', aliases: ['Cap'], keys: ['the Gull'],
    fields: { age: '34', species: 'human', appearance: 'Weathered, braided hair.', drives: 'Freedom', goals: ['pay the debt'], expressions: { happy: 'asset1' } }
  });
  const card = toCardV2(e);
  assert.match(card.data.description, /^Smuggler captain\.\nAge: 34\nSpecies: human\nAppearance: Weathered, braided hair\.\nDrives: Freedom\nGoals: pay the debt$/);
  const back = parseCard(card).character;
  assert.equal(back.fields.age, '34');
  assert.equal(back.fields.appearance, 'Weathered, braided hair.');
  assert.deepEqual(back.fields.goals, ['pay the debt']);
  assert.deepEqual(back.aliases, ['Cap']);
  assert.deepEqual(back.keys, ['the Gull']);
  assert.equal(back.summary, 'Smuggler captain.');
  assert.deepEqual(back.fields.expressions, {}, 'local asset ids are not exported');
});

test('parseCard rejects non-cards', () => {
  assert.throws(() => parseCard('not json'), (e) => e.code === 'bad_card');
  assert.throws(() => parseCard({ hello: 'world' }), (e) => e.code === 'bad_card');
  assert.throws(() => parseCard(null), (e) => e.code === 'bad_card');
});

test('world info import/export round-trip (SillyTavern format)', () => {
  const src = fixture('worldinfo-st.json');
  const entries = importWorldInfo(src);
  assert.equal(entries.length, 2);
  const [row, bell] = entries;
  assert.equal(row.type, 'lore');
  assert.equal(row.name, 'Lantern Row');
  assert.deepEqual(row.keys, ['Lantern Row', 'the Row']);
  assert.equal(row.body, 'A street of shuttered shops that only open after dark.');
  assert.equal(row.priority, 100);
  assert.equal(row.enabled, true);
  assert.equal(bell.always, true);
  assert.equal(bell.enabled, false);
  assert.equal(bell.priority, 250);

  const out = exportWorldInfo(entries, 'Harbor');
  assert.equal(out.name, 'Harbor');
  for (const id of ['0', '1']) {
    const a = src.entries[id];
    const b = out.entries[id];
    for (const k of Object.keys(a)) assert.deepEqual(b[k], a[k], `entry ${id}.${k}`);
  }
  const again = importWorldInfo(JSON.stringify(out));
  assert.deepEqual(again.map((e) => [e.name, e.keys, e.body, e.always, e.enabled, e.priority]),
    entries.map((e) => [e.name, e.keys, e.body, e.always, e.enabled, e.priority]));
});

test('importWorldInfo accepts lorebook_v3, character_book and cards; exports typed entries with their names as keys', () => {
  const book = { spec: 'lorebook_v3', data: { name: 'B', entries: [{ keys: ['Moon'], content: 'Two moons.', enabled: true, insertion_order: 5, use_regex: false, extensions: {} }] } };
  const [moon] = importWorldInfo(book);
  assert.equal(moon.name, 'Moon');
  assert.equal(moon.priority, 5);
  assert.equal(moon.fields.ext.use_regex, false);
  assert.equal(importWorldInfo(fixture('card-v2.json')).length, 2);
  assert.equal(importWorldInfo({ entries: [{ keys: 'a, b', content: 'x' }] })[0].keys.length, 2);
  assert.throws(() => importWorldInfo({ nothing: true }), (e) => e.code === 'bad_card');
  const ann = newEntry('character', { name: 'Ann', aliases: ['Annie'], summary: 'A pilot.' });
  const wi = exportWorldInfo([ann]);
  assert.deepEqual(wi.entries['0'].key, ['Ann', 'Annie']);
  assert.equal(wi.entries['0'].content, 'A pilot.');
});

test('importSTPreset maps prompts and prompt_order to a PromptStack', () => {
  const { stack, sampler } = importSTPreset(fixture('st-preset.json'));
  assert.match(stack.id, /^stack_/);
  assert.equal(typeof stack.name, 'string');
  assert.equal(typeof stack.summary, 'string');
  const view = stack.blocks.map((b) => [b.name, b.kind, b.slot, b.role, b.position, b.depth, b.enabled]);
  assert.deepEqual(view, [
    ['Main Prompt', 'text', null, 'system', 'system', 0, true],
    ['World info', 'slot', 'lore', 'system', 'system', 0, true],
    ['Persona', 'slot', 'persona', 'system', 'system', 0, true],
    ['Characters', 'slot', 'cast', 'system', 'system', 0, true],
    ['Enhance Definitions', 'text', null, 'system', 'system', 0, false],
    ['Auxiliary Prompt', 'text', null, 'system', 'system', 0, true],
    ['Post-History Instructions', 'text', null, 'system', 'post_history', 0, true],
    ['Style Reminder', 'text', null, 'user', 'depth', 2, true],
    ['Unused Extra', 'text', null, 'assistant', 'system', 0, false]
  ]);
  assert.equal(stack.blocks[0].content, "Write {{char}}'s next reply in a fictional roleplay with {{user}}.", 'macros left as written');
  for (const b of stack.blocks) {
    assert.deepEqual(Object.keys(b).sort(), ['content', 'depth', 'enabled', 'id', 'kind', 'name', 'position', 'role', 'slot'].sort());
    if (b.kind === 'slot') assert.equal(b.content, '');
  }
  assert.equal(stack.blocks.filter((b) => b.slot === 'lore').length, 1, 'worldInfoBefore/After -> one lore slot');
  assert.equal(stack.blocks.filter((b) => b.slot === 'cast').length, 1);
  assert.equal(stack.blocks.some((b) => /Examples/.test(b.name)), false, 'dialogueExamples dropped');
  assert.deepEqual(sampler, {
    temperature: 1.05, top_p: 0.95, top_k: 40, min_p: 0.02, repetition_penalty: 1.03,
    frequency_penalty: 0.1, presence_penalty: 0.2, max_tokens: 1200, max_context: 32000
  });
  assert.throws(() => importSTPreset({ temperature: 1 }), (e) => e.code === 'bad_preset');
  assert.throws(() => importSTPreset('{oops'), (e) => e.code === 'bad_preset');
});

test('importSTPreset without prompt_order keeps prompt list order', () => {
  const { stack, sampler } = importSTPreset({ prompts: [
    { identifier: 'main', name: 'Main', role: 'system', content: 'A' },
    { identifier: 'chatHistory', name: 'Chat History', marker: true },
    { identifier: 'jailbreak', name: 'JB', role: 'system', content: 'B', enabled: false }
  ] });
  assert.deepEqual(stack.blocks.map((b) => [b.name, b.position, b.enabled]), [['Main', 'system', true], ['JB', 'post_history', false]]);
  assert.deepEqual(sampler, {});
});

test('world info: every SillyTavern 1.19 field round-trips byte for byte and maps into entry.lore', () => {
  const src = fixture('worldinfo-st-full.json');
  const entries = importWorldInfo(src);
  const [tower, tide] = entries;
  assert.deepEqual(tower.lore, {
    matchName: false, secondary: ['night', 'storm'], selective: true, logic: 'all', position: 'depth', depth: 3, role: 'assistant',
    probability: 65, useProbability: true, excludeRecursion: true, preventRecursion: true, delayUntilRecursion: 2, scanDepth: 6,
    caseSensitive: true, wholeWords: false, group: 'towers, landmarks', groupOverride: true, groupWeight: 250, useGroupScoring: true,
    sticky: 3, cooldown: 5, delay: 2, ignoreBudget: true, vectorized: true, outletName: ''
  });
  assert.equal(tide.lore.position, 'outlet');
  assert.equal(tide.lore.outletName, 'tides');
  assert.equal(tide.lore.delayUntilRecursion, true);
  assert.equal(tide.lore.useProbability, false);
  assert.deepEqual(exportWorldInfo(entries), src, 'unchanged settings keep their exact form (null, true, numbers)');

  // An edited setting is written back in SillyTavern's form.
  tower.lore.position = 'note_bottom';
  tower.lore.logic = 'not_all';
  tower.lore.role = 'user';
  tide.lore.sticky = 4;
  const out = exportWorldInfo(entries).entries;
  assert.equal(out['0'].position, 3);
  assert.equal(out['0'].selectiveLogic, 1);
  assert.equal(out['0'].role, 1);
  assert.equal(out['1'].sticky, 4);
  assert.equal(out['1'].caseSensitive, null);
});

test('character_book: SillyTavern extensions map both ways; scope is the character; the card round-trips', () => {
  const src = fixture('card-v2-book-full.json');
  const { character, lore } = parseCard(src);
  const [fog, lamp] = lore;
  assert.equal(fog.lore.scope, 'character');
  assert.equal(fog.lore.ownerId, character.id);
  assert.equal(fog.lore.position, 'depth');
  assert.equal(fog.lore.depth, 1);
  assert.equal(fog.lore.role, 'user');
  assert.equal(fog.lore.logic, 'none');
  assert.equal(fog.lore.sticky, 2);
  assert.equal(fog.lore.groupWeight, 150);
  assert.equal(lamp.lore.position, 'before_cast');
  assert.equal(lamp.lore.selective, false);
  const card = toCardV2(character, lore);
  assert.deepEqual(card.data.character_book.entries, src.data.character_book.entries);
  assert.deepEqual(card.data.alternate_greetings, ['The lamp is lit, {{user}}.'], 'empty greetings are dropped on import');
  for (const k of ['system_prompt', 'post_history_instructions', 'extensions', 'mes_example']) {
    if (k === 'extensions') assert.deepEqual(card.data.extensions.depth_prompt, src.data.extensions.depth_prompt);
    else assert.deepEqual(card.data[k], src.data[k], k);
  }
  fog.lore.position = 'after_cast';
  lamp.lore.probability = 30;
  const [f2, l2] = toCharacterBook(lore).entries;
  assert.equal(f2.extensions.position, 1, 'a changed setting that existed is rewritten');
  assert.equal(f2.position, 'after_char');
  assert.deepEqual(l2.extensions, { probability: 30 }, 'only non-default settings are added');
  const native = toCharacterBook([newEntry('lore', { name: 'N', keys: ['n'], body: 'x' })]).entries[0];
  assert.deepEqual(native.extensions, {});
  assert.equal(native.name, 'N');
  assert.equal(native.case_sensitive, false);
});

test('card prompt fields: system prompt, post-history, depth prompt, examples, greetings', () => {
  const { character } = parseCard(fixture('card-v2-book-full.json'));
  const f = cardFields(character);
  assert.equal(f.systemPrompt, 'You are {{char}}. {{original}}');
  assert.deepEqual(f.depthPrompt, { prompt: '{{char}} never leaves the tower.', depth: 2, role: 'system' });
  assert.equal(f.version, '1.2');
  assert.equal(mesExamples(character), '<START>\n{{user}}: Who are you?\n{{char}}: The one who keeps the light.\n<START>\n{{char}}: Tea?');
  assert.equal(characterValues(character).charInstruction, "Stay in {{char}}'s voice. {{original}}");
  const p = newProject();
  const s = newSession({ persona: { name: 'Ines' } });
  assert.deepEqual(greetingsFor(character, { project: p, session: s }), ["You're awake. Ines, is it? The fog brought you.", 'The lamp is lit, Ines.']);
  setCardField(character, 'depthPromptDepth', 6);
  setCardField(character, 'systemPrompt', 'New.');
  assert.equal(cardFields(character).depthPrompt.depth, 6);
  assert.equal(toCardV2(character).data.system_prompt, 'New.');
  const blank = newEntry('character', { name: 'B' });
  setCardField(blank, 'depthPrompt', 'Hi');
  assert.deepEqual(blank.fields.ext.extensions.depth_prompt, { prompt: 'Hi', depth: 4, role: 'system' });
});

test('card instructions in the prompt: {{original}} wraps the stack text, depth prompt injected, setting turns them off', () => {
  const p = newProject();
  const { character } = parseCard(fixture('card-v2-book-full.json'));
  p.codex.push(character);
  const history = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }];
  const on = buildProse({ project: p, taskId: 'write.continue', history, castIds: [character.id], contextTokens: 32000 });
  const sys = on.messages[0].content;
  assert.ok(sys.startsWith('You are Ilse Varn. You are the author'), sys.slice(0, 80));
  const post = on.messages[on.messages.length - 1].content;
  assert.match(post, /Stay in Ilse Varn's voice\. Output only the story text/);
  const depthAt = on.messages.findIndex((m) => m.content === 'Ilse Varn never leaves the tower.');
  assert.equal(on.messages[depthAt + 1].content, 'b', 'two messages from the end');
  assert.deepEqual(on.report.card, { id: character.id, name: 'Ilse Varn', on: true, systemPrompt: true, postHistory: true, depthPrompts: ['Ilse Varn'] });
  assert.ok(sys.includes('Example dialogue'), 'multi-line samples are sent as dialogue');
  p.settings.cardPrompts = false;
  const off = buildProse({ project: p, taskId: 'write.continue', history, castIds: [character.id], contextTokens: 32000 });
  assert.ok(off.messages[0].content.startsWith('You are the author'));
  assert.ok(!off.messages.some((m) => m.content === 'Ilse Varn never leaves the tower.'));
  const unnamed = buildProse({ project: { ...p, settings: { ...p.settings, cardPrompts: true } }, taskId: 'write.continue', history, contextTokens: 32000 });
  assert.ok(unnamed.messages[0].content.startsWith('You are the author'), 'card instructions need the character as lead');
});

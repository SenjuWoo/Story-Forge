// 0.5.0 regex scripts (core/regex.js): SillyTavern's regex extension, its lanes (store, display,
// prompt), depth limits, trim strings, macros, scopes and imports, and where Story Forge runs them
// (play.js store lane, prompt.js prompt lane and lore, play.js regexDisplay).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  regexFromString, runScript, applyScripts, normalizeScript, scriptsFrom, mergeScripts, collectScripts,
  characterScripts, setCharacterScripts, setCharacterAllowed, characterAllowed, tryScript, escapeForPattern, REGEX_PLACEMENT as P
} from '../app/js/core/regex.js';
import { playTurn, startSession, regexDisplay, regexStore } from '../app/js/core/play.js';
import { buildProse, regexMacros } from '../app/js/core/prompt.js';
import { newProject, newEntry, newSession, newMsg, msgText } from '../app/js/core/schema.js';
import { importSTPreset } from '../app/js/core/cards-lore.js';
import { personasFromSettings } from '../app/js/core/st-import.js';
import { scriptedContext } from './fixtures/engine-helpers.js';

const script = (over = {}) => normalizeScript({ scriptName: 's', findRegex: '', replaceString: '', placement: [P.AI_OUTPUT], ...over });
const allText = (req) => req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');

test('regexFromString follows SillyTavern: /pattern/flags, plain text, bad flags, invalid', () => {
  assert.deepEqual([regexFromString('/a+b/gi').source, regexFromString('/a+b/gi').flags], ['a+b', 'gi']);
  assert.equal(regexFromString('plain words').source, 'plain words');
  assert.equal(regexFromString('/x/zz').source, '\\/x\\/zz', 'invalid flags: the whole text is the pattern');
  assert.equal(regexFromString('/(unclosed/g'), null);
  assert.equal(regexFromString(''), null);
});

test('runScript: groups, named groups, {{match}}, trim strings, macros after the groups', () => {
  const macros = (t, o = {}) => t.replace(/\{\{char\}\}/g, o.charName || 'Mara').replace(/\{\{user\}\}/g, 'Kit');
  assert.equal(runScript(script({ findRegex: '/(\\w+) (\\w+)/', replaceString: '$2 $1' }), 'hello world'), 'world hello');
  assert.equal(runScript(script({ findRegex: '/(?<a>\\d+)-(?<b>\\d+)/g', replaceString: '$<b>:$<a>' }), '1-2 3-4'), '2:1 4:3');
  assert.equal(runScript(script({ findRegex: '/\\*[^*]+\\*/g', replaceString: '<i>{{match}}</i>', trimStrings: ['*'] }), 'a *b* c'), 'a <i>b</i> c');
  assert.equal(runScript(script({ findRegex: '/NAME/g', replaceString: '{{char}} and {{user}}' }), 'NAME', { macros }), 'Mara and Kit');
  assert.equal(runScript(script({ findRegex: '/x/', replaceString: '$3' }), 'x'), '', 'a missing group is empty');
  assert.equal(runScript(script({ findRegex: '/x/', replaceString: 'y', disabled: true }), 'x'), 'x');
});

test('find-pattern macros: raw and escaped', () => {
  const macros = (t, o = {}) => t.replace(/\{\{char\}\}/g, o.escape ? o.escape('A.B') : 'A.B');
  const raw = script({ findRegex: '/{{char}}/g', replaceString: 'X', substituteRegex: 1 });
  const esc = script({ findRegex: '/{{char}}/g', replaceString: 'X', substituteRegex: 2 });
  assert.equal(runScript(raw, 'A.B ACB', { macros }), 'X X', 'raw: the dot is a wildcard');
  assert.equal(runScript(esc, 'A.B ACB', { macros }), 'X ACB', 'escaped: the dot is literal');
  assert.equal(escapeForPattern('a.b(c)\n'), 'a\\.b\\(c\\)\\n');
});

test('lanes: store runs neither-only scripts; display only display-only; prompt only prompt-only', () => {
  const list = [
    script({ scriptName: 'both', findRegex: '/a/g', replaceString: 'A' }),
    script({ scriptName: 'md', findRegex: '/b/g', replaceString: 'B', markdownOnly: true }),
    script({ scriptName: 'pr', findRegex: '/c/g', replaceString: 'C', promptOnly: true })
  ];
  assert.equal(applyScripts(list, 'abc', P.AI_OUTPUT), 'Abc');
  assert.equal(applyScripts(list, 'abc', P.AI_OUTPUT, { isMarkdown: true }), 'aBc');
  assert.equal(applyScripts(list, 'abc', P.AI_OUTPUT, { isPrompt: true }), 'abC');
  assert.equal(applyScripts(list, 'abc', P.USER_INPUT), 'abc', 'wrong placement');
});

test('edit and depth limits', () => {
  const noEdit = script({ findRegex: '/a/g', replaceString: 'A', runOnEdit: false });
  assert.equal(applyScripts([noEdit], 'a', P.AI_OUTPUT, { isEdit: true }), 'a');
  assert.equal(applyScripts([noEdit], 'a', P.AI_OUTPUT), 'A');
  const deep = script({ findRegex: '/a/g', replaceString: 'A', promptOnly: true, minDepth: 2, maxDepth: 3 });
  assert.deepEqual([0, 1, 2, 3, 4].map((depth) => applyScripts([deep], 'a', P.AI_OUTPUT, { isPrompt: true, depth })), ['a', 'a', 'A', 'A', 'a']);
  assert.equal(applyScripts([deep], 'a', P.AI_OUTPUT, { isPrompt: true }), 'A', 'no depth given: limits do not apply');
});

test('scriptsFrom reads every SillyTavern shape; merge replaces by id', () => {
  const one = { id: 'r1', scriptName: 'one', findRegex: '/x/', replaceString: 'y', placement: [2, 4, 9] };
  assert.equal(scriptsFrom(one)[0].scriptName, 'one');
  assert.deepEqual(scriptsFrom(one)[0].placement, [2], 'retired and unknown placements are dropped');
  assert.equal(scriptsFrom([one, { nonsense: true }]).length, 1);
  assert.equal(scriptsFrom({ data: { extensions: { regex_scripts: [one] } } }).length, 1, 'a V2 card');
  assert.equal(scriptsFrom({ extensions: { regex_scripts: [one] } }).length, 1, 'a preset');
  const m = mergeScripts([one], [{ ...one, replaceString: 'z' }, { id: 'r2', scriptName: 'two', findRegex: 'q' }]);
  assert.deepEqual([m.added, m.replaced, m.list.length, m.list[0].replaceString], [1, 1, 2, 'z']);
  assert.equal(normalizeScript({ scriptName: 'n' }).runOnEdit, true);
});

test('scopes: global, world, then allowed preset and character scripts', () => {
  const p = newProject({ title: 'T' });
  const ch = newEntry('character', { id: 'ent_a', name: 'A' });
  setCharacterScripts(ch, [{ id: 'c', scriptName: 'char', findRegex: 'c', placement: [2] }]);
  p.codex.push(ch);
  p.settings.regexScripts = [{ id: 'w', scriptName: 'world', findRegex: 'w', placement: [2] }];
  const settings = { regexScripts: [{ id: 'g', scriptName: 'global', findRegex: 'g', placement: [2] }] };
  const stack = { regexScripts: [{ id: 's', scriptName: 'stack', findRegex: 's', placement: [2] }], regexAllowed: false };
  assert.deepEqual(collectScripts({ settings, project: p, stack, character: ch }).map((s) => s.id), ['g', 'w'], 'not allowed yet');
  stack.regexAllowed = true;
  setCharacterAllowed(p, 'ent_a', true);
  assert.equal(characterAllowed(p, 'ent_a'), true);
  assert.deepEqual(collectScripts({ settings, project: p, stack, character: ch }).map((s) => s.id), ['g', 'w', 's', 'c']);
  assert.equal(characterScripts(ch)[0].scriptName, 'char');
  setCharacterAllowed(p, 'ent_a', false);
  assert.equal(characterAllowed(p, 'ent_a'), false);
});

test('tryScript previews and names an invalid pattern', () => {
  assert.deepEqual(tryScript({ findRegex: '/o/g', replaceString: '0' }, 'foo'), { ok: true, out: 'f00', error: '' });
  assert.equal(tryScript({ findRegex: '/(/' }, 'x').ok, false);
});

function chatWorld() {
  const p = newProject({ title: 'Regex world' });
  const mara = newEntry('character', { id: 'ent_mara', name: 'Mara', summary: 'A smith.', fields: { firstMessage: 'Hello “traveller”.' } });
  p.codex.push(mara);
  return { p, mara };
}

test('play: the store lane changes what is kept; greetings too; the prompt lane only what is sent', async () => {
  const { p } = chatWorld();
  const regexScripts = [
    { id: 'q', scriptName: 'curly', findRegex: '/[“”]/g', replaceString: '"', placement: [P.AI_OUTPUT] },
    { id: 'u', scriptName: 'shout', findRegex: '/!+/g', replaceString: '!', placement: [P.USER_INPUT] },
    { id: 'o', scriptName: 'ooc', findRegex: '/\\(OOC:[^)]*\\)\\s*/g', replaceString: '', placement: [P.USER_INPUT], promptOnly: true }
  ];
  const { ctx, requests } = scriptedContext(() => 'She says “fine”.', { settings: { regexScripts } });
  const s = await startSession(ctx, p, { mode: 'chat', castIds: ['ent_mara'], persona: { name: 'Kit' } });
  assert.equal(msgText(s.messages[0]), 'Hello "traveller".', 'the greeting ran the reply script');
  await playTurn(ctx, p, s, { input: 'Hi!!! (OOC: keep it short) Any work?', inputMode: 'say' });
  const player = s.messages.find((m) => m.role === 'player');
  assert.equal(msgText(player), 'Hi! (OOC: keep it short) Any work?', 'stored: store lane ran, prompt-only did not');
  assert.equal(msgText(s.messages[s.messages.length - 1]), 'She says "fine".');
  const sent = allText(requests[requests.length - 1]);
  assert.ok(!sent.includes('OOC: keep it short'), 'the prompt-only script removed the OOC from what was sent');
  assert.ok(sent.includes('Any work?'));
});

test('prompt lane depth counts chat messages only; lore entries take prompt-only lore scripts', () => {
  const { p } = chatWorld();
  p.codex.push(newEntry('lore', { id: 'ent_lore', name: 'Forge', summary: 'The forge burns SECRET coal.', keys: ['forge'], tags: [] }));
  const s = newSession({ mode: 'chat', castIds: ['ent_mara'], persona: { name: 'Kit' } });
  s.messages.push(newMsg('player', 'old line', { inputMode: 'say' }), newMsg('character', 'the forge is hot', { charId: 'ent_mara' }), newMsg('player', 'new line', { inputMode: 'say' }));
  p.play.sessions.push(s);
  const regexGlobal = [
    { id: 'd', scriptName: 'deep', findRegex: '/line/g', replaceString: 'LINE', placement: [P.USER_INPUT], promptOnly: true, minDepth: 1 },
    { id: 'l', scriptName: 'lore', findRegex: '/SECRET/g', replaceString: 'black', placement: [P.WORLD_INFO], promptOnly: true }
  ];
  const built = buildProse({ project: p, taskId: 'play.turn', session: s, castIds: ['ent_mara'], regexGlobal });
  const text = built.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  assert.ok(text.includes('old LINE'), 'depth 2 is past minDepth 1');
  assert.ok(text.includes('new line'), 'depth 0 is not');
  assert.equal(msgText(s.messages[0]), 'old line', 'the stored chat is untouched');
  assert.ok(text.includes('black coal') && !text.includes('SECRET'), 'the lore entry fired and its prompt-only script ran');
});

test('display lane: drawn text only, with depth', () => {
  const { p } = chatWorld();
  const s = newSession({ mode: 'chat', castIds: ['ent_mara'] });
  const a = newMsg('character', 'a <b>bold</b> line', { charId: 'ent_mara' });
  const b = newMsg('player', 'hi');
  s.messages.push(a, b);
  const ctx = { settings: { regexScripts: [{ id: 'm', scriptName: 'strip tags', findRegex: '/<\\/?b>/g', replaceString: '', placement: [P.AI_OUTPUT], markdownOnly: true, maxDepth: 1 }] } };
  assert.equal(regexDisplay(ctx, p, s, a, msgText(a)), 'a bold line');
  assert.equal(msgText(a), 'a <b>bold</b> line');
  s.messages.push(newMsg('player', 'later'));
  assert.equal(regexDisplay(ctx, p, s, a, msgText(a), new Map()), 'a <b>bold</b> line', 'depth 2 is past maxDepth 1');
  assert.equal(regexStore(ctx, p, s, 'x <b>y</b>', P.AI_OUTPUT), 'x <b>y</b>', 'a display-only script never changes what is kept');
});

test('regexMacros expands the chat names, with a {{char}} override', () => {
  const { p, mara } = chatWorld();
  const s = newSession({ mode: 'chat', castIds: ['ent_mara'], persona: { name: 'Kit' } });
  const M = regexMacros(p, s, mara);
  assert.equal(M('{{char}} and {{user}}'), 'Mara and Kit');
  assert.equal(M('{{char}}', { charName: 'Other' }), 'Other');
  assert.equal(M('{{char}}', { escape: escapeForPattern, charName: 'A.B' }), 'A\\.B');
});

test('imports: a preset keeps its scripts (not allowed yet); settings.json brings the global ones', () => {
  const r = importSTPreset({ prompts: [], prompt_order: [], extensions: { regex_scripts: [{ id: 'p1', scriptName: 'preset one', findRegex: '/a/', placement: [2] }] } });
  assert.equal(r.stack.regexScripts[0].scriptName, 'preset one');
  assert.equal(r.stack.regexAllowed, false);
  const settings = JSON.parse(readFileSync(new URL('./fixtures/st-folder/data/default-user/settings.json', import.meta.url), 'utf8'));
  const proj = personasFromSettings(settings);
  assert.deepEqual(proj.regex.map((x) => x.id), ['rx-fixture-1', 'rx-fixture-2']);
  assert.equal(proj.regex[1].minDepth, 1);
  assert.equal('secret_extra' in proj.regex[0], false);
});

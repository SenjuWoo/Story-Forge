import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as jsonMod from '../app/js/core/json.js';
import { extractJson, coerceShape, looksLikeRefusal, JsonError, generateJson } from '../app/js/core/json.js';

test('exports the frozen names', () => {
  for (const n of ['extractJson', 'coerceShape', 'looksLikeRefusal', 'generateJson']) assert.equal(typeof jsonMod[n], 'function', n);
  assert.equal(typeof jsonMod.JsonError, 'function');
});

const ok = (text, expected, { repaired } = {}) => {
  const r = extractJson(text);
  assert.equal(r.ok, true, `${JSON.stringify(text)} -> ${r.error}`);
  assert.deepEqual(r.value, expected, JSON.stringify(text));
  if (repaired !== undefined) assert.equal(r.repaired, repaired, `repaired flag for ${JSON.stringify(text)}`);
  return r;
};

test('clean JSON is not marked repaired', () => {
  ok('{"a":1,"b":[true,null]}', { a: 1, b: [true, null] }, { repaired: false });
  ok('  [1, 2]  ', [1, 2], { repaired: false });
});

test('fenced JSON', () => {
  ok('Here you go:\n```json\n{"name": "Ann", "age": 30}\n```\nEnjoy!', { name: 'Ann', age: 30 });
  ok('```\n[{"a": 1}]\n```', [{ a: 1 }]);
  ok('```json\n{"name": "Ann", "tags": ["a", "b"', { name: 'Ann', tags: ['a', 'b'] }, { repaired: true });
});

test('preamble and trailing prose', () => {
  ok('Sure! Here is the character:\n{"name": "Bo", "role": "smuggler"}\nLet me know if you want changes.', { name: 'Bo', role: 'smuggler' });
  ok('[Note: draft] Final answer: {"ok": true}', { ok: true });
});

test('trailing commas and comments', () => {
  ok('{"a": 1, "b": [1, 2, ], }', { a: 1, b: [1, 2] }, { repaired: true });
  ok('{\n  // the name\n  "name": "Cy", /* block */ "n": 2\n}', { name: 'Cy', n: 2 });
});

test('single quotes, unquoted keys, smart quotes', () => {
  ok("{'name': 'Dee', 'motto': \"it's fine\"}", { name: 'Dee', motto: "it's fine" });
  ok("{'line': 'it's raining'}", { line: "it's raining" }, { repaired: true });
  ok('{name: "Eve", age: 41, alive: true, nick: null}', { name: 'Eve', age: 41, alive: true, nick: null });
  ok('{“name”: “Fay”, “note”: “she said ‘hi’”}', { name: 'Fay', note: 'she said ‘hi’' });
});

test('raw newlines inside strings and unescaped inner quotes', () => {
  ok('{"bio": "Line one\nLine two"}', { bio: 'Line one\nLine two' });
  ok('{"line": "He said "run" and left", "n": 1}', { line: 'He said "run" and left', n: 1 });
});

test('truncated output: mid-string, mid-array, mid-key, half-written values', () => {
  const r = ok('{"name": "Gus", "bio": "A tall man who', { name: 'Gus', bio: 'A tall man who' });
  assert.equal(r.truncated, true);
  ok('{"tags": ["brave", "loyal", "qu', { tags: ['brave', 'loyal', 'qu'] });
  ok('{"items": [1, 2, 3', { items: [1, 2, 3] });
  ok('{"name": "Hal", "ag', { name: 'Hal' });
  ok('{"name": "Hal", "age":', { name: 'Hal' });
  ok('{"name": "Hal", "alive": tr', { name: 'Hal' });
  ok('{"a": {"b": 1, "c": [{"d": "x"}, {"e":', { a: { b: 1, c: [{ d: 'x' }, {}] } });
  ok('[{"n": 1}, {"n": 2}, {"n"', [{ n: 1 }, { n: 2 }, {}]);
});

test('a truncated outer object is repaired, not replaced by an inner complete one', () => {
  ok('{"cast": [{"name": "Ivy"}], "world": {"name": "Ost"}, "plot": "The', {
    cast: [{ name: 'Ivy' }], world: { name: 'Ost' }, plot: 'The'
  });
});

test('array root', () => {
  ok('Characters:\n[{"name": "Jo"}, {"name": "Kai"}]', [{ name: 'Jo' }, { name: 'Kai' }]);
});

test('Python literals and bare-word values', () => {
  ok("{'a': True, 'b': None, 'c': False}", { a: true, b: null, c: false });
  ok('{mood: happy, n: 3}', { mood: 'happy', n: 3 });
});

test('refusal text and junk are not JSON', () => {
  const r = extractJson("I'm sorry, but I can't help with that request.");
  assert.equal(r.ok, false);
  assert.ok(r.error);
  assert.equal(extractJson('').ok, false);
  assert.equal(extractJson(null).ok, false);
  assert.equal(extractJson('just words').ok, false);
});

test('looksLikeRefusal', () => {
  assert.equal(looksLikeRefusal("I'm sorry, but I can't continue this story."), true);
  assert.equal(looksLikeRefusal('I cannot create that content as it violates the guidelines.'), true);
  assert.equal(looksLikeRefusal('I can’t help with that.'), true);
  assert.equal(looksLikeRefusal('{"name": "Ann"}'), false);
  assert.equal(looksLikeRefusal("I'm sorry to hear that. {\"name\": \"Ann\", \"mood\": \"sad\"}"), false, 'apology with an answer');
  assert.equal(looksLikeRefusal('The knight said: I cannot go back. '.repeat(60)), false, 'long prose');
  assert.equal(looksLikeRefusal(''), false);
});

test('coerceShape fills, converts, wraps, keeps extras', () => {
  const shape = { name: 'string', age: 'number', alive: 'boolean', tags: ['string'], stats: { str: 'number' }, friends: [{ name: 'string' }] };
  const { value, problems } = coerceShape({ name: 42, age: '31', alive: 'yes', tags: 'brave', Stats: { str: '7' }, friends: [{}], extra: 'kept' }, shape);
  assert.deepEqual(value, {
    name: '42', age: 31, alive: true, tags: ['brave'], stats: { str: 7 }, friends: [{ name: '' }], extra: 'kept', Stats: { str: '7' }
  });
  assert.ok(problems.length >= 5);
  assert.ok(problems.some((p) => p.startsWith('stats: found as "Stats"')));
  const empty = coerceShape(undefined, { a: 'string', b: 'number', c: 'boolean', d: ['string'], e: { f: 'string' } });
  assert.deepEqual(empty.value, { a: '', b: 0, c: false, d: [], e: { f: '' } });
  assert.deepEqual(coerceShape([{ a: 1 }], { a: 'number' }).value, { a: 1 }, 'one-element array unwrapped');
  assert.deepEqual(coerceShape(5, 'string').value, '5');
  assert.deepEqual(coerceShape('x', 'any').value, 'x');
  assert.deepEqual(coerceShape({ n: '1,200' }, { n: 'number' }).value, { n: 1200 });
});

test('generateJson: first attempt garbage, second valid', async () => {
  const corrections = [];
  const outputs = ['Here is a story instead of JSON.', '```json\n{"title": "Night Market", "beats": ["arrive", "meet"]}\n```'];
  const r = await generateJson({
    run: async (correction) => {
      corrections.push(correction);
      return outputs.shift();
    },
    shape: { title: 'string', beats: ['string'], tone: 'string' }
  });
  assert.equal(r.attempts, 2);
  assert.deepEqual(r.value, { title: 'Night Market', beats: ['arrive', 'meet'], tone: '' });
  assert.equal(corrections[0], null);
  assert.match(corrections[1], /not valid JSON/);
  assert.match(r.raw, /Night Market/);
});

test('generateJson: refusal and validate() trigger corrective retries', async () => {
  const outputs = ["I'm sorry, but I can't write that.", '{"name": ""}', '{"name": "Lux"}'];
  const corrections = [];
  const r = await generateJson({
    run: async (c) => {
      corrections.push(c);
      return outputs.shift();
    },
    retries: 2,
    validate: (v) => (v.name ? null : 'name is empty')
  });
  assert.equal(r.attempts, 3);
  assert.deepEqual(r.value, { name: 'Lux' });
  assert.match(corrections[1], /declined/);
  assert.match(corrections[1], /I'm sorry/);
  assert.match(corrections[2], /name is empty/);
});

test('generateJson: all attempts bad -> JsonError carrying raw', async () => {
  let calls = 0;
  await assert.rejects(
    generateJson({ run: async () => { calls++; return `nope ${calls}`; }, retries: 1 }),
    (e) => {
      assert.ok(e instanceof JsonError);
      assert.equal(e.code, 'json');
      assert.equal(e.raw, 'nope 2');
      assert.equal(e.attempts, 2);
      return true;
    }
  );
  assert.equal(calls, 2);
});

test('generateJson: errors from run propagate unchanged', async () => {
  const boom = Object.assign(new Error('rate limited'), { code: 'rate_limit' });
  await assert.rejects(generateJson({ run: async () => { throw boom; } }), (e) => e === boom);
});

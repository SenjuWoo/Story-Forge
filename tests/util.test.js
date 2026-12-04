import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../app/js/core/util.js';
import {
  uid, clamp, deepClone, createRng, estimateTokens, renderMacros, nowIso, sleep, wordCount, truncateToTokens
} from '../app/js/core/util.js';

test('exports the frozen names', () => {
  for (const n of ['uid', 'clamp', 'deepClone', 'createRng', 'estimateTokens', 'renderMacros', 'nowIso', 'sleep', 'wordCount', 'truncateToTokens']) {
    assert.equal(typeof util[n], 'function', n);
  }
});

test('uid: prefix + 12 chars [a-z0-9], unique', () => {
  const a = uid();
  assert.match(a, /^[a-z0-9]{12}$/);
  assert.match(uid('prj_'), /^prj_[a-z0-9]{12}$/);
  const set = new Set(Array.from({ length: 2000 }, () => uid()));
  assert.equal(set.size, 2000);
});

test('clamp', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-1, 0, 3), 0);
  assert.equal(clamp(2, 0, 3), 2);
  assert.equal(clamp(NaN, 1, 3), 1);
});

test('deepClone copies nested data, keeps functions, handles cycles', () => {
  const fn = () => 1;
  const src = { a: [1, { b: 2 }], d: new Date(0), u: new Uint8Array([1, 2]), fn, m: new Map([[1, { x: 1 }]]) };
  src.self = src;
  const c = deepClone(src);
  assert.notEqual(c, src);
  assert.deepEqual(c.a, src.a);
  assert.notEqual(c.a[1], src.a[1]);
  assert.equal(c.d.getTime(), 0);
  assert.notEqual(c.u, src.u);
  assert.equal(c.fn, fn);
  assert.equal(c.self, c);
  assert.deepEqual(c.m.get(1), { x: 1 });
});

test('createRng: deterministic, resumable through state', () => {
  const a = createRng(42);
  const b = createRng(42);
  const seqA = [a.next(), a.next(), a.next()];
  assert.deepEqual(seqA, [b.next(), b.next(), b.next()]);
  for (const v of seqA) assert.ok(v >= 0 && v < 1);
  const saved = a.state;
  const next1 = a.next();
  const c = createRng(1);
  c.state = saved;
  assert.equal(c.next(), next1);
  assert.equal(typeof saved, 'number');
  assert.ok(saved >= 0 && saved <= 0xffffffff);
  // string seeds work and differ from each other
  assert.notEqual(createRng('alpha').next(), createRng('beta').next());
});

test('createRng helpers', () => {
  const r = createRng(7);
  for (let i = 0; i < 200; i++) {
    const n = r.int(5);
    assert.ok(Number.isInteger(n) && n >= 0 && n < 5);
  }
  assert.equal(r.pick([]), undefined);
  assert.ok(['x', 'y'].includes(r.pick(['x', 'y'])));
  assert.equal(r.chance(0), false);
  assert.equal(r.chance(1), true);
  const arr = [1, 2, 3, 4, 5, 6];
  const sh = r.shuffle(arr);
  assert.deepEqual(arr, [1, 2, 3, 4, 5, 6], 'input untouched');
  assert.deepEqual([...sh].sort(), arr);
});

test('estimateTokens', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens(null), 0);
  assert.equal(estimateTokens('abcd'), 2);
  assert.equal(estimateTokens('x'.repeat(36)), 10);
});

test('renderMacros', () => {
  assert.equal(renderMacros('Hi {{user}}, I am {{char}}.', { user: 'Ann', char: 'Bo' }), 'Hi Ann, I am Bo.');
  assert.equal(renderMacros('{{unknown}} stays', {}), '{{unknown}} stays');
  assert.equal(renderMacros('a{{// note\nmore}}b', {}), 'ab');
  assert.equal(renderMacros('{{ Char }}', { char: 'Bo' }), 'Bo', 'case-insensitive, trimmed');
  assert.equal(renderMacros('{{n}}', { n: () => 3 }), '3');
  assert.equal(renderMacros('{{x}}', { x: undefined }), '{{x}}');
  assert.equal(renderMacros('', {}), '');
});

test('nowIso is an ISO string', () => {
  const s = nowIso();
  assert.equal(new Date(s).toISOString(), s);
});

test('sleep resolves and rejects on abort', async () => {
  await sleep(1);
  const ctl = new AbortController();
  const p = sleep(10000, ctl.signal);
  ctl.abort();
  await assert.rejects(p, (e) => e.code === 'aborted' && e.name === 'AbortError');
  await assert.rejects(sleep(5, ctl.signal), (e) => e.code === 'aborted');
});

test('wordCount', () => {
  assert.equal(wordCount(''), 0);
  assert.equal(wordCount('  one two\nthree  '), 3);
  assert.equal(wordCount('猫が好き'), 4, 'each CJK character counts');
  assert.equal(wordCount('Hello 世界'), 3);
});

test('truncateToTokens keeps the start and cuts on an edge', () => {
  const text = 'First sentence here. Second sentence follows. Third one is longer than the rest of them.';
  assert.equal(truncateToTokens(text, 1000), text);
  assert.equal(truncateToTokens(text, 0), '');
  const out = truncateToTokens(text, 14); // ~50 chars
  assert.ok(out.length <= 50);
  assert.ok(text.startsWith(out));
  assert.match(out, /\.$/, 'ends on a sentence edge');
});

test('truncateToTokens from end keeps the ending', () => {
  const text = 'Para one is old.\n\nPara two is newer.\n\nPara three is the newest of all.';
  const out = truncateToTokens(text, 15, { from: 'end' });
  assert.ok(text.endsWith(out));
  assert.ok(out.length <= 54);
  assert.ok(out.startsWith('Para'), `starts on an edge: ${JSON.stringify(out)}`);
});

test('importing util has no side effects and needs no DOM', async () => {
  assert.equal(typeof globalThis.window, 'undefined');
  const m = await import('../app/js/core/util.js?again');
  assert.equal(typeof m.uid, 'function');
});

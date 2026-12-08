// 0.5.0 sampler parity: SillyTavern's extended samplers are imported, kept and sent only where
// the provider takes them (core/samplers.js, llm.js buildChatBody, cards-lore.js, st-import.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extendedFromSillyTavern, applyExtendedSamplers, stList, EXTENDED_SAMPLERS } from '../app/js/core/samplers.js';
import { buildChatBody } from '../app/js/core/llm.js';
import { importSTPreset } from '../app/js/core/cards-lore.js';

// The shape of a SillyTavern text-completion settings file (values as SillyTavern saves them).
const TEXTGEN = {
  temp: 1.1, top_p: 1, top_k: 0, typical_p: 1, tfs: 1, top_a: 0, min_p: 0.05, rep_pen: 1.05,
  rep_pen_range: 2048, rep_pen_slope: 1, epsilon_cutoff: 0, eta_cutoff: 0, mirostat_mode: 0,
  mirostat_tau: 5, mirostat_eta: 0.1, dry_multiplier: 0.8, dry_base: 1.75, dry_allowed_length: 2,
  dry_sequence_breakers: '["\\n", ":", "\\"", "*"]', xtc_threshold: 0.1, xtc_probability: 0,
  smoothing_factor: 0, smoothing_curve: 1, dynatemp: true, min_temp: 0.6, max_temp: 1.4,
  dynatemp_exponent: 1, nsigma: 0, banned_tokens: 'ministrations\nshivers down', genamt: 500
};

test('neutral values are dropped, set ones kept, lists parsed', () => {
  const out = extendedFromSillyTavern(TEXTGEN);
  assert.equal(out.typical_p, undefined, 'typical_p 1 is off');
  assert.equal(out.tfs, undefined);
  assert.equal(out.top_a, undefined);
  assert.equal(out.mirostat_mode, undefined);
  assert.equal(out.mirostat_tau, undefined, 'a dependent value goes with its switch');
  assert.equal(out.xtc_threshold, undefined, 'XTC off: its threshold is not kept');
  assert.equal(out.repetition_penalty_range, 2048);
  assert.equal(out.dry_multiplier, 0.8);
  assert.equal(out.dry_base, 1.75);
  assert.deepEqual(out.dry_sequence_breakers, ['\n', ':', '"', '*']);
  assert.deepEqual(out.banned_strings, ['ministrations', 'shivers down']);
  assert.equal(out.dynatemp, true);
  assert.equal(out.min_temp, 0.6);
  assert.equal(out.max_temp, 1.4);
});

test('stList takes arrays, JSON strings and lines', () => {
  assert.deepEqual(stList(['a', '', 'b']), ['a', 'b']);
  assert.deepEqual(stList('["x","y"]'), ['x', 'y']);
  assert.deepEqual(stList('one\n two \n'), ['one', 'two']);
  assert.equal(stList(''), null);
  assert.equal(stList(3), null);
});

test('local servers get every set field under all names; dynamic temperature centres', () => {
  const params = { temperature: 1, ...extendedFromSillyTavern(TEXTGEN) };
  const body = buildChatBody({ provider: { kind: 'openai' }, messages: [], params }, false);
  assert.equal(body.dry_multiplier, 0.8);
  assert.equal(body.repeat_last_n, 2048);
  assert.equal(body.repetition_penalty_range, 2048);
  assert.deepEqual(body.banned_strings, ['ministrations', 'shivers down']);
  assert.equal(body.dynamic_temperature, true);
  assert.equal(body.dynatemp_low, 0.6);
  assert.equal(body.dynatemp_high, 1.4);
  assert.ok(Math.abs(body.dynatemp_range - 0.4) < 1e-9);
  assert.equal(body.temperature, 1, 'centre of 0.6..1.4');
});

test('OpenRouter gets Top A only; AI Horde none; unset fields are never sent', () => {
  const params = { top_a: 0.2, dry_multiplier: 0.8, xtc_probability: 0.5, xtc_threshold: 0.1 };
  const or = buildChatBody({ provider: { kind: 'openrouter' }, messages: [], params }, false);
  assert.equal(or.top_a, 0.2);
  assert.equal(or.dry_multiplier, undefined);
  const horde = buildChatBody({ provider: { kind: 'horde' }, messages: [], params }, false);
  assert.equal(horde.top_a, undefined);
  const plain = buildChatBody({ provider: { kind: 'openai' }, messages: [], params: { temperature: 0.9 } }, false);
  for (const p of EXTENDED_SAMPLERS) for (const n of p.send) assert.equal(plain[n], undefined, n);
});

test('a dependent field is not sent without its switch', () => {
  const body = applyExtendedSamplers({}, { mirostat_tau: 5, dry_base: 1.75 }, 'openai');
  assert.deepEqual(body, {});
});

test('a chat-completion preset import keeps Top A', () => {
  const r = importSTPreset({ prompts: [], prompt_order: [], temperature: 1, top_a: 0.3, openai_max_tokens: 900 });
  assert.equal(r.sampler.top_a, 0.3);
  assert.equal(r.sampler.max_tokens, 900);
});

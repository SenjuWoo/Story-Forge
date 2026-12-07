// Per-mode presets (0.4.4): writing, chat, adventure and voice calls each carry their own
// stack, sampler and style. Null lane settings fall back (stacks to their built-in default,
// samplers/styles to the writing setting), so older projects keep their exact behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProse, resolveSamplerId, resolveStyleId } from '../app/js/core/prompt.js';
import { buildChatBody } from '../app/js/core/llm.js';
import { importSTPreset } from '../app/js/core/cards-lore.js';
import { newProject, migrateProject, newEntry, newSession } from '../app/js/core/schema.js';
import { createPresets } from '../app/js/core/presets.js';
import { STACKS, SAMPLERS } from '../app/js/data/index.js';

const chat = { mode: 'chat' };
const call = { mode: 'chat', call: true };
const adventure = { mode: 'adventure' };

test('resolveSamplerId: one sampler per lane, unset lanes follow the writing sampler', () => {
  const base = { samplerId: 'precise' };
  assert.equal(resolveSamplerId(base, null), 'precise');
  assert.equal(resolveSamplerId(base, chat), 'precise', 'unset chat lane follows writing');
  assert.equal(resolveSamplerId(base, adventure), 'precise');
  assert.equal(resolveSamplerId(base, call), 'precise');
  const lanes = { samplerId: 'precise', chatSamplerId: 'woojuice-chat', playSamplerId: 'creative', callSamplerId: 'woojuice-speech' };
  assert.equal(resolveSamplerId(lanes, null), 'precise', 'writing untouched by the lanes');
  assert.equal(resolveSamplerId(lanes, chat), 'woojuice-chat');
  assert.equal(resolveSamplerId(lanes, adventure), 'creative');
  assert.equal(resolveSamplerId(lanes, call), 'woojuice-speech');
  const noCall = { samplerId: 'precise', chatSamplerId: 'woojuice-chat' };
  assert.equal(resolveSamplerId(noCall, call), 'woojuice-chat', 'a call without its own sampler rides the chat lane');
  assert.equal(resolveSamplerId({}, chat), null);
  assert.equal(resolveSamplerId(undefined, chat), null);
});

test('resolveStyleId: chat and adventure styles are independent of the writing style', () => {
  const base = { styleId: 'noir' };
  assert.equal(resolveStyleId(base, null), 'noir');
  assert.equal(resolveStyleId(base, chat), 'noir', 'unset chat style follows writing');
  const lanes = { styleId: 'noir', chatStyleId: 'pulp', playStyleId: 'gothic' };
  assert.equal(resolveStyleId(lanes, null), 'noir');
  assert.equal(resolveStyleId(lanes, chat), 'pulp');
  assert.equal(resolveStyleId(lanes, adventure), 'gothic');
  assert.equal(resolveStyleId(lanes, call), 'pulp', 'voice calls share the chat style lane');
});

test('schema: lane settings default to null and survive migration of an older project', () => {
  const p = newProject({});
  for (const k of ['chatStackId', 'playStackId', 'chatSamplerId', 'playSamplerId', 'callSamplerId', 'chatStyleId', 'playStyleId']) {
    assert.equal(p.settings[k], null, k);
  }
  const migrated = migrateProject({ title: 'Old', settings: { samplerId: 'precise', styleId: 'noir', stackId: 'novelist' } });
  assert.equal(migrated.settings.samplerId, 'precise', 'writing picks preserved');
  assert.equal(migrated.settings.chatSamplerId, null, 'lanes unset, so behaviour is unchanged');
  assert.equal(migrated.settings.chatStackId, null);
});

test('built-in WooJuice chat samplers carry the curated JSON values', () => {
  const byId = (id) => SAMPLERS.find((s) => s.id === id);
  assert.deepEqual(byId('woojuice-chat').params, { temperature: 1, top_p: 0.95, reasoning_effort: 'low' });
  assert.deepEqual(byId('woojuice-speech').params, { temperature: 1, top_p: 0.95, reasoning_effort: 'medium' });
  assert.deepEqual(byId('woojuice').params, { temperature: 1, top_p: 0.95 }, 'the writing sampler stays effort-free');
});

test('chat stack: the style slot is off by default and speaks the chat style when turned on', () => {
  const stack = STACKS.find((s) => s.id === 'chat');
  const slot = stack.blocks.find((b) => b.kind === 'slot' && b.slot === 'style');
  assert.ok(slot, 'chat stack carries a style slot');
  assert.equal(slot.enabled, false, 'off by default: WooJuice chat has no prose-style block');

  const maren = newEntry('character', { name: 'Maren Holt', summary: 'Runs the pub.' });
  const p = newProject({
    title: 'T',
    settings: { styleId: 'noir', chatStyleId: 'pulp', ratingId: 'adult' }
  });
  p.codex.push(maren);
  const session = newSession({ mode: 'chat', castIds: [maren.id] });
  const textOf = (built) => built.messages.map((m) => String(m.content || '')).join('\n');

  const reg = createPresets();
  const off = buildProse({ project: p, presets: reg, taskId: 'play.reply', session, vars: { input: 'hi' } });
  assert.ok(!textOf(off).includes('Hard-boiled voice'), 'writing style never leaks into a default chat');
  assert.ok(!textOf(off).includes('Short paragraphs, strong verbs'), 'chat style slot off: nothing speaks');

  const chatStack = structuredClone(stack);
  chatStack.blocks.find((b) => b.kind === 'slot' && b.slot === 'style').enabled = true;
  reg.upsert('stack', chatStack);
  const on = buildProse({ project: p, presets: reg, taskId: 'play.reply', session, vars: { input: 'hi' } });
  assert.ok(textOf(on).includes('Short paragraphs, strong verbs'), 'the chat lane style (pulp) speaks');
  assert.ok(!textOf(on).includes('Hard-boiled voice'), 'the writing style (noir) stays out');
});

test('buildChatBody: reasoning_effort maps per provider and stays absent when unset', () => {
  const orBody = buildChatBody({ provider: { kind: 'openrouter' }, model: 'm', messages: [], params: { reasoning_effort: 'low' } }, false);
  assert.deepEqual(orBody.reasoning, { effort: 'low' });
  assert.equal(orBody.reasoning_effort, undefined, 'OpenRouter takes reasoning.effort, not the flat field');

  const explicit = buildChatBody({
    provider: { kind: 'openrouter' }, model: 'm', messages: [], reasoning: { effort: 'high' }, params: { reasoning_effort: 'low' }
  }, false);
  assert.deepEqual(explicit.reasoning, { effort: 'high' }, 'an explicit request.reasoning wins over the sampler');

  const local = buildChatBody({ provider: { kind: 'custom' }, model: 'm', messages: [], params: { reasoning_effort: 'medium' } }, false);
  assert.equal(local.reasoning_effort, 'medium', 'other OpenAI-compatible servers get the flat field');
  assert.equal(local.reasoning, undefined);

  const none = buildChatBody({ provider: { kind: 'custom' }, model: 'm', messages: [], params: { temperature: 1 } }, false);
  assert.equal(none.reasoning_effort, undefined);
  assert.equal(none.reasoning, undefined);
});

test('importSTPreset: a SillyTavern preset keeps its reasoning effort in the sampler half', () => {
  const { sampler } = importSTPreset({
    name: 'WooJuice V12.1', temperature: 1, top_p: 0.95, reasoning_effort: 'low', openai_max_tokens: 40000,
    prompts: [], prompt_order: []
  });
  assert.equal(sampler.temperature, 1);
  assert.equal(sampler.top_p, 0.95);
  assert.equal(sampler.reasoning_effort, 'low');
  assert.equal(sampler.max_tokens, 40000);
});

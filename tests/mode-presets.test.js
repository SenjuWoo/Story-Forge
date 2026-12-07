// Per-mode presets (0.4.4): writing, chat, adventure and voice calls each carry their own
// stack, sampler and style. Null lane settings fall back (stacks to their built-in default,
// samplers/styles to the writing setting), so older projects keep their exact behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProse, explicitLaneSamplerId, presetLane, resolveSamplerId, resolveStyleId, resolveStack } from '../app/js/core/prompt.js';
import { buildChatBody, configureLLM } from '../app/js/core/llm.js';
import { createContext } from '../app/js/core/context.js';
import { fakeFetch, streamResponse, jsonResponse, sse, delta } from './fixtures/http.js';
import { importSTPreset } from '../app/js/core/cards-lore.js';
import { newProject, migrateProject, newEntry, newSession, newAppSettings } from '../app/js/core/schema.js';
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

test('presetLane (0.4.6): sessions first, then the vn/sim/rpg task families', () => {
  assert.equal(presetLane('play.reply', chat), 'chat');
  assert.equal(presetLane('play.reply', call), 'call');
  assert.equal(presetLane('play.turn', adventure), 'play');
  assert.equal(presetLane('rpg.turn', adventure), 'rpg');
  assert.equal(presetLane('rpg.adjudicate', adventure), 'rpg');
  assert.equal(presetLane('sim.novelise', null), 'sim');
  assert.equal(presetLane('sim.tick', null), 'sim');
  assert.equal(presetLane('vn.script', null), 'vn');
  assert.equal(presetLane('write.continue', null), 'write');
  assert.equal(presetLane(undefined, undefined), 'write');
});

test('resolveSamplerId (0.4.6): vn, sim and rpg lanes fall back to the writing sampler', () => {
  const base = { samplerId: 'precise' };
  for (const t of ['vn.script', 'sim.tick', 'rpg.turn']) assert.equal(resolveSamplerId(base, null, t), 'precise', t);
  const lanes = {
    samplerId: 'precise', vnSamplerId: 'woojuice-vn', simSamplerId: 'woojuice-sim',
    rpgSamplerId: 'woojuice-rpg', playSamplerId: 'creative'
  };
  assert.equal(resolveSamplerId(lanes, null, 'vn.script'), 'woojuice-vn');
  assert.equal(resolveSamplerId(lanes, null, 'sim.novelise'), 'woojuice-sim');
  assert.equal(resolveSamplerId(lanes, adventure, 'rpg.turn'), 'woojuice-rpg');
  assert.equal(resolveSamplerId(lanes, adventure, 'play.turn'), 'creative', 'adventure keeps the play lane');
  assert.equal(explicitLaneSamplerId(lanes, null, 'vn.script'), 'woojuice-vn');
  assert.equal(explicitLaneSamplerId(base, adventure, 'rpg.turn'), null, 'unset lane is not explicit');
  assert.equal(explicitLaneSamplerId(base, null, 'write.continue'), null, 'writing is never an explicit lane');
});

test('resolveStyleId (0.4.6): rpg and sim styles are independent', () => {
  const lanes = { styleId: 'noir', rpgStyleId: 'pulp', simStyleId: 'gothic' };
  assert.equal(resolveStyleId(lanes, adventure, 'rpg.turn'), 'pulp');
  assert.equal(resolveStyleId(lanes, null, 'sim.novelise'), 'gothic');
  assert.equal(resolveStyleId(lanes, adventure, 'play.turn'), 'noir', 'adventure falls back to writing style');
});

test('built-in 0.4.6 samplers and stacks carry the WooJuice values', () => {
  const byId = (id) => SAMPLERS.find((s) => s.id === id);
  assert.deepEqual(byId('woojuice-rpg').params, { temperature: 1, top_p: 0.95, reasoning_effort: 'low' });
  assert.deepEqual(byId('woojuice-vn').params, { temperature: 0.95, top_p: 0.95 });
  assert.deepEqual(byId('woojuice-sim').params, { temperature: 0.9, top_p: 0.95 });
  const rpg = STACKS.find((s) => s.id === 'rpg');
  const sim = STACKS.find((s) => s.id === 'worldsim');
  assert.ok(rpg.blocks.some((b) => String(b.content || '').includes('game master of a roleplaying game')));
  assert.ok(sim.blocks.some((b) => String(b.content || '').includes('dramatising what happened in a living world')));
  const reg = createPresets();
  const p = newProject({});
  assert.equal(resolveStack(reg, p, null, adventure, 'rpg.turn').id, 'rpg', 'RPG default');
  assert.equal(resolveStack(reg, p, null, null, 'sim.novelise').id, 'worldsim', 'living-world default');
  assert.equal(resolveStack(reg, p, null, adventure, 'play.turn').id, 'roleplay', 'adventure still the game master');
  p.settings.rpgStackId = 'chat';
  assert.equal(resolveStack(reg, p, null, adventure, 'rpg.turn').id, 'chat', 'an explicit RPG stack wins');
});

test('buildProse: RPG turns speak the RPG stack, living-world scenes the world stack', () => {
  const hero = newEntry('character', { name: 'Hero', summary: 'Brave.' });
  const p = newProject({ title: 'T', settings: { ratingId: 'adult' } });
  p.codex.push(hero);
  const session = newSession({ mode: 'adventure', castIds: [hero.id] });
  const textOf = (b) => b.messages.map((m) => String(m.content || '')).join('\n');
  const reg = createPresets();
  const rpg = buildProse({ project: p, presets: reg, taskId: 'rpg.turn', session, vars: { sheet: 'Hero HP 7' } });
  assert.ok(textOf(rpg).includes('game master of a roleplaying game'), 'RPG main speaks');
  assert.ok(!textOf(rpg).includes('every character except {{player}} in an interactive story'), 'the adventure GM main stays out');
  const sim = buildProse({ project: p, presets: reg, taskId: 'sim.novelise', vars: { events: 'Maren opened the inn.', focus: '', words: 200 } });
  assert.ok(textOf(sim).includes('dramatising what happened in a living world'), 'living-world main speaks');
  const written = buildProse({ project: p, presets: reg, taskId: 'write.continue', vars: {} });
  assert.ok(textOf(written).includes('author of an ongoing work of fiction'), 'writing still the author stack');
});

test('context: an explicit RPG lane sampler overrides the adjudicate task temperature', async () => {
  configureLLM();
  const mk = (settings) => {
    const chats = [];
    const f = fakeFetch((call) => {
      if (call.url.endsWith('/models')) return jsonResponse({ data: [{ id: 'm1', context_length: 8192 }] });
      chats.push(call);
      return streamResponse([sse([delta('{"roll":false}'), { id: 'g', choices: [{ finish_reason: 'stop' }] }])]);
    });
    const provider = { id: 'c1', kind: 'openai', name: 'Remote', baseUrl: 'https://llm.example.com/v1', streaming: true, headers: {} };
    const ctx = createContext({ settings: newAppSettings({ providers: [provider], roles: { utility: { providerId: 'c1', model: 'm1' } } }), fetchImpl: f });
    const project = newProject({ settings });
    return { ctx, chats, project };
  };
  const vars = { actor: 'Hero', action: 'looks around', stats: 'Might', recent: '' };
  const plain = mk({});
  await plain.ctx.run('rpg.adjudicate', { project: plain.project, vars });
  assert.equal(plain.chats[0].body.temperature, 0.2, 'unset lane: the task temperature stands');
  const lane = mk({ rpgSamplerId: 'precise' });
  await lane.ctx.run('rpg.adjudicate', { project: lane.project, vars });
  assert.equal(lane.chats[0].body.temperature, 0.7, 'explicit RPG lane (Precise) wins');
});

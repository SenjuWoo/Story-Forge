import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoHandler, createDemoProvider, hashString, DEMO_JSON_TASKS } from '../app/js/core/demo.js';
import { extractJson, coerceShape } from '../app/js/core/json.js';
import { projectMeta } from '../app/js/core/context-text.js';
import { createContext } from '../app/js/core/context.js';
import { projectFromStarter, forgeProject } from '../app/js/core/forge.js';
import { continueStory } from '../app/js/core/write.js';
import { startSession, playTurn } from '../app/js/core/play.js';
import { newAppSettings, entriesOfType, blockText, msgText } from '../app/js/core/schema.js';
import { providerFromTemplate } from '../app/js/core/llm-providers.js';
import { TASKS, STARTERS, MANGA_LAYOUTS, EXPRESSIONS } from '../app/js/data/index.js';

const project = projectFromStarter(STARTERS[0]);
const meta = projectMeta(project);
const castNames = meta.cast.map((c) => c.name);
const placeNames = meta.places;
const EXPR_IDS = EXPRESSIONS.map((e) => (typeof e === 'string' ? e : e.id));

const FULL_VARS = {
  count: 4, genres: 'Mystery', hint: 'a storm', premise: project.premise, imageNotes: '', castCount: 3, placeCount: 3,
  name: castNames[0], role: 'protagonist', oneLine: 'a stubborn keeper', notes: '', kind: 'pub', otherPlaces: placeNames.join(', '),
  focus: 'the harbour', direction: 'raise the stakes', selection: 'The fog came in at four.', topic: 'the ledger', text: project.premise,
  player: 'Ines', source: project.premise, castNames: castNames.join(', '), placeNames: placeNames.join(', '),
  expressions: EXPR_IDS.join(', '), lines: 8, layouts: MANGA_LAYOUTS.map((l) => l.id).join(', '), castVisuals: 'Maren: grey coat',
  style: 'ink', subject: castNames[0], names: castNames.join(', '), places: placeNames.join(', '), world: 'A harbour town',
  time: 'Day 1, 09:00', state: castNames.map((n) => `${n}: at home`).join('\n'), recent: '(nothing yet)', directorNote: '',
  place: placeNames[0], participants: castNames.slice(0, 2).join('\n'), reason: 'they meet', sheet: 'A keeper.', memories: '- saw a light'
};

const req = (task, vars, m = meta) => ({
  messages: [{ role: 'system', content: 'x' }, { role: 'user', content: 'y' }],
  meta: { task, kind: TASKS[task].kind, role: TASKS[task].role, shape: TASKS[task].shape, vars, project: m }
});

// One field per task that must come back non-empty.
const KEY = {
  'critic.check': (v) => v.verdict === 'ok' && Array.isArray(v.issues),
  'vision.read': (v) => v.subjects[0].label && v.situation && v.anchors.length,
  'idea.spark': (v) => v[0].title && v[0].premise,
  'forge.concept': (v) => v.title && v.cast[0].name && v.places[0].name && v.world.name,
  'forge.character': (v) => v.name && v.summary && v.appearance,
  'forge.location': (v) => v.name && v.description,
  'forge.lore': (v) => v[0].name && v[0].keys.length && v[0].body,
  'forge.outline': (v) => v[0].title && v[0].summary,
  'write.describe': (v) => v.sight[0] && v.sound[0],
  'write.brainstorm': (v) => v[0],
  'write.twist': (v) => v[0].twist,
  'write.suggest': (v) => v[0],
  'memory.chapter': (v) => v.title && v.summary,
  'play.suggest': (v) => v[0],
  'vn.script': (v) => v[0].type,
  'manga.page': (v) => v.layout && v.panels[0].visual,
  'image.prompt': (v) => v.prompt,
  'sim.setup': (v) => v[0].name && v[0].home,
  'sim.tick': (v) => v.actions[0].name && v.actions[0].activity,
  'sim.talk': (v) => v.lines[0].text && v.outcome,
  'sim.reflect': (v) => v.insights[0] && v.goal,
  'sim.event': (v) => v.event,
  'sim.society': (v) => Array.isArray(v.decisions) && v.event && typeof v.event === 'object',
  'sim.reply': (v) => v.reply && v.memory,
  'sim.suggest': (v) => v[0].label && v[0].kind,
  'sim.newcomer': (v) => v.name && v.summary && v.personality,
  'look.check': (v) => typeof v.hairColour === 'boolean' && typeof v.marks === 'boolean',
  'sim.directive': (v) => v.directive && v.line,
  'rpg.adjudicate': (v) => typeof v.roll === 'boolean' && typeof v.stat === 'string' && typeof v.advantage === 'string',
  'audio.music': (v) => v.tags && v.bpm > 0 && v.key,
  'audio.sfx': (v) => v.prompt && typeof v.loud === 'boolean'
};

const jsonTasks = Object.keys(TASKS).filter((k) => TASKS[k].kind === 'json');

test('the demo handler covers every json task in TASKS', () => {
  for (const id of jsonTasks) {
    assert.ok(DEMO_JSON_TASKS.includes(id), `builder for ${id}`);
    assert.ok(KEY[id], `test key for ${id}`);
  }
});

test('every json task: valid JSON, exact shape, key fields filled (full vars and empty vars)', () => {
  for (const id of jsonTasks) {
    for (const [label, vars, m] of [['full', FULL_VARS, meta], ['empty', {}, meta], ['no project', {}, undefined]]) {
      const raw = demoHandler(req(id, vars, m));
      const parsed = extractJson(raw);
      assert.ok(parsed.ok, `${id}/${label}: parses`);
      const { problems } = coerceShape(parsed.value, TASKS[id].shape);
      assert.deepEqual(problems, [], `${id}/${label}: shape`);
      assert.ok(KEY[id](parsed.value), `${id}/${label}: key fields`);
    }
  }
});

test('domain rules: character name honoured, vn steps valid, manga layout panel count, sim numbers in range', () => {
  const ch = JSON.parse(demoHandler(req('forge.character', FULL_VARS)));
  assert.equal(ch.name, castNames[0]);
  const vn = JSON.parse(demoHandler(req('vn.script', FULL_VARS)));
  const types = new Set(['bg', 'enter', 'narrate', 'say', 'exit', 'choice']);
  for (const s of vn) {
    assert.ok(types.has(s.type), s.type);
    if (s.type === 'say' || s.type === 'enter') assert.ok(castNames.includes(s.name), `vn name ${s.name}`);
    if (s.expression) assert.ok(EXPR_IDS.includes(s.expression), `expression ${s.expression}`);
    if (s.type === 'enter') assert.ok(['left', 'center', 'right'].includes(s.position));
  }
  assert.equal(vn[0].type, 'bg');
  assert.equal(vn[vn.length - 1].type, 'choice');
  assert.ok(vn[vn.length - 1].options.length >= 2);
  for (let i = 0; i < 12; i++) {
    const page = JSON.parse(demoHandler(req('manga.page', { ...FULL_VARS, direction: `page ${i}` })));
    const layout = MANGA_LAYOUTS.find((l) => l.id === page.layout);
    assert.ok(layout, `layout ${page.layout}`);
    assert.equal(page.panels.length, layout.panels.length);
  }
  const inRange = (n, lo, hi) => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
  const setup = JSON.parse(demoHandler(req('sim.setup', FULL_VARS)));
  assert.deepEqual(setup.map((a) => a.name).sort(), [...castNames].sort());
  for (const a of setup) {
    assert.ok(placeNames.includes(a.home) && placeNames.includes(a.work), `${a.name} home/work known`);
    for (const r of a.relations) {
      assert.ok(castNames.includes(r.name) && r.name !== a.name);
      for (const k of ['affinity', 'trust', 'attraction']) assert.ok(inRange(r[k], -100, 100), `setup ${k}`);
    }
  }
  const talk = JSON.parse(demoHandler(req('sim.talk', FULL_VARS)));
  for (const r of talk.relations) for (const k of ['affinity', 'trust', 'attraction']) assert.ok(inRange(r[k], -20, 20), `talk ${k}`);
  for (const mm of talk.memories) assert.ok(inRange(mm.importance, 1, 10));
  const tick = JSON.parse(demoHandler(req('sim.tick', FULL_VARS)));
  for (const a of tick.actions) {
    assert.ok(castNames.includes(a.name));
    assert.ok(inRange(a.importance, 1, 10));
    if (a.moveTo) assert.ok(placeNames.includes(a.moveTo));
  }
  assert.ok(inRange(JSON.parse(demoHandler(req('sim.event', FULL_VARS))).importance, 1, 10));
});

test('deterministic output; prose and text name the cast', () => {
  for (const id of ['forge.concept', 'manga.page', 'sim.tick']) {
    assert.equal(demoHandler(req(id, FULL_VARS)), demoHandler(req(id, FULL_VARS)), id);
  }
  assert.equal(hashString('abc'), hashString('abc'));
  assert.notEqual(hashString('abc'), hashString('abd'));
  const prose = demoHandler({ messages: [], meta: { task: 'write.continue', kind: 'prose', vars: { direction: '', words: 200 }, project: meta } });
  assert.ok(prose.length > 200);
  assert.ok(castNames.some((n) => prose.includes(n.split(' ')[0])), 'prose names someone from the cast');
  const text = demoHandler({ messages: [], meta: { task: 'write.rewrite', kind: 'text', vars: { selection: 'The fog came in at four.' }, project: meta } });
  assert.ok(text.trim().length > 0);
  assert.ok(demoHandler({ messages: [] }).length > 0, 'works without meta');
  const p = createDemoProvider();
  assert.equal(p.kind, 'mock');
  assert.equal(p.id, 'mock');
  assert.equal(typeof p.handler, 'function');
});

test('full offline run through a context with a bare mock provider', async () => {
  const mock = providerFromTemplate('mock') || { id: 'mock', kind: 'mock', name: 'Mock', baseUrl: '', streaming: true };
  assert.equal(mock.handler, undefined, 'bare: no handler of its own');
  const ctx = createContext({ settings: newAppSettings({ providers: [mock], roles: { writer: { providerId: mock.id, model: '' } } }) });
  const stages = [];
  const p = await forgeProject(ctx, {
    premise: 'A lighthouse keeper hides a ledger that could ruin the town.', castCount: 3, placeCount: 3, beats: 4,
    onStage: (e) => { if (e.status !== 'progress') stages.push(`${e.stage}:${e.status}`); }
  });
  assert.ok(!stages.some((s) => s.endsWith(':failed')), stages.join(' '));
  assert.ok(p.title);
  assert.equal(entriesOfType(p, 'character').length, 3);
  assert.equal(entriesOfType(p, 'location').length, 3);
  assert.equal(p.story.outline.length, 4);
  assert.ok(blockText(p.story.chapters[0].blocks[0]).length > 100);
  const block = await continueStory(ctx, p, { direction: 'a stranger arrives' });
  assert.ok(blockText(block).length > 100);
  const s = await startSession(ctx, p, { mode: 'adventure', persona: { name: 'Ines' } });
  const res = await playTurn(ctx, p, s, { input: 'I knock on the lighthouse door' });
  await res.summary;
  assert.ok(msgText(res.reply).length > 20);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  forgeProject, projectFromStarter, sparkIdeas, seedIdeas, describeImage, genCharacter, linkRelations, linkLocations, resolveName,
  applyConcept, addEntry, titleFromPremise
} from '../app/js/core/forge.js';
import { newProject, newEntry, getEntry, entriesOfType, blockText } from '../app/js/core/schema.js';
import { STARTERS, DEFAULT_RATING_ID, GENRES } from '../app/js/data/index.js';
import { LLMError } from '../app/js/core/llm.js';
import { scriptedContext, byTask } from './fixtures/engine-helpers.js';

const CONCEPT = {
  title: 'The Ferry Strike', logline: 'A ferryman stops rowing and the dead pile up.', tone: 'wry, eerie, warm', themes: ['labour', 'death'],
  world: { name: 'The Lethe Reach', summary: 'A river of the dead.', era: 'Always', rules: 'Every soul pays an obol.', visualStyle: 'ink and fog' },
  cast: [
    { name: 'Charon Vey', role: 'protagonist', oneLine: 'the ferryman who has had enough' },
    { name: 'Mira Lark', role: 'rival', oneLine: 'a scab who wants his boat' }
  ],
  places: [
    { name: 'The Black Quay', kind: 'quay', oneLine: 'where the dead queue' },
    { name: 'Toll House', kind: 'office', oneLine: 'where the obols are counted' }
  ]
};

const SHEETS = {
  'Charon Vey': {
    name: 'Charon Vey', aliases: ['', 'Old Vey', 'charon vey'], age: 3000, species: 'psychopomp', pronouns: 'he/him', occupation: 'ferryman', role: 'protagonist',
    summary: 'Tired of rowing.', appearance: 'Gaunt, hooded.', visual: 'hooded figure, oar', voice: 'Slow.', personality: 'Stubborn.', drives: 'Rest.',
    secrets: 'He cannot swim.', backstory: 'Rowed forever.', intimacy: 'Long alone.', speechSamples: ['Pay first.', ''], goals: ['Win the strike', 'Sleep'],
    relations: [{ targetName: 'mira', kind: 'rival', note: 'She wants the boat.' }, { targetName: 'Nobody Known', kind: 'ghost', note: '' }, { targetName: '', kind: 'x', note: '' }],
    scenario: 'On strike at the quay.', firstMessage: 'No more crossings.', schedule: 'morning: quay; night: boat'
  },
  'Mira Lark': {
    name: 'Mira Lark', aliases: ['Lark'], age: '31', role: 'rival', summary: 'Wants the oar.',
    relations: [{ targetName: 'The ferryman Charon Vey', kind: 'target', note: '' }]
  }
};

const LOCS = {
  'The Black Quay': { name: 'The Black Quay', kind: 'quay', summary: 'Wet stone.', description: 'Fog and queues.', atmosphere: 'grim', visual: 'quay, fog', features: ['bell', 'rope'], links: ['the toll house', 'Nowhere Land'] },
  'Toll House': { name: 'Toll House', kind: 'office', summary: 'Counting.', description: 'Coins.', atmosphere: 'dry', visual: 'office', features: ['ledger'], links: [] }
};

function forgeScript(overrides = {}) {
  return byTask({
    'forge.concept': CONCEPT,
    'forge.character': (req) => JSON.stringify(SHEETS[req.meta.vars.name]),
    'forge.location': (req) => JSON.stringify(LOCS[req.meta.vars.name]),
    'forge.lore': [
      { name: 'The Boatmen\'s Guild', type: 'faction', category: 'faction', keys: ['guild', '', 'guild', 'boatmen'], summary: 'The union.', body: 'They strike.' },
      { name: 'Obol', type: 'item | lore', category: 'currency', keys: ['coin'], summary: 'The fare.', body: 'One coin per soul.' },
      { name: '', type: 'lore', keys: [], summary: '', body: '' }
    ],
    'forge.outline': [{ title: 'The oar goes down', summary: 'Charon stops.' }, { title: '', summary: '' }, { title: 'Scab', summary: 'Mira rows.' }],
    'forge.opening': 'The oar lay across the bench, and Charon Vey did not pick it up.',
    ...overrides
  });
}

test('forge end-to-end: one call per character and place, faithful mapping, links resolved', async () => {
  const { ctx, requests } = scriptedContext(forgeScript());
  const stages = [];
  const deltas = [];
  const p = await forgeProject(ctx, {
    premise: 'A ferryman on the river of the dead goes on strike.', genreIds: ['mythic'], ratingId: 'explicit', castCount: 2, placeCount: 2, beats: 3,
    onStage: (e) => stages.push(`${e.stage}:${e.status}`), onDelta: (d) => deltas.push(d)
  });
  const count = (task) => requests.filter((r) => r.meta.task === task).length;
  assert.equal(count('forge.concept'), 1);
  assert.equal(count('forge.character'), 2);
  assert.equal(count('forge.location'), 2);
  assert.deepEqual(stages.filter((s) => !s.endsWith(':progress')), [
    'concept:start', 'concept:done', 'characters:start', 'characters:done', 'places:start', 'places:done',
    'lore:start', 'lore:done', 'outline:start', 'outline:done', 'opening:start', 'opening:done'
  ]);
  assert.equal(p.title, 'The Ferry Strike');
  assert.equal(p.premise, 'A ferryman on the river of the dead goes on strike.');
  assert.equal(p.logline, CONCEPT.logline);
  assert.deepEqual(p.world, { name: 'The Lethe Reach', summary: 'A river of the dead.', era: 'Always', tone: 'wry, eerie, warm', rules: 'Every soul pays an obol.', themes: ['labour', 'death'], visualStyle: 'ink and fog' });
  assert.equal(p.settings.ratingId, 'explicit');
  assert.deepEqual(p.settings.genreIds, ['mythic']);
  const charon = resolveName(p, 'Charon Vey');
  const mira = resolveName(p, 'Mira Lark');
  assert.equal(charon.type, 'character');
  assert.deepEqual(charon.aliases, ['Old Vey'], 'empty and duplicate-of-name aliases dropped');
  assert.equal(charon.summary, 'Tired of rowing.');
  assert.equal(charon.fields.age, '3000', 'numbers coerced to strings');
  for (const k of ['species', 'pronouns', 'occupation', 'role', 'appearance', 'visual', 'voice', 'personality', 'drives', 'secrets', 'backstory', 'intimacy', 'scenario', 'firstMessage', 'schedule']) {
    assert.equal(charon.fields[k], String(SHEETS['Charon Vey'][k]), k);
  }
  assert.deepEqual(charon.fields.speechSamples, ['Pay first.']);
  assert.deepEqual(charon.fields.goals, ['Win the strike', 'Sleep']);
  assert.equal(charon.fields.relations.length, 2, 'nameless relation dropped');
  assert.equal(charon.fields.relations[0].targetId, mira.id, 'partial first name resolves');
  assert.equal(charon.fields.relations[1].targetId, null, 'unknown name stays unlinked');
  assert.equal(mira.fields.relations[0].targetId, charon.id, 'article + title + name resolves');
  const quay = resolveName(p, 'The Black Quay');
  const toll = resolveName(p, 'toll house');
  assert.deepEqual(quay.fields.links, [toll.id]);
  assert.deepEqual(toll.fields.links, [quay.id], 'two-way');
  assert.deepEqual(quay.fields.unlinked, ['Nowhere Land']);
  assert.deepEqual(quay.fields.features, ['bell', 'rope']);
  assert.equal(quay.fields.description, 'Fog and queues.');
  const guild = p.codex.find((e) => e.name === 'The Boatmen\'s Guild');
  assert.equal(guild.type, 'faction');
  assert.deepEqual(guild.keys, ['guild', 'boatmen']);
  const obol = p.codex.find((e) => e.name === 'Obol');
  assert.equal(obol.type, 'item');
  assert.equal(obol.body, 'One coin per soul.');
  assert.equal(p.codex.filter((e) => !e.name).length, 0);
  assert.deepEqual(p.story.outline.map((b) => b.title), ['The oar goes down', 'Scab']);
  const ch = p.story.chapters[0];
  assert.equal(ch.title, 'Chapter 1');
  assert.equal(p.story.activeChapterId, ch.id);
  assert.equal(ch.blocks.length, 1);
  assert.equal(blockText(ch.blocks[0]), 'The oar lay across the bench, and Charon Vey did not pick it up.');
  assert.ok(deltas.join('').includes('Charon Vey did not pick it up'), 'opening streamed');
  const charReq = requests.find((r) => r.meta.task === 'forge.character');
  assert.ok(charReq.messages[0].content.includes('STORY BIBLE'), 'characters see the digest');
  const opening = requests.find((r) => r.meta.task === 'forge.opening');
  assert.ok(opening.messages[opening.messages.length - 1].content.includes('Open with this beat: The oar goes down: Charon stops.'));
  assert.equal(p.index.characters, 2);
  assert.equal(p.stats.llmCalls, requests.length, 'every call counted in project stats');
});

test('forge: a failing stage is reported and skipped; one failing character becomes a sketch', async () => {
  const { ctx } = scriptedContext(forgeScript({
    'forge.lore': new Error('lore server down'),
    'forge.character': (req) => (req.meta.vars.name === 'Mira Lark' ? new LLMError('server', 'flaky') : JSON.stringify(SHEETS['Charon Vey']))
  }));
  const events = [];
  const p = await forgeProject(ctx, { premise: 'A ferryman strikes.', castCount: 2, placeCount: 2, beats: 3, onStage: (e) => events.push(e) });
  const status = (stage) => events.filter((e) => e.stage === stage && e.status !== 'progress' && e.status !== 'start').map((e) => e.status);
  assert.deepEqual(status('lore'), ['failed']);
  assert.match(events.find((e) => e.stage === 'lore' && e.status === 'failed').detail, /lore server down/);
  assert.deepEqual(status('characters'), ['done']);
  assert.deepEqual(status('outline'), ['done']);
  assert.deepEqual(status('opening'), ['done']);
  const mira = resolveName(p, 'Mira Lark');
  assert.ok(mira, 'sketch kept');
  assert.equal(mira.summary, 'a scab who wants his boat');
  assert.equal(mira.fields.role, 'rival');
  assert.ok(events.some((e) => e.stage === 'characters' && e.status === 'progress' && /sketch only/.test(e.detail)));
  assert.equal(entriesOfType(p, 'lore').length, 0);
  assert.equal(p.story.chapters[0].blocks.length, 1);
});

test('forge: a failing concept falls back to a minimal project from the premise', async () => {
  const { ctx } = scriptedContext(forgeScript({ 'forge.concept': 'not json at all, sorry about that' }));
  const events = [];
  const p = await forgeProject(ctx, { premise: 'The trickster god loses a bet and has to tell the truth.', beats: 3, onStage: (e) => events.push(`${e.stage}:${e.status}`) });
  assert.ok(events.includes('concept:failed'));
  assert.ok(events.includes('characters:skipped') && events.includes('places:skipped'));
  assert.equal(p.title, 'The Trickster God Loses a');
  assert.equal(p.premise, 'The trickster god loses a bet and has to tell the truth.');
  assert.equal(entriesOfType(p, 'character').length, 0);
  assert.ok(events.includes('outline:done') && events.includes('opening:done'), 'later stages still run');
  assert.ok(p.story.chapters[0].blocks.length === 1);
});

test('forge: pictures become the premise; abort rejects; skip cancels one stage', async () => {
  // A model that answers no facts: the plain description is the fallback and becomes the premise.
  const { ctx, requests } = scriptedContext(forgeScript({ 'vision.read': '{}', 'vision.describe': 'A lighthouse keeper alone in a storm.' }));
  const p = await forgeProject(ctx, { images: ['data:image/png;base64,AAAA'], castCount: 2, placeCount: 2, withLore: false, withOutline: false, withOpening: false });
  assert.equal(p.premise, 'A lighthouse keeper alone in a storm.');
  const concept = requests.find((r) => r.meta.task === 'forge.concept');
  assert.ok(concept.messages[1].content.includes('PICTURE: this story is built on the picture'));
  assert.ok(concept.messages[1].content.includes('A lighthouse keeper alone in a storm.'));
  assert.equal(requests[0].meta.task, 'vision.read');
  assert.equal(requests[0].messages[1].content[1].type, 'image_url');
  assert.ok(requests.some((r) => r.meta.task === 'vision.describe' && r.messages[1].content[1].type === 'image_url'));
  const source = p.codex.find((e) => e.name === 'The picture');
  assert.ok(source && source.always, 'the picture stays in every later prompt as an always-on lore entry');

  const ctrl = new AbortController();
  const { ctx: c2 } = scriptedContext(forgeScript({ 'forge.concept': () => { ctrl.abort(); return JSON.stringify(CONCEPT); } }));
  await assert.rejects(forgeProject(c2, { premise: 'x', signal: ctrl.signal }), (e) => e.code === 'aborted');

  const { ctx: c3 } = scriptedContext(forgeScript());
  const ev = [];
  const p3 = await forgeProject(c3, {
    premise: 'x', castCount: 2, placeCount: 2, beats: 3,
    onStage: (e) => { ev.push(`${e.stage}:${e.status}`); if (e.stage === 'lore' && e.status === 'start') e.skip(); }
  });
  assert.ok(ev.includes('lore:skipped'));
  assert.ok(ev.includes('outline:done'));
  assert.equal(entriesOfType(p3, 'faction').length, 0);
});

test('forge from a picture: facts read, pictured people become the cast with their look, a concept that drops the picture is asked again', async () => {
  const READ = {
    subjects: [{ label: 'ferryman in a grey hood', kind: 'person', age: 'elderly', appearance: 'gaunt face, white beard', clothing: 'grey hooded cloak', expression: 'weary', pose: 'leaning on an oar', doing: 'waiting at a quay', visualTags: 'old man, white beard, grey hooded cloak, oar' }],
    setting: { place: 'foggy river quay', era: 'timeless', time: 'night', weather: 'fog', light: 'lantern light' },
    objects: ['brass lantern', 'wooden oar'], text: ['NO CROSSING'], mood: 'eerie', artStyle: 'ink wash', genre: 'mythic',
    situation: 'A ferryman refuses to row while ghosts crowd the quay.',
    anchors: ['grey hooded cloak', 'brass lantern', 'foggy river quay', 'NO CROSSING sign', 'white beard']
  };
  let asked = 0;
  const OFF = { ...CONCEPT, title: 'Space Pirates', logline: 'Pirates in orbit.', world: { ...CONCEPT.world, summary: 'Orbit.', name: 'Orbit' } };
  const { ctx, requests } = scriptedContext(forgeScript({
    'vision.read': READ,
    'forge.concept': () => (++asked === 1 ? JSON.stringify(OFF) : JSON.stringify({ ...CONCEPT, logline: 'A ferryman in a grey hooded cloak with a white beard and a brass lantern stops at the foggy river quay under the NO CROSSING sign.' }))
  }));
  const p = await forgeProject(ctx, { images: ['data:image/png;base64,AAAA'], castCount: 2, placeCount: 2, withLore: false, withOutline: false, withOpening: false });
  assert.equal(p.premise, READ.situation);
  assert.equal(asked, 2, 'the off-picture concept was asked for again');
  assert.match(requests.filter((r) => r.meta.task === 'forge.concept')[1].messages[1].content, /left out: .*brass lantern/);
  assert.match(p.logline, /grey hooded cloak/);
  const first = requests.find((r) => r.meta.task === 'forge.character');
  assert.match(first.messages[first.messages.length - 1].content, /one in the picture \(ferryman in a grey hood\).*grey hooded cloak/s);
  const pictured = p.codex.find((e) => e.type === 'character' && e.fields.ext && e.fields.ext.pictured === 0);
  assert.ok(pictured, 'the pictured person is marked');
  assert.match(pictured.fields.visual, /^old man, white beard, grey hooded cloak, oar/);
  const place = requests.find((r) => r.meta.task === 'forge.location');
  assert.match(place.messages[place.messages.length - 1].content, /place in the picture: foggy river quay/);
  assert.match(p.codex.find((e) => e.name === 'The picture').body, /WRITING IN THE PICTURE: "NO CROSSING"/);
});

test('picture helpers: coverage counts anchors by their words; a read without anchors gets them from the facts', async () => {
  const { anchorCoverage, normalizeRead, pictureNotes } = await import('../app/js/core/forge-picture.js');
  const c = anchorCoverage(['red umbrella', 'neon signs', 'scar over left eye'], 'Under neon sign light she lifts her red umbrella.');
  assert.deepEqual(c.kept, ['red umbrella', 'neon signs']);
  assert.deepEqual(c.missing, ['scar over left eye']);
  const r = normalizeRead({ subjects: [{ label: 'knight', kind: 'person' }], setting: { place: 'ruined chapel' }, objects: ['broken sword'] });
  assert.deepEqual(r.anchors, ['knight', 'ruined chapel', 'broken sword']);
  assert.match(pictureNotes(r), /PEOPLE IN THE PICTURE \(1\)/);
  assert.equal(normalizeRead(null).subjects.length, 0);
});

test('every starter converts into a complete, linked project', () => {
  for (const s of STARTERS) {
    const p = projectFromStarter(s);
    const chars = entriesOfType(p, 'character');
    const places = entriesOfType(p, 'location');
    const lore = p.codex.filter((e) => ['lore', 'faction', 'item'].includes(e.type));
    assert.equal(p.title, s.title);
    assert.equal(p.premise, s.premise);
    assert.equal(p.logline, s.logline);
    assert.deepEqual(p.settings.genreIds, s.genreIds);
    assert.equal(p.settings.styleId, s.styleId);
    assert.equal(p.settings.ratingId, DEFAULT_RATING_ID);
    assert.equal(p.world.name, s.world.name);
    assert.deepEqual(p.world.themes, s.world.themes);
    assert.equal(chars.length, s.cast.length);
    assert.equal(places.length, s.places.length);
    assert.equal(lore.length, s.lore.length);
    for (const c of s.cast) {
      const e = chars.find((x) => x.name === c.name);
      assert.ok(e, `${s.id}/${c.name}`);
      const home = getEntry(p, e.fields.homeId);
      const work = getEntry(p, e.fields.ext.workId);
      assert.equal(home && home.name, c.home, `${s.id}/${c.name}: homeId`);
      assert.equal(work && work.name, c.work, `${s.id}/${c.name}: workId`);
      assert.equal(e.fields.firstMessage, c.firstMessage);
      assert.deepEqual(e.fields.speechSamples, c.speechSamples);
      for (const r of e.fields.relations) {
        const t = getEntry(p, r.targetId);
        assert.ok(t && t.type === 'character' && t.id !== e.id, `${s.id}/${c.name} -> ${r.targetName}`);
        assert.equal(t.name, r.targetName);
      }
    }
    for (const pl of places) {
      assert.ok(pl.fields.links.length > 0, `${s.id}/${pl.name}: links`);
      assert.equal(pl.fields.unlinked, undefined);
      for (const id of pl.fields.links) {
        const other = getEntry(p, id);
        assert.ok(other && other.type === 'location' && other.id !== pl.id);
        assert.ok(other.fields.links.includes(pl.id), `${s.id}: ${pl.name} <-> ${other.name} two-way`);
      }
    }
    for (const l of lore) assert.ok(l.keys.length > 0 && l.body, `${s.id}/${l.name}: keys`);
    assert.equal(p.story.outline.length, s.outline.length);
    assert.equal(p.story.chapters.length, 1);
    assert.equal(p.story.chapters[0].blocks.length, 1);
    assert.equal(p.story.chapters[0].blocks[0].kind, 'prose');
    assert.equal(blockText(p.story.chapters[0].blocks[0]), s.opening);
    assert.equal(p.story.activeChapterId, p.story.chapters[0].id);
    assert.ok(p.index.words > 40);
  }
  // asymmetric seed links become two-way (the Harbour does not list Renn's Cottage in the seed)
  const sl = projectFromStarter(STARTERS[0]);
  const harbour = resolveName(sl, 'The Harbour');
  assert.ok(harbour.fields.links.includes(resolveName(sl, 'Renn\'s Cottage').id));
  assert.equal(resolveName(projectFromStarter(STARTERS[1]), 'Hydra Municipal').type, 'faction');
});

test('resolveName is tolerant but never guesses between two candidates; linking is idempotent', () => {
  const p = projectFromStarter(STARTERS[2]);
  assert.equal(resolveName(p, 'Ysolde').name, 'Ser Ysolde Karrow');
  assert.equal(resolveName(p, 'the ash chapel').name, 'The Ash Chapel');
  assert.equal(resolveName(p, 'Chancellor Thale').name, 'Lord Chancellor Oswin Thale');
  assert.equal(resolveName(p, 'Knight’s Cell').name, 'The Knight\'s Cell');
  assert.equal(resolveName(p, 'The'), null);
  const q = newProject();
  addEntry(q, newEntry('character', { name: 'Anna Berg' }));
  addEntry(q, newEntry('character', { name: 'Anna Kova' }));
  assert.equal(resolveName(q, 'Anna'), null, 'ambiguous');
  assert.equal(resolveName(q, 'anna kova').name, 'Anna Kova');
  const before = JSON.stringify(p.codex);
  linkRelations(p);
  linkLocations(p);
  assert.equal(JSON.stringify(p.codex), before, 'a second pass changes nothing');
});

test('sparkIdeas falls back to genre seeds; applyConcept keeps existing values for empty fields', async () => {
  const { ctx } = scriptedContext([new LLMError('network')]);
  const ideas = await sparkIdeas(ctx, { genreIds: ['horror'], count: 2, seed: 7 });
  assert.equal(ideas.length, 2);
  const horror = GENRES.find((g) => g.id === 'horror').seeds;
  assert.ok(ideas.every((i) => horror.includes(i.premise) && i.title));
  assert.deepEqual(seedIdeas(['horror'], 2, 7), ideas, 'deterministic for a seed');
  const { ctx: ok } = scriptedContext([JSON.stringify([{ title: 'A', premise: 'One.' }, { title: '', premise: 'Two.' }, { premise: '' }])]);
  const got = await sparkIdeas(ok, { count: 4 });
  assert.deepEqual(got.map((x) => x.premise), ['One.', 'Two.']);
  assert.ok(got[1].title);
  const p = newProject({ title: 'Keep', world: { name: 'Old' } });
  applyConcept(p, { title: '', world: { name: '', summary: 'New summary' } });
  assert.equal(p.title, 'Keep');
  assert.equal(p.world.name, 'Old');
  assert.equal(p.world.summary, 'New summary');
  assert.equal(titleFromPremise(''), 'Untitled story');
});

test('genCharacter and describeImage use their tasks', async () => {
  const { ctx, requests } = scriptedContext(byTask({ 'forge.character': SHEETS['Mira Lark'], 'vision.character': 'Lean. VISUAL TAGS: adult, lean' }));
  const p = newProject();
  const e = await genCharacter(ctx, p, { name: 'Mira Lark', role: 'rival', oneLine: 'scab' });
  assert.equal(e.name, 'Mira Lark');
  assert.equal(p.codex.length, 0, 'not added');
  assert.equal(await describeImage(ctx, 'data:x', { mode: 'character' }), 'Lean. VISUAL TAGS: adult, lean');
  assert.equal(requests[1].meta.task, 'vision.character');
});

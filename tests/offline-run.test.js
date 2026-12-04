// The whole product, offline: every engine chained on one project with the demo provider and no
// network. This is the integration proof that the separately built engines agree with each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STARTERS } from '../app/js/data/index.js';
import { createContext } from '../app/js/core/context.js';
import { firstRunSettings } from '../app/js/core/settings.js';
import { createPresets } from '../app/js/core/presets.js';
import { MemoryStore } from '../app/js/core/store.js';
import { forgeProject, projectFromStarter, sparkIdeas } from '../app/js/core/forge.js';
import { continueStory, rewriteSelection, describeSelection, brainstorm, suggestNext, finishChapter } from '../app/js/core/write.js';
import { startSession, playTurn, suggestActions } from '../app/js/core/play.js';
import { sceneFromChapter, generateSegment, stageAt, choose } from '../app/js/core/vn.js';
import { generatePage, panelImageRequest } from '../app/js/core/manga.js';
import { createSim, tickSim, novelise, possess, simTime, intervene } from '../app/js/core/sim.js';
import { migrateProject, storyText, entriesOfType, blockText, msgText } from '../app/js/core/schema.js';
import { storyToMarkdown, storyToHtml, projectToJson, projectFromJson, makeEpub } from '../app/js/core/exporters.js';

function offlineContext() {
  const settings = firstRunSettings();
  settings.roles.writer = { providerId: 'mock', model: '' };
  const forbidden = async (url) => { throw new Error(`offline run touched the network: ${url}`); };
  return createContext({ store: new MemoryStore(), settings, presets: createPresets(), fetchImpl: forbidden });
}

test('offline: idea -> forged project -> first chapter', async () => {
  const ctx = offlineContext();
  const ideas = await sparkIdeas(ctx, { genreIds: ['fantasy'], count: 3 });
  assert.ok(ideas.length >= 1 && ideas[0].premise);
  const stages = [];
  const project = await forgeProject(ctx, {
    premise: 'A lighthouse keeper finds a door at the bottom of the sea.',
    genreIds: ['fantasy', 'mystery'], castCount: 3, placeCount: 3, beats: 5,
    onStage: (s) => stages.push(`${s.stage}:${s.status}`)
  });
  assert.ok(project.title && project.world.summary, 'world built');
  assert.ok(entriesOfType(project, 'character').length >= 2, 'cast built');
  assert.ok(entriesOfType(project, 'location').length >= 2, 'places built');
  assert.ok(project.story.outline.length >= 3, 'outline built');
  assert.ok(storyText(project).length > 100, 'opening written');
  assert.ok(stages.includes('concept:done') && stages.includes('opening:done'), stages.join(' '));
  assert.equal(project.settings.ratingId, 'unbound');
});

for (const starter of STARTERS) {
  test(`offline: ${starter.id} through every mode`, async () => {
    const ctx = offlineContext();
    const project = projectFromStarter(starter);
    const chapter = project.story.chapters[0];

    // write
    const streamed = [];
    const block = await continueStory(ctx, project, { direction: 'Someone knocks.', onDelta: (c) => streamed.push(c) });
    assert.ok(blockText(block).length > 40 && streamed.join('').length > 0, 'continue streams prose');
    assert.equal(chapter.blocks.filter((b) => b.kind === 'direction').length, 1);
    const rewritten = await rewriteSelection(ctx, project, { text: blockText(block), modeId: 'vivid' });
    assert.ok(rewritten.length > 10);
    const senses = await describeSelection(ctx, project, { text: 'She opened the door.' });
    assert.ok(Array.isArray(senses.sight) && senses.sight.length > 0);
    assert.ok((await brainstorm(ctx, project, { topic: 'names for a new character', count: 5 })).length > 0);
    assert.ok((await suggestNext(ctx, project, {})).length > 0);
    await finishChapter(ctx, project, chapter.id);
    assert.ok(chapter.summary.length > 0, 'chapter summarised');

    // play
    const cast = entriesOfType(project, 'character');
    const session = await startSession(ctx, project, { mode: 'adventure', castIds: [cast[0].id, cast[1].id], scenario: 'A cold evening.' });
    assert.ok(session.messages.length >= 1 && msgText(session.messages[0]).length > 20, 'opening scene');
    const turn = await playTurn(ctx, project, session, { input: 'I ask what happened here.', inputMode: 'say' });
    assert.equal(turn.player.role, 'player');
    assert.ok(msgText(turn.reply).length > 20);
    assert.ok((await suggestActions(ctx, project, session, {})).length > 0);

    // visual novel
    const scene = await sceneFromChapter(ctx, project, chapter.id, {});
    assert.ok(scene.lines.length > 2, 'vn lines');
    for (let i = 0; i < scene.lines.length; i++) assert.ok(stageAt(project, scene, i), 'stage replays');
    const choiceIndex = scene.lines.findIndex((l) => l.type === 'choice');
    if (choiceIndex >= 0) {
      scene.cursor = choiceIndex;
      const picked = choose(scene, 0);
      const more = await generateSegment(ctx, project, scene, { choiceText: picked });
      assert.ok(more.length > 0, 'segment after a choice');
    }

    // manga
    const page = await generatePage(ctx, project, { sourceText: storyText(project).slice(-1500) });
    assert.ok(page.panels.length >= 1 && page.layout, 'manga page');
    const req = panelImageRequest(project, ctx.presets, page, page.panels[0], {});
    assert.ok(req.prompt.length > 10 && req.width % 64 === 0 && req.height % 64 === 0);

    // living world: model-directed (demo) and rules
    project.sim = createSim(project, { seed: 7, mode: 'llm' });
    let events = 0;
    for (let i = 0; i < 12; i++) events += (await tickSim(ctx, project, {})).length;
    project.sim.settings.mode = 'rules';
    for (let i = 0; i < 12; i++) events += (await tickSim(null, project, {})).length;
    assert.ok(events > 20, `the world moves (${events} events)`);
    assert.ok(simTime(project.sim).t > 480);
    intervene(project, { type: 'event', text: 'The harbour bell rings by itself.', locationId: null });
    const simBlock = await novelise(ctx, project, {});
    assert.ok(blockText(simBlock).length > 40, 'sim novelised');
    const possessed = possess(project, cast[0].id);
    assert.equal(possessed.playerId, cast[0].id);

    // exports and round trip
    assert.ok(storyToMarkdown(project, { includeCodex: true }).includes(project.title));
    assert.ok(storyToHtml(project, {}).includes('<html'));
    assert.ok(makeEpub(project, {}).length > 500);
    const json = projectToJson(project, {});
    assert.ok(!/apiKey|sk-or-/.test(json), 'no secrets in an export');
    const back = projectFromJson(json).project;
    assert.equal(back.id, project.id);
    assert.deepEqual(migrateProject(JSON.parse(JSON.stringify(project))).story, JSON.parse(JSON.stringify(project.story)));
    assert.ok(project.stats.llmCalls > 10, 'usage counted');
  });
}

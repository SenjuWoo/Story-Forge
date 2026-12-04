import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activateLore, castInPlay, renderEntry, buildDigest, storyHistory, sessionHistory, buildProse, buildUtility, findTerms
} from '../app/js/core/prompt.js';
import { newProject, newEntry, newChapter, newBlock, newSession, newMsg, newBeat } from '../app/js/core/schema.js';
import { createPresets } from '../app/js/core/presets.js';
import { RATINGS, STYLES, GENRES, TASKS, JSON_SYSTEM, VISION_SYSTEM, POVS } from '../app/js/data/index.js';

function sample() {
  const p = newProject({
    title: 'Saltmarsh', premise: 'A stranger rents the lighthouse.',
    settings: { genreIds: ['mystery', 'romance', 'not-a-genre'], ratingId: 'mature', styleId: 'noir', pov: 'first', tense: 'present', language: 'English' },
    world: { name: 'Port Verrin', summary: 'A fishing town in fog.', era: 'Now', tone: 'salt-worn', rules: 'Favours are currency.' }
  });
  const maren = newEntry('character', {
    name: 'Maren Holt', aliases: ['the publican'], summary: 'Runs the pub.',
    fields: { role: 'protagonist', age: '34', appearance: 'Tall, auburn hair.', voice: 'Dry.', goals: ['Keep the pub'], relations: [{ targetName: 'Tobias Renn', kind: 'friend', note: 'Trusts him.' }] }
  });
  const tobias = newEntry('character', { name: 'Tobias Renn', summary: 'Fisherman.', fields: { role: 'ally', personality: 'Loyal.' } });
  const light = newEntry('lore', { name: 'The Dark Light', keys: ['beacon'], aliases: ['the dead lamp'], summary: 'The light was shut.', body: 'Shut ten years ago.', priority: 80, fields: { category: 'history' } });
  const ward = newEntry('lore', { name: 'Ward Law', keys: ['ward'], body: 'Wards are sealed at night.', priority: 20 });
  const cottage = newEntry('location', { name: 'Renn\'s Cottage', summary: 'Two rooms.', fields: { kind: 'cottage', description: 'Nets hang from the rafters.' } });
  const custom = newEntry('lore', { name: 'Fog Rule', always: true, body: 'Nobody sails after four.', priority: 10 });
  p.codex.push(maren, tobias, light, ward, cottage, custom);
  const ch1 = newChapter({ title: 'Arrival', summary: 'Ines arrived and asked about the light.' });
  ch1.blocks.push(newBlock('prose', 'The fog came in.'));
  const ch2 = newChapter({ title: 'Chapter 2' });
  ch2.blocks.push(newBlock('prose', 'Maren polished a glass.'), newBlock('note', 'author only'), newBlock('direction', 'Make it tense'), newBlock('prose', 'Tobias came in from the rain.'));
  p.story.chapters.push(ch1, ch2);
  p.story.activeChapterId = ch2.id;
  p.memory.pinned.push({ id: 'pin_1', text: 'Maren hides the ledgers.' });
  return { p, maren, tobias, light, ward, cottage, custom, ch1, ch2 };
}

test('lore activation: whole words by name, alias and key; never by substring; any script', () => {
  const { p, light, ward, cottage, custom } = sample();
  const names = (list) => list.map((e) => e.name);
  assert.deepEqual(names(activateLore(p, 'He walked forward past the beacons.')), ['Fog Rule'], 'ward in forward, beacon in beacons: no match');
  assert.deepEqual(names(activateLore(p, 'The BEACON burned. Then the ward bell rang.')), ['The Dark Light', 'Ward Law', 'Fog Rule'], 'priority order');
  assert.ok(activateLore(p, 'she saw the dead lamp').includes(light), 'alias');
  assert.ok(activateLore(p, 'She knocked at Renn’s Cottage.').includes(cottage), 'curly apostrophe');
  assert.ok(!activateLore(p, 'nothing here').includes(ward));
  assert.ok(activateLore(p, '').includes(custom), 'always on');
  assert.ok(!activateLore(p, 'Maren Holt').some((e) => e.type === 'character'), 'characters never come through lore');
  assert.equal(activateLore(p, 'beacon ward', { max: 1 }).length, 1);
  // same priority: the later mention comes first
  ward.priority = 80;
  assert.deepEqual(names(activateLore(p, 'ward first, then the beacon')).slice(0, 2), ['The Dark Light', 'Ward Law']);
  assert.deepEqual(names(activateLore(p, 'beacon first, then the ward')).slice(0, 2), ['Ward Law', 'The Dark Light']);
  // non-Latin scripts
  assert.ok(findTerms('Мара пришла домой', ['Мара']) >= 0);
  assert.equal(findTerms('Марат пришёл', ['Мара']), -1);
  assert.ok(findTerms('マレンは笑った', ['マレン']) >= 0, 'no boundary needed next to kana');
  assert.ok(findTerms('我和Maren去了', ['Maren']) >= 0);
  assert.equal(findTerms('a b', ['', '  ']), -1, 'empty terms never match');
  assert.ok(findTerms('Price was $5 (cash)', ['$5 (cash)']) >= 0, 'metacharacters are literal');
});

test('castInPlay: explicit ids first, then named characters (first names count), excluding the player', () => {
  const { p, maren, tobias } = sample();
  assert.deepEqual(castInPlay(p, { scanText: 'Tobias nodded.' }).map((e) => e.id), [tobias.id]);
  assert.deepEqual(castInPlay(p, { ids: [tobias.id], scanText: 'Maren smiled.' }).map((e) => e.id), [tobias.id, maren.id]);
  assert.deepEqual(castInPlay(p, { scanText: 'Maren and Tobias', exclude: [maren.id] }).map((e) => e.id), [tobias.id]);
  assert.equal(castInPlay(p, { scanText: 'Maren and Tobias', max: 1 }).length, 1);
  assert.deepEqual(castInPlay(p, { scanText: 'the publican waved' }).map((e) => e.id), [maren.id], 'alias');
  assert.deepEqual(castInPlay(p, { scanText: 'Holtby and Renner' }), [], 'no partial words');
});

test('renderEntry: labelled fields in a stable order, empty ones skipped; summary detail is one line', () => {
  const { p, maren, cottage } = sample();
  const full = renderEntry(maren, { project: p });
  const lines = full.split('\n');
  assert.equal(lines[0], '### Maren Holt (also called the publican)');
  assert.deepEqual(lines.slice(1).map((l) => l.split(':')[0]), ['Role', 'Age', 'Summary', 'Appearance', 'Voice', 'Goals', 'Relations']);
  assert.match(full, /Relations: Tobias Renn \(friend\): Trusts him\./);
  assert.equal(renderEntry(maren, { detail: 'summary' }), 'Maren Holt (protagonist): Runs the pub.');
  assert.equal(renderEntry(cottage, { detail: 'summary' }), 'Renn\'s Cottage (cottage): Two rooms.');
  assert.match(renderEntry(cottage), /Description: Nets hang/);
});

test('history: chapter turns and session turns', () => {
  const { p, ch2, maren } = sample();
  assert.deepEqual(storyHistory(p), [
    { role: 'assistant', content: 'Maren polished a glass.' },
    { role: 'user', content: '[Direction: Make it tense]' },
    { role: 'assistant', content: 'Tobias came in from the rain.' }
  ]);
  assert.equal(storyHistory(p, { chapterId: ch2.id, uptoBlockId: ch2.blocks[2].id }).length, 1);
  const s = newSession({ mode: 'chat', persona: { name: 'Ines' }, castIds: [maren.id] });
  s.messages.push(newMsg('narrator', 'Old.'), newMsg('player', 'look around', { inputMode: 'do' }), newMsg('character', 'Hello.', { charId: maren.id }), newMsg('player', 'Hi', { inputMode: 'say' }));
  s.summarizedUpTo = 1;
  assert.deepEqual(sessionHistory(p, s), [
    { role: 'user', content: 'Ines look around' },
    { role: 'assistant', content: 'Maren Holt: Hello.' },
    { role: 'user', content: 'Ines says: "Hi"' }
  ]);
  s.mode = 'adventure';
  assert.equal(sessionHistory(p, s)[1].content, 'Hello.', 'no name prefix outside chat mode');
});

test('buildProse: slot order, style line, genres, one system message, post-history last as user', () => {
  const { p } = sample();
  const { messages, report } = buildProse({ project: p, taskId: 'write.continue', vars: { direction: 'Direction: storm', words: 300 } });
  const sys = messages[0];
  assert.equal(sys.role, 'system');
  assert.equal(messages.filter((m) => m.role === 'system').length, 1);
  const s = sys.content;
  const rating = RATINGS.find((r) => r.id === 'mature').directive;
  const style = STYLES.find((x) => x.id === 'noir').directive;
  const order = [s.indexOf('You are the author'), s.indexOf(rating), s.indexOf(style), s.indexOf(GENRES.find((g) => g.id === 'mystery').directive),
    s.indexOf('## World'), s.indexOf('## Characters'), s.indexOf('## Lore'), s.indexOf('## Story so far')];
  assert.ok(order.every((x) => x >= 0), `all slots present: ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'stack order kept');
  assert.ok(s.includes(`Point of view: ${POVS.find((x) => x.id === 'first').line}. Tense: present. Language: English.`));
  assert.ok(s.includes(GENRES.find((g) => g.id === 'romance').directive), 'all genres joined');
  assert.ok(!s.includes('## Continuity'), 'empty slot skipped');
  assert.ok(!s.includes("Author's standing instruction"), 'empty custom slot skipped');
  assert.ok(s.includes('Arrival: Ines arrived'), 'earlier chapter summary in memory');
  assert.ok(s.includes('- Maren hides the ledgers.'), 'pinned facts');
  assert.ok(!s.includes('Continue the story from exactly'), 'task is not in the system message');
  const last = messages[messages.length - 1];
  assert.equal(last.role, 'user');
  assert.ok(last.content.startsWith('Continue the story from exactly where it stops. Direction: storm\nWrite about 300 words.'));
  assert.ok(last.content.endsWith('No title, no heading, no summary, no commentary before or after.'), 'output lock after the task');
  assert.deepEqual(messages.slice(1, -1).map((m) => m.role), ['assistant', 'user', 'assistant']);
  assert.deepEqual(report.cast.sort(), ['Maren Holt', 'Tobias Renn']);
  assert.ok(report.lore.includes('Fog Rule'));
  assert.equal(report.historyTurns, 3);
  assert.deepEqual(report.cuts, []);
  assert.equal(report.budget, 8192 - 512 - 64);
  assert.equal(report.tokens.total, report.tokens.system + report.tokens.history + report.tokens.post);
  assert.ok(report.sections.some((x) => x.slot === 'continuity' && !x.included));
});

test('buildProse: macros, disabled blocks, wrappers, depth blocks and unset vars', () => {
  const { p, maren } = sample();
  const presets = createPresets();
  presets.upsert('stack', {
    id: 'custom', name: 'Custom', blocks: [
      { id: 'intro', kind: 'text', role: 'system', position: 'system', enabled: true, content: 'Write {{title}} for {{player}} in {{language}}; lead {{char}}; world {{world}}. Price $& stays.' },
      { id: 'off', kind: 'text', role: 'system', position: 'system', enabled: false, content: 'DISABLED BLOCK' },
      { id: 'slot-world', kind: 'slot', slot: 'world', position: 'system', enabled: true, content: '<world>{{content}}</world>' },
      { id: 'slot-rating', kind: 'slot', slot: 'rating', position: 'system', enabled: true, content: 'no wrapper here' },
      { id: 'deep', kind: 'text', role: 'system', position: 'depth', depth: 2, enabled: true, content: 'DEPTH NOTE for {{user}}' },
      { id: 'zero', kind: 'text', role: 'system', position: 'depth', depth: 0, enabled: true, content: 'DEPTH ZERO' },
      { id: 'slot-task', kind: 'slot', slot: 'task', position: 'post_history', enabled: true, content: '' }
    ]
  });
  const history = [{ role: 'assistant', content: 'A' }, { role: 'user', content: 'B' }, { role: 'assistant', content: 'C {{player}}' }];
  const { messages } = buildProse({ project: p, presets, stackId: 'custom', taskId: 'play.turn', history, castIds: [maren.id], vars: { input: 'I wave at {{char}}' } });
  const sys = messages[0].content;
  assert.ok(sys.startsWith('Write Saltmarsh for the reader in English; lead Maren Holt; world Port Verrin. Price $& stays.'));
  assert.ok(!sys.includes('DISABLED BLOCK'));
  assert.ok(sys.includes('<world>Name: Port Verrin\nSummary: A fishing town in fog.'));
  assert.ok(sys.includes(RATINGS.find((r) => r.id === 'mature').directive));
  assert.ok(!sys.includes('no wrapper here'), 'a slot content without {{content}} is not a wrapper');
  assert.deepEqual(messages.map((m) => m.content.slice(0, 10)), [sys.slice(0, 10), 'A', 'DEPTH NOTE', 'B', 'C {{player', 'DEPTH ZERO', messages[messages.length - 1].content.slice(0, 10)]);
  assert.equal(messages[2].role, 'system');
  assert.equal(messages[2].content, 'DEPTH NOTE for the reader');
  const last = messages[messages.length - 1];
  assert.equal(last.role, 'user');
  assert.ok(last.content.startsWith('the reader acts:\nI wave at {{char}}\n'), 'var values are not re-expanded');
  assert.ok(last.content.includes('in about  words.'), 'buildProse alone leaves {{words}} empty (ctx.run fills it)');
  assert.ok(!/\{\{speakers\}\}/.test(last.content), 'an unset declared var renders as empty');
  // session: player macro is the persona
  const s = newSession({ persona: { name: 'Ines' } });
  const r2 = buildProse({ project: p, presets, stackId: 'custom', taskId: 'play.continue', session: s, history: [] });
  assert.ok(r2.messages[0].content.includes('for Ines in English'));
});

test('buildProse: play uses the roleplay stack and the persona slot; the player is never in the cast', () => {
  const { p, maren, tobias } = sample();
  const s = newSession({ mode: 'adventure', playerId: maren.id, castIds: [tobias.id] });
  const { messages, report } = buildProse({ project: p, taskId: 'play.turn', session: s, vars: { input: 'Maren waves', speakers: '' } });
  assert.equal(report.stackId, 'roleplay');
  assert.ok(messages[0].content.includes('## The reader plays\n### Maren Holt'));
  assert.deepEqual(report.cast, ['Tobias Renn']);
  assert.ok(messages[0].content.includes('every character except Maren Holt'));
});

function bigProject() {
  const { p, ch2 } = sample();
  const long = (n, word) => Array.from({ length: n }, (_, i) => `${word} sentence number ${i} keeps going with detail.`).join(' ');
  for (let i = 0; i < 40; i++) ch2.blocks.push(newBlock('prose', long(12, `Turn ${i} beacon ward Maren Tobias`)));
  for (let i = 0; i < 6; i++) p.codex.push(newEntry('lore', { name: `Lore ${i}`, keys: [`key${i}`], body: long(20, `Lore ${i}`), priority: 30 + i }));
  for (const e of p.codex.filter((x) => x.type === 'character')) e.fields.backstory = long(30, e.name);
  for (let i = 0; i < 3; i++) {
    const c = newChapter({ title: `Old ${i}`, summary: long(15, `Summary ${i}`) });
    p.story.chapters.splice(1, 0, c);
  }
  p.world.rules = long(80, 'Rule');
  const tail = ch2.blocks[ch2.blocks.length - 1];
  tail.versions[0].text += ' key0 key1 key2 key3 key4 key5';
  return p;
}

test('budget: cuts happen in the stated order and the report says so', () => {
  const p = bigProject();
  const { messages, report } = buildProse({ project: p, taskId: 'write.continue', vars: { words: 200 }, contextTokens: 2600, maxOutputTokens: 400 });
  const firstAt = (prefix) => report.cuts.findIndex((c) => c.startsWith(prefix));
  const order = ['history: dropped', 'lore:', 'cast:', 'memory:', 'world:'].map(firstAt);
  assert.ok(order.every((i) => i >= 0), `every kind of cut happened: ${JSON.stringify(report.cuts)}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'history -> lore -> cast -> memory -> world');
  assert.ok(report.cuts.some((c) => c.includes('reduced to summary')), 'cast detail goes to summaries before characters are dropped');
  assert.ok(firstAt('cast: "') < firstAt('cast: dropped') || firstAt('cast: dropped') < 0);
  assert.equal(report.budget, 2600 - 400 - 64);
  assert.ok(report.droppedTurns > 0);
  assert.ok(report.historyTurns >= 1, 'latest turn kept');
  const last = messages[messages.length - 1];
  assert.equal(last.role, 'user');
  assert.ok(last.content.includes('Continue the story'), 'task never cut');
  assert.ok(messages[0].content.includes(RATINGS.find((r) => r.id === 'mature').directive), 'rating never cut');
  assert.ok(messages[0].content.includes('Point of view:'), 'style never cut');
  assert.ok(messages[messages.length - 2].content.includes('Turn 39'), 'the latest turn survives');
  // a roomy context cuts nothing
  const roomy = buildProse({ project: p, taskId: 'write.continue', vars: { words: 200 }, contextTokens: 32000, maxOutputTokens: 400 });
  assert.deepEqual(roomy.report.cuts, []);
  assert.equal(roomy.report.droppedTurns, 0);
});

test('budget: history keeps 30% of the budget before other sections are cut', () => {
  const p = bigProject();
  const { report } = buildProse({ project: p, taskId: 'write.continue', vars: { words: 200 }, contextTokens: 6000, maxOutputTokens: 400 });
  if (report.cuts.some((c) => c.startsWith('lore:'))) {
    assert.ok(report.tokens.history >= 0.3 * report.budget - 200, `history ${report.tokens.history} of budget ${report.budget}`);
  }
  assert.ok(report.tokens.total <= report.budget || report.cuts.some((c) => c.startsWith('over budget')));
});

test('buildUtility: json reply format, rating when rated, digest and scene context, images, vision system', () => {
  const { p } = sample();
  p.story.outline.push(newBeat({ title: 'Stranger', summary: 'Ines arrives.' }));
  const j = buildUtility({ project: p, taskId: 'write.describe', vars: { selection: 'the bar' }, tail: 'x'.repeat(30000) });
  assert.equal(j.messages.length, 2);
  const [sys, user] = j.messages;
  assert.ok(sys.content.startsWith(JSON_SYSTEM));
  assert.ok(sys.content.includes(RATINGS.find((r) => r.id === 'mature').directive), 'rated');
  assert.ok(sys.content.includes('STORY BIBLE') && sys.content.includes('Maren Holt (protagonist): Runs the pub.'));
  assert.ok(sys.content.includes('1. Stranger: Ines arrives.'));
  assert.ok(sys.content.includes('LATEST STORY TEXT'));
  assert.ok(j.report.cuts[0].startsWith('tail: trimmed'));
  assert.ok(user.content.endsWith(`Reply with JSON in exactly this form:\n${TASKS['write.describe'].format}`));
  assert.ok(user.content.includes('the bar'));
  const unrated = buildUtility({ project: p, taskId: 'forge.location', vars: { name: 'Pier' } });
  assert.ok(!unrated.messages[0].content.includes('Content: mature'));
  const v = buildUtility({ project: null, taskId: 'vision.describe', images: ['data:image/png;base64,AAAA'], ratingId: 'teen' });
  assert.ok(v.messages[0].content.startsWith(VISION_SYSTEM));
  assert.ok(v.messages[0].content.includes('Content: teen'));
  assert.deepEqual(v.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
  assert.equal(v.messages[1].content[0].type, 'text');
  // scene tail defaults to the active chapter's prose
  const sc = buildUtility({ project: p, taskId: 'write.suggest' });
  assert.ok(sc.messages[0].content.includes('Tobias came in from the rain.'));
  assert.ok(!sc.messages[0].content.includes('[Direction'));
});

test('buildDigest fits its budget', () => {
  const p = bigProject();
  for (let i = 0; i < 30; i++) p.story.outline.push(newBeat({ title: `Beat ${i}`, summary: 'Something long happens here with many words in it.' }));
  const d = buildDigest(p, { maxTokens: 300 });
  assert.ok(d.length / 3.6 <= 301, `digest ${d.length} chars`);
  assert.ok(buildDigest(p).includes('Characters:'));
});

test('0.3.0 report: lore with reasons, recall, card, banned words; prompt.js re-exports the card helpers', async () => {
  const mod = await import('../app/js/core/prompt.js');
  for (const n of ['greetingsFor', 'cardFields', 'characterValues']) assert.equal(typeof mod[n], 'function', n);
  const { p } = sample();
  p.settings.customDirective = 'No clichés.{{banned "shiver"}}';
  const { report } = buildProse({ project: p, taskId: 'write.continue', contextTokens: 32000 });
  assert.ok(Array.isArray(report.loreDetail) && report.loreDetail.every((r) => typeof r.why === 'string'));
  assert.equal(report.loreDetail.find((r) => r.name === 'Fog Rule').why, 'always in context');
  assert.equal(report.loreDetail.find((r) => r.name === 'Ward Law').reason, 'no-match');
  assert.deepEqual(report.banned, ['shiver']);
  assert.equal(report.card, null, 'no explicit lead character');
  assert.equal(report.recallMode, 'keywords');
  assert.ok(Array.isArray(report.recall));
});

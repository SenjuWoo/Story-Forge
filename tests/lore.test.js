import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runLore, matchKey, parseRegexKey, primaryKeys, inScope, loreReason, entryLore } from '../app/js/core/lore.js';
import { buildProse } from '../app/js/core/prompt.js';
import { newProject, newEntry, newSession, newMsg } from '../app/js/core/schema.js';

const lore = (name, opts = {}) => newEntry('lore', { name, body: `${name} text.`, ...opts });
const fired = (r) => r.active.map((a) => a.name);
const row = (r, name) => r.report.find((x) => x.name === name);

test('keys: whole words in any script, case rules, regex keys, the last match wins', () => {
  assert.equal(matchKey('the beacon burned', 'beacon'), 4);
  assert.equal(matchKey('beacons', 'beacon'), -1, 'whole words by default');
  assert.equal(matchKey('beacons', 'beacon', { wholeWords: false }), 0);
  assert.equal(matchKey('The BEACON', 'beacon'), 4, 'case-insensitive by default');
  assert.equal(matchKey('The BEACON', 'beacon', { caseSensitive: true }), -1);
  assert.equal(matchKey('灯台の光', '灯台'), 0, 'scripts without spaces match as text');
  assert.equal(matchKey('a ward, then a ward', 'ward'), 15, 'latest mention');
  assert.ok(parseRegexKey('/drag(on|ons)/i') instanceof RegExp);
  assert.equal(parseRegexKey('/a/b/'), null, 'an unescaped slash inside is not a regex key');
  assert.equal(parseRegexKey('plain'), null);
  assert.ok(matchKey('Two DRAGONS flew', '/drag(on|ons)/i') >= 0);
  assert.equal(matchKey('Two dragons flew', '/^dragons/'), -1);
});

test('primary keys: name and aliases count unless matchName is off; scopes', () => {
  const e = lore('The Dark Light', { keys: ['beacon'], aliases: ['the dead lamp'] });
  assert.deepEqual(primaryKeys(e).sort(), ['The Dark Light', 'beacon', 'the dead lamp']);
  e.lore = { matchName: false };
  assert.deepEqual(primaryKeys(e), ['beacon']);
  const scene = { castIds: ['c1'], sessionId: 's1', playerId: 'p1', hasSession: true };
  assert.equal(inScope(entryLore({ lore: { scope: 'character', ownerId: 'c1' } }), scene), true);
  assert.equal(inScope(entryLore({ lore: { scope: 'character', ownerId: 'c2' } }), scene), false);
  assert.equal(inScope(entryLore({ lore: { scope: 'session', ownerId: 's2' } }), scene), false);
  assert.equal(inScope(entryLore({ lore: { scope: 'persona', ownerId: 'p1' } }), scene), true);
  assert.equal(inScope(entryLore({ lore: { scope: 'persona' } }), { ...scene, hasSession: false }), false);
});

test('secondary keys: and any, not all, not any, and all', () => {
  const mk = (logic) => lore(`L-${logic}`, { keys: ['gate'], lore: { secondary: ['north', 'night'], logic } });
  const entries = ['any', 'not_all', 'none', 'all'].map(mk);
  const scan = (text) => fired(runLore({ entries, scanText: text, timed: false }));
  assert.deepEqual(scan('the gate in the north at night').sort(), ['L-all', 'L-any']);
  assert.deepEqual(scan('the gate in the north').sort(), ['L-any', 'L-not_all']);
  assert.deepEqual(scan('the gate').sort(), ['L-none', 'L-not_all']);
  const r = runLore({ entries, scanText: 'the gate', timed: false });
  assert.equal(row(r, 'L-all').reason, 'secondary');
  assert.match(loreReason(row(r, 'L-all')), /and also/);
});

test('chance, groups (override, weight, scoring) and the entry cap', () => {
  const coin = lore('Coin', { keys: ['coin'], lore: { probability: 40 } });
  assert.deepEqual(fired(runLore({ entries: [coin], scanText: 'a coin', rng: () => 0.3, timed: false })), ['Coin']);
  const miss = runLore({ entries: [coin], scanText: 'a coin', rng: () => 0.5, timed: false });
  assert.equal(miss.active.length, 0);
  assert.equal(row(miss, 'Coin').reason, 'chance');

  const a = lore('Red', { keys: ['door'], lore: { group: 'door' } });
  const b = lore('Blue', { keys: ['door'], lore: { group: 'door', groupWeight: 300 } });
  assert.deepEqual(fired(runLore({ entries: [a, b], scanText: 'the door', rng: () => 0.1, timed: false })), ['Red']);
  assert.deepEqual(fired(runLore({ entries: [a, b], scanText: 'the door', rng: () => 0.9, timed: false })), ['Blue']);
  const r = runLore({ entries: [a, b], scanText: 'the door', rng: () => 0.9, timed: false });
  assert.match(row(r, 'Red').detail, /lost "door" to Blue/);
  const c = lore('Green', { keys: ['door'], priority: 90, lore: { group: 'door', groupOverride: true } });
  assert.deepEqual(fired(runLore({ entries: [a, b, c], scanText: 'the door', rng: () => 0.1, timed: false })), ['Green']);
  const scored = lore('Scored', { keys: ['door', 'iron'], lore: { group: 'door', useGroupScoring: true } });
  const plain = lore('Plain', { keys: ['door'], lore: { group: 'door', useGroupScoring: true } });
  assert.deepEqual(fired(runLore({ entries: [plain, scored], scanText: 'the iron door', rng: () => 0, timed: false })), ['Scored']);

  const many = Array.from({ length: 5 }, (_, i) => lore(`E${i}`, { always: true, priority: i }));
  assert.deepEqual(fired(runLore({ entries: many, scanText: '', max: 2, timed: false })), ['E4', 'E3']);
  const capped = runLore({ entries: many, scanText: '', settings: { maxEntries: 3 }, timed: false });
  assert.equal(capped.active.length, 3);
  assert.equal(row(capped, 'E0').reason, 'max-entries');
});

test('recursion: lore brings in lore when on; prevent, exclude and delay-until-recursion', () => {
  const a = lore('Harbor', { keys: ['harbor'], body: 'The harbor is watched by the Guild.' });
  const b = lore('Guild', { keys: ['Guild'], body: 'The Guild taxes fish.' });
  const settings = { recursive: true };
  assert.deepEqual(fired(runLore({ entries: [a, b], scanText: 'at the harbor', timed: false })), ['Harbor'], 'off by default');
  const r = runLore({ entries: [a, b], scanText: 'at the harbor', settings, timed: false });
  assert.deepEqual(fired(r).sort(), ['Guild', 'Harbor']);
  assert.equal(row(r, 'Guild').reason, 'recursion');
  assert.match(loreReason(row(r, 'Guild')), /in other lore/);

  a.lore = { preventRecursion: true };
  assert.deepEqual(fired(runLore({ entries: [a, b], scanText: 'at the harbor', settings, timed: false })), ['Harbor']);
  a.lore = {};
  b.lore = { excludeRecursion: true };
  assert.deepEqual(fired(runLore({ entries: [a, b], scanText: 'at the harbor', settings, timed: false })), ['Harbor']);
  b.lore = { delayUntilRecursion: true };
  const d = runLore({ entries: [a, b], scanText: 'harbor and the Guild', settings, timed: false });
  assert.deepEqual(fired(d).sort(), ['Guild', 'Harbor'], 'delayed entry still comes in on the recursion pass');
  const only = runLore({ entries: [b], scanText: 'the Guild', settings, timed: false });
  assert.equal(only.active.length, 0, 'only ever comes in through other lore');
  assert.equal(row(only, 'Guild').reason, 'recursion-only');
});

test('timed effects: sticky stays, cooldown rests, delay waits; the chat going back clears them', () => {
  const s = lore('Storm', { keys: ['storm'], lore: { sticky: 2, cooldown: 2 } });
  let r = runLore({ entries: [s], messages: ['a storm comes'], turn: 1 });
  assert.deepEqual(fired(r), ['Storm']);
  assert.deepEqual(r.state.sticky[s.id], { start: 1, end: 3 });
  r = runLore({ entries: [s], messages: ['a storm comes', 'calm'], state: r.state, turn: 2 });
  assert.deepEqual(fired(r), ['Storm'], 'sticky without a key');
  assert.equal(row(r, 'Storm').reason, 'sticky');
  r = runLore({ entries: [s], messages: ['a storm comes', 'calm', 'storm again'], state: r.state, turn: 3 });
  assert.equal(r.active.length, 0, 'sticky ended, protected cooldown started');
  assert.equal(row(r, 'Storm').reason, 'cooldown');
  assert.equal(r.state.cooldown[s.id].protected, true);
  r = runLore({ entries: [s], messages: ['storm'], state: r.state, turn: 5 });
  assert.deepEqual(fired(r), ['Storm'], 'cooldown over');

  const late = lore('Late', { keys: ['bell'], lore: { delay: 3 } });
  assert.equal(row(runLore({ entries: [late], messages: ['bell', 'bell'], turn: 2 }), 'Late').reason, 'delay');
  assert.deepEqual(fired(runLore({ entries: [late], messages: ['bell', 'bell', 'bell'], turn: 3 })), ['Late']);

  const sticky = runLore({ entries: [s], messages: ['storm'], turn: 4 }).state;
  const back = runLore({ entries: [s], messages: ['calm'], state: sticky, turn: 3 });
  assert.equal(back.active.length, 0, 'swiping back before the start drops the timer');
  assert.equal(back.state.sticky[s.id], undefined);
});

test('budget: percent of the context, a cap, ignore-budget entries pass', () => {
  const big = (n, opts = {}) => lore(n, { always: true, body: 'word '.repeat(200), ...opts });
  const r = runLore({ entries: [big('A', { priority: 9 }), big('B', { priority: 5 }), big('C', { priority: 1, lore: { ignoreBudget: true } })], scanText: '', settings: { budgetPercent: 10 }, contextTokens: 3000, timed: false });
  assert.equal(r.budget, 300);
  assert.deepEqual(fired(r), ['A', 'C']);
  assert.equal(row(r, 'B').reason, 'budget');
  assert.equal(runLore({ entries: [], settings: { budgetPercent: 50, budgetCap: 100 }, contextTokens: 8000 }).budget, 100);
});

test('scan depth in messages, min activations reads further back', () => {
  const old = lore('Old', { keys: ['anchor'] });
  const messages = ['the anchor', 'b', 'c', 'd'];
  assert.equal(runLore({ entries: [old], messages, settings: { scanDepth: 2 }, timed: false }).active.length, 0);
  assert.equal(runLore({ entries: [old], messages, settings: { scanDepth: 2, minActivations: 1 }, timed: false }).active.length, 1);
  old.lore = { scanDepth: 4 };
  assert.equal(runLore({ entries: [old], messages, settings: { scanDepth: 1 }, timed: false }).active.length, 1, 'entry scan depth wins');
});

test('buildProse places lore by position: before/after the cast, depth, outlet, author note; reasons reach the report', () => {
  const p = newProject({ settings: { customDirective: 'Keep it short.' } });
  const ann = newEntry('character', { name: 'Ann', summary: 'A pilot.' });
  p.codex.push(
    ann,
    lore('Before', { always: true, body: 'BEFORE-TEXT', lore: { position: 'before_cast' } }),
    lore('After', { always: true, body: 'AFTER-TEXT', lore: { position: 'after_cast' } }),
    lore('Deep', { always: true, body: 'DEPTH-TEXT', lore: { position: 'depth', depth: 1, role: 'user' } }),
    lore('Outlet', { always: true, body: 'OUTLET-TEXT', lore: { position: 'outlet', outletName: 'weather' } }),
    lore('Note', { always: true, body: 'NOTE-TEXT', lore: { position: 'note_top' } }),
    lore('Plain', { always: true, body: 'LORE-SLOT-TEXT' }),
    lore('Unused', { keys: ['zeppelin'] })
  );
  p.settings.customDirective = 'Keep it short. {{outlet::weather}}';
  const history = [{ role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }, { role: 'user', content: 'three' }];
  const { messages, report } = buildProse({ project: p, taskId: 'write.continue', history, castIds: [ann.id], contextTokens: 32000 });
  const sys = messages[0].content;
  const at = (s) => sys.indexOf(s);
  assert.ok(at('BEFORE-TEXT') >= 0 && at('BEFORE-TEXT') < at('A pilot.') && at('A pilot.') < at('AFTER-TEXT'), 'around the cast');
  assert.ok(at('NOTE-TEXT') >= 0 && at('NOTE-TEXT') < at('Keep it short.'), 'author note top');
  assert.ok(sys.includes('Keep it short. OUTLET-TEXT'), 'outlet macro filled');
  assert.equal(sys.split('OUTLET-TEXT').length, 2, 'outlet text only where asked');
  assert.ok(sys.includes('LORE-SLOT-TEXT'));
  const deep = messages.findIndex((m) => m.content.includes('DEPTH-TEXT'));
  assert.ok(deep > 0);
  assert.equal(messages[deep].role, 'user');
  assert.equal(messages[deep + 1].content, 'three', 'one message from the end');
  assert.ok(report.lore.includes('Outlet') && report.lore.includes('Before'));
  const unused = report.loreDetail.find((r) => r.name === 'Unused');
  assert.equal(unused.fired, false);
  assert.equal(unused.why, 'no key in the recent text');
});

test('buildProse: timed lore state and {{setvar}} come back for the caller to keep', () => {
  const p = newProject();
  const s = newSession({ messages: [newMsg('player', 'The storm breaks.')] });
  p.play.sessions.push(s);
  p.codex.push(lore('Storm', { keys: ['storm'], body: 'Rain. {{setvar::wet::yes}}', lore: { sticky: 3 } }));
  const built = buildProse({ project: p, taskId: 'play.turn', session: s, contextTokens: 32000 });
  assert.deepEqual(built.loreState.sticky[p.codex[0].id], { start: 1, end: 4 });
  assert.equal(built.macroVars.local.wet, 'yes');
  assert.equal(s.vars, undefined, 'buildProse never writes the session');
  const again = buildProse({ project: p, taskId: 'play.turn', session: s, contextTokens: 32000, loreState: built.loreState, turn: 2, history: [{ role: 'user', content: 'calm' }] });
  assert.ok(again.report.lore.includes('Storm'), 'sticky across turns');
});

test('buildProse: character lore only while its owner is in the scene; no slot means no place', () => {
  const p = newProject();
  const ann = newEntry('character', { name: 'Ann' });
  const bo = newEntry('character', { name: 'Bo' });
  p.codex.push(ann, bo, lore('Ann secret', { always: true, body: 'ANN-LORE', lore: { scope: 'character', ownerId: ann.id } }));
  const withAnn = buildProse({ project: p, taskId: 'write.continue', castIds: [ann.id], history: [{ role: 'user', content: 'go' }] });
  assert.ok(withAnn.messages[0].content.includes('ANN-LORE'));
  const withBo = buildProse({ project: p, taskId: 'write.continue', castIds: [bo.id], history: [{ role: 'user', content: 'Bo waits' }] });
  assert.ok(!withBo.messages[0].content.includes('ANN-LORE'));
  assert.equal(withBo.report.loreDetail[0].reason, 'scope');

  p.codex.push(lore('Nameless outlet', { always: true, lore: { position: 'outlet' } }));
  const r = buildProse({ project: p, taskId: 'write.continue', castIds: [ann.id], history: [{ role: 'user', content: 'go' }] });
  const nameless = r.report.loreDetail.find((x) => x.name === 'Nameless outlet');
  assert.equal(nameless.reason, 'no-place');
  assert.equal(nameless.why, 'this prompt stack has no place for it');
});

// RPG mode (core/rpg.js, SPEC 6.23): dice, sheets, the adjudication answer, the GM's state line,
// turns and rounds, scenario projects, and whole turns through the real context (offline demo and
// scripted providers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  statMod, statIdOf, rollCheck, outcomeLine, parseAdjudication, parseStateBlock, applyStateBlock, newRpgState, rpgOf,
  activePlayer, nextTurn, setTurn, sheetSummary, newRpgProject, startRpg, rpgTurn, resolveRound, rpgContinue,
  regenerateRpgReply, syncRpgVersion, changesOf, matchPlayer, levelForXp, updateSheet, addPlayer, removePlayer, setPending,
  addQuest, setQuest, RpgError, RPG_SCENARIOS, RPG_ARCHETYPES, RPG_STATS, RPG_LEVEL_XP
} from '../app/js/core/rpg.js';
import { newSession, newMsg, msgText, migrateProject, entriesOfType } from '../app/js/core/schema.js';
import { sessionHistory } from '../app/js/core/prompt.js';
import { transcript } from '../app/js/core/memory.js';
import { GENRES, RATINGS, TASKS } from '../app/js/data/index.js';
import { createContext } from '../app/js/core/context.js';
import { firstRunSettings } from '../app/js/core/settings.js';
import { createPresets } from '../app/js/core/presets.js';
import { MemoryStore } from '../app/js/core/store.js';
import { LLMError } from '../app/js/core/llm.js';
import { scriptedContext, byTask } from './fixtures/engine-helpers.js';

function offlineContext() {
  const settings = firstRunSettings();
  settings.roles.writer = { providerId: 'mock', model: '' };
  const forbidden = async (url) => { throw new Error(`touched the network: ${url}`); };
  return createContext({ store: new MemoryStore(), settings, presets: createPresets(), fetchImpl: forbidden });
}

function party(extra = {}) {
  const s = newSession({ mode: 'adventure' });
  s.rpg = newRpgState({ seed: 42, players: [{ name: 'Mara Quell', archetypeId: 'rogue' }, { name: 'Kel', archetypeId: 'fighter' }], ...extra });
  return s;
}

// ---------- stats and dice ----------

test('modifiers: floor((score - 10) / 2)', () => {
  assert.deepEqual([1, 8, 9, 10, 11, 12, 15, 20, 30].map(statMod), [-5, -1, -1, 0, 0, 1, 2, 5, 10]);
  assert.equal(statIdOf('Dexterity'), 'agility');
  assert.equal(statIdOf('STR'), 'might');
  assert.equal(statIdOf('perception'), 'insight');
  assert.equal(statIdOf('Presence'), 'presence');
  assert.equal(statIdOf('banana'), '');
});

test('dice are reproducible from the seed and the counter', () => {
  const a = party();
  const b = party();
  const pa = rpgOf(a).party[0].id;
  const pb = rpgOf(b).party[0].id;
  const ra = Array.from({ length: 20 }, () => rollCheck(a, pa, 'agility', 12).kept);
  const rb = Array.from({ length: 20 }, () => rollCheck(b, pb, 'agility', 12).kept);
  assert.deepEqual(ra, rb, 'same seed, same rolls');
  assert.equal(rpgOf(a).rolls, 20);
  assert.equal(rpgOf(a).log.length, 20);
  const c = party({ seed: 7 });
  const rc = Array.from({ length: 20 }, () => rollCheck(c, rpgOf(c).party[0].id, 'agility', 12).kept);
  assert.notDeepEqual(ra, rc, 'another seed rolls differently');
});

test('d20 odds: uniform faces, advantage helps, crits and fumbles', () => {
  const s = party({ seed: 1 });
  const id = rpgOf(s).party[1].id; // fighter, Might 15 (+2)
  const counts = new Array(21).fill(0);
  const N = 20000;
  for (let i = 0; i < N; i++) counts[rollCheck(s, id, 'might', 12).kept]++;
  for (let f = 1; f <= 20; f++) assert.ok(Math.abs(counts[f] / N - 0.05) < 0.01, `face ${f}: ${counts[f]}`);
  rpgOf(s).log = [];
  let adv = 0;
  let dis = 0;
  for (let i = 0; i < 4000; i++) { adv += rollCheck(s, id, 'might', 12, { advantage: 'advantage' }).kept; dis += rollCheck(s, id, 'might', 12, { advantage: 'disadvantage' }).kept; }
  assert.ok(adv / 4000 > 13 && dis / 4000 < 8, `advantage ${adv / 4000}, disadvantage ${dis / 4000}`);
  const r = rollCheck(s, id, 'might', 99);
  assert.equal(r.dc, 25, 'DC clamped');
  assert.equal(r.mod, 2);
  assert.equal(r.total, r.kept + 2);
  assert.equal(r.outcome, r.kept === 20 ? 'crit' : r.kept === 1 ? 'fumble' : r.total >= 25 ? 'success' : 'fail');
  assert.match(outcomeLine({ ...r, kept: 12, total: 14, outcome: 'fail', margin: -11, dice: [12] }), /Kel, Might check against DC 25 \(nearly impossible\): rolled 12 \+2 = 14, failure by 11/);
  assert.match(outcomeLine({ ...r, kept: 20, total: 22, outcome: 'crit', margin: -3, dice: [20] }), /critical success/);
});

// ---------- adjudication ----------

test('adjudication answers: objects, junk around JSON, plain words, garbage means no roll', () => {
  assert.deepEqual(parseAdjudication({ roll: true, stat: 'Dexterity', dc: '14', advantage: 'Advantage', why: 'slippery' }),
    { roll: true, stat: 'agility', dc: 14, advantage: 'advantage', why: 'slippery' });
  assert.equal(parseAdjudication({ roll: false, stat: 'might', dc: 12 }).roll, false);
  assert.equal(parseAdjudication('Sure! Here it is: {"roll": "yes", "stat": "STR", "dc": 40} hope that helps').dc, 25);
  assert.equal(parseAdjudication('{"roll": "yes", "stat": "STR"}').stat, 'might');
  const words = parseAdjudication('Yes, this needs a Wisdom check, DC 13 with disadvantage.');
  assert.deepEqual([words.roll, words.stat, words.dc, words.advantage], [true, 'insight', 13, 'disadvantage']);
  assert.equal(parseAdjudication('No roll needed.').roll, false);
  for (const junk of [null, undefined, '', '???', 42, [], { foo: 1 }, 'lorem ipsum dolor']) {
    assert.equal(parseAdjudication(junk).roll, false, `junk ${JSON.stringify(junk)}`);
  }
  // A roll with no stat guesses from the action's words.
  assert.equal(parseAdjudication({ roll: true }, { action: 'I try to sneak past the guard' }).stat, 'agility');
  assert.equal(parseAdjudication({ roll: true, dc: 'hard' }).dc, 12);
});

// ---------- the state line ----------

test('state line: parsed, stripped, applied with loose names and clamping', () => {
  const s = party();
  const r = rpgOf(s);
  const [mara, kel] = r.party;
  mara.hp = 5;
  const reply = 'The trap snaps shut on Mara\'s ankle.\n\nKel hauls the chest open.\n\n[[ HP: mara -4 ; xp:+20; Gold: Kel +15; item:+Rusty key; ITEM:Kel -Shield; cond:+Poisoned; quest:+Find the bell; hp:Ghoul -6 ]]';
  const out = applyStateBlock(s, reply, { actorIds: [mara.id] });
  assert.equal(out.text, 'The trap snaps shut on Mara\'s ankle.\n\nKel hauls the chest open.');
  assert.equal(mara.hp, 1);
  assert.equal(mara.xp, 20);
  assert.equal(kel.xp, 20, 'unnamed XP is shared by the party');
  assert.equal(kel.gold, 10 + 15);
  assert.ok(mara.inventory.some((x) => x.name === 'Rusty key'), 'unnamed item goes to the actor');
  assert.ok(!kel.inventory.some((x) => x.name === 'Shield'));
  assert.deepEqual(mara.conditions, ['Poisoned']);
  assert.equal(r.quests[0].title, 'Find the bell');
  assert.ok(out.changes.some((c) => c.text === 'Mara Quell -4 HP'));
  assert.ok(!out.changes.some((c) => /Ghoul/.test(c.text)), 'a monster\'s hp is dropped, not given to a player');
  // Down at 0, never below; healing above max is clamped; Down lifts.
  applyStateBlock(s, 'Ouch. [[hp:Mara -50]]', { actorIds: [mara.id] });
  assert.equal(mara.hp, 0);
  assert.ok(mara.conditions.includes('Down'));
  applyStateBlock(s, 'Better. [[hp:Mara +500; cond:-poisoned; quest:done find the BELL]]', { actorIds: [mara.id] });
  assert.equal(mara.hp, mara.maxHp);
  assert.ok(!mara.conditions.includes('Down') && !mara.conditions.includes('Poisoned'));
  assert.equal(r.quests[0].status, 'done');
});

test('state line: malformed, missing, single brackets, unclosed, code fences', () => {
  const s = party();
  const r = rpgOf(s);
  const mara = r.party[0];
  assert.deepEqual(applyStateBlock(s, 'Just prose. Nothing else.').changes, []);
  assert.equal(applyStateBlock(s, 'Just prose.').text, 'Just prose.');
  assert.equal(applyStateBlock(s, 'Text.\n[[nonsense here]]').changes.length, 0);
  const one = applyStateBlock(s, 'Text.\n[xp: +30]', { actorIds: [mara.id] });
  assert.equal(one.text, 'Text.');
  assert.equal(mara.xp, 30);
  const cut = applyStateBlock(s, 'Text goes on.\n\n[[gold:+5; item:+Ro', { actorIds: [mara.id] });
  assert.equal(cut.text, 'Text goes on.');
  assert.equal(mara.gold, 25 + 5);
  const fenced = applyStateBlock(s, 'Story.\n```\n[[hp:Mara -1]]\n```', { actorIds: [mara.id] });
  assert.equal(fenced.text, 'Story.');
  assert.ok(fenced.changes.length === 1);
  // Typos and first names, "you", item quantities and verbs.
  applyStateBlock(s, 'x [[item:Marra +2 Arrows; item:you +Arrows x3; item:Kel gains a rope; gold:-1000]]', { actorIds: [mara.id] });
  assert.equal(mara.inventory.find((i) => i.name === 'Arrows').qty, 5);
  assert.ok(r.party[1].inventory.some((i) => i.name === 'rope'));
  assert.equal(mara.gold, 0, 'gold never goes below zero');
  assert.equal(matchPlayer(r.party, 'Mara Q.'), mara);
  assert.equal(matchPlayer(r.party, 'Bandit'), null);
  assert.deepEqual(parseStateBlock('A [[ but no keys at all and a newline\nlater text').entries, []);
});

test('XP levels up with HP growth', () => {
  const s = party();
  const kel = rpgOf(s).party[1];
  const hp0 = kel.maxHp;
  const out = applyStateBlock(s, 'Won. [[xp:Kel +260]]');
  assert.equal(kel.level, 3);
  assert.equal(levelForXp(kel.xp), 3);
  const growth = 6 + statMod(kel.stats.toughness);
  assert.equal(kel.maxHp, hp0 + 2 * growth);
  assert.equal(out.changes.filter((c) => c.kind === 'level').length, 2);
  applyStateBlock(s, 'x [[xp:Kel +100000]]');
  assert.equal(kel.level, RPG_LEVEL_XP.length, 'level cap');
  // By hand: more XP levels up too, HP 0 sets Down.
  const mara = rpgOf(s).party[0];
  updateSheet(s, mara.id, { xp: 120, hp: 0 });
  assert.equal(mara.level, 2);
  assert.ok(mara.conditions.includes('Down'));
});

// ---------- turns, rounds, party ----------

test('hot-seat turns rotate and count rounds; players join and leave', () => {
  const s = party();
  const r = rpgOf(s);
  assert.equal(activePlayer(s).name, 'Mara Quell');
  assert.equal(nextTurn(s).name, 'Kel');
  assert.equal(r.turn.round, 1);
  assert.equal(nextTurn(s).name, 'Mara Quell');
  assert.equal(r.turn.round, 2);
  const ines = addPlayer(s, { name: 'Ines', archetypeId: 'mage' });
  assert.equal(r.turn.order.length, 3);
  setTurn(s, ines.id);
  assert.equal(activePlayer(s).name, 'Ines');
  removePlayer(s, r.party[1].id);
  assert.equal(activePlayer(s).name, 'Ines', 'removing someone else keeps the turn');
  for (let i = 0; i < 6; i++) addPlayer(s, { name: `P${i}` });
  assert.equal(r.party.length, 6, 'six players at most');
  const sum = sheetSummary(s, { maxChars: 600 });
  assert.ok(sum.length <= 600);
  assert.match(sheetSummary(s), /Mara Quell \(Rogue, level 1\): HP \d+\/\d+/);
  addQuest(s, 'Find the bell');
  setQuest(s, r.quests[0].id, 'done');
  assert.match(sheetSummary(s), /Find the bell \(done\)/);
});

test('player messages carry their own names in history and transcript', () => {
  const p = newRpgProject('bell-below');
  const s = party();
  s.persona = { name: 'Mara and Kel' };
  s.messages.push(newMsg('player', 'I open the door', { inputMode: 'do', name: 'Kel' }), newMsg('player', 'Wait!', { inputMode: 'say', name: 'Mara Quell' }));
  const h = sessionHistory(p, s);
  assert.equal(h[0].content, 'Kel open the door');
  assert.equal(h[1].content, 'Mara Quell says: "Wait!"');
  assert.match(transcript(p, s), /Kel open the door/);
});

// ---------- scenarios ----------

test('scenarios and archetypes are complete; newRpgProject is a valid project', () => {
  assert.ok(RPG_ARCHETYPES.length >= 8 && RPG_ARCHETYPES.length <= 10);
  for (const a of RPG_ARCHETYPES) {
    assert.deepEqual(Object.keys(a.stats).sort(), RPG_STATS.map((x) => x.id).sort(), a.id);
    assert.ok(a.hp > 0 && a.hpGrowth > 0 && a.ability.name && a.ability.text && a.gear.length, a.id);
  }
  assert.ok(RPG_SCENARIOS.length >= 5);
  for (const sc of RPG_SCENARIOS) {
    for (const g of sc.genreIds) assert.ok(GENRES.some((x) => x.id === g), `${sc.id}: genre ${g}`);
    assert.ok(RATINGS.some((x) => x.id === sc.ratingId), `${sc.id}: rating`);
    assert.ok(sc.npcs.length >= 2 && sc.npcs.length <= 4 && sc.places.length >= 3 && sc.places.length <= 5, sc.id);
    assert.ok(sc.title && sc.premise && sc.opening && sc.quest.title, sc.id);
    for (const n of sc.npcs) assert.ok(n.age, `${sc.id}: ${n.name} has a stated age`);
    const p = newRpgProject(sc.id);
    const again = migrateProject(JSON.parse(JSON.stringify(p)));
    assert.equal(again.title, sc.title);
    assert.equal(entriesOfType(again, 'character').length, sc.npcs.length);
    assert.equal(entriesOfType(again, 'location').length, sc.places.length);
    assert.equal(again.settings.ratingId, sc.ratingId);
    assert.deepEqual(again.settings.genreIds, sc.genreIds);
    assert.equal(again.ext.rpg.scenarioId, sc.id);
  }
  for (const id of ['rpg.open', 'rpg.turn', 'rpg.story', 'rpg.adjudicate']) assert.ok(TASKS[id], id);
  assert.match(TASKS['rpg.turn'].instruction, /\[\[hp:Name -4; xp:\+20/);
});

// ---------- whole turns ----------

test('offline demo: start, a Do turn rolls and changes the sheet, the turn passes', async () => {
  const ctx = offlineContext();
  const p = newRpgProject('bell-below');
  const deltas = [];
  const s = await startRpg(ctx, p, {
    scenarioId: 'this', rules: 'rpg', coop: 'turns',
    players: [{ name: 'Mara', archetypeId: 'rogue' }, { name: 'Kel', archetypeId: 'fighter' }],
    onDelta: (d) => deltas.push(d)
  });
  assert.equal(p.play.activeSessionId, s.id);
  assert.equal(s.mode, 'adventure');
  assert.equal(s.messages.length, 1);
  assert.ok(msgText(s.messages[0]).length > 40);
  assert.equal(s.title, 'The Bell Below Hollowmere');
  assert.equal(rpgOf(s).quests[0].title, 'Silence the bell under the abbey');
  assert.ok(s.castIds.length === 3 && s.locationId, 'NPCs and the first place are in the scene');
  const r = rpgOf(s);
  const before = JSON.stringify(r.party);
  const streamed = [];
  const t = await rpgTurn(ctx, p, s, { input: 'I force the rusted gate open', inputMode: 'do', onDelta: (d) => streamed.push(d) });
  assert.equal(t.player.name, 'Mara');
  assert.equal(t.rolls.length, 1, 'a Do action rolled');
  assert.equal(t.rolls[0].stat, 'might');
  assert.ok(t.changes.length > 0, 'the state line changed the sheet');
  assert.notEqual(JSON.stringify(r.party), before);
  assert.ok(!msgText(t.reply).includes('[['), 'the state line is stripped');
  assert.ok(!streamed.join('').includes('[['), 'and never streamed');
  assert.equal(activePlayer(s).name, 'Kel', 'the turn passed');
  assert.deepEqual(changesOf(t.reply).map((c) => c.text), t.changes.map((c) => c.text));
  // Say never rolls.
  const say = await rpgTurn(ctx, p, s, { input: 'Stay close to me.', inputMode: 'say' });
  assert.equal(say.rolls.length, 0);
  assert.equal(activePlayer(s).name, 'Mara');
  await t.summary;
});

test('a stopped turn is undone completely, and the retry rolls the same number', async () => {
  const s0 = newRpgProject('glass-vault');
  let fail = true;
  const { ctx } = scriptedContext(byTask({
    'rpg.open': 'Rain on the window.',
    'rpg.adjudicate': { roll: true, stat: 'agility', dc: 14, advantage: 'none', why: 'guards' },
    'rpg.turn': () => { if (fail) { fail = false; throw new LLMError('server', 'down'); } return 'You slip past.\n[[xp:+15]]'; }
  }));
  const s = await startRpg(ctx, s0, { scenarioId: 'this', players: [{ name: 'Vex', archetypeId: 'rogue' }] });
  const n = rpgOf(s).rolls;
  await assert.rejects(rpgTurn(ctx, s0, s, { input: 'I sneak past the drones' }));
  assert.equal(s.messages.length, 1, 'the player message is gone');
  assert.equal(rpgOf(s).rolls, n, 'the roll counter is back');
  assert.equal(rpgOf(s).log.length, 0);
  const t = await rpgTurn(ctx, s0, s, { input: 'I sneak past the drones' });
  assert.equal(t.rolls[0].n, n, 'the retry rolls with the same counter');
  assert.equal(rpgOf(s).party[0].xp, 15);
});

test('junk adjudication means no roll; a missing state line never fails the turn; story rules never roll', async () => {
  const p = newRpgProject('last-light');
  const { ctx, requests } = scriptedContext(byTask({
    'rpg.open': 'Dawn on the roof.',
    'rpg.adjudicate': 'I am a language model and here is a poem',
    'rpg.turn': 'The door holds. Nothing else happens.',
    'rpg.story': 'You run. The dead follow.'
  }));
  const s = await startRpg(ctx, p, { scenarioId: 'this', players: [{ name: 'Ade', archetypeId: 'scout' }] });
  const t = await rpgTurn(ctx, p, s, { input: 'I barricade the door' });
  assert.equal(t.rolls.length, 0);
  assert.deepEqual(t.changes, []);
  assert.equal(msgText(t.reply), 'The door holds. Nothing else happens.');
  const sheet = requests.find((q) => q.meta.task === 'rpg.turn').messages.map((m) => m.content).join('\n');
  assert.match(sheet, /Ade \(Scout, level 1\)/, 'the GM sees the sheet');
  const story = await startRpg(ctx, p, { scenarioId: 'this', rules: 'story', players: [{ name: 'Ade' }] });
  const before = requests.length;
  const st = await rpgTurn(ctx, p, story, { input: 'I run for the stairs' });
  assert.equal(st.rolls.length, 0);
  assert.deepEqual(requests.slice(before).map((q) => q.meta.task), ['rpg.story'], 'no adjudication in story rules');
});

test('rounds: every action in one GM call, each Do adjudicated, names on the actions', async () => {
  const p = newRpgProject('rum-isles');
  const { ctx, requests } = scriptedContext(byTask({
    'rpg.open': 'The brig floods.',
    'rpg.adjudicate': { roll: true, stat: 'might', dc: 10 },
    'rpg.turn': 'Chaos below decks.\n[[hp:Bo -2; xp:+10; quest:+Escape the brig]]'
  }));
  const s = await startRpg(ctx, p, { scenarioId: 'this', coop: 'rounds', players: [{ name: 'Ann', archetypeId: 'bard' }, { name: 'Bo', archetypeId: 'brute' }, { name: 'Cy', archetypeId: 'tech' }] });
  const [ann, bo, cy] = rpgOf(s).party;
  setPending(s, ann.id, 'Hey, sailor!', 'say');
  setPending(s, bo.id, 'I rip the door off its hinges', 'do');
  setPending(s, cy.id, 'I wedge the bilge pump', 'do');
  const out = await resolveRound(ctx, p, s);
  assert.deepEqual(out.players.map((m) => m.name), ['Ann', 'Bo', 'Cy']);
  assert.equal(out.rolls.length, 2, 'two Do actions rolled, the Say did not');
  assert.equal(requests.filter((q) => q.meta.task === 'rpg.turn').length, 1, 'one GM call for the round');
  const call = requests.find((q) => q.meta.task === 'rpg.turn').messages.map((m) => m.content).join('\n');
  assert.match(call, /Ann says: "Hey, sailor!"/);
  assert.match(call, /Bo rip the door off its hinges/);
  assert.equal(bo.hp, bo.maxHp - 2);
  assert.equal(ann.xp, 10);
  assert.deepEqual(rpgOf(s).pending, {});
  assert.equal(rpgOf(s).turn.round, 2);
  await assert.rejects(resolveRound(ctx, p, s), (e) => e instanceof RpgError && e.code === 'empty_input');
});

test('regenerate reuses the roll and never counts the state twice; swipe follows the version', async () => {
  const p = newRpgProject('derelict');
  let k = 0;
  const { ctx, requests } = scriptedContext(byTask({
    'rpg.open': 'Frost on the glass.',
    'rpg.adjudicate': { roll: true, stat: 'wits', dc: 12 },
    'rpg.turn': () => { k++; return `Version ${k}.\n[[xp:+${k * 10}; gold:+${k}]]`; }
  }));
  const s = await startRpg(ctx, p, { scenarioId: 'this', players: [{ name: 'Rook', archetypeId: 'tech' }] });
  const t = await rpgTurn(ctx, p, s, { input: 'I hack the airlock' });
  const pc = rpgOf(s).party[0];
  assert.equal(pc.xp, 10);
  const rollsBefore = rpgOf(s).rolls;
  const adjBefore = requests.filter((q) => q.meta.task === 'rpg.adjudicate').length;
  const m = await regenerateRpgReply(ctx, p, s, { msgId: t.reply.id });
  assert.equal(m.versions.length, 2);
  assert.equal(msgText(m), 'Version 2.');
  assert.equal(pc.xp, 20, 'state from the new version only');
  assert.equal(rpgOf(s).party[0].xp, 20);
  assert.equal(rpgOf(s).rolls, rollsBefore, 'nothing re-rolled');
  assert.equal(requests.filter((q) => q.meta.task === 'rpg.adjudicate').length, adjBefore, 'no new adjudication');
  const regenCall = requests.filter((q) => q.meta.task === 'rpg.turn').pop().messages.map((x) => x.content).join('\n');
  assert.match(regenCall, /Rook, Wits check against DC 12/, 'the recorded roll is narrated again');
  m.active = 0;
  assert.ok(syncRpgVersion(s, m));
  assert.equal(rpgOf(s).party[0].xp, 10, 'swiping back restores that version\'s state');
  // The opening regenerates from the situation, text only.
  const o = await regenerateRpgReply(ctx, p, s, { msgId: s.messages[0].id });
  assert.equal(o.versions.length, 2);
  // Continue: the party waits, the GM moves on.
  const c = await rpgContinue(ctx, p, s);
  assert.equal(c.role, 'narrator');
});

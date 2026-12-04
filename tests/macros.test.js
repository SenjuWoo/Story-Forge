import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandMacros, renderMacros, formatDate, humanizeDuration, DATA_MACROS, BUILTIN_MACROS } from '../app/js/core/macros.js';
import { renderMacros as utilRender } from '../app/js/core/util.js';
import { buildProse } from '../app/js/core/prompt.js';
import { newProject, newEntry } from '../app/js/core/schema.js';

const NOW = new Date(2026, 2, 7, 15, 4, 9); // Saturday, March 7 2026, 3:04:09 PM local time

test('util re-exports the same expander', () => {
  assert.equal(utilRender, renderMacros);
  assert.ok(DATA_MACROS.includes('charPrompt') && BUILTIN_MACROS.includes('setvar'));
});

test('caller values: exact, case-insensitive, aliases, functions; empty string still wins; unknown stays', () => {
  const values = { user: 'Ines', char: 'Maren', description: 'Tall.', time: 'dusk', fn: () => 'called' };
  assert.equal(renderMacros('{{user}} meets {{CHAR}}', values), 'Ines meets Maren');
  assert.equal(renderMacros('{{charDescription}}', values), 'Tall.', 'alias');
  assert.equal(renderMacros('It is {{time}}.', values, { now: NOW }), 'It is dusk.', 'a caller value beats the built-in');
  assert.equal(renderMacros('[{{input}}]', { input: '' }), '[]');
  assert.equal(renderMacros('{{fn}}', values), 'called');
  assert.equal(renderMacros('{{nobody}} {{ spaced }}', values), '{{nobody}} {{ spaced }}');
  assert.equal(renderMacros('{{user}}', { user: 'I wave at {{char}}', char: 'X' }), 'I wave at {{char}}', 'values are never re-scanned');
  assert.equal(renderMacros('a$&b {{user}}', { user: '$1$&' }), 'a$&b $1$&');
});

test('text macros: newline, space, trim, noop, reverse, comments', () => {
  assert.equal(expandMacros('a{{newline}}b'), 'a\nb');
  assert.equal(expandMacros('a{{space::3}}b'), 'a   b');
  assert.equal(expandMacros('top\n\n{{trim}}\n\nbottom'), 'topbottom');
  const vars = { local: {} };
  assert.equal(expandMacros('x{{noop}}y{{// a note {{setvar::n::1}}z', { vars }), 'xyz', 'a comment ends at the first }} (as in SillyTavern)');
  assert.deepEqual(vars.local, {}, 'nothing inside a comment runs');
  assert.equal(expandMacros('{{reverse::abc}}'), 'cba');
});

test('random, pick and roll: rng for random and dice, pick stable for a chat and a place', () => {
  assert.equal(expandMacros('{{random::a::b::c}}', { rng: () => 0.5 }), 'b');
  assert.equal(expandMacros('{{random:a,b,c}}', { rng: () => 0.99 }), 'c', 'legacy comma form');
  assert.equal(expandMacros('{{roll:2d6+1}}', { rng: () => 0 }), '3');
  assert.equal(expandMacros('{{roll::20}}', { rng: () => 0.999 }), '20');
  const a = expandMacros('{{pick::x::y::z}} {{pick::x::y::z}}', { seed: 'chat-1' });
  assert.equal(expandMacros('{{pick::x::y::z}} {{pick::x::y::z}}', { seed: 'chat-1' }), a, 'same seed, same picks');
  const seeds = new Set(Array.from({ length: 20 }, (_, i) => expandMacros('{{pick::x::y::z}}', { seed: `s${i}` })));
  assert.ok(seeds.size > 1, 'different chats pick differently');
  assert.equal(expandMacros('{{random::{{user}}::{{user}}}}', { values: { user: 'Ines' } }), 'Ines', 'nested inside-out');
});

test('time macros and helpers', () => {
  const env = { now: NOW };
  assert.equal(expandMacros('{{time}}', env), '3:04 PM');
  assert.equal(expandMacros('{{date}}', env), 'March 7, 2026');
  assert.equal(expandMacros('{{weekday}}', env), 'Saturday');
  assert.equal(expandMacros('{{isodate}} {{isotime}}', env), '2026-03-07 15:04');
  assert.equal(expandMacros('{{datetimeformat DD.MM.YY [at] HH:mm}}', env), '07.03.26 at 15:04');
  assert.match(expandMacros('{{time_UTC+2}}', env), /^\d{1,2}:\d\d [AP]M$/);
  assert.equal(formatDate(NOW, 'Do MMM'), '7th Mar');
  assert.equal(humanizeDuration(5 * 60000), '5 minutes');
  assert.equal(humanizeDuration(2 * 86400000), '2 days');
  assert.equal(expandMacros('{{timeDiff::2026-01-02::2026-01-01}}'), 'in a day');
  assert.equal(expandMacros('{{idleDuration}}', { now: NOW, values: { lastUserTime: NOW.getTime() - 3 * 3600000 } }), '3 hours');
});

test('variables: local and global set, get, add, inc, dec, has, delete; stores are mutated', () => {
  const vars = { local: {}, global: { gold: 10 } };
  const out = expandMacros('{{setvar::mood::calm}}{{getvar::mood}} {{addvar::n::2}}{{addvar::n::3}}{{getvar::n}} {{incvar::n}} {{decvar::n}} '
    + '{{hasvar::mood}} {{deletevar::mood}}{{hasvar::mood}} {{addglobalvar::gold::5}}{{getglobalvar::gold}}', { vars });
  assert.equal(out, 'calm 5 6 5 true false 15');
  assert.deepEqual(vars, { local: { n: 5 }, global: { gold: 15 } });
  const list = { local: { items: '["rope"]' } };
  expandMacros('{{addvar::items::lamp}}', { vars: list });
  assert.equal(list.local.items, '["rope","lamp"]');
});

test('SillyTavern 1.19 registry extras: newline count, keyed variables, isMobile, hasExtension, aliases', () => {
  assert.equal(expandMacros('a{{newline::2}}b'), 'a\n\nb');
  assert.equal(expandMacros('{{isMobile}} {{hasExtension::vectors}}'), 'false false');
  assert.equal(renderMacros('{{version}}/{{char_version}}', { charVersion: '2.1' }), '2.1/2.1');
  const vars = { local: {}, global: { inv: '{"bag":"rope"}' } };
  const out = expandMacros('{{setvarkey::list::0::sword}}{{setvarkey::list::1::7}}{{getvarkey::list::0}}/{{getvarkey::list::1}} '
    + '{{setvarindex::obj::door::open}}{{getvarindex::obj::door}} {{getglobalvarkey::inv::bag}}{{setglobalvarindex::inv::belt::knife}} '
    + '[{{getvarkey::missing::0}}]', { vars });
  assert.equal(out, 'sword/7 open rope []');
  assert.equal(vars.local.list, '["sword",7]', 'a numeric key on a new variable makes a list');
  assert.equal(vars.local.obj, '{"door":"open"}');
  assert.equal(vars.global.inv, '{"bag":"rope","belt":"knife"}');
  for (const name of ['setvarkey', 'getvarkey', 'setglobalvarkey', 'getglobalvarkey', 'isMobile', 'hasExtension']) assert.ok(BUILTIN_MACROS.includes(name), name);
});

test('chat macros from a play session: swipes, range, first included, idle time, generation type', async () => {
  const { newSession, newMsg } = await import('../app/js/core/schema.js');
  const p = newProject();
  const s = newSession({ title: 'Chat', summarizedUpTo: 1 });
  const said = newMsg('player', 'Hello.');
  said.versions[0].ts = new Date(NOW.getTime() - 2 * 3600000).toISOString();
  const reply = newMsg('narrator', 'One.');
  reply.versions.push({ text: 'Two.', ts: NOW.toISOString(), model: '' }, { text: 'Three.', ts: NOW.toISOString(), model: '' });
  reply.active = 1;
  s.messages.push(newMsg('narrator', 'Start.'), said, reply);
  p.play.sessions.push(s);
  p.settings.customDirective = 'IDLE={{idleDuration}} SW={{currentSwipeId}}/{{lastSwipeId}} R={{allChatRange}} F={{firstIncludedMessageId}} D={{firstDisplayedMessageId}} G={{lastGenerationType}} M={{isMobile}}';
  const built = buildProse({ project: p, taskId: 'play.turn', session: s, contextTokens: 32000, now: NOW, generationType: 'swipe' });
  assert.ok(built.messages[0].content.includes('IDLE=2 hours SW=2/3 R=0-2 F=1 D=0 G=swipe M=false'), built.messages[0].content);
  const story = buildProse({ project: p, taskId: 'write.continue', history: [{ role: 'user', content: 'go' }], contextTokens: 32000, now: NOW });
  assert.ok(story.messages[0].content.includes('IDLE=just now SW={{currentSwipeId}}'), 'outside a chat the chat values stay unknown');
  assert.ok(story.messages[0].content.includes('G=normal'));
});

test('built-in tasks declare every variable that shares a name with a built-in macro', async () => {
  const { TASKS } = await import('../app/js/data/tasks.js');
  const builtins = new Set(BUILTIN_MACROS.map((n) => n.toLowerCase()));
  const bad = [];
  for (const [id, task] of Object.entries(TASKS)) {
    const declared = new Set((task.vars || []).map((v) => v.toLowerCase()));
    const text = [task.instruction, task.format, task.system].filter((x) => typeof x === 'string').join('\n');
    for (const m of text.matchAll(/\{\{\s*([A-Za-z_][\w]*)\s*(?:::|}})/g)) {
      const name = m[1].toLowerCase();
      if (builtins.has(name) && !declared.has(name)) bad.push(`${id}: {{${m[1]}}}`);
    }
  }
  assert.deepEqual(bad, [], 'a task variable named like a built-in must be in task.vars, or the built-in answers instead');
});

test('conditionals: scoped blocks with else, negation, variables; the inline form', () => {
  const env = { values: { user: 'Ines', empty: '' }, vars: { local: { door: 'open' }, global: { night: 'off' } } };
  assert.equal(expandMacros('{{if user}}hi {{user}}{{else}}nobody{{/if}}', env), 'hi Ines');
  assert.equal(expandMacros('{{if empty}}yes{{else}}no{{/if}}', env), 'no');
  assert.equal(expandMacros('{{if !empty}}yes{{/if}}', env), 'yes');
  assert.equal(expandMacros('{{if .door}}open{{else}}shut{{/if}}', env), 'open');
  assert.equal(expandMacros('{{if $night}}night{{else}}day{{/if}}', env), 'day');
  assert.equal(expandMacros('{{if .door}}A{{if $night}}B{{else}}C{{/if}}{{/if}}', env), 'AC', 'nested blocks');
  assert.equal(expandMacros('{{if::{{user}}::yes::no}}', env), 'yes');
});

test('banned, original and outlet', () => {
  const banned = [];
  assert.equal(expandMacros('a{{banned "shiver"}}b', { banned }), 'ab');
  assert.deepEqual(banned, ['shiver']);
  assert.equal(expandMacros('Card: {{original}} Extra.', { original: 'Base prompt.' }), 'Card: Base prompt. Extra.');
  assert.equal(expandMacros('[{{outlet::w}}][{{outlet::none}}]', { outlets: { w: 'rain' } }), '[rain][]');
});

test('prompt building: task vars beat built-ins ({{time}}, {{scenario}}, {{input}}, {{world}}); stateful macros run once', () => {
  const p = newProject({ world: { name: 'Port Verrin' } });
  p.codex.push(newEntry('lore', { name: 'Clock', always: true, body: 'Counter {{incvar::ticks}}.' }));
  p.settings.customDirective = 'At {{time}} in {{scenario}} ({{world}}): {{input}}';
  const vars = { time: 'day 3, 08:00', scenario: 'the market', world: 'Sim World', input: 'look around' };
  const roomy = buildProse({ project: p, taskId: 'write.continue', history: [{ role: 'user', content: 'go' }], vars, contextTokens: 32000 });
  const sys = roomy.messages[0].content;
  assert.ok(sys.includes('At day 3, 08:00 in the market (Sim World): look around'), sys);
  assert.ok(sys.includes('Counter 1.'));
  const tight = buildProse({ project: p, taskId: 'write.continue', history: [{ role: 'user', content: 'go' }], vars, contextTokens: 900, maxOutputTokens: 100 });
  assert.ok(tight.report.cuts.length > 1, 'the budget loop reassembled the prompt');
  assert.equal(tight.macroVars.local.ticks, 1, 'the macro still ran once');
});

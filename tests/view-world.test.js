// World view (V4): the DOM-free helpers in app/js/ui/world-model.js - place-graph layout, token
// placement, map fitting, sim time labels, feed grouping and filtering, moods, skip and novelise
// ranges, and the "why" lookup.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  NODE, SPEEDS, hash32, initials, hueFor, graphEdges, layoutGraph, separate, minCardGap, graphBounds, fitView, zoomAt,
  tokenRows, tokenSlots, tokenPoint, timeParts, clockLabel, stampLabel, hourKey, hourLabel, parseTalk, eventKind,
  filterEvents, groupEvents, moodTone, needTone, skipTicks, noveliseRange, reasonsFor, slotLabel, tintFor
} from '../app/js/ui/world-model.js';
import { STARTERS, MOODS } from '../app/js/data/index.js';
import { projectFromStarter } from '../app/js/core/forge.js';
import { createSim, tickSim } from '../app/js/core/sim.js';

const loc = (id, links = [], extra = {}) => ({ id, type: 'location', name: id, fields: { links, x: null, y: null, ...extra } });

test('hash32, initials and hues are stable', () => {
  assert.equal(hash32('abc'), hash32('abc'));
  assert.notEqual(hash32('abc'), hash32('abd'));
  assert.equal(initials('Maren Holt'), 'MH');
  assert.equal(initials('Ser Ysolde Vane'), 'YV');
  assert.equal(initials('Pike'), 'PI');
  assert.equal(initials(''), '?');
  assert.equal(hueFor('x') % 30, 0);
  assert.ok(hueFor('x') >= 0 && hueFor('x') < 360);
});

test('graphEdges: undirected, deduplicated, ignores missing and self links', () => {
  const locs = [loc('a', ['b', 'c', 'a', 'zz']), loc('b', ['a']), loc('c', [])];
  assert.deepEqual(graphEdges(locs), [['a', 'b'], ['a', 'c']]);
  assert.deepEqual(graphEdges([]), []);
});

test('layoutGraph: deterministic and no overlapping cards on every starter world and aspect', () => {
  for (const s of STARTERS) {
    const p = projectFromStarter(s);
    const locs = p.codex.filter((e) => e.type === 'location');
    for (const aspect of [1.6, 1, 0.75]) {
      const a = layoutGraph(locs, { seed: 1, aspect });
      const b = layoutGraph(locs, { seed: 1, aspect });
      assert.deepEqual([...a.entries()], [...b.entries()], `${s.id} ${aspect}: same input, same layout`);
      assert.equal(a.size, locs.length);
      assert.ok(minCardGap(a) >= NODE.gap - 1, `${s.id} ${aspect}: cards keep a gap (got ${minCardGap(a)})`);
      for (const p2 of a.values()) assert.ok(Number.isInteger(p2.x) && Number.isInteger(p2.y));
    }
  }
});

test('layoutGraph: linked places sit closer than unlinked ones, and lone places are still placed', () => {
  const locs = [loc('a', ['b']), loc('b', ['a', 'c']), loc('c', ['b']), loc('lone')];
  const pos = layoutGraph(locs, { seed: 3 });
  assert.equal(pos.size, 4);
  const d = (x, y) => Math.hypot(pos.get(x).x - pos.get(y).x, pos.get(x).y - pos.get(y).y);
  assert.ok(d('a', 'b') < d('a', 'c'), 'a-b (linked) is shorter than a-c (two hops)');
  assert.ok(minCardGap(pos) >= NODE.gap - 1);
  assert.ok(Number.isFinite(pos.get('lone').x));
});

test('layoutGraph: stored x/y are kept and others avoid them', () => {
  const locs = [loc('a', ['b'], { x: 0, y: 0 }), loc('b', ['a']), loc('c', ['a'])];
  const pos = layoutGraph(locs, { seed: 1 });
  assert.deepEqual({ x: pos.get('a').x, y: pos.get('a').y }, { x: 0, y: 0 });
  assert.equal(pos.get('a').fixed, true);
  assert.equal(pos.get('b').fixed, false);
  assert.ok(minCardGap(pos) >= NODE.gap - 1);
  assert.equal(layoutGraph([]).size, 0);
});

test('separate: pushes two stacked cards apart, leaves two fixed cards alone', () => {
  const pts = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 0, y: 0 }];
  separate(pts);
  assert.ok(Math.abs(pts[0].x - pts[1].x) >= NODE.w + NODE.gap - 1 || Math.abs(pts[0].y - pts[1].y) >= NODE.h + NODE.gap - 1);
  const fixed = [{ id: 'a', x: 0, y: 0, fixed: true }, { id: 'b', x: 1, y: 1, fixed: true }];
  separate(fixed);
  assert.deepEqual(fixed.map((p) => [p.x, p.y]), [[0, 0], [1, 1]]);
});

test('fitView and zoomAt', () => {
  const pos = new Map([['a', { x: 0, y: 0 }], ['b', { x: 600, y: 300 }]]);
  const b = graphBounds(pos);
  assert.deepEqual(b, { x0: -NODE.w / 2, y0: -NODE.h / 2, x1: 600 + NODE.w / 2, y1: 300 + NODE.h / 2 });
  const v = fitView(b, 1000, 600, { pad: 20 });
  assert.ok(b.x0 * v.scale + v.tx >= 19 && b.x1 * v.scale + v.tx <= 981, 'fits horizontally');
  assert.ok(b.y0 * v.scale + v.ty >= 19 && b.y1 * v.scale + v.ty <= 581, 'fits vertically');
  const lop = fitView(b, 1000, 600, { pad: { left: 300, top: 20, right: 20, bottom: 20 } });
  assert.ok(b.x0 * lop.scale + lop.tx >= 299, 'the left inset stays free for overlays');
  const tiny = fitView(b, 100, 100, { min: 0.4 });
  assert.equal(tiny.scale, 0.4, 'clamped to the minimum zoom');
  const z = zoomAt({ scale: 1, tx: 10, ty: 20 }, 2, 110, 120);
  assert.equal(z.scale, 2);
  assert.equal((110 - z.tx) / z.scale, 100, 'the point under the cursor stays put (x)');
  assert.equal((120 - z.ty) / z.scale, 100, 'the point under the cursor stays put (y)');
  assert.equal(zoomAt({ scale: 2, tx: 0, ty: 0 }, 10, 0, 0, { max: 2.5 }).scale, 2.5);
});

test('tokenSlots: centred rows, no overlap, rows grow the card', () => {
  assert.equal(tokenRows(0), 1);
  assert.equal(tokenRows(5), 1);
  assert.equal(tokenRows(6), 2);
  const one = tokenSlots(1);
  assert.deepEqual(one, [{ dx: 0, dy: NODE.token / 2 }]);
  const seven = tokenSlots(7);
  assert.equal(seven.length, 7);
  const row1 = seven.slice(0, 5).map((s) => s.dx);
  assert.equal(Math.round(row1[0] + row1[4]), 0, 'first row is centred');
  assert.equal(Math.round(seven[5].dx + seven[6].dx), 0, 'second row is centred');
  assert.ok(seven[5].dy > seven[0].dy);
  for (let i = 1; i < 5; i++) assert.ok(row1[i] - row1[i - 1] >= NODE.token, 'tokens do not overlap');
  const width = row1[4] - row1[0] + NODE.token;
  assert.ok(width <= NODE.w - 2 * 4, 'a full row fits inside the card');
  const pt = tokenPoint({ x: 100, y: 200 }, one[0]);
  assert.equal(pt.x, 100);
  assert.ok(pt.y > 200 - NODE.h / 2 + NODE.thumb && pt.y < 200 + NODE.h / 2, 'token sits in the people row of the card');
});

test('time labels', () => {
  assert.deepEqual(timeParts(0), { day: 1, minute: 0, hh: 0, mm: 0, part: 'night' });
  assert.deepEqual(timeParts(1440 + 870), { day: 2, minute: 870, hh: 14, mm: 30, part: 'afternoon' });
  assert.equal(clockLabel(1440 + 870), '14:30');
  assert.equal(stampLabel(2 * 1440 + 65), 'Day 3, 01:05');
  assert.equal(hourKey(1440 + 870), 38);
  assert.equal(hourLabel(38), 'Day 2 · 14:00');
  assert.equal(slotLabel({ start: 360, end: 720 }), '06:00-12:00');
  assert.equal(slotLabel({ start: 1320, end: 1440 }), '22:00-24:00');
  assert.equal(tintFor(1300), 'evening');
  assert.equal(tintFor(1400), 'late');
  assert.equal(tintFor(-60), 'late');
  assert.ok(SPEEDS[0].ms > SPEEDS[1].ms && SPEEDS[1].ms > SPEEDS[2].ms, 'slow, normal, fast');
});

test('parseTalk and eventKind', () => {
  assert.deepEqual(parseTalk('Maren to Ines: "We should talk." (looks away)'), { speaker: 'Maren', to: 'Ines', line: 'We should talk.', action: 'looks away' });
  assert.deepEqual(parseTalk('Ser Ysolde: "Kneel."'), { speaker: 'Ser Ysolde', to: '', line: 'Kneel.', action: '' });
  assert.equal(parseTalk('Maren and Ines agree on nothing.'), null);
  assert.equal(eventKind({ type: 'talk' }), 'speech');
  assert.equal(eventKind({ type: 'user', text: 'A thought takes root in Maren: run' }), 'thought');
  assert.equal(eventKind({ type: 'user', text: 'A storm.' }), 'user');
  assert.equal(eventKind({ type: 'world' }), 'world');
  assert.equal(eventKind({ type: 'strange' }), 'action');
});

test('groupEvents: by hour, consecutive talk at one minute and place becomes one conversation', () => {
  const ev = (id, t, type, extra = {}) => ({ id, t, type, actorId: null, targetId: null, locationId: 'L', text: id, ...extra });
  const groups = groupEvents([
    ev('a', 540, 'action'), ev('b', 570, 'talk'), ev('c', 570, 'talk'), ev('d', 570, 'talk', { locationId: 'M' }),
    ev('e', 600, 'action'), ev('f', 630, 'talk'), ev('g', 630, 'action'), ev('h', 630, 'talk')
  ]);
  assert.deepEqual(groups.map((g) => g.key), [9, 10]);
  assert.equal(groups[0].label, 'Day 1 · 09:00');
  assert.deepEqual(groups[0].items.map((i) => i.kind), ['event', 'talk', 'talk']);
  assert.deepEqual(groups[0].items[1].events.map((e) => e.id), ['b', 'c']);
  assert.deepEqual(groups[1].items.map((i) => i.kind), ['event', 'talk', 'event', 'talk'], 'an action between talk lines splits them');
  assert.deepEqual(groupEvents([]), []);
});

test('filterEvents: by character (actor or target) and place; world events everywhere pass a place filter', () => {
  const log = [
    { id: 1, type: 'action', actorId: 'x', targetId: null, locationId: 'A' },
    { id: 2, type: 'talk', actorId: 'y', targetId: 'x', locationId: 'B' },
    { id: 3, type: 'world', actorId: null, targetId: null, locationId: null },
    { id: 4, type: 'action', actorId: 'y', targetId: null, locationId: 'A' }
  ];
  assert.deepEqual(filterEvents(log, { charId: 'x' }).map((e) => e.id), [1, 2]);
  assert.deepEqual(filterEvents(log, { locationId: 'A' }).map((e) => e.id), [1, 3, 4]);
  assert.deepEqual(filterEvents(log, { charId: 'y', locationId: 'A' }).map((e) => e.id), [4]);
  assert.equal(filterEvents(log).length, 4);
});

test('moodTone covers every built-in mood and free text; needTone follows the need direction', () => {
  for (const m of MOODS) assert.ok(['danger', 'warn', 'accent', 'ok', 'low', 'dim'].includes(moodTone(m)), m);
  assert.equal(moodTone('irritable'), 'danger');
  assert.equal(moodTone('smitten'), 'accent');
  assert.equal(moodTone('content'), 'ok');
  assert.equal(moodTone('lonely'), 'low');
  assert.equal(moodTone('quietly furious'), 'danger');
  assert.equal(moodTone(''), 'dim');
  assert.equal(moodTone('ineffable'), 'dim');
  assert.equal(needTone('energy', 10), 'danger');
  assert.equal(needTone('energy', 90), 'ok');
  assert.equal(needTone('hunger', 90), 'danger');
  assert.equal(needTone('hunger', 10), 'ok');
  assert.equal(needTone('drive', 65), 'warn');
});

test('skipTicks and noveliseRange', () => {
  const sim = { clock: { minute: 480 }, tickMinutes: 30 };
  assert.equal(skipTicks('hour', sim), 2);
  assert.equal(skipTicks('day', sim), 48);
  assert.equal(skipTicks('morning', sim), 46, '08:00 -> 07:00 next day');
  assert.equal(skipTicks('morning', { clock: { minute: 1380 }, tickMinutes: 30 }), 16, '23:00 -> 07:00');
  assert.equal(skipTicks('hour', { clock: { minute: 0 }, tickMinutes: 45 }), 2);
  const now = 1440 + 600;
  assert.deepEqual(noveliseRange('hour', now), { fromT: now - 60, toT: now });
  assert.deepEqual(noveliseRange('today', now), { fromT: 1440, toT: now });
  assert.deepEqual(noveliseRange('since', now, { lastT: 1500 }), { fromT: 1501, toT: now });
  assert.deepEqual(noveliseRange('since', now), {}, 'no previous novelisation: engine default');
  assert.deepEqual(noveliseRange('custom', now, { fromT: 1200, toT: 1300 }), { fromT: 1200, toT: 1300 });
  assert.deepEqual(noveliseRange('all', now), {});
});

test('reasonsFor: the director thought at that minute, the plan slot, the pressing need', () => {
  const agent = {
    goal: 'Find the letter',
    needs: { energy: 20, hunger: 30, social: 50, fun: 50, drive: 30 },
    plan: [{ start: 360, end: 720, activity: 'work', locationId: 'L' }],
    memories: [
      { t: 500, kind: 'thought', text: 'Maren wonders who else knows.' },
      { t: 500, kind: 'event', text: 'Maren counts the till.' },
      { t: 500, kind: 'thought', text: 'A thought takes root in Maren: leave' },
      { t: 470, kind: 'thought', text: 'Earlier.' }
    ]
  };
  const r = reasonsFor(agent, { t: 500 });
  assert.deepEqual(r.thoughts, ['Maren wonders who else knows.']);
  assert.equal(r.plan.activity, 'work');
  assert.deepEqual(r.pressing, { id: 'energy', name: 'Energy', value: 20 });
  assert.deepEqual(reasonsFor(null, { t: 1 }), { thoughts: [], plan: null, pressing: null });
});

test('helpers hold on a real simulation (rules mode, all starters)', async () => {
  for (const s of STARTERS) {
    const p = projectFromStarter(s);
    p.sim = createSim(p, { seed: 1, mode: 'rules' });
    for (let i = 0; i < 12; i++) await tickSim(null, p);
    const groups = groupEvents(p.sim.log);
    assert.ok(groups.length >= 1);
    assert.equal(groups.reduce((n, g) => n + g.items.reduce((m, it) => m + (it.kind === 'talk' ? it.events.length : 1), 0), 0), p.sim.log.length, 'grouping keeps every event');
    for (const a of Object.values(p.sim.agents)) assert.ok(typeof moodTone(a.mood) === 'string');
  }
});

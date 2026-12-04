// Manga pages: layout validation, panel-count fitting, bubble kinds and placement constraints,
// and per-panel image request sizes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  generatePage, normalizePage, placeBubbles, layoutById, layoutForCount, panelImageRequest, normBubbleKind,
  PAGE_ASPECT, BUBBLE_GAP, LONG_BUBBLE
} from '../app/js/core/manga.js';
import { createRng } from '../app/js/core/util.js';
import { MANGA_LAYOUTS, ART_STYLES } from '../app/js/data/visuals.js';
import { starterProject, fakeCtx } from './fixtures/world-project.js';

const project = () => starterProject('saltmarsh-lane');

function assertSpread(panel) {
  const b = panel.bubbles;
  for (const x of b) {
    assert.ok(x.x >= 0 && x.x <= 1 && x.y >= 0 && x.y <= 1, 'inside the panel');
  }
  for (let i = 0; i < b.length; i++) {
    for (let j = i + 1; j < b.length; j++) {
      const close = Math.abs(b[i].x - b[j].x) < BUBBLE_GAP - 1e-9 && Math.abs(b[i].y - b[j].y) < BUBBLE_GAP - 1e-9;
      assert.ok(!close, `bubbles ${i} and ${j} too close: ${JSON.stringify([b[i], b[j]])}`);
    }
  }
}

test('layoutById tolerates names and slugs; layoutForCount picks by panel count', () => {
  assert.equal(layoutById('four-grid').id, 'four-grid');
  assert.equal(layoutById('Four Grid').id, 'four-grid');
  assert.equal(layoutById('Big top, three below').id, 'big-top');
  assert.equal(layoutById('nonsense'), null);
  assert.equal(layoutById(''), null);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9, 0].map((n) => layoutForCount(n).id), ['splash', 'two-tier', 'three-tier', 'four-grid', 'action-five', 'six-grid', 'six-grid', 'splash']);
  for (let n = 1; n <= 6; n++) assert.equal(layoutForCount(n).panels.length, n);
});

test('bubble kinds normalise', () => {
  assert.equal(normBubbleKind('Speech'), 'speech');
  assert.equal(normBubbleKind('sound effect'), 'sfx');
  assert.equal(normBubbleKind('inner monologue'), 'thought');
  assert.equal(normBubbleKind('narration box'), 'caption');
  assert.equal(normBubbleKind('???', 'Maren'), 'speech');
  assert.equal(normBubbleKind('???', ''), 'caption');
});

test('placeBubbles: reading order, sides, captions in corners, sfx low, never crowded', () => {
  const panel = placeBubbles({ bubbles: [
    { kind: 'caption', text: 'Four o\'clock.' }, { kind: 'speech', text: 'a' }, { kind: 'speech', text: 'b' },
    { kind: 'thought', text: 'c' }, { kind: 'sfx', text: 'BWAAM' }, { kind: 'caption', text: 'Later.' }
  ] });
  const [cap, s1, s2, t1, fx, cap2] = panel.bubbles;
  assert.ok(cap.x < 0.3 && cap.y < 0.15, 'first caption top-left');
  assert.ok(cap2.x < 0.3 && cap2.y > 0.85, 'second caption bottom-left');
  assert.ok(s1.x < 0.5 && s2.x > 0.5, 'speech alternates left/right');
  assert.ok(s1.y < s2.y && s2.y < t1.y, 'top to bottom in reading order');
  assert.ok(fx.y >= 0.5 && Math.abs(fx.x - 0.5) <= 0.2, 'sfx lower centre');
  assertSpread(panel);
  // Property check: random mixes of 1..12 bubbles always keep their distance.
  const rng = createRng(77);
  const kinds = ['speech', 'thought', 'caption', 'sfx'];
  for (let k = 0; k < 300; k++) {
    const n = 1 + rng.int(12);
    const p = placeBubbles({ bubbles: Array.from({ length: n }, (_, i) => ({ kind: rng.pick(kinds), text: `t${i}` })) });
    assertSpread(p);
  }
  assert.equal(placeBubbles(null), null);
  assert.deepEqual(placeBubbles({ bubbles: [] }).bubbles, []);
});

test('normalizePage validates the layout and fits the panel count', () => {
  const p = project();
  const panel = (i, bubbles = []) => ({ shot: 'Close up', visual: `panel ${i}`, motion: 'slow zoom', bubbles });
  // Surplus panels: bubbles merge into the last kept panel.
  const page = normalizePage(p, {
    title: 'Fog', layout: 'two-tier',
    panels: [panel(1, [{ kind: 'speech', speaker: 'maren', text: 'Hi.' }]), panel(2, [{ kind: 'speech', speaker: 'Tobias', text: 'One.' }]),
      panel(3, [{ kind: 'thought', speaker: 'Ines', text: 'Two.' }]), panel(4, [{ kind: 'sfx', text: 'CRASH' }, { kind: 'speech', text: '' }])]
  }, { sourceText: 'At the Harbour Maren waits.' });
  assert.equal(page.layout, 'two-tier');
  assert.equal(page.panels.length, 2);
  assert.deepEqual(page.panels[1].bubbles.map((b) => b.text), ['One.', 'Two.', 'CRASH']);
  assert.equal(page.panels[0].bubbles[0].speaker, 'Maren Holt');
  assert.equal(page.panels[0].shot, 'close-up');
  assert.equal(page.panels[0].motion, 'zoom-in');
  for (const pn of page.panels) assertSpread(pn);
  // Missing panels: padded with a quiet establishing panel from the source.
  const padded = normalizePage(p, { layout: 'four-grid', panels: [panel(1)] }, { sourceText: 'Fog over the Harbour.' });
  assert.equal(padded.panels.length, 4);
  assert.equal(padded.panels[3].shot, 'establishing');
  assert.match(padded.panels[3].visual, /fishing harbour/, 'uses the named place\'s visual');
  // Unknown layout: chosen by panel count.
  const byCount = normalizePage(p, { layout: 'mystery-layout', panels: [panel(1), panel(2), panel(3)] });
  assert.equal(byCount.layout, 'three-tier');
  // Junk value: still a valid page.
  const junk = normalizePage(p, null);
  assert.equal(junk.layout, 'splash');
  assert.equal(junk.panels.length, 1);
  assert.ok(junk.panels[0].visual);
});

test('long bubbles are flagged, never cut', () => {
  const long = 'word '.repeat(40).trim();
  const page = normalizePage(project(), { layout: 'splash', panels: [{ visual: 'x', bubbles: [{ kind: 'speech', speaker: 'Maren', text: long }, { kind: 'speech', speaker: 'Maren', text: 'short' }] }] });
  const [a, b] = page.panels[0].bubbles;
  assert.equal(a.text, long);
  assert.ok(long.length > LONG_BUBBLE && a.long === true);
  assert.equal(b.long, undefined);
});

test('generatePage sends the documented vars and appends the page', async () => {
  const p = project();
  const ctx = fakeCtx({ 'manga.page': { title: 'The stranger', purpose: 'reveal', layout: 'big-top', panels: [
    { shot: 'establishing', visual: 'foggy pub exterior', motion: 'drift', bubbles: [{ kind: 'caption', text: 'Port Verrin.' }] },
    { shot: 'medium', visual: 'Ines in the doorway', motion: 'none', bubbles: [{ kind: 'speech', speaker: 'Ines', text: 'Who owns the lighthouse?' }] },
    { shot: 'reaction', visual: 'Maren freezes', motion: 'none', bubbles: [] },
    { shot: 'close-up', visual: 'a glass stops mid-polish', motion: 'shake', bubbles: [{ kind: 'sfx', text: 'clink' }] }
  ] } });
  const page = await generatePage(ctx, p, { sourceText: 'Maren Holt polished a glass when Ines Okafor walked in.', direction: 'slow burn', artStyleId: 'manga-ink' });
  assert.equal(p.manga.pages.at(-1), page);
  assert.equal(page.layout, 'big-top');
  assert.equal(page.purpose, 'reveal');
  assert.equal(page.artStyleId, 'manga-ink');
  const { vars } = ctx.calls[0].opts;
  assert.match(vars.layouts, /big-top \(4 panels, establish, then react\)/);
  assert.match(vars.castVisuals, /^Maren Holt: adult woman, tall/m);
  assert.match(vars.castVisuals, /Ines Okafor: /);
  assert.doesNotMatch(vars.castVisuals, /Tobias/);
  assert.match(vars.style, /^Manga ink: black and white manga panel/);
  assert.equal(vars.direction, 'Direction: slow burn');
  assert.match(vars.source, /polished a glass/);
});

test('panelImageRequest: visual + named cast lines + style + frame, sized to the grid cell', () => {
  const p = project();
  const page = normalizePage(p, { layout: 'three-tier', panels: [
    { visual: 'Tobias mending nets on the quay', bubbles: [{ kind: 'speech', speaker: 'Maren', text: 'Glass is dropping.' }] },
    { visual: 'empty sea', bubbles: [] }, { visual: 'gulls', bubbles: [] }
  ] });
  const req = panelImageRequest(p, null, page, page.panels[0], { artStyleId: 'noir' });
  const noir = ART_STYLES.find((s) => s.id === 'noir');
  assert.ok(req.prompt.startsWith('Tobias mending nets on the quay'));
  assert.match(req.prompt, /wiry, weathered face/, 'Tobias named in the visual');
  assert.match(req.prompt, /dark auburn hair/, 'Maren named as a speaker');
  assert.ok(req.prompt.includes(noir.prompt));
  assert.match(req.prompt, /no speech bubbles/);
  assert.ok(req.negative.startsWith(noir.negative), 'the style negative comes first');
  assert.match(req.negative, /multiple views.*grid.*speech bubble/, 'one picture per panel, no lettering');
  assert.equal(req.negative.split(', ').length, new Set(req.negative.split(', ')).size, 'no repeated negative tag');
  // The place the page names lends its look; a tag model gets tags with the cast first.
  const pub = normalizePage(p, { layout: 'two-tier', title: 'At the Gull & Lantern', panels: [{ visual: 'Maren polishes a glass', bubbles: [] }, { visual: 'the door opens', bubbles: [] }] });
  assert.match(panelImageRequest(p, null, pub, pub.panels[1]).prompt, /low beams/, 'the page names the pub, so every panel is in it');
  const tags = panelImageRequest(p, null, pub, pub.panels[0], { dialect: 'tags' });
  assert.equal(tags.dialect, 'tags');
  assert.ok(tags.prompt.startsWith('adult woman, tall'), 'cast tags lead in the tags dialect');
  assert.ok(tags.parts && tags.parts.place, 'parts travel with the request so the provider dialect can recompose it');
  // three-tier cell is 6 wide x 2 tall on a PAGE_ASPECT page -> landscape.
  assert.equal(req.width, 1024);
  assert.equal(req.height % 64, 0);
  assert.ok(Math.abs(req.width / req.height - 3 * PAGE_ASPECT) < 0.2);
  const again = panelImageRequest(p, null, page, page.panels[0], { artStyleId: 'noir' });
  assert.equal(again.seed, req.seed, 'seed stable per page and panel');
  assert.notEqual(panelImageRequest(p, null, page, page.panels[1]).seed, req.seed);
  // Every layout cell yields multiples of 64 with a long side of 1024.
  for (const l of MANGA_LAYOUTS) {
    const pg = normalizePage(p, { layout: l.id, panels: l.panels.map((_, i) => ({ visual: `v${i}` })) });
    for (const pn of pg.panels) {
      const r = panelImageRequest(p, null, pg, pn);
      assert.equal(Math.max(r.width, r.height), 1024, `${l.id}`);
      assert.equal(r.width % 64, 0);
      assert.equal(r.height % 64, 0);
    }
  }
  const tall = normalizePage(p, { layout: 'l-shape', panels: [{ visual: 'a' }, { visual: 'b' }, { visual: 'c' }] });
  const t = panelImageRequest(p, { get: () => null }, tall, tall.panels[0]);
  assert.ok(t.height > t.width, 'a tall panel gets a portrait image');
});

// Manga and Gallery view helpers (DOM-free): panel rectangles from a layout, right-to-left
// mirroring, wrapping and balloon geometry, positions, file names and gallery filters.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PAGE_W, PAGE_H, PAGE_MARGIN, GUTTER_X, BUBBLE_MAX_W, FONTS, panelRects, layoutCells, clipPolygon, wrapText, balancedWrap,
  bubbleLayout, bubbleFractions, anchorForNew, panelLivingPreset, sourceOptions, sourceTextFor, slugify, pageEntryName,
  pagePngName, cbzName, comicInfoXml, clampCentre, fontString
} from '../app/js/ui/manga-geom.js';
import {
  linkCategory, filterGallery, linkTarget, intensityPreset, referencesAsset, removeGalleryItem, galleryCounts, extFor
} from '../app/js/ui/gallery-data.js';
import { layoutById, PAGE_ASPECT, LONG_BUBBLE } from '../app/js/core/manga.js';
import { MANGA_LAYOUTS, LIVING_PRESETS, STARTERS } from '../app/js/data/index.js';
import { projectFromStarter } from '../app/js/core/forge.js';

// Width of a string in a font: 0.6 em per character (the size is read from the font string).
const measure = (text, font) => String(text).length * Number(/([\d.]+)px/.exec(font)[1]) * 0.6;
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;
const contains = (outer, inner, eps = 0.01) => inner.x >= outer.x - eps && inner.y >= outer.y - eps
  && inner.x + inner.w <= outer.x + outer.w + eps && inner.y + inner.h <= outer.y + outer.h + eps;
const overlap = (a, b) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

test('page units follow the engine aspect', () => {
  assert.ok(near(PAGE_W / PAGE_H, PAGE_ASPECT, 1e-9));
});

test('every layout gives one rectangle per panel inside the margins, without overlaps (except insets)', () => {
  for (const layout of MANGA_LAYOUTS) {
    for (const rtl of [false, true]) {
      const rects = panelRects(layout, { rtl });
      assert.equal(rects.length, layout.panels.length, layout.id);
      for (const r of rects) {
        assert.ok(r.w > 50 && r.h > 50, `${layout.id} panel ${r.index} has a size`);
        assert.ok(r.x >= PAGE_MARGIN - 0.01 && r.y >= PAGE_MARGIN - 0.01, `${layout.id} inside the margin`);
        assert.ok(r.x + r.w <= PAGE_W - PAGE_MARGIN + 0.01 && r.y + r.h <= PAGE_H - PAGE_MARGIN + 0.01, `${layout.id} inside the page`);
        assert.equal(r.poly.length, 4);
      }
      if (!layout.inset && !layout.tilt) {
        for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
          assert.ok(!overlap(rects[i], rects[j]), `${layout.id} panels ${i} and ${j} do not overlap`);
        }
      }
    }
  }
});

test('four-grid: cells, gutters and full coverage of the live area', () => {
  const [a, b, c, d] = panelRects(layoutById('four-grid'));
  assert.ok(near(a.x, PAGE_MARGIN) && near(a.y, PAGE_MARGIN));
  assert.ok(near(b.x - (a.x + a.w), GUTTER_X), 'gutter between side-by-side panels');
  assert.ok(near(b.x + b.w, PAGE_W - PAGE_MARGIN), 'right panel reaches the right margin');
  assert.ok(c.y > a.y + a.h && near(c.x, a.x) && near(d.x, b.x));
});

test('right-to-left mirrors panel positions and keeps the reading order', () => {
  for (const layout of MANGA_LAYOUTS) {
    const ltr = panelRects(layout);
    const rtl = panelRects(layout, { rtl: true });
    ltr.forEach((r, i) => {
      assert.ok(near(rtl[i].x, PAGE_W - r.x - r.w, 0.02), `${layout.id} panel ${i} mirrored`);
      assert.ok(near(rtl[i].y, r.y) && near(rtl[i].w, r.w) && near(rtl[i].h, r.h));
    });
  }
  const cells = layoutCells(layoutById('big-bottom'), { rtl: true });
  assert.deepEqual(cells[0], [5, 1, 2, 2], 'first panel of a row goes to the right');
  assert.deepEqual(cells[3], [1, 3, 6, 4], 'full-width panel stays');
});

test('tilt layouts slant shared interior edges in parallel; inset panels sit inside panel 1', () => {
  const rects = panelRects(layoutById('action-five'));
  const [p1, p2] = rects;
  // p1's right edge and p2's left edge are parallel lines a gutter apart.
  assert.ok(near(p2.poly[0][0] - p1.poly[1][0], GUTTER_X) && near(p2.poly[3][0] - p1.poly[2][0], GUTTER_X));
  assert.ok(p1.poly[1][0] !== p1.poly[2][0], 'edge is slanted');
  const [big, small] = panelRects(layoutById('inset'));
  assert.ok(small.inset && !big.inset);
  assert.ok(contains(big, small) && small.x + small.w < big.x + big.w, 'inset pulled in from the page edge');
  assert.match(clipPolygon(big), /^polygon\(0% 0%, 100% 0%, 100% 100%, 0% 100%\)$/);
});

test('wrapText honours newlines and splits words that cannot fit', () => {
  const m = (s) => s.length * 10;
  assert.deepEqual(wrapText('one two three', 75, m).lines, ['one two', 'three']);
  assert.deepEqual(wrapText('a\nb c', 1000, m).lines, ['a', 'b c']);
  const r = wrapText('abcdefghij', 40, m);
  assert.ok(r.overflow && r.lines.every((l) => m(l) <= 40) && r.lines.join('') === 'abcdefghij');
});

test('balancedWrap keeps the line count and evens the lines', () => {
  const m = (s) => s.length * 10;
  const text = 'the fog came in at four the way it always did';
  const greedy = wrapText(text, 300, m).lines;
  const bal = balancedWrap(text, 300, m).lines;
  assert.equal(bal.length, greedy.length);
  const spread = (ls) => Math.max(...ls.map(m)) - Math.min(...ls.map(m));
  assert.ok(spread(bal) <= spread(greedy), `${bal.join('|')} vs ${greedy.join('|')}`);
});

test('balloons stay under the width cap, inside the panel, and lines fit their width', () => {
  const rect = panelRects(layoutById('six-grid'))[0];
  const texts = ['No.', 'You knew. You always knew, and you let me walk in there anyway.', 'x'.repeat(40), 'word '.repeat(60)];
  for (const kind of ['speech', 'thought', 'caption']) {
    for (const text of texts) {
      const g = bubbleLayout({ id: 'b1', kind, text, x: 0.9, y: 0.95 }, rect, measure);
      assert.ok(g.w <= rect.w * BUBBLE_MAX_W + 0.5 || g.size === FONTS[kind].min, `${kind} width cap (${text.slice(0, 12)})`);
      assert.ok(g.cx - g.w / 2 >= rect.x - 0.01 && g.cy - g.h / 2 >= rect.y - 0.01 || g.w > rect.w || g.h > rect.h, `${kind} clamped inside`);
      assert.ok(g.cx + g.w / 2 <= rect.x + rect.w + 0.01 || g.w > rect.w, `${kind} right edge inside`);
      for (const line of g.lines) assert.ok(measure(line, g.font) <= g.w + 0.01, 'line fits the balloon');
      assert.equal(g.baselines.length, g.lines.length);
      assert.ok(g.paths.length >= 1 && g.paths.every((d) => d.startsWith('M')), `${kind} has an outline`);
    }
  }
});

test('long text shrinks the font; speech gets a tail pointing away from the balloon', () => {
  const rect = panelRects(layoutById('splash'))[0];
  const short = bubbleLayout({ kind: 'speech', text: 'Not here.', x: 0.28, y: 0.14 }, rect, measure);
  const long = bubbleLayout({ kind: 'speech', text: 'w '.repeat(LONG_BUBBLE), x: 0.28, y: 0.14 }, rect, measure);
  assert.ok(long.long && long.size < short.size, 'long balloons letter smaller');
  assert.equal(short.paths.length, 2, 'ellipse + tail');
  const tip = short.paths[1].match(/Q[\d.-]+ [\d.-]+ ([\d.-]+) ([\d.-]+)/);
  assert.ok(Number(tip[2]) > short.cy + short.ry, 'tail points down from a top balloon');
  assert.ok(Number(tip[1]) < short.cx, 'tail leans toward the speaker side (left balloon, left lean)');
  const low = bubbleLayout({ kind: 'speech', text: 'Up here.', x: 0.72, y: 0.9 }, rect, measure);
  const tip2 = low.paths[1].match(/Q[\d.-]+ [\d.-]+ ([\d.-]+) ([\d.-]+)/);
  assert.ok(Number(tip2[2]) < low.cy - low.ry, 'tail points up from a bottom balloon');
  assert.ok(contains(short.bounds, { x: short.cx - short.w / 2, y: short.cy - short.h / 2, w: short.w, h: short.h }), 'bounds hold the balloon');
});

test('captions are boxes, thoughts are clouds with trailing bubbles, sfx have no box and tilt', () => {
  const rect = panelRects(layoutById('two-tier'))[0];
  const cap = bubbleLayout({ kind: 'caption', text: 'Later that night.', x: 0.2, y: 0.08 }, rect, measure);
  assert.match(cap.paths[0], /^M[\d.]+ [\d.]+ H[\d.]+ V[\d.]+ H[\d.]+ Z$/);
  const th = bubbleLayout({ kind: 'thought', text: 'Why now?', x: 0.5, y: 0.2 }, rect, measure);
  assert.ok(th.paths[0].includes('Q') && th.paths.length === 4, 'cloud + three trailing bubbles');
  const fx = bubbleLayout({ id: 'fx', kind: 'sfx', text: 'krak', x: 0.5, y: 0.74 }, rect, measure);
  assert.equal(fx.paths.length, 0);
  assert.ok(fx.rotate !== 0 && fx.sfxStroke > 0 && fx.lines[0] === 'KRAK' && fx.size > cap.size * 2);
});

test('positions: fractions round-trip and clamp inside the panel', () => {
  const rect = panelRects(layoutById('four-grid'))[3];
  const b = { kind: 'speech', text: 'Then say it.', x: 0.5, y: 0.5 };
  const g = bubbleLayout(b, rect, measure);
  const f = bubbleFractions(b, rect, measure, g.cx, g.cy);
  assert.ok(near(f.x, 0.5, 0.002) && near(f.y, 0.5, 0.002));
  const out = bubbleFractions(b, rect, measure, rect.x - 500, rect.y + rect.h + 500);
  const g2 = bubbleLayout({ ...b, ...out }, rect, measure);
  assert.ok(g2.cx - g2.w / 2 >= rect.x + 5.9 && g2.cy + g2.h / 2 <= rect.y + rect.h - 5.9, 'dragged off the panel -> clamped');
  const c = clampCentre({ x: 0, y: 0, w: 100, h: 100 }, 300, 20, 10, 10);
  assert.equal(c.cx, 50, 'too wide -> centred');
});

test('new balloons get an anchor without moving the others', () => {
  const panel = { bubbles: [{ kind: 'speech', text: 'a', x: 0.6, y: 0.6 }] };
  const at = anchorForNew(panel, 'speech');
  assert.deepEqual(panel.bubbles[0], { kind: 'speech', text: 'a', x: 0.6, y: 0.6 }, 'existing balloon untouched');
  assert.ok(at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1 && !(at.x === 0.28 && at.y === 0.14), 'second speech goes elsewhere');
  assert.deepEqual(anchorForNew({ bubbles: [] }, 'caption'), { x: 0.2, y: 0.08 });
});

test('living panels: preset ids pass, camera motions tune the picked preset', () => {
  assert.equal(panelLivingPreset({ motion: 'storm', visual: '' }), 'storm');
  assert.equal(panelLivingPreset({ motion: 'none', visual: 'rain on the harbour' }), 'storm');
  const z = panelLivingPreset({ motion: 'zoom-in', visual: 'candle on a table' });
  assert.equal(typeof z, 'object');
  assert.ok(z.zoom >= 0.12 && z.particles === LIVING_PRESETS.find((p) => p.id === 'firelit').particles);
  assert.equal(panelLivingPreset({}), 'gentle');
});

test('sources: chapters, current chapter and play session text', () => {
  const p = projectFromStarter(STARTERS[0]);
  const opts = sourceOptions(p);
  assert.equal(opts[0].value, 'current');
  assert.ok(opts.some((o) => o.value === `chapter:${p.story.chapters[0].id}`));
  assert.equal(opts[opts.length - 1].value, 'direction');
  assert.ok(!opts.some((o) => o.value === 'session'), 'no session yet');
  assert.ok(sourceTextFor(p, 'current').startsWith('The fog came in'));
  assert.equal(sourceTextFor(p, `chapter:${p.story.chapters[0].id}`), sourceTextFor(p, 'current'));
  assert.equal(sourceTextFor(p, 'direction'), '');
  const maren = p.codex.find((e) => e.type === 'character');
  p.play.sessions.push({ id: 's1', updatedAt: '2026-01-01', persona: { name: 'Ash' }, messages: [
    { id: 'm0', role: 'system', versions: [{ text: 'hidden' }], active: 0 },
    { id: 'm1', role: 'player', versions: [{ text: 'Hello.' }], active: 0 },
    { id: 'm2', role: 'character', charId: maren.id, versions: [{ text: 'Shut the door.' }], active: 0 }] });
  assert.ok(sourceOptions(p).some((o) => o.value === 'session'));
  assert.equal(sourceTextFor(p, 'session'), `Ash: Hello.\n\n${maren.name}: Shut the door.`);
});

test('file names sort in reading order and stay safe', () => {
  assert.equal(slugify('Saltmarsh Lane: Part Ⅱ / "Fog"'), 'saltmarsh-lane-part-ii-fog');
  assert.equal(slugify(''), 'story');
  assert.equal(pageEntryName(0), 'page-001.png');
  assert.equal(pageEntryName(11), 'page-012.png');
  assert.equal(pagePngName({ title: 'The Ninth Ward' }, 2), 'the-ninth-ward-page-003.png');
  assert.equal(cbzName({ title: 'Ünder Tide' }), 'under-tide-manga.cbz');
  const xml = comicInfoXml({ title: 'A & B <c>' }, 3, true);
  assert.ok(xml.includes('<Title>A &amp; B &lt;c&gt;</Title>') && xml.includes('YesAndRightToLeft') && xml.includes('<PageCount>3</PageCount>'));
  assert.ok(fontString(FONTS.speech, 20).startsWith('normal 700 20px '));
});

test('gallery: categories, filters, search and counts', () => {
  const p = projectFromStarter(STARTERS[0]);
  const ch = p.codex.find((e) => e.type === 'character');
  const loc = p.codex.find((e) => e.type === 'location');
  p.gallery = [
    { id: 'g1', assetId: 'a1', caption: 'Maren at the bar', prompt: 'woman polishing glass', link: { type: 'character', id: ch.id }, createdAt: '2026-01-01' },
    { id: 'g2', assetId: 'a2', caption: '', prompt: 'harbour in fog', link: { type: 'location', id: loc.id }, createdAt: '2026-01-03' },
    { id: 'g3', assetId: 'a3', caption: 'panel', prompt: 'close-up', link: { type: 'panel', id: 'pnl_x' }, createdAt: '2026-01-02' },
    { id: 'g4', assetId: 'a4', caption: 'upload', prompt: '', link: null, createdAt: '2026-01-04' },
    { id: 'g5', assetId: 'a5', caption: 'entry link', prompt: '', link: { type: 'entry', id: ch.id }, createdAt: '2026-01-05' }
  ];
  assert.deepEqual(filterGallery(p).map((i) => i.id), ['g5', 'g4', 'g2', 'g3', 'g1'], 'newest first');
  assert.deepEqual(filterGallery(p, { filter: 'character' }).map((i) => i.id), ['g5', 'g1']);
  assert.deepEqual(filterGallery(p, { filter: 'other' }).map((i) => i.id), ['g4']);
  assert.deepEqual(filterGallery(p, { query: 'FOG' }).map((i) => i.id), ['g2'], 'search covers prompts');
  assert.equal(linkCategory(p, { type: 'block', id: 'x' }), 'scene');
  const counts = galleryCounts(p);
  assert.equal(counts.all, 5);
  assert.equal(counts.panel, 1);
});

test('gallery: link targets for codex, manga, chapters', () => {
  const p = projectFromStarter(STARTERS[0]);
  const ch = p.codex[0];
  assert.equal(linkTarget(p, { type: 'character', id: ch.id }).hash, `#/p/${p.id}/codex/${ch.id}`);
  p.manga.pages.push({ id: 'pg_1', title: 'Fog', layout: 'splash', panels: [{ id: 'pnl_1', bubbles: [] }] });
  assert.equal(linkTarget(p, { type: 'panel', id: 'pnl_1' }).hash, `#/p/${p.id}/manga?page=pg_1`);
  const chapter = p.story.chapters[0];
  assert.equal(linkTarget(p, { type: 'block', id: chapter.blocks[0].id }).hash, `#/p/${p.id}/write/${chapter.id}`);
  assert.equal(linkTarget(p, { type: 'cover', id: 'x' }), null);
  assert.equal(linkTarget(p, null), null);
});

test('gallery: intensity presets scale and clamp; removal clears the cover and reports other uses', () => {
  const storm = LIVING_PRESETS.find((p) => p.id === 'storm');
  const twice = intensityPreset(storm, 2);
  assert.ok(near(twice.depth, 0.9) && twice.sway === 1 && near(twice.zoom, 0.12) && twice.particles === 'rain');
  const off = intensityPreset(storm, 0);
  assert.ok(off.depth === 0 && off.zoom === 0 && off.particles === 'none');
  const p = { coverAssetId: 'ast_1', gallery: [{ id: 'g1', assetId: 'ast_1' }, { id: 'g2', assetId: 'ast_2' }], manga: { pages: [{ panels: [{ assetId: 'ast_2' }] }] } };
  assert.ok(referencesAsset(p, 'ast_1'));
  assert.ok(!referencesAsset({ index: { coverAssetId: 'ast_9' }, gallery: [] }, 'ast_9'), 'the derived listing index does not count');
  const r1 = removeGalleryItem(p, 'g1');
  assert.ok(r1.item && !r1.stillUsed && p.coverAssetId === null, 'cover cleared, nothing else uses it');
  const r2 = removeGalleryItem(p, 'g2');
  assert.ok(r2.stillUsed, 'a panel still uses ast_2');
  assert.equal(removeGalleryItem(p, 'nope').item, null);
  assert.equal(extFor('image/jpeg'), 'jpg');
  assert.equal(extFor('image/png'), 'png');
});

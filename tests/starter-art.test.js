// The starter worlds ship fully illustrated: every picture named in the data exists as a file,
// and no stray file sits in the folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STARTERS } from '../app/js/data/index.js';
import { starterArt, artSlug, STARTER_ART_BASE } from '../app/js/data/starter-art.js';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');

// Starters marked `art: false` (0.3.0: the house and country worlds) ship no pictures and no folder;
// they open with the letter placeholders.
const ILLUSTRATED = STARTERS.filter((s) => s.art !== false);

test('starters without art have no pictures and no folder', () => {
  for (const s of STARTERS.filter((x) => x.art === false)) {
    const art = starterArt(s);
    assert.equal(art.cover, null);
    assert.deepEqual([art.cast, art.sprites, art.places].map((m) => Object.keys(m).length), [0, 0, 0]);
    assert.ok(!fs.existsSync(path.join(app, STARTER_ART_BASE, s.id)), `${s.id}: no picture folder`);
  }
});

test('every starter character, place and cover has its picture', () => {
  for (const s of ILLUSTRATED) {
    const art = starterArt(s);
    const files = [art.cover, ...Object.values(art.cast), ...Object.values(art.sprites), ...Object.values(art.places)];
    assert.equal(Object.keys(art.sprites).length, s.cast.length);
    assert.equal(Object.keys(art.cast).length, s.cast.length);
    assert.equal(Object.keys(art.places).length, s.places.length);
    assert.equal(new Set(files).size, files.length, `${s.id}: two entries share a picture`);
    for (const f of files) {
      const st = fs.statSync(path.join(app, f));
      assert.ok(st.size > 10_000 && st.size < 400_000, `${f} is ${st.size} bytes`);
      const head = fs.readFileSync(path.join(app, f)).subarray(0, 12).toString('latin1');
      assert.ok(head.startsWith('RIFF') && head.endsWith('WEBP'), `${f} is a WebP file`);
    }
    const onDisk = fs.readdirSync(path.join(app, STARTER_ART_BASE, s.id)).sort();
    assert.deepEqual(onDisk, files.map((f) => path.basename(f)).sort(), `${s.id}: folder matches the data`);
  }
  assert.deepEqual(fs.readdirSync(path.join(app, STARTER_ART_BASE)).sort(), ILLUSTRATED.map((s) => s.id).sort());
});

test('picture names come from the entry name', () => {
  assert.equal(artSlug("Renn's Cottage"), 'renn-s-cottage');
  assert.equal(artSlug('The Gull & Lantern'), 'the-gull-lantern');
});

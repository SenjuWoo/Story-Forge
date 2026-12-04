// Defects an independent review found in 0.3.0, one case each.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimToSpeaker } from '../app/js/core/play-group.js';
import { oppositesFor } from '../app/js/core/images-look.js';
import { renderMacros } from '../app/js/core/macros.js';
import { launcherSource, StImportError } from '../app/js/core/st-import.js';

test('a reply that opens as another member keeps the speaker\'s own line, not the other\'s', () => {
  assert.equal(trimToSpeaker('Wren: I think we should go.\nTom: No.', 'Tom', ['Wren']), 'No.');
  assert.equal(trimToSpeaker('Wren: I think we should go.\n**Tom:** No.\nWren: Fine.', 'Tom', ['Wren']), 'No.');
  // Nothing of the speaker's follows: the speech is kept without the wrong label.
  assert.equal(trimToSpeaker('Wren: Aye.', 'Tom', ['Wren']), 'Aye.');
});

test('a second hair colour named as an accent is not pushed into the negative', () => {
  const has = (identity, tag) => oppositesFor(identity).includes(tag);
  assert.equal(has('black hair, red highlights', 'red hair'), false);
  assert.equal(has('black hair, white streaks', 'white hair'), false);
  assert.equal(has('black hair, blue tips', 'blue hair'), false);
  assert.equal(has('dyed pink hair, black roots', 'black hair'), false);
  assert.equal(has('black hair, red highlights', 'blonde hair'), true, 'other colours are still ruled out');
});

test('variable names that match built-in properties are ordinary variables', () => {
  const env = { vars: { local: {}, global: {} } };
  assert.equal(renderMacros('{{getvar::toString}}|{{getvar::constructor}}', {}, env), '|');
  assert.equal(renderMacros('{{incvar::__proto__}}', {}, env), '1');
  assert.equal(renderMacros('{{getvar::__proto__}}', {}, env), '1');
  assert.equal(renderMacros('{{setvar::toString::x}}{{getvar::toString}}', {}, env), 'x');
  assert.equal(({}).polluted, undefined);
  assert.equal(typeof ({}).toString, 'function');
});

test('the launcher\'s own words reach the user when a SillyTavern folder is refused', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: { code: 'not_st', message: 'that folder does not look like SillyTavern' } }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(() => launcherSource({ fetchImpl, path: 'C:/nowhere' }).scan(), (err) => {
    assert.ok(err instanceof StImportError);
    assert.match(err.message, /does not look like SillyTavern/);
    return true;
  });
});

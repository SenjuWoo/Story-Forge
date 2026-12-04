import test from 'node:test';
import assert from 'node:assert/strict';
import { tipPlacement } from '../app/js/ui/tip-place.js';

const box = { top: 0, left: 0, right: 1000, bottom: 800 };
const tip = { w: 120, h: 22 };
const at = (top, left, w = 30, hgt = 30) => ({ top, left, right: left + w, bottom: top + hgt });

test('tip flips below at the window top, stays above with room', () => {
  assert.equal(tipPlacement(at(5, 500), tip, box), 'below');
  assert.equal(tipPlacement(at(300, 500), tip, box), '');
});
test('tip under a clipping panel top flips too', () => {
  assert.equal(tipPlacement(at(50, 500), tip, { ...box, top: 40 }), 'below');
});
test('tip aligns to the edge near the sides; left/right tips untouched', () => {
  assert.equal(tipPlacement(at(300, 2), tip, box), 'start');
  assert.equal(tipPlacement(at(300, 965), tip, box), 'end');
  assert.equal(tipPlacement(at(5, 965), tip, box), 'below end');
  assert.equal(tipPlacement(at(5, 500), tip, box, 'right'), '');
});
test('a bottom tip at the window bottom goes above', () => {
  assert.equal(tipPlacement(at(780, 500, 30, 15), tip, box, 'bottom'), 'above');
});

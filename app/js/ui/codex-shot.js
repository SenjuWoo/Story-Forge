// Screenshot states for visual QA of the Codex (?demo=1&shot=<state>, honoured only in the demo,
// where nothing is saved). Placeholder pictures are painted on a canvas here and only here.

import { placeholderPortrait } from './codex-media.js';
import { EXPRESSIONS } from '../data/index.js';
import { nowIso, uid } from '../core/util.js';

function paintAsset(app, dataUrl, w, h) {
  return app.saveAsset({ id: uid('ast_'), kind: 'asset', mime: 'image/png', dataUrl, width: w, height: h, prompt: '', provider: 'placeholder', createdAt: nowIso() });
}

function dressCast(app, project) {
  let hue = 12;
  for (const e of project.codex) {
    if (e.imageAssetId) continue;
    hue = (hue + 47) % 360;
    if (e.type === 'character') e.imageAssetId = paintAsset(app, placeholderPortrait(e.name, { hue }), 384, 512);
    else if (e.type === 'location') e.imageAssetId = paintAsset(app, placeholderPortrait(e.name, { hue, width: 640, height: 360 }), 640, 360);
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Drive the Codex into a screenshot state.
 * @param {object} app
 * @param {object} project
 * @param {string} shot sheet | character | sprites | oneline | location | relations | list
 * @param {{ select: Function, create: Function, relations: Function, sheet: () => object|null, tab: object }} view
 */
export async function runShot(app, project, shot, view) {
  dressCast(app, project);
  // Re-open so a sheet built before the placeholders existed shows them.
  const select = view.select;
  view = { ...view, select: (id) => { select(null); select(id); } };
  const chars = project.codex.filter((e) => e.type === 'character');
  const withRelations = chars.find((c) => (c.fields.relations || []).length) || chars[0];
  switch (shot) {
    case 'sheet':
    case 'character':
      if (withRelations) view.select(withRelations.id);
      break;
    case 'relationsection':
      if (withRelations) { view.select(withRelations.id); await wait(50); view.sheet()?.scrollTo('relations'); }
      break;
    case 'sprites': {
      const c = withRelations;
      if (!c) break;
      EXPRESSIONS.slice(0, 7).forEach((ex, i) => {
        c.fields.expressions[ex.id] = paintAsset(app, placeholderPortrait(c.name, { hue: 20 + i * 31, mood: i }), 384, 512);
      });
      view.select(c.id);
      await wait(80);
      view.sheet()?.scrollTo('sprites');
      break;
    }
    case 'location': {
      const l = project.codex.find((e) => e.type === 'location');
      if (l) { view.tab.set('location'); view.select(l.id); }
      break;
    }
    case 'relations':
      view.relations();
      break;
    case 'oneline':
      view.create('character', 'line');
      await wait(60);
      {
        // The offline demo writer cannot invent a name, so the shot gives one.
        const fillIn = (sel, v) => {
          const el = document.querySelector(sel);
          if (!el) return;
          el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        fillIn('.cx-create-name', 'Odile Varga');
        fillIn('.cx-create-line', 'A disgraced harbour pilot who smuggles letters for the drowned');
        document.querySelector('.cx-create-generate')?.click();
      }
      break;
    default:
      if (withRelations) view.select(withRelations.id);
  }
  app.revision.update((n) => n + 1);
}

// Opens a starter world with its bundled pictures: the cover, every portrait and every place.
// The pictures are copied into the library like any other, so they can be replaced, exported and
// used as the look reference for new pictures. A picture that cannot be read is skipped.

import { projectFromStarter } from '../core/forge.js';
import { uid, nowIso } from '../core/util.js';
import { starterArt, artSlug } from '../data/starter-art.js';
import { STARTER_FACE_MARKS } from '../data/visuals.js';
import { setAssetMarks } from '../core/face.js';
import { addToGallery } from './media.js';

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function load(app, path, size) {
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    const dataUrl = await readAsDataUrl(await res.blob());
    if (!dataUrl.startsWith('data:image/')) return null;
    const id = app.saveAsset({ id: uid('ast_'), kind: 'asset', mime: 'image/webp', dataUrl, width: size[0], height: size[1], prompt: '', provider: 'starter', createdAt: nowIso() });
    return (await app.assetWritten(id)) ? id : null;
  } catch {
    return null;
  }
}

/**
 * A new project from a starter world, illustrated with its bundled pictures.
 * @param {object} app
 * @param {object} starter
 * @returns {Promise<object>} the project, not yet added to the library
 */
export async function illustratedStarter(app, starter) {
  const project = projectFromStarter(starter);
  const art = starterArt(starter);
  const jobs = [];
  for (const e of project.codex || []) {
    const file = e.type === 'character' ? art.cast[e.name] : e.type === 'location' ? art.places[e.name] : null;
    if (!file) continue;
    // Talking portraits (0.3.0): where the eyes and mouth are on the shipped pictures.
    const marks = e.type === 'character' ? STARTER_FACE_MARKS[artSlug(e.name)] || null : null;
    jobs.push(load(app, file, e.type === 'character' ? [704, 1029] : [1216, 832]).then((id) => {
      if (!id) return;
      e.imageAssetId = id;
      if (marks) setAssetMarks(project, id, marks);
      addToGallery(project, { assetId: id, caption: e.name, link: { type: e.type, id: e.id } });
    }));
    // The same picture cut out of its background: what the visual novel shows until other
    // expressions are painted (each of those is painted from the portrait and cut out the same way).
    if (e.type === 'character' && art.sprites[e.name]) {
      jobs.push(load(app, art.sprites[e.name], [704, 1029]).then((id) => {
        if (!id) return;
        if (!e.fields.expressions || typeof e.fields.expressions !== 'object') e.fields.expressions = {};
        e.fields.expressions.neutral = id;
        if (marks) setAssetMarks(project, id, marks);
      }));
    }
  }
  if (art.cover) jobs.push(load(app, art.cover, [1216, 832]).then((id) => {
    if (!id) return;
    project.coverAssetId = id;
    addToGallery(project, { assetId: id, caption: 'Cover', link: { type: 'cover', id: project.id } });
  }));
  await Promise.all(jobs);
  return project;
}

// Gallery helpers (DOM-free, tested in tests/view-manga.test.js): what a picture belongs to, the
// filters and search, where "Open what it belongs to" goes, object presets for the intensity
// slider, and removing a picture from a project. Importing does nothing.

/** Filter chips in display order. */
export const GALLERY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'character', label: 'Characters' },
  { id: 'location', label: 'Places' },
  { id: 'scene', label: 'Scenes' },
  { id: 'panel', label: 'Panels' },
  { id: 'cover', label: 'Covers' },
  { id: 'other', label: 'Uploads and other' }
];

const SCENE_TYPES = ['scene', 'block', 'chapter', 'session', 'message', 'msg', 'vn', 'vnscene', 'vn-scene', 'vnline', 'vn-line', 'line', 'illustration'];
const PANEL_TYPES = ['panel', 'page', 'manga'];

const chapters = (p) => (p && p.story && Array.isArray(p.story.chapters) ? p.story.chapters : []);
const pages = (p) => (p && p.manga && Array.isArray(p.manga.pages) ? p.manga.pages : []);
const codex = (p) => (p && Array.isArray(p.codex) ? p.codex : []);

/**
 * Filter category of a gallery link: character | location | scene | panel | cover | other.
 * Codex links by entry id (`{ type: 'entry', id }`) resolve through the entry's type.
 * @param {object} project
 * @param {{ type?: string, id?: string }|null} link
 * @returns {string}
 */
export function linkCategory(project, link) {
  const t = String((link && link.type) || '').toLowerCase();
  if (!t) return 'other';
  if (t === 'character' || t === 'portrait' || t === 'sprite' || t === 'expression') return 'character';
  if (t === 'location' || t === 'background' || t === 'place') return 'location';
  if (t === 'cover') return 'cover';
  if (PANEL_TYPES.includes(t)) return 'panel';
  if (SCENE_TYPES.includes(t)) return 'scene';
  const entry = codex(project).find((e) => e && e.id === link.id);
  if (entry && (entry.type === 'character' || entry.type === 'location')) return entry.type;
  return 'other';
}

/**
 * Gallery items newest first, narrowed by category and a search over captions and prompts.
 * @param {object} project
 * @param {{ filter?: string, query?: string }} [opts]
 * @returns {object[]}
 */
export function filterGallery(project, { filter = 'all', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const items = (project && Array.isArray(project.gallery) ? project.gallery : []).filter((it) => it && it.assetId);
  return items
    .filter((it) => filter === 'all' || linkCategory(project, it.link) === filter)
    .filter((it) => !q || `${it.caption || ''} ${it.prompt || ''}`.toLowerCase().includes(q))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/**
 * Category counts for the filter chips.
 * @param {object} project
 * @returns {Record<string, number>}
 */
export function galleryCounts(project) {
  const out = Object.fromEntries(GALLERY_FILTERS.map((f) => [f.id, 0]));
  for (const it of filterGallery(project)) {
    out.all++;
    out[linkCategory(project, it.link)]++;
  }
  return out;
}

/**
 * Where a picture's link leads: `{ hash, label }` or null.
 * Codex entry `#/p/<id>/codex/<entryId>`, manga page `#/p/<id>/manga?page=<pageId>`, chapter
 * `#/p/<id>/write/<chapterId>`, visual novel scene `#/p/<id>/vn?scene=<id>`, play session
 * `#/p/<id>/play?session=<id>`.
 * @param {object} project
 * @param {{ type?: string, id?: string }|null} link
 * @returns {{ hash: string, label: string }|null}
 */
export function linkTarget(project, link) {
  if (!project || !link || !link.id) return null;
  const base = `#/p/${project.id}`;
  const t = String(link.type || '').toLowerCase();
  const id = String(link.id);
  const entry = codex(project).find((e) => e && e.id === id);
  if (entry) return { hash: `${base}/codex/${entry.id}`, label: `Open ${entry.name || 'the codex entry'}` };
  if (t === 'panel') {
    const page = pages(project).find((pg) => (pg.panels || []).some((pn) => pn.id === id));
    return page ? { hash: `${base}/manga?page=${encodeURIComponent(page.id)}`, label: `Open the manga page${page.title ? ` "${page.title}"` : ''}` } : null;
  }
  if (t === 'page' || t === 'manga') {
    const page = pages(project).find((pg) => pg.id === id);
    return page ? { hash: `${base}/manga?page=${encodeURIComponent(page.id)}`, label: 'Open the manga page' } : null;
  }
  if (t === 'chapter') {
    const ch = chapters(project).find((c) => c.id === id);
    return ch ? { hash: `${base}/write/${ch.id}`, label: `Open ${ch.title || 'the chapter'}` } : null;
  }
  if (t === 'block') {
    const ch = chapters(project).find((c) => (c.blocks || []).some((b) => b.id === id));
    return ch ? { hash: `${base}/write/${ch.id}`, label: `Open ${ch.title || 'the chapter'}` } : null;
  }
  if (t === 'scene' || t.startsWith('vn')) {
    const scenes = project.vn && Array.isArray(project.vn.scenes) ? project.vn.scenes : [];
    const scene = scenes.find((s) => s.id === id || (s.lines || []).some((l) => l.id === id));
    if (scene) return { hash: `${base}/vn?scene=${encodeURIComponent(scene.id)}`, label: 'Open the visual novel scene' };
    const ch = chapters(project).find((c) => c.id === id || (c.blocks || []).some((b) => b.id === id));
    return ch ? { hash: `${base}/write/${ch.id}`, label: `Open ${ch.title || 'the chapter'}` } : null;
  }
  if (t === 'session' || t === 'message' || t === 'msg') {
    const sessions = project.play && Array.isArray(project.play.sessions) ? project.play.sessions : [];
    const s = sessions.find((x) => x.id === id || (x.messages || []).some((m) => m.id === id));
    return s ? { hash: `${base}/play?session=${encodeURIComponent(s.id)}`, label: 'Open the play session' } : null;
  }
  return null;
}

const MOTION_KEYS = ['depth', 'breathe', 'sway', 'flicker'];

/**
 * Object preset for the intensity slider: the preset's motion numbers scaled by `k`
 * (0 = still, 1 = as designed, 2 = double), clamped to the renderer's ranges.
 * @param {object} base LIVING_PRESETS entry
 * @param {number} k
 * @returns {object}
 */
export function intensityPreset(base, k) {
  const f = Math.max(0, Math.min(2, Number.isFinite(Number(k)) ? Number(k) : 1));
  const out = { ...base, id: `${base.id || 'custom'}@${f}` };
  for (const key of MOTION_KEYS) out[key] = Math.max(0, Math.min(1, (Number(base[key]) || 0) * f));
  out.zoom = Math.max(0, Math.min(0.2, (Number(base.zoom) || 0) * f));
  if (f === 0) out.particles = 'none';
  return out;
}

/**
 * True when anything in the project still points at the asset id (searched in the project JSON).
 * The derived listing `index` is skipped: it mirrors `coverAssetId` until the next save.
 * @param {object} project
 * @param {string} assetId
 * @returns {boolean}
 */
export function referencesAsset(project, assetId) {
  if (!project || !assetId) return false;
  const json = JSON.stringify(project, function skipIndex(key, value) {
    return key === 'index' && this === project ? undefined : value;
  });
  return json.includes(JSON.stringify(String(assetId)));
}

/**
 * Remove a gallery item. Clears the cover when it was this picture. Reports whether the project
 * still uses the asset elsewhere (a panel, a portrait, another gallery item).
 * @param {object} project
 * @param {string} itemId
 * @returns {{ item: object|null, stillUsed: boolean }}
 */
export function removeGalleryItem(project, itemId) {
  const list = project && Array.isArray(project.gallery) ? project.gallery : [];
  const i = list.findIndex((it) => it && it.id === itemId);
  if (i < 0) return { item: null, stillUsed: false };
  const [item] = list.splice(i, 1);
  if (project.coverAssetId && project.coverAssetId === item.assetId) project.coverAssetId = null;
  return { item, stillUsed: referencesAsset(project, item.assetId) };
}

/**
 * Plain-language size line: "1216 x 832".
 * @param {{ width?: number, height?: number }|null} asset
 * @returns {string}
 */
export function sizeLine(asset) {
  return asset && asset.width && asset.height ? `${asset.width} x ${asset.height}` : '';
}

/** File extension for a data URL's mime type. */
export function extFor(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  return 'png';
}

// Codex import and export: character cards (V2/V3 JSON and PNG with the card embedded), world
// info / lorebook JSON. The byte builders and importers are separate from file pickers and
// downloads, so the self-test can call them directly.

import { pickFile, downloadBlob, readFileAsBytes, readFileAsText, toast } from './kit.js';
import { parseCard, cardFromPng, cardToPng, toCardV2, toCardV3, importWorldInfo, exportWorldInfo, CardError, utf8Decode } from '../core/cards.js';
import { addEntry, linkRelations, linkLocations } from '../core/forge.js';
import { dataUrlToBytes, sniffMime } from '../core/images.js';
import { importImage } from './media.js';
import { safeFileName, initials } from './codex-data.js';

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * True when bytes start with the PNG signature.
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isPng(bytes) {
  return !!bytes && bytes.length > 8 && PNG_SIG.every((b, i) => bytes[i] === b);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The portrait could not be read'));
    img.src = src;
  });
}

/**
 * A simple generated cover for a character without a portrait: dark gradient, a soft halo, the
 * name and initials. Returns a PNG data URL.
 * @param {object} entry
 * @param {{ accent?: string }} [opts]
 * @returns {string}
 */
export function coverPngDataUrl(entry, { accent = '#ff7a3d' } = {}) {
  const w = 512;
  const hgt = 768;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, hgt);
  const halo = g.createRadialGradient(w * 0.5, hgt * 0.36, 8, w * 0.5, hgt * 0.4, w * 0.75);
  halo.addColorStop(0, `${accent}88`);
  halo.addColorStop(1, '#00000000');
  g.fillStyle = halo;
  g.fillRect(0, 0, w, hgt);
  g.fillStyle = '#e9e6e1';
  g.textAlign = 'center';
  g.font = 'italic 150px Georgia, serif';
  g.globalAlpha = 0.85;
  g.fillText(initials(entry.name), w / 2, hgt * 0.45);
  g.globalAlpha = 1;
  g.font = '600 34px "Segoe UI", system-ui, sans-serif';
  g.fillText(String(entry.name || 'Unnamed').slice(0, 28), w / 2, hgt * 0.78);
  const role = String((entry.fields && (entry.fields.role || entry.fields.occupation)) || '').slice(0, 40);
  if (role) {
    g.fillStyle = '#a09d98';
    g.font = '22px "Segoe UI", system-ui, sans-serif';
    g.fillText(role, w / 2, hgt * 0.83);
  }
  return c.toDataURL('image/png');
}

/**
 * PNG bytes for a card: the portrait when it is a PNG, the portrait re-encoded through a canvas
 * when it is not, or a generated cover when there is no portrait.
 * @param {object} app
 * @param {object} entry
 * @returns {Promise<Uint8Array>}
 */
export async function portraitPngBytes(app, entry) {
  const url = entry.imageAssetId ? await app.asset(entry.imageAssetId) : null;
  if (url) {
    const bytes = dataUrlToBytes(url);
    if (sniffMime(bytes) === 'image/png' && isPng(bytes)) return bytes;
    try {
      const img = await loadImage(url);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 512;
      c.height = img.naturalHeight || 768;
      c.getContext('2d').drawImage(img, 0, 0);
      return dataUrlToBytes(c.toDataURL('image/png'));
    } catch {
      /* fall through to the generated cover */
    }
  }
  return dataUrlToBytes(coverPngDataUrl(entry, { accent: app.settings.ui.accent || undefined }));
}

/**
 * The lore embedded in a card when the user asks for it: every non-character entry.
 * @param {object} project
 * @returns {object[]}
 */
export function worldLore(project) {
  return (project.codex || []).filter((e) => e.type !== 'character');
}

/**
 * Build a character card file.
 * @param {object} app
 * @param {object} project
 * @param {object} entry character entry
 * @param {'v2'|'v3'|'png'} format
 * @param {{ withLore?: boolean }} [opts]
 * @returns {Promise<{ name: string, blob: Blob, bytes?: Uint8Array, card?: object }>}
 */
export async function buildCardFile(app, project, entry, format, { withLore = false } = {}) {
  // The character's own lore always travels with the card; the rest of the world when asked.
  const own = (project.codex || []).filter((e) => e.type !== 'character' && e.lore && e.lore.scope === 'character' && e.lore.ownerId === entry.id);
  const lore = withLore ? worldLore(project) : own;
  if (format === 'png') {
    const bytes = cardToPng(await portraitPngBytes(app, entry), entry, lore);
    return { name: safeFileName(entry.name, 'png'), blob: new Blob([bytes], { type: 'image/png' }), bytes };
  }
  const card = format === 'v3' ? toCardV3(entry, lore) : toCardV2(entry, lore);
  const name = safeFileName(`${entry.name}${format === 'v3' ? ' (V3)' : ''}`, 'json');
  return { name, blob: new Blob([JSON.stringify(card, null, 2)], { type: 'application/json' }), card };
}

/**
 * Export a character card as a download.
 * @param {object} app
 * @param {object} project
 * @param {object} entry
 * @param {'v2'|'v3'|'png'} format
 * @param {{ withLore?: boolean }} [opts]
 */
export async function exportCard(app, project, entry, format, opts = {}) {
  try {
    const f = await buildCardFile(app, project, entry, format, opts);
    await downloadBlob(f.name, f.blob);
    toast(`Exported ${entry.name} as ${format === 'png' ? 'a card PNG' : `a card ${format.toUpperCase()} JSON`}.`, { tone: 'ok' });
  } catch (err) {
    app.showError(err);
  }
}

/**
 * Import a character card (PNG with an embedded card, or card JSON) into a project. The PNG
 * becomes the portrait; an embedded character book becomes lore entries. Falls back to world
 * info when a JSON file is a lorebook rather than a card.
 * @param {object} app
 * @param {object} project
 * @param {{ name?: string, bytes: Uint8Array }} file
 * @returns {Promise<{ character: object|null, lore: object[] }>}
 */
export async function importCardBytes(app, project, { name = '', bytes }) {
  let card;
  let png = false;
  if (isPng(bytes)) {
    card = cardFromPng(bytes);
    if (!card) throw new CardError('bad_card', 'This PNG carries no character card.');
    png = true;
  } else {
    const text = utf8Decode(bytes);
    try {
      card = JSON.parse(text);
    } catch {
      throw new CardError('bad_card', 'This file is neither a card PNG nor JSON.');
    }
  }
  let parsed;
  try {
    parsed = parseCard(card);
  } catch (err) {
    const lore = importWorldInfo(card);
    if (!lore.length) throw err;
    return { character: null, lore: lore.map((e) => addEntry(project, e)) };
  }
  const character = addEntry(project, parsed.character);
  const lore = parsed.lore.map((e) => {
    // The card's lorebook belongs to the character as stored here.
    if (e.lore && e.lore.scope === 'character') e.lore = { ...e.lore, ownerId: character.id };
    return addEntry(project, e);
  });
  if (png) {
    try {
      const r = await importImage(app, new Blob([bytes], { type: 'image/png' }), { caption: character.name, link: { type: 'character', id: character.id }, project });
      character.imageAssetId = r.id;
    } catch {
      /* a card without a readable picture still imports */
    }
  }
  linkRelations(project);
  linkLocations(project);
  app.saveProject();
  return { character, lore, fileName: name };
}

/**
 * Import world info / lorebook JSON text into a project as lore entries.
 * @param {object} app
 * @param {object} project
 * @param {string|object} json
 * @returns {object[]} the stored entries
 */
export function importWorldInfoInto(app, project, json) {
  const entries = importWorldInfo(json).map((e) => addEntry(project, e));
  app.saveProject();
  return entries;
}

/**
 * World info JSON for a project's non-character entries.
 * @param {object} project
 * @returns {{ name: string, json: object, blob: Blob }}
 */
export function buildWorldInfoFile(project) {
  const json = exportWorldInfo(worldLore(project), project.title || 'Story Forge lore');
  return { name: safeFileName(`${project.title || 'Story'} world info`, 'json'), json, blob: new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }) };
}

/**
 * Pick a card file and import it. Resolves the imported character (or null).
 * @param {object} app
 * @param {object} project
 * @returns {Promise<object|null>}
 */
export async function pickAndImportCard(app, project) {
  const files = await pickFile({ accept: '.png,.json,image/png,application/json', multiple: true });
  let last = null;
  for (const file of files) {
    try {
      const r = await importCardBytes(app, project, { name: file.name, bytes: await readFileAsBytes(file) });
      if (r.character) {
        last = r.character;
        toast(`Imported ${r.character.name}${r.lore.length ? ` with ${r.lore.length} lore entr${r.lore.length === 1 ? 'y' : 'ies'}` : ''}.`, { tone: 'ok' });
      } else {
        toast(`${file.name} is a lorebook: imported ${r.lore.length} lore entr${r.lore.length === 1 ? 'y' : 'ies'}.`, { tone: 'ok' });
      }
    } catch (err) {
      app.showError(err);
    }
  }
  return last;
}

/**
 * Pick world info / lorebook JSON and import it. Resolves the stored entries.
 * @param {object} app
 * @param {object} project
 * @returns {Promise<object[]>}
 */
export async function pickAndImportWorldInfo(app, project) {
  const [file] = await pickFile({ accept: '.json,application/json' });
  if (!file) return [];
  try {
    const entries = importWorldInfoInto(app, project, await readFileAsText(file));
    toast(entries.length ? `Imported ${entries.length} lore entr${entries.length === 1 ? 'y' : 'ies'} from ${file.name}.` : `${file.name} has no lore entries.`, { tone: entries.length ? 'ok' : 'warn' });
    return entries;
  } catch (err) {
    app.showError(err);
    return [];
  }
}

/**
 * Download the project's world info.
 * @param {object} app
 * @param {object} project
 */
export async function exportWorldInfoFile(app, project) {
  const f = buildWorldInfoFile(project);
  const n = Object.keys(f.json.entries || {}).length;
  if (!n) { toast('There is no lore, place, faction or item to export yet.', { tone: 'warn' }); return; }
  await downloadBlob(f.name, f.blob);
  toast(`Exported ${n} entr${n === 1 ? 'y' : 'ies'} as SillyTavern world info.`, { tone: 'ok' });
}

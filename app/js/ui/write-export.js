// Story exports for the Write view: Markdown, plain text, standalone HTML and EPUB, built with the
// core exporters. buildExport() returns the file without downloading it (the self-test calls it);
// downloadExport() saves it through the kit's downloadBlob.

import { downloadBlob, toast } from './kit.js';
import { storyToMarkdown, storyToText, storyToHtml, makeEpub } from '../core/exporters.js';
import { exportFileName, exportAssetIds } from './write-model.js';

/** Export formats offered in the Write view's export menu. */
export const EXPORT_FORMATS = [
  { id: 'md', label: 'Markdown', hint: '.md', icon: 'type' },
  { id: 'txt', label: 'Plain text', hint: '.txt', icon: 'scroll' },
  { id: 'html', label: 'Standalone web page', hint: '.html', icon: 'globe' },
  { id: 'epub', label: 'EPUB e-book', hint: '.epub', icon: 'book' }
];

// The exporter's HTML themes closest to each app theme.
const HTML_THEME = { oled: 'oled', dusk: 'dark', ember: 'dark', paper: 'sepia' };

/**
 * Picture data for an export: `{ [assetId]: dataUrl }` for the cover and every picture block that
 * can still be read. Missing pictures are skipped (the exporters leave them out).
 * @param {object} app
 * @param {object} project
 * @returns {Promise<Object<string, string>>}
 */
export async function exportAssets(app, project) {
  const out = {};
  for (const id of exportAssetIds(project)) {
    try {
      const url = await app.asset(id);
      if (url) out[id] = url;
    } catch { /* a missing picture is left out */ }
  }
  return out;
}

/**
 * Build an export file in memory.
 * @param {object} app
 * @param {object} project
 * @param {'md'|'txt'|'html'|'epub'} format
 * @returns {Promise<{ name: string, data: string|Uint8Array, mime: string }>}
 */
export async function buildExport(app, project, format) {
  switch (format) {
    case 'md':
      return { name: exportFileName(project, 'md'), data: storyToMarkdown(project), mime: 'text/markdown;charset=utf-8' };
    case 'txt':
      return { name: exportFileName(project, 'txt'), data: storyToText(project), mime: 'text/plain;charset=utf-8' };
    case 'html': {
      const assets = await exportAssets(app, project);
      const theme = HTML_THEME[typeof app.theme === 'function' ? app.theme() : 'oled'] || 'oled';
      return { name: exportFileName(project, 'html'), data: storyToHtml(project, { theme, assets }), mime: 'text/html;charset=utf-8' };
    }
    case 'epub': {
      const assets = await exportAssets(app, project);
      return { name: exportFileName(project, 'epub'), data: makeEpub(project, { assets }), mime: 'application/epub+zip' };
    }
    default:
      throw new Error(`Unknown export format "${format}"`);
  }
}

/**
 * Build and download an export. Errors are shown through app.showError.
 * @param {object} app
 * @param {object} project
 * @param {string} format
 * @returns {Promise<boolean>}
 */
export async function downloadExport(app, project, format) {
  try {
    await app.flushSave();
    const file = await buildExport(app, project, format);
    await downloadBlob(file.name, new Blob([file.data], { type: file.mime }));
    toast(`Saved ${file.name}`, { tone: 'ok', ms: 2500 });
    return true;
  } catch (err) {
    app.showError(err);
    return false;
  }
}

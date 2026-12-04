// Story and project exports: Markdown, plain text, standalone HTML, JSON bundles, EPUB 3 and CBZ.

import { VERSION } from '../version.js';
import { nowIso } from './util.js';
import { migrateProject, blockText, chapterText } from './schema.js';
import { base64ToBytes, utf8Encode } from './cards-png.js';
import { zipStore } from './exporters-zip.js';

export { zipStore } from './exporters-zip.js';

/** Export failure. code: bad_json | not_project. */
export class ExportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
  }
}

const chaptersOf = (p) => (p && p.story && Array.isArray(p.story.chapters) ? p.story.chapters : []);
const chapterTitle = (c, i) => (c.title && String(c.title).trim()) || `Chapter ${i + 1}`;
const TYPE_TITLES = { character: 'Characters', location: 'Locations', faction: 'Factions', item: 'Items', lore: 'Lore' };
const SKIP_FIELDS = ['ext', 'expressions', 'relations', 'homeId', 'parentId', 'ownerId', 'memberIds', 'rivalIds', 'links', 'x', 'y', 'isPlayer'];

/** Human label for a camelCase field name. */
function label(k) {
  const s = k.replace(/([a-z])([A-Z])/g, '$1 $2');
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function fieldLines(entry) {
  const out = [];
  for (const [k, v] of Object.entries(entry.fields || {})) {
    if (SKIP_FIELDS.includes(k)) continue;
    const val = Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).join('; ') : typeof v === 'string' ? v.trim() : '';
    if (val) out.push([label(k), val]);
  }
  return out;
}

/**
 * Markdown: title, logline, chapters as "## Title" sections, optionally the codex as an appendix.
 * @param {object} project
 * @param {{ includeCodex?: boolean }} [opts]
 * @returns {string}
 */
export function storyToMarkdown(project, { includeCodex = false } = {}) {
  const out = [`# ${project.title || 'Untitled story'}`];
  if (project.logline) out.push(`*${project.logline.trim()}*`);
  chaptersOf(project).forEach((c, i) => {
    out.push(`## ${chapterTitle(c, i)}`);
    const body = chapterText(c);
    if (body) out.push(body);
  });
  if (includeCodex && Array.isArray(project.codex) && project.codex.length) {
    out.push('## Codex');
    for (const [type, title] of Object.entries(TYPE_TITLES)) {
      const entries = project.codex.filter((e) => e.type === type && e.enabled !== false);
      if (!entries.length) continue;
      out.push(`### ${title}`);
      for (const e of entries) {
        const parts = [`#### ${e.name || 'Unnamed'}`];
        if (e.aliases && e.aliases.length) parts.push(`*Also known as: ${e.aliases.join(', ')}*`);
        if (e.summary) parts.push(e.summary.trim());
        const lines = fieldLines(e).map(([l, v]) => `- **${l}:** ${v.replace(/\n+/g, ' ')}`);
        if (lines.length) parts.push(lines.join('\n'));
        if (e.body) parts.push(e.body.trim());
        out.push(parts.join('\n\n'));
      }
    }
  }
  return `${out.join('\n\n')}\n`;
}

/**
 * Plain text: underlined title and chapter headings.
 * @param {object} project
 * @returns {string}
 */
export function storyToText(project) {
  const title = project.title || 'Untitled story';
  const out = [`${title}\n${'='.repeat(Math.min(72, title.length))}`];
  if (project.logline) out.push(project.logline.trim());
  chaptersOf(project).forEach((c, i) => {
    const t = chapterTitle(c, i);
    out.push(`${t}\n${'-'.repeat(Math.min(72, t.length))}`);
    const body = chapterText(c);
    if (body) out.push(body);
  });
  return `${out.join('\n\n')}\n`;
}

/** Escape text for HTML and XML (also strips characters XML 1.0 forbids). */
export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Escaped paragraphs; **bold** and *italic* become <strong>/<em>; single newlines become <br/>. */
function paragraphs(text) {
  return String(text || '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const html = escapeHtml(p)
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1<em>$2</em>')
        .replace(/\n/g, '<br/>');
      return `<p>${html}</p>`;
    })
    .join('\n');
}

/** Asset lookup: assets map values may be Asset objects or data URL strings. */
function assetOf(assets, id) {
  if (!id || !assets) return null;
  const a = assets instanceof Map ? assets.get(id) : assets[id];
  if (!a) return null;
  const url = typeof a === 'string' ? a : a.dataUrl;
  // Only embedded pictures go into an export: never a remote or script URL.
  if (typeof url !== 'string' || !/^data:image\//i.test(url)) return null;
  if (typeof a === 'string') return { dataUrl: a, mime: (/^data:([^;,]+)/.exec(a) || [])[1] || '' };
  return { ...a, mime: a.mime || (/^data:([^;,]+)/.exec(a.dataUrl) || [])[1] || '' };
}

const THEMES = {
  oled: { bg: '#000000', fg: '#e8e6e3', muted: '#8f8f8f', accent: '#c9a86a', rule: '#222222' },
  dark: { bg: '#121212', fg: '#e6e6e6', muted: '#9a9a9a', accent: '#d4b06a', rule: '#2a2a2a' },
  light: { bg: '#fbfaf7', fg: '#1d1d1d', muted: '#666666', accent: '#8a5a12', rule: '#dddddd' },
  sepia: { bg: '#f4ecd8', fg: '#3b2f22', muted: '#7a6a55', accent: '#8a4b14', rule: '#d8cbb0' }
};

/**
 * Standalone HTML page with inline CSS (no external requests). Theme oled | dark | light | sepia
 * (oled is true black). Image blocks and the cover are embedded when their asset is in `assets`
 * ({ [assetId]: Asset | dataUrl }).
 * @param {object} project
 * @param {{ theme?: string, assets?: object }} [opts]
 * @returns {string}
 */
export function storyToHtml(project, { theme = 'oled', assets = {} } = {}) {
  const t = THEMES[theme] || THEMES.oled;
  const title = project.title || 'Untitled story';
  const body = [];
  const cover = assetOf(assets, project.coverAssetId);
  body.push('<header>');
  if (cover) body.push(`<img class="cover" src="${escapeHtml(cover.dataUrl)}" alt=""/>`);
  body.push(`<h1>${escapeHtml(title)}</h1>`);
  if (project.logline) body.push(`<p class="logline">${escapeHtml(project.logline)}</p>`);
  body.push('</header>');
  const chapters = chaptersOf(project);
  if (chapters.length > 1) {
    body.push('<nav><ol>');
    chapters.forEach((c, i) => body.push(`<li><a href="#ch${i + 1}">${escapeHtml(chapterTitle(c, i))}</a></li>`));
    body.push('</ol></nav>');
  }
  chapters.forEach((c, i) => {
    body.push(`<section id="ch${i + 1}"><h2>${escapeHtml(chapterTitle(c, i))}</h2>`);
    for (const b of c.blocks || []) {
      if (b.kind === 'prose') body.push(paragraphs(blockText(b)));
      else if (b.kind === 'image') {
        const a = assetOf(assets, b.assetId);
        if (a) body.push(`<figure><img src="${escapeHtml(a.dataUrl)}" alt="${escapeHtml(blockText(b))}"/>${blockText(b) ? `<figcaption>${escapeHtml(blockText(b))}</figcaption>` : ''}</figure>`);
      }
    }
    body.push('</section>');
  });
  const css = `:root{color-scheme:${theme === 'light' || theme === 'sepia' ? 'light' : 'dark'}}
html{background:${t.bg}}
body{background:${t.bg};color:${t.fg};font:1.15rem/1.7 Georgia,'Iowan Old Style','Palatino Linotype',serif;max-width:40rem;margin:0 auto;padding:3rem 1.25rem 6rem}
h1,h2{font-weight:600;line-height:1.25;color:${t.fg}}
h1{font-size:2.2rem;margin:0 0 .5rem}
h2{font-size:1.5rem;margin:3.5rem 0 1.25rem;padding-top:1.5rem;border-top:1px solid ${t.rule}}
p{margin:0 0 1.1em;text-indent:0}
.logline{color:${t.muted};font-style:italic}
nav ol{color:${t.muted};padding-left:1.25rem}
a{color:${t.accent}}
img{max-width:100%;height:auto;display:block;margin:1.5rem auto;border-radius:4px}
.cover{max-height:70vh}
figure{margin:2rem 0}figcaption{color:${t.muted};font-size:.9rem;text-align:center}
footer{margin-top:4rem;color:${t.muted};font-size:.8rem;text-align:center}`;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(languageCode(project.settings && project.settings.language))}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="generator" content="Story Forge ${escapeHtml(VERSION)}"/>
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body>
${body.join('\n')}
<footer>Made with Story Forge</footer>
</body>
</html>
`;
}

/**
 * JSON bundle: { format: 'storyforge', version, exportedAt, project, assets }.
 * @param {object} project
 * @param {{ assets?: object[] }} [opts]
 * @returns {string}
 */
export function projectToJson(project, { assets = [] } = {}) {
  return JSON.stringify({ format: 'storyforge', version: VERSION, exportedAt: nowIso(), project, assets: Array.isArray(assets) ? assets : [] }, null, 2);
}

/**
 * Read a bundle from projectToJson, or a bare project, and migrate it.
 * @param {string|object} text
 * @returns {{ project: object, assets: object[] }}
 * @throws {ExportError} bad_json | not_project; SchemaError from migrateProject (too_new)
 */
export function projectFromJson(text) {
  let j = text;
  if (typeof text === 'string') {
    try {
      j = JSON.parse(text.replace(/^﻿/, ''));
    } catch {
      throw new ExportError('bad_json', 'The file is not valid JSON');
    }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new ExportError('not_project', 'The file is not a Story Forge project');
  if (j.format === 'storyforge' && j.project && typeof j.project === 'object') {
    const assets = Array.isArray(j.assets) ? j.assets.filter((a) => a && typeof a === 'object' && a.id) : [];
    return { project: migrateProject(j.project), assets };
  }
  if (j.kind === 'project' || (j.schema !== undefined && (j.story || j.codex || j.title))) {
    return { project: migrateProject(j), assets: [] };
  }
  throw new ExportError('not_project', 'The file is not a Story Forge project');
}

const LANGS = {
  english: 'en', japanese: 'ja', chinese: 'zh', korean: 'ko', german: 'de', french: 'fr', spanish: 'es',
  portuguese: 'pt', italian: 'it', russian: 'ru', polish: 'pl', dutch: 'nl', swedish: 'sv', norwegian: 'no',
  danish: 'da', finnish: 'fi', turkish: 'tr', arabic: 'ar', hebrew: 'he', hindi: 'hi', indonesian: 'id',
  vietnamese: 'vi', thai: 'th', ukrainian: 'uk', czech: 'cs', greek: 'el', hungarian: 'hu', romanian: 'ro',
  croatian: 'hr', serbian: 'sr', bulgarian: 'bg', slovak: 'sk', slovenian: 'sl', lithuanian: 'lt', latvian: 'lv', estonian: 'et'
};

/** BCP 47 code for a language name ('English' -> 'en'); codes pass through; unknown -> 'en'. */
export function languageCode(language) {
  const s = String(language || '').trim();
  if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(s)) return s;
  return LANGS[s.toLowerCase()] || 'en';
}

const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' };

function dataUrlBytes(url) {
  const m = /^data:([^,]*?),(.*)$/s.exec(String(url || ''));
  if (!m) return null;
  return /;base64/i.test(m[1]) ? base64ToBytes(m[2]) : utf8Encode(decodeURIComponent(m[2]));
}

const XHTML_HEAD = (title, lang) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
`;

/**
 * EPUB 3 book: mimetype (first, stored, exact bytes), META-INF/container.xml, OEBPS/content.opf,
 * nav.xhtml (properties="nav"), toc.ncx for older readers, a title page and one XHTML file per
 * chapter (text escaped). Image blocks and the cover are included when their assets are given.
 * @param {object} project
 * @param {{ assets?: object, date?: Date }} [opts] assets: { [assetId]: Asset | dataUrl }
 * @returns {Uint8Array}
 */
export function makeEpub(project, { assets = {}, date } = {}) {
  const when = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const modified = when.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const lang = languageCode(project.settings && project.settings.language);
  const title = project.title || 'Untitled story';
  const ident = `urn:storyforge:${project.id || 'book'}`;
  const images = new Map(); // assetId -> { href, mime, bytes }
  const addImage = (id) => {
    if (images.has(id)) return images.get(id);
    const a = assetOf(assets, id);
    const bytes = a && dataUrlBytes(a.dataUrl);
    if (!bytes) return null;
    const ext = MIME_EXT[a.mime] || 'png';
    const img = { href: `images/img-${images.size + 1}.${ext}`, mime: a.mime || 'image/png', bytes };
    images.set(id, img);
    return img;
  };

  const cover = addImage(project.coverAssetId);
  const docs = [];
  docs.push({
    id: 'title', href: 'title.xhtml', title,
    xml: `${XHTML_HEAD(title, lang)}<body class="title">
${cover ? `<img class="cover" src="${cover.href}" alt=""/>` : ''}
<h1>${escapeHtml(title)}</h1>
${project.logline ? `<p class="logline">${escapeHtml(project.logline)}</p>` : ''}
</body>
</html>
`
  });
  chaptersOf(project).forEach((c, i) => {
    const ct = chapterTitle(c, i);
    const parts = [];
    for (const b of c.blocks || []) {
      if (b.kind === 'prose') parts.push(paragraphs(blockText(b)));
      else if (b.kind === 'image') {
        const img = addImage(b.assetId);
        if (img) parts.push(`<figure><img src="${img.href}" alt="${escapeHtml(blockText(b))}"/></figure>`);
      }
    }
    const href = `chapter-${String(i + 1).padStart(3, '0')}.xhtml`;
    docs.push({
      id: `ch${i + 1}`, href, title: ct,
      xml: `${XHTML_HEAD(ct, lang)}<body>
<section epub:type="chapter">
<h2>${escapeHtml(ct)}</h2>
${parts.join('\n')}
</section>
</body>
</html>
`
    });
  });

  const nav = `${XHTML_HEAD(title, lang)}<body>
<nav epub:type="toc" id="toc">
<h1>Contents</h1>
<ol>
${docs.map((d) => `<li><a href="${d.href}">${escapeHtml(d.title)}</a></li>`).join('\n')}
</ol>
</nav>
</body>
</html>
`;
  const ncx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${escapeHtml(ident)}"/></head>
<docTitle><text>${escapeHtml(title)}</text></docTitle>
<navMap>
${docs.map((d, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeHtml(d.title)}</text></navLabel><content src="${d.href}"/></navPoint>`).join('\n')}
</navMap>
</ncx>
`;
  const imgItems = [...images.values()].map((img, i) =>
    `<item id="img${i + 1}" href="${img.href}" media-type="${escapeHtml(img.mime)}"${img === cover ? ' properties="cover-image"' : ''}/>`);
  const coverIndex = cover ? [...images.values()].indexOf(cover) + 1 : 0;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeHtml(ident)}</dc:identifier>
<dc:title>${escapeHtml(title)}</dc:title>
<dc:language>${lang}</dc:language>
${project.logline ? `<dc:description>${escapeHtml(project.logline)}</dc:description>` : ''}
<dc:creator>Story Forge</dc:creator>
<meta property="dcterms:modified">${modified}</meta>
${coverIndex ? `<meta name="cover" content="img${coverIndex}"/>` : ''}
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
${docs.map((d) => `<item id="${d.id}" href="${d.href}" media-type="application/xhtml+xml"/>`).join('\n')}
${imgItems.join('\n')}
</manifest>
<spine toc="ncx">
${docs.map((d) => `<itemref idref="${d.id}"/>`).join('\n')}
</spine>
</package>
`;
  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;
  const css = `body{font-family:serif;line-height:1.6;margin:0 1em}
h1,h2{text-align:center;font-weight:normal}
h2{margin:2em 0 1em}
p{margin:0 0 .8em;text-indent:0}
.title{text-align:center;padding-top:20%}
.logline{font-style:italic}
img{max-width:100%;height:auto}
figure{margin:1.5em 0;text-align:center}
`;
  const files = [
    { name: 'mimetype', bytes: 'application/epub+zip' },
    { name: 'META-INF/container.xml', bytes: container },
    { name: 'OEBPS/content.opf', bytes: opf },
    { name: 'OEBPS/nav.xhtml', bytes: nav },
    { name: 'OEBPS/toc.ncx', bytes: ncx },
    { name: 'OEBPS/style.css', bytes: css },
    ...docs.map((d) => ({ name: `OEBPS/${d.href}`, bytes: d.xml })),
    ...[...images.values()].map((img) => ({ name: `OEBPS/${img.href}`, bytes: img.bytes }))
  ];
  return zipStore(files, { date: when });
}

/**
 * Comic book archive (CBZ = zip of page images, order kept).
 * @param {{ name: string, bytes: Uint8Array }[]} pages
 * @param {{ date?: Date }} [opts]
 * @returns {Uint8Array}
 */
export function makeCbz(pages, opts = {}) {
  return zipStore((pages || []).map((p, i) => ({ name: p.name || `page-${String(i + 1).padStart(3, '0')}.png`, bytes: p.bytes })), opts);
}

// Manga sources and file names (DOM-free, tested in tests/view-manga.test.js through manga-geom.js,
// which re-exports everything here): what the generate bar feeds generatePage, and the names and
// ComicInfo.xml used by the PNG and CBZ exports. Importing does nothing.

import { chapterText, msgText } from '../core/schema.js';

const chaptersOf = (p) => (p && p.story && Array.isArray(p.story.chapters) ? p.story.chapters : []);
const sessionsOf = (p) => (p && p.play && Array.isArray(p.play.sessions) ? p.play.sessions : []);

/** The chapter being written: the active one, else the last one with text, else the last. */
export function currentChapter(project) {
  const chapters = chaptersOf(project);
  const active = chapters.find((c) => c.id === (project && project.story && project.story.activeChapterId));
  if (active) return active;
  return [...chapters].reverse().find((c) => chapterText(c).trim()) || chapters[chapters.length - 1] || null;
}

/** The play session to draw from: the active one, else the most recently updated. */
export function lastSession(project) {
  const sessions = sessionsOf(project);
  const active = sessions.find((s) => s.id === (project && project.play && project.play.activeSessionId));
  if (active) return active;
  return [...sessions].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;
}

/**
 * Choices for the generate bar's source picker.
 * @param {object} project
 * @returns {{ value: string, label: string }[]}
 */
export function sourceOptions(project) {
  const cur = currentChapter(project);
  const chapters = chaptersOf(project);
  const title = (c) => (c.title && String(c.title).trim()) || `Chapter ${chapters.indexOf(c) + 1}`;
  const out = [];
  if (cur) out.push({ value: 'current', label: `Current chapter (${title(cur)})` });
  for (const c of chapters) out.push({ value: `chapter:${c.id}`, label: title(c) });
  if (lastSession(project)) out.push({ value: 'session', label: 'Last play session' });
  out.push({ value: 'direction', label: 'Only my direction' });
  return out;
}

/**
 * Source text for a picker value: a chapter's prose, the last 20 turns of the last play session
 * ("Name: text"), or '' for direction only.
 * @param {object} project
 * @param {string} source 'current' | 'chapter:<id>' | 'session' | 'direction'
 * @returns {string}
 */
export function sourceTextFor(project, source) {
  const s = String(source || 'current');
  if (s === 'direction') return '';
  if (s === 'session') {
    const session = lastSession(project);
    if (!session) return '';
    const byId = new Map(((project && project.codex) || []).map((e) => [e.id, e]));
    const player = (session.playerId && byId.get(session.playerId)?.name) || (session.persona && session.persona.name) || 'You';
    return (session.messages || []).filter((m) => m && m.role !== 'system').slice(-20).map((m) => {
      const t = msgText(m).trim();
      if (!t) return '';
      if (m.role === 'player') return `${player}: ${t}`;
      if (m.role === 'character' && m.charId && byId.get(m.charId)) return `${byId.get(m.charId).name}: ${t}`;
      return t;
    }).filter(Boolean).join('\n\n');
  }
  const chapter = s.startsWith('chapter:') ? chaptersOf(project).find((c) => c.id === s.slice(8)) : currentChapter(project);
  return chapter ? chapterText(chapter) : '';
}

/**
 * File-name slug: lower case, letters and digits joined by dashes, at most 60 characters.
 * @param {string} title
 * @returns {string}
 */
export function slugify(title) {
  const s = String(title || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '');
  return s || 'story';
}

const pad3 = (n) => String(n).padStart(3, '0');

/** CBZ entry name for page `index` (0-based): page-001.png. Sorts in reading order. */
export function pageEntryName(index) {
  return `page-${pad3(index + 1)}.png`;
}

/** Download name for one page: <story>-page-003.png. */
export function pagePngName(project, index) {
  return `${slugify(project && project.title)}-page-${pad3(index + 1)}.png`;
}

/** Download name for the book: <story>-manga.cbz. */
export function cbzName(project) {
  return `${slugify(project && project.title)}-manga.cbz`;
}

const xmlEscape = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

/**
 * ComicInfo.xml for a CBZ (title, page count, reading direction for manga readers).
 * @param {object} project
 * @param {number} pageCount
 * @param {boolean} rtl
 * @returns {string}
 */
export function comicInfoXml(project, pageCount, rtl) {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<ComicInfo xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    `  <Title>${xmlEscape((project && project.title) || 'Untitled story')}</Title>`,
    project && project.logline ? `  <Summary>${xmlEscape(project.logline)}</Summary>` : null,
    `  <PageCount>${Number(pageCount) || 0}</PageCount>`,
    `  <Manga>${rtl ? 'YesAndRightToLeft' : 'No'}</Manga>`,
    '</ComicInfo>',
    ''
  ].filter((l) => l !== null).join('\n');
}

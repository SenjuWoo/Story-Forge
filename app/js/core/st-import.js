// "Bring my SillyTavern" (SPEC 6.21): turn a SillyTavern folder (read through the launcher) or a
// pile of dropped files into Story Forge projects. Cards, world info and presets go through the
// existing importers (cards.js, cards-lore.js); chats go through core/chat-io.js when it is present.
// DOM-free; everything the app owns (assets, presets, projects) is reached through a `sink`, and every
// file is read through a `source`, one file at a time, so a cancel stops between files.
//
// Re-import is idempotent: every imported thing carries `sillytavern: { kind, file, hash }` (an
// entry, a session, a group) and a ledger records presets, so the same file with the same content
// is reported "already here" and never added twice. Nothing is ever written to the source.

import { parseCard, cardFromPng } from './cards.js';
import { importWorldInfo, importSTPreset } from './cards-lore.js';
import { extendedFromSillyTavern } from './samplers.js';
import { scriptsFrom } from './regex.js';
import { quickRepliesFromSillyTavern, mergeQuickReplies, quickRepliesFor, setQuickReplies } from './play-commands.js';
import { bytesToBase64, utf8Decode } from './cards-png.js';
import { newEntry, newProject, findEntryByName } from './schema.js';
import { deepClone, nowIso, uid } from './util.js';
import { ST_IMPORT, GROUP_DEFAULTS } from '../data/index.js';

/** Kinds read from a SillyTavern user folder, in import order (worlds before the cards that use them). */
export const ST_KINDS = ['worlds', 'User Avatars', 'characters', 'groups', 'chats', 'group chats', 'OpenAI Settings',
  'TextGen Settings', 'backgrounds', 'instruct', 'context', 'sysprompt', 'QuickReplies'];

const IMAGE_MIME = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };
const CHAT_IO = 'chat-io'; // non-literal on purpose: the module may not exist yet (feature-detected)

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));
const ext = (name) => (/\.([a-z0-9]+)$/i.exec(str(name)) || [])[1]?.toLowerCase() || '';
/** File name without its extension ("Mira Vale.png" -> "Mira Vale"). */
export const stem = (name) => str(name).replace(/\.[a-z0-9]+$/i, '');

/** Error with a short code: bad_source | not_found | aborted. */
export class StImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StImportError';
    this.code = code;
  }
}

/**
 * cyrb53: a fast 53-bit hash of bytes, as a base-36 string. Same bytes, same hash, in every browser.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function contentHash(bytes) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const textOf = (bytes) => utf8Decode(bytes).replace(/^﻿/, '');
const enc = (s) => encodeURIComponent(s);

/**
 * The part of a SillyTavern settings.json that is imported (same projection as the launcher's
 * `/api/st/file?rel=<user>/settings.json`): personas, their descriptions, the default persona, the
 * world info selections and the global regex scripts. Everything else (keys, API settings,
 * styles) is dropped here.
 * @param {object} data parsed settings.json
 * @returns {{ personas: object, persona_descriptions: object, default_persona: string|null, regex: object[], world_info: { globalSelect: string[], charLore: object[] } }}
 */
export function personasFromSettings(data) {
  const d = isObj(data) ? data : {};
  const power = isObj(d.power_user) ? d.power_user : {};
  const wis = isObj(d.world_info_settings) ? d.world_info_settings : {};
  const wi = isObj(wis.world_info) ? wis.world_info : {};
  const personas = {};
  for (const [k, v] of Object.entries(isObj(power.personas) ? power.personas : {})) {
    if (['string', 'number'].includes(typeof v)) personas[k] = String(v);
  }
  const descriptions = {};
  for (const [k, v] of Object.entries(isObj(power.persona_descriptions) ? power.persona_descriptions : {})) {
    if (!isObj(v)) continue;
    const item = {};
    for (const key of ['description', 'position', 'depth', 'role', 'lorebook', 'title']) {
      if (['string', 'number'].includes(typeof v[key])) item[key] = v[key];
    }
    descriptions[k] = item;
  }
  return {
    personas,
    persona_descriptions: descriptions,
    default_persona: typeof power.default_persona === 'string' ? power.default_persona : null,
    // 0.5.0: the global regex scripts (extension_settings.regex), each checked by scriptsFrom.
    regex: isObj(d.extension_settings) && Array.isArray(d.extension_settings.regex) ? scriptsFrom(d.extension_settings.regex) : [],
    world_info: {
      globalSelect: Array.isArray(wi.globalSelect) ? wi.globalSelect.filter((x) => typeof x === 'string') : [],
      charLore: (Array.isArray(wis.charLore) ? wis.charLore : [])
        .filter((x) => isObj(x) && typeof x.name === 'string')
        .map((x) => ({ name: x.name, extraBooks: (Array.isArray(x.extraBooks) ? x.extraBooks : []).filter((b) => typeof b === 'string') }))
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------------------------

function emptyKinds() {
  const kinds = {};
  for (const k of ST_KINDS) kinds[k] = [];
  return kinds;
}

/**
 * Normalise the launcher's `/api/st/scan` answer for one user folder into the scan shape both
 * sources share: `{ root, users, user, settings, kinds: { kind: [{ name, rel, size, folder? }] } }`.
 * @param {object} scan server answer
 * @param {string} [user] user folder (default: 'default-user' when present, else the first)
 */
export function normalizeScan(scan, user) {
  const users = (isObj(scan) && Array.isArray(scan.users) ? scan.users : []).filter((u) => isObj(u) && u.name);
  const pick = users.find((u) => u.name === user) || users.find((u) => u.name === 'default-user') || users[0];
  const kinds = emptyKinds();
  if (pick) {
    for (const k of ST_KINDS) {
      const info = isObj(pick.kinds) ? pick.kinds[k] : null;
      if (!isObj(info)) continue;
      if (Array.isArray(info.folders)) {
        for (const g of info.folders) {
          for (const f of Array.isArray(g.files) ? g.files : []) {
            kinds[k].push({ name: f.name, size: f.size || 0, folder: g.name, rel: `${pick.name}/${k}/${g.name}/${f.name}` });
          }
        }
      } else {
        for (const f of Array.isArray(info.files) ? info.files : []) kinds[k].push({ name: f.name, size: f.size || 0, rel: `${pick.name}/${k}/${f.name}` });
      }
    }
  }
  return {
    root: isObj(scan) ? str(scan.root) : '', users: users.map((u) => u.name), user: pick ? pick.name : '',
    settings: !!(pick && pick.settings), kinds
  };
}

/**
 * A source that reads through the launcher (read-only endpoints, one file per request).
 * @param {{ fetchImpl: Function, path: string, user?: string, base?: string }} opts
 * @returns {{ type: 'launcher', scan: Function, read: Function, personas: Function }}
 */
export function launcherSource({ fetchImpl, path, user, base = 'api' }) {
  const f = fetchImpl || ((...a) => fetch(...a));
  const get = async (url, signal) => {
    let res;
    try {
      res = await f(url, { signal, headers: { Accept: 'application/json' } });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new StImportError('bad_source', 'The launcher did not answer. Is StoryForge.cmd still running?');
    }
    if (!res.ok) {
      let msg = `the launcher answered ${res.status}`;
      try { const j = await res.json(); const m = j && ((j.error && j.error.message) || j.message); if (m) msg = String(m); } catch { /* not JSON */ }
      throw new StImportError(res.status === 404 ? 'not_found' : 'bad_source', msg);
    }
    return res;
  };
  return {
    type: 'launcher',
    async scan(signal) {
      const res = await get(`${base}/st/scan?path=${enc(path)}`, signal);
      return normalizeScan(await res.json(), user);
    },
    async read(item, signal) {
      const res = await get(`${base}/st/file?path=${enc(path)}&rel=${enc(item.rel)}`, signal);
      return new Uint8Array(await res.arrayBuffer());
    },
    async personas(scan, signal) {
      if (!scan.settings) return null;
      const res = await get(`${base}/st/file?path=${enc(path)}&rel=${enc(`${scan.user}/settings.json`)}`, signal);
      return fromProjection(await res.json());
    }
  };
}

/** The launcher sends the projection already; checked again through the same filter. */
function fromProjection(j) {
  const p = isObj(j) ? j : {};
  const wi = isObj(p.world_info) ? p.world_info : {};
  return personasFromSettings({
    power_user: { personas: p.personas, persona_descriptions: p.persona_descriptions, default_persona: p.default_persona },
    world_info_settings: { world_info: { globalSelect: wi.globalSelect }, charLore: wi.charLore }
  });
}

/**
 * Sort dropped files (File-like `{ name, size, webkitRelativePath?, text(), arrayBuffer() }`) into
 * the scan shape. A folder drop is sorted by its path; loose files by their extension, and a loose
 * .json by a look at its keys (one file read at a time).
 * @param {object[]} files
 * @returns {Promise<object>} scan shape with `files` (item -> File) kept internally
 */
export async function scanStFiles(files) {
  const kinds = emptyKinds();
  const byItem = new Map();
  let settingsFile = null;
  const list = Array.from(files || []).filter((f) => f && typeof f.arrayBuffer === 'function');
  for (const file of list) {
    const path = str(file.webkitRelativePath || file.relPath || file.name).replace(/\\/g, '/');
    const parts = path.split('/').filter(Boolean);
    const name = parts[parts.length - 1] || str(file.name);
    const e = ext(name);
    if (name === 'secrets.json') continue; // never read
    if (name === 'settings.json') {
      // A user's settings: loose, data/<user>/settings.json, or public/settings.json (older installs).
      if (parts.length === 1 || parts[parts.length - 3] === 'data' || parts[parts.length - 2] === 'public') settingsFile = settingsFile || file;
      continue;
    }
    let kind = null;
    let folder;
    // The known folder right above the file (chats/<character>/<file> keeps the character folder),
    // where SillyTavern keeps it: data/<user>/<kind>, public/<kind> (older installs), or a dropped
    // user folder or kind folder at the top of the path. A same-named folder deeper inside (in
    // node_modules, say) does not count.
    const placed = (i) => i <= 1 || parts[i - 2] === 'data' || parts[i - 1] === 'public';
    const n = parts.length;
    if (n >= 3 && parts[n - 3] === 'chats' && placed(n - 3)) { kind = 'chats'; folder = parts[n - 2]; }
    else if (n >= 2 && ST_KINDS.includes(parts[n - 2]) && parts[n - 2] !== 'chats' && placed(n - 2)) kind = parts[n - 2];
    else if (n >= 2 && parts[n - 2] === 'chats' && placed(n - 2)) { kind = 'chats'; folder = ''; }
    // Only loose files (no folder in their path) are sorted by extension or a look inside: a picked
    // whole SillyTavern folder also holds node_modules and the app's own files, never read here.
    if (!kind && parts.length <= 1) {
      if (e === 'jsonl') kind = 'chats';
      else if (e === 'png' || e === 'webp') kind = 'characters';
      else if (e === 'json') kind = await sniffJson(file);
    }
    if (!kind) continue;
    if (kind === 'chats' && !folder) folder = '';
    const item = { name, size: file.size || 0, rel: path, ...(kind === 'chats' ? { folder } : {}) };
    kinds[kind].push(item);
    byItem.set(item, file);
  }
  const scan = { root: '', users: [], user: '', settings: !!settingsFile, kinds };
  Object.defineProperty(scan, 'files', { value: { byItem, settingsFile }, enumerable: false });
  return scan;
}

async function sniffJson(file) {
  let j;
  try { j = JSON.parse(textOf(new Uint8Array(await file.arrayBuffer()))); } catch { return null; }
  if (!isObj(j)) return null;
  if (Array.isArray(j.prompts)) return 'OpenAI Settings';
  if (j.entries && !j.first_mes && !(j.data && j.data.first_mes)) return 'worlds';
  if (j.spec === 'lorebook_v3') return 'worlds';
  if (Array.isArray(j.members)) return 'groups';
  if (j.spec || j.first_mes || j.char_name || (j.data && (j.data.first_mes || j.data.name))) return 'characters';
  if ('rep_pen' in j || 'temp' in j || 'genamt' in j) return 'TextGen Settings';
  if ('input_sequence' in j || 'output_sequence' in j) return 'instruct';
  if ('story_string' in j) return 'context';
  return null;
}

/**
 * A source over dropped files, after scanStFiles.
 * @param {object} scan the result of scanStFiles
 */
export function filesSource(scan) {
  const store = scan && scan.files;
  if (!store) throw new StImportError('bad_source', 'scan the dropped files with scanStFiles first');
  return {
    type: 'files',
    async scan() { return scan; },
    async read(item) {
      const file = store.byItem.get(item);
      if (!file) throw new StImportError('not_found', 'that file was not dropped');
      return new Uint8Array(await file.arrayBuffer());
    },
    async personas() {
      if (!store.settingsFile) return null;
      try {
        return personasFromSettings(JSON.parse(textOf(new Uint8Array(await store.settingsFile.arrayBuffer()))));
      } catch {
        return null;
      }
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------------------------

/** What is ticked by default: everything except backgrounds (those become places only on request). */
export function defaultSelection() {
  return { characters: true, worlds: true, personas: true, groups: true, chats: true, presets: true, samplers: true, regex: true, quickReplies: true, backgrounds: false };
}

/** Counts per kind of a scan, for the "what" step: `{ kind: n }` plus `personas` when known. */
export function scanCounts(scan, personas) {
  const out = {};
  for (const k of ST_KINDS) out[k] = (scan.kinds[k] || []).length;
  if (personas) out.personas = Object.keys(personas.personas || {}).length;
  if (personas) out.regex = Array.isArray(personas.regex) ? personas.regex.length : 0;
  return out;
}

/** The ledger document (store collection 'settings', id ST_IMPORT.ledgerId), normalised. */
export function normalizeLedger(doc) {
  const d = isObj(doc) ? doc : {};
  return {
    id: ST_IMPORT.ledgerId,
    items: isObj(d.items) ? { ...d.items } : {},
    projects: { world: typeof d.projects?.world === 'string' ? d.projects.world : null, charsLibrary: typeof d.projects?.charsLibrary === 'string' ? d.projects.charsLibrary : null, chars: isObj(d.projects?.chars) ? { ...d.projects.chars } : {}, groups: isObj(d.projects?.groups) ? { ...d.projects.groups } : {} },
    updatedAt: str(d.updatedAt)
  };
}

/** The default way to load core/chat-io.js: a feature-detected dynamic import (null when absent). */
export async function loadChatIoModule() {
  try {
    return await import(new URL(`./${CHAT_IO}.js`, import.meta.url).href);
  } catch {
    return null;
  }
}

const aborted = (signal) => !!(signal && signal.aborted);

function dataUrl(bytes, name) {
  return `data:${IMAGE_MIME[ext(name)] || 'image/png'};base64,${bytesToBase64(bytes)}`;
}

function marked(project, kind, hash) {
  const same = (x) => x && x.sillytavern && x.sillytavern.kind === kind && x.sillytavern.hash === hash;
  if ((project.codex || []).some(same)) return true;
  if ((project.play?.sessions || []).some(same)) return true;
  return (project.ext?.sillytavern?.groups || []).some(same);
}

/**
 * Import a SillyTavern folder or dropped files.
 *
 * @param {object} opts
 * @param {object} opts.source launcherSource(...) or filesSource(...)
 * @param {object} [opts.scan] a scan from source.scan() (read again when missing)
 * @param {object} [opts.selection] defaultSelection() shape
 * @param {string} [opts.charactersTitle='Characters'] title of the characters library project
 * @param {object} opts.sink `{ saveAsset({ dataUrl, mime, provider, prompt }) -> id, savePreset(kind, draft) -> preset,
 *   hasPreset?(kind, id) -> bool, loadProject(id) -> project|null, saveProject(project, { isNew }) -> project }`
 * @param {object} [opts.ledger] the ledger document (normalizeLedger)
 * @param {object} [opts.defaults] app settings.defaults (ratingId, styleId, artStyleId) for new projects
 * @param {string} [opts.title] title of the world project
 * @param {Function} [opts.onProgress] ({ done, total, kind, file, status })
 * @param {AbortSignal} [opts.signal] cancel between files
 * @param {Function} [opts.loadChatIo] resolves core/chat-io.js or null (default: loadChatIoModule)
 * @returns {Promise<object>} report `{ shape: 'library', projects, counts, items, chatsNotImported, cancelled, ledger, regexScripts }`
 *
 * Layout (0.4.5): characters are never turned into stories. They land in one dedicated
 * characters library project (`ext.libraryKind = 'characters'`, hidden from the worlds list;
 * Home's Characters shelf reads its cast) together with the lorebooks bound to them and the
 * personas. Lorebooks, groups, chats and backgrounds go to the one world project, which gets
 * a copy of each character its groups and chats need. The old `shape` option is ignored.
 */
export async function runStImport(opts) {
  const { source, sink, signal, onProgress } = opts || {};
  if (!source || !sink) throw new StImportError('bad_source', 'runStImport needs a source and a sink');
  const shape = 'library';
  const sel = { ...defaultSelection(), ...(opts.selection || {}) };
  const ledger = normalizeLedger(opts.ledger);
  const defaults = isObj(opts.defaults) ? opts.defaults : {};
  const scan = opts.scan || (await source.scan(signal));
  const items = [];
  const counts = {};
  const report = { shape, projects: [], counts, items, chatsNotImported: 0, cancelled: false, ledger };
  const note = (kind, file, status, reason = '') => {
    items.push(reason ? { kind, file, status, reason } : { kind, file, status });
    const c = counts[kind] || (counts[kind] = { imported: 0, already: 0, failed: 0, skipped: 0, notYet: 0 });
    c[status === 'not-imported-yet' ? 'notYet' : status] += 1;
  };

  const K = scan.kinds;
  const want = {
    worlds: sel.worlds ? K.worlds : [], characters: sel.characters ? K.characters : [], groups: sel.groups ? K.groups : [],
    chats: sel.chats ? K.chats : [], 'group chats': sel.chats && sel.groups ? K['group chats'] : [],
    'OpenAI Settings': sel.presets ? K['OpenAI Settings'] : [], 'TextGen Settings': sel.samplers ? K['TextGen Settings'] : [],
    backgrounds: sel.backgrounds ? K.backgrounds : [], QuickReplies: sel.quickReplies ? (K.QuickReplies || []) : []
  };
  let personas = null;
  if (sel.personas || sel.worlds || sel.regex) {
    try { personas = await source.personas(scan, signal); } catch (err) { if (err && err.name === 'AbortError') throw err; personas = null; }
  }
  const personaList = sel.personas && personas ? Object.entries(personas.personas || {}) : [];
  // Global regex scripts go to the app settings; the caller merges them (by id) and saves.
  report.regexScripts = sel.regex && personas && Array.isArray(personas.regex) ? personas.regex : [];
  const total = Object.values(want).reduce((n, l) => n + l.length, 0) + personaList.length;
  let done = 0;
  const step = (kind, file, status) => { done += 1; if (onProgress) onProgress({ done, total, kind, file, status }); };

  let chatIo;
  const chatModule = async () => {
    if (chatIo === undefined) {
      const m = await (opts.loadChatIo || loadChatIoModule)();
      chatIo = m && typeof m.fromSillyTavernJsonl === 'function' ? m : null;
    }
    return chatIo;
  };

  // Reads one file; a failure is noted and returns null. Throws only on cancel.
  const read = async (kind, item) => {
    if (aborted(signal)) throw new StImportError('aborted', 'cancelled');
    try {
      return await source.read(item, signal);
    } catch (err) {
      if (aborted(signal) || (err && err.name === 'AbortError')) throw new StImportError('aborted', 'cancelled');
      note(kind, item.name, 'failed', err && err.message ? err.message : 'could not be read');
      step(kind, item.name, 'failed');
      return null;
    }
  };

  // ----- projects ------------------------------------------------------------------------------
  const opened = new Map(); // project id -> { project, isNew }
  const openProject = async (ledgerSlot, key, title, premise = '') => {
    const known = key === null ? ledger.projects[ledgerSlot] : ledger.projects[ledgerSlot][key];
    if (known && opened.has(known)) return opened.get(known).project;
    let project = null;
    if (known) {
      try { project = await sink.loadProject(known); } catch { project = null; }
    }
    const isNew = !project;
    if (!project) {
      project = newProject({
        title, premise,
        settings: { ratingId: defaults.ratingId, styleId: defaults.styleId, artStyleId: defaults.artStyleId }
      });
    }
    project.ext = isObj(project.ext) ? project.ext : {};
    project.ext.sillytavern = isObj(project.ext.sillytavern) ? project.ext.sillytavern : {};
    if (!Array.isArray(project.ext.sillytavern.groups)) project.ext.sillytavern.groups = [];
    opened.set(project.id, { project, isNew });
    if (key === null) ledger.projects[ledgerSlot] = project.id;
    else ledger.projects[ledgerSlot][key] = project.id;
    return project;
  };
  const worldTitle = str(opts.title).trim() || 'My SillyTavern';
  const worldProject = () => openProject('world', null, worldTitle, 'Everyone brought over from SillyTavern.');
  // The characters library (0.4.5): one hidden project holding every imported character as a
  // codex entry. Home hides it from "Your worlds" and shelves its cast as Characters; starting
  // a chat from a card copies the character into a real world (ui/home-start.js worldForPicks).
  const charsTitle = str(opts.charactersTitle).trim() || 'Characters';
  const libraryProject = async () => {
    const p = await openProject('charsLibrary', null, charsTitle, 'Everyone brought over from SillyTavern, as characters.');
    p.ext.libraryKind = 'characters';
    return p;
  };
  // A copy of a library character inside a world project (groups and chats play there), once.
  const ensureCopy = (project, ch) => {
    const found = (project.codex || []).find((x) => x.sillytavern && x.sillytavern.kind === 'characters' && x.sillytavern.hash === ch.hash);
    if (found) return found;
    const copy = deepClone(ch.entry);
    copy.id = uid('ent_');
    project.codex.push(copy);
    return copy;
  };

  try {
    // ----- 1. lorebooks (kept in memory until the cards that use them are placed) ---------------
    const books = new Map(); // stem -> { entries, hash, file, used }
    for (const item of want.worlds) {
      const bytes = await read('worlds', item);
      if (!bytes) continue;
      try {
        const entries = importWorldInfo(textOf(bytes));
        books.set(stem(item.name), { entries, hash: contentHash(bytes), file: item.name, used: false, added: 0 });
      } catch (err) {
        note('worlds', item.name, 'failed', err.message);
        step('worlds', item.name, 'failed');
      }
    }
    const globalBooks = new Set(personas ? personas.world_info.globalSelect : []);
    const extraBooks = new Map((personas ? personas.world_info.charLore : []).map((c) => [stem(c.name), c.extraBooks]));

    // Adds a lorebook to a project once (scope character + owner when it belongs to one).
    const placeBook = (project, bookStem, owner) => {
      const book = books.get(bookStem);
      if (!book) return 'missing';
      book.used = true;
      const kindKey = owner ? `worlds:${owner.name}` : 'worlds';
      if (marked(project, kindKey, book.hash)) return 'already';
      book.added += 1;
      for (const raw of book.entries) {
        const e = newEntry('lore', deepClone(raw));
        e.id = uid('ent_');
        if (owner) e.lore = { ...(e.lore || {}), scope: 'character', ownerId: owner.id };
        e.sillytavern = { kind: kindKey, file: book.file, hash: book.hash };
        project.codex.push(e);
      }
      return 'imported';
    };

    // ----- 2. personas (you): characters with isPlayer -------------------------------------------
    const avatarItems = new Map((K['User Avatars'] || []).map((it) => [it.name, it]));
    const personaEntries = []; // { entry, avatarBytes } built once, copied into each project
    for (const [avatar, name] of personaList) {
      if (aborted(signal)) throw new StImportError('aborted', 'cancelled');
      const desc = str(personas.persona_descriptions?.[avatar]?.description);
      const hash = contentHash(new TextEncoder().encode(JSON.stringify([avatar, name, desc])));
      let imageAssetId = null;
      const avItem = avatarItems.get(avatar);
      if (avItem) {
        let bytes = null;
        try { bytes = await source.read(avItem, signal); } catch (err) {
          if (aborted(signal) || (err && err.name === 'AbortError')) throw new StImportError('aborted', 'cancelled');
        }
        if (bytes) { // a persona without its picture still comes over
          const known = ledger.items[`avatar:${avatar}`];
          const h = contentHash(bytes);
          if (known && known.hash === h && known.assetId) imageAssetId = known.assetId;
          else {
            imageAssetId = await sink.saveAsset({ dataUrl: dataUrl(bytes, avatar), mime: IMAGE_MIME[ext(avatar)] || 'image/png', prompt: '', provider: 'sillytavern' });
            ledger.items[`avatar:${avatar}`] = { hash: h, assetId: imageAssetId, at: nowIso() };
          }
        }
      }
      personaEntries.push({
        file: avatar, hash, isDefault: personas.default_persona === avatar, added: 0,
        make: () => newEntry('character', {
          name: str(name).trim() || 'You', tags: [ST_IMPORT.personaTag], imageAssetId,
          fields: { isPlayer: true, appearance: desc }, sillytavern: { kind: 'personas', file: avatar, hash }
        })
      });
    }
    personaEntries.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    // Personas and the global lorebooks: personas ride in the world and in the characters
    // library (chat pickers); global books belong to the world project only.
    const placePersonas = (project) => {
      if (!sel.personas) return;
      for (const p of personaEntries) {
        if (marked(project, 'personas', p.hash)) continue;
        project.codex.push(p.make());
        p.added += 1;
      }
    };
    const placeGlobalBooks = (project) => {
      for (const b of globalBooks) placeBook(project, b, null);
    };
    const placeShared = (project) => { placePersonas(project); placeGlobalBooks(project); };

    // ----- 3. characters -------------------------------------------------------------------------
    const chars = new Map(); // stem -> { parsed, hash, file, imageAssetId, projectIds: Set }
    const charProject = new Map(); // stem -> project the character lives in
    for (const item of want.characters) {
      const bytes = await read('characters', item);
      if (!bytes) continue;
      const hash = contentHash(bytes);
      let parsed;
      try {
        const e = ext(item.name);
        if (e === 'png' || e === 'webp') {
          const card = cardFromPng(bytes);
          if (!card) throw new Error('this picture carries no character card');
          parsed = parseCard(card);
        } else {
          parsed = parseCard(textOf(bytes));
        }
      } catch (err) {
        note('characters', item.name, 'failed', err.message);
        step('characters', item.name, 'failed');
        continue;
      }
      const s = stem(item.name);
      const project = await libraryProject();
      charProject.set(s, project);
      const existing = (project.codex || []).find((x) => x.sillytavern && x.sillytavern.kind === 'characters' && x.sillytavern.hash === hash);
      if (existing) {
        chars.set(s, { entry: existing, hash, file: item.name });
        note('characters', item.name, 'already');
        step('characters', item.name, 'already');
        continue;
      }
      const sameName = findEntryByName(project, parsed.character.name);
      const c = parsed.character;
      c.sillytavern = { kind: 'characters', file: item.name, hash };
      if (ext(item.name) === 'png' || ext(item.name) === 'webp') {
        c.imageAssetId = await sink.saveAsset({ dataUrl: dataUrl(bytes, item.name), mime: IMAGE_MIME[ext(item.name)], prompt: '', provider: 'card' });
        if (!project.coverAssetId) project.coverAssetId = c.imageAssetId;
      }
      project.codex.push(c);
      for (const l of parsed.lore) {
        l.sillytavern = { kind: `book:${c.name}`, file: item.name, hash };
        project.codex.push(l);
      }
      chars.set(s, { entry: c, hash, file: item.name });
      note('characters', item.name, 'imported', sameName ? 'changed since the last import; the earlier copy stays' : '');
      step('characters', item.name, 'imported');
    }

    // Linked lorebooks: the card's own world (extensions.world) plus the extra books of settings.json.
    for (const [s, ch] of chars) {
      const project = charProject.get(s);
      const linked = new Set();
      const own = ch.entry.fields?.ext?.extensions?.world;
      if (typeof own === 'string' && own) linked.add(own);
      for (const b of extraBooks.get(s) || []) linked.add(b);
      for (const b of linked) {
        if (globalBooks.has(b)) continue;
        if (books.has(b)) placeBook(project, b, ch.entry);
      }
    }
    // Shared things: personas also ride in the characters library; lorebooks no character links
    // go to the world project, which is only built when something needs it.
    const needsWorld = books.size > 0 || personaEntries.length > 0 || want.groups.length > 0
      || want.chats.length > 0 || want['group chats'].length > 0 || want.backgrounds.length > 0;
    if (chars.size) placePersonas(await libraryProject());
    if (needsWorld) {
      const world = await worldProject();
      placeShared(world);
      for (const [b, book] of books) if (!book.used) placeBook(world, b, null);
    }

    // ----- 4. groups (their projects get the shared things too) ------------------------------------
    const groupOf = new Map(); // chat id -> { project, group }
    for (const item of want.groups) {
      const bytes = await read('groups', item);
      if (!bytes) continue;
      const hash = contentHash(bytes);
      let g;
      try {
        g = JSON.parse(textOf(bytes));
        if (!isObj(g) || !Array.isArray(g.members)) throw new Error('not a SillyTavern group');
      } catch (err) {
        note('groups', item.name, 'failed', err.message);
        step('groups', item.name, 'failed');
        continue;
      }
      const name = str(g.name).trim() || stem(item.name);
      const project = await worldProject();
      const memberIds = [];
      const muted = [];
      let missing = 0;
      const disabled = new Set((Array.isArray(g.disabled_members) ? g.disabled_members : []).map(stem));
      for (const m of g.members) {
        const ch = chars.get(stem(m));
        if (!ch) { missing += 1; continue; }
        const entry = ensureCopy(project, ch); // the group's playable copy in the world project
        memberIds.push(entry.id);
        if (disabled.has(stem(m))) muted.push(entry.id);
      }
      placeShared(project);
      const record = {
        id: str(g.id) || stem(item.name), name, memberIds,
        order: ST_IMPORT.groupOrder[Number(g.activation_strategy)] || 'natural',
        selfReply: !!g.allow_self_responses,
        muted,
        chats: (Array.isArray(g.chats) ? g.chats : [g.chat_id]).filter(Boolean).map(String),
        sillytavern: { kind: 'groups', file: item.name, hash }
      };
      for (const id of record.chats) groupOf.set(id, { project, group: record });
      if (marked(project, 'groups', hash)) {
        const prev = project.ext.sillytavern.groups.find((x) => x.sillytavern && x.sillytavern.hash === hash);
        if (prev) for (const id of prev.chats || []) groupOf.set(id, { project, group: prev });
        note('groups', item.name, 'already');
        step('groups', item.name, 'already');
        continue;
      }
      project.ext.sillytavern.groups.push(record);
      note('groups', item.name, 'imported', missing ? `${missing} member(s) were not among the characters brought over` : '');
      step('groups', item.name, 'imported');
    }

    // Lorebooks and personas are reported once every project has them.
    for (const book of books.values()) {
      const status = book.added ? 'imported' : 'already';
      note('worlds', book.file, status);
      step('worlds', book.file, status);
    }
    for (const p of personaEntries) {
      const status = p.added ? 'imported' : 'already';
      note('personas', p.file, status);
      step('personas', p.file, status);
    }

    // ----- 5. chats ------------------------------------------------------------------------------
    const importChat = async (kind, item, project, group) => {
      const io = await chatModule();
      if (!io) {
        report.chatsNotImported += 1;
        note(kind, item.name, 'not-imported-yet', 'chat import is not in this version yet');
        step(kind, item.name, 'not-imported-yet');
        return;
      }
      const bytes = await read(kind, item);
      if (!bytes) return;
      const hash = contentHash(bytes);
      if (marked(project, kind, hash)) {
        note(kind, item.name, 'already');
        step(kind, item.name, 'already');
        return;
      }
      try {
        const out = io.fromSillyTavernJsonl(project, textOf(bytes), group ? { title: group.name } : {});
        const session = out.session;
        session.sillytavern = { kind, file: item.name, hash };
        if (group) {
          for (const id of group.memberIds) if (!session.castIds.includes(id)) session.castIds.push(id);
          session.group = { ...deepClone(GROUP_DEFAULTS), order: group.order, selfReply: group.selfReply, muted: [...group.muted] };
        }
        project.play.sessions.push(session);
        if (!project.play.activeSessionId) project.play.activeSessionId = session.id;
        note(kind, item.name, 'imported', out.unknownNames && out.unknownNames.length ? `${out.unknownNames.length} speaker(s) are not in the codex` : '');
        step(kind, item.name, 'imported');
      } catch (err) {
        note(kind, item.name, 'failed', err.message);
        step(kind, item.name, 'failed');
      }
    };
    for (const item of want.chats) {
      const s = str(item.folder);
      // Chats play in the world project, with a copy of their character in its cast.
      const project = await worldProject();
      const ch = s ? chars.get(s) : null;
      if (s && !ch) {
        note('chats', item.name, 'skipped', 'its character was not brought over');
        step('chats', item.name, 'skipped');
        continue;
      }
      if (ch) ensureCopy(project, ch);
      await importChat('chats', item, project, null);
    }
    for (const item of want['group chats']) {
      const link = groupOf.get(stem(item.name));
      if (!link) {
        note('group chats', item.name, 'skipped', 'its group was not brought over');
        step('group chats', item.name, 'skipped');
        continue;
      }
      await importChat('group chats', item, link.project, link.group);
    }

    // ----- 6. backgrounds -> places ----------------------------------------------------------------
    for (const item of want.backgrounds) {
      if (!IMAGE_MIME[ext(item.name)]) {
        note('backgrounds', item.name, 'skipped', 'only pictures become places');
        step('backgrounds', item.name, 'skipped');
        continue;
      }
      const bytes = await read('backgrounds', item);
      if (!bytes) continue;
      const hash = contentHash(bytes);
      const targets = [await worldProject()];
      let assetId = null;
      let added = 0;
      for (const project of targets) {
        if (marked(project, 'backgrounds', hash)) continue;
        if (!assetId) assetId = await sink.saveAsset({ dataUrl: dataUrl(bytes, item.name), mime: IMAGE_MIME[ext(item.name)], prompt: '', provider: 'sillytavern' });
        const place = newEntry('location', { name: stem(item.name), imageAssetId: assetId, sillytavern: { kind: 'backgrounds', file: item.name, hash } });
        project.codex.push(place);
        project.gallery.push({ id: uid('gal_'), assetId, caption: place.name, prompt: '', link: { type: 'location', id: place.id }, createdAt: nowIso() });
        added += 1;
      }
      const status = added ? 'imported' : targets.length ? 'already' : 'skipped';
      note('backgrounds', item.name, status, targets.length ? '' : 'no project to put it in');
      step('backgrounds', item.name, status);
    }

    // ----- 7. presets (not tied to a project) --------------------------------------------------------
    const presetOnce = async (kind, item, build) => {
      const bytes = await read(kind, item);
      if (!bytes) return;
      const hash = contentHash(bytes);
      const key = `${kind}:${item.name}`;
      const known = ledger.items[key];
      const stillThere = known && Array.isArray(known.ids) && (!sink.hasPreset || known.ids.every(([k, id]) => sink.hasPreset(k, id)));
      if (known && known.hash === hash && stillThere) {
        note(kind, item.name, 'already');
        step(kind, item.name, 'already');
        return;
      }
      try {
        const ids = await build(textOf(bytes));
        ledger.items[key] = { hash, ids, at: nowIso() };
        note(kind, item.name, ids.length ? 'imported' : 'skipped', ids.length ? '' : 'nothing in it Story Forge uses');
        step(kind, item.name, ids.length ? 'imported' : 'skipped');
      } catch (err) {
        note(kind, item.name, 'failed', err.message);
        step(kind, item.name, 'failed');
      }
    };
    for (const item of want['OpenAI Settings']) {
      await presetOnce('OpenAI Settings', item, async (text) => {
        const json = JSON.parse(text);
        if (!json.name && !json.preset_name) json.name = stem(item.name);
        const r = importSTPreset(json);
        const ids = [];
        const stack = await sink.savePreset('stack', r.stack);
        ids.push(['stack', stack.id]);
        if (Object.keys(r.sampler || {}).length) {
          const sampler = await sink.savePreset('sampler', { id: uid('sampler-'), name: `${r.stack.name} sampler`, summary: 'Imported from a SillyTavern preset.', params: { ...r.sampler } });
          ids.push(['sampler', sampler.id]);
        }
        return ids;
      });
    }
    for (const item of want['TextGen Settings']) {
      await presetOnce('TextGen Settings', item, async (text) => {
        const json = JSON.parse(text);
        if (!isObj(json)) throw new Error('not a SillyTavern sampler file');
        const params = {};
        for (const [from, to] of Object.entries(ST_IMPORT.textgenSampler)) {
          const v = json[from];
          if (typeof v === 'number' && Number.isFinite(v) && params[to] === undefined) params[to] = v;
        }
        Object.assign(params, extendedFromSillyTavern(json)); // 0.5.0: DRY, XTC, mirostat, ... kept
        if (!Object.keys(params).length) return [];
        const sampler = await sink.savePreset('sampler', { id: uid('sampler-'), name: stem(item.name), summary: 'Imported from SillyTavern (text completion settings).', params });
        return [['sampler', sampler.id]];
      });
    }
    // ----- Quick Reply sets (0.5.0): into the world's chat quick replies ----------------------
    // Entries that are SillyTavern scripts Story Forge cannot run are left out and named; the
    // same label and text never comes in twice, so importing again adds nothing.
    for (const item of want.QuickReplies) {
      const bytes = await read('QuickReplies', item);
      if (!bytes) continue;
      try {
        const set = quickRepliesFromSillyTavern(JSON.parse(textOf(bytes)));
        if (!set.items.length) {
          const why = set.skipped.length ? `nothing Story Forge can run (${set.skipped.length} left out)` : 'no quick replies in it';
          note('QuickReplies', item.name, 'skipped', why);
          step('QuickReplies', item.name, 'skipped');
          continue;
        }
        // SillyTavern's sets apply to every chat: the world's chats and the ones started from the
        // Characters shelf (they play inside the library project).
        const targets = [await worldProject()];
        if (chars.size) targets.push(await libraryProject());
        let added = 0;
        for (const project of targets) {
          const merged = mergeQuickReplies(quickRepliesFor(project, { mode: 'chat' }), set.items);
          setQuickReplies(project, 'chat', merged.list);
          added = Math.max(added, merged.added);
        }
        const left = set.skipped.length ? `; left out: ${set.skipped.map((x) => `${x.label} (${x.reason})`).join(', ')}` : '';
        const status = added ? 'imported' : 'already';
        note('QuickReplies', item.name, status, `${added} added to the chat quick replies${left}`);
        step('QuickReplies', item.name, status);
      } catch (err) {
        note('QuickReplies', item.name, 'failed', err && err.message ? err.message : 'not a Quick Reply set');
        step('QuickReplies', item.name, 'failed');
      }
    }
  } catch (err) {
    if (!(err instanceof StImportError && err.code === 'aborted')) throw err;
    report.cancelled = true;
  }

  // Kinds with no Story Forge counterpart: listed with the reason, never read.
  for (const [kind, reason] of Object.entries(ST_IMPORT.notNeeded)) {
    for (const item of K[kind] || []) note(kind, item.name, 'skipped', reason);
  }

  // Save what was built (also after a cancel, so a second run picks up where this one stopped).
  for (const { project, isNew } of opened.values()) {
    const saved = await sink.saveProject(project, { isNew });
    const p = saved || project;
    report.projects.push({ id: p.id, title: p.title, isNew, libraryKind: (p.ext && p.ext.libraryKind) || null });
  }
  ledger.updatedAt = nowIso();
  return report;
}

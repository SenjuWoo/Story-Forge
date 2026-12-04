// Play view: the chats panel. Chats grouped by who is in them (pinned first, branches under their
// parent), search across every chat, and the per-chat actions: rename, pin, duplicate, export
// (SillyTavern JSONL, text, Markdown), import a SillyTavern chat file, delete. SPEC 6.20.

import { h, TextInput, IconButton, Menu, confirmDialog, promptDialog, toast, downloadBlob, pickFile, readFileAsText } from './kit.js';
import {
  chatsByMember, searchChats, duplicateSession, removeSession, jumpToCheckpoint, removeCheckpoint
} from '../core/play.js';
import { toSillyTavernJsonl, importChatFile, chatToText, chatToMarkdown, chatFileName } from '../core/chat-io.js';
import { lastLine } from './play-logic.js';
import { relativeTime } from './views/home.js';

/**
 * Save a chat as a file: 'jsonl' (SillyTavern chat file), 'txt' or 'md'.
 * @param {object} project
 * @param {object} session
 * @param {'jsonl'|'txt'|'md'} kind
 */
export function exportChat(project, session, kind) {
  const text = kind === 'jsonl' ? toSillyTavernJsonl(project, session) : kind === 'md' ? chatToMarkdown(project, session) : chatToText(project, session);
  const type = kind === 'jsonl' ? 'application/jsonl' : kind === 'md' ? 'text/markdown' : 'text/plain';
  return downloadBlob(chatFileName(session, kind), new Blob([text], { type }));
}

/**
 * Pick a SillyTavern chat file (.jsonl) and add it as a chat. Names that match codex characters
 * become members. Resolves the new session or null.
 * @param {object} app
 * @param {object} project
 * @returns {Promise<object|null>}
 */
export async function importChat(app, project) {
  const [file] = await pickFile({ accept: '.jsonl,application/jsonl,application/json,text/plain' });
  if (!file) return null;
  try {
    const text = await readFileAsText(file);
    const { session, members, unknownNames } = importChatFile(project, text, { title: file.name.replace(/\.jsonl?$/i, '') });
    app.saveProject();
    const who = members.length ? `with ${members.join(', ')}` : 'with nobody from the Codex';
    toast(`Chat imported ${who}${unknownNames.length ? `. Not in the Codex: ${unknownNames.join(', ')} (kept as names)` : ''}.`, { tone: 'ok', ms: 5200 });
    return session;
  } catch (err) {
    toast(err && err.message ? `That file could not be read: ${err.message}` : 'That file could not be read as a chat.', { tone: 'warn' });
    return null;
  }
}

/**
 * The chats panel body.
 * @param {object} app
 * @param {object} project
 * @param {{ listRev: { get(): number }, activeId: { get(): string|null }, query: { get(): string, set(v: string): void },
 *   onPick: (id: string, msgId?: string|null) => void, onChange: () => void, extraMenu?: (s: object) => object[] }} opts
 * @returns {HTMLElement}
 */
export function chatList(app, project, { listRev, activeId, query, onPick, onChange, extraMenu }) {
  const changed = () => { app.saveProject(); onChange(); };

  async function rename(s) {
    const t = await promptDialog({ title: 'Rename chat', label: 'Title', value: s.title || '' });
    if (t === null) return;
    s.title = t.trim() || s.title;
    changed();
  }

  async function remove(s) {
    const kids = project.play.sessions.filter((x) => x.parentId === s.id).length;
    const ok = await confirmDialog({
      title: `Delete “${s.title || 'this chat'}”?`,
      body: `${s.messages.length} messages will be gone. This cannot be undone.${kids ? ` Its ${kids} ${kids === 1 ? 'branch stays' : 'branches stay'} as chats of their own.` : ''}`,
      confirmLabel: 'Delete', danger: true
    });
    if (!ok) return;
    const wasActive = activeId.get() === s.id;
    removeSession(project, s);
    changed();
    if (wasActive) onPick(project.play.activeSessionId, null);
  }

  const menu = (s) => (e) => {
    const cps = (s.checkpoints || []).filter((c) => !c.gone);
    Menu(e.currentTarget, [
      { label: 'Rename', icon: 'edit', onClick: () => rename(s) },
      { label: s.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', onClick: () => { if (s.pinned) delete s.pinned; else s.pinned = true; changed(); } },
      { label: 'Duplicate', icon: 'copy', onClick: () => { const c = duplicateSession(project, s); changed(); onPick(c.id, null); } },
      ...cps.map((c) => ({ label: `Back to “${c.name}”`, icon: 'bookmark', hint: 'as a branch', onClick: () => { const b = jumpToCheckpoint(project, s, c.id); changed(); onPick(b.id, null); } })),
      cps.length ? { label: 'Forget the checkpoints', icon: 'x', onClick: () => { for (const c of cps) removeCheckpoint(s, c.id); changed(); } } : null,
      { divider: true },
      { label: 'Save as a SillyTavern chat (.jsonl)', icon: 'download', onClick: () => exportChat(project, s, 'jsonl') },
      { label: 'Save as text', icon: 'download', onClick: () => exportChat(project, s, 'txt') },
      { label: 'Save as Markdown', icon: 'download', onClick: () => exportChat(project, s, 'md') },
      ...(extraMenu ? extraMenu(s) : []),
      { divider: true },
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => remove(s) }
    ].filter(Boolean), { align: 'end', label: 'Chat actions' });
  };

  const row = (s, depth, snippet = '', msgId = null) => h('div', { class: ['play-session', { 'is-active': s.id === activeId.get(), 'is-branch': depth > 0 }], style: depth ? { '--depth': String(Math.min(depth, 4)) } : null },
    h('button', { type: 'button', class: 'play-session-hit', 'aria-current': s.id === activeId.get() ? 'true' : null, onClick: () => onPick(s.id, msgId) },
      h('span.play-session-title', null,
        h('span', null, s.pinned ? '• ' : '', depth ? '↳ ' : '', s.title || 'Untitled chat'),
        h('span.play-session-mode', null, s.mode === 'chat' ? ((s.castIds || []).length > 1 ? 'Group' : 'Chat') : 'Adventure')),
      h('span.play-session-last', null, snippet || lastLine(project, s) || 'Not started'),
      h('span.play-session-time', null, relativeTime(s.updatedAt), (s.checkpoints || []).some((c) => !c.gone) ? ` · ${(s.checkpoints || []).filter((c) => !c.gone).length} checkpoints` : '')),
    IconButton({ icon: 'more', title: 'Chat actions', size: 'sm', tipPos: 'left', class: 'play-session-more', onClick: menu(s) }));

  const search = TextInput({
    value: query, placeholder: 'Search every chat', size: 'sm', class: 'play-chat-search', ariaLabel: 'Search every chat', type: 'search'
  });

  const body = h('div.play-sessions-list', null, () => {
    listRev.get();
    activeId.get();
    const q = query.get().trim();
    if (q) {
      const hits = searchChats(project, q, { max: 40 });
      if (!hits.length) return h('p.play-sessions-none', null, 'Nothing found in any chat.');
      return hits.map((x) => row(x.session, 0, x.snippet, x.msgId));
    }
    const groups = chatsByMember(project);
    if (!groups.length) return h('p.play-sessions-none', null, 'No chats yet.');
    return groups.map((g) => h('div.play-chat-group', null,
      h('div.play-chat-group-head', null, g.label),
      g.sessions.map((x) => row(x.session, x.depth))));
  });

  return h('div.play-chats', null, search, body);
}

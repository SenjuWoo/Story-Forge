// Play view: who is in a chat. The member bar (tap a face and that one speaks now, drag to change
// the order, right-click for more) and the chat settings drawer: who speaks next, auto-play,
// talkativeness and mute per member, what each reply sees, the group's own opening, and the
// switches that make the chat feel alive (layout, follow the place, pictures, read aloud). SPEC 6.20.

import { h, Drawer, Menu, Field, Segmented, Toggle, Slider, Select, TextArea, IconButton, Button, toast } from './kit.js';
import { entriesOfType, getEntry } from '../core/schema.js';
import {
  groupOf, setGroup, groupMembers, muteMember, addMember, removeMember, liveOf, setLive, NARRATOR_ID, NARRATOR_NAME
} from '../core/play.js';
import { TURN_ORDERS } from '../data/index.js';
import { formatRoute } from './router.js';
import { speakerPortrait } from './play-portrait.js';
import { RegexScripts } from './regex-editor.js';
import { characterScripts, setCharacterScripts, characterAllowed, setCharacterAllowed } from '../core/regex.js';
import { regexMacros } from '../core/prompt.js';

const move = (list, from, to) => {
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
  return out;
};

/**
 * The member bar of a chat (in the scene bar).
 * @param {object} app
 * @param {{ project: object, session: object, busy: { get(): boolean }, onSpeak: (id: string) => void, onSettings: () => void,
 *   onAdd: (e: Event) => void, onChange: () => void }} opts
 * @returns {HTMLElement}
 */
export function memberBar(app, { project, session, busy, onSpeak, onSettings, onAdd, onChange }) {
  const s = session;
  const g = groupOf(s);
  const members = groupMembers(project, s);
  let dragId = null;

  const menuFor = (m) => (e) => {
    e.preventDefault();
    const at = e.currentTarget || { x: e.clientX, y: e.clientY };
    const i = s.castIds.indexOf(m.id);
    Menu(at, [
      { label: `${m.name.split(' ')[0]} speaks now`, icon: 'message', disabled: busy.get(), onClick: () => onSpeak(m.id) },
      { label: m.muted ? 'Unmute (answers by themselves again)' : 'Mute (only when you tap them)', icon: m.muted ? 'volume' : 'volume-off', onClick: () => { muteMember(s, m.id, !m.muted); onChange(); } },
      m.narrator ? null : { label: 'Move left', icon: 'arrow-left', disabled: i <= 0, onClick: () => { s.castIds = move(s.castIds, i, i - 1); onChange(); } },
      m.narrator ? null : { label: 'Move right', icon: 'arrow-right', disabled: i < 0 || i >= s.castIds.length - 1, onClick: () => { s.castIds = move(s.castIds, i, i + 1); onChange(); } },
      { label: 'Talkativeness and more', icon: 'sliders', onClick: onSettings },
      m.narrator ? null : { label: 'Open in the Codex', icon: 'book', onClick: () => app.navigate(formatRoute('codex', project.id, { rest: [m.id] })) },
      { divider: true },
      m.narrator
        ? { label: 'The narrator leaves', icon: 'x', onClick: () => { setGroup(s, { narrator: false }); onChange(); } }
        : { label: 'Leaves the chat', icon: 'x', danger: true, onClick: () => { removeMember(s, m.id); onChange(); } }
    ], { label: m.name });
  };

  const item = (m) => {
    const face = speakerPortrait(app, m.entry, { name: m.name, size: 'md' });
    const b = h('button', {
      type: 'button', class: ['play-member', m.muted && 'is-muted'], draggable: m.narrator ? null : 'true',
      dataset: { member: m.id },
      'aria-label': `${m.name}${m.muted ? ' (muted)' : ''}: speaks now`,
      title: `${m.name}${m.muted ? ' (muted)' : ''}: tap to make them speak, right-click for more`,
      disabled: () => busy.get(),
      onClick: () => onSpeak(m.id),
      onContextmenu: menuFor(m),
      onDragstart: (e) => { dragId = m.id; e.dataTransfer?.setData('text/plain', m.id); },
      onDragover: (e) => { if (dragId && dragId !== m.id && !m.narrator) e.preventDefault(); },
      onDrop: (e) => {
        e.preventDefault();
        if (!dragId || dragId === m.id || m.narrator) return;
        const from = s.castIds.indexOf(dragId);
        const to = s.castIds.indexOf(m.id);
        if (from < 0 || to < 0) return;
        s.castIds = move(s.castIds, from, to);
        dragId = null;
        onChange();
      }
    }, face.el, h('span.play-member-name', null, m.name.split(' ')[0]), m.muted ? h('span.play-member-muted', { 'aria-hidden': 'true' }, 'muted') : null);
    return b;
  };

  const order = TURN_ORDERS.find((o) => o.id === g.order) || TURN_ORDERS[0];
  return h('div.play-members', { role: 'list', 'aria-label': 'Who is in this chat' },
    members.map((m) => h('div.play-member-wrap', { role: 'listitem' }, item(m))),
    IconButton({ icon: 'plus', title: 'Add someone to the chat', size: 'sm', class: 'play-member-add', onClick: onAdd }),
    members.length > 1 ? h('button', { type: 'button', class: 'play-order-chip', title: order.hint, onClick: onSettings }, order.label) : null);
}

/**
 * The "add someone" menu: codex characters not in the chat; in a chat the newcomer may say hello.
 * @param {HTMLElement} anchor
 * @param {object} project
 * @param {object} session
 * @param {(msg: object|null) => void} onAdded
 */
export function addMemberMenu(anchor, project, session, onAdded) {
  const others = entriesOfType(project, 'character').filter((c) => !session.castIds.includes(c.id) && c.id !== session.playerId);
  if (!others.length) { toast('Everyone is already here. Add characters in the Codex.', { tone: 'info' }); return; }
  const chat = session.mode === 'chat';
  Menu(anchor, others.flatMap((c) => [
    { label: chat ? `${c.name} joins and says hello` : c.name, icon: 'user', onClick: () => onAdded(addMember(project, session, c.id, { greet: chat })) },
    chat ? { label: `${c.name} joins quietly`, icon: 'user', hint: 'no greeting', onClick: () => onAdded(addMember(project, session, c.id, { greet: false })) } : null
  ]).filter(Boolean), { label: chat ? 'Add to the chat' : 'Add to the scene' });
}

/**
 * Chat settings: turns, members, what a reply sees, the opening, and how alive it feels.
 * @param {object} app
 * @param {object} project
 * @param {object} session
 * @param {{ onChange: () => void }} opts
 * @returns {{ close(): void }}
 */
export function chatSettingsDrawer(app, project, session, { onChange }) {
  const s = session;
  const changed = () => { s.updatedAt = new Date().toISOString(); app.saveProject(); onChange(); };
  const g = groupOf(s);
  const l = liveOf(s);
  const chat = s.mode === 'chat';
  const orderHint = h('p.play-set-hint', null, (TURN_ORDERS.find((o) => o.id === g.order) || TURN_ORDERS[0]).hint);

  const memberRows = h('div.play-set-members');
  const paintMembers = () => {
    memberRows.replaceChildren(...groupMembers(project, s).map((m, i, all) => h('div.play-set-member', null,
      speakerPortrait(app, m.entry, { name: m.name, size: 'sm' }).el,
      h('span.play-set-member-name', null, m.name),
      Slider({
        value: m.talk, min: 0, max: 100, step: 5, ariaLabel: `${m.name}: talkativeness`, class: 'play-set-talk',
        format: (v) => `${v}%`,
        onCommit: (v) => { setGroup(s, { talk: { ...groupOf(s).talk, [m.id]: v } }); changed(); }
      }),
      Toggle({ checked: !m.muted, label: 'answers', onChange: (on) => { muteMember(s, m.id, !on); changed(); } }),
      m.narrator ? h('span') : IconButton({ icon: 'arrow-up', title: 'Earlier in the list', size: 'sm', disabled: i === 0, onClick: () => { const at = s.castIds.indexOf(m.id); s.castIds = move(s.castIds, at, at - 1); changed(); paintMembers(); } }),
      m.narrator ? h('span') : IconButton({ icon: 'x', title: `${m.name} leaves the chat`, size: 'sm', variant: 'danger', onClick: () => { removeMember(s, m.id); changed(); paintMembers(); } })
    )), all0(project, s));
  };
  const all0 = (p, sess) => {
    const others = entriesOfType(p, 'character').filter((c) => !sess.castIds.includes(c.id) && c.id !== sess.playerId);
    if (!others.length) return h('p.play-set-hint', null, 'Everyone in the Codex is here.');
    let pick = others[0].id;
    let greet = chat;
    return h('div.play-set-add', null,
      Select({ value: pick, ariaLabel: 'Add someone', size: 'sm', options: others.map((c) => ({ value: c.id, label: c.name })), onChange: (v) => { pick = v; } }),
      chat ? Toggle({ checked: greet, label: 'says hello', onChange: (v) => { greet = v; } }) : null,
      Button({ label: 'Add', icon: 'plus', size: 'sm', onClick: () => { addMember(p, sess, pick, { greet }); changed(); paintMembers(); } }));
  };
  paintMembers();

  const body = h('div.play-set', null,
    h('section.play-set-sec', null,
      h('h3', null, 'Who speaks next'),
      Segmented({
        value: g.order, ariaLabel: 'Turn order', size: 'sm', class: 'play-set-order',
        options: TURN_ORDERS.map((o) => ({ value: o.id, label: o.label, title: o.hint })),
        onChange: (v) => { setGroup(s, { order: v }); orderHint.textContent = (TURN_ORDERS.find((o) => o.id === v) || {}).hint || ''; changed(); }
      }),
      orderHint,
      Field({ label: 'Same one twice in a row', hint: 'A member may answer their own message (SillyTavern: allow self responses).', inline: true },
        Toggle({ checked: g.selfReply, onChange: (v) => { setGroup(s, { selfReply: v }); changed(); } })),
      Field({ label: 'Keep talking without me', hint: 'After a reply the next member answers by themselves, until the cap (SillyTavern: auto-mode).', inline: true },
        Toggle({ checked: g.autoPlay, class: 'play-set-auto', onChange: (v) => { setGroup(s, { autoPlay: v }); changed(); } })),
      Field({ label: 'Pause between replies' }, Slider({ value: g.autoDelay, min: 0, max: 30, step: 1, format: (v) => `${v} s`, ariaLabel: 'Pause between replies', onCommit: (v) => { setGroup(s, { autoDelay: v }); changed(); } })),
      Field({ label: 'Replies before it waits for you' }, Slider({ value: g.autoCap, min: 1, max: 12, step: 1, ariaLabel: 'Replies before it waits for you', onCommit: (v) => { setGroup(s, { autoCap: v }); changed(); } }))),
    h('section.play-set-sec', null,
      h('h3', null, 'Members'),
      h('p.play-set-hint', null, 'Talkativeness: how often someone speaks up when nobody is addressed. Muted members only answer when you tap their face.'),
      memberRows),
    h('section.play-set-sec', null,
      h('h3', null, 'What each reply sees'),
      Segmented({
        value: g.sheets, ariaLabel: 'Character sheets', size: 'sm',
        options: [
          { value: 'all', label: "Everyone's sheet", title: 'Every member\'s sheet goes in, the speaker first (SillyTavern: join character cards)' },
          { value: 'speaker', label: "Only the speaker's", title: 'Only the speaker\'s sheet goes in (SillyTavern: swap character cards)' }
        ],
        onChange: (v) => { setGroup(s, { sheets: v }); changed(); }
      }),
      chat ? Field({ label: 'The narrator joins in', hint: 'The narrator answers as a member too: describes, moves the scene, plays everyone else.', inline: true },
        Toggle({ checked: g.narrator, onChange: (v) => { setGroup(s, { narrator: v }); changed(); paintMembers(); } })) : null,
      chat ? Field({ label: 'Opening for the group', hint: 'Optional narration that opens new chats with these settings; otherwise the first member greets. {{user}} and {{char}} work.' },
        TextArea({ value: g.greeting, rows: 2, autosize: true, maxRows: 8, read: true, onChange: (v) => { setGroup(s, { greeting: v.trim() }); changed(); } })) : null),
    h('section.play-set-sec', null,
      h('h3', null, 'How it feels'),
      Field({ label: 'Layout' }, Segmented({
        value: l.layout, ariaLabel: 'Layout', size: 'sm', class: 'play-set-layout',
        options: [{ value: 'messages', label: 'Messages', icon: 'list' }, { value: 'stage', label: 'Stage', icon: 'theater', title: 'Visual novel style: one line at a time over the scene' }],
        onChange: (v) => { setLive(s, { layout: v }); changed(); }
      })),
      Field({ label: 'The scene follows the story', hint: 'When a reply names a place from the Codex, the background moves there (with undo).', inline: true },
        Toggle({ checked: l.followPlace, onChange: (v) => { setLive(s, { followPlace: v }); changed(); } })),
      Field({ label: 'Pictures on their own' }, Segmented({
        value: l.autoIllustrate, ariaLabel: 'Pictures on their own', size: 'sm',
        options: [{ value: 'off', label: 'Off' }, { value: 'every', label: 'Every few replies' }, { value: 'scene', label: 'When the scene moves' }],
        onChange: (v) => { setLive(s, { autoIllustrate: v }); changed(); }
      })),
      Field({ label: 'Every' }, Slider({ value: l.illustrateEvery, min: 1, max: 20, step: 1, format: (v) => `${v} replies`, ariaLabel: 'Picture every n replies', onCommit: (v) => { setLive(s, { illustrateEvery: v }); changed(); } })),
      Field({ label: 'Read replies aloud', hint: 'Each character in their own voice (Settings > Voices).', inline: true },
        Toggle({ checked: l.readAloud, onChange: (v) => { setLive(s, { readAloud: v }); changed(); } })),
      Field({ label: 'Ask the model for the face', hint: 'One tiny extra call per reply picks the expression; otherwise the words decide (SillyTavern: classify expressions).', inline: true },
        Toggle({ checked: l.askExpression, onChange: (v) => { setLive(s, { askExpression: v }); changed(); } }))));

  body.appendChild(regexSection(app, project, s, changed));
  return Drawer({ side: 'right', title: chat ? 'Chat settings' : 'Scene settings', size: '480px', body, class: 'play-set-drawer' });
}

// Regex scripts (0.5.0): this world's own, and each member's card scripts with the allow switch
// SillyTavern asks for before a downloaded card may change text.
function regexSection(app, project, s, changed) {
  const sec = h('section.play-set-sec.play-set-regex', null,
    h('h3', null, 'Regex scripts'),
    h('p.play-set-hint', null, 'Find-and-replace rules. Settings > Chat holds the ones for every world; these run after them.'),
    RegexScripts(app, {
      title: 'This world', exportName: `${project.title || 'world'}-regex`,
      empty: 'None for this world.',
      macros: regexMacros(project, s, null),
      get: () => (project.settings && project.settings.regexScripts) || [],
      set: (list) => { project.settings.regexScripts = list; changed(); }
    }));
  for (const m of groupMembers(project, s)) {
    if (!m.entry) continue;
    sec.appendChild(RegexScripts(app, {
      title: `${m.name}'s card`, exportName: `${m.name}-regex`, class: 'play-set-regex-card',
      macros: regexMacros(project, s, m.entry), charName: m.name,
      allow: {
        label: "Let this card's scripts run", note: 'They came with the card; read them before you allow them.',
        get: () => characterAllowed(project, m.entry.id), set: (on) => { setCharacterAllowed(project, m.entry.id, on); changed(); }
      },
      empty: 'None on this card. Scripts added here travel with the card when it is exported.',
      get: () => characterScripts(m.entry),
      set: (list) => {
        // Scripts the user writes here are theirs: a card that had none is allowed at once.
        if (!characterScripts(m.entry).length && list.length) setCharacterAllowed(project, m.entry.id, true);
        setCharacterScripts(m.entry, list);
        changed();
      }
    }));
  }
  return sec;
}

export { NARRATOR_ID, NARRATOR_NAME };

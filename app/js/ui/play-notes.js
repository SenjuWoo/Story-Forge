// Play view: the note for a chat and each character's own note (SillyTavern: author's note and
// character author's note), and personas ("who I am" profiles: name, description, picture, a lore
// entry) picked per chat and lockable to a character. SPEC 6.20.

import { h, signal, Modal, Field, TextInput, TextArea, Select, Segmented, Slider, Button, IconButton, toast, pickFile } from './kit.js';
import { getEntry, entriesOfType } from '../core/schema.js';
import {
  noteOf, setNote, charNoteOf, setCharNote, personasOf, savePersona, removePersona, lockPersona, applyPersona, groupMembers
} from '../core/play.js';
import { importImage } from './media.js';
import { speakerPortrait } from './play-portrait.js';

const ROLE_OPTIONS = [
  { value: 'system', label: 'As an instruction', hint: 'system' },
  { value: 'user', label: 'As you', hint: 'user' },
  { value: 'assistant', label: 'As the character', hint: 'assistant' }
];

// Text, where, how deep, how often, and who says it, for one note.
function noteFields(note, onPatch, { label, hint, cls = '' }) {
  const depthField = Field({ label: 'How far from the end', hint: '0 = right after the last message; 4 = four messages back.' },
    Slider({ value: note.depth, min: 0, max: 20, step: 1, ariaLabel: 'Depth', onCommit: (v) => onPatch({ depth: v }) }));
  depthField.hidden = note.position !== 'depth';
  return h('div.play-note-fields', null,
    Field({ label, hint }, TextArea({
      value: note.text, rows: 4, autosize: true, maxRows: 14, read: true, class: cls,
      placeholder: 'Keep it slow and tense. {{char}} is hiding something.', onInput: (v) => onPatch({ text: v })
    })),
    h('div.play-note-row', null,
      Field({ label: 'Where it goes' }, Segmented({
        value: note.position, size: 'sm', ariaLabel: 'Where it goes',
        options: [{ value: 'depth', label: 'Near the end', title: 'Inside the chat, a few messages from the end (strongest)' }, { value: 'instructions', label: 'With the instructions', title: 'Added to the system text' }],
        onChange: (v) => { depthField.hidden = v !== 'depth'; onPatch({ position: v }); }
      })),
      Field({ label: 'Who says it' }, Select({ value: note.role, size: 'sm', ariaLabel: 'Who says it', options: ROLE_OPTIONS, onChange: (v) => onPatch({ role: v }) }))),
    depthField,
    Field({ label: 'How often', hint: 'Every n of your turns. 0 = never sent; the {{authorsNote}} macro still reads it.' },
      Slider({ value: note.interval, min: 0, max: 10, step: 1, format: (v) => (v === 0 ? 'never' : v === 1 ? 'every turn' : `every ${v} turns`), ariaLabel: 'How often', onCommit: (v) => onPatch({ interval: v }) })));
}

/**
 * The notes dialog: the note for this chat and the members' own notes.
 * @param {object} app
 * @param {object} project
 * @param {object} session
 * @param {{ onChange?: () => void }} [opts]
 */
export function noteDialog(app, project, session, { onChange } = {}) {
  const save = () => { session.updatedAt = new Date().toISOString(); app.saveProject(); onChange?.(); };
  const members = groupMembers(project, session).filter((m) => m.entry);
  const who = signal(members[0] ? members[0].id : '');
  const charBox = h('div.play-note-char');
  const paintChar = () => {
    const id = who.peek();
    const e = id ? getEntry(project, id) : null;
    charBox.replaceChildren(e
      ? noteFields(charNoteOf(project, id), (patch) => { setCharNote(project, id, patch); save(); }, {
        label: `${e.name}'s own note`, hint: 'Follows this character into every chat, only while they speak (SillyTavern: character author\'s note).'
      })
      : h('p.dim', null, 'Nobody in this chat has a sheet yet.'));
  };
  paintChar();
  const body = h('div.play-note', null,
    noteFields(noteOf(session), (patch) => { setNote(session, patch); save(); }, {
      label: 'Note for this chat', hint: 'A standing reminder for the writer: tone, pace, what to remember (SillyTavern: author\'s note). Macros work.', cls: 'play-note-text'
    }),
    members.length ? h('section.play-note-sec', null,
      members.length > 1 ? Field({ label: 'Character' }, Select({ value: who, size: 'sm', ariaLabel: 'Character', options: members.map((m) => ({ value: m.id, label: m.name })), onChange: () => paintChar() })) : null,
      charBox) : null);
  return Modal({ title: 'Notes', icon: 'feather', size: 'md', body, class: 'play-note-modal', actions: [{ label: 'Done', variant: 'primary' }] });
}

/**
 * Personas: saved "who I am" profiles. Use one in this chat, lock one to a character (you are always
 * that persona with them), add, edit and delete. They travel with the project export.
 * @param {object} app
 * @param {object} project
 * @param {object|null} session the chat to use a persona in (null: just manage them)
 * @param {{ onChange?: () => void }} [opts]
 */
export function personasDialog(app, project, session, { onChange } = {}) {
  const save = () => { app.saveProject(); onChange?.(); };
  const chars = entriesOfType(project, 'character');
  const lore = (project.codex || []).filter((e) => e.type !== 'character');
  const list = h('div.play-personas');

  const lockedTo = (pid) => Object.entries((project.play && project.play.personaLocks) || {}).filter(([, v]) => v === pid).map(([k]) => k);

  const row = (p) => {
    const face = speakerPortrait(app, p.assetId ? { id: p.id, name: p.name, imageAssetId: p.assetId, fields: {} } : null, { name: p.name, size: 'lg' });
    const inUse = session && session.personaId === p.id;
    const locks = lockedTo(p.id);
    return h('div', { class: ['play-persona', inUse && 'is-active'] },
      h('button', {
        type: 'button', class: 'play-persona-face', title: 'Change the picture',
        onClick: async () => {
          const [file] = await pickFile({ accept: 'image/*' });
          if (!file) return;
          const out = await importImage(app, file, { caption: `${p.name} (persona)`, project, gallery: false }).catch(() => null);
          if (!out) { toast('That picture could not be read.', { tone: 'warn' }); return; }
          savePersona(project, { ...p, assetId: out.id });
          save();
          paint();
        }
      }, face.el),
      h('div.play-persona-main', null,
        TextInput({ value: p.name, size: 'sm', ariaLabel: 'Name', class: 'play-persona-name', onChange: (v) => { savePersona(project, { ...p, name: v }); save(); } }),
        TextArea({ value: p.description, rows: 2, autosize: true, maxRows: 8, read: true, ariaLabel: 'About you', placeholder: 'How the story sees you', onChange: (v) => { savePersona(project, { ...p, description: v }); save(); } }),
        h('div.play-persona-row', null,
          Select({
            value: p.loreId || '', size: 'sm', ariaLabel: 'More about you from the Codex',
            options: [{ value: '', label: 'No Codex entry' }, ...lore.map((e) => ({ value: e.id, label: e.name, hint: e.type }))],
            onChange: (v) => { savePersona(project, { ...p, loreId: v || null }); save(); }
          }),
          Select({
            value: '', size: 'sm', ariaLabel: 'Always with',
            options: [{ value: '', label: locks.length ? `Always with ${locks.map((id) => (getEntry(project, id) || {}).name).filter(Boolean).join(', ')}` : 'Lock to a character…' },
              ...chars.map((c) => ({ value: c.id, label: locks.includes(c.id) ? `Unlock from ${c.name}` : `Always be ${p.name} with ${c.name}` }))],
            onChange: (v) => { if (!v) return; lockPersona(project, v, locks.includes(v) ? null : p.id); save(); paint(); }
          }))),
      h('div.play-persona-actions', null,
        session ? Button({
          label: inUse ? 'In use' : 'Use here', size: 'sm', variant: inUse ? 'quiet' : 'primary', disabled: inUse, class: 'play-persona-use',
          onClick: () => { applyPersona(project, session, p.id); save(); paint(); toast(`You are ${p.name} in this chat`, { tone: 'ok', ms: 2000 }); }
        }) : null,
        IconButton({ icon: 'trash', title: `Delete ${p.name}`, size: 'sm', variant: 'danger', onClick: () => { removePersona(project, p.id); save(); paint(); } })));
  };

  function paint() {
    const all = personasOf(project);
    list.replaceChildren(...(all.length ? all.map(row) : [h('p.dim', null, 'No saved personas yet. Add one, or save who you are in this chat.')]));
  }
  paint();

  const body = h('div.play-personas-wrap', null,
    h('p.play-set-hint', null, 'Who you are in a chat: a name, a few lines about you, a picture, and optionally a Codex entry with more. Lock one to a character and new chats with them start as it.'),
    list,
    h('div.play-personas-add', null,
      Button({ label: 'New persona', icon: 'plus', size: 'sm', class: 'play-persona-new', onClick: () => { savePersona(project, { name: 'New persona', description: '' }); save(); paint(); } }),
      session && !session.playerId ? Button({
        label: 'Save who I am here', icon: 'save', size: 'sm', variant: 'ghost',
        onClick: () => { const p = savePersona(project, { name: (session.persona && session.persona.name) || 'You', description: (session.persona && session.persona.description) || '' }); session.personaId = p.id; save(); paint(); }
      }) : null,
      session && (session.personaId || session.playerId) ? Button({ label: 'Just "You"', size: 'sm', variant: 'quiet', onClick: () => { applyPersona(project, session, null); save(); paint(); } }) : null));
  return Modal({ title: 'Personas', icon: 'user', size: 'lg', body, class: 'play-personas-modal', actions: [{ label: 'Done', variant: 'primary' }] });
}

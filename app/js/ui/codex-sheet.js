// The codex entry sheet: every field of an entry, editable in place, in sections that match its
// type (SPEC section 2). Built once per entry (never inside a reactive region, so typing keeps
// focus). A stored entry saves through app.saveProject(); a draft (the result of "from one
// line" before Keep) only edits the object it was given.

import { h, signal, Button, IconButton, Toggle, Slider, Chips, Select, TextInput, Field, Badge, Menu, toast, icon } from './kit.js';
import { textField, listField, listEditor, selectField, section, grid, note } from './codex-fields.js';
import { PortraitBlock, ExpressionSheet } from './codex-media.js';
import { typeInfo, setPlaceLinks, setField } from './codex-data.js';
import { linkRelations } from '../core/forge.js';
import { formatRoute } from './router.js';
import { LoreSection, CardInstructions } from './codex-lore.js';
import { chatsByMember } from '../core/play-actions.js';

// The chats a character is in, newest first (at most 6), each a link into Play.
function chatsWith(app, project, entry) {
  const rows = chatsByMember(project, { charId: entry.id }).flatMap((g) => g.sessions.map((x) => x.session))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)).slice(0, 6);
  if (!rows.length) return null;
  return h('div', { class: 'cx-row-actions cx-chats', 'aria-label': `Chats with ${entry.name}` },
    rows.map((s) => h('a', { class: 'sf-btn sf-btn--quiet sf-btn--sm cx-chat-link', href: formatRoute('play', project.id, { query: { session: s.id } }) },
      icon('speech-bubble', { size: 14, class: 'sf-btn-icon' }), h('span.sf-btn-label', null, s.title || 'Untitled chat'))));
}

const str = (v) => (v === null || v === undefined ? '' : String(v));

/** Section nav entries per type: [id, label]. */
const NAV = {
  character: [['identity', 'Identity'], ['look', 'Look'], ['voice', 'Voice'], ['depths', 'Depths'], ['speech', 'Speech'], ['roleplay', 'Roleplay'], ['card', 'Card'], ['relations', 'Relations'], ['life', 'Life'], ['sprites', 'Sprites'], ['notes', 'Notes']],
  location: [['place', 'Place'], ['senses', 'Description'], ['links', 'Links'], ['when', 'When used'], ['notes', 'Notes']],
  faction: [['aims', 'Aims'], ['people', 'People'], ['when', 'When used'], ['notes', 'Notes']],
  item: [['item', 'Item'], ['when', 'When used'], ['notes', 'Notes']],
  lore: [['lore', 'Lore'], ['when', 'When used']]
};

function ofType(project, type, exceptId) {
  return (project.codex || []).filter((e) => e.type === type && e.id !== exceptId);
}

/** Relations editor (characters). */
function relationsEditor(project, entry, { onChange, onOpen, draft }) {
  const rowsEl = h('div.cx-rels');
  const rels = () => {
    if (!Array.isArray(entry.fields.relations)) entry.fields.relations = [];
    return entry.fields.relations;
  };
  const FREE = '__free__';
  const render = () => {
    rowsEl.replaceChildren();
    const cast = ofType(project, 'character', entry.id);
    if (!rels().length) rowsEl.appendChild(h('p.cx-empty-line', null, 'No relations yet. Who matters to them, and how?'));
    rels().forEach((r, i) => {
      const linked = r.targetId && cast.some((c) => c.id === r.targetId);
      const nameInput = TextInput({
        value: str(r.targetName), placeholder: 'Name', ariaLabel: 'Name of someone not in the codex', size: 'sm',
        onInput: (v) => { r.targetName = v; onChange('relations'); }
      });
      nameInput.dataset.rel = 'name';
      const target = Select({
        value: linked ? r.targetId : FREE, size: 'sm', ariaLabel: 'Who',
        options: [...cast.map((c) => ({ value: c.id, label: c.name })), { value: FREE, label: 'Someone not in the codex' }],
        onChange: (v) => {
          if (v === FREE) { r.targetId = null; } else { r.targetId = v; r.targetName = (cast.find((c) => c.id === v) || {}).name || ''; }
          onChange('relations');
          render();
        }
      });
      target.classList.add('cx-rel-target');
      const kind = TextInput({ value: str(r.kind), placeholder: 'sister, rival, employer...', size: 'sm', ariaLabel: 'What they are to them', onInput: (v) => { r.kind = v; onChange('relations'); } });
      kind.dataset.rel = 'kind';
      const noteIn = TextInput({ value: str(r.note), placeholder: 'How they feel, and why', size: 'sm', ariaLabel: 'Note', onInput: (v) => { r.note = v; onChange('relations'); } });
      noteIn.dataset.rel = 'note';
      rowsEl.appendChild(h('div.cx-rel-row', { dataset: { index: String(i) } },
        h('div.cx-rel-who', null, target, linked ? null : nameInput),
        kind, noteIn,
        h('div.cx-rel-tools', null,
          linked && !draft ? IconButton({ icon: 'arrow-right', title: `Open ${r.targetName || 'them'}`, size: 'sm', onClick: () => onOpen(r.targetId) }) : null,
          IconButton({ icon: 'x', title: 'Remove relation', size: 'sm', tipPos: 'left', onClick: () => { rels().splice(i, 1); onChange('relations'); render(); } }))));
    });
  };
  render();
  return h('div.cx-relations', null,
    rowsEl,
    h('div.cx-row-actions', null,
      Button({
        label: 'Add relation', icon: 'plus', size: 'sm', variant: 'quiet', class: 'cx-rel-add',
        onClick: () => { rels().push({ targetId: null, targetName: '', kind: '', note: '' }); onChange('relations'); render(); }
      }),
      draft ? null : Button({
        label: 'Link names', icon: 'link', size: 'sm', variant: 'quiet', title: 'Match free names to characters in the codex',
        onClick: () => {
          const n = linkRelations(project);
          onChange('relations');
          render();
          toast(n ? `Linked ${n} relation${n === 1 ? '' : 's'} to characters in the codex.` : 'Every name that matches a character is already linked.', { tone: n ? 'ok' : 'info' });
        }
      })));
}

/** Chips picking several entries of a type (place links, faction members and rivals). */
function multiPick(label, hint, options, value, onPick) {
  if (!options.length) return h('div.cx-field.cx-field--wide', null, h('span.sf-label', null, label), h('p.cx-empty-line', null, hint));
  const chips = Chips({ multiple: true, size: 'sm', value: value.slice(), ariaLabel: label, options, onChange: onPick });
  return Field({ label, hint, class: 'cx-field cx-field--wide' }, chips);
}

/**
 * The sheet for one entry.
 * @param {object} app
 * @param {{ project: object, entry: object, draft?: boolean, onChange?: (path: string) => void,
 *   onOpen?: (id: string) => void, onAction?: (action: string, entry: object, anchor?: HTMLElement) => void }} opts
 * @returns {{ el: HTMLElement, destroy(): void, scrollTo(sectionId: string): void, portrait: object|null, sprites: object|null }}
 */
export function EntrySheet(app, { project, entry, draft = false, onChange: notify = () => {}, onOpen = () => {}, onAction = () => {} }) {
  const destroyers = [];
  const flags = signal(0);
  const changed = (path) => {
    if (['always', 'enabled', 'fields.isPlayer'].includes(path)) flags.update((n) => n + 1);
    if (!draft) app.saveProject();
    notify(path);
  };
  const f = entry.fields;
  const t = typeInfo(entry.type);
  const tf = (path, label, opts = {}) => textField(entry, path, { label, onChange: changed, ...opts });
  const lf = (path, label, opts = {}) => listField(entry, path, { label, onChange: changed, ...opts });
  const le = (path, label, opts = {}) => listEditor(entry, path, { label, onChange: changed, ...opts });

  const portrait = PortraitBlock(app, { project, entry, draft, onChange: () => changed('imageAssetId') });
  destroyers.push(() => portrait.destroy());
  let sprites = null;

  // ----- Head: name, type, summary ---------------------------------------------------------
  const nameInput = TextInput({
    value: entry.name, placeholder: `Name this ${t.label.toLowerCase()}`, ariaLabel: 'Name', class: 'cx-name',
    onInput: (v) => { setField(entry, 'name', v); changed('name'); }
  });
  nameInput.dataset.field = 'name';
  const head = h('header.cx-head', null,
    h('div.cx-head-top', null,
      h('span.cx-type', null, icon(t.icon, { size: 14 }), t.label),
      () => (flags.get(), [
        entry.always ? Badge({ label: 'Always in context', tone: 'accent' }) : null,
        entry.enabled === false ? Badge({ label: 'Disabled', tone: 'warn' }) : null,
        entry.type === 'character' && f.isPlayer ? Badge({ label: 'Player character', tone: 'ok' }) : null]),
      h('span.grow'),
      draft ? null : IconButton({ icon: 'more', title: 'Entry actions', variant: 'ghost', tipPos: 'left', class: 'cx-more', onClick: (e) => onAction('menu', entry, e.currentTarget) })),
    nameInput,
    textField(entry, 'summary', {
      label: 'Summary', hint: 'One or two lines. Sent instead of the full sheet when the context is tight.',
      multiline: true, rows: 2, maxRows: 6, onChange: changed, wide: true
    }));

  // ----- Context card (side column) --------------------------------------------------------
  const ctxCard = h('div.cx-card.cx-context', null,
    h('h3.cx-card-title', null, icon('cpu', { size: 14 }), 'In the prompt'),
    Field({ label: 'Enabled', hint: 'Off keeps the entry here but never sends it.', inline: true, class: 'cx-field' },
      Toggle({ checked: entry.enabled !== false, onChange: (v) => { entry.enabled = v; changed('enabled'); } })),
    Field({ label: 'Always in context', hint: 'Sent with every request, mentioned or not.', inline: true, class: 'cx-field' },
      Toggle({ checked: !!entry.always, onChange: (v) => { entry.always = v; changed('always'); } })),
    lf('keys', 'Trigger words', {
      hint: entry.type === 'character'
        ? 'Extra words that bring this entry in. The name and aliases always do.'
        : 'Words that bring this entry in. The name and aliases do too unless switched off under "When this is used". /regex/ works. SillyTavern: Keywords',
      placeholder: 'harbour, the old oath'
    }),
    Field({ label: 'Priority', hint: 'Kept first when the context is tight.', class: 'cx-field' },
      Slider({ value: Number(entry.priority) || 0, min: 0, max: 100, step: 1, ariaLabel: 'Priority', onChange: (v) => { entry.priority = v; changed('priority'); } })),
    lf('tags', 'Tags', { placeholder: 'villain, act two' }));

  // ----- Type sections ---------------------------------------------------------------------
  const sections = [];
  const notes = section('notes', 'Notes', 'Anything else. Sent with the full sheet.', tf('body', 'Notes', { multiline: true, rows: 4, read: true, wide: true }));
  if (entry.type === 'character') {
    const places = ofType(project, 'location').map((p) => ({ value: p.id, label: p.name }));
    sections.push(
      section('identity', 'Identity', null, grid(
        lf('aliases', 'Also called', { placeholder: 'nicknames, titles' }),
        tf('fields.role', 'Role in the story', { placeholder: 'protagonist, rival, wildcard' }),
        tf('fields.age', 'Age'), tf('fields.species', 'Species'),
        tf('fields.pronouns', 'Pronouns'), tf('fields.occupation', 'Occupation'))),
      section('look', 'Look', null,
        tf('fields.appearance', 'Appearance', { multiline: true, rows: 3, read: true, wide: true, placeholder: 'Body, face, hair, skin, marks, how they dress and move.' }),
        tf('fields.visual', 'Visual tags', { multiline: true, rows: 2, mono: true, wide: true, hint: 'Comma-separated image tags. Every portrait and sprite starts from this line, so the art stays consistent.' })),
      section('voice', 'Voice and personality', null,
        tf('fields.voice', 'Voice', { multiline: true, rows: 2, read: true, wide: true, placeholder: 'Rhythm, vocabulary, verbal habits, what they will not say.' }),
        tf('fields.personality', 'Personality', { multiline: true, rows: 3, read: true, wide: true })),
      section('depths', 'Drives and depths', null,
        tf('fields.drives', 'Drives', { multiline: true, rows: 2, read: true, wide: true, placeholder: 'What they want most, and what they fear.' }),
        tf('fields.secrets', 'Secrets', { multiline: true, rows: 2, read: true, wide: true }),
        tf('fields.backstory', 'Backstory', { multiline: true, rows: 3, read: true, wide: true }),
        tf('fields.intimacy', 'Intimacy', { multiline: true, rows: 2, read: true, wide: true, placeholder: 'How they love, want and attach.' })),
      section('speech', 'Speech and goals', null,
        le('fields.speechSamples', 'Speech samples', { addLabel: 'Add a line', placeholder: 'A line they would actually say', read: true, hint: 'Lines in their voice. Card export writes them as example dialogue.' }),
        le('fields.goals', 'Goals', { addLabel: 'Add a goal', placeholder: 'A concrete goal' })),
      section('roleplay', 'Roleplay and cards', 'Used when you play with this character, and in character card export.',
        tf('fields.scenario', 'Scenario', { multiline: true, rows: 2, read: true, wide: true, placeholder: 'Where they are and what is in play when the story finds them.' }),
        tf('fields.firstMessage', 'First message', { multiline: true, rows: 3, read: true, wide: true, placeholder: 'Their opening beat in play. {{user}} and {{char}} work here.' }),
        le('fields.alternateGreetings', 'Alternate greetings', { addLabel: 'Add a greeting', read: true })),
      CardInstructions(project, entry, changed),
      section('relations', 'Relations', 'Who they are to the others. Linked names drive the living world and the relations view.',
        relationsEditor(project, entry, { onChange: changed, onOpen, draft })),
      section('life', 'Home and day', null, grid(
        selectField(entry, 'fields.homeId', { label: 'Home', options: places, empty: places.length ? 'No home' : 'No places yet', onChange: changed }),
        Field({ label: 'Player character', hint: 'The one the reader plays. Only one at a time.', inline: true, class: 'cx-field' },
          Toggle({
            checked: !!f.isPlayer,
            onChange: (v) => {
              f.isPlayer = v;
              if (v && !draft) for (const c of ofType(project, 'character', entry.id)) c.fields.isPlayer = false;
              changed('fields.isPlayer');
            }
          }))),
      tf('fields.schedule', 'Schedule', { multiline: true, rows: 2, wide: true, placeholder: 'morning: ...; afternoon: ...; evening: ...; night: ...', hint: 'Where they are through the day. The living world follows it.' }),
      draft ? null : h('div.cx-row-actions', null,
        Button({ label: 'Watch in the living world', icon: 'globe', size: 'sm', variant: 'quiet', onClick: () => app.navigate(`#/p/${project.id}/world?agent=${entry.id}`) }),
        Button({ label: `New chat with ${entry.name.split(' ')[0] || 'them'}`, icon: 'message', size: 'sm', variant: 'quiet', class: 'cx-new-chat', onClick: () => app.navigate(formatRoute('play', project.id, { query: { chatWith: entry.id } })) })),
      // Chats with this character (0.3.0, SPEC 6.20): the newest few, one tap opens one.
      draft ? null : chatsWith(app, project, entry))
    );
    if (!draft) {
      sprites = ExpressionSheet(app, { project, entry, onChange: () => changed('fields.expressions') });
      destroyers.push(() => sprites.destroy());
      sections.push(section('sprites', 'Expression sprites', 'The faces the visual novel shows, painted with one seed so they match.', sprites.el));
    }
    sections.push(notes);
  } else if (entry.type === 'location') {
    const others = ofType(project, 'location', entry.id);
    sections.push(
      section('place', 'The place', null, grid(
        tf('fields.kind', 'Kind', { placeholder: 'tavern, bridge, flat...' }),
        selectField(entry, 'fields.parentId', { label: 'Inside', hint: 'The larger place this one belongs to.', options: others.map((p) => ({ value: p.id, label: p.name })), empty: 'Nowhere else', onChange: changed }),
        lf('aliases', 'Also called'),
        tf('fields.atmosphere', 'Atmosphere', { placeholder: 'mood in a few words' }))),
      section('senses', 'Description', null,
        tf('fields.description', 'What you see, hear and smell', { multiline: true, rows: 4, read: true, wide: true }),
        tf('fields.visual', 'Visual tags', { multiline: true, rows: 2, mono: true, wide: true, hint: 'Image tags for the background painting. No people.' }),
        le('fields.features', 'Features', { addLabel: 'Add a feature', placeholder: 'Something here a scene could use' })),
      section('links', 'Ways out', 'Places reachable from here. Links are kept both ways.',
        multiPick('Linked places', others.length ? 'Pick every place you can walk to from here.' : 'Add another place to link it.',
          others.map((p) => ({ value: p.id, label: p.name })), f.links || [],
          (ids) => { setPlaceLinks(project, entry.id, ids); entry.updatedAt = new Date().toISOString(); changed('fields.links'); }),
        Array.isArray(f.unlinked) && f.unlinked.length ? note(`Named but not in the codex yet: ${f.unlinked.join(', ')}`, 'link') : null),
      notes);
  } else if (entry.type === 'faction') {
    const chars = ofType(project, 'character').map((c) => ({ value: c.id, label: c.name }));
    const facs = ofType(project, 'faction', entry.id).map((x) => ({ value: x.id, label: x.name }));
    sections.push(
      section('aims', 'Aims', null,
        lf('aliases', 'Also called', { wide: true }),
        tf('fields.goals', 'Goals', { multiline: true, rows: 2, read: true, wide: true }),
        tf('fields.methods', 'Methods', { multiline: true, rows: 2, read: true, wide: true })),
      section('people', 'People', null,
        multiPick('Members', 'No characters yet.', chars, f.memberIds || [], (ids) => { f.memberIds = ids; changed('fields.memberIds'); }),
        multiPick('Rivals', 'No other factions yet.', facs, f.rivalIds || [], (ids) => { f.rivalIds = ids; changed('fields.rivalIds'); })),
      notes);
  } else if (entry.type === 'item') {
    sections.push(
      section('item', 'The item', null,
        grid(lf('aliases', 'Also called'),
          selectField(entry, 'fields.ownerId', { label: 'Owner', options: ofType(project, 'character').map((c) => ({ value: c.id, label: c.name })), empty: 'Nobody', onChange: changed })),
        tf('fields.description', 'Description', { multiline: true, rows: 3, read: true, wide: true }),
        tf('fields.properties', 'Properties', { multiline: true, rows: 2, read: true, wide: true, placeholder: 'What it does, what it costs, its rules.' })),
      notes);
  } else {
    sections.push(section('lore', 'Lore', 'Facts a writer must not contradict.',
      grid(tf('fields.category', 'Category', { placeholder: 'history, custom, law, creature, magic...' }), lf('aliases', 'Also called')),
      tf('body', 'The lore', { multiline: true, rows: 6, maxRows: 24, read: true, wide: true })));
  }

  // "When this is used" goes before the notes of every entry that can come in as lore.
  if (entry.type !== 'character') {
    const when = LoreSection(project, entry, changed);
    const at = sections.indexOf(notes);
    if (at >= 0) sections.splice(at, 0, when); else sections.push(when);
  }
  const navItems = (NAV[entry.type] || []).filter(([id]) => !(draft && id === 'sprites'));
  const root = h('article.cx-sheet', { dataset: { entryId: entry.id, type: entry.type }, class: { 'is-draft': draft } });
  const scrollTo = (id) => {
    const target = root.querySelector(`[data-section="${id}"]`);
    if (target) target.scrollIntoView({ block: 'start', behavior: app.settings.ui.reduceMotion ? 'auto' : 'smooth' });
  };
  const nav = navItems.length > 1 ? h('nav.cx-nav', { 'aria-label': 'Sections' },
    navItems.map(([id, label]) => h('button.cx-nav-item', { type: 'button', dataset: { target: id }, onClick: () => scrollTo(id) }, label))) : null;

  root.append(
    h('div.cx-sheet-side', null, portrait.el, ctxCard),
    h('div.cx-sheet-main', null, head, nav, ...sections.filter(Boolean)));
  return {
    el: root,
    scrollTo,
    portrait,
    get sprites() { return sprites; },
    focusName: () => nameInput.focus(),
    destroy: () => destroyers.splice(0).forEach((d) => d())
  };
}

/**
 * The entry actions menu (duplicate, export, world, play, delete).
 * @param {HTMLElement} anchor
 * @param {object} entry
 * @param {Record<string, Function>} run handlers by action id
 * @param {{ withLore: boolean }} opts
 */
export function entryMenu(anchor, entry, run, { withLore = false } = {}) {
  const items = [{ label: 'Duplicate', icon: 'copy', onClick: run.duplicate }];
  if (entry.type === 'character') {
    items.push(
      { divider: true, label: 'Card PNG (SillyTavern)', icon: 'image', hint: '.png', onClick: () => run.export('png') },
      { label: 'Card V2 JSON', icon: 'download', hint: '.json', onClick: () => run.export('v2') },
      { label: 'Card V3 JSON', icon: 'download', hint: '.json', onClick: () => run.export('v3') },
      { label: 'Embed the world lore in cards', checked: withLore, onClick: run.toggleLore },
      { divider: true, label: 'Watch in the living world', icon: 'globe', onClick: run.world },
      { label: 'New chat', icon: 'message', onClick: run.play });
  }
  if (entry.imageAssetId) items.push({ label: 'Show picture in the gallery', icon: 'image', onClick: run.gallery });
  items.push({ divider: true, label: 'Delete', icon: 'trash', danger: true, onClick: run.remove });
  return Menu(anchor, items, { align: 'end', label: `${entry.name} actions` });
}

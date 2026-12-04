// Play view dialogs: new session (mode, cast, place, who you are, opening), the continuity drawer
// (ledger and running summary, editable, with "Update now" / "Summarise now"), "Add to the
// manuscript", and "Who you are" for an existing session.

import {
  h, signal, Modal, Drawer, Field, TextInput, TextArea, Select, Segmented, Toggle, Button, toast
} from './kit.js';
import { entriesOfType, getEntry } from '../core/schema.js';
import { personasOf, applyPersona, playAs } from '../core/play.js';
import { TURN_ORDERS } from '../data/index.js';
import { updateContinuity, updateSessionSummary, transcript } from '../core/memory.js';
import { newChapter } from '../core/write.js';
import { formatRoute } from './router.js';
import { avatar } from './play-messages.js';
import { sessionToBlocks } from './play-logic.js';

// How many members a new group chat may start with (more can join later).
const MAX_GROUP = 8;

/**
 * New session dialog. Resolves the options for `startSession` or null when cancelled.
 * @param {object} app
 * @param {object} project
 * @param {object} [initial] previous values (reopened after a failed start)
 * @returns {Promise<object|null>}
 */
export function newSessionDialog(app, project, initial = {}) {
  const chars = entriesOfType(project, 'character').filter((e) => e.enabled !== false);
  const places = entriesOfType(project, 'location').filter((e) => e.enabled !== false);
  const mode = signal(initial.mode || 'adventure');
  const cast = signal(initial.castIds || chars.slice(0, 2).map((e) => e.id));
  const who = signal(initial.playerId ? 'character' : 'persona');
  const playerId = signal(initial.playerId || '');
  const locationId = signal(initial.locationId || (places[0] && places[0].id) || '');
  const personaName = signal((initial.persona && initial.persona.name) || '');
  const personaDesc = signal((initial.persona && initial.persona.description) || '');
  const scenario = signal(initial.scenario || '');
  const personas = personasOf(project);
  const personaId = signal(initial.personaId || '');
  const order = signal((initial.group && initial.group.order) || 'natural');
  const temporary = signal(!!initial.temporary);

  const toggle = (id) => {
    const list = cast.peek();
    if (list.includes(id)) cast.set(list.filter((x) => x !== id));
    else cast.set(mode.peek() === 'chat' && list.length >= MAX_GROUP ? [...list.slice(1), id] : [...list, id]);
  };

  const castPicker = chars.length
    ? h('div.play-pick-grid', { role: 'group', 'aria-label': 'Cast' }, chars.map((e) => h('button', {
      type: 'button', class: 'play-pick',
      'aria-pressed': () => String(cast.get().includes(e.id)),
      disabled: () => who.get() === 'character' && playerId.get() === e.id,
      onClick: () => toggle(e.id)
    }, avatar(app, e, { size: 'lg' }), h('span.play-pick-name', null, e.name), h('span.play-pick-role', null, (e.fields && e.fields.role) || e.summary || ''))))
    : h('p.dim', null, 'This story has no characters yet. Add some in the Codex, or play with the narrator alone.');

  let resolve;
  const done = new Promise((r) => { resolve = r; });
  const body = h('div.play-new', null,
    Field({ label: 'Mode' }, Segmented({
      value: mode, ariaLabel: 'Mode', class: 'play-new-seg',
      options: [
        { value: 'adventure', label: 'Adventure', icon: 'map', title: 'A narrator runs the scene' },
        { value: 'chat', label: 'Chat', icon: 'speech-bubble', title: 'Talk with one or more characters' }
      ]
    })),
    h('p.play-new-hint', null, () => (mode.get() === 'chat'
      ? 'Chat: the characters answer you in their own voice, each in their own message. It opens with their first message (swipe for the others).'
      : 'Adventure: a narrator describes the world and plays everyone you meet.')),
    Field({ label: 'Who is in the scene' }, castPicker),
    () => (mode.get() === 'chat' && cast.get().length > 1
      ? Field({ label: 'Who answers', hint: (TURN_ORDERS.find((o) => o.id === order.get()) || {}).hint || '' }, Segmented({
        value: order, ariaLabel: 'Who answers', size: 'sm', class: 'play-new-seg play-new-order',
        options: TURN_ORDERS.map((o) => ({ value: o.id, label: o.label, title: o.hint }))
      }))
      : null),
    h('div.play-new-row', null,
      Field({ label: 'Where' }, Select({
        value: locationId, ariaLabel: 'Where',
        options: [{ value: '', label: 'No set place' }, ...places.map((p) => ({ value: p.id, label: p.name }))]
      })),
      Field({ label: 'Who you are' }, Segmented({
        value: who, ariaLabel: 'Who you are', class: 'play-new-seg',
        options: [{ value: 'persona', label: 'Yourself' }, { value: 'character', label: 'A character', disabled: !chars.length }]
      }))),
    () => (who.get() === 'character'
      ? Field({ label: 'Play as' }, Select({ value: playerId, ariaLabel: 'Play as', options: [{ value: '', label: 'Pick a character' }, ...chars.map((e) => ({ value: e.id, label: e.name }))] }))
      : h('div.col.gap-3', null,
        personas.length ? Field({ label: 'A saved persona', hint: 'Or leave it on "Type it here". A persona locked to one of them is used unless you pick another.' }, Select({
          value: personaId, ariaLabel: 'A saved persona',
          options: [{ value: '', label: 'Type it here' }, ...personas.map((p) => ({ value: p.id, label: p.name }))]
        })) : null,
        () => (personaId.get() ? null : h('div.play-new-row', null,
          Field({ label: 'Your name' }, TextInput({ value: personaName, placeholder: 'You', class: 'play-persona-name' })),
          Field({ label: 'About you', hint: 'Optional. How the story sees you.' }, TextInput({ value: personaDesc, placeholder: 'A stranger with a wet coat and a debt to pay' })))))),
    Field({ label: 'Opening', hint: 'Optional. Where and how the scene starts; leave empty and the story decides.' },
      TextArea({ value: scenario, rows: 3, autosize: true, maxRows: 8, read: true, class: 'play-scenario', placeholder: 'Midnight. The harbour bell rings though there is no wind…' })),
    Field({ label: 'Temporary', hint: 'Not saved until you press Keep. Close it and it is gone.', inline: true },
      Toggle({ checked: temporary, class: 'play-new-temp' })));

  const m = Modal({
    title: 'New session', size: 'lg', body, icon: 'theater', class: 'play-new-modal',
    onClose: () => resolve(null),
    actions: [
      { label: 'Cancel', variant: 'quiet' },
      {
        label: 'Start', variant: 'primary', icon: 'play', kbd: 'ctrl+enter',
        onClick: () => {
          const asChar = who.peek() === 'character' && playerId.peek();
          const castIds = cast.peek().filter((id) => id !== (asChar ? playerId.peek() : null));
          const saved = !asChar && personaId.peek() ? personaId.peek() : null;
          const out = {
            mode: mode.peek(),
            castIds,
            locationId: locationId.peek() || null,
            playerId: asChar ? playerId.peek() : null,
            persona: asChar || saved ? undefined : { name: personaName.peek().trim() || 'You', description: personaDesc.peek().trim() },
            scenario: scenario.peek().trim()
          };
          if (saved) out.personaId = saved;
          if (mode.peek() === 'chat' && castIds.length > 1 && order.peek() !== 'natural') out.group = { order: order.peek() };
          if (temporary.peek()) out.temporary = true;
          resolve(out);
        }
      }
    ]
  });
  m.panel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      m.panel.querySelector('.sf-modal-foot .sf-btn--primary')?.click();
    }
  });
  return done;
}

/**
 * The continuity drawer for a session.
 * @param {object} app
 * @param {object} project
 * @param {object} session
 * @param {{ onChange?: () => void }} [opts]
 * @returns {{ close(): void }}
 */
export function continuityDrawer(app, project, session, { onChange } = {}) {
  const save = () => { session.updatedAt = new Date().toISOString(); app.saveProject(); onChange?.(); };
  const ledger = TextArea({
    value: session.continuity || '', rows: 9, autosize: true, maxRows: 22, mono: true, class: 'play-ledger', ariaLabel: 'Continuity ledger',
    placeholder: 'Who is where, what they wear and carry, what they know, open threads. Update now fills it from the scene.',
    onChange: (v) => { session.continuity = v; save(); }
  });
  const summary = TextArea({
    value: session.summary || '', rows: 6, autosize: true, maxRows: 18, read: true, class: 'play-summary', ariaLabel: 'Running summary',
    placeholder: 'Older turns are folded into this summary so long sessions stay in context.',
    onChange: (v) => { session.summary = v; save(); }
  });
  const foldNote = () => `${session.summarizedUpTo || 0} of ${session.messages.length} messages folded in.`;
  const fold = signal(foldNote());
  const recent = () => transcript(project, session, Math.max(0, session.messages.length - 16));
  const updateLedger = async () => {
    if (!session.messages.length) { toast('Play a turn first; the ledger is built from the scene.', { tone: 'warn' }); return; }
    const out = await app.task('Updating the continuity ledger', (signal) => updateContinuity(app.ctx, project, session, recent(), { signal })).catch(() => null);
    if (typeof out !== 'string') return;
    ledger.setValue(out);
    save();
  };
  const summarise = async () => {
    const n = session.messages.length;
    const out = await app.task('Summarising the session', (signal) => updateSessionSummary(app.ctx, project, session, {
      signal, force: true, keepTurns: n > 16 ? 12 : Math.min(4, Math.max(0, n - 1))
    })).catch(() => null);
    if (!out) return;
    if (!out.updated) { toast('Nothing to fold in yet: the newest turns always stay word for word.', { tone: 'info' }); return; }
    summary.setValue(out.summary);
    fold.set(foldNote());
    save();
  };
  const body = h('div.play-cont', null,
    h('section.play-cont-sec', null,
      h('div.play-cont-head', null, h('h3', null, 'Continuity ledger'),
        Button({ label: 'Update now', icon: 'refresh', size: 'sm', class: 'play-ledger-update', onClick: updateLedger })),
      h('p.play-cont-note', null, 'Sent with every turn, so places, clothes, objects and secrets stay straight. Edit it freely.'),
      ledger),
    h('section.play-cont-sec', null,
      h('div.play-cont-head', null, h('h3', null, 'Running summary'),
        Button({ label: 'Summarise now', icon: 'scroll', size: 'sm', class: 'play-summarise', onClick: summarise })),
      h('p.play-cont-note', null, fold),
      summary),
    h('section.play-cont-sec.play-cont-links', null,
      Button({ label: 'Turn this session into a visual novel', icon: 'theater', variant: 'ghost',
        onClick: () => { d.close(); app.navigate(formatRoute('vn', project.id, { query: { from: `session:${session.id}` } })); } }),
      Button({ label: 'Add to the manuscript', icon: 'book', variant: 'ghost', onClick: () => { d.close(); manuscriptDialog(app, project, session); } })));
  const d = Drawer({ side: 'right', title: 'Continuity', body, size: '460px', class: 'play-cont-drawer' });
  return d;
}

/**
 * "Add to the manuscript": append the session as prose blocks to a chosen chapter (or a new one).
 * @param {object} app
 * @param {object} project
 * @param {object} session
 */
export function manuscriptDialog(app, project, session) {
  const chapters = project.story.chapters || [];
  const target = signal(project.story.activeChapterId || (chapters[chapters.length - 1] || {}).id || '__new');
  const blocks = sessionToBlocks(project, session);
  if (!blocks.length) { toast('This session has nothing to add yet.', { tone: 'warn' }); return; }
  const words = blocks.reduce((n, b) => n + (b.versions[0].text.match(/\S+/g) || []).length, 0);
  Modal({
    title: 'Add to the manuscript', size: 'sm', icon: 'book',
    body: h('div.col.gap-3', null,
      h('p.dim', null, `${blocks.length} prose ${blocks.length === 1 ? 'block' : 'blocks'}, about ${words.toLocaleString('en-US')} words. Narration goes in as written, spoken lines as “Name: text”.`),
      Field({ label: 'Chapter' }, Select({
        value: target, ariaLabel: 'Chapter',
        options: [...chapters.map((c, i) => ({ value: c.id, label: c.title || `Chapter ${i + 1}` })), { value: '__new', label: 'A new chapter' }]
      }))),
    actions: [
      { label: 'Cancel', variant: 'quiet' },
      {
        label: 'Add', variant: 'primary', icon: 'plus',
        onClick: () => {
          let chapter = chapters.find((c) => c.id === target.peek());
          if (!chapter) chapter = newChapter(project, { title: session.title || 'From play' });
          chapter.blocks.push(...blocks);
          app.saveProject();
          toast(`Added to ${chapter.title || 'the chapter'}`, { tone: 'ok', action: { label: 'Open in Write', onClick: () => app.navigate(formatRoute('write', project.id)) } });
        }
      }
    ]
  });
}

/**
 * Edit who the player is in an existing session (a persona, or a codex character).
 * @param {object} app
 * @param {object} project
 * @param {object} session
 * @param {() => void} onChange
 */
export function whoDialog(app, project, session, onChange) {
  const chars = entriesOfType(project, 'character').filter((e) => e.enabled !== false);
  const personas = personasOf(project);
  const playerId = signal(session.playerId || '');
  const personaId = signal(session.personaId || '');
  const name = signal((session.persona && session.persona.name) || 'You');
  const desc = signal((session.persona && session.persona.description) || '');
  const body = h('div.col.gap-3', null,
    Field({ label: 'Play as' }, Select({ value: playerId, ariaLabel: 'Play as', options: [{ value: '', label: 'Yourself (a persona)' }, ...chars.map((e) => ({ value: e.id, label: e.name }))] })),
    () => (playerId.get() ? h('p.dim', null, `You speak and act as ${(getEntry(project, playerId.get()) || {}).name}.`)
      : h('div.col.gap-3', null,
        personas.length ? Field({ label: 'A saved persona' }, Select({ value: personaId, ariaLabel: 'A saved persona', options: [{ value: '', label: 'Type it here' }, ...personas.map((p) => ({ value: p.id, label: p.name }))] })) : null,
        () => (personaId.get() ? null : h('div.col.gap-3', null, Field({ label: 'Your name' }, TextInput({ value: name })), Field({ label: 'About you' }, TextArea({ value: desc, rows: 3, autosize: true })))))));
  const m = Modal({
    title: 'Who you are', size: 'sm', icon: 'user', body,
    actions: [{ label: 'Cancel', variant: 'quiet' }, {
      label: 'Save', variant: 'primary',
      onClick: () => {
        if (playerId.peek()) playAs(session, playerId.peek());
        else if (personaId.peek()) applyPersona(project, session, personaId.peek());
        else {
          applyPersona(project, session, null);
          session.persona = { name: name.peek().trim() || 'You', description: desc.peek().trim() };
        }
        app.saveProject();
        onChange();
      }
    }]
  });
  return m;
}

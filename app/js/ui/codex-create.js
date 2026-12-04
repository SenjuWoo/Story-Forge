// Creating codex entries: blank, from one line (genCharacter / genLocation / genLore) or from a
// picture (importImage -> describeImage 'character' -> genCharacter). Generated results are shown
// as a filled, editable sheet with Keep / Try again / Discard before anything is added.

import { h, signal, Modal, Button, Segmented, TextInput, TextArea, Field, Select, Chips, pickFile, toast, icon } from './kit.js';
import { newEntry } from '../core/schema.js';
import { addEntry, genCharacter, genLocation, genLore, describeImage, linkRelations, linkLocations } from '../core/forge.js';
import { importImage, addToGallery, LivingFrame } from './media.js';
import { EntrySheet } from './codex-sheet.js';
import { ENTRY_TYPES_UI, typeInfo, entryKindLine } from './codex-data.js';

const ROUTES = [
  { value: 'blank', label: 'Blank', icon: 'pen' },
  { value: 'line', label: 'From one line', icon: 'sparkles' },
  { value: 'picture', label: 'From a picture', icon: 'image' }
];

const LINE_HINT = {
  character: 'A disgraced harbour pilot who smuggles letters for the drowned',
  location: 'A floating night market lashed together from old barges',
  faction: 'The guild that owns every bell in the city',
  item: 'A compass that points at whoever lied to you last',
  lore: 'how the tide oath works and who enforces it'
};

/** Add a generated or blank entry, link names, save, and return the stored entry. */
function keep(app, project, entry) {
  const stored = addEntry(project, entry);
  linkRelations(project);
  linkLocations(project);
  app.saveProject();
  return stored;
}

/**
 * Show a generated single entry as a draft sheet with Keep / Try again / Discard.
 * @returns {Promise<object|null>} the stored entry, or null when discarded
 */
function reviewEntry(app, project, first, retry, { picture = null } = {}) {
  return new Promise((resolve) => {
    let current = first;
    let sheet = null;
    let kept = null;
    const host = h('div.cx-review-host');
    const show = (entry) => {
      if (sheet) sheet.destroy();
      current = entry;
      sheet = EntrySheet(app, { project, entry, draft: true });
      host.replaceChildren(sheet.el);
    };
    const modal = Modal({
      title: `${current.name || 'New entry'}: keep it?`, size: 'xl', class: 'cx-review',
      body: [h('p.cx-sub.cx-review-sub', null, 'Edit anything before you keep it. Nothing is added until you do.'), host],
      actions: [
        { label: 'Discard', variant: 'quiet', icon: 'trash', onClick: () => true },
        {
          label: 'Try again', variant: 'ghost', icon: 'refresh',
          onClick: async () => {
            const next = await retry();
            if (next) show(next);
            return false;
          }
        },
        {
          label: 'Keep', variant: 'primary', icon: 'check', autofocus: true,
          onClick: () => {
            if (picture) current.imageAssetId = picture.id;
            kept = keep(app, project, current);
            if (picture) addToGallery(project, { assetId: picture.id, caption: kept.name, link: { type: kept.type, id: kept.id } });
            return true;
          }
        }
      ],
      onClose: () => { if (sheet) sheet.destroy(); resolve(kept); }
    });
    modal.panel.dataset.review = 'entry';
    show(current);
  });
}

/**
 * Show generated lore entries as a pick list with Keep / Try again / Discard.
 * @returns {Promise<object[]>} the stored entries
 */
function reviewLore(app, project, first, retry) {
  return new Promise((resolve) => {
    let list = first;
    let picked = new Set(first.map((e) => e.id));
    const listEl = h('div.cx-lore-review');
    const render = () => {
      listEl.replaceChildren(...list.map((e) => {
        const t = typeInfo(e.type);
        const box = h('label.cx-lore-pick', { class: { 'is-off': !picked.has(e.id) } },
          h('input', {
            type: 'checkbox', checked: picked.has(e.id),
            onChange: (ev) => { if (ev.target.checked) picked.add(e.id); else picked.delete(e.id); box.classList.toggle('is-off', !ev.target.checked); }
          }),
          h('div.cx-lore-pick-body', null,
            h('div.cx-lore-pick-head', null, icon(t.icon, { size: 14 }), h('strong', null, e.name), h('span.cx-faint', null, entryKindLine(e))),
            h('p', null, e.body || e.summary || ''),
            e.keys && e.keys.length ? h('p.cx-faint', null, `Triggers: ${e.keys.join(', ')}`) : null));
        return box;
      }));
    };
    render();
    let stored = [];
    const modal = Modal({
      title: `${list.length} new entr${list.length === 1 ? 'y' : 'ies'}`, size: 'lg', class: 'cx-review',
      body: [h('p.cx-sub', null, 'Untick what you do not want. You can edit each one after keeping it.'), listEl],
      actions: [
        { label: 'Discard', variant: 'quiet', icon: 'trash', onClick: () => true },
        {
          label: 'Try again', variant: 'ghost', icon: 'refresh',
          onClick: async () => {
            const next = await retry();
            if (next && next.length) { list = next; picked = new Set(next.map((e) => e.id)); render(); }
            return false;
          }
        },
        {
          label: 'Keep selected', variant: 'primary', icon: 'check', autofocus: true,
          onClick: () => {
            stored = list.filter((e) => picked.has(e.id)).map((e) => addEntry(project, e));
            linkLocations(project);
            app.saveProject();
            return true;
          }
        }
      ],
      onClose: () => resolve(stored)
    });
    modal.panel.dataset.review = 'lore';
  });
}

/**
 * Open the create flow.
 * @param {object} app
 * @param {{ project: object, type?: string, route?: 'blank'|'line'|'picture', onCreated?: (entry: object) => void }} opts
 * @returns {{ close(): void, el: HTMLElement }}
 */
export function openCreate(app, { project, type = 'character', route = 'blank', onCreated = () => {} }) {
  const kind = signal(ENTRY_TYPES_UI.some((t) => t.id === type) ? type : 'character');
  const mode = signal(route === 'picture' && kind.peek() !== 'character' ? 'line' : route);
  const name = signal('');
  const role = signal('');
  const line = signal('');
  const count = signal(3);
  const picture = signal(null); // { file, url }
  let modal = null;
  const frames = [];
  const destroyFrames = () => frames.splice(0).forEach((f) => f.destroy());

  const finish = (entry) => {
    if (!entry) return;
    toast(`${entry.name} is in the codex.`, { tone: 'ok' });
    onCreated(entry);
  };

  const createBlank = () => {
    const t = kind.peek();
    const e = keep(app, project, newEntry(t, { name: name.peek().trim() || `New ${typeInfo(t).label.toLowerCase()}` }));
    modal.close();
    finish(e);
  };

  const runOne = () => {
    const t = kind.peek();
    const label = t === 'character' ? 'Writing a character sheet' : 'Detailing a place';
    return app.task(label, (signal2) => (t === 'character'
      ? genCharacter(app.ctx, project, { name: name.peek().trim(), role: role.peek().trim(), oneLine: line.peek().trim(), signal: signal2 })
      : genLocation(app.ctx, project, { name: name.peek().trim(), kind: role.peek().trim(), oneLine: line.peek().trim(), signal: signal2 }))).catch(() => null);
  };
  const runLore = () => app.task('Writing lore', (signal2) => genLore(app.ctx, project, {
    count: Number(count.peek()) || 3, focus: [line.peek().trim(), kind.peek() !== 'lore' ? `Make them ${typeInfo(kind.peek()).plural.toLowerCase()}.` : ''].filter(Boolean).join(' '), signal: signal2
  })).catch(() => null);

  const generate = async () => {
    const t = kind.peek();
    if (t === 'character' || t === 'location') {
      const first = await runOne();
      if (!first) return false;
      modal.close();
      finish(await reviewEntry(app, project, first, runOne));
      return true;
    }
    const first = await runLore();
    if (!first) return false;
    if (!first.length) { toast('The model sent back no usable entries. Try again or change the line.', { tone: 'warn' }); return false; }
    modal.close();
    const stored = await reviewLore(app, project, first, runLore);
    if (stored.length) {
      toast(`Kept ${stored.length} entr${stored.length === 1 ? 'y' : 'ies'}.`, { tone: 'ok' });
      onCreated(stored[0]);
    }
    return true;
  };

  let notes = '';
  let imported = null;
  const fromPicture = async () => {
    const pic = picture.peek();
    if (!pic) { toast('Drop, paste or pick a picture first.', { tone: 'warn' }); return false; }
    const run = () => app.task('Reading the picture', async (sig, task) => {
      if (!imported) imported = await importImage(app, pic.file || pic.url, { gallery: false, project });
      if (!notes) {
        task.setStatus('Describing the figure');
        notes = await describeImage(app.ctx, imported.dataUrl, { mode: 'character', signal: sig, project });
      }
      task.setStatus('Writing the sheet');
      return genCharacter(app.ctx, project, { name: name.peek().trim(), role: role.peek().trim(), oneLine: line.peek().trim(), notes: `Notes from the picture:\n${notes}`, signal: sig });
    }).catch(() => null);
    const first = await run();
    if (!first) return false;
    first.imageAssetId = imported.id;
    modal.close();
    const retry = async () => { const e = await run(); if (e) e.imageAssetId = imported.id; return e; };
    finish(await reviewEntry(app, project, first, retry, { picture: imported }));
    return true;
  };

  const takeFile = (file) => {
    if (!file || !/^image\//.test(file.type || '')) return;
    destroyFrames();
    notes = '';
    imported = null;
    picture.set({ file, url: URL.createObjectURL(file) });
  };

  const typeChips = Chips({
    value: kind, required: true, size: 'sm', ariaLabel: 'Type',
    options: ENTRY_TYPES_UI.map((t) => ({ value: t.id, label: t.label, icon: t.icon })),
    onChange: (v) => { if (v !== 'character' && mode.peek() === 'picture') mode.set('line'); }
  });
  const routes = Segmented({ value: mode, ariaLabel: 'How', options: ROUTES, class: 'cx-create-routes' });
  routes.querySelectorAll('.sf-seg-item').forEach((b, i) => { b.dataset.value = ROUTES[i].value; });

  const nameField = () => Field({ label: 'Name', hint: mode.peek() === 'blank' ? null : 'Optional. Leave it empty and the model picks one.' },
    TextInput({ value: name, placeholder: kind.peek() === 'location' ? 'The Lantern Barges' : 'Mira Lark', class: 'cx-create-name', onEnter: () => { if (mode.peek() === 'blank') createBlank(); } }));

  const panel = () => {
    const m = mode.get();
    const t = kind.get();
    if (m === 'blank') {
      return h('div.cx-create-panel', null, nameField(),
        h('p.cx-sub', null, `An empty ${typeInfo(t).label.toLowerCase()} sheet. Fill in what you know; leave the rest.`),
        h('div.cx-create-go', null, Button({ label: `Create ${typeInfo(t).label.toLowerCase()}`, icon: 'plus', variant: 'primary', class: 'cx-create-blank', onClick: createBlank })));
    }
    if (m === 'line') {
      const single = t === 'character' || t === 'location';
      return h('div.cx-create-panel', null,
        single ? h('div.cx-grid', null, nameField(),
          Field({ label: t === 'character' ? 'Role' : 'Kind', hint: 'Optional.' }, TextInput({ value: role, placeholder: t === 'character' ? 'rival, mentor, love interest' : 'market, ruin, flat' }))) : null,
        Field({ label: single ? 'One line' : 'What should they be about?', hint: single ? 'Who they are and what they want, or what the place is like. The model fits it to this world.' : 'The model writes entries that agree with the world and the cast.' },
          TextArea({ value: line, rows: 2, autosize: true, placeholder: LINE_HINT[t], class: 'cx-create-line', onSubmit: () => generate() })),
        single ? null : Field({ label: 'How many' }, Select({ value: count, options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })), ariaLabel: 'How many' })),
        h('div.cx-create-go', null, Button({ label: single ? `Write the ${typeInfo(t).label.toLowerCase()}` : 'Write the entries', icon: 'sparkles', variant: 'primary', kbd: 'ctrl+enter', class: 'cx-create-generate', onClick: generate })));
    }
    // picture
    if (t !== 'character') return h('div.cx-create-panel', null, h('p.cx-sub', null, 'Pictures become characters. Switch the type to Character.'));
    const pic = picture.get();
    let preview = null;
    if (pic) {
      const f = LivingFrame(app, { src: pic.url, living: false, interactive: false, fit: 'contain', label: 'Your picture' });
      frames.push(f);
      preview = f.el;
    }
    return h('div.cx-create-panel', null,
      h('button.cx-drop', {
        type: 'button', class: { 'has-picture': !!pic },
        onClick: async () => { const [file] = await pickFile({ accept: 'image/*' }); takeFile(file); },
        onDragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('is-over'); },
        onDragleave: (e) => e.currentTarget.classList.remove('is-over'),
        onDrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('is-over'); takeFile([...(e.dataTransfer?.files || [])][0]); }
      }, preview || h('span.cx-drop-inner', null, icon('image', { size: 26 }), h('strong', null, 'Drop, paste or pick a picture'), h('span.cx-faint', null, 'The figure in it becomes a full character sheet, and the picture their portrait.'))),
      h('div.cx-grid', null, nameField(), Field({ label: 'Role', hint: 'Optional.' }, TextInput({ value: role, placeholder: 'rival, mentor, love interest' }))),
      h('p.cx-note', null, icon('eye', { size: 14 }), h('span', null, 'Needs a model that can see pictures (the vision role in Settings). If yours cannot, you will be told and offered another route.')),
      h('div.cx-create-go', null, Button({ label: 'Read the picture', icon: 'eye', variant: 'primary', class: 'cx-create-picture', disabled: () => !picture.get(), onClick: fromPicture })));
  };

  const onPaste = (e) => {
    if (mode.peek() !== 'picture') return;
    const item = [...(e.clipboardData?.items || [])].find((i) => /^image\//.test(i.type));
    if (item) { e.preventDefault(); takeFile(item.getAsFile()); }
  };
  const body = h('div.cx-create', { onPaste },
    h('div.cx-create-top', null, typeChips, routes),
    () => { destroyFrames(); return panel(); });
  modal = Modal({
    title: () => `New ${typeInfo(kind.get()).label.toLowerCase()}`, body, size: 'md', class: 'cx-create-modal',
    onClose: () => { destroyFrames(); const p = picture.peek(); if (p && p.url) URL.revokeObjectURL(p.url); }
  });
  // Routes that make no sense for a type are disabled, not hidden.
  const syncRoutes = () => {
    const pic = routes.querySelector('[data-value="picture"]');
    if (pic) pic.disabled = kind.peek() !== 'character';
  };
  syncRoutes();
  kind.subscribe(syncRoutes);
  return modal;
}


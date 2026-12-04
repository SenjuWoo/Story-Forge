// Visual novel script editor: every line of a scene as an editable row (type, speaker,
// expression, position, place, text, choice options), add / delete / reorder lines, jump the
// stage to a line. Changes are written to the scene in place and saved.

import { h, clear, Drawer, Select, TextInput, TextArea, IconButton, Button, Menu } from './kit.js';
import { newVNLine, entriesOfType, getEntry } from '../core/schema.js';
import { EXPRESSIONS } from '../data/index.js';
import { moveLine, deleteLine } from './vn-logic.js';

const TYPES = [
  { value: 'say', label: 'Say' }, { value: 'narrate', label: 'Narrate' }, { value: 'enter', label: 'Enter' },
  { value: 'exit', label: 'Exit' }, { value: 'bg', label: 'Background' }, { value: 'choice', label: 'Choice' },
  { value: 'cg', label: 'Picture (CG)' }, { value: 'music', label: 'Music' }, { value: 'sfx', label: 'Sound' }
];
const POSITIONS = [{ value: '', label: 'Any place' }, { value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }];
const FREE = '__free';

/**
 * Open the script editor for a scene.
 * @param {object} app
 * @param {object} project
 * @param {object} scene
 * @param {{ onChange: () => void, onJump: (index: number) => void }} ctl onChange re-renders the stage
 * @returns {{ close(): void }}
 */
export function scriptEditor(app, project, scene, ctl) {
  const chars = entriesOfType(project, 'character');
  const places = entriesOfType(project, 'location');
  const listEl = h('ol.vn-script', { role: 'list' });
  const changed = () => { app.saveProject(); ctl.onChange(); };

  const speakerSelect = (line, row) => Select({
    value: line.charId || FREE, ariaLabel: 'Speaker', size: 'sm', class: 'vn-script-sel vn-script-speaker',
    options: [...chars.map((c) => ({ value: c.id, label: c.name })), { value: FREE, label: 'Someone else (name)' }],
    onChange: (v) => {
      if (v === FREE) { line.charId = null; } else { line.charId = v; line.name = (getEntry(project, v) || {}).name || ''; }
      changed();
      replaceRow(line, row());
    }
  });

  function buildRow(line, index) {
    let el = null;
    const self = () => el;
    const t = line.type;
    const fields = [];
    const typeSel = Select({
      value: t, options: TYPES, ariaLabel: 'Line type', size: 'sm', class: 'vn-script-sel vn-script-type',
      onChange: (v) => { line.type = v; if (v === 'choice' && !line.options.length) line.options = [{ text: 'Yes', next: null }, { text: 'No', next: null }]; changed(); replaceRow(line, self()); }
    });
    if (['say', 'enter', 'exit'].includes(t)) {
      fields.push(speakerSelect(line, self));
      if (!line.charId) fields.push(TextInput({ value: line.name || '', placeholder: 'Name', size: 'sm', ariaLabel: 'Name', class: 'vn-script-name', onChange: (v) => { line.name = v.trim(); changed(); } }));
    }
    if (['say', 'enter'].includes(t)) {
      fields.push(Select({
        value: line.expression || '', size: 'sm', ariaLabel: 'Expression', class: 'vn-script-sel vn-script-expr',
        options: [{ value: '', label: t === 'say' ? 'Same face' : 'Neutral' }, ...EXPRESSIONS.map((e) => ({ value: e.id, label: e.name }))],
        onChange: (v) => { line.expression = v; changed(); }
      }));
    }
    if (t === 'enter') {
      fields.push(Select({ value: line.position || '', options: POSITIONS, size: 'sm', ariaLabel: 'Position', class: 'vn-script-sel', onChange: (v) => { line.position = v; changed(); } }));
    }
    if (t === 'bg') {
      fields.push(Select({
        value: line.locationId || FREE, size: 'sm', ariaLabel: 'Place', class: 'vn-script-sel vn-script-place',
        options: [...places.map((p) => ({ value: p.id, label: p.name })), { value: FREE, label: 'Another place (describe)' }],
        onChange: (v) => { line.locationId = v === FREE ? null : v; line.name = v === FREE ? line.name : (getEntry(project, v) || {}).name || ''; line.assetId = null; changed(); replaceRow(line, self()); }
      }));
    }
    if (t === 'bg' || t === 'cg') {
      fields.push(TextInput({ value: line.visual || '', placeholder: t === 'bg' ? 'What the place looks like' : 'What the picture shows', size: 'sm', ariaLabel: 'Visual', class: 'vn-script-visual',
        onChange: (v) => { line.visual = v; changed(); } }));
    }
    let body = null;
    if (['say', 'narrate', 'cg', 'music', 'sfx'].includes(t)) {
      body = TextArea({
        value: line.text || '', rows: t === 'music' || t === 'sfx' ? 1 : 2, autosize: true, maxRows: 10, read: t === 'say' || t === 'narrate', class: 'vn-script-text', ariaLabel: 'Text',
        placeholder: t === 'say' ? 'What they say' : t === 'narrate' ? 'Narration' : t === 'cg' ? 'Caption (optional)' : 'rain, a fire crackling, a slow piano…',
        onInput: (v) => { line.text = v; app.saveProject(); },
        onChange: () => changed()
      });
    }
    if (t === 'choice') {
      body = TextArea({
        value: line.options.map((o) => o.text).join('\n'), rows: 3, autosize: true, maxRows: 8, class: 'vn-script-options', ariaLabel: 'Options, one per line',
        placeholder: 'One option per line (up to four)',
        onChange: (v) => {
          const texts = v.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 4);
          line.options = texts.map((text, i) => ({ text, next: (line.options[i] && line.options[i].next) || null }));
          if (Number.isInteger(line.chosen) && line.chosen >= line.options.length) delete line.chosen;
          changed();
        }
      });
    }
    el = h('li', { class: ['vn-script-row', `vn-script-row--${t}`, { 'is-current': index === scene.cursor }], dataset: { lineId: line.id } },
      h('div.vn-script-top', null,
        h('button', { type: 'button', class: 'vn-script-index', title: 'Show this line on the stage', 'aria-label': `Line ${index + 1}: show on the stage`, onClick: () => { ctl.onJump(scene.lines.indexOf(line)); renderList(); } }, String(index + 1)),
        typeSel, ...fields,
        h('span.grow'),
        IconButton({ icon: 'arrow-up', title: 'Move up', size: 'sm', disabled: index === 0, onClick: () => { const i = scene.lines.indexOf(line); if (moveLine(scene, i, i - 1)) { changed(); renderList(); } } }),
        IconButton({ icon: 'arrow-down', title: 'Move down', size: 'sm', disabled: index === scene.lines.length - 1, onClick: () => { const i = scene.lines.indexOf(line); if (moveLine(scene, i, i + 1)) { changed(); renderList(); } } }),
        IconButton({ icon: 'trash', title: 'Delete line', size: 'sm', variant: 'danger', tipPos: 'left', class: 'vn-script-del', onClick: () => { if (deleteLine(scene, scene.lines.indexOf(line))) { changed(); renderList(); } } })),
      body);
    return el;
  }

  function replaceRow(line, oldEl) {
    const i = scene.lines.indexOf(line);
    if (i < 0 || !oldEl) { renderList(); return; }
    const fresh = buildRow(line, i);
    oldEl.replaceWith(fresh);
    clear(oldEl);
  }

  function renderList() {
    clear(listEl);
    scene.lines.forEach((l, i) => listEl.appendChild(buildRow(l, i)));
  }

  const addLine = (e) => Menu(e.currentTarget, TYPES.map((t) => ({
    label: t.label,
    onClick: () => {
      const line = newVNLine(t.value, t.value === 'choice' ? { options: [{ text: 'Yes', next: null }, { text: 'No', next: null }] } : {});
      const at = Math.min(scene.lines.length, (Number(scene.cursor) || 0) + 1);
      scene.lines.splice(at, 0, line);
      changed();
      renderList();
      setTimeout(() => listEl.querySelector(`[data-line-id="${line.id}"] textarea, [data-line-id="${line.id}"] select`)?.focus(), 0);
    }
  })), { label: 'Add a line' });

  renderList();
  const d = Drawer({
    side: 'right', title: `Script: ${scene.title || 'Scene'}`, size: '640px', class: 'vn-script-drawer',
    body: [h('p.vn-script-note', null, 'Every line is yours. Click a number to show that line on the stage. New lines go after the current one.'), listEl],
    actions: [Button({ label: 'Add line', icon: 'plus', variant: 'primary', class: 'vn-script-add', onClick: addLine })]
  });
  setTimeout(() => listEl.querySelector('.is-current')?.scrollIntoView?.({ block: 'center' }), 0);
  return d;
}

// Per-kind preset forms for the Presets view: rating, prose style, genre, sampler, art style,
// living image (with a live preview), task prompt and custom tool. Stacks have their own editor
// (presets-stack.js). Every form writes straight into the draft and calls `onDirty()`; the view
// decides when to save. Prompt text is edited, never assembled, here.

import { h, Field, TextInput, TextArea, Toggle, Slider, Select, Chips, icon } from './kit.js';
import { LivingFrame } from './media.js';
import {
  SAMPLER_PARAMS, ADVANCED_SAMPLER_PARAMS, LIVING_PARAMS, GRADES, AMBIENCE_IDS, GLOBAL_MACROS, taskVariables, adultsLine, hasAdultsLine
} from './presets-data.js';

const str = (v) => (v === null || v === undefined ? '' : String(v));
const fmt = (step) => (v) => (step >= 1 ? String(Math.round(v)) : Number(v).toFixed(step < 0.01 ? 3 : 2));

/**
 * A labelled text input or auto-growing text area bound to `draft[key]`.
 * @param {object} draft
 * @param {string} key
 * @param {{ label: string, hint?: string, multiline?: boolean, rows?: number, maxRows?: number, mono?: boolean, placeholder?: string, wide?: boolean, onInput?: (v: string) => void }} opts
 * @param {() => void} onDirty
 * @returns {HTMLElement}
 */
export function textField(draft, key, { label, hint, multiline = false, rows = 3, maxRows = 22, mono = false, placeholder, wide = true, onInput }, onDirty) {
  const write = (v) => { draft[key] = v; onInput?.(v); onDirty(); };
  const ctl = multiline
    ? TextArea({ value: str(draft[key]), rows, maxRows, autosize: true, mono, placeholder, ariaLabel: label, onInput: write })
    : TextInput({ value: str(draft[key]), mono, placeholder, ariaLabel: label, onInput: write });
  ctl.dataset.field = key;
  return Field({ label, hint, class: ['ps-field', wide && 'ps-field--wide'] }, ctl);
}

/** A form section with a heading and an optional line. */
export function block(title, sub, ...children) {
  return h('section.ps-block', null,
    h('header.ps-block-head', null, h('h3.ps-h', null, title), sub ? h('p.ps-sub', null, sub) : null),
    h('div.ps-block-body', null, ...children));
}

/** A plain-word note with an icon. */
export function note(text, iconName = 'info', tone = '') {
  return h('p.ps-note', { class: tone ? `ps-note--${tone}` : '' }, icon(iconName, { size: 14 }), h('span', null, text));
}

/**
 * Sliders for model parameters. Each parameter can be switched off (not sent: the provider's
 * default applies). Writes into `holder.params`, creating it on first use and removing it when
 * it empties out (unless `keepEmpty`).
 * @param {object} holder the preset (sampler or task)
 * @param {{ keys?: string[], keepEmpty?: boolean }} opts
 * @param {() => void} onDirty
 * @returns {HTMLElement}
 */
export function ParamsEditor(holder, { keys, keepEmpty = false, params: table = SAMPLER_PARAMS } = {}, onDirty) {
  const list = keys ? table.filter((p) => keys.includes(p.key)) : table;
  const params = () => holder.params || {};
  const set = (key, v) => {
    const next = { ...params() };
    if (v === null) delete next[key]; else next[key] = v;
    if (!Object.keys(next).length && !keepEmpty) delete holder.params; else holder.params = next;
    onDirty();
  };
  const rows = list.map((p) => {
    const on = Object.prototype.hasOwnProperty.call(params(), p.key);
    let value = on ? Number(params()[p.key]) : p.def;
    const slider = Slider({
      value, min: p.min, max: p.max, step: p.step, format: fmt(p.step), disabled: !on, ariaLabel: p.label, class: 'ps-param-slider',
      onChange: (v) => { value = v; set(p.key, v); }
    });
    const toggle = Toggle({
      checked: on, label: p.label,
      onChange: (b) => { slider.input.disabled = !b; slider.classList.toggle('is-disabled', !b); row.classList.toggle('is-off', !b); set(p.key, b ? value : null); }
    });
    const row = h('div.ps-param', { class: on ? '' : 'is-off', dataset: { param: p.key } },
      h('div.ps-param-top', null, toggle, slider),
      h('p.ps-param-hint', null, p.hint));
    return row;
  });
  return h('div.ps-params', null, ...rows);
}

// ----- Kinds ------------------------------------------------------------------------------------

function ratingForm(app, draft, builtin, onDirty) {
  const line = adultsLine();
  const guarded = builtin && hasAdultsLine(builtin.directive, line);
  const missing = h('p.ps-note.ps-note--warn', { hidden: true }, icon('info', { size: 14 }),
    h('span', null, 'The fixed line is not in the text above: it is added back at the end when you save.'));
  const check = (v) => { missing.hidden = !guarded || str(v).includes(line); };
  check(draft.directive);
  return [
    block('Wording', 'The text the model gets in the Content rating slot of the stack, every turn.',
      textField(draft, 'name', { label: 'Name', wide: false }, onDirty),
      textField(draft, 'summary', { label: 'Summary', hint: 'One line shown where a rating is picked.', wide: false, multiline: true, rows: 1, maxRows: 4 }, onDirty),
      textField(draft, 'directive', { label: 'Directive', hint: 'What the model is told this rating allows. Plain, direct sentences work best.', multiline: true, rows: 8, onInput: check }, onDirty),
      guarded ? h('div.ps-fixed', null,
        h('span.ps-fixed-label', null, icon('lock', { size: 13 }), 'Fixed line of this built-in'),
        h('p.ps-fixed-text', null, line),
        h('p.ps-fixed-why', null, 'Built-in adult ratings always carry it. Your own copies (Duplicate) are yours to edit in full.')) : null,
      guarded ? missing : null)
  ];
}

function styleForm(app, draft, builtin, onDirty) {
  return [
    block('Wording', 'Sent in the Style slot together with the story\'s point of view and tense.',
      textField(draft, 'name', { label: 'Name', wide: false }, onDirty),
      textField(draft, 'summary', { label: 'Summary', wide: false, multiline: true, rows: 1, maxRows: 4 }, onDirty),
      textField(draft, 'directive', { label: 'Directive', hint: 'How the prose should read: rhythm, diction, what to lean into and what to avoid.', multiline: true, rows: 6 }, onDirty),
      textField(draft, 'sample', { label: 'Sample passage', hint: 'A short passage in this voice, for your own reference when picking a style. Not sent to the model.', multiline: true, rows: 4 }, onDirty))
  ];
}

function genreForm(app, draft, builtin, onDirty) {
  const seedsText = () => (Array.isArray(draft.seeds) ? draft.seeds.join('\n') : '');
  const seeds = TextArea({
    value: seedsText(), rows: 5, maxRows: 18, autosize: true, ariaLabel: 'Idea seeds',
    onInput: (v) => { draft.seeds = v.split('\n').map((s) => s.trim()).filter(Boolean); onDirty(); }
  });
  seeds.dataset.field = 'seeds';
  const hex = /^#[0-9a-f]{6}$/i;
  const swatch = h('input.ps-color', { type: 'color', value: hex.test(str(draft.accent)) ? draft.accent : '#8a7cff', 'aria-label': 'Accent colour' });
  const hexIn = TextInput({ value: str(draft.accent), mono: true, size: 'sm', ariaLabel: 'Accent colour as hex', placeholder: '#rrggbb' });
  swatch.addEventListener('input', () => { draft.accent = swatch.value; hexIn.value = swatch.value; onDirty(); });
  hexIn.addEventListener('input', () => { if (hex.test(hexIn.value.trim())) { draft.accent = hexIn.value.trim(); swatch.value = draft.accent; onDirty(); } });
  return [
    block('Craft notes', 'Sent in the Genre slot when a story picks this genre.',
      textField(draft, 'name', { label: 'Name', wide: false }, onDirty),
      textField(draft, 'blurb', { label: 'Blurb', hint: 'One line shown on the genre chip.', wide: false, multiline: true, rows: 1, maxRows: 4 }, onDirty),
      textField(draft, 'directive', { label: 'Directive', multiline: true, rows: 6 }, onDirty),
      Field({ label: 'Idea seeds', hint: 'One per line. The Forge offers them as starting points.', class: ['ps-field', 'ps-field--wide'] }, seeds)),
    block('Look and sound', 'The accent tints the interface while a story of this genre is open; the ambience drifts over its pictures.',
      h('div.ps-row', null,
        Field({ label: 'Accent', class: 'ps-field' }, h('div.ps-color-row', null, swatch, hexIn)),
        Field({ label: 'Ambience', class: 'ps-field' }, Select({
          value: draft.ambience || 'none', ariaLabel: 'Ambience', options: AMBIENCE_IDS.map((a) => ({ value: a, label: a })),
          onChange: (v) => { draft.ambience = v; onDirty(); }
        }))))
  ];
}

function samplerForm(app, draft, builtin, onDirty) {
  if (!draft.params || typeof draft.params !== 'object') draft.params = {};
  // Reasoning effort is a named level, not a slider value: Off, then the levels providers accept
  // (WooJuice V12.1 runs low, SPEECH medium). Sent as reasoning.effort on OpenRouter, flat elsewhere.
  const effort = Field({ label: 'Reasoning effort', hint: 'How much hidden thinking a reasoning model spends before answering. Off sends nothing.' },
    Select({
      value: draft.params.reasoning_effort || null,
      ariaLabel: 'Reasoning effort',
      options: [
        { value: null, label: 'Off' },
        { value: 'minimal', label: 'Minimal' },
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' }
      ],
      onChange: (v) => {
        if (v) draft.params.reasoning_effort = v; else delete draft.params.reasoning_effort;
        onDirty();
      }
    }));
  // Verbosity (SillyTavern parity): some providers accept it, the rest ignore it.
  const verbosity = Field({ label: 'Verbosity', hint: 'How long-winded the model aims to be. Only some providers accept this; the rest ignore it. Off sends nothing.' },
    Select({
      value: draft.params.verbosity || null,
      ariaLabel: 'Verbosity',
      options: [
        { value: null, label: 'Off' },
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' }
      ],
      onChange: (v) => {
        if (v) draft.params.verbosity = v; else delete draft.params.verbosity;
        onDirty();
      }
    }));
  const biasNote = draft.params.logit_bias && typeof draft.params.logit_bias === 'object'
    ? note('Logit bias came over with this preset and is sent as-is (token ids are model-specific; edit it in the preset JSON).')
    : null;
  // Lists (0.5.0, SillyTavern parity): one entry per line. Empty sends nothing.
  const listField = (key, label, hint) => {
    const text = () => (Array.isArray(draft.params[key]) ? draft.params[key].map((x) => String(x).replace(/\n/g, '\\n')).join('\n') : '');
    const area = TextArea({
      value: text(), rows: 2, maxRows: 10, autosize: true, mono: true, ariaLabel: label,
      onInput: (v) => {
        const list = v.split('\n').map((x) => x.replace(/\\n/g, '\n')).filter((x) => x !== '');
        if (list.length) draft.params[key] = list; else delete draft.params[key];
        onDirty();
      }
    });
    area.dataset.field = key;
    return Field({ label, hint, class: ['ps-field', 'ps-field--wide'] }, area);
  };
  const dynatemp = Toggle({
    checked: draft.params.dynatemp === true, label: 'Dynamic temperature',
    onChange: (b) => { if (b) draft.params.dynatemp = true; else delete draft.params.dynatemp; onDirty(); }
  });
  return [
    block('About', null,
      textField(draft, 'name', { label: 'Name', wide: false }, onDirty),
      textField(draft, 'summary', { label: 'Summary', wide: false, multiline: true, rows: 1, maxRows: 4 }, onDirty)),
    block('Parameters', 'Switched-off values are not sent, so the provider\'s own default applies.', ParamsEditor(draft, { keepEmpty: true }, onDirty), effort, verbosity, biasNote),
    block('Stop and ban', 'Stop strings end a reply where they appear. Banned strings are never written (local servers that support it).',
      listField('stop', 'Stop strings', 'One per line. Write \\n for a line break.'),
      listField('banned_strings', 'Banned strings', 'One per line. Words or phrases the model may never write (KoboldCpp, text-generation-webui).')),
    block('Advanced samplers (local servers)', 'SillyTavern\'s full sampler set. llama.cpp, KoboldCpp, text-generation-webui and TabbyAPI read these; OpenRouter takes Top A; other services ignore them. Off sends nothing.',
      ParamsEditor(draft, { keepEmpty: true, params: ADVANCED_SAMPLER_PARAMS }, onDirty),
      h('div.ps-row', null, dynatemp),
      listField('dry_sequence_breakers', 'DRY sequence breakers', 'One per line: characters that end a phrase for DRY (SillyTavern default: \\n : " *).'),
      listField('sampler_priority', 'Sampler order', 'One sampler name per line, in the order the server applies them (text-generation-webui). Empty keeps the server order.'))
  ];
}

function artStyleForm(app, draft, builtin, onDirty) {
  return [
    block('Prompt tags', 'Added to every picture prompt of a story that uses this style.',
      textField(draft, 'name', { label: 'Name', wide: false }, onDirty),
      textField(draft, 'prompt', { label: 'Style tags', hint: 'Comma-separated tags appended to the picture prompt.', multiline: true, rows: 3, mono: true }, onDirty),
      textField(draft, 'negative', { label: 'Negative tags', hint: 'What the picture should avoid (for providers that take a negative prompt).', multiline: true, rows: 3, mono: true }, onDirty))
  ];
}

/**
 * A still scene painted on a canvas (sky, hills, a lit window, a figure) for the living preview.
 * @returns {string} PNG data URL
 */
export function previewScene(width = 960, height = 600) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#0b1026');
  sky.addColorStop(0.55, '#3a2a55');
  sky.addColorStop(0.8, '#c0674a');
  sky.addColorStop(1, '#1a0f14');
  g.fillStyle = sky;
  g.fillRect(0, 0, width, height);
  const moon = g.createRadialGradient(width * 0.74, height * 0.24, 4, width * 0.74, height * 0.24, 70);
  moon.addColorStop(0, 'rgba(255,240,215,1)');
  moon.addColorStop(0.35, 'rgba(255,225,190,.55)');
  moon.addColorStop(1, 'rgba(255,225,190,0)');
  g.fillStyle = moon;
  g.fillRect(0, 0, width, height);
  const hill = (y, amp, color, phase) => {
    g.beginPath();
    g.moveTo(0, height);
    for (let x = 0; x <= width; x += 8) g.lineTo(x, y + Math.sin(x / 140 + phase) * amp + Math.sin(x / 47 + phase * 2) * amp * 0.25);
    g.lineTo(width, height);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  };
  hill(height * 0.62, 26, '#24183a', 0.4);
  hill(height * 0.72, 20, '#160f22', 2.1);
  g.fillStyle = '#0b0710';
  g.fillRect(width * 0.18, height * 0.5, width * 0.1, height * 0.3);
  g.beginPath();
  g.moveTo(width * 0.16, height * 0.5);
  g.lineTo(width * 0.23, height * 0.41);
  g.lineTo(width * 0.3, height * 0.5);
  g.fill();
  g.fillStyle = '#ffb35c';
  g.fillRect(width * 0.215, height * 0.56, width * 0.022, height * 0.05);
  g.fillStyle = '#07050a';
  g.beginPath();
  g.ellipse(width * 0.58, height * 0.66, width * 0.028, height * 0.05, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(width * 0.535, height * 0.98);
  g.quadraticCurveTo(width * 0.58, height * 0.66, width * 0.625, height * 0.98);
  g.fill();
  return c.toDataURL('image/png');
}

function livingForm(app, draft, builtin, onDirty, track) {
  let src = null;
  try { src = previewScene(); } catch { src = null; }
  const frame = LivingFrame(app, { src, preset: { ...draft }, living: true, interactive: true, fit: 'cover', label: 'Living preview' });
  track(() => frame.destroy());
  let timer = 0;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (src) frame.set({ src, preset: { ...draft } }); }, 90);
  };
  track(() => clearTimeout(timer));
  const changed = () => { refresh(); onDirty(); };
  const sliders = LIVING_PARAMS.map((p) => h('div.ps-param', { dataset: { param: p.key } },
    h('div.ps-param-top', null,
      h('span.ps-param-label', null, p.label),
      Slider({ value: Number(draft[p.key]) || 0, min: p.min, max: p.max, step: p.step, format: fmt(p.step), ariaLabel: p.label, class: 'ps-param-slider', onChange: (v) => { draft[p.key] = v; changed(); } })),
    h('p.ps-param-hint', null, p.hint)));
  const particles = Select({
    value: draft.particles || 'none', ariaLabel: 'Particles', options: AMBIENCE_IDS.map((a) => ({ value: a, label: a })),
    onChange: (v) => { draft.particles = v; changed(); }
  });
  const grade = Chips({
    options: GRADES.map((g) => ({ value: g, label: g })), value: draft.grade || 'none', required: true, size: 'sm', ariaLabel: 'Colour grade',
    onChange: (v) => { draft.grade = v; changed(); }
  });
  const ui = app.settings.ui || {};
  const hint = ui.reduceMotion
    ? ' Reduced motion is on in Settings, so the preview holds still. Switch it off to watch it move.'
    : ui.livingImages === false
      ? ' Living images are off in Settings: pictures stay still in your stories, the preview here still moves.'
      : ' Live preview. Point at it to see the depth follow you.';
  return [
    h('div.ps-living', null,
      h('div.ps-living-preview', null,
        h('div.ps-living-frame', null, frame.el),
        h('p.ps-faint', null, icon('eye', { size: 13 }), hint)),
      h('div.ps-living-controls', null,
        block('About', 'Stories pick one per scene; the Gallery lets you choose per picture.',
          textField(draft, 'name', { label: 'Name', wide: false }, onDirty)),
        block('Motion', null, h('div.ps-params', null, ...sliders)),
        block('Atmosphere', null,
          Field({ label: 'Particles', class: 'ps-field' }, particles),
          Field({ label: 'Colour grade', class: ['ps-field', 'ps-field--wide'] }, grade))))
  ];
}

function insertAt(ta, text) {
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  ta.focus();
  ta.setRangeText(text, start, end, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function taskForm(app, draft, builtin, onDirty) {
  const instruction = TextArea({
    value: str(draft.instruction), rows: 8, maxRows: 26, autosize: true, mono: true, ariaLabel: 'Instruction',
    onInput: (v) => { draft.instruction = v; renderVars(); onDirty(); }
  });
  instruction.dataset.field = 'instruction';
  const chipsEl = h('div.ps-vars');
  const unknownEl = h('p.ps-note.ps-note--warn', { hidden: true });
  const renderVars = () => {
    const v = taskVariables(draft);
    const chip = (name, global) => h('button.ps-var', {
      type: 'button', class: [global && 'is-global', v.used.includes(name) && 'is-used'], title: global ? 'Available in every prompt' : 'Filled by the app for this task',
      onClick: () => insertAt(instruction, `{{${name}}}`)
    }, `{{${name}}}`);
    chipsEl.replaceChildren(
      ...v.declared.map((n) => chip(n, false)),
      ...GLOBAL_MACROS.filter((n) => !v.declared.includes(n)).map((n) => chip(n, true)));
    unknownEl.hidden = !v.unknown.length;
    unknownEl.replaceChildren(icon('info', { size: 14 }), h('span', null, `Nothing fills ${v.unknown.map((n) => `{{${n}}}`).join(', ')}: it is sent as written.`));
  };
  renderVars();
  const sel = (key, label, options, hint) => Field({ label, hint, class: 'ps-field' }, Select({
    value: draft[key] ?? options[0].value, ariaLabel: label, options,
    onChange: (v) => { draft[key] = v; onDirty(); }
  }));
  const hasFormat = draft.format !== undefined || draft.kind === 'json';
  return [
    block('Instruction', 'What the model is asked to do for this job. Click a variable to insert it at the cursor.',
      h('div.ps-vars-wrap', null, h('span.ps-vars-label', null, 'Variables available'), chipsEl),
      Field({ label: 'Instruction', class: ['ps-field', 'ps-field--wide'] }, instruction),
      unknownEl,
      hasFormat ? textField(draft, 'format', { label: 'Answer format', hint: 'The shape the answer must take. The app reads this shape back, so keep its keys.', multiline: true, rows: 4, mono: true }, onDirty) : null),
    block('How it runs', null,
      h('div.ps-row.ps-row--4', null,
        sel('kind', 'Answer', [{ value: 'prose', label: 'Story prose' }, { value: 'text', label: 'Plain text' }, { value: 'json', label: 'Structured (JSON)' }]),
        sel('role', 'Model role', [{ value: 'writer', label: 'Writer' }, { value: 'utility', label: 'Utility' }, { value: 'vision', label: 'Vision' }], 'Which model in Settings runs it.'),
        draft.kind === 'prose' ? null : sel('context', 'Story context', [{ value: 'none', label: 'None' }, { value: 'scene', label: 'The scene' }, { value: 'digest', label: 'A digest' }]),
        draft.kind === 'prose' ? null : Field({ label: 'Rating', hint: 'Sends the story\'s content rating along.', class: 'ps-field' },
          Toggle({ checked: !!draft.rated, label: draft.rated ? 'Sent' : 'Not sent', onChange: (b) => { draft.rated = b; onDirty(); } }))),
      draft.kind === 'prose' ? note('Story prose runs through the prompt stack: the stack decides what else is sent, this instruction fills its This turn slot.', 'layers') : null),
    block('Parameters', 'Override the sampler for this job only. Off means the story\'s sampler decides.', ParamsEditor(draft, {}, onDirty))
  ];
}

function toolForm(app, draft, builtin, onDirty) {
  return [
    block('Tool', 'It appears in the Write view under Tools, beside Rewrite and Expand.',
      textField(draft, 'name', { label: 'Name', hint: 'The menu label.', wide: false }, onDirty),
      Field({ label: 'Where it appears', class: 'ps-field' }, Toggle({
        checked: !!draft.needsSelection, label: 'Only when text is selected',
        onChange: (b) => { draft.needsSelection = b; onDirty(); }
      })),
      textField(draft, 'instruction', { label: 'Instruction', hint: 'What the tool does with the selected text (or with the end of the chapter when nothing is selected). Sent through the Write: custom task prompt.', multiline: true, rows: 6 }, onDirty))
  ];
}

const FORMS = { rating: ratingForm, style: styleForm, genre: genreForm, sampler: samplerForm, artStyle: artStyleForm, livingPreset: livingForm, task: taskForm, tool: toolForm };

/**
 * The form for one preset (every kind except stacks).
 * @param {object} app
 * @param {{ kind: string, draft: object, builtin: object|null, onDirty: () => void }} opts
 * @returns {{ el: HTMLElement, destroy(): void }}
 */
export function PresetForm(app, { kind, draft, builtin, onDirty }) {
  const cleanups = [];
  const track = (fn) => cleanups.push(fn);
  const form = FORMS[kind];
  const parts = form ? form(app, draft, builtin, onDirty, track) : [note('This kind has no editor.')];
  const el = h('div.ps-form', { dataset: { kind } }, ...parts);
  return { el, destroy: () => { for (const fn of cleanups.splice(0)) fn(); } };
}

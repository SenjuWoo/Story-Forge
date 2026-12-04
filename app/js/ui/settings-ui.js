// Settings > Story defaults (rating, style, art style for new projects) and Interface (theme,
// accent, text size, reading face, typewriter, reduce motion, living images, soundscape, voice).

import { h, signal, Field, Select, Segmented, Slider, Toggle, Button, Chips, icon } from './kit.js';

function section(title, sub, ...children) {
  return h('section.set-section', null,
    h('header.set-section-head', null, h('h2.set-h', null, title), sub ? h('p.set-sub.dim', null, sub) : null),
    ...children);
}

/** Rating cards (name + summary), shared with onboarding. */
export function RatingCards(app, { value, onChange }) {
  const current = signal(value);
  return h('div.rating-cards', { role: 'radiogroup', 'aria-label': 'Rating' },
    app.presets.list('rating').map((r) => h('button.rating-card', {
      type: 'button', role: 'radio', 'aria-checked': () => String(current.get() === r.id), dataset: { rating: r.id },
      onClick: () => { current.set(r.id); onChange(r.id); }
    }, h('span.rating-name', null, r.name), h('span.rating-summary', null, r.summary || ''))));
}

/**
 * Story defaults tab.
 * @param {object} app
 */
export function defaultsPanel(app) {
  const d = app.settings.defaults;
  const save = () => app.saveSettings();
  return h('div.set-defaults', null,
    section('Rating', 'How far new stories may go. Every built-in directive stays editable in Presets.',
      RatingCards(app, { value: d.ratingId, onChange: (id) => { d.ratingId = id; save(); } })),
    section('Prose style', 'The voice new stories start with.',
      Chips({
        value: d.styleId, required: true, ariaLabel: 'Prose style',
        options: app.presets.list('style').map((s) => ({ value: s.id, label: s.name, hint: s.summary || '' })),
        onChange: (v) => { d.styleId = v; save(); }
      })),
    section('Art style', 'How pictures look in new stories.',
      Field({ label: 'Art style' }, Select({
        value: d.artStyleId, ariaLabel: 'Art style',
        options: app.presets.list('artStyle').map((a) => ({ value: a.id, label: a.name })),
        onChange: (v) => { d.artStyleId = v; save(); }
      }))),
    h('p.set-note.faint', null, 'These apply to stories you create from now on. An open story keeps its own settings (Story bible).'));
}

/** Theme choices with a swatch (also used by onboarding). */
export const THEME_OPTIONS = [
  { value: 'oled', label: 'OLED', hint: 'True black' },
  { value: 'dusk', label: 'Dusk', hint: 'Deep blue-black' },
  { value: 'ember', label: 'Ember', hint: 'Warm charcoal' },
  { value: 'paper', label: 'Paper', hint: 'Light sepia for daylight' }
];

function voiceOptions() {
  const synth = globalThis.speechSynthesis;
  const voices = synth ? synth.getVoices() : [];
  return [{ value: '', label: 'System default' }, ...voices.map((v) => ({ value: v.name, label: `${v.name} (${v.lang})` }))];
}

/**
 * Interface tab.
 * @param {object} app
 */
export function interfacePanel(app) {
  const ui = app.settings.ui;
  const save = () => app.saveSettings();
  const theme = signal(ui.themeId);
  const size = signal(Number(ui.textSize) || 18);
  const voices = signal(voiceOptions());
  const synth = globalThis.speechSynthesis;
  const onVoices = () => voices.set(voiceOptions());
  if (synth && typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', onVoices);
  const accent = signal(ui.accent || '');

  const toggle = (key, label, hint, after) => {
    const f = Field({ label, hint, inline: true }, Toggle({ checked: !!ui[key], onChange: (v) => { ui[key] = v; save(); after?.(v); } }));
    f.dataset.setting = key;
    return f;
  };
  const themeSeg = Segmented({ value: theme, ariaLabel: 'Theme', options: THEME_OPTIONS.map((t) => ({ value: t.value, label: t.label, title: t.hint })), onChange: (v) => app.theme(v) });
  themeSeg.dataset.setting = 'theme';
  const sizeSlider = Slider({
    value: size, min: 14, max: 26, step: 1, ariaLabel: 'Text size', format: (v) => `${v} px`,
    onChange: (v) => { ui.textSize = v; app.applyUi(); },
    onCommit: (v) => { ui.textSize = v; save(); }
  });
  sizeSlider.dataset.setting = 'textSize';
  const fontSeg = Segmented({
    value: ui.font === 'sans' ? 'sans' : 'serif', ariaLabel: 'Reading face',
    options: [{ value: 'serif', label: 'Serif' }, { value: 'sans', label: 'Sans' }],
    onChange: (v) => { ui.font = v; save(); }
  });
  fontSeg.dataset.setting = 'font';

  const el = h('div.set-interface', null,
    section('Look', null,
      Field({ label: 'Theme' }, themeSeg),
      h('div.set-accent', { dataset: { setting: 'accent' } },
        Field({ label: 'Accent', hint: 'By default the accent follows the open story\'s first genre.' },
          h('div.set-row', null,
            h('input.set-color', { type: 'color', value: accent.get() || '#ff7a3d', 'aria-label': 'Accent colour', onInput: (e) => { accent.set(e.target.value); ui.accent = e.target.value; app.applyUi(); }, onChange: save }),
            h('span.mono.faint', null, () => accent.get() || 'automatic'),
            Button({ label: 'Automatic', size: 'sm', variant: 'quiet', disabled: () => !accent.get(), onClick: () => { accent.set(''); ui.accent = null; save(); } }))))),
    section('Reading', 'The page where your story lives.',
      Field({ label: 'Text size' }, sizeSlider),
      Field({ label: 'Reading face' }, fontSeg),
      h('p.set-sample.read.no-lead', null, 'The lamp on the point had been dark for eleven years, and still the harbour watched it every night.'),
      toggle('typewriter', 'Typewriter', 'Streamed text arrives at a reading pace.')),
    section('Motion and sound', null,
      toggle('reduceMotion', 'Reduce motion', 'Turns off animation everywhere, including living images.'),
      toggle('livingImages', 'Living images', 'Pictures breathe, sway and drift with the pointer.'),
      toggle('soundscape', 'Soundscape', 'Synthesised rain, wind, fire and night ambience in reading views.'),
      toggle('tts', 'Narration', 'Read story text aloud with the browser\'s voices.'),
      synth ? Field({ label: 'Narration voice' }, h('div.set-row', null,
        Select({ value: ui.ttsVoice || '', options: voices, ariaLabel: 'Narration voice', onChange: (v) => { ui.ttsVoice = v; save(); } }),
        Button({ label: 'Preview', icon: 'volume', size: 'sm', variant: 'ghost', onClick: () => app.speak('The tide came in under the lighthouse, and the lamp, dark for eleven years, flickered once.') }),
        Button({ icon: 'stop', title: 'Stop narration', size: 'sm', variant: 'quiet', onClick: () => app.stopSpeaking() })))
        : h('p.set-note.faint', null, icon('info', { size: 14 }), ' This browser has no speech voices.')));

  return {
    el,
    dispose: () => {
      if (synth && typeof synth.removeEventListener === 'function') synth.removeEventListener('voiceschanged', onVoices);
      app.stopSpeaking();
    }
  };
}

/** Apply a theme without saving (onboarding previews). */
export function previewTheme(app, id) {
  app.settings.ui.themeId = id;
  app.applyUi();
}

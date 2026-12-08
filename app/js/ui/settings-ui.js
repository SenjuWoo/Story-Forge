// Settings > Story defaults (rating, style, art style for new projects) and Interface (theme,
// accent, text size, reading face, typewriter, reduce motion, living images, soundscape, and the
// Voices section: read aloud, browser voices or a speech server, the narrator, each character's
// voice, and a box to try speech input; docs/VOICE.md) and the Sound section (settings-sound.js, docs/AUDIO.md).

import { h, signal, computed, Field, Select, Segmented, Slider, Toggle, Button, Chips, TextInput, TextArea, icon } from './kit.js';
import { CONTEXT_SIZES } from './presets-data.js';
import { getKey, setKey } from '../core/settings.js';
import { normSpeech, normSpeechProviders, voiceFor, setCharacterVoice, synthesize, SPEECH_KEY_ID } from '../core/voice.js';
import { VOICE_LINES, VOICE_SERVERS } from '../data/voices.js';
import { micButton, speechInputSupported, speechInputNote, speechEnv } from './voice.js';
import { soundSection } from './settings-sound.js';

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
  // Per-mode preset defaults (0.4.8): one row per mode, the same lanes the Bible edits per story.
  // Null means the lane built-in (stacks) or the writing pick (samplers, styles, context).
  const stackOpts = (fallback) => [{ value: '', label: fallback },
    ...app.presets.list('stack').map((r) => ({ value: r.id, label: r.name }))];
  const samplerOpts = (fallback) => [{ value: '', label: fallback },
    ...app.presets.list('sampler').map((r) => ({ value: r.id, label: r.name }))];
  const styleOpts = () => [{ value: '', label: 'Same as writing style' },
    ...app.presets.list('style').map((r) => ({ value: r.id, label: r.name }))];
  const pick = (label, value, options, key) => Field({ label }, Select({
    value: value || '', ariaLabel: label, options,
    onChange: (v) => { d[key] = v || null; save(); }
  }));
  const ctxPick = (label, key) => Field({ label }, Select({
    value: d[key] || 0, ariaLabel: label, options: CONTEXT_SIZES,
    onChange: (v) => { d[key] = v || null; save(); }
  }));
  const modeRow = (label, ...cells) => h('div.set-defaults-mode', null,
    h('span.set-defaults-mode-label', null, label), ...cells);
  const modes = h('div.set-defaults-modes', null,
    modeRow('Writing',
      pick('Writing stack', d.stackId, stackOpts('Story Forge (default)'), 'stackId'),
      pick('Writing sampler', d.samplerId, samplerOpts('WooJuice (default)'), 'samplerId'),
      ctxPick('Writing context size', 'contextWrite')),
    modeRow('Chat',
      pick('Chat stack', d.chatStackId, stackOpts('WooJuice chat (default)'), 'chatStackId'),
      pick('Chat sampler', d.chatSamplerId, samplerOpts('Same as writing sampler'), 'chatSamplerId'),
      pick('Chat style', d.chatStyleId, styleOpts(), 'chatStyleId'),
      ctxPick('Chat context size', 'contextChat')),
    modeRow('Adventure',
      pick('Adventure stack', d.playStackId, stackOpts('Game master (default)'), 'playStackId'),
      pick('Adventure sampler', d.playSamplerId, samplerOpts('Same as writing sampler'), 'playSamplerId'),
      pick('Adventure style', d.playStyleId, styleOpts(), 'playStyleId'),
      ctxPick('Adventure context size', 'contextPlay')),
    modeRow('RPG mode',
      pick('RPG stack', d.rpgStackId, stackOpts('RPG game master (default)'), 'rpgStackId'),
      pick('RPG sampler', d.rpgSamplerId, samplerOpts('Same as writing sampler'), 'rpgSamplerId'),
      pick('RPG style', d.rpgStyleId, styleOpts(), 'rpgStyleId'),
      ctxPick('RPG context size', 'contextRpg')),
    modeRow('Living world',
      pick('Living world stack', d.simStackId, stackOpts('Living world (default)'), 'simStackId'),
      pick('Living world sampler', d.simSamplerId, samplerOpts('Same as writing sampler'), 'simSamplerId'),
      pick('Living world style', d.simStyleId, styleOpts(), 'simStyleId'),
      ctxPick('Living world context size', 'contextSim')),
    modeRow('Visual novel',
      pick('Visual novel stack', d.vnStackId, stackOpts('Visual novel (default)'), 'vnStackId'),
      pick('Visual novel sampler', d.vnSamplerId, samplerOpts('Same as writing sampler'), 'vnSamplerId'),
      pick('Visual novel style', d.vnStyleId, styleOpts(), 'vnStyleId'),
      ctxPick('Visual novel context size', 'contextVn')),
    modeRow('Voice calls',
      pick('Voice call sampler', d.callSamplerId, samplerOpts('Same as chat sampler'), 'callSamplerId')));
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
    section('Stacks, samplers, styles and context, by mode', 'What new stories start with in each mode. A story keeps its own picks afterwards (its Bible, "Presets by mode"); changing these never rewrites an existing story. Context size Automatic follows the preset sampler\'s size, else the model.', modes),
    h('p.set-note.faint', null, 'These apply to stories you create from now on. An open story keeps its own settings (Story bible).'));
}

/** Theme choices with a swatch (also used by onboarding). */
export const THEME_OPTIONS = [
  { value: 'oled', label: 'OLED', hint: 'True black' },
  { value: 'dusk', label: 'Dusk', hint: 'Deep blue-black' },
  { value: 'ember', label: 'Ember', hint: 'Warm charcoal' },
  { value: 'paper', label: 'Paper', hint: 'Light sepia for daylight' }
];

const voiceLabel = (v) => (v.lang ? `${v.name} (${v.lang})` : v.name);

/**
 * The Voices section: read aloud on or off, the engine (browser voices or a speech server with
 * Find and Test), the narrator's voice, reading split, speed, each character's voice with a
 * preview when a story is open, and a box to try speech input.
 * @param {object} app
 * @param {(key: string, label: string, hint: string) => HTMLElement} toggle
 * @returns {{ el: HTMLElement, dispose(): void }}
 */
export function voicesSection(app, toggle) {
  const ui = app.settings.ui;
  const save = () => app.saveSettings();
  if (!app.settings.speech) app.settings.speech = normSpeech(null);
  if (!app.settings.speechProviders || !app.settings.speechProviders.server) app.settings.speechProviders = normSpeechProviders(app.settings.speechProviders);
  const sp = app.settings.speech;
  const srv = app.settings.speechProviders.server;
  const engine = signal(sp.engine);
  const list = signal([]);
  const status = signal('');
  const found = signal(null);
  const refresh = () => list.set(typeof app.listVoices === 'function' ? app.listVoices(engine.peek()) : []);
  refresh();
  const synth = globalThis.speechSynthesis;
  if (synth && typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', refresh);
  const offVoices = typeof app.on === 'function' ? app.on('voices:changed', refresh) : null;
  if (sp.engine === 'server' && srv.baseUrl && app.refreshServerVoices) app.refreshServerVoices();

  const computeds = [];
  const track = (c) => { computeds.push(c); return c; };
  const options = (auto) => () => [{ value: '', label: auto }, ...list.get().map((v) => ({ value: v.id, label: voiceLabel(v) }))];
  const narratorNow = () => sp.narrator.voiceId || (engine.peek() === 'browser' ? ui.ttsVoice || '' : '');

  const setEngine = (v) => {
    sp.engine = v === 'server' ? 'server' : 'browser';
    sp.narrator.voiceId = '';
    engine.set(sp.engine);
    save();
    refresh();
    if (sp.engine === 'server' && srv.baseUrl && app.refreshServerVoices) app.refreshServerVoices();
  };

  const findServers = async () => {
    status.set('Looking on the usual ports...');
    found.set(null);
    const hits = await app.findVoiceServers();
    found.set(hits);
    status.set(hits.length ? '' : `No voice server answered (${VOICE_SERVERS.map((s) => `${s.name} ${s.baseUrl.split(':').pop()}`).join(', ')}). Start one, then look again.`);
  };
  const useServer = (hit) => {
    srv.kind = hit.kind;
    srv.baseUrl = hit.baseUrl;
    srv.model = hit.model || '';
    save();
    found.set(null);
    status.set(`Using ${hit.name} at ${hit.baseUrl}.`);
    if (app.refreshServerVoices) app.refreshServerVoices();
  };
  let testAudio = null;
  const testServer = async () => {
    if (!srv.baseUrl) { status.set('Enter the server address first.'); return; }
    status.set('Asking the server...');
    try {
      const listed = app.refreshServerVoices ? await app.refreshServerVoices() : { voices: [], listed: false };
      const voice = narratorNow() || (listed.voices && listed.voices[0]) || '';
      const out = await synthesize(speechEnv(app), srv, { text: VOICE_LINES.preview, voice, speed: sp.rate });
      const kb = Math.round((out.bytes.byteLength || 0) / 1024);
      status.set(`It works: ${kb} kB of audio${listed.listed ? `, ${listed.voices.length} voices listed` : ''}.`);
      testAudio?.pause();
      const url = URL.createObjectURL(new Blob([out.bytes], { type: out.mime }));
      testAudio = new Audio(url);
      testAudio.onended = () => URL.revokeObjectURL(url);
      testAudio.play().catch(() => {});
    } catch (err) {
      status.set(`The server did not answer: ${(err && err.message) || err}`);
    }
  };

  const keyInput = TextInput({
    value: getKey(SPEECH_KEY_ID, app.keyStorage || undefined), type: 'password', placeholder: 'Only if the server asks for one', ariaLabel: 'Speech server key',
    onChange: (v) => setKey(SPEECH_KEY_ID, v, app.keyStorage || undefined)
  });
  const server = h('div.set-voice-server', { hidden: () => engine.get() !== 'server' },
    Field({ label: 'Server address', hint: 'An OpenAI-compatible speech server (Kokoro, AllTalk and others) or an XTTS API server, usually on this computer.' },
      TextInput({ value: srv.baseUrl, placeholder: 'http://127.0.0.1:8880', mono: true, ariaLabel: 'Speech server address', onChange: (v) => { srv.baseUrl = String(v || '').trim().replace(/\/+$/, ''); save(); } })),
    h('div.set-row', null,
      Field({ label: 'Kind' }, Select({
        value: srv.kind, ariaLabel: 'Speech server kind', size: 'sm',
        options: [{ value: 'openai', label: 'OpenAI-compatible' }, { value: 'xtts', label: 'XTTS API server' }],
        onChange: (v) => { srv.kind = v; save(); }
      })),
      Field({ label: 'Model' }, TextInput({ value: srv.model, placeholder: 'kokoro, tts-1 ...', size: 'sm', ariaLabel: 'Speech model', onChange: (v) => { srv.model = String(v || '').trim(); save(); } }))),
    Field({ label: 'Key', hint: 'Kept with your other keys in this browser; never in stories, exports or the library.' }, keyInput),
    h('div.set-row', null,
      Button({ label: 'Find voice servers', icon: 'search', size: 'sm', class: 'set-voice-find', onClick: findServers }),
      Button({ label: 'Test', icon: 'volume', size: 'sm', class: 'set-voice-test', onClick: testServer })),
    () => {
      const hits = found.get();
      return hits && hits.length ? h('div.set-voice-found', null, hits.map((hit) => Button({
        label: `Use ${hit.name} (${hit.baseUrl})${hit.voices.length ? `, ${hit.voices.length} voices` : ''}`, size: 'sm', variant: 'ghost', onClick: () => useServer(hit)
      }))) : null;
    });

  // Each character's voice (when a story is open).
  const project = app.project && typeof app.project.peek === 'function' ? app.project.peek() : null;
  const cast = project ? (project.codex || []).filter((e) => e.type === 'character') : [];
  const castRows = cast.length ? h('div.set-voice-cast', null, cast.map((e) => {
    const auto = () => { const v = voiceFor(app, { ...e, fields: { ...(e.fields || {}), speechVoice: undefined } }); return `Automatic${v.voiceId ? ` (${v.voiceId})` : ''}`; };
    return h('div.set-voice-char', { dataset: { char: e.id } },
      h('span.set-voice-name', null, e.name || 'Unnamed'),
      Select({
        value: (e.fields && e.fields.speechVoice && e.fields.speechVoice.voiceId) || '', size: 'sm', ariaLabel: `Voice of ${e.name}`,
        options: track(computed(() => options(auto())())),
        onChange: (v) => { setCharacterVoice(e, v ? { ...(e.fields.speechVoice || {}), voiceId: v } : null); app.saveProject(); }
      }),
      Button({ icon: 'volume', title: `Hear ${e.name}`, size: 'sm', variant: 'quiet', onClick: () => app.speak(VOICE_LINES.character, { entry: e, split: 'one' }) }));
  })) : h('p.set-note.faint', null, 'Open a story to give its characters their own voices. Characters without one get a voice picked for them, by their pronouns where the voice names say.');

  // Try speech input.
  const heard = h('p.set-mic-out.dim', { 'aria-live': 'polite' }, 'Say something...');
  const mic = speechInputSupported() ? micButton(app, {
    label: 'Try speech input',
    onPartial: (t) => { heard.textContent = t; heard.classList.add('is-partial'); },
    onText: (t) => { heard.textContent = t; heard.classList.remove('is-partial'); }
  }) : null;

  const narratorSel = Select({
    value: narratorNow(), ariaLabel: 'Narrator voice', options: track(computed(() => options(engine.get() === 'browser' ? 'System default' : 'Automatic')())),
    onChange: (v) => { sp.narrator.voiceId = v; if (engine.peek() === 'browser') ui.ttsVoice = v; save(); }
  });
  const el = h('section.set-section.set-voices', { dataset: { setting: 'voices' } },
    h('header.set-section-head', null, h('h2.set-h', null, 'Voices'), h('p.set-sub.dim', null, 'Story text read aloud, a voice for every character, and speech input.')),
    toggle('tts', 'Read aloud', 'Narration and visual novel lines are read aloud.'),
    Field({ label: 'Voices from' }, Segmented({
      value: engine, ariaLabel: 'Voice engine',
      options: [{ value: 'browser', label: 'This browser' }, { value: 'server', label: 'A voice server' }],
      onChange: setEngine
    })),
    server,
    () => (engine.get() === 'browser' && !synth ? h('p.set-note.faint', null, icon('info', { size: 14 }), ' This browser has no speech voices. A voice server can read aloud instead.') : null),
    Field({ label: 'Narrator' }, h('div.set-row', null,
      narratorSel,
      Button({ label: 'Preview', icon: 'volume', size: 'sm', variant: 'ghost', onClick: () => app.speak(VOICE_LINES.preview) }),
      Button({ icon: 'stop', title: 'Stop', size: 'sm', variant: 'quiet', onClick: () => app.stopSpeaking() }))),
    Field({ label: 'Who reads a reply', hint: 'With a character speaking: their voice for the quoted lines and the narrator for the rest, or theirs for all of it.' }, Segmented({
      value: sp.split, ariaLabel: 'Who reads a reply',
      options: [{ value: 'narrator', label: 'Narrator reads the rest' }, { value: 'one', label: 'One voice per message' }],
      onChange: (v) => { sp.split = v; save(); }
    })),
    Field({ label: 'Speed' }, Slider({
      value: sp.rate, min: 0.5, max: 2, step: 0.05, ariaLabel: 'Speech speed', format: (v) => `${Number(v).toFixed(2)}x`,
      onCommit: (v) => { sp.rate = Number(v); save(); }
    })),
    h('div.set-voice-chars', null, h('h3.set-h3', null, 'Character voices'), castRows),
    h('div.set-mic', { dataset: { setting: 'mic' } },
      h('h3.set-h3', null, 'Speech input'),
      mic ? h('div.set-row', null, mic.el, heard) : h('p.set-note.faint', null, icon('info', { size: 14 }), ` ${speechInputNote()}`)),
    () => (status.get() ? h('p.set-voice-status.dim', { 'aria-live': 'polite' }, status.get()) : null));

  return {
    el,
    dispose: () => {
      if (synth && typeof synth.removeEventListener === 'function') synth.removeEventListener('voiceschanged', refresh);
      offVoices?.();
      for (const c of computeds) c.dispose();
      mic?.destroy();
      testAudio?.pause();
    }
  };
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
  const voices = voicesSection(app, toggle);
  const sound = soundSection(app); // generated music, sound effects, animated scenes
  // Custom CSS (0.5.0): applied live while typing, saved when the box loses focus.
  const css = signal(String(ui.customCss || ''));
  let cssTimer = null;
  const applyCss = (v) => { ui.customCss = v; app.applyUi(); };
  const cssBox = TextArea({
    value: css, rows: 8, maxRows: 24, autosize: true, mono: true, spellcheck: false, maxlength: 100000,
    class: 'set-css', ariaLabel: 'Custom CSS',
    placeholder: '.play-msg { font-size: 17px; }\n:root { --accent: #c86bff; }',
    onInput: (v) => { clearTimeout(cssTimer); cssTimer = setTimeout(() => applyCss(v), 250); },
    onChange: (v) => { clearTimeout(cssTimer); applyCss(v); save(); }
  });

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
      toggle('soundscape', 'Soundscape', 'Synthesised rain, wind, fire and night ambience in reading views.')),
    section('Custom CSS', 'Your own styles, applied after every built-in one, like the custom CSS box in SillyTavern. Useful hooks: :root colour tokens (--accent, --bg, --text), .play-msg, .play-msg-text, .shell-rail, .home. Open the app with ?nocss=1 to start without it.',
      h('div.set-css-wrap', { dataset: { setting: 'customCss' } },
        cssBox,
        h('div.set-row', null,
          Button({ label: 'Clear', size: 'sm', variant: 'quiet', class: 'set-css-clear', disabled: () => !css.get(), onClick: () => { css.set(''); applyCss(''); save(); } }),
          h('span.faint.mono', null, () => (css.get() ? `${css.get().length.toLocaleString('en-US')} characters` : 'empty'))))),
    voices.el,
    sound.el);

  return {
    el,
    dispose: () => {
      clearTimeout(cssTimer);
      voices.dispose();
      sound.dispose();
      app.stopSpeaking();
    }
  };
}

/** Apply a theme without saving (onboarding previews). */
export function previewTheme(app, id) {
  app.settings.ui.themeId = id;
  app.applyUi();
}

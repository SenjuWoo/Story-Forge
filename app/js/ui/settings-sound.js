// Settings > Interface > Sound (docs/AUDIO.md): scene music, sound effects and animated scenes.
// Everything is off by default and costs GPU time on this computer; the notes say how much.

import { h, signal, Field, Select, Segmented, Slider, Toggle, Button, TextInput } from './kit.js';
import { normSound } from '../core/sound-settings.js';
import { soundStatus, findMusicServer, sfxRoute, generateMusic, generateSfx } from '../core/audio-gen.js';
import { videoSupport } from '../core/images.js';
import { SOUND_LIMITS, ACE_VARIANT_ORDER, ACE_VARIANTS } from '../data/sound.js';

/**
 * The Sound section.
 * @param {object} app
 * @returns {{ el: HTMLElement, dispose(): void }}
 */
export function soundSection(app) {
  app.settings.sound = normSound(app.settings.sound);
  const so = app.settings.sound;
  const save = () => app.saveSettings();
  const lines = signal([]);
  const busy = signal(false);
  let audio = null;

  const toggle = (key, label, hint) => {
    const f = Field({ label, hint, inline: true }, Toggle({ checked: !!so[key], onChange: (v) => { so[key] = v; save(); } }));
    f.dataset.setting = `sound.${key}`;
    return f;
  };
  const slider = (key, label, [min, max], step, unit, hint) => Field({ label, hint }, Slider({
    value: so[key], min, max, step, ariaLabel: label, format: (v) => `${v}${unit}`,
    onCommit: (v) => { so[key] = Number(v); save(); }
  }));
  const volume = (key, label) => Field({ label }, Slider({
    value: Math.round(so[key] * 100), min: 0, max: 100, step: 5, ariaLabel: label, format: (v) => `${v}%`,
    onCommit: (v) => { so[key] = Number(v) / 100; save(); }
  }));

  const check = async () => {
    busy.set(true);
    lines.set(['Looking...']);
    const out = [];
    try {
      const st = await soundStatus(app.ctx, { refresh: true });
      const music = await findMusicServer(app.ctx, { refresh: true });
      out.push(music.ok ? `Music: ACE-Step 1.5 (${music.variant}) on ${music.base}.` : `Music: not available. ${music.reason}`);
      const fx = await sfxRoute(app.ctx, { refresh: true });
      out.push(fx.route === 'assetforge' ? `Sound effects: AssetForge ${st.assetforge.version} through the launcher.`
        : fx.route === 'comfyui' ? `Sound effects: Stable Audio Open on ${fx.server.base}.` : `Sound effects: not available. ${fx.reason}`);
      const v = await videoSupport(app.ctx, { refresh: true });
      out.push(v.ok ? `Animate scenes: ${v.providerId} can turn a picture into a clip (${v.models.map((m) => m.name).slice(0, 3).join(', ')}).` : `Animate scenes: not available. ${v.reason}`);
    } catch (err) {
      out.push(`The check failed: ${(err && err.message) || err}`);
    }
    lines.set(out);
    busy.set(false);
  };
  const play = (url) => { audio?.pause(); audio = new Audio(url); audio.play().catch(() => {}); };
  const tryMusic = async () => {
    busy.set(true);
    const asset = await app.task('Making a test theme', (signal) => generateMusic(app.ctx, {
      tags: 'calm fantasy tavern, lute, soft hand drums, warm, cozy, instrumental', seconds: SOUND_LIMITS.musicSeconds[0], bpm: 96, key: 'D major', signal
    })).catch(() => null);
    busy.set(false);
    if (asset) { lines.set([`Test theme: ${asset.meta.seconds} s in ${asset.meta.took} s (${asset.model}).`]); play(asset.dataUrl); }
  };
  const tryFx = async () => {
    busy.set(true);
    const asset = await app.task('Making a test sound effect', (signal) => generateSfx(app.ctx, {
      prompt: 'A heavy wooden door slams shut in a stone hall, one loud hit, short echo', seconds: 2, takes: 1, signal
    })).catch(() => null);
    busy.set(false);
    if (asset) { lines.set([`Test effect: ${asset.meta.seconds} s in ${asset.meta.took} s (${asset.provider}).`]); play(asset.dataUrl); }
  };

  const el = h('section.set-section.set-sound', { dataset: { setting: 'sound' } },
    h('header.set-section-head', null, h('h2.set-h', null, 'Sound'),
      h('p.set-sub.dim', null, 'Music and sound effects made on this computer for Play, and scene pictures that move. All off until you turn them on; each runs on your graphics card, one job at a time.')),
    h('h3.set-h3', null, 'Scene music'),
    toggle('music', 'Scene music', 'A theme for each scene (place and mood), made once and kept with the story. Needs ComfyUI with ACE-Step 1.5. A 30 s theme took about 9 s on an RTX 4080-class card, model load included.'),
    slider('musicSeconds', 'Length', SOUND_LIMITS.musicSeconds, 5, ' s', 'Longer themes take longer to make; 30 s is plenty under reading.'),
    toggle('musicLoop', 'Loop', 'Asks for a seamless loop and repeats it; off plays the theme once per scene.'),
    Field({ label: 'Model variant' }, Select({
      value: so.musicVariant, ariaLabel: 'Music model variant', size: 'sm',
      options: [{ value: 'auto', label: 'Automatic (the one installed, all-in-one first)' }, ...ACE_VARIANT_ORDER.map((id) => ({ value: id, label: (ACE_VARIANTS[id] && ACE_VARIANTS[id].title) || id }))],
      onChange: (v) => { so.musicVariant = v; save(); }
    })),
    Field({ label: 'ComfyUI address', hint: 'Empty: the picture ComfyUI, else the first that answers on 8188 or 7820-7832.' },
      TextInput({ value: so.comfyUrl, placeholder: 'http://127.0.0.1:8188', mono: true, ariaLabel: 'ComfyUI address for music', onChange: (v) => { so.comfyUrl = String(v || '').trim().replace(/\/+$/, ''); save(); } })),
    volume('musicVolume', 'Music volume'),
    h('h3.set-h3', null, 'Sound effects'),
    toggle('sfx', 'Sound effects', 'Sounds written into replies (*the door shuts with a hard —SLAM—*, CAPS like CRASH inside narration) are made once per sound and played from then on. A new sound takes far longer than reading (the first one took about 85 s with the model loading), so the first time it plays late or next time; repeats are instant. Adds a "Sound for this" button to replies.'),
    slider('sfxSeconds', 'Length', SOUND_LIMITS.sfxSeconds, 1, ' s'),
    slider('sfxPerReply', 'Sounds per reply', SOUND_LIMITS.sfxPerReply, 1, ''),
    slider('sfxTakes', 'Takes', SOUND_LIMITS.sfxTakes, 1, '', 'AssetForge makes this many and keeps the best; each take costs the full time again.'),
    Field({ label: 'Made by' }, Segmented({
      value: so.sfxRoute, ariaLabel: 'Sound effects route',
      options: [{ value: 'auto', label: 'Automatic' }, { value: 'assetforge', label: 'AssetForge' }, { value: 'comfyui', label: 'ComfyUI (Stable Audio Open)' }],
      onChange: (v) => { so.sfxRoute = v; save(); }
    })),
    volume('sfxVolume', 'Effects volume'),
    h('h3.set-h3', null, 'Animated scenes'),
    (() => {
      const f = Field({
        label: 'Animate scenes',
        hint: 'Living: the scene picture reacts to the story the way a living wallpaper does: lightning flashes the sky, a —SLAM— shakes the frame, rain starts falling, the lights go out, water ripples, lamps glow. No GPU job, nothing to install (needs Living images on). Living + clips: also a short picture-to-video clip in place of a fresh still; needs SwarmUI with an image-to-video model or a ComfyUI video workflow, takes a minute or more and waits behind every other job. Reduce motion stills the flashes, shakes and clips.'
      }, Segmented({
        value: so.animate, ariaLabel: 'Animate scenes',
        options: [{ value: 'living', label: 'Living' }, { value: 'video', label: 'Living + clips' }, { value: 'off', label: 'Off' }],
        onChange: (v) => { so.animate = v; save(); }
      }));
      f.dataset.setting = 'sound.animate';
      return f;
    })(),
    h('div.set-row', null,
      Button({ label: 'Check', icon: 'search', size: 'sm', class: 'set-sound-check', disabled: () => busy.get(), onClick: check }),
      Button({ label: 'Try a theme', icon: 'music', size: 'sm', variant: 'ghost', class: 'set-sound-music', disabled: () => busy.get(), onClick: tryMusic }),
      Button({ label: 'Try an effect', icon: 'zap', size: 'sm', variant: 'ghost', class: 'set-sound-fx', disabled: () => busy.get(), onClick: tryFx })),
    () => (lines.get().length ? h('div.set-sound-status.dim', { 'aria-live': 'polite' }, lines.get().map((t) => h('p', null, t))) : null),
    h('p.set-note.faint', null, 'Setup: AssetForge (`assetforge audio-setup sfx`) for sound effects; comfy-forge (`Install-MusicModels.ps1`) for the ACE-Step music model. See docs/AUDIO.md.'));

  return { el, dispose: () => { audio?.pause(); } };
}

// settings.sound, normalised (docs/AUDIO.md "Settings"). Separate from audio-gen.js so schema.js
// can use it without pulling in the network code. DOM-free.

import { SOUND_DEFAULTS, SOUND_LIMITS, ACE_VARIANTS, ANIMATE_MODES } from '../data/sound.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const numIn = (v, [lo, hi], d) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};
const unit = (v, d) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d;
};

/**
 * Normalised `settings.sound` (unknown keys kept, so a newer version's fields survive).
 * @param {unknown} s
 * @returns {typeof SOUND_DEFAULTS}
 */
export function normSound(s) {
  const o = isObj(s) ? s : {};
  const d = SOUND_DEFAULTS;
  const url = typeof o.comfyUrl === 'string' ? o.comfyUrl.trim().replace(/\/+$/, '') : '';
  return {
    ...o,
    music: o.music === true,
    musicSeconds: numIn(o.musicSeconds, SOUND_LIMITS.musicSeconds, d.musicSeconds),
    musicLoop: o.musicLoop === true,
    musicVariant: o.musicVariant === 'auto' || Object.prototype.hasOwnProperty.call(ACE_VARIANTS, o.musicVariant) ? o.musicVariant : d.musicVariant,
    musicVolume: unit(o.musicVolume, d.musicVolume),
    comfyUrl: /^https?:\/\/[^\s]+$/i.test(url) ? url : '',
    sfx: o.sfx === true,
    sfxSeconds: numIn(o.sfxSeconds, SOUND_LIMITS.sfxSeconds, d.sfxSeconds),
    sfxTakes: numIn(o.sfxTakes, SOUND_LIMITS.sfxTakes, d.sfxTakes),
    sfxPerReply: numIn(o.sfxPerReply, SOUND_LIMITS.sfxPerReply, d.sfxPerReply),
    sfxRoute: ['auto', 'assetforge', 'comfyui'].includes(o.sfxRoute) ? o.sfxRoute : d.sfxRoute,
    sfxVolume: unit(o.sfxVolume, d.sfxVolume),
    // true from a 0.4.0 build before living scenes meant clips
    animate: o.animate === true ? 'video' : ANIMATE_MODES.includes(o.animate) ? o.animate : d.animate
  };
}

/** The sound settings of an app settings object (normalised copy). */
export function soundSettings(settings) {
  return normSound(settings && settings.sound);
}

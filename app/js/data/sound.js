// Generated sound and animated scenes (core/audio-gen.js, core/sound-cues.js, ui/play-sound.js,
// docs/AUDIO.md). Plain data: defaults, the ACE-Step 1.5 variants, the Stable Audio Open graph
// values and the words the cue reader skips.

// settings.sound. Everything is off until the owner turns it on; nothing runs without a backend
// that answered. Lengths are short on purpose: a local music model is heavy on the GPU.
//   music          scene music on / off
//   musicSeconds   length of one scene theme (15 to 120 seconds)
//   musicLoop      shape the theme so it can repeat without a seam (adds loop words to the tags)
//   musicVariant   'auto' = the first ACE-Step variant the server has, in ACE_VARIANT_ORDER
//   musicVolume    0 to 1
//   comfyUrl       the ComfyUI that makes music ('' = look on the usual ports)
//   sfx            sound effects read from replies on / off
//   sfxSeconds     length of one effect (1 to 10 seconds)
//   sfxTakes       takes per effect (AssetForge keeps the one CLAP scores best; each take costs the same)
//   sfxPerReply    at most this many new effects are made per reply
//   sfxRoute       'auto' (AssetForge, else ComfyUI with Stable Audio Open), 'assetforge', 'comfyui'
//   sfxVolume      0 to 1
//   animate        how scene pictures move: 'living' (the living picture reacts to the story: lightning,
//                  impacts, rain starting, lights going out; no GPU job), 'video' (that plus a short
//                  picture-to-video clip in place of the still, needs a video model), 'off'
export const SOUND_DEFAULTS = {
  music: false, musicSeconds: 30, musicLoop: false, musicVariant: 'auto', musicVolume: 0.45, comfyUrl: '',
  sfx: false, sfxSeconds: 3, sfxTakes: 1, sfxPerReply: 2, sfxRoute: 'auto', sfxVolume: 0.8,
  animate: 'living'
};
export const ANIMATE_MODES = ['living', 'video', 'off'];

export const SOUND_LIMITS = {
  musicSeconds: [15, 120], sfxSeconds: [1, 10], sfxTakes: [1, 4], sfxPerReply: [1, 4]
};

// Where a ComfyUI usually answers: standalone 8188, SwarmUI's own ComfyUI backend from 7820 up.
export const COMFY_AUDIO_PORTS = [8188, 7820, 7821, 7822, 7823, 7824, 7825, 7826, 7827, 7828, 7829, 7830, 7831, 7832];

// ACE-Step 1.5 through ComfyUI. One row per Comfy-Org template (the same rows comfy-forge's
// music tool is tested against). loader 'checkpoint' = one all-in-one file; 'split' = a
// diffusion model, two text encoders and a VAE.
export const ACE_VARIANTS = {
  aio: { title: 'Turbo, all-in-one checkpoint', loader: 'checkpoint', checkpoint: 'ace_step_1.5_turbo_aio.safetensors', steps: 8, cfg: 1.0, shift: 3 },
  turbo: { title: 'Turbo, split files (0.6B + 1.7B text encoders)', loader: 'split', unet: 'acestep_v1.5_turbo.safetensors', clip: ['qwen_0.6b_ace15.safetensors', 'qwen_1.7b_ace15.safetensors'], vae: 'ace_1.5_vae.safetensors', steps: 8, cfg: 1.0, shift: 3 },
  'turbo-4b': { title: 'Turbo, split files (0.6B + 4B text encoders)', loader: 'split', unet: 'acestep_v1.5_turbo.safetensors', clip: ['qwen_0.6b_ace15.safetensors', 'qwen_4b_ace15.safetensors'], vae: 'ace_1.5_vae.safetensors', steps: 8, cfg: 1.0, shift: 3 },
  'xl-turbo': { title: 'XL turbo (4B text encoder)', loader: 'split', unet: 'acestep_v1.5_xl_turbo_bf16.safetensors', clip: ['qwen_0.6b_ace15.safetensors', 'qwen_4b_ace15.safetensors'], vae: 'ace_1.5_vae.safetensors', steps: 8, cfg: 1.0, shift: 3 },
  'xl-sft': { title: 'XL SFT, best quality (50 steps)', loader: 'split', unet: 'acestep_v1.5_xl_sft_bf16.safetensors', clip: ['qwen_0.6b_ace15.safetensors', 'qwen_4b_ace15.safetensors'], vae: 'ace_1.5_vae.safetensors', steps: 50, cfg: 7.0, shift: 3, topP: 1.0 },
  'xl-base': { title: 'XL base (50 steps)', loader: 'split', unet: 'acestep_v1.5_xl_base_bf16.safetensors', clip: ['qwen_0.6b_ace15.safetensors', 'qwen_4b_ace15.safetensors'], vae: 'ace_1.5_vae.safetensors', steps: 50, cfg: 6.0, shift: 3 }
};
// 'auto' tries these in order: the cheap turbo files first (scene music is short and frequent).
export const ACE_VARIANT_ORDER = ['aio', 'turbo', 'turbo-4b', 'xl-turbo', 'xl-sft', 'xl-base'];
// The prompt-encoder values the templates ship with (TextEncodeAceStepAudio1.5).
export const ACE_ENCODER_DEFAULTS = { cfg_scale: 2.0, temperature: 0.85, top_p: 0.9, top_k: 0, min_p: 0.0 };
// Nodes every ACE-Step 1.5 graph needs; a ComfyUI without them cannot make music.
export const ACE_NODES = ['TextEncodeAceStepAudio1.5', 'EmptyAceStep1.5LatentAudio', 'ModelSamplingAuraFlow', 'ConditioningZeroOut', 'KSampler', 'VAEDecodeAudio'];
export const ACE_INSTRUMENTAL = '[Instrumental]';
export const ACE_KEY_ROOTS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
export const ACE_TIME_SIGNATURES = ['2', '3', '4', '6'];
// mp3 V0: small enough to keep in the library (about 1 MB for 30 s), plays in every browser.
export const MUSIC_FORMAT = { format: 'mp3', quality: 'V0', mime: 'audio/mpeg' };
// Words added to the tags when the owner asks for a theme that repeats without a seam.
export const MUSIC_LOOP_TAGS = 'seamless loop, steady groove, no intro, no fade out, no ending';

// Scene music without a model to write the tags (offline, or the model failed): the scene's
// ambience (ui/play-logic.js ambienceFor) picks a style. Every value is plain ACE-Step tags.
export const MUSIC_MOODS = {
  rain: { tags: 'melancholic piano, soft strings, slow, rainy night, intimate', bpm: 72, key: 'D minor' },
  embers: { tags: 'warm acoustic guitar, low cello, fireside, gentle, cosy', bpm: 84, key: 'G major' },
  snow: { tags: 'sparse celesta, airy pads, cold, still, wintry', bpm: 66, key: 'E minor' },
  dust: { tags: 'quiet ambient pads, soft piano, calm, understated', bpm: 76, key: 'C major' },
  fog: { tags: 'dark ambient drone, low strings, mysterious, tense, uneasy', bpm: 60, key: 'C minor' },
  stars: { tags: 'dreamy synth pads, gentle arpeggio, wonder, floating', bpm: 80, key: 'A major' },
  fireflies: { tags: 'soft night ambience, gentle harp, warm, tender, slow', bpm: 70, key: 'F major' },
  petals: { tags: 'light romantic piano, flute, airy strings, sweet, longing', bpm: 88, key: 'Bb major' },
  neon: { tags: 'synthwave, pulsing bass, analog synths, neon city night, driving', bpm: 104, key: 'F# minor' },
  ash: { tags: 'ominous low brass, war drums, desolate, grim, heavy', bpm: 78, key: 'B minor' }
};

// Stable Audio Open 1.0 through ComfyUI (optional route for sound effects). The values are the
// ones the Comfy-Org template uses; the graph is built only when the server lists a Stable Audio
// checkpoint and a T5 text encoder for CLIPLoader (type 'stable_audio'). Not run on a real model yet.
export const STABLE_AUDIO = {
  checkpoint: /stable[-_ ]?audio/i,
  textEncoder: /t5[-_]?base/i,
  nodes: ['CheckpointLoaderSimple', 'CLIPLoader', 'CLIPTextEncode', 'ConditioningStableAudio', 'EmptyLatentAudio', 'KSampler', 'VAEDecodeAudio'],
  steps: 50, cfg: 4.98, sampler: 'dpmpp_3m_sde_gpu', scheduler: 'exponential', maxSeconds: 47
};

// Sound effects through AssetForge (`assetforge run audio-sfx`, MOSS-SoundEffect v2), launched by
// the Story Forge launcher (POST /api/sound/sfx). Format ogg, mono, peak-levelled (AssetForge's
// own defaults). Each take costs about the same whatever its length.
export const SFX_FORMAT = { format: 'ogg', mime: 'audio/ogg' };

// Cue reading (core/sound-cues.js). Capital words that are not sounds.
export const CUE_STOPWORDS = [
  'OK', 'OKAY', 'TV', 'FBI', 'CIA', 'NSA', 'CEO', 'USA', 'UK', 'EU', 'NPC', 'NPCS', 'HP', 'MP', 'XP', 'AI', 'DNA', 'ID', 'IDS', 'PC', 'GPS',
  'ATM', 'DJ', 'MC', 'VIP', 'ASAP', 'RSVP', 'SOS', 'LOL', 'OMG', 'WTF', 'AM', 'PM', 'NO', 'YES', 'NOT', 'NEVER', 'ALL', 'NOW', 'STOP',
  'YOU', 'YOUR', 'HER', 'HIS', 'HIM', 'SHE', 'THEY', 'THEM', 'THE', 'AND', 'BUT', 'WHAT', 'WHY', 'HOW', 'WHO', 'MINE', 'GOD',
  'PLEASE', 'HELP', 'RUN', 'GO', 'WAIT', 'MORE', 'VERY', 'REALLY', 'ONLY', 'JUST', 'EVER', 'ANY', 'EVERY', 'MUST', 'WILL'
];
// Cues per message at most (the reply's first ones win).
export const CUE_MAX = 4;

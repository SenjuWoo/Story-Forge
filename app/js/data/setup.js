// Setup data (core/setup.js): how a text model is picked from a local server's list when none is
// loaded, and the plain words the setup screens use. Plain data; patterns are case-insensitive
// regular expression sources matched against the model id.

/**
 * Model name hints. A model whose id matches an `avoid` pattern is never picked; the rest score the
 * weights of every `prefer` pattern they match, plus `sizeBonus` when the id says a size inside
 * `goodSizeB` (billions of parameters). Ids that say a size under `minSizeB` are skipped. Ties keep
 * the server's order.
 */
export const MODEL_HINTS = Object.freeze({
  avoid: Object.freeze([
    'embed', 'rerank', 'bge-', 'e5-', 'minilm', 'whisper', 'tts', 'kokoro', 'audio', 'speech', 'clip',
    'siglip', 'vision-encoder', 'mmproj', 'guard', 'moderation', 'classifier', 'ocr', 'stable-diffusion', 'sdxl', 'flux'
  ]),
  prefer: Object.freeze([
    { pattern: 'rp|roleplay|role-play', weight: 5 },
    { pattern: 'cydonia|magnum|stheno|euryale|lumimaid|rocinante|unslop|mytho|midnight|nemomix|celeste|anubis|behemoth|skyfall', weight: 5 },
    { pattern: 'instruct|chat|-it(?![a-z])|hermes|dolphin', weight: 3 },
    { pattern: 'mistral-nemo|nemo|mistral-small|gemma|llama-?3|qwen|glm|deepseek', weight: 2 },
    { pattern: '(?<![a-z])base(?![a-z])', weight: -4 }
  ]),
  minSizeB: 3,
  goodSizeB: Object.freeze([7, 40]),
  sizeBonus: 2
});

/** Plain words for the setup screens, with the technical term where it helps (SPEC 6.21). */
export const SETUP_WORDS = Object.freeze({
  words: 'Words',
  pictures: 'Pictures',
  voice: 'Voice',
  critic: 'Second opinion',
  reader: 'Picture reader',
  wordsHint: 'where the words come from (the text model)',
  picturesHint: 'who paints portraits, scenes and covers (the image model)',
  voiceHint: 'who reads the story aloud (text to speech)',
  noLauncher: 'Story Forge was opened without its launcher, so programs on this PC cannot be found. The free route works now; start StoryForge.cmd to use LM Studio, Ollama, SwarmUI and the like.',
  browserVoice: 'your browser\'s voice',
  freeText: 'AI Horde: free, no account (volunteer GPUs; a reply can take a minute)',
  freePictures: 'Pollinations: free and online',
  demoText: 'the offline demo (no internet and no model found)'
});

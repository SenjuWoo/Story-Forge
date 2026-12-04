// Everything visual: art styles for image prompts, sprite expressions, manga page layouts and the
// living-image presets that make a still picture move.

// prompt = appended to every image prompt; tags = the same look as booru-style tags, used when the
// picture settings speak the 'tags' prompt dialect; negative = sent where the provider supports it.
export const ART_STYLES = [
  { id: 'anime', name: 'Anime', prompt: 'anime illustration, clean line art, cel shading, expressive eyes, detailed background, vivid colour', tags: 'anime coloring, cel shading, clean lineart, vivid colors, detailed background', negative: 'photo, 3d render, blurry, extra fingers, text, watermark' },
  { id: 'manga-ink', name: 'Manga ink', prompt: 'black and white manga panel, ink line art, screentone shading, dynamic composition, high contrast', tags: 'monochrome, greyscale, manga, screentones, ink lineart, high contrast', negative: 'colour, photo, 3d render, blurry, text, watermark' },
  { id: 'manga-color', name: 'Colour manga', prompt: 'full colour manga page art, bold ink outlines, flat colours with soft gradients, dramatic lighting, cinematic framing', tags: 'manga, bold outlines, flat color, soft gradient, dramatic lighting', negative: 'photo, 3d render, blurry, text, watermark' },
  { id: 'painterly', name: 'Painterly', prompt: 'digital painting, visible brushwork, rich colour, dramatic light, concept art quality', tags: 'painterly, digital painting, visible brushstrokes, dramatic lighting, concept art', negative: 'photo, flat colour, blurry, text, watermark' },
  { id: 'dark-oil', name: 'Dark fantasy oil', prompt: 'dark fantasy oil painting, chiaroscuro, muted earth palette with one saturated accent, heavy atmosphere, baroque composition', tags: 'oil painting (medium), dark fantasy, chiaroscuro, muted colors, dark atmosphere', negative: 'bright cartoon, photo, text, watermark' },
  { id: 'photoreal', name: 'Photoreal', prompt: 'photorealistic, cinematic still, 35mm, shallow depth of field, natural light, film grain', tags: 'photorealistic, realistic, cinematic lighting, depth of field, film grain', negative: 'illustration, cartoon, anime, deformed, text, watermark' },
  { id: 'comic', name: 'Western comic', prompt: 'comic book art, bold inks, halftone shading, saturated colour, dynamic foreshortening', tags: 'western comics (style), bold lineart, halftone, saturated colors, foreshortening', negative: 'photo, 3d render, blurry, text, watermark' },
  { id: 'noir', name: 'Noir', prompt: 'film noir, black and white, hard shadows, venetian blind light, wet streets, smoke', tags: 'film noir, monochrome, greyscale, hard shadows, venetian blinds, smoke', negative: 'colour, cartoon, text, watermark' },
  { id: 'watercolor', name: 'Watercolour', prompt: 'watercolour illustration, soft washes, paper texture, loose edges, gentle light', tags: 'watercolor (medium), traditional media, soft colors, paper texture', negative: 'photo, 3d render, harsh lines, text, watermark' },
  { id: 'pixel', name: 'Pixel art', prompt: 'detailed pixel art, 16-bit, limited palette, crisp pixels, atmospheric lighting', tags: 'pixel art, 16-bit, limited palette', negative: 'photo, blurry, smooth gradients, text, watermark' },
  { id: 'neon', name: 'Neon cyberpunk', prompt: 'cyberpunk illustration, neon signage, rain-slick streets, magenta and cyan rim light, dense city detail', tags: 'cyberpunk, neon lights, rain, wet street, magenta rim light, cyan rim light, cityscape', negative: 'daylight, pastoral, text, watermark' },
  { id: 'storybook', name: 'Storybook', prompt: 'storybook illustration, gouache, warm palette, charming detail, soft vignette', tags: 'storybook illustration, gouache (medium), warm colors, vignette', negative: 'photo, 3d render, text, watermark' }
];
export const DEFAULT_ART_STYLE_ID = 'anime';

// Framing added per image purpose (prompt in sentences, tags for the 'tags' dialect).
export const IMAGE_FRAMES = {
  portrait: { width: 768, height: 1024, prompt: 'character portrait, upper body, facing viewer, plain dark background, centred, soft rim light', tags: 'solo, upper body, looking at viewer, simple background, dark background, rim lighting' },
  bust: { width: 768, height: 1024, prompt: 'character bust from the waist up, facing viewer, centred, simple flat dark background, even lighting, no other people', tags: 'solo, cowboy shot, looking at viewer, simple background, dark background, even lighting' },
  sprite: { width: 768, height: 1152, prompt: 'full body character standing, centred, simple flat dark background, even lighting, no other people', tags: 'solo, full body, standing, looking at viewer, simple background, dark background, even lighting' },
  background: { width: 1280, height: 720, prompt: 'scenery, wide establishing shot, no people, detailed environment, atmospheric perspective', tags: 'scenery, no humans, wide shot, detailed background, atmospheric perspective' },
  scene: { width: 1216, height: 832, prompt: 'cinematic wide shot, strong composition', tags: 'cinematic angle, wide shot, dynamic composition' },
  cover: { width: 832, height: 1216, prompt: 'book cover illustration, striking central image, room for a title', tags: 'cover art, cover page, dramatic composition, negative space' },
  // One picture per panel. A tag model reads "comic" as "draw a page of panels", so the tags ask
  // for a single illustration and the negative rules out grids, sheets and lettering.
  panel: { width: 1024, height: 1024, prompt: 'single illustration, clear staging, no speech bubbles, no text', tags: 'dynamic angle, cinematic composition',
    negative: '4koma, multiple panels, multiple views, character sheet, grid, collage, split screen, speech bubble, text, watermark' }
};

// Sprite expressions for visual novels. tags = added to the character's visual line; booru = the same
// expression as booru-style tags for the 'tags' prompt dialect.
export const EXPRESSIONS = [
  { id: 'neutral', name: 'Neutral', tags: 'calm neutral expression', booru: 'expressionless, closed mouth' },
  { id: 'happy', name: 'Happy', tags: 'warm smile, bright eyes', booru: 'smile, happy, open mouth' },
  { id: 'sad', name: 'Sad', tags: 'downcast eyes, sad expression', booru: 'sad, frown, downcast eyes' },
  { id: 'angry', name: 'Angry', tags: 'angry glare, clenched jaw', booru: 'angry, glaring, clenched teeth' },
  { id: 'surprised', name: 'Surprised', tags: 'wide eyes, parted lips, surprised', booru: 'surprised, wide-eyed, open mouth' },
  { id: 'flustered', name: 'Flustered', tags: 'blushing, flustered, averted gaze', booru: 'blush, embarrassed, looking away' },
  { id: 'smug', name: 'Smug', tags: 'smug half smile, raised eyebrow', booru: 'smug, smirk, raised eyebrow' },
  { id: 'afraid', name: 'Afraid', tags: 'frightened, tense, pale', booru: 'scared, worried, pale skin' },
  { id: 'heated', name: 'Heated', tags: 'flushed, half-lidded eyes, parted lips', booru: 'blush, half-closed eyes, parted lips, heavy breathing' },
  { id: 'tired', name: 'Tired', tags: 'tired eyes, slumped shoulders', booru: 'tired, half-closed eyes, slouching' }
];

// Manga page layouts on a 6 x 6 grid. Each panel: [colStart, rowStart, colSpan, rowSpan] (1-based).
// `tilt` panels get a slanted edge in the renderer. Reading order is the array order.
export const MANGA_LAYOUTS = [
  { id: 'splash', name: 'Splash', use: 'one huge moment', panels: [[1, 1, 6, 6]] },
  { id: 'two-tier', name: 'Two tiers', use: 'setup and payoff', panels: [[1, 1, 6, 3], [1, 4, 6, 3]] },
  { id: 'three-tier', name: 'Three tiers', use: 'steady conversation or travel', panels: [[1, 1, 6, 2], [1, 3, 6, 2], [1, 5, 6, 2]] },
  { id: 'big-top', name: 'Big top, three below', use: 'establish, then react', panels: [[1, 1, 6, 4], [1, 5, 2, 2], [3, 5, 2, 2], [5, 5, 2, 2]] },
  { id: 'big-bottom', name: 'Three above, big bottom', use: 'build to a reveal', panels: [[1, 1, 2, 2], [3, 1, 2, 2], [5, 1, 2, 2], [1, 3, 6, 4]] },
  { id: 'l-shape', name: 'Tall and two', use: 'a figure against two beats', panels: [[1, 1, 3, 6], [4, 1, 3, 3], [4, 4, 3, 3]] },
  { id: 'four-grid', name: 'Four grid', use: 'even rhythm, quiet beats', panels: [[1, 1, 3, 3], [4, 1, 3, 3], [1, 4, 3, 3], [4, 4, 3, 3]] },
  { id: 'action-five', name: 'Action five', use: 'fast exchange', panels: [[1, 1, 4, 2], [5, 1, 2, 2], [1, 3, 2, 2], [3, 3, 4, 2], [1, 5, 6, 2]], tilt: true },
  { id: 'six-grid', name: 'Six grid', use: 'dense dialogue', panels: [[1, 1, 3, 2], [4, 1, 3, 2], [1, 3, 3, 2], [4, 3, 3, 2], [1, 5, 3, 2], [4, 5, 3, 2]] },
  { id: 'inset', name: 'Wide with inset', use: 'a place and a detail', panels: [[1, 1, 6, 6], [4, 4, 3, 3]], inset: true }
];

// Living-image presets: how a still picture moves. The renderer (ui/living.js) layers these.
//   depth     fake-depth parallax strength (0..1), follows the pointer and a slow idle drift
//   breathe   slow vertical swell of the image centre (0..1), reads as breathing or heat haze
//   sway      horizontal wave on the upper part of the image (hair, cloth, foliage) (0..1)
//   zoom      slow push-in or pull-out per cycle (0..0.2)
//   flicker   light flicker amount (candles, neon, fire) (0..1)
//   particles ambience id (see AMBIENCE)
//   grade     colour grade: none | warm | cold | noir | neon | dusk
export const LIVING_PRESETS = [
  { id: 'still', name: 'Still', depth: 0, breathe: 0, sway: 0, zoom: 0, flicker: 0, particles: 'none', grade: 'none' },
  { id: 'gentle', name: 'Gentle', depth: 0.35, breathe: 0.25, sway: 0.15, zoom: 0.04, flicker: 0, particles: 'dust', grade: 'none' },
  { id: 'portrait', name: 'Portrait', depth: 0.3, breathe: 0.45, sway: 0.3, zoom: 0.03, flicker: 0, particles: 'none', grade: 'none' },
  { id: 'windy', name: 'Windy', depth: 0.4, breathe: 0.15, sway: 0.7, zoom: 0.03, flicker: 0, particles: 'petals', grade: 'none' },
  { id: 'firelit', name: 'Firelit', depth: 0.35, breathe: 0.3, sway: 0.15, zoom: 0.05, flicker: 0.6, particles: 'embers', grade: 'warm' },
  { id: 'storm', name: 'Storm', depth: 0.45, breathe: 0.1, sway: 0.5, zoom: 0.06, flicker: 0.35, particles: 'rain', grade: 'cold' },
  { id: 'winter', name: 'Winter', depth: 0.35, breathe: 0.2, sway: 0.2, zoom: 0.03, flicker: 0, particles: 'snow', grade: 'cold' },
  { id: 'neon-night', name: 'Neon night', depth: 0.45, breathe: 0.1, sway: 0.1, zoom: 0.05, flicker: 0.45, particles: 'neon', grade: 'neon' },
  { id: 'dread', name: 'Dread', depth: 0.5, breathe: 0.5, sway: 0.1, zoom: 0.09, flicker: 0.25, particles: 'fog', grade: 'noir' },
  { id: 'cosmic', name: 'Cosmic', depth: 0.5, breathe: 0.15, sway: 0.05, zoom: 0.07, flicker: 0, particles: 'stars', grade: 'dusk' },
  { id: 'dreamy', name: 'Dreamy', depth: 0.4, breathe: 0.35, sway: 0.35, zoom: 0.05, flicker: 0, particles: 'fireflies', grade: 'dusk' },
  { id: 'aftermath', name: 'Aftermath', depth: 0.3, breathe: 0.2, sway: 0.1, zoom: 0.04, flicker: 0.1, particles: 'ash', grade: 'noir' }
];

// Particle ambiences. count is per megapixel of canvas; speed in canvas heights per second.
export const AMBIENCE = {
  none: null,
  dust: { count: 40, size: [0.6, 2], speed: [0.005, 0.02], drift: 0.02, dir: 'float', color: '255,244,220', alpha: [0.1, 0.45], glow: false },
  embers: { count: 55, size: [1, 3], speed: [0.04, 0.12], drift: 0.05, dir: 'up', color: '255,140,50', alpha: [0.3, 0.9], glow: true },
  ash: { count: 60, size: [1, 3], speed: [0.02, 0.06], drift: 0.04, dir: 'down', color: '170,170,170', alpha: [0.15, 0.5], glow: false },
  rain: { count: 220, size: [1, 1.6], speed: [0.9, 1.5], drift: 0.12, dir: 'rain', color: '170,200,255', alpha: [0.15, 0.4], glow: false },
  snow: { count: 120, size: [1, 3.5], speed: [0.05, 0.14], drift: 0.05, dir: 'down', color: '255,255,255', alpha: [0.3, 0.85], glow: false },
  petals: { count: 35, size: [3, 6], speed: [0.05, 0.12], drift: 0.12, dir: 'down', color: '255,170,200', alpha: [0.4, 0.85], glow: false },
  fireflies: { count: 26, size: [1.5, 3], speed: [0.004, 0.015], drift: 0.03, dir: 'float', color: '200,255,120', alpha: [0.2, 0.95], glow: true },
  stars: { count: 90, size: [0.6, 1.8], speed: [0.001, 0.004], drift: 0.002, dir: 'float', color: '220,230,255', alpha: [0.2, 0.9], glow: true },
  fog: { count: 9, size: [180, 420], speed: [0.004, 0.012], drift: 0.02, dir: 'side', color: '200,205,215', alpha: [0.03, 0.09], glow: false },
  neon: { count: 30, size: [1, 2.5], speed: [0.01, 0.03], drift: 0.02, dir: 'float', color: '255,60,170', alpha: [0.2, 0.7], glow: true }
};

// Words in an image prompt or scene text that pick a living preset automatically.
export const LIVING_HINTS = [
  { preset: 'storm', words: ['rain', 'storm', 'thunder', 'downpour', 'drizzle'] },
  { preset: 'winter', words: ['snow', 'blizzard', 'frost', 'winter', 'ice'] },
  { preset: 'firelit', words: ['fire', 'candle', 'torch', 'hearth', 'forge', 'flame', 'ember', 'lantern'] },
  { preset: 'neon-night', words: ['neon', 'cyberpunk', 'hologram', 'arcade', 'nightclub'] },
  { preset: 'cosmic', words: ['space', 'stars', 'nebula', 'starship', 'orbit', 'galaxy'] },
  { preset: 'dread', words: ['fog', 'mist', 'crypt', 'grave', 'haunted', 'horror', 'eldritch', 'dread'] },
  { preset: 'windy', words: ['wind', 'cliff', 'meadow', 'blossom', 'petal', 'field', 'sail'] },
  { preset: 'dreamy', words: ['forest', 'fairy', 'dream', 'moonlit', 'glade', 'firefly'] },
  { preset: 'aftermath', words: ['ruin', 'battlefield', 'ash', 'smoke', 'wasteland', 'rubble'] },
  { preset: 'portrait', words: ['portrait', 'upper body', 'close-up', 'face'] }
];

// Image profiles: how a model family wants to be prompted and sampled. A profile sets the prompt
// dialect ('natural' sentences or comma-separated 'tags'), default sampling numbers, a quality
// prefix put in front of every prompt and a negative added to every request. Settings > Models >
// Pictures picks one per image provider; any number typed there wins over the profile.
//   family    words that mark a model of this family (name, architecture or class, compared without
//             punctuation); used when the app picks a model on its own
//   detect    words that make "Automatic" use this profile for a local model (narrower than family:
//             a photo SDXL model must not get booru tags)
//   sampler / scheduler  ComfyUI and SwarmUI names; a1111 holds the Automatic1111 / Forge names
//   shift     sigma shift (SwarmUI `sigmashift`, ComfyUI workflows `%shift%`); null = model default
//   guidance  Flux guidance (SwarmUI `fluxguidancescale`, workflows `%guidance%`); null = default
// Sources: the Anima and SDXL Illustrious numbers and negatives come from tested SwarmUI presets
// ("Anima - Author Daily (Euler + SGM)", "SDXL Illustrious - Anime Clean" / "- Quality"); the
// "masterpiece, best quality" prefix is the one the matching Anima ComfyUI workflows use; Flux
// follows "FLUX1 Dev - Quality".
export const IMAGE_PROFILES = [
  {
    id: 'auto', name: 'Automatic (fits the model)', note: 'Uses the profile that fits a local model (Anima, Illustrious, Flux); otherwise sentences, and the server picks the sampler, steps and CFG.',
    dialect: 'natural', family: [], steps: null, cfg: null, sampler: '', scheduler: '', shift: null, guidance: null, quality: '', negative: '',
    a1111: { sampler: '', scheduler: '' }
  },
  {
    id: 'sdxl-tags', name: 'SDXL / Illustrious tags', note: 'Booru tags for SDXL anime models (Illustrious, NoobAI, Pony-style merges).',
    dialect: 'tags', family: ['illustrious', 'noob', 'sdxl', 'stablediffusionxl'], detect: ['illustrious', 'noob', 'pony', 'animagine'], steps: 28, cfg: 4.5, sampler: 'euler_ancestral', scheduler: 'sgm_uniform', shift: null, guidance: null,
    quality: 'masterpiece, best quality',
    negative: 'worst quality, bad quality, lowres, blurry, jpeg artifacts, watermark, signature, artist name, text',
    a1111: { sampler: 'Euler a', scheduler: 'SGM Uniform' }
  },
  {
    id: 'anima-tags', name: 'Anima tags', note: 'Booru tags for Anima models: Euler, SGM uniform, 28 steps, CFG 4.5, shift 3.',
    dialect: 'tags', family: ['anima'], detect: ['anima'], detectNot: ['xl', 'sdxl'], steps: 28, cfg: 4.5, sampler: 'euler', scheduler: 'sgm_uniform', shift: 3, guidance: null,
    quality: 'masterpiece, best quality',
    negative: 'worst quality, low quality, lowres, blurry, jpeg artifacts, chromatic aberration, watermark, username, artist name, text, bad hands, missing fingers, extra fingers',
    a1111: { sampler: 'Euler', scheduler: 'SGM Uniform' }
  },
  {
    id: 'flux-natural', name: 'Flux / natural language', note: 'Plain sentences for Flux-style models: Euler, simple, 28 steps, CFG 1, guidance 3.5.',
    dialect: 'natural', family: ['flux'], detect: ['flux'], steps: 28, cfg: 1, sampler: 'euler', scheduler: 'simple', shift: null, guidance: 3.5, quality: '', negative: '',
    a1111: { sampler: 'Euler', scheduler: 'Simple' }
  }
];
export const DEFAULT_IMAGE_PROFILE_ID = 'auto';

// Look reference: a character's portrait is the picture their sprites, busts and re-poses are
// painted from (image to image), so face, hair and clothes hold. strength = how far the new picture
// may move away from the reference (0 keeps it, 1 ignores it). variation = the gallery's
// "Variation" action.
export const LOOK_REFERENCE = { strength: 0.55, variation: 0.5 };

// The picture Settings > Pictures > Test asks for.
export const IMAGE_TEST_PROMPT = 'a lighthouse on a cliff at night, warm window light, painterly';

// Built-in ComfyUI graphs (API format) for checkpoint models. They go through the same placeholder
// substitution as a pasted workflow: a string that is exactly "%seed%" becomes the number, a longer
// string gets the text spliced in. Placeholders: %prompt% %negative% %seed% %width% %height% %steps%
// %cfg% %sampler% %scheduler% %model% %image% %denoise% %shift% %guidance%.
export const COMFY_WORKFLOWS = {
  txt2img: {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '%model%' } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: '%prompt%', clip: ['1', 1] } },
    3: { class_type: 'CLIPTextEncode', inputs: { text: '%negative%', clip: ['1', 1] } },
    4: { class_type: 'EmptyLatentImage', inputs: { width: '%width%', height: '%height%', batch_size: 1 } },
    5: { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0], seed: '%seed%', steps: '%steps%', cfg: '%cfg%', sampler_name: '%sampler%', scheduler: '%scheduler%', denoise: 1 } },
    6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    7: { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'StoryForge' } }
  },
  img2img: {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '%model%' } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: '%prompt%', clip: ['1', 1] } },
    3: { class_type: 'CLIPTextEncode', inputs: { text: '%negative%', clip: ['1', 1] } },
    4: { class_type: 'LoadImage', inputs: { image: '%image%' } },
    8: { class_type: 'ImageScale', inputs: { image: ['4', 0], upscale_method: 'lanczos', width: '%width%', height: '%height%', crop: 'center' } },
    9: { class_type: 'VAEEncode', inputs: { pixels: ['8', 0], vae: ['1', 2] } },
    5: { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['9', 0], seed: '%seed%', steps: '%steps%', cfg: '%cfg%', sampler_name: '%sampler%', scheduler: '%scheduler%', denoise: '%denoise%' } },
    6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    7: { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'StoryForge' } }
  }
};

// Sampling numbers the built-in ComfyUI graph uses when neither the profile nor the settings give one.
export const COMFY_DEFAULTS = { steps: 25, cfg: 6, sampler: 'euler', scheduler: 'normal' };

// Where local image servers usually listen. Settings > Pictures > "Look for local servers" asks each.
export const LOCAL_IMAGE_SERVERS = [
  { providerId: 'swarmui', baseUrl: 'http://127.0.0.1:7801' },
  { providerId: 'comfyui', baseUrl: 'http://127.0.0.1:8188' },
  { providerId: 'comfyui', baseUrl: 'http://127.0.0.1:7821' },
  { providerId: 'a1111', baseUrl: 'http://127.0.0.1:7860' }
];

// Example ComfyUI workflows (API format) for models the built-in graph cannot load. Settings >
// Pictures > ComfyUI can load one into the workflow boxes as a starting point.
// Anima: a checkpoint (or diffusion model) without a text encoder or VAE, so the Qwen3 0.6B encoder
// and the Qwen Image VAE load separately and the model samples with AuraFlow shift. This is the
// graph SwarmUI builds for an Anima checkpoint, written with core nodes only. For a file in
// models/diffusion_models swap node 1 for { class_type: 'UNETLoader', inputs: { unet_name:
// '%model%', weight_dtype: 'default' } }.
const ANIMA_BASE = {
  1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '%model%' } },
  2: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen_3_06b_base.safetensors', type: 'stable_diffusion', device: 'default' } },
  3: { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_vae.safetensors' } },
  4: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: '%shift%' } },
  5: { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: '%prompt%' } },
  6: { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: '%negative%' } },
  9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
  10: { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: 'StoryForge' } }
};
const ANIMA_SAMPLER = (latent, denoise) => ({
  class_type: 'KSampler',
  inputs: { model: ['4', 0], positive: ['5', 0], negative: ['6', 0], latent_image: latent, seed: '%seed%', steps: '%steps%', cfg: '%cfg%', sampler_name: '%sampler%', scheduler: '%scheduler%', denoise }
});
export const COMFY_WORKFLOW_EXAMPLES = [
  {
    id: 'anima', name: 'Anima (checkpoint + Qwen text encoder)', profileId: 'anima-tags',
    txt2img: {
      ...ANIMA_BASE,
      7: { class_type: 'EmptySD3LatentImage', inputs: { width: '%width%', height: '%height%', batch_size: 1 } },
      8: ANIMA_SAMPLER(['7', 0], 1)
    },
    img2img: {
      ...ANIMA_BASE,
      11: { class_type: 'LoadImage', inputs: { image: '%image%' } },
      12: { class_type: 'ImageScale', inputs: { image: ['11', 0], upscale_method: 'lanczos', width: '%width%', height: '%height%', crop: 'center' } },
      7: { class_type: 'VAEEncode', inputs: { pixels: ['12', 0], vae: ['3', 0] } },
      8: ANIMA_SAMPLER(['7', 0], '%denoise%')
    }
  }
];

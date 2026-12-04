// Everything visual: art styles for image prompts, sprite expressions, manga page layouts and the
// living-image presets that make a still picture move.

// prompt = appended to every image prompt; negative = sent where the provider supports it.
export const ART_STYLES = [
  { id: 'anime', name: 'Anime', prompt: 'anime illustration, clean line art, cel shading, expressive eyes, detailed background, vivid colour', negative: 'photo, 3d render, blurry, extra fingers, text, watermark' },
  { id: 'manga-ink', name: 'Manga ink', prompt: 'black and white manga panel, ink line art, screentone shading, dynamic composition, high contrast', negative: 'colour, photo, 3d render, blurry, text, watermark' },
  { id: 'manga-color', name: 'Colour manga', prompt: 'full colour manga page art, bold ink outlines, flat colours with soft gradients, dramatic lighting, cinematic framing', negative: 'photo, 3d render, blurry, text, watermark' },
  { id: 'painterly', name: 'Painterly', prompt: 'digital painting, visible brushwork, rich colour, dramatic light, concept art quality', negative: 'photo, flat colour, blurry, text, watermark' },
  { id: 'dark-oil', name: 'Dark fantasy oil', prompt: 'dark fantasy oil painting, chiaroscuro, muted earth palette with one saturated accent, heavy atmosphere, baroque composition', negative: 'bright cartoon, photo, text, watermark' },
  { id: 'photoreal', name: 'Photoreal', prompt: 'photorealistic, cinematic still, 35mm, shallow depth of field, natural light, film grain', negative: 'illustration, cartoon, anime, deformed, text, watermark' },
  { id: 'comic', name: 'Western comic', prompt: 'comic book art, bold inks, halftone shading, saturated colour, dynamic foreshortening', negative: 'photo, 3d render, blurry, text, watermark' },
  { id: 'noir', name: 'Noir', prompt: 'film noir, black and white, hard shadows, venetian blind light, wet streets, smoke', negative: 'colour, cartoon, text, watermark' },
  { id: 'watercolor', name: 'Watercolour', prompt: 'watercolour illustration, soft washes, paper texture, loose edges, gentle light', negative: 'photo, 3d render, harsh lines, text, watermark' },
  { id: 'pixel', name: 'Pixel art', prompt: 'detailed pixel art, 16-bit, limited palette, crisp pixels, atmospheric lighting', negative: 'photo, blurry, smooth gradients, text, watermark' },
  { id: 'neon', name: 'Neon cyberpunk', prompt: 'cyberpunk illustration, neon signage, rain-slick streets, magenta and cyan rim light, dense city detail', negative: 'daylight, pastoral, text, watermark' },
  { id: 'storybook', name: 'Storybook', prompt: 'storybook illustration, gouache, warm palette, charming detail, soft vignette', negative: 'photo, 3d render, text, watermark' }
];
export const DEFAULT_ART_STYLE_ID = 'anime';

// Framing added per image purpose.
export const IMAGE_FRAMES = {
  portrait: { width: 768, height: 1024, prompt: 'character portrait, upper body, facing viewer, plain dark background, centred, soft rim light' },
  bust: { width: 768, height: 1024, prompt: 'character bust from the waist up, facing viewer, centred, simple flat dark background, even lighting, no other people' },
  sprite: { width: 768, height: 1152, prompt: 'full body character standing, centred, simple flat dark background, even lighting, no other people' },
  background: { width: 1280, height: 720, prompt: 'scenery, wide establishing shot, no people, detailed environment, atmospheric perspective' },
  scene: { width: 1216, height: 832, prompt: 'cinematic wide shot, strong composition' },
  cover: { width: 832, height: 1216, prompt: 'book cover illustration, striking central image, room for a title' },
  panel: { width: 1024, height: 1024, prompt: 'single comic panel, clear staging, no speech bubbles, no text' }
};

// Sprite expressions for visual novels. tags = added to the character's visual line.
export const EXPRESSIONS = [
  { id: 'neutral', name: 'Neutral', tags: 'calm neutral expression' },
  { id: 'happy', name: 'Happy', tags: 'warm smile, bright eyes' },
  { id: 'sad', name: 'Sad', tags: 'downcast eyes, sad expression' },
  { id: 'angry', name: 'Angry', tags: 'angry glare, clenched jaw' },
  { id: 'surprised', name: 'Surprised', tags: 'wide eyes, parted lips, surprised' },
  { id: 'flustered', name: 'Flustered', tags: 'blushing, flustered, averted gaze' },
  { id: 'smug', name: 'Smug', tags: 'smug half smile, raised eyebrow' },
  { id: 'afraid', name: 'Afraid', tags: 'frightened, tense, pale' },
  { id: 'heated', name: 'Heated', tags: 'flushed, half-lidded eyes, parted lips' },
  { id: 'tired', name: 'Tired', tags: 'tired eyes, slumped shoulders' }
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

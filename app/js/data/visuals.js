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

// Scene beats (core/scene-beats.js, docs/LIVING.md "Scene beats"): what a reply does to the living
// scene picture, the way a living wallpaper reacts, with no video model and no GPU job.
//   BEAT_CUES   sound cues (core/sound-cues.js) that fire one-shots; a cue matches when one of its
//               words starts with one of `words`. Loud (capitals) at full strength, soft at `soft`.
//   BEAT_TURNS  phrases in narration (regex source, case-insensitive). `shots` fire, `set` changes the
//               scene from then on (weather, lights, time), kept per place until the story changes it.
//   BEAT_STATES what a state looks like: preset overrides (particles, grade, flicker) and how far
//               the lights are down (dark 0..1).
export const BEAT_CUES = [
  { shots: ['lightning', 'shake'], words: ['thunder', 'krakoom', 'kra-koom', 'kraka'], soft: 0.5 },
  { shots: ['flash', 'shake'], words: ['boom', 'kaboom', 'blam', 'bang', 'blast', 'fwoosh', 'whoomph', 'kablam'], soft: 0.4 },
  { shots: ['shake'], words: ['slam', 'crash', 'thud', 'bam', 'wham', 'smash', 'crunch', 'thwack', 'rumble', 'clang', 'whump', 'thump', 'crack', 'shatter', 'kssh', 'krssh'], soft: 0.35 }
];
export const BEAT_TURNS = [
  { shots: ['lightning'], re: String.raw`\blightning\s+(?:flash|strike|split|fork|crack|tear|illuminat|light|rip|bolt)|\b(?:flash|bolt|fork) of lightning` },
  { shots: ['flash', 'shake'], re: String.raw`\b(?:explodes?|exploded|exploding|explosion|detonat\w*|blows? up|blew up|goes up in a fireball)\b` },
  { shots: ['flash'], re: String.raw`\b(?:gunshot|muzzle flash|(?:fires|fired|firing) (?:a shot|a round|the gun|his gun|her gun|their gun|at)|opens? fire|opened fire|pulls? the trigger)\b` },
  { shots: ['shake'], re: String.raw`\b(?:the (?:ground|floor|earth|building|walls?) (?:shakes|shook|trembles|trembled|lurches|lurched|heaves)|earthquake)\b` },
  { shots: ['flicker'], re: String.raw`\bthe (?:lights?|lamps?|bulbs?|candles?|torch(?:es)?|screens?) (?:flicker|stutter|sputter|waver|buzz)` },
  { set: { lights: 'out' }, re: String.raw`\bthe (?:lights?|lamps?|power|electricity) (?:go(?:es)? out|went out|die[sd]?|cut(?:s)? out|fails?|failed|goes dead|went dead|shuts? off)|\b(?:flicks?|flicked|turns?|turned|switch(?:es)?|switched|shuts?) (?:off the lights?|the lights? off)\b|\bplunged into (?:darkness|black)|\b(?:blows?|blew|snuffs?|snuffed|pinch(?:es|ed)?) out (?:the )?(?:candles?|lamps?|lanterns?|torch)|\b(?:candles?|lanterns?|torch(?:es)?|fire) (?:gutters?|guttered|goes out|went out|dies|died)|\bkills? the lights?|\bdarkness swallows` },
  { set: { lights: 'dim' }, re: String.raw`\b(?:dims? the lights?|lights? (?:dim|dimmed|lowers?|lowered)|lowers? the lamps?)` },
  { set: { lights: 'on' }, re: String.raw`\b(?:lights?|power) (?:come|comes|came|flicker(?:s|ed)?|snap(?:s|ped)?|blink(?:s|ed)?) (?:back )?on|\b(?:lights?|strikes?|struck) (?:a |the )?(?:candles?|lamps?|lanterns?|torch|match)|\b(?:flicks?|flicked|turns?|turned|switch(?:es)?|switched) (?:on the lights?|the lights? on)\b` },
  { set: { weather: 'storm' }, re: String.raw`\b(?:the |a )?storm (?:breaks|broke|hits|hit|rolls in|rolled in|arrives|arrived)|\bthunderstorm\b` },
  { set: { weather: 'rain' }, re: String.raw`\b(?:rain|downpour|drizzle)\s+(?:begins|began|starts|started|comes|came|falls|fell|pours|poured|hammers|hammered|lashes|lashed|patters|pattered|picks up|drums|drummed)|\b(?:starts?|started|begins?|began) to rain|\b(?:starts?|started|begins?|began) raining|\bthe heavens open` },
  { set: { weather: 'snow' }, re: String.raw`\bsnow\s+(?:begins|began|starts|started|falls|fell|drifts|drifted|swirls|swirled)|\b(?:starts?|started|begins?|began) to snow|\bblizzard\b` },
  { set: { weather: 'fog' }, re: String.raw`\b(?:fog|mist)\s+(?:rolls|rolled|creeps|crept|rises|rose|settles|settled|thickens|thickened|curls|curled)` },
  { set: { weather: 'fire' }, re: String.raw`\b(?:bursts?|burst|goes up|went up) (?:into|in) flames?|\bcatch(?:es)? fire|caught fire|\bfire (?:spreads|spread|roars|roared|erupts|erupted|breaks out|broke out)|\bblaze (?:spreads|spread|roars|erupts)` },
  { set: { weather: 'smoke' }, re: String.raw`\bsmoke (?:fills|filled|pours|poured|billows|billowed|chokes|choked)|\bash (?:falls|fell|drifts|drifted)` },
  { set: { weather: 'clear' }, re: String.raw`\b(?:rain|storm|snow|downpour|drizzle) (?:stops|stopped|ends|ended|eases|eased|lets up|let up|passes|passed|dies down|died down)|\b(?:fog|mist|smoke) (?:lifts|lifted|clears|cleared|thins|thinned)|\bfire (?:dies|died|is out|was out)|\bclouds part` },
  { set: { time: 'dawn' }, re: String.raw`\b(?:dawn (?:breaks|broke|comes|came)|the sun (?:rises|rose|comes up|came up)|sunrise|first light)\b` },
  { set: { time: 'dusk' }, re: String.raw`\b(?:the sun (?:sets|set|goes down|went down|sinks|sank)|sunset|dusk (?:falls|fell|settles|settled)|twilight (?:falls|fell))\b` },
  { set: { time: 'night' }, re: String.raw`\b(?:night (?:falls|fell|comes|came)|darkness (?:falls|fell)|nightfall)\b` }
];
export const BEAT_STATES = {
  weather: {
    clear: {},
    rain: { particles: 'rain', grade: 'cold' },
    storm: { particles: 'rain', grade: 'cold', flicker: 0.35 },
    snow: { particles: 'snow', grade: 'cold' },
    fog: { particles: 'fog' },
    fire: { particles: 'embers', grade: 'warm', flicker: 0.6 },
    smoke: { particles: 'ash', grade: 'noir' }
  },
  time: { dawn: { grade: 'warm' }, dusk: { grade: 'dusk' }, night: { grade: 'cold', dark: 0.25 } },
  lights: { on: { dark: 0 }, dim: { dark: 0.45 }, out: { dark: 0.8 } }
};
// Shots from one reply: at most this many, this far apart (ms).
export const BEAT_MAX_SHOTS = 4;
export const BEAT_GAP_MS = 650;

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
//   weights   true when the model family honours `(tag:1.15)` emphasis, so identity tags can be
//             weighted (identity pressure). Proven for Anima on SwarmUI (a same-seed A/B: `(blue
//             hair:0)` left the hair as it was, `(blue hair:1.0)` turned it blue); SDXL CLIP models
//             have always read it. Off where unproven or where the dialect is sentences.
// Sources: the Anima and SDXL Illustrious numbers and negatives come from tested SwarmUI presets
// ("Anima - Author Daily (Euler + SGM)", "SDXL Illustrious - Anime Clean" / "- Quality"); the
// "masterpiece, best quality" prefix is the one the matching Anima ComfyUI workflows use; Flux
// follows "FLUX1 Dev - Quality".
export const IMAGE_PROFILES = [
  {
    id: 'auto', name: 'Automatic (fits the model)', note: 'Uses the profile that fits a local model (Anima, Illustrious, Flux); otherwise sentences, and the server picks the sampler, steps and CFG.',
    dialect: 'natural', family: [], weights: false, steps: null, cfg: null, sampler: '', scheduler: '', shift: null, guidance: null, quality: '', negative: '',
    a1111: { sampler: '', scheduler: '' }
  },
  {
    id: 'sdxl-tags', name: 'SDXL / Illustrious tags', note: 'Booru tags for SDXL anime models (Illustrious, NoobAI, Pony-style merges).',
    dialect: 'tags', weights: true, family: ['illustrious', 'noob', 'sdxl', 'stablediffusionxl'], detect: ['illustrious', 'noob', 'pony', 'animagine'], steps: 28, cfg: 4.5, sampler: 'euler_ancestral', scheduler: 'sgm_uniform', shift: null, guidance: null,
    quality: 'masterpiece, best quality',
    negative: 'worst quality, bad quality, lowres, blurry, jpeg artifacts, watermark, signature, artist name, text',
    a1111: { sampler: 'Euler a', scheduler: 'SGM Uniform' }
  },
  {
    id: 'anima-tags', name: 'Anima tags', note: 'Booru tags for Anima models: Euler, SGM uniform, 28 steps, CFG 4.5, shift 3.',
    dialect: 'tags', weights: true, family: ['anima'], detect: ['anima'], detectNot: ['xl', 'sdxl'], steps: 28, cfg: 4.5, sampler: 'euler', scheduler: 'sgm_uniform', shift: 3, guidance: null,
    quality: 'masterpiece, best quality',
    negative: 'worst quality, low quality, lowres, blurry, jpeg artifacts, chromatic aberration, watermark, username, artist name, text, bad hands, missing fingers, extra fingers',
    a1111: { sampler: 'Euler', scheduler: 'SGM Uniform' }
  },
  {
    id: 'flux-natural', name: 'Flux / natural language', note: 'Plain sentences for Flux-style models: Euler, simple, 28 steps, CFG 1, guidance 3.5.',
    dialect: 'natural', weights: false, family: ['flux'], detect: ['flux'], steps: 28, cfg: 1, sampler: 'euler', scheduler: 'simple', shift: null, guidance: 3.5, quality: '', negative: '',
    a1111: { sampler: 'Euler', scheduler: 'Simple' }
  }
];
export const DEFAULT_IMAGE_PROFILE_ID = 'auto';

// Look reference: a character's portrait is the picture their sprites, busts and re-poses are
// painted from (image to image), so face, hair and clothes hold. strength = how far the new picture
// may move away from the reference (0 keeps it, 1 ignores it). variation = the gallery's
// "Variation" action.
//   frames        strength per frame: a bust keeps the portrait close, a full body or a scene must be
//                 free to recompose (the reference only holds colours and identity)
//   outfitChange  strength when the picture asks for another outfit than the reference shows: at
//                 0.55 Anima kept the old clothes, at 0.75 it half changed them (new jewellery, old
//                 colours), at 0.85 it painted the new outfit and kept face, hair, freckles and scars
//   repaintStep / repaintFloor  each automatic repaint after a failed look check holds the
//                 reference tighter by this much, never below the floor
export const LOOK_REFERENCE = {
  strength: 0.55, variation: 0.5,
  frames: { portrait: 0.55, bust: 0.55, sprite: 0.65, scene: 0.75, panel: 0.75, cover: 0.75 },
  outfitChange: 0.85, repaintStep: 0.1, repaintFloor: 0.3
};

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

// ---------- Look lock: keeping a character the same person in every picture ----------
// All of it is plain data and can be edited. core/images-look.js reads it; nothing here filters a
// prompt, it only adds what holds a look in place.

// Splitting a character's visual tags into identity (never changes) and outfit (what they wear).
// A tag is read by its head: the words before the first `split` word ("silver rings on every
// finger" is about rings, "burn scar on left forearm" is about a scar). In the head the word that
// ends last decides, as in English the noun comes last ("short skirt" is a skirt, "leather eyepatch"
// an eyepatch; a longer phrase wins a tie, so "hair ring" is hair). Identity word: identity; outfit
// word: outfit; no known word: identity. `props` at the start of a tag ("holding a lamp") make it outfit.
export const LOOK_WORDS = {
  identity: [
    'woman', 'man', 'girl', 'boy', 'female', 'male', 'adult', 'elderly', 'old', 'older', 'young', 'middle aged', 'middle-aged',
    'hair', 'hair ring', 'haircut', 'hairstyle', 'bob', 'undercut', 'ponytail', 'braid', 'braids', 'bun', 'twintails', 'bangs', 'fringe', 'pixie', 'bald', 'shaved',
    'eyes', 'eye', 'eyebrows', 'eyelashes', 'lashes', 'pupils', 'heterochromia', 'glasses', 'spectacles', 'eyepatch',
    'skin', 'complexion', 'freckles', 'freckled', 'mole', 'birthmark', 'scar', 'scars', 'scarred', 'tattoo', 'tattoos', 'tattooed', 'piercing', 'piercings', 'wrinkles',
    'beard', 'moustache', 'mustache', 'stubble', 'face', 'features', 'nose', 'lips', 'mouth', 'jaw', 'chin', 'cheekbones', 'teeth', 'fangs',
    'ears', 'ear', 'horns', 'horn', 'tail', 'wings', 'elf', 'pointy ears',
    'build', 'tall', 'short', 'small', 'petite', 'slender', 'lean', 'wiry', 'muscular', 'athletic', 'heavyset', 'stocky', 'curvy', 'plump', 'thin', 'chubby', 'fat', 'skinny', 'toned',
    'shoulders', 'hips', 'waist', 'breasts', 'chest', 'abs', 'thighs', 'legs', 'arms', 'arm', 'hands', 'fingers', 'fingertips', 'head', 'body', 'figure',
    'prosthetic', 'cybernetic', 'cyborg', 'posture', 'stooped'
  ],
  outfit: [
    'shirt', 'blouse', 'top', 'tank top', 'crop top', 'tshirt', 't-shirt', 'jacket', 'coat', 'overcoat', 'trench coat', 'cloak', 'cape', 'robe', 'robes', 'gown', 'dress', 'skirt',
    'trousers', 'pants', 'jeans', 'shorts', 'leggings', 'stockings', 'thighhighs', 'pantyhose', 'socks', 'boots', 'shoes', 'sandals', 'heels', 'gloves', 'gauntlets',
    'hat', 'cap', 'hood', 'hoodie', 'helmet', 'crown', 'tiara', 'circlet', 'veil', 'scarf', 'apron', 'vest', 'waistcoat', 'suit', 'tie', 'necktie', 'uniform', 'kimono', 'yukata',
    'armor', 'armour', 'chainmail', 'breastplate', 'pauldrons', 'belt', 'sash', 'sleeves', 'sleeveless', 'collar', 'collared', 'cardigan', 'sweater', 'jumper', 'overalls',
    'bikini', 'swimsuit', 'lingerie', 'bra', 'panties', 'underwear', 'corset', 'bodysuit', 'leotard', 'harness', 'choker', 'garter', 'nude', 'naked', 'topless', 'bottomless',
    'necklace', 'pendant', 'amulet', 'ring', 'rings', 'earrings', 'bracelet', 'bracelets', 'bangle', 'chain', 'keys', 'brooch', 'jewelry', 'jewellery',
    'ribbon', 'ribbons', 'headband', 'hairband', 'hairclip', 'hairpin', 'scrunchie', 'ornament', 'bandana', 'goggles', 'mask', 'headphones',
    'satchel', 'bag', 'backpack', 'pouch', 'pouches', 'purse', 'sword', 'longsword', 'dagger', 'knife', 'staff', 'spear', 'bow', 'gun', 'pistol', 'rifle', 'shield',
    'lamp', 'lantern', 'umbrella', 'tablet', 'compass', 'book', 'oilskin', 'fur', 'velvet', 'silk', 'leather', 'mesh', 'lace', 'latex'
  ],
  props: ['holding', 'wielding', 'carrying'],
  split: ['on', 'in', 'behind', 'to', 'with', 'of', 'over', 'under', 'around', 'across', 'covering', 'at', 'from'],
  // Identity tags with these words describe a mood, not the body: they are never weighted, so an
  // expression sprite can still change the face.
  unweighted: ['smile', 'smiling', 'grin', 'smirk', 'expression', 'frown', 'glare', 'calm', 'tired', 'stern', 'kindly', 'calculating', 'unsettling', 'mild', 'bright', 'sad', 'angry', 'happy', 'posture', 'stooped']
};

// The outfit called "none": a valid choice for any character.
export const LOOK_NONE_OUTFIT = { id: 'none', name: 'Nothing on', tags: 'nude, completely nude', note: '' };

// Opposites: what the negative prompt rules out once the identity names a hair colour, eye colour,
// hair length or skin tone. A colour counts only when it sits in the same tag as a hair (or eye,
// or skin) word, so "electric blue undercut" is blue hair and "salt-and-pepper beard" is no hair
// colour at all. `allows` lists colours that must never be pushed away with it (auburn is red and
// brown at once); `tag` is what goes into the negative. Small and correct over large.
export const LOOK_OPPOSITES = {
  hairWords: ['hair', 'haircut', 'hairstyle', 'bob', 'undercut', 'ponytail', 'braid', 'braids', 'bun', 'twintails', 'bangs', 'pixie'],
  hairAccentWords: ['highlights', 'highlight', 'streaks', 'streak', 'tips', 'roots', 'ends', 'ombre', 'gradient', 'underlayer', 'undercolor', 'inner color', 'two-tone', 'forelock'],
  eyeWords: ['eyes', 'eye', 'pupils'],
  skinWords: ['skin', 'complexion'],
  hair: [
    { id: 'black', words: ['black', 'raven', 'jet'], tag: 'black hair' },
    { id: 'brown', words: ['brown', 'brunette', 'chestnut'], tag: 'brown hair' },
    { id: 'blonde', words: ['blonde', 'blond', 'golden', 'platinum'], tag: 'blonde hair', allows: ['white'] },
    { id: 'red', words: ['red', 'ginger', 'copper', 'crimson', 'scarlet'], tag: 'red hair', allows: ['orange'] },
    { id: 'auburn', words: ['auburn'], tag: '', allows: ['red', 'brown', 'orange'] },
    { id: 'orange', words: ['orange'], tag: 'orange hair', allows: ['red'] },
    { id: 'white', words: ['white', 'snow-white'], tag: 'white hair', allows: ['grey', 'blonde'] },
    { id: 'grey', words: ['grey', 'gray', 'silver', 'salt-and-pepper'], tag: 'grey hair', allows: ['white'] },
    { id: 'blue', words: ['blue', 'azure', 'navy'], tag: 'blue hair' },
    { id: 'pink', words: ['pink'], tag: 'pink hair', allows: ['purple'] },
    { id: 'purple', words: ['purple', 'violet', 'lavender'], tag: 'purple hair', allows: ['pink'] },
    { id: 'green', words: ['green', 'emerald'], tag: 'green hair' }
  ],
  eyes: [
    { id: 'blue', words: ['blue', 'azure', 'sapphire'], tag: 'blue eyes' },
    { id: 'green', words: ['green', 'emerald', 'jade'], tag: 'green eyes' },
    { id: 'brown', words: ['brown', 'hazel', 'chocolate'], tag: 'brown eyes', allows: ['amber'] },
    { id: 'grey', words: ['grey', 'gray', 'silver', 'steel'], tag: 'grey eyes' },
    { id: 'amber', words: ['amber', 'gold', 'golden', 'yellow'], tag: 'yellow eyes', allows: ['brown', 'orange'] },
    { id: 'orange', words: ['orange'], tag: 'orange eyes', allows: ['amber'] },
    { id: 'red', words: ['red', 'crimson', 'scarlet'], tag: 'red eyes', allows: ['pink'] },
    { id: 'purple', words: ['purple', 'violet'], tag: 'purple eyes', allows: ['pink'] },
    { id: 'pink', words: ['pink'], tag: 'pink eyes' },
    { id: 'black', words: ['black'], tag: 'black eyes' }
  ],
  // Any of these in an identity tag about eyes means the eyes differ on purpose: no eye opposites.
  eyesSkip: ['heterochromia', 'one', 'mismatched', 'clouded', 'blind', 'eyepatch', 'missing'],
  // Added once exactly one eye colour is named.
  singleEyeColour: 'heterochromia',
  hairLength: [
    { words: ['short', 'very short', 'bob', 'undercut', 'pixie', 'cropped', 'buzz cut'], negative: 'long hair, very long hair' },
    { words: ['long', 'very long', 'waist-length', 'floor-length'], negative: 'short hair' }
  ],
  // Read without a hair word: a bare head.
  bareHead: { words: ['bald', 'shaved head'], negative: 'long hair' },
  skin: [
    { words: ['dark', 'brown', 'tan', 'tanned', 'dark-skinned', 'ebony'], negative: 'pale skin' },
    { words: ['pale', 'fair', 'porcelain'], negative: 'dark skin' }
  ],
  // Exactly one character in the picture: keep a second one out.
  solo: { woman: '2girls, multiple girls', man: '2boys, multiple boys', person: 'multiple people' }
};

// What the switches in Settings > Pictures > "Keeping characters consistent" start as.
//   pressure    identity tags weighted where the model reads weights, opposites in the negative
//   weight      the emphasis on identity tags
//   faceFix     'auto' (on where the server has proven it can), 'on', 'off'
//   lookCheck   'off' | 'colours' | 'model' (colours + a question to a model that can see)
//   repaints    automatic repaints after a failed look check
//   writerSees  "my writer can see pictures" for local text servers that do not report it
//   references  full-body and scene pictures start from the closest reference picture
export const LOOK_SETTINGS = { pressure: true, weight: 1.15, faceFix: 'auto', lookCheck: 'colours', repaints: 2, writerSees: false, references: true };

// Face pass ("Sharpen faces"). SwarmUI refines the face region after the picture with the prompt
// after `<segment:target,creativity,threshold>` (its Prompt Syntax docs; CLIPSeg finds the region).
// Automatic1111 runs the ADetailer extension when its script list has it.
export const FACE_PASS = {
  swarm: { target: 'face', creativity: 0.45, threshold: 0.5 },
  adetailer: { model: 'face_yolov8n.pt', denoise: 0.4 },
  // Identity tags with these words describe the face region and go into the face prompt.
  faceWords: ['hair', 'haircut', 'bob', 'undercut', 'ponytail', 'braid', 'bangs', 'eyes', 'eye', 'eyebrows', 'skin', 'freckles', 'scar', 'scars', 'mole', 'beard', 'moustache', 'mustache', 'stubble', 'face', 'nose', 'lips', 'ears', 'glasses', 'eyepatch', 'tattoo', 'piercing', 'horns', 'woman', 'man', 'girl', 'boy']
};

// Reference sheet: the views painted with the character's seed and identity tags. strength is how
// far each view may move from the portrait (a turned head needs more than a straight one); null
// paints from the prompt alone. Real check on Anima (SwarmUI): a three-quarter turn needs 0.75 and a
// profile 0.8; full body and back stayed an upper-body front view even at 0.85 / 0.9, so those two
// are painted fresh and the same seed and identity tags carry the likeness.
export const REFERENCE_VIEWS = [
  { id: 'front', name: 'Front', frame: 'portrait', strength: 0.45, prompt: 'character portrait, upper body, front view, facing viewer, plain dark background', tags: 'solo, upper body, front view, looking at viewer, simple background, dark background' },
  { id: 'threeQuarter', name: 'Three-quarter', frame: 'portrait', strength: 0.75, prompt: 'upper body, three-quarter view, head turned slightly to the side, plain dark background', tags: 'solo, upper body, three-quarter view, looking to the side, simple background, dark background' },
  { id: 'profile', name: 'Profile', frame: 'portrait', strength: 0.8, prompt: 'upper body, side profile view, plain dark background', tags: 'solo, upper body, profile, from side, simple background, dark background' },
  { id: 'fullBody', name: 'Full body', frame: 'sprite', strength: null, prompt: 'full body, standing, front view, the whole figure from head to feet, plain dark background', tags: 'solo, full body, standing, front view, looking at viewer, simple background, dark background' },
  { id: 'back', name: 'Back', frame: 'sprite', strength: null, prompt: 'full body, standing, seen from behind, back view, plain dark background', tags: 'solo, full body, standing, from behind, back, simple background, dark background' }
];

// Frames for living sprites: the same picture with the eyes closed and with the mouth open, painted
// from it at a low strength with the same seed. Tags with a `drop` word leave the request (a "wide-eyed"
// expression cannot blink). Real check on Anima: 0.3 and 0.4 with plain "closed eyes" left the eyes
// open; 0.4 with "(closed eyes:1.4)" and "open eyes" in the negative closed them; the mouth opened
// at 0.35 without a weight. `plain` = the strength for models that do not read weights.
export const LIVING_FRAMES = {
  blink: { name: 'Blink', prompt: 'eyes closed', tags: 'closed eyes', weight: 1.4, strength: 0.4, plain: 0.5, negative: 'open eyes', drop: ['eyes', 'eyed', 'eye', 'looking at viewer', 'facing viewer', 'looking away', 'glaring'] },
  talk: { name: 'Talk', prompt: 'mouth open, talking', tags: 'open mouth, talking', weight: 1.2, strength: 0.35, plain: 0.45, negative: 'closed mouth', drop: ['mouth', 'lips', 'teeth'] }
};

// Places stay the same place: time of day and weather painted from the place's own picture with
// its seed. strength = how far the variant may move from the picture.
export const PLACE_VARIANTS = {
  strength: 0.5,
  list: [
    { id: 'dawn', name: 'Dawn', prompt: 'at dawn, soft pink and gold light, long shadows', tags: 'dawn, sunrise, morning, orange sky', negative: 'night' },
    { id: 'day', name: 'Day', prompt: 'in clear daylight', tags: 'day, daylight, blue sky', negative: 'night, dark sky' },
    { id: 'dusk', name: 'Dusk', prompt: 'at dusk, orange and purple sky, lights coming on', tags: 'dusk, sunset, evening, orange sky', negative: '' },
    { id: 'night', name: 'Night', prompt: 'at night, moonlight, lit windows', tags: 'night, night sky, moonlight, dark', negative: 'daylight, blue sky' },
    { id: 'rain', name: 'Rain', prompt: 'in heavy rain, wet surfaces, overcast sky', tags: 'rain, wet, overcast, puddle', negative: 'sunny, clear sky' },
    { id: 'snow', name: 'Snow', prompt: 'in falling snow, snow-covered ground', tags: 'snow, snowing, winter, snow on ground', negative: 'green grass, summer' }
  ]
};

// Picture to video. A SwarmUI video model is recognised by its family: `words` are whole words of
// its name or architecture, `needs` must appear in the squashed name too, and `i2v` marks the
// image-to-video builds of a family (empty: every build takes a starting picture). Parameter names
// are the ones SwarmUI's ListT2IParams reports (videomodel, videoframes, videofps, videoformat,
// videosteps, videocfg); with init creativity 0 the still is used as it is.
export const VIDEO_FAMILIES = [
  { id: 'wan', name: 'Wan', words: ['wan'], needs: '', i2v: ['i2v', 'imagetovideo', 'image2video', 'flf2v'] },
  { id: 'ltx', name: 'LTX Video', words: ['ltx', 'ltxv'], needs: '', i2v: [] },
  { id: 'hunyuan', name: 'Hunyuan Video', words: ['hunyuan'], needs: 'video', i2v: ['i2v', 'imagetovideo', 'image2video'] },
  { id: 'svd', name: 'Stable Video Diffusion', words: ['svd'], needs: '', i2v: [] },
  { id: 'svd', name: 'Stable Video Diffusion', words: ['stable'], needs: 'videodiffusion', i2v: [] },
  { id: 'cosmos', name: 'Cosmos', words: ['cosmos'], needs: '', i2v: ['video2world', 'i2v', 'image2world'] }
];
export const VIDEO_DEFAULTS = { frames: 33, fps: 16, format: 'webm', steps: 20, cfg: null };

// Look check: after a character picture arrives it is compared with the portrait. The colour
// signature is a soft palette histogram (Oklab: lightness x green-red x blue-yellow) of the
// upper-centre region where hair and face are; transparent pixels (cut-out sprites) are skipped.
// similarity is histogram intersection, 0..1. Region and `pass` were set from real Anima pictures
// on SwarmUI, scored against their portrait: blink/talk frames 0.97, outfit swap at 0.55 0.97 and
// at 0.75 0.91, the same seed with blue hair 0.73, another art style (LoRA) 0.78. A head-only
// region keeps an outfit change from reading as a different person. See docs/IMAGES.md.
export const LOOK_CHECK = {
  region: { x0: 0.25, x1: 0.75, y0: 0, y1: 0.4 },
  size: 96, alphaMin: 128,
  bins: { l: 5, a: 7, b: 7 }, range: { l: [0, 1], a: [-0.24, 0.24], b: [-0.24, 0.24] },
  pass: 0.85,
  modelPass: 0.8
};

// Talking portraits (0.3.0, ui/talking.js, core/face.js). Every amplitude is capped here: subtle and
// convincing beats large and uncanny. Times in seconds, sizes as fractions of the box or picture.
// blink: interval min..max, chance of a double blink, the gap inside one, and the close / hold / open
// phases. eyelid.margin and mouth.margin: how far the feathered patch reaches past the box. mouth:
// stretch = the most the lower lip drops (in mouth heights), reach = how far below the lip seam the
// chin is compressed to make room, cavity = the darkness of the open mouth, teeth = how much of a
// light band shows at the top of the gap, jitter =
// how much the level wobbles so it reads as syllables. breathe / bob: vertical fraction of the
// picture; tilt in degrees; pulse = the speaking swell of a picture with no face found.
// diff (painted frames): per-pixel difference threshold (0..1), dilate and feather in mask pixels,
// maxCoverage = a frame that differs over more of the region than this is not used (wrong frame).
// detect.minConfidence: below it the face finder says "no face" and the portrait uses breathing only.
// Set high on purpose: on painted art a wrong face (glasses, face paint, a hand at the chin) blinks
// a smear on the picture, which is worse than breathing alone; "Mark the face" covers the rest.
export const FACE_MOTION = {
  blink: { min: 2, max: 6, double: 0.18, doubleGap: 0.1, close: 0.07, hold: 0.04, open: 0.11 },
  eyelid: { margin: 0.5, lash: 0.5, closeAt: 0.62 },
  mouth: { stretch: 0.85, cavity: 0.85, teeth: 0.55, margin: 0.55, reach: 1.7, jitter: 0.22 },
  breathe: 0.0045, bob: 0.0022, tilt: 0.3, pulse: 0.012,
  fps: 30, idleFps: 15,
  syllable: { rate: 4.4, wordEvery: 2.6, wordGap: 0.16 },
  follow: { attack: 28, release: 9 },
  diff: { threshold: 0.075, dilate: 2, feather: 3, maxCoverage: 0.35 },
  detect: { minConfidence: 0.68, edge: 320 }
};

// Sharper depth (0.3.0, core/images-depth.js): ComfyUI depth preprocessor nodes, best first. `cls` is
// the node class as /object_info names it (comfyui_controlnet_aux); `inputs` are values we set,
// every other required input takes the server's default or first choice. verified: false = the class
// name comes from the node pack's source, not from a run against a server here.
export const DEPTH_NODES = [
  { cls: 'DepthAnythingV2Preprocessor', name: 'Depth Anything V2', inputs: { resolution: 512 }, verified: false },
  { cls: 'DepthAnythingPreprocessor', name: 'Depth Anything', inputs: { resolution: 512 }, verified: false },
  { cls: 'Zoe_DepthAnythingPreprocessor', name: 'Zoe Depth Anything', inputs: { resolution: 512 }, verified: false },
  { cls: 'MiDaS-DepthMapPreprocessor', name: 'MiDaS', inputs: { resolution: 512 }, verified: false },
  { cls: 'Zoe-DepthMapPreprocessor', name: 'ZoeDepth', inputs: { resolution: 512 }, verified: false },
  { cls: 'LeReS-DepthMapPreprocessor', name: 'LeReS', inputs: { resolution: 512 }, verified: false }
];

// Talking portraits (0.3.0): where the eyes and the mouth are on the pictures that ship with the
// starter worlds (the portrait and its cut-out sprite share one layout), measured by hand on the
// 704 x 1029 files. Stored as each picture's marks when a starter opens, so every starter character
// blinks and talks from the first minute; a user can move them with "Mark the face". Keyed by
// the art file slug (data/starter-art.js artSlug of the name).
export const STARTER_FACE_MARKS = {
  'edda-vane': { eyes: [[0.433, 0.422], [0.575, 0.42]], mouth: [0.511, 0.509], size: 0.037 },
  'ines-okafor': { eyes: [[0.459, 0.226], [0.607, 0.232]], mouth: [0.526, 0.303], size: 0.045 },
  'maren-holt': { eyes: [[0.383, 0.216], [0.509, 0.197]], mouth: [0.459, 0.29], size: 0.05 },
  'tobias-renn': { eyes: [[0.429, 0.24], [0.529, 0.222]], mouth: [0.514, 0.31], size: 0.032 },
  'dex-marrow': { eyes: [[0.4015, 0.148], [0.4855, 0.134]], mouth: [0.464, 0.207], size: 0.025 },
  'inspector-halloran-pike': { eyes: [[0.434, 0.221], [0.516, 0.2015]], mouth: [0.479, 0.2924], size: 0.03 },
  'juno-vasquez-lim': { eyes: [[0.4105, 0.276], [0.5266, 0.2626]], mouth: [0.475, 0.345], size: 0.042 },
  'seraphine-kray': { eyes: [[0.5046, 0.2558], [0.633, 0.265]], mouth: [0.566, 0.345], size: 0.046 },
  'brother-caddoc': { eyes: [[0.461, 0.2277], [0.566, 0.2246]], mouth: [0.506, 0.313], size: 0.03 },
  'lord-chancellor-oswin-thale': { eyes: [[0.456, 0.282], [0.5645, 0.2846]], mouth: [0.5195, 0.3615], size: 0.034 },
  'queen-maelis-vohr': { eyes: [[0.4348, 0.254], [0.549, 0.244]], mouth: [0.487, 0.3226], size: 0.037 },
  'ser-ysolde-karrow': { eyes: [[0.442, 0.2087], [0.5447, 0.209]], mouth: [0.4998, 0.279], size: 0.034 }
};

// Adult tag vocabulary (the Tags preset), offered to image.prompt when the story's rating is
// explicit or unbound, so a revealing or sexual moment gets the precise booru tag rather than a
// vague phrase. Every tag here is for adults only. Editable like every other built-in.
export const TAG_BANK = {
  sex: 'vaginal_sex anal_sex oral_sex blowjob cunnilingus deepthroat facesitting paizuri titfuck handjob fingering grinding nipple_play spanking hair_pulling biting scratching creampie cum_on_body cum_on_face after_sex_leak',
  physique: 'large_breasts small_breasts hanging_breasts thick_thighs wide_hips soft_belly muscular_woman tall_woman pregnant visible_pubic_hair shaved breast_bounce jiggle_physics thigh_squish belly_bulge back_arch',
  restraints: 'bound_to_furniture chained_to_radiator tied_to_bedframe spreader_bar fixed_ankles locked_wrists metal_shackles spread_eagle suspension_bondage cage_confinement stockades pillory display_frame',
  degradation: 'human_furniture human_footstool human_ashtray floor_mat face_stepping spit_upon written_on_body collar_and_leash property_tag used_like_object human_urinal human_toilet multiple_users',
  public: 'public_exposure street_exposure crowd_watching window_exposure balcony_exhibition public_transport glory_hole public_restroom public_bench public_park caught_naked public_use public_urination',
  clothed: 'clothed_sex dry_humping clothed_orgasm cum_on_clothes concealed_vibrator vibrating_panties remote_control_orgasm through_fabric panty_rub',
  fluids: 'grool_flow soaked_through_clothes dripping_on_floor sticky_thighs stringing_juice excessive_sweat sweat_dripping drool_dribble spit_strings tear_streaks squirt wet_spot',
  caught: 'stealth_masturbation quiet_orgasm suppressed_moans under_desk_masturbation bathroom_masturbation closet_masturbation caught_masturbating walked_in_on covering_up trying_not_to_moan trying_not_to_squirt secret_from_partner',
  aftermath: 'post_orgasm_limpness oversensitive_clit trembling_legs weak_knees post_coital_drip leaking_fluids used_expression blank_stare disheveled_hair smeared_makeup clothing_in_disarray sore_pussy tender_nipples crying_afterwards',
  body: 'anal_gaping loose_hole stretched_pussy puffy_lips swollen_clit engorged_labia stretch_marks',
  clothesFail: 'visible_camel_toe sheer_fabric_nipple see-through_wet_clothes bra_through_shirt visible_panty_line bra_strap_slip downblouse upskirt panty_peek wedgie_visible visible_areola nipple_show_through_cloth',
  force: 'forced_sex forced_orgasm blackmailed power_imbalance used_as_object crying_during_sex resigned_expression drugged_state sleep_sex taken_by_surprise',
  bodyFunctions: 'public_peeing wetting_clothes soiled_clothes menstruation_stain period_spot visible_sanitary_pad tampon_string body_odor_public',
  oblivious: 'oblivious_nudity accidental_exposure wardrobe_malfunction casual_nudity topless_casual bottomless_casual naked_apron home_nudity see_through_fabric stealth_bottomless voyeur_unaware realization_moment',
  weird: 'nude_in_workplace time_stop_nudity cursed_nudity magical_undress'
};

/** The tag bank as prompt text: one "CATEGORY: tags" line each. */
export function tagBankText(bank = TAG_BANK) {
  return Object.entries(bank).map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toUpperCase()}: ${String(v).trim().split(/\s+/).join(', ')}`).join('\n');
}

// Ratings whose image prompts get the tag bank.
export const TAG_BANK_RATINGS = ['explicit', 'unbound'];

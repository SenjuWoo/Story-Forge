// Prose styles, narrative options and sampler presets. All editable in the app.

export const STYLES = [
  {
    id: 'cinematic',
    name: 'Cinematic',
    summary: 'Clear, visual, scene-driven. The default.',
    directive: 'Style: cinematic. Stage every scene so it can be seen: where people stand, the light, what moves. Open on action or image, not explanation. Dialogue is short and carries subtext. Cut hard between beats; no throat-clearing.'
  },
  {
    id: 'literary',
    name: 'Literary',
    summary: 'Interior, precise, patient.',
    directive: 'Style: literary. Favour the exact noun and the unexpected, true detail over ornament. Let interior life press against what is said aloud. Sentences vary on purpose; a short one lands after a long one. Trust the reader with silence and implication.'
  },
  {
    id: 'visceral',
    name: 'Visceral',
    summary: 'Maximum sensory detail: sight, sound, smell, touch, taste.',
    directive: 'Style: visceral. Every scene is built from the senses. Sight: light, colour, texture, how bodies and cloth move. Sound: name the source and spell the noise (a wet click, a hard THUD, a breath that breaks). Smell and taste: sweat, metal, smoke, salt, skin. Touch: temperature, pressure, grit, ache. Involuntary tells give people away: a flush, a tremor, a swallow. Name the act and the object plainly; never reach for a metaphor where a concrete word exists.'
  },
  {
    id: 'pulp',
    name: 'Pulp',
    summary: 'Fast, punchy, shameless momentum.',
    directive: 'Style: pulp. Short paragraphs, strong verbs, constant forward motion. Every scene ends with a hook or a hit. Wit is dry, danger is immediate, and nobody stops to reflect for long.'
  },
  {
    id: 'minimal',
    name: 'Minimalist',
    summary: 'Spare sentences. What is unsaid does the work.',
    directive: 'Style: minimalist. Plain words, short declarative sentences, almost no adjectives or adverbs. Report what people do and say and let the reader feel the rest. No stated emotions, no figures of speech.'
  },
  {
    id: 'gothic',
    name: 'Gothic',
    summary: 'Lush, shadowed, ornate.',
    directive: 'Style: gothic. Long, winding sentences heavy with atmosphere: decay, candlelight, weather, architecture that watches. Dread accumulates in the details. Beauty and rot share every image.'
  },
  {
    id: 'noir',
    name: 'Noir',
    summary: 'Hard-boiled voice, wet streets, bad decisions.',
    directive: 'Style: noir. A weary, wry narrating voice. Rain, neon, cigarette smoke, cheap rooms. Similes are sharp and sour. Everyone wants something and nobody says it straight.'
  },
  {
    id: 'light-novel',
    name: 'Light novel',
    summary: 'Breezy, character-forward, anime pacing.',
    directive: 'Style: light novel. Quick chapters, expressive reactions, banter with comic timing, inner commentary from the lead. Clear emotional beats, vivid set pieces, a hook at the end of each scene.'
  },
  {
    id: 'fairy-tale',
    name: 'Fairy tale',
    summary: 'A teller\'s voice, simple and strange.',
    directive: 'Style: fairy tale. A storyteller speaks: plain rhythm, rule of three, strange things stated as fact. Places and people are named by what they are. Wonder and menace sit side by side.'
  },
  {
    id: 'comic',
    name: 'Comedic',
    summary: 'Timing, escalation, straight faces.',
    directive: 'Style: comedic. Build jokes from character and escalation, not from winking at the reader. Play absurdity with a straight face. Specific beats funnier than general; end beats on the turn.'
  }
];

export const POVS = [
  { id: 'first', name: 'First person', line: 'first person ("I"), inside the narrator\'s head and limited to what they know' },
  { id: 'second', name: 'Second person', line: 'second person ("you"), the reader is the protagonist' },
  { id: 'third-limited', name: 'Third person limited', line: 'third person limited, close on one viewpoint character per scene' },
  { id: 'third-omniscient', name: 'Third person omniscient', line: 'third person omniscient, free to move between minds and places' }
];

export const TENSES = [
  { id: 'past', name: 'Past tense' },
  { id: 'present', name: 'Present tense' }
];

// words = target for one generation; the engine converts to max_tokens and auto-continues when cut.
export const LENGTHS = [
  { id: 'short', name: 'Short', words: 150 },
  { id: 'medium', name: 'Medium', words: 350 },
  { id: 'long', name: 'Long', words: 700 },
  { id: 'epic', name: 'Epic', words: 1300 }
];

export const SAMPLERS = [
  { id: 'precise', name: 'Precise', summary: 'Steady and consistent.', params: { temperature: 0.7, top_p: 0.9 } },
  { id: 'woojuice', name: 'WooJuice', summary: 'The writing default: temperature 1, top-p 0.95, as WooJuice V12.1 runs.', params: { temperature: 1, top_p: 0.95 } },
  // The curated chat presets (WooJuice V12.1 / SPEECH), sampler side: same temperature and top-p,
  // plus the reasoning effort those files carry, so chat never has to share the writing sampler.
  { id: 'woojuice-chat', name: 'WooJuice chat', summary: 'Chat and group chat: temperature 1, top-p 0.95, reasoning effort low, max tokens 8192 (WooJuice V12.1).', params: { temperature: 1, top_p: 0.95, reasoning_effort: 'low', max_tokens: 8192 } },
  { id: 'woojuice-speech', name: 'WooJuice speech', summary: 'Voice calls: temperature 1, top-p 0.95, reasoning effort medium, max tokens 6000 (WooJuice V12.1 SPEECH).', params: { temperature: 1, top_p: 0.95, reasoning_effort: 'medium', max_tokens: 6000 } },
  { id: 'woojuice-rpg', name: 'WooJuice RPG', summary: 'RPG mode prose: temperature 1, top-p 0.95, reasoning effort low, max tokens 8192 (WooJuice V12.1 values).', params: { temperature: 1, top_p: 0.95, reasoning_effort: 'low', max_tokens: 8192 } },
  { id: 'woojuice-vn', name: 'WooJuice visual novel', summary: 'Visual novel scripts: temperature 0.95, top-p 0.95, the VN task\'s own heat.', params: { temperature: 0.95, top_p: 0.95 } },
  { id: 'woojuice-sim', name: 'WooJuice living world', summary: 'Living-world direction and scenes: temperature 0.9, top-p 0.95.', params: { temperature: 0.9, top_p: 0.95 } },
  { id: 'balanced', name: 'Balanced', summary: 'A touch steadier than WooJuice.', params: { temperature: 0.95, top_p: 0.95 } },
  { id: 'creative', name: 'Creative', summary: 'Riskier word choice, more surprise.', params: { temperature: 1.15, top_p: 0.97, min_p: 0.03 } },
  { id: 'wild', name: 'Wild', summary: 'Unhinged. Expect a mess sometimes.', params: { temperature: 1.4, top_p: 0.98, min_p: 0.05, repetition_penalty: 1.05 } }
];

// Utility (JSON, summaries) calls always use these unless the task overrides them.
export const UTILITY_PARAMS = { temperature: 0.6, top_p: 0.9 };

export const DEFAULT_STYLE_ID = 'cinematic';
export const DEFAULT_SAMPLER_ID = 'woojuice';

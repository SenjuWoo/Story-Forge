// Small word tables for the offline demo writer (demo.js). Plain data; deterministic use only.

/** Given names for invented characters. */
export const GIVEN = ['Ada', 'Bram', 'Cass', 'Dorian', 'Edda', 'Fen', 'Greta', 'Hale', 'Ilse', 'Jory', 'Kesh', 'Lio', 'Mira',
  'Nell', 'Orin', 'Pia', 'Quill', 'Rook', 'Sabe', 'Tamsin', 'Ulla', 'Vey', 'Wren', 'Xan', 'Yara', 'Zeb', 'Anouk', 'Caspian',
  'Delphine', 'Emrys', 'Farah', 'Ines', 'Juno', 'Kit', 'Leander', 'Marisol', 'Nikolai', 'Odile', 'Petra', 'Ravi', 'Selma', 'Tobin'];

/** Family names for invented characters. */
export const FAMILY = ['Ashdown', 'Blackwood', 'Corrin', 'Dunmore', 'Ellery', 'Fairweather', 'Greaves', 'Holloway', 'Ivers',
  'Kestrel', 'Lark', 'Marlow', 'Nakamura', 'Okafor', 'Pell', 'Quint', 'Rourke', 'Salt', 'Thorne', 'Underhill', 'Vance', 'Whitlock',
  'Yoon', 'Zamora', 'Achterberg', 'Brennan', 'Castellanos', 'Desai'];

/** Syllables for invented place and lore names. */
export const SYLLABLES = ['ar', 'ven', 'mor', 'thal', 'kess', 'lin', 'dra', 'ost', 'hal', 'ri', 'vel', 'cor', 'wyn', 'sa', 'teg',
  'bur', 'ish', 'nor', 'mar', 'ell'];

/** Story roles handed to invented cast members. */
export const ROLES = ['protagonist', 'antagonist', 'ally', 'rival', 'love interest', 'mentor', 'wildcard'];

/** One-line sketches per story role. */
export const ROLE_LINES = {
  protagonist: 'wants to set one thing right and keeps choosing the hard way to do it',
  antagonist: 'believes the town would fall apart without the lie they protect',
  ally: 'has a practical skill, a short temper and a debt they never mention',
  rival: 'wants the same prize for a better reason and says so loudly',
  'love interest': 'notices everything and pretends not to, which is its own kind of answer',
  mentor: 'taught the wrong lesson once and has been trying to unteach it since',
  wildcard: 'sells information to every side and keeps the best piece for themself'
};

/** Adjectives for invented place names. */
export const PLACE_ADJ = ['Crooked', 'Drowned', 'Lantern', 'Silent', 'Copper', 'Hollow', 'Gilded', 'Salt', 'Iron', 'Last',
  'Ember', 'Grey', 'Velvet', 'Broken', 'Northern'];

/** Place kinds with name nouns and descriptions. */
export const PLACE_KINDS = {
  default: ['tavern', 'market', 'bridge', 'archive', 'harbour', 'garden', 'tower', 'workshop'],
  fantasy: ['tavern', 'ruined chapel', 'market square', 'watchtower', 'river ford', 'witch\'s cottage'],
  'dark-fantasy': ['ossuary', 'keep', 'gibbet crossroads', 'chapel', 'charnel field', 'abbey'],
  scifi: ['docking ring', 'hydroponics deck', 'bridge', 'cargo hold', 'observation dome', 'med bay'],
  cyberpunk: ['noodle bar', 'clinic', 'rooftop', 'night market', 'data den', 'flooded arcade'],
  horror: ['farmhouse', 'cellar', 'chapel', 'motel', 'woods', 'hospital wing'],
  romance: ['bakery', 'rooftop garden', 'bookshop', 'train platform', 'gallery', 'seaside cafe'],
  erotica: ['studio', 'hotel suite', 'bathhouse', 'cabin', 'gallery', 'private club'],
  mystery: ['study', 'station', 'library', 'boathouse', 'pub', 'records office'],
  thriller: ['safehouse', 'airport lounge', 'parking garage', 'embassy', 'server room', 'ferry'],
  'slice-of-life': ['noodle stand', 'kitchen', 'laundrette', 'bus stop', 'allotment', 'corner shop'],
  'post-apocalyptic': ['water tower', 'mall ruin', 'bunker', 'rail yard', 'greenhouse', 'trading post'],
  isekai: ['guild hall', 'dungeon gate', 'inn', 'training ground', 'royal court', 'forest shrine'],
  historical: ['counting house', 'harbour', 'chapel', 'tavern', 'printing shop', 'manor'],
  superhero: ['rooftop', 'lab', 'diner', 'precinct', 'tower lobby', 'subway tunnel'],
  western: ['saloon', 'livery', 'jail', 'church', 'ranch', 'canyon camp'],
  mythic: ['crossroads', 'sacred grove', 'river bank', 'hearth hall', 'barrow', 'mountain shrine']
};

/** Tone phrases per genre id. */
export const TONES = {
  default: 'tense, specific, quietly funny',
  fantasy: 'wondrous, costly, warm-hearted', 'dark-fantasy': 'grim, ornate, hungry', scifi: 'cool, curious, human',
  cyberpunk: 'wet, electric, cynical', horror: 'creeping, intimate, wrong', romance: 'warm, aching, playful',
  erotica: 'heated, teasing, intimate', mystery: 'clever, rainy, suspicious', thriller: 'fast, paranoid, sharp',
  'slice-of-life': 'gentle, observant, bittersweet', 'post-apocalyptic': 'dusty, stubborn, tender', isekai: 'bright, gamey, earnest',
  historical: 'textured, formal, sly', superhero: 'bold, bruised, wry', western: 'dry, sunburnt, laconic', mythic: 'old, strange, lyrical'
};

/** Story themes. */
export const THEMES = ['trust and its price', 'what we owe the dead', 'power and appetite', 'home as a choice', 'secrets that protect',
  'second chances', 'the cost of a promise', 'who gets to remember'];

/** Hair descriptions for appearances and visual tags. */
export const HAIR = ['cropped black hair', 'a rope of auburn braid', 'grey-streaked curls', 'shaved sides and a dark top knot',
  'loose honey-blonde hair', 'close-cut silver hair', 'ink-blue hair tied back'];
/** Eye descriptions. */
export const EYES = ['grey eyes', 'dark brown eyes', 'pale green eyes', 'amber eyes', 'hazel eyes', 'black eyes'];
/** Body builds. */
export const BUILD = ['tall and rangy', 'short and solid', 'broad-shouldered', 'lean and quick', 'soft-bodied and strong', 'wiry'];
/** Clothing descriptions. */
export const CLOTHES = ['a patched oilskin coat', 'a fitted dark waistcoat', 'a long waxed coat', 'work boots and rolled sleeves',
  'a high-collared jacket', 'a wool jumper gone at the cuffs'];
/** Distinguishing marks. */
export const MARKS = ['a burn scar along one forearm', 'a crooked nose set badly', 'ink-stained fingers', 'a chipped front tooth',
  'a small tattoo behind one ear', 'freckles across the cheekbones'];

/** Speaking voices. */
export const VOICES = ['dry and unhurried, answers questions with better questions', 'fast and warm, three questions at once',
  'clipped, prices everything out loud', 'soft and exact, never wastes a word', 'loud, cheerful, swears creatively'];
/** Personality traits. */
export const TRAITS = ['stubborn', 'generous with strangers', 'guarded with friends', 'curious to a fault', 'proud', 'funny under pressure',
  'secretly sentimental', 'impatient'];
/** Character secrets. */
export const SECRETS = ['once sold out a friend and still pays them back in secret', 'knows who started the fire',
  'is not who their papers say', 'kept a letter that was never theirs to keep', 'owes money to the wrong people'];

/** Small physical actions for prose. */
export const MOVES = ['crossed the room', 'set down a cup', 'looked toward the door', 'rolled a coin over their knuckles',
  'leaned on the counter', 'pulled their coat tighter', 'laughed once, without humour', 'counted something under their breath'];
/** Sensory lines per sense (write.describe). */
export const SENSES = {
  sight: ['lamplight pooled in the dents of the old table', 'dust turned slowly in a bar of window light'],
  sound: ['a kettle ticked as it cooled', 'somewhere a door knocked twice against its frame'],
  smell: ['wet wool and woodsmoke', 'salt, tar and something sweet gone over'],
  taste: ['the metal tang of cold air', 'bitter tea, stewed too long'],
  touch: ['the grain of the bench rough under a palm', 'cold that found the gap at the collar'],
  metaphor: ['the silence sat between them like a third guest', 'the room held its breath the way a house does before a storm']
};

/** Names for invented lore entries. */
export const LORE_NAMES = ['The Old Compact', 'The Night Tithe', 'Salt Law', 'The Lantern Guild', 'The Quiet Year', 'The Ninefold Key',
  'The Bell That Does Not Ring', 'The Ferryman\'s Due', 'The Ash Ledger', 'The Tidewardens'];
/** Lore categories. */
export const LORE_CATEGORIES = ['history', 'faction', 'custom', 'law', 'magic', 'technology', 'creature'];

/** Outline beat titles. */
export const BEATS = ['An ordinary day breaks', 'The invitation', 'A door that should stay shut', 'First lie', 'The price is named',
  'Allies with conditions', 'The floor gives way', 'Wrong about everything', 'One night to choose', 'The reckoning', 'What is left',
  'A new morning'];

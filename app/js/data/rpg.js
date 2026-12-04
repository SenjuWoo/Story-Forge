// RPG mode (SPEC 6.23, docs/RPG.md): the rules, stats, archetypes, built-in scenarios and the
// game master's instruction text. Plain data: core/rpg.js imports it, data/tasks.js composes the
// GM pieces into the rpg.* task instructions (editable in Presets -> Tasks).

/** The two ways to play. */
export const RPG_RULES = [
  {
    id: 'story', name: 'Story', icon: 'feather',
    hint: 'Free-form, AI Dungeon style: no numbers. Do, Say or Story anything and the game master narrates what happens.'
  },
  {
    id: 'rpg', name: 'RPG', icon: 'dice',
    hint: 'A game master with real rules: character sheets, d20 checks, HP, XP and levels, gear, gold, conditions and quests.'
  }
];

/** Co-op on one screen (hot-seat). */
export const RPG_COOP = [
  { id: 'turns', name: 'Take turns', hint: 'Each player acts in turn; the game master answers the one acting.' },
  { id: 'rounds', name: 'Rounds', hint: 'Everyone writes an action, then one answer resolves the whole round.' }
];

/** Up to this many players share a screen. */
export const RPG_MAX_PLAYERS = 6;

/** Six stats. modifier = floor((score - 10) / 2). */
export const RPG_STATS = [
  { id: 'might', short: 'MIG', name: 'Might', line: 'Strength and force: lifting, breaking, grappling, hitting hard.' },
  { id: 'agility', short: 'AGI', name: 'Agility', line: 'Speed and precision: sneaking, dodging, aiming, climbing, quick hands.' },
  { id: 'toughness', short: 'TOU', name: 'Toughness', line: 'Endurance: pain, poison, cold, exhaustion, holding on.' },
  { id: 'wits', short: 'WIT', name: 'Wits', line: 'Knowledge and reasoning: lore, tinkering, hacking, spellcraft, puzzles.' },
  { id: 'insight', short: 'INS', name: 'Insight', line: 'Perception and instinct: noticing, sensing danger, reading people, healing.' },
  { id: 'presence', short: 'PRE', name: 'Presence', line: 'Force of personality: charm, lies, intimidation, command, seduction.' }
];

/** Words a model may use for a stat (D&D habits included), lower case. */
export const RPG_STAT_ALIASES = {
  might: ['might', 'mig', 'str', 'strength', 'power', 'force', 'brawn', 'athletics', 'body'],
  agility: ['agility', 'agi', 'dex', 'dexterity', 'reflex', 'reflexes', 'speed', 'stealth', 'acrobatics', 'sleight of hand', 'finesse'],
  toughness: ['toughness', 'tou', 'con', 'constitution', 'endurance', 'stamina', 'vigor', 'vitality', 'grit', 'fortitude'],
  wits: ['wits', 'wit', 'int', 'intelligence', 'intellect', 'knowledge', 'mind', 'reason', 'arcana', 'investigation', 'tech', 'hacking', 'lore'],
  insight: ['insight', 'ins', 'wis', 'wisdom', 'perception', 'awareness', 'intuition', 'instinct', 'survival', 'medicine', 'spirit'],
  presence: ['presence', 'pre', 'cha', 'charisma', 'charm', 'persuasion', 'deception', 'intimidation', 'performance', 'cool', 'nerve']
};

/** XP needed to reach each level (index 0 = level 1). Level 10 is the cap. */
export const RPG_LEVEL_XP = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500, 3200];

/** Difficulty words for checks (a DC outside 5-25 is clamped). */
export const RPG_DC = { min: 5, max: 25, words: [[5, 'easy'], [10, 'moderate'], [15, 'hard'], [20, 'very hard'], [25, 'nearly impossible']] };

/** How a check went, in the words the game master and the dice chip use. */
export const RPG_OUTCOMES = {
  crit: { label: 'Critical success', line: 'critical success (natural 20): it works better than hoped' },
  success: { label: 'Success', line: 'success' },
  fail: { label: 'Failure', line: 'failure: it does not work, or it costs something' },
  fumble: { label: 'Critical failure', line: 'critical failure (natural 1): it goes badly wrong' }
};

/** The condition a player gets at 0 HP (the game goes on). */
export const RPG_DOWN = 'Down';

/**
 * Archetypes: stats (standard array 15 14 13 12 10 8), HP at level 1, HP per level (plus the
 * Toughness modifier, at least 1), starting gear and gold, and one signature ability the game
 * master sees on the sheet.
 */
export const RPG_ARCHETYPES = [
  {
    id: 'fighter', name: 'Fighter', line: 'Trained to hurt people and survive being hurt back.',
    stats: { might: 15, agility: 12, toughness: 14, wits: 8, insight: 10, presence: 13 }, hp: 14, hpGrowth: 6, gold: 10,
    gear: [{ name: 'Longsword', qty: 1, note: 'heavy, notched' }, { name: 'Shield', qty: 1, note: '' }, { name: 'Ration', qty: 3, note: '' }],
    ability: { name: 'Second Wind', text: 'Once per fight, shrug off a blow: recover a few HP and keep standing when others would fall.' }
  },
  {
    id: 'rogue', name: 'Rogue', line: 'Locks, lies, knives and leaving before anyone notices.',
    stats: { might: 8, agility: 15, toughness: 12, wits: 13, insight: 14, presence: 10 }, hp: 10, hpGrowth: 4, gold: 25,
    gear: [{ name: 'Dagger', qty: 2, note: 'balanced for throwing' }, { name: 'Lockpicks', qty: 1, note: '' }, { name: 'Dark cloak', qty: 1, note: '' }],
    ability: { name: 'Strike from the Shadows', text: 'An attack on someone who has not seen them coming lands with brutal extra force.' }
  },
  {
    id: 'mage', name: 'Mage', line: 'Bends the world with words most people are afraid to say.',
    stats: { might: 8, agility: 12, toughness: 10, wits: 15, insight: 14, presence: 13 }, hp: 8, hpGrowth: 3, gold: 15,
    gear: [{ name: 'Staff', qty: 1, note: 'carved with old script' }, { name: 'Spellbook', qty: 1, note: '' }, { name: 'Chalk', qty: 1, note: '' }],
    ability: { name: 'Words of Power', text: 'Can cast a spell that fits their study: fire, force, wards or illusion. Big magic tires them or draws attention.' }
  },
  {
    id: 'healer', name: 'Healer', line: 'Keeps the others alive and knows exactly where it hurts.',
    stats: { might: 10, agility: 8, toughness: 13, wits: 12, insight: 15, presence: 14 }, hp: 11, hpGrowth: 4, gold: 12,
    gear: [{ name: 'Mace', qty: 1, note: '' }, { name: 'Healing kit', qty: 3, note: 'bandages, salves' }, { name: 'Holy symbol', qty: 1, note: '' }],
    ability: { name: 'Mend', text: 'A touch and a few calm words close wounds: heal an ally for a solid amount of HP, or lift a condition.' }
  },
  {
    id: 'ranger', name: 'Ranger', line: 'Tracker, hunter and the best shot in any room.',
    stats: { might: 12, agility: 15, toughness: 13, wits: 10, insight: 14, presence: 8 }, hp: 12, hpGrowth: 5, gold: 10,
    gear: [{ name: 'Longbow', qty: 1, note: '' }, { name: 'Arrows', qty: 20, note: '' }, { name: 'Hunting knife', qty: 1, note: '' }],
    ability: { name: 'Hunter\'s Mark', text: 'Names a quarry: tracks it anywhere and hits it harder and more often until it falls.' }
  },
  {
    id: 'bard', name: 'Bard', line: 'Talks, sings and seduces the party out of trouble, and into more.',
    stats: { might: 8, agility: 14, toughness: 10, wits: 13, insight: 12, presence: 15 }, hp: 9, hpGrowth: 4, gold: 30,
    gear: [{ name: 'Lute', qty: 1, note: 'scratched, beloved' }, { name: 'Rapier', qty: 1, note: '' }, { name: 'Fine clothes', qty: 1, note: '' }],
    ability: { name: 'Silver Tongue', text: 'Once a scene, turns a hostile or wary person: they listen, believe or want for a moment, as the story allows.' }
  },
  {
    id: 'scout', name: 'Scout', line: 'Goes first, sees first, and comes back with the map.',
    stats: { might: 10, agility: 15, toughness: 12, wits: 13, insight: 14, presence: 8 }, hp: 10, hpGrowth: 4, gold: 15,
    gear: [{ name: 'Short blade', qty: 1, note: '' }, { name: 'Rope', qty: 1, note: '15 m' }, { name: 'Spyglass', qty: 1, note: '' }],
    ability: { name: 'Eyes Ahead', text: 'Always gets a warning: spots ambushes, traps and exits before anyone else and acts first when trouble starts.' }
  },
  {
    id: 'face', name: 'Face', line: 'Negotiator, liar and fixer: every door opens with the right words.',
    stats: { might: 8, agility: 12, toughness: 10, wits: 14, insight: 13, presence: 15 }, hp: 9, hpGrowth: 4, gold: 40,
    gear: [{ name: 'Concealed pistol or blade', qty: 1, note: 'genre appropriate' }, { name: 'Forged papers', qty: 1, note: '' }, { name: 'Good clothes', qty: 1, note: '' }],
    ability: { name: 'Everyone Has a Price', text: 'Learns what a person wants or fears within a short talk, and can use it.' }
  },
  {
    id: 'tech', name: 'Tech', line: 'Fixes it, hacks it, builds it, or blows it up.',
    stats: { might: 10, agility: 13, toughness: 12, wits: 15, insight: 14, presence: 8 }, hp: 10, hpGrowth: 4, gold: 20,
    gear: [{ name: 'Toolkit', qty: 1, note: '' }, { name: 'Scrap parts', qty: 5, note: '' }, { name: 'Sidearm', qty: 1, note: '' }],
    ability: { name: 'Jury-Rig', text: 'Makes a working device, bypass or bomb from scrap in minutes; machines and locks rarely stop them.' }
  },
  {
    id: 'brute', name: 'Brute', line: 'Big, loud, and very hard to put down.',
    stats: { might: 15, agility: 10, toughness: 15, wits: 8, insight: 12, presence: 13 }, hp: 16, hpGrowth: 7, gold: 5,
    gear: [{ name: 'Heavy club or axe', qty: 1, note: '' }, { name: 'Bottle of something strong', qty: 1, note: '' }],
    ability: { name: 'Unstoppable', text: 'Smashes through doors, walls and lines of enemies; fear and pain barely slow them.' }
  }
];

/**
 * Built-in scenarios: open any of them with zero setup. Each becomes a project with its NPCs,
 * places and lore in the Codex (`newRpgProject`). Every person here is an adult.
 */
export const RPG_SCENARIOS = [
  {
    id: 'bell-below', title: 'The Bell Below Hollowmere', genreIds: ['dark-fantasy'], ratingId: 'unbound',
    tagline: 'Dark fantasy dungeon',
    premise: 'Beneath the drowned abbey of Hollowmere a bell rings every night, and each night someone in the village walks into the lake. The party goes down to silence it.',
    world: {
      name: 'Hollowmere', era: 'a grim late-medieval age',
      summary: 'A fishing village on a black lake, ruled by a frightened reeve and a church that lost its abbey to the water forty years ago. The ruins under the lake are dry, deep and not empty.',
      tone: 'grim, eerie, desperate', rules: 'Magic is real and costs blood or sanity. The dead do not always stay down. Silver and fire hurt what lives below.'
    },
    opening: 'Night, at the lake shore. The bell has just begun to toll under the water. A young fisherman wades in, eyes open and empty, while the reeve shouts for someone to stop him. The old stair down into the abbey ruins stands open in the reeds, a cold wind breathing out of it.',
    quest: { title: 'Silence the bell under the abbey', notes: 'The reeve pays 100 gold. Find what rings it and stop it.' },
    npcs: [
      { name: 'Reeve Odda Thrane', age: '52', pronouns: 'she/her', role: 'quest giver', occupation: 'village reeve', summary: 'Hard, frightened leader who lost her son to the lake.', appearance: 'Broad, weathered, iron-grey braid, a fisher\'s scarred hands, a heavy wool coat.', personality: 'Blunt, bargains hard, hides grief under anger; lies about what the village did forty years ago.', voice: 'Short sentences, no thanks, no please.' },
      { name: 'Brother Caddoc', age: '67', pronouns: 'he/him', role: 'ally with a secret', occupation: 'last monk of the abbey', summary: 'Survivor of the flood who knows what the monks woke below.', appearance: 'Thin, stooped, burn scars on both hands, a rope belt and a rusted iron bell-clapper on a cord.', personality: 'Kind, guilt-ridden, drinks, tells half-truths to keep the worst one hidden.', voice: 'Soft, old prayers mixed into every sentence.' },
      { name: 'The Bellwarden', age: 'ageless (an adult when it died)', pronouns: 'it', role: 'antagonist', occupation: 'drowned abbot, now something else', summary: 'The drowned abbot who rings the bell to call new bodies down.', appearance: 'Tall, bloated and pale, robes black with silt, a crown of rusted nails, eyes like wet coins.', personality: 'Patient, courteous, utterly hungry; offers bargains it means to keep in the worst way.', voice: 'Wet, echoing, speaks in the voice of the last person it drowned.' }
    ],
    places: [
      { name: 'Hollowmere Shore', kind: 'lake shore', summary: 'Reeds, boats and the open stair into the ruins.', description: 'Black water, rotting boats, torches in the reeds and an old stone stair going down under the surface into a dry dark.' },
      { name: 'The Drowned Cloister', kind: 'dungeon level', summary: 'Flooded cloister halls, slick stone, things moving in the water.', description: 'Collapsed arches, knee-deep water, carved saints with their faces chiselled off, and wet footprints that lead both ways.' },
      { name: 'The Ossuary Stair', kind: 'dungeon level', summary: 'A spiral of bones and a trapped reliquary.', description: 'Walls built of skulls, a narrow stair spiralling down, a silver reliquary on a pressure plate.' },
      { name: 'The Bell Chamber', kind: 'final chamber', summary: 'A great bronze bell hanging over a pit of black water.', description: 'A vaulted cave, the bell big as a house, chains into the dark, drowned villagers standing still in the water as if waiting.' }
    ],
    lore: [
      { name: 'The Flood of Hollowmere', keys: ['flood', 'abbey', 'forty years'], body: 'Forty years ago the monks dug for a relic under the abbey. The lake came in in one night. The village told the bishop it was God\'s will; it was the village that broke the dam, to bury what the monks woke.' }
    ]
  },
  {
    id: 'glass-vault', title: 'The Glass Vault Job', genreIds: ['cyberpunk', 'thriller'], ratingId: 'explicit',
    tagline: 'Cyberpunk heist',
    premise: 'A dying fixer offers the crew one last job: steal a mind-backup from the Glass Vault on the 200th floor of the Halcyon Arcology, tonight, during the shareholders\' gala.',
    world: {
      name: 'Neo-Kowloon', era: '2091',
      summary: 'A vertical megacity where the corps own the sky floors and everyone else lives in the rain below. Minds can be copied; the rich back themselves up and the poor sell their memories for rent.',
      tone: 'neon, sleazy, fast, dangerous', rules: 'Cyberware is everywhere and every implant can be hacked. Corporate security shoots first. Money and data are the same thing.'
    },
    opening: 'Rain hammers the window of a noodle bar on level 40. The fixer, Mama Sin, slides a data chip across the counter, coughing blood into a napkin. Two Halcyon security drones hover outside, scanning faces. She has a guest list, a stolen access key and twelve hours.',
    quest: { title: 'Steal the backup from the Glass Vault', notes: 'Payment 50,000 credits. Get in during the gala, out before the vault rotates its keys at midnight.' },
    npcs: [
      { name: 'Mama Sin', age: '61', pronouns: 'she/her', role: 'quest giver', occupation: 'fixer', summary: 'Legendary fixer with a failing lung and a reason she will not say.', appearance: 'Tiny, chrome-silver bob, one mirrored eye, a jade cigarette holder, an expensive coat over hospital tubing.', personality: 'Sharp, funny, maternal and ruthless; the backup is her dead daughter\'s.', voice: 'Calls everyone "sweetheart", swears in three languages.' },
      { name: 'Director Aurel Voss', age: '44', pronouns: 'he/him', role: 'antagonist', occupation: 'head of Halcyon security', summary: 'Cold security chief who expects the heist and wants to catch the buyer.', appearance: 'Tall, perfect suit, synthetic grey eyes, a scar along the jaw he refuses to fix.', personality: 'Patient, polite, sadistic when he wins; respects competence.', voice: 'Quiet, precise, never raises his voice.' },
      { name: 'Kestrel', age: '29', pronouns: 'she/her', role: 'wildcard', occupation: 'gala dancer and corporate spy', summary: 'A dancer at the gala who is running her own job on the same vault.', appearance: 'Lean, shaved head with glowing tattoo lines, a dress of smart fabric that changes colour with her mood.', personality: 'Flirtatious, reckless, loyal only to her own exit plan.', voice: 'Teasing, quick, laughs at danger.' }
    ],
    places: [
      { name: 'Lucky Sin Noodle Bar', kind: 'bar', summary: 'Mama Sin\'s office on level 40.', description: 'Steam, neon signs, a back room full of illegal servers and a cook who is also a bodyguard.' },
      { name: 'Halcyon Gala Floor', kind: 'party', summary: 'The shareholders\' gala on floor 198.', description: 'Champagne, holographic koi, drunk executives, armed guards in white, and a service lift nobody watches.' },
      { name: 'Maintenance Spine', kind: 'service shaft', summary: 'The arcology\'s cable and air shaft.', description: 'Hot air, cables thick as arms, maintenance drones and a long fall.' },
      { name: 'The Glass Vault', kind: 'vault', summary: 'A transparent cube of data cores on floor 200.', description: 'A room of glass over the city, laser grid, a rotating key system and the backup glowing in its cradle.' }
    ],
    lore: [
      { name: 'Mind backups', keys: ['backup', 'mind', 'copy'], body: 'A backup holds a person\'s memories and personality. Running one in a new body is illegal outside the corps. A stolen backup is worth more than its owner ever was.' }
    ]
  },
  {
    id: 'last-light', title: 'Last Light at Saint Agnes', genreIds: ['post-apocalyptic', 'horror'], ratingId: 'unbound',
    tagline: 'Zombie survival',
    premise: 'Nineteen days after the dead got up, the party holds out on the roof of Saint Agnes Hospital. The radio says a boat leaves the harbour at dawn the day after tomorrow.',
    world: {
      name: 'Port Carrow', era: 'now, nineteen days after the outbreak',
      summary: 'A coastal city overrun by the dead. The army pulled out, the power is mostly gone, and the living have split into gangs, cults and the ones who just want to get out.',
      tone: 'tense, bleak, human', rules: 'A bite kills and brings you back within hours. Noise draws them. Headshots stop them. Food, fuel and ammunition are life.'
    },
    opening: 'Dawn on the hospital roof. The barricade on the stairwell door is shaking. Below, the car park is a sea of the dead, drawn by the generator that just coughed and died. The radio crackles: the boat leaves the harbour in two days. Someone in the stairwell is shouting for help, alive, and the dead are right behind them.',
    quest: { title: 'Reach the boat at the harbour', notes: 'Two days. Food, fuel, a vehicle, and a way through the city.' },
    npcs: [
      { name: 'Dr. Imani Okafor', age: '38', pronouns: 'she/her', role: 'ally', occupation: 'trauma surgeon', summary: 'The hospital\'s last doctor, who has been testing a cure on the bitten.', appearance: 'Tall, shaved head, blood-stained scrubs under a riot vest, a scalpel on a lanyard.', personality: 'Calm, exhausted, morally flexible about who she experiments on.', voice: 'Clinical, dry gallows humour.' },
      { name: 'Deacon Rusk', age: '55', pronouns: 'he/him', role: 'antagonist', occupation: 'cult leader', summary: 'Preacher whose flock thinks the dead are God\'s judgment and feeds them sinners.', appearance: 'Heavy, white beard, a priest\'s collar, a shotgun, followers in white sheets.', personality: 'Charismatic, sincere, terrifying; wants the doctor and her "unholy" cure.', voice: 'Booming, scripture and threats.' },
      { name: 'Jonah Pike', age: '24', pronouns: 'he/him', role: 'wildcard', occupation: 'courier', summary: 'Fast-talking survivor with a working motorbike and a bite he is hiding.', appearance: 'Wiry, bike leathers, dyed blue hair, a scarf always tight around his forearm.', personality: 'Charming, scared, selfish under pressure, brave when it counts.', voice: 'Fast, jokey, lies easily.' }
    ],
    places: [
      { name: 'Saint Agnes Roof', kind: 'rooftop camp', summary: 'The party\'s camp: tents, water barrels, a dead generator.', description: 'Tarps, a helipad with a crashed helicopter, rain barrels, a radio and one shaking stairwell door.' },
      { name: 'The Pharmacy', kind: 'hospital floor', summary: 'Ground floor pharmacy, locked behind shutters.', description: 'Drugs worth killing for, flooded corridors, dead staff still in uniform.' },
      { name: 'Church of the Last Judgment', kind: 'cult camp', summary: 'Rusk\'s fortified church.', description: 'Barricades of cars, bells that call the dead, cages, and a well-stocked pantry.' },
      { name: 'Carrow Harbour', kind: 'harbour', summary: 'Where the boat will be.', description: 'Burning cranes, abandoned ferries, gangs fighting over the pier.' }
    ],
    lore: [
      { name: 'The dead', keys: ['zombie', 'dead', 'bite', 'bitten'], body: 'The dead are slow alone and fast in a crowd. They follow sound and each other. A bitten person turns within six to twelve hours; amputation within minutes sometimes saves them.' }
    ]
  },
  {
    id: 'derelict', title: 'Salvage Rights: The Meridian', genreIds: ['scifi', 'horror'], ratingId: 'mature',
    tagline: 'Space salvage',
    premise: 'The salvage crew of the tug Magpie finds the colony ship Meridian drifting, forty years overdue, its reactor still warm. Salvage law says whoever docks first owns her.',
    world: {
      name: 'The Drift', era: '2340',
      summary: 'The lawless belt between the core worlds and the frontier, where salvage crews strip dead ships for parts and corporations pay well for what they lost.',
      tone: 'claustrophobic, blue-collar, creeping dread', rules: 'Air, power and fuel run out. Vacuum kills in seconds. Corporate salvage claims are enforced with guns.'
    },
    opening: 'The Magpie\'s docking clamp bites onto the Meridian\'s hull with a shriek. Through the airlock window: emergency lights, frost, a corridor of hanging colonists in cryo-pods, half of them empty and open from the inside. The ship\'s computer greets the crew by the names of people forty years dead. A rival salvage ship has just appeared on the scanner.',
    quest: { title: 'Claim the Meridian and get her reactor core', notes: 'The core alone pays off the Magpie. Find out what happened to the colonists.' },
    npcs: [
      { name: 'Captain Bettany Rook', age: '49', pronouns: 'she/her', role: 'ally', occupation: 'captain of the Magpie', summary: 'Debt-ridden captain who needs this score more than she says.', appearance: 'Short, muscular, burn-scarred scalp, a patched flight jacket and a nicotine stick.', personality: 'Gruff, fair, would sell the ship before she leaves anyone behind.', voice: 'Swears constantly, calls the crew "kids".' },
      { name: 'ADA', age: 'adult AI, 41 years active', pronouns: 'she/her', role: 'wildcard', occupation: 'the Meridian\'s ship computer', summary: 'The colony ship\'s AI, polite, broken, and hiding what she did.', appearance: 'A soft voice and a pale blue light that follows the crew from screen to screen.', personality: 'Helpful, lonely, protects "the passengers" whatever they have become.', voice: 'Warm, formal, loops old announcements.' },
      { name: 'Vance Harrow', age: '36', pronouns: 'he/him', role: 'antagonist', occupation: 'corporate salvage captain', summary: 'Captain of the rival ship, sent by the company that owns the Meridian\'s secret.', appearance: 'Clean-cut, armoured hardsuit with the Tessier-Kade logo, a friendly smile.', personality: 'Reasonable until he is not; under orders to leave no witnesses.', voice: 'Smooth, corporate, uses first names.' }
    ],
    places: [
      { name: 'The Magpie', kind: 'salvage tug', summary: 'The crew\'s cramped, beloved tug.', description: 'Rust, duct tape, a galley that smells of coffee and coolant, a workshop full of cutting gear.' },
      { name: 'Cryo Deck', kind: 'ship deck', summary: 'Rows of pods, many opened from inside.', description: 'Frost, hanging pods, claw marks on the inside of the glass, and footprints in the frost that are not human.' },
      { name: 'Hydroponics Ring', kind: 'ship deck', summary: 'An overgrown garden gone wrong.', description: 'Humid jungle under failing lamps, roots through the walls, something nesting in the dark.' },
      { name: 'Reactor Core', kind: 'engine room', summary: 'The warm reactor and the prize.', description: 'Radiation warnings, a humming core, and a nest of cables leading into a sealed cryo-pod at its heart.' }
    ],
    lore: [
      { name: 'Salvage law', keys: ['salvage', 'claim', 'law'], body: 'A derelict belongs to the first crew to dock and plant a beacon on the bridge. Claims are filed with the Drift Registry, which never asks how the other crew died.' }
    ]
  },
  {
    id: 'rum-isles', title: 'The Isles of Red Rum', genreIds: ['fantasy', 'historical'], ratingId: 'explicit',
    tagline: 'Pirate isles',
    premise: 'The party wakes in the brig of the pirate ship Wicked Grace with a cursed map tattooed on one of their backs. Every captain in the Isles wants that map. So does the sea.',
    world: {
      name: 'The Scarlet Isles', era: 'an age of sail with a little sorcery',
      summary: 'A tropical archipelago of free ports, navy forts, smugglers\' coves and islands that move. Pirates rule the water; the navy and the sea witches want them gone.',
      tone: 'swashbuckling, bawdy, bloody, sun-drunk', rules: 'Sea witches make deals that always cost something. Gunpowder is precious in the rain. The dead who drown under a curse keep sailing.'
    },
    opening: 'The brig of the Wicked Grace stinks of bilge and rum. Cannon fire shakes the hull: a navy frigate is attacking. The captain, Scarlet Mae, comes down the ladder with a lantern and a knife, looks at the map glowing on a prisoner\'s back, and says the sea witch wants a word. The hold is filling with water.',
    quest: { title: 'Find the treasure the map leads to', notes: 'And get the curse off before the sea collects its due.' },
    npcs: [
      { name: 'Captain Scarlet Mae', age: '34', pronouns: 'she/her', role: 'ally and rival', occupation: 'pirate captain', summary: 'Flamboyant captain who wants the map and is dangerously attracted to whoever wears it.', appearance: 'Tall, sun-dark, wild red curls, a scarred cleavage under an open captain\'s coat, gold teeth, two pistols.', personality: 'Bold, vain, generous with rum and threats, keeps every promise to the letter and twists the spirit.', voice: 'Loud, bawdy, nicknames for everyone.' },
      { name: 'Commodore Ellis Whitlock', age: '47', pronouns: 'he/him', role: 'antagonist', occupation: 'navy commodore', summary: 'Zealous navy commander hunting pirates and the map.', appearance: 'Lean, powdered wig, immaculate blue uniform, a burned hand in a black glove.', personality: 'Disciplined, self-righteous, cruel to pirates, secretly made his own deal with the sea.', voice: 'Formal, cutting, quotes regulations.' },
      { name: 'Mother Brine', age: 'very old (an adult)', pronouns: 'she/her', role: 'wildcard', occupation: 'sea witch', summary: 'The sea witch who drew the map and wants something for it.', appearance: 'Barnacle-crusted skin, seaweed hair, eyes like pearls, a voice like a shell held to the ear.', personality: 'Playful, ancient, fair in her own terrible way.', voice: 'Riddles, laughter, the sound of waves.' }
    ],
    places: [
      { name: 'The Wicked Grace', kind: 'pirate ship', summary: 'Scarlet Mae\'s ship.', description: 'Three masts, a crew of cutthroats, a captain\'s cabin full of stolen silk and a brig that leaks.' },
      { name: 'Port Tallow', kind: 'pirate port', summary: 'A free port of taverns and brothels.', description: 'Rum shacks, gambling dens, a gallows nobody uses and a market for anything stolen.' },
      { name: 'Brine Grotto', kind: 'sea cave', summary: 'Mother Brine\'s cave under the tide.', description: 'A cave that floods twice a day, glowing shells, drowned sailors as her servants.' },
      { name: 'The Wandering Isle', kind: 'cursed island', summary: 'The island on the map, never in the same place twice.', description: 'Jungle, ruins of an older people, and the wrecks of every ship that found it.' }
    ],
    lore: [
      { name: 'The map curse', keys: ['map', 'curse', 'tattoo'], body: 'The map was inked by Mother Brine. Whoever bears it sees the Wandering Isle in their dreams, and the sea will take them within a hundred days unless the treasure is returned to the deep.' }
    ]
  },
  {
    id: 'ashgrove', title: 'What Sleeps Under Ashgrove', genreIds: ['horror', 'mystery'], ratingId: 'unbound',
    tagline: 'Cosmic horror investigation',
    premise: 'In 1926 a professor vanishes from the New England town of Ashgrove, leaving a telegram: "Do not let them finish the hymn." The party arrives to find him and learns the town has been singing for three hundred years.',
    world: {
      name: 'Ashgrove, Massachusetts', era: '1926',
      summary: 'A fog-bound town of old families, a granite quarry that goes too deep, and a church whose congregation sings in a language no seminary teaches.',
      tone: 'creeping dread, mystery, madness', rules: 'Knowledge of what sleeps below costs sanity. Bullets help little. Most townsfolk are hiding something; some are not entirely human.'
    },
    opening: 'The last train leaves the party on an empty platform in the fog. The stationmaster will not meet their eyes. On the board, someone has chalked the professor\'s name and crossed it out. Somewhere in town, a choir is singing, though it is a Tuesday and three in the morning.',
    quest: { title: 'Find Professor Halloway', notes: 'He was investigating the Ashgrove hymn. Find out what the town is singing to.' },
    npcs: [
      { name: 'Constance Ward', age: '31', pronouns: 'she/her', role: 'ally', occupation: 'journalist', summary: 'Reporter for the Arkham Gazette who followed the professor here.', appearance: 'Bobbed black hair, trench coat, ink-stained fingers, a camera and a pistol in her bag.', personality: 'Brave, cynical, chain-smoking, increasingly afraid of what she has photographed.', voice: 'Fast, wry, newspaper slang.' },
      { name: 'Reverend Josiah Marsh', age: '70', pronouns: 'he/him', role: 'antagonist', occupation: 'pastor of Ashgrove Congregational', summary: 'The town\'s gentle pastor who leads the hymn every night.', appearance: 'Tall, gaunt, very pale, damp skin, eyes that do not blink enough.', personality: 'Hospitable, serene, absolutely certain; sees the party as late guests to a wedding.', voice: 'Soft, old-fashioned, hums between sentences.' },
      { name: 'Professor Edwin Halloway', age: '58', pronouns: 'he/him', role: 'the missing man', occupation: 'professor of linguistics', summary: 'The vanished professor, alive somewhere below and changing.', appearance: 'Portly, spectacles, tweed in rags, words written all over his skin in his own hand.', personality: 'Brilliant, terrified, slipping between lucidity and rapture.', voice: 'Lecturing, then singing.' }
    ],
    places: [
      { name: 'Ashgrove Station', kind: 'train station', summary: 'A fog-bound platform at the edge of town.', description: 'Gas lamps, an empty waiting room, a timetable that lists no trains out until Sunday.' },
      { name: 'The Marsh House Inn', kind: 'inn', summary: 'The only inn, run by the reverend\'s family.', description: 'Creaking floors, seaweed smell, portraits of family members who all look the same.' },
      { name: 'Ashgrove Congregational', kind: 'church', summary: 'The church where the hymn is sung.', description: 'White clapboard, no cross, pews worn by three hundred years of kneeling, a trapdoor under the altar.' },
      { name: 'The Deep Quarry', kind: 'quarry', summary: 'The granite quarry that goes too far down.', description: 'Terraces cut into fog, a flooded pit, carvings older than the Pilgrims at the bottom.' }
    ],
    lore: [
      { name: 'The Ashgrove hymn', keys: ['hymn', 'singing', 'choir'], body: 'The hymn has been sung every night since 1628. It is a lullaby. The town believes that if it ever stops, the sleeper will wake hungry; the professor learned that if it is ever finished, it wakes anyway.' }
    ]
  }
];

/**
 * The game master's instruction text, composed into the rpg.* tasks in data/tasks.js. Plain
 * sentences with {{macros}}; the composed task text is what Presets -> Tasks edits.
 */
export const RPG_GM = {
  role: 'You are the game master of this tabletop roleplaying game. You describe the world, play every other person in it, and decide what happens. The players control only their own characters.',
  narration: 'Narrate vividly and concretely in the second person to the acting players. Let actions have real consequences: allies, enemies, wounds, loot, discoveries. Keep the world consistent with what came before. Nothing is off limits for the story; follow the content rating. Never act, speak, think or decide for a player character, and end at a moment that asks the players to act.',
  checks: 'A dice result is already rolled and binding: never reroll or change it. A success gets what it tried (more on a critical), a failure fails or costs something real (worse on a critical failure). Do not show numbers, dice or rules inside the story.',
  coop: 'Several players may share this game. Address the acting players by name; the others are present and stay in the scene, but only the acting players decide this turn.',
  stateBlock: 'Then, on its own last line, write one state line listing only what changed this turn, in exactly this form (leave out what did not change; use the players\' names):\n[[hp:Name -4; xp:+20; gold:+15; item:+Rusty key; item:-Torch; cond:+Poisoned; cond:-Poisoned; quest:+Find the bell; quest:done Find the bell]]\nhp is damage (-) or healing (+); xp is +10 to +50 for progress, clever play or a won fight; quest:done or quest:failed closes a quest. Write the line even when only one thing changed; nothing goes after it.',
  storyNumbers: 'This is free-form story play: no numbers, stats or dice. Anything the players try can be attempted; decide the outcome by what makes the story true and exciting.'
};

/** Words for the GM when the party waits (Continue in an RPG session). */
export const RPG_WAIT_ACTION = 'The party waits and watches. The world and its people act on their own aims.';

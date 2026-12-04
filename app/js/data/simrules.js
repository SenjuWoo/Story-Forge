// Living-world rules. These drive the simulation with no model at all (rules mode), and give the
// model-directed mode its clock, needs and fallbacks. Needs run 0..100.
//   energy, fun, social: higher is better (low values pull the character toward fixing them).
//   hunger, drive: higher is more pressing.

import { COMPANY_EVENTS, COMPANY_FACTION_ACTIONS } from './simlead.js';

export const NEEDS = [
  { id: 'energy', name: 'Energy', start: 80, perHour: -5, good: 'high' },
  { id: 'hunger', name: 'Hunger', start: 25, perHour: 6, good: 'low' },
  { id: 'social', name: 'Company', start: 55, perHour: -4, good: 'high' },
  { id: 'fun', name: 'Fun', start: 55, perHour: -3, good: 'high' },
  { id: 'drive', name: 'Desire', start: 30, perHour: 2, good: 'low' }
];

export const DAY_PARTS = [
  { id: 'night', from: 0, to: 360, name: 'night' },
  { id: 'morning', from: 360, to: 720, name: 'morning' },
  { id: 'afternoon', from: 720, to: 1080, name: 'afternoon' },
  { id: 'evening', from: 1080, to: 1320, name: 'evening' },
  { id: 'late', from: 1320, to: 1440, name: 'late night' }
];

// Activities for rules mode. where: home | work | social (any place with other people) | any.
// effects are applied per tick of 30 minutes and scaled to the real tick length.
// lines use {name}, {place}, {other}; one is picked with the seeded RNG.
export const ACTIVITIES = [
  { id: 'sleep', where: 'home', parts: ['night', 'late'], need: 'energy', below: 35, effects: { energy: 9, hunger: 1 }, asleep: true,
    lines: ['{name} sleeps.', '{name} is asleep, one arm over their face.', '{name} turns over and sleeps on.'] },
  { id: 'eat', where: 'any', need: 'hunger', above: 60, effects: { hunger: -45, fun: 3 },
    lines: ['{name} eats at {place}.', '{name} finds something to eat and takes their time over it.', '{name} eats standing up, thinking about something else.'] },
  { id: 'work', where: 'work', parts: ['morning', 'afternoon'], effects: { energy: -4, fun: -2, social: 1 },
    lines: ['{name} works at {place}.', '{name} is busy at {place} and does not look up.', '{name} gets through the day\'s work at {place}.'] },
  { id: 'socialise', where: 'social', need: 'social', below: 45, effects: { social: 14, fun: 5, energy: -2 }, withOther: true,
    lines: ['{name} talks with {other} at {place}.', '{name} keeps {other} company at {place}.', '{name} and {other} trade news at {place}.'] },
  { id: 'relax', where: 'any', need: 'fun', below: 40, effects: { fun: 12, energy: 1 },
    lines: ['{name} takes it easy at {place}.', '{name} wastes a pleasant half hour at {place}.', '{name} sits at {place} and watches the world go by.'] },
  { id: 'flirt', where: 'social', need: 'drive', above: 70, effects: { drive: -18, social: 8, fun: 8 }, withOther: true, attraction: 25,
    lines: ['{name} flirts with {other} at {place}.', '{name} finds an excuse to stand close to {other}.', '{name} holds {other}\'s eye a moment longer than needed.'] },
  { id: 'wander', where: 'any', effects: { fun: 4, energy: -2 }, moves: true,
    lines: ['{name} walks to {place}.', '{name} heads over to {place}.', '{name} drifts toward {place} with no hurry.'] },
  { id: 'pursue', where: 'any', effects: { fun: 2, energy: -3 }, goal: true,
    lines: ['{name} works on their plan at {place}.', '{name} makes quiet progress on what they came here to do.', '{name} asks around {place} about the thing on their mind.'] },
  { id: 'brood', where: 'any', effects: { fun: -2 }, mood: 'low',
    lines: ['{name} broods at {place}.', '{name} stares at nothing for a while.', '{name} goes over an old conversation again.'] }
];

// Rules-mode conversation topics when two characters socialise without a model.
export const SMALL_TALK = [
  '{a} asks {b} how the day has gone.', '{a} tells {b} a rumour about {place}.', '{a} and {b} argue amiably about nothing important.',
  '{a} complains to {b} about work.', '{b} makes {a} laugh.', '{a} asks {b} a favour and gets a maybe.',
  '{a} and {b} share a silence that is not uncomfortable.', '{b} tells {a} something that sounds like a half-truth.'
];

export const MOODS = ['content', 'restless', 'tired', 'cheerful', 'irritable', 'wistful', 'focused', 'lonely', 'hungry', 'eager', 'wary', 'smitten'];

// Memory stream scoring (after Park et al., "Generative Agents", 2023).
export const MEMORY = {
  recencyDecayPerHour: 0.995,   // recency = decay ^ hours since last access
  reflectThreshold: 45,         // sum of importance since the last reflection that triggers one
  retrieveTop: 6,               // memories given to a model per decision
  keepMax: 400,                 // per agent; oldest low-importance memories are dropped first
  defaultImportance: 3
};

export const SIM_DEFAULTS = {
  tickMinutes: 30,
  realSecondsPerTick: 12,       // at 1x speed
  speeds: [0.5, 1, 2, 4],
  callCap: 200,                 // model calls per session before the sim pauses and asks
  talkChance: 0.35,             // rules mode: chance two co-located characters talk in a tick
  talkLines: 6,
  maxLog: 2000,
  scale: 'town',                // worlds saved before scales existed are towns
  role: 'god',                  // the user's part in a world: watch | live | god
  checkpointEvery: 48,          // ticks between automatic checkpoints
  checkpointMax: 8,             // checkpoints kept per world (oldest go first)
  checkpointBytes: 1500000,     // and at most this many characters of saved state per world (the newest always stays)
  skipMaxTicks: 2000,           // the longest time skip in one go
  maxStates: 40,                // ongoing states (epidemics, shortages, festivals) kept
  maxModifiers: 60              // blessings and curses kept
};

// ---------- worlds at every scale (0.3.0) ----------
// A world's scale sets its clock, which needs and activities apply, how far people get in a tick,
// what the director is asked for and which event rows can fire in rules mode. Every number and
// line is data: a world can override any field of its scale in `sim.scaleRules`.
//   ticks          minutes per tick the user can pick (tickDefault is preselected)
//   needs          NEEDS ids that drift and drive choices; needMinutesCap caps how many minutes of
//                  drift one tick applies (big ticks would empty every need at once)
//   sleep          day/night sleep applies (off for ticks of a day or more)
//   daily          decisions use a cycle of day parts instead of the clock (ticks of a day or more)
//   travel         perTick: cost units a person covers in a tick at tickDefault (scaleWithTick:
//                  more for longer ticks); cross[d]: cost to go between two places that share a
//                  parent at depth d (0 = top level; the last value repeats deeper)
//   actors         factions and crowds act (one decision per faction per tick)
//   lod            only the focused place (and wherever a main character is) runs people tick by
//                  tick; everyone else waits as aggregate actors and catches up on waking
//   societyEvery   model mode: the society director is asked every n ticks (0 = never)
//   eventChance    rules mode: chance per tick that one row of WORLD_EVENTS fires
//   population     crowd size per depth at this scale (for places without a stated population)
//   director       what the director model is asked to think about at this scale
//   lines          activity lines for this scale (replacing ACTIVITIES lines where given)

const ALL_NEEDS = ['energy', 'hunger', 'social', 'fun', 'drive'];

export const SCALES = [
  {
    id: 'house', name: 'House', line: 'One home and the people under its roof: rooms, chores, meals, doors that lock and doors that do not.',
    ticks: [5, 10, 15, 30], tickDefault: 10, needs: ALL_NEEDS, needMinutesCap: null, sleep: true, daily: false,
    travel: { perTick: 2, cross: [1], scaleWithTick: false }, actors: false, lod: false, societyEvery: 0, eventChance: 0.05,
    population: [], director: 'SCALE: one household, minute by minute. Think in rooms and small acts: who cooks, who hogs the bathroom, who knocks on whose door at night, borrowed clothes, flirting in the kitchen, fights about the dishes, secrets overheard through thin walls.',
    lines: {}
  },
  {
    id: 'town', name: 'Town', line: 'A street, a village or a small town: work, meals, the pub, gossip and small acts between neighbours.',
    ticks: [10, 15, 30, 60], tickDefault: 30, needs: ALL_NEEDS, needMinutesCap: null, sleep: true, daily: false,
    travel: { perTick: 1, cross: [1], scaleWithTick: false }, actors: false, lod: false, societyEvery: 0, eventChance: 0,
    population: [], director: 'SCALE: a town. People\'s own small acts carry the story: work, meals, visits, gossip, flirtation, quarrels, plans made and broken.',
    lines: {}
  },
  {
    // 0.4.0: a company. Places are floors, departments and rooms (plus where people sleep and drink
    // after work); factions are departments, rivals and investors; crowds are the staff of a floor.
    // `company: true` turns on the company block (sim.company: cash, revenue, burn, morale,
    // reputation, product, valuation; see COMPANY below). `factionActions: 'own'` means only rows
    // that name this scale in `scales` run here. `noCrowd` keeps homes out of the staff crowds.
    // With hour-long ticks each faction moves only now and then (`factionChance` per tick) and a
    // lawsuit flares up in court rarely (`battleChance`, 0.35 elsewhere).
    id: 'company', name: 'Company', line: 'A startup or a megacorp: departments, deadlines, launches, office affairs, layoffs, money, and the people who make it or break it.',
    ticks: [30, 60, 120, 240], tickDefault: 60, needs: ALL_NEEDS, needMinutesCap: null, sleep: true, daily: false,
    travel: { perTick: 2, cross: [1], scaleWithTick: false }, actors: true, lod: false, societyEvery: 3, eventChance: 0.12,
    population: [120, 30, 8], company: true, factionActions: 'own', battleEvent: 'court-fight', factionChance: 0.1, battleChance: 0.05,
    noCrowd: '(^|\\W)(home|homes|flat|flats|apartment|apartments|loft|house|bedsit)(\\W|$)',
    resourceNames: { treasury: 'Budget', food: 'Headcount', force: 'Talent', influence: 'Clout' },
    warLines: ['{name} gets pulled into a meeting with the lawyers at {place}.', '{name} reads the latest filing against the company at {place} and goes pale.', '{name} is told not to talk to anyone at the other company, not even friends.'],
    director: 'SCALE: a company, hour by hour. Think in desks, meetings and corridors: deadlines and launches, who takes credit and who takes the blame, office affairs, poaching, leaks, expenses fiddled, a rival shipping first, investors losing patience, the bar after work where the real decisions get made.',
    lines: {
      work: ['{name} works at {place}, headphones on.', '{name} is in back-to-back meetings at {place}.', '{name} pushes a fix at {place} and swears at the build.', '{name} answers forty messages at {place} and gets nothing real done.'],
      socialise: ['{name} gossips with {other} at {place}.', '{name} and {other} complain about management at {place}.', '{name} corners {other} at {place} to talk about the reorg.'],
      flirt: ['{name} lingers at the desk of {other} at {place} longer than work explains.', '{name} leans over {other}\'s screen at {place} longer than work explains.', '{name} and {other} share a look across {place} that half the floor notices.', '{name} sends {other} a private message from {place} that is not about the roadmap.'],
      relax: ['{name} takes a long coffee at {place}.', '{name} scrolls their phone at {place} and calls it research.', '{name} hides at {place} for half an hour.'],
      pursue: ['{name} works on their own agenda at {place}.', '{name} quietly lines up allies at {place}.', '{name} drafts an email at {place} that would get someone fired.'],
      brood: ['{name} stares at a spreadsheet at {place} without reading it.', '{name} sits at {place} replaying the last meeting.', '{name} updates their CV at {place}.'],
      eat: ['{name} eats a sad desk lunch at {place}.', '{name} grabs food with whoever is around at {place}.', '{name} eats at {place} and talks shop the whole time.'],
      wander: ['{name} heads to {place}.', '{name} walks over to {place} with a laptop under one arm.', '{name} takes the long way to {place}.']
    }
  },
  {
    id: 'city', name: 'City', line: 'Districts, buildings and crowds: factions jostle, a district can riot or celebrate, people still live their days.',
    ticks: [60, 120, 240, 360], tickDefault: 120, needs: ALL_NEEDS, needMinutesCap: null, sleep: true, daily: false,
    travel: { perTick: 3, cross: [2, 1, 1], scaleWithTick: true }, actors: true, lod: false, societyEvery: 2, eventChance: 0.12,
    population: [40000, 4000, 300],
    director: 'SCALE: a city, hours at a time. Besides each person\'s own acts, think about districts: crowds, rumours, gangs and guilds, the watch, deals struck in back rooms, a district that turns on its rulers.',
    lines: {}
  },
  {
    id: 'country', name: 'Country', line: 'Regions and cities over days: factions trade, scheme and go to war while the place you watch lives in detail.',
    ticks: [1440, 2880, 4320, 10080], tickDefault: 1440, needs: ['social', 'fun', 'drive'], needMinutesCap: 180, sleep: false, daily: true,
    travel: { perTick: 1, cross: [2, 1, 0.5, 0.25], scaleWithTick: true }, actors: true, lod: true, societyEvery: 1, eventChance: 0.2,
    population: [400000, 30000, 3000, 200],
    director: 'SCALE: a country, days at a time. Think in policy, trade, harvests, war, weather, plague, elections, coups and scandals, and in what the people you can see do about it over a day.',
    lines: {
      work: ['{name} spends the day at work in {place}.', '{name} works long hours at {place}.', '{name} keeps {place} running for another day.'],
      socialise: ['{name} spends the day with {other} at {place}.', '{name} and {other} talk late into the evening at {place}.', '{name} keeps close to {other} at {place}.'],
      flirt: ['{name} courts {other} at {place}.', '{name} and {other} grow closer at {place}.', '{name} finds every excuse to see {other} at {place}.'],
      relax: ['{name} takes a day of rest at {place}.', '{name} idles the day away at {place}.', '{name} lets the day pass quietly at {place}.'],
      pursue: ['{name} spends the day on their plan at {place}.', '{name} makes inquiries around {place}.', '{name} moves their scheme along at {place}.'],
      brood: ['{name} keeps to themselves at {place} all day.', '{name} turns old grievances over at {place}.', '{name} broods at {place}.'],
      wander: ['{name} travels to {place}.', '{name} sets out for {place}.', '{name} is on the road to {place}.'],
      eat: ['{name} eats well at {place}.', '{name} shares a long meal at {place}.', '{name} eats at {place}.']
    }
  },
  {
    id: 'world', name: 'World', line: 'Countries and empires over months, seasons or years: wars, trade, plague, discovery, the rise and fall of rulers.',
    ticks: [43200, 129600, 518400], tickDefault: 43200, needs: ['social', 'fun', 'drive'], needMinutesCap: 120, sleep: false, daily: true,
    travel: { perTick: 1, cross: [1, 0.5, 0.25, 0.1], scaleWithTick: true }, actors: true, lod: true, societyEvery: 1, eventChance: 0.3,
    population: [5000000, 400000, 30000, 2000],
    director: 'SCALE: the whole world, months or years at a time. Think in empires and nations: wars and treaties, trade routes, famine and plague, discoveries, schisms, dynasties, and what the few people you can see make of it.',
    lines: {
      work: ['{name} spends the season working at {place}.', '{name} builds a life at {place}.', '{name} labours on at {place}.'],
      socialise: ['{name} and {other} spend the season together at {place}.', '{name} keeps company with {other} at {place}.', '{name} and {other} become a fixture of {place}.'],
      flirt: ['{name} and {other} fall for each other at {place}.', '{name} courts {other} through the season.', '{name} and {other} share a bed and a secret at {place}.'],
      relax: ['{name} lives quietly at {place}.', '{name} takes a long rest at {place}.', '{name} watches the seasons turn at {place}.'],
      pursue: ['{name} pursues their ambition at {place}.', '{name} gathers allies at {place}.', '{name} advances their cause at {place}.'],
      brood: ['{name} withdraws from the world at {place}.', '{name} nurses old wounds at {place}.', '{name} grows bitter at {place}.'],
      wander: ['{name} journeys to {place}.', '{name} takes ship for {place}.', '{name} is weeks on the road to {place}.'],
      eat: ['{name} feasts at {place}.', '{name} lives well at {place}.', '{name} eats at {place}.']
    }
  }
];

/** Calendar for scales whose ticks are days or longer: 30-day months, 90-day seasons, 360-day years. */
export const CALENDAR = { daysPerMonth: 30, daysPerYear: 360, seasons: ['spring', 'summer', 'autumn', 'winter'] };

/** The user's part in a world, in plain words. */
export const SIM_ROLES = [
  { id: 'watch', name: 'Watch', line: 'Look, follow and novelise. Nothing you do changes the world.' },
  { id: 'live', name: 'Live in it', line: 'You are one of them: each move is a turn, the people there react, and everyone remembers what you did. Press Play and you simply wait while the world goes on.' },
  { id: 'god', name: 'Play god', line: 'Every tool: events, weather, blessings, plagues, wars, love, death, newcomers, time skips and rewinds.' },
  // 0.4.0: the leader. Its name follows the scale (LEAD_TITLES); orders instead of miracles.
  { id: 'lead', name: 'Lead', line: 'Run it: give orders instead of working miracles. People obey, grumble, remember what you did and rate you for it.' }
];

/** The leader's title at each scale (the role switch and the feed use it). */
export const LEAD_TITLES = { house: 'Head of the house', town: 'Mayor', company: 'CEO', city: 'Mayor', country: 'Ruler', world: 'Sovereign' };

export const WEATHER = [
  { id: 'fair', name: 'Fair', effects: { fun: 1 } },
  { id: 'rain', name: 'Rain', effects: { fun: -1 } },
  { id: 'storm', name: 'Storm', effects: { fun: -2, energy: -1 }, crowd: { mood: -1 } },
  { id: 'fog', name: 'Fog', effects: {} },
  { id: 'heat', name: 'Heatwave', effects: { energy: -2, drive: 1 }, crowd: { mood: -0.5 } },
  { id: 'snow', name: 'Snow', effects: { fun: 1, energy: -1 }, faction: { food: -0.5 } },
  { id: 'drought', name: 'Drought', effects: { fun: -1 }, faction: { food: -1.5 }, crowd: { mood: -1 } }
];

// Lasting modifiers from the god tools. Applied every tick while they last; `power` multiplies.
export const BLESSINGS = {
  bless: { character: { energy: 2, fun: 3, social: 2 }, place: { mood: 1.5, wealth: 0.6 }, faction: { treasury: 1, influence: 1, food: 0.5 }, mood: 'blessed' },
  curse: { character: { energy: -2, fun: -3, social: -2 }, place: { mood: -1.5, wealth: -0.6 }, faction: { treasury: -1, influence: -1, food: -0.5 }, mood: 'cursed' }
};

// "Make someone fall for / hate someone": the shift applied to the first toward the second, the
// feed line and the thought the first one keeps ({name} feels it, {other} is the one felt about).
export const FEELINGS = {
  love: { name: 'Fall for', affinity: 45, trust: 20, attraction: 60, note: 'has fallen for them', line: '{name} has fallen for {other}.', thought: 'I have fallen for {other} and I cannot pretend otherwise.' },
  desire: { name: 'Want', affinity: 5, trust: 0, attraction: 70, note: 'cannot stop wanting them', line: '{name} cannot stop wanting {other}.', thought: 'I want {other}. I keep thinking about their body, their mouth, their hands.' },
  hate: { name: 'Hate', affinity: -70, trust: -40, attraction: -20, note: 'hates them', line: '{name} hates {other}.', thought: 'I hate {other}. Every word they say grates.' },
  trust: { name: 'Trust', affinity: 15, trust: 60, attraction: 0, note: 'trusts them completely', line: '{name} trusts {other} completely.', thought: 'I would trust {other} with anything.' },
  fear: { name: 'Fear', affinity: -25, trust: -35, attraction: 0, note: 'is afraid of them', line: '{name} is afraid of {other}.', thought: '{other} frightens me, and I do not know why.' }
};

export const CROWD_TRAITS = ['devout', 'restless', 'mercantile', 'martial', 'superstitious', 'proud', 'weary', 'lawless', 'loyal', 'hungry', 'pleasure-seeking', 'clannish'];

// Rules-mode replies when the player talks to someone (live mode, no model). By feeling.
export const PLAYER_REPLIES = {
  warm: ['{name} smiles. "{echo}? Tell me more."', '{name} leans in. "I was hoping you would say that."', '{name} laughs. "You always know how to start a conversation."', '{name} takes your hand for a moment. "Go on."'],
  neutral: ['{name} considers it. "{echo}. Maybe."', '{name} shrugs. "If you say so."', '{name} looks at you a little longer than needed. "Why are you telling me this?"', '{name} nods slowly. "I will think about it."'],
  cold: ['{name} folds their arms. "{echo}? Not from you."', '{name} turns away. "We are done talking."', '{name} gives a thin smile. "Careful."', '{name} does not answer at all.']
};

// ---------- society: faction decisions and world events ----------
// Conditions are strings "<path> <op> <value>": paths crowd.mood|wealth|loyalty|population,
// faction.treasury|food|force|influence, rival.<same>, stance.affinity|trust|tension|war|treaty,
// season, weather, couple.attraction (lowest of the two), person.secrets ('yes' when set),
// state.<kind> (true while that state runs here). Ops: < <= > >= = != in (comma list).
// Effects are an object: numbers add, booleans and strings set.
//   crowd.<key>, faction.<key>, rival.<key>, stance.<key> (both directions), people.<need>
//   (named people at the place, or everyone for world rows), relation.<axis>/relation.note
//   (couples, both ways), state: { kind, ticks, severity }, kill: chance, controller:
//   'rival'|'none', leader: 'replace', weather: id, memory: importance for everyone who notices.
// Lines use {place} {faction} {rival} {name} {other} {season} {weather}.

export const FACTION_ACTIONS = [
  { id: 'tax', name: 'raise taxes', weight: 1, when: ['faction.treasury < 45'], target: 'none',
    effects: { 'faction.treasury': 9, 'faction.influence': -2, 'crowd.mood': -4, 'crowd.loyalty': -3, 'crowd.wealth': -2 },
    lines: ['{faction} squeezes {place} for new taxes.', '{faction} sends collectors through {place}.'] },
  { id: 'festival', name: 'hold a festival', weight: 0.6, when: ['faction.treasury > 40', 'crowd.mood < 55'], target: 'none',
    effects: { 'faction.treasury': -6, 'crowd.mood': 7, 'crowd.loyalty': 4, 'faction.influence': 2 },
    lines: ['{faction} throws a festival in {place}.', '{faction} buys the crowd\'s love in {place} with wine and music.'] },
  { id: 'recruit', name: 'recruit', weight: 1, when: ['faction.force < 55', 'faction.treasury > 15'], target: 'none',
    effects: { 'faction.treasury': -5, 'faction.food': -2, 'faction.force': 8, 'crowd.mood': -1 },
    lines: ['{faction} recruits fighters in {place}.', '{faction} drills new soldiers in the squares of {place}.'] },
  { id: 'stockpile', name: 'stockpile food', weight: 1, when: ['faction.food < 40'], target: 'none',
    effects: { 'faction.food': 10, 'faction.treasury': -3 },
    lines: ['{faction} fills its granaries.', '{faction} buys up grain across {place}.'] },
  { id: 'build', name: 'build', weight: 0.7, when: ['faction.treasury > 55'], target: 'none',
    effects: { 'faction.treasury': -10, 'faction.influence': 4, 'crowd.wealth': 3, 'crowd.mood': 2 },
    lines: ['{faction} raises a new hall in {place}.', '{faction} paves the roads of {place}.'] },
  { id: 'preach', name: 'spread its word', weight: 0.8, when: ['faction.influence < 60'], target: 'none',
    effects: { 'faction.influence': 6, 'crowd.loyalty': 3 },
    lines: ['{faction} floods {place} with its preachers and pamphlets.', '{faction} spreads its word through {place}.'] },
  { id: 'crackdown', name: 'crack down', weight: 1.2, when: ['crowd.loyalty < 30', 'faction.force > 25'], target: 'none',
    effects: { 'faction.force': -2, 'crowd.loyalty': 6, 'crowd.mood': -7, memory: 6 },
    lines: ['{faction} cracks down on dissent in {place}.', 'Masked men of {faction} drag people from their homes in {place}.'] },
  { id: 'trade', name: 'trade', weight: 0.8, when: ['stance.affinity >= 0', 'stance.war = false', 'faction.treasury < 75'], target: 'other',
    effects: { 'faction.treasury': 4, 'rival.treasury': 3, 'faction.food': 1, 'stance.trust': 3, 'stance.affinity': 2, 'stance.tension': -3 },
    lines: ['{faction} and {rival} strike a trade deal.', 'Caravans run between {faction} and {rival}.'] },
  { id: 'alliance', name: 'seal an alliance', weight: 0.8, when: ['stance.affinity >= 40', 'stance.trust >= 30', 'stance.treaty != alliance', 'stance.war = false'], target: 'other',
    effects: { 'stance.treaty': 'alliance', 'stance.trust': 10, 'stance.tension': -10, 'faction.influence': 3, memory: 6 },
    lines: ['{faction} and {rival} seal an alliance.', '{faction} and {rival} swear to stand together.'] },
  { id: 'scheme', name: 'scheme', weight: 1, when: ['stance.affinity < 10'], target: 'other',
    effects: { 'faction.influence': 4, 'rival.influence': -5, 'stance.tension': 7, 'stance.trust': -6 },
    lines: ['{faction} spreads ugly rumours about {rival}.', '{faction} bribes officials who answer to {rival}.'] },
  { id: 'raid', name: 'raid', weight: 1, when: ['stance.tension >= 50', 'faction.force > 30'], target: 'other',
    effects: { 'faction.force': -4, 'faction.food': 6, 'faction.treasury': 3, 'rival.food': -8, 'rival.force': -3, 'stance.tension': 12, 'stance.affinity': -8, memory: 6 },
    lines: ['{faction} raids the lands of {rival}.', 'Riders of {faction} burn the barns of {rival}.'] },
  { id: 'declare_war', name: 'declare war', weight: 1.5, when: ['stance.tension >= 75', 'faction.force >= 40', 'stance.war = false', 'stance.treaty != alliance'], target: 'other',
    effects: { 'stance.war': true, 'stance.treaty': '', 'stance.tension': 25, 'faction.influence': 2, memory: 9 },
    lines: ['{faction} declares war on {rival}.', 'War: {faction} marches against {rival}.'] },
  { id: 'make_peace', name: 'sue for peace', weight: 2, when: ['stance.war = true', 'faction.force < 30'], target: 'other',
    effects: { 'stance.war': false, 'stance.treaty': 'truce', 'stance.tension': -35, 'faction.influence': -4, 'rival.influence': 4, memory: 8 },
    lines: ['{faction} sues {rival} for peace.', '{faction} and {rival} sign a truce.'] },
  // 0.4.0: departments, rivals and investors (data/simlead.js); rows with `scales` run only there.
  ...COMPANY_FACTION_ACTIONS
];

export const WORLD_EVENTS = [
  // house
  { id: 'power-cut', name: 'Power cut', scales: ['house'], subject: 'place', weight: 1, when: [], effects: { 'people.fun': -6, 'people.social': 4, memory: 4 },
    lines: ['The power goes out in {place}. Candles, torches, someone swearing in the dark.'] },
  { id: 'parcel', name: 'A parcel arrives', scales: ['house'], subject: 'place', weight: 1, when: [], effects: { 'people.fun': 5, memory: 3 },
    lines: ['A parcel arrives at {place} with nobody\'s name quite right on it.', 'Someone left a box on the step. It rattles.'] },
  { id: 'boiler', name: 'No hot water', scales: ['house'], subject: 'place', weight: 1, when: [], effects: { 'people.fun': -4, 'people.energy': -2, memory: 3 },
    lines: ['The boiler dies. Whoever showered last had the last of the hot water.'] },
  { id: 'noise', name: 'A party next door', scales: ['house'], subject: 'place', weight: 0.8, when: [], effects: { 'people.energy': -3, 'people.drive': 4, memory: 3 },
    lines: ['The party next door goes on past midnight; the bass comes through the wall into {place}.'] },
  { id: 'found', name: 'Something found', scales: ['house'], subject: 'place', weight: 0.7, when: [], effects: { 'people.drive': 6, 'people.social': 3, memory: 6 },
    lines: ['Someone finds underwear that is not theirs in the wash, and everyone pretends not to know whose.', 'A diary turns up behind the sofa cushions in {place}.'] },
  { id: 'landlord', name: 'The landlord', scales: ['house'], subject: 'place', weight: 0.6, when: [], effects: { 'people.fun': -3, memory: 4 },
    lines: ['The landlord lets himself in without knocking and has a look around {place}.'] },
  // town
  { id: 'market-day', name: 'Market day', scales: ['town'], subject: 'place', weight: 1, when: [], effects: { 'people.fun': 5, 'people.social': 6, memory: 3 },
    lines: ['It is market day: stalls, noise and strangers fill {place}.'] },
  { id: 'storm', name: 'Storm', scales: ['town', 'city'], subject: 'world', weight: 0.8, when: [], effects: { weather: 'storm', 'people.fun': -4, memory: 5 },
    lines: ['A storm comes in hard; shutters bang all over town.'] },
  { id: 'stranger', name: 'A stranger arrives', scales: ['town', 'house'], subject: 'place', weight: 0.6, when: [], effects: { 'people.social': 3, 'people.drive': 3, memory: 6 },
    lines: ['A stranger turns up at {place} asking questions and paying in cash.'] },
  // city and up
  { id: 'riot', name: 'Riot', scales: ['city', 'country'], subject: 'place', weight: 1.4, when: ['crowd.mood < 30'], effects: { 'crowd.wealth': -6, 'crowd.loyalty': -8, 'faction.force': -4, 'people.fun': -6, kill: 0.04, memory: 8 },
    lines: ['{place} riots: windows smashed, a watch post burned, {faction} blamed.'] },
  { id: 'festival', name: 'Festival', scales: ['city', 'country', 'world'], subject: 'place', weight: 0.8, when: ['crowd.mood > 40'], effects: { state: { kind: 'festival', ticks: 2, severity: 50 }, 'crowd.mood': 6, 'people.fun': 10, 'people.drive': 6, memory: 5 },
    lines: ['{place} breaks into a festival: lanterns, music, bodies in the streets till dawn.'] },
  { id: 'shortage', name: 'Shortage', scales: ['city', 'country', 'world'], subject: 'place', weight: 1, when: ['faction.food < 30'], effects: { state: { kind: 'shortage', ticks: 4, severity: 60 }, 'crowd.mood': -6, memory: 6 },
    lines: ['Bread runs short in {place}; queues form before dawn.'] },
  { id: 'epidemic', name: 'Epidemic', scales: ['city', 'country', 'world'], subject: 'place', weight: 0.5, when: ['state.epidemic = false'], effects: { state: { kind: 'epidemic', ticks: 6, severity: 70 }, 'crowd.mood': -8, memory: 8 },
    lines: ['A fever spreads through {place}. The first carts of the dead go out at night.'] },
  { id: 'disaster', name: 'Disaster', scales: ['city', 'country', 'world'], subject: 'place', weight: 0.4, when: [], effects: { state: { kind: 'disaster', ticks: 3, severity: 70 }, 'crowd.wealth': -10, 'crowd.population': -2, 'crowd.mood': -8, kill: 0.06, memory: 9 },
    lines: ['Fire tears through {place} overnight.', 'The river breaks its banks and drowns half of {place}.', 'The ground shakes and {place} comes down.'] },
  { id: 'election', name: 'Election', scales: ['city', 'country'], subject: 'faction', weight: 0.6, when: ['faction.influence > 30'], effects: { leader: 'replace', 'faction.influence': 4, memory: 6 },
    lines: ['{faction} chooses a new leader: {name}.'] },
  { id: 'coup', name: 'Coup', scales: ['city', 'country', 'world'], subject: 'place', weight: 1.2, when: ['crowd.loyalty < 25'], effects: { controller: 'rival', 'crowd.loyalty': 20, 'crowd.mood': -4, kill: 0.05, memory: 9 },
    lines: ['Coup in {place}: {rival} seizes power from {faction}.'] },
  { id: 'battle', name: 'Battle', scales: ['city', 'country', 'world'], subject: 'pair', weight: 2, when: ['stance.war = true'], effects: { 'faction.force': -7, 'rival.force': -7, 'faction.food': -3, 'rival.food': -3, 'crowd.mood': -5, kill: 0.05, memory: 8 },
    lines: ['{faction} and {rival} meet in battle; both leave the field bleeding.', 'A bloody skirmish between {faction} and {rival} leaves the fields burning.'] },
  { id: 'marriage', name: 'Marriage', scales: ['house', 'town', 'city', 'country', 'world'], subject: 'couple', weight: 0.6, when: ['couple.attraction > 60'], effects: { 'relation.affinity': 20, 'relation.trust': 15, 'relation.note': 'married', 'people.fun': 8, memory: 9 },
    lines: ['{name} and {other} marry.', '{name} and {other} are wed before witnesses.'] },
  { id: 'scandal', name: 'Scandal', scales: ['town', 'city', 'country', 'world'], subject: 'person', weight: 0.6, when: ['person.secrets = yes'], effects: { 'faction.influence': -6, 'people.social': -10, memory: 8 },
    lines: ['Scandal: what {name} has been hiding is all over {place}.'] },
  { id: 'discovery', name: 'Discovery', scales: ['country', 'world'], subject: 'faction', weight: 0.5, when: [], effects: { 'faction.influence': 6, 'faction.treasury': 6, memory: 6 },
    lines: ['Scholars of {faction} make a discovery that changes what everyone thought they knew.', '{faction} finds a new route across the sea.'] },
  { id: 'harvest', name: 'Good harvest', scales: ['country', 'world'], subject: 'faction', weight: 0.8, when: ['season in summer,autumn'], effects: { 'faction.food': 12, 'crowd.mood': 3 },
    lines: ['A golden harvest fills the granaries of {faction}.'] },
  { id: 'winter', name: 'Hard winter', scales: ['country', 'world'], subject: 'world', weight: 0.8, when: ['season = winter'], effects: { weather: 'snow', 'people.fun': -4, memory: 5 },
    lines: ['A hard winter closes the roads.'] },
  // 0.4.0: the company scale (data/simlead.js).
  ...COMPANY_EVENTS
];

// Per-tick effects of ongoing states (severity 0..100 scales them; they fade as they run out).
export const STATE_EFFECTS = {
  epidemic: { 'crowd.population': -0.3, 'crowd.mood': -2, 'people.energy': -4, kill: 0.01 },
  shortage: { 'crowd.mood': -2, 'people.hunger': 6, 'people.fun': -2, 'faction.food': -1 },
  festival: { 'crowd.mood': 2, 'people.fun': 5, 'people.social': 4, 'people.drive': 3 },
  disaster: { 'crowd.wealth': -1, 'crowd.mood': -1, 'people.fun': -3 },
  crunch: { 'people.energy': -3, 'people.fun': -3, 'company.morale': -0.8 }
};

// The war's reach into a member's day (the baker drills with the militia).
export const WAR_LINES = ['{name} drills with the militia at {place}.', '{name} hears the war news at {place} and goes quiet.', '{name} hides what food they have.'];

// Newcomers generated without a model.
export const NEWCOMER = {
  occupations: ['drifter', 'merchant', 'mercenary', 'courtesan', 'scholar', 'priest', 'thief', 'healer', 'smuggler', 'artist', 'deserter', 'heir in hiding'],
  moods: ['wary', 'eager', 'restless', 'cheerful'],
  goals: ['Find somewhere to belong', 'Get rich and get out', 'Find the person who wronged them', 'Seduce someone powerful', 'Learn every secret in town'],
  factionWords: ['League', 'Brotherhood', 'Company', 'Circle', 'Order', 'Syndicate', 'Covenant'],
  factionGoals: ['Take control of the trade', 'Overthrow the rulers', 'Spread their faith', 'Get rich']
};

// Living-world rules. These drive the simulation with no model at all (rules mode), and give the
// model-directed mode its clock, needs and fallbacks. Needs run 0..100.
//   energy, fun, social: higher is better (low values pull the character toward fixing them).
//   hunger, drive: higher is more pressing.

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
  maxLog: 2000
};

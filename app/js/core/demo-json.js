// JSON builders for the offline demo writer: one per json task in data/tasks.js, plus a generic
// shape filler for user-defined tasks. Deterministic for the same environment (see demo.js).

import { GENRES, EXPRESSIONS, MANGA_LAYOUTS, MOODS, NEW_CHARACTER, NEW_PLACE } from '../data/index.js';
import {
  GIVEN, FAMILY, SYLLABLES, ROLES, ROLE_LINES, PLACE_ADJ, PLACE_KINDS, TONES, THEMES, HAIR, EYES, BUILD, CLOTHES, MARKS,
  VOICES, TRAITS, SECRETS, SENSES, LORE_NAMES, LORE_CATEGORIES, BEATS
} from './demo-data.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
// A name the user gave. The stand-ins the forge sends when a name must be invented count as none.
const given = (v) => (str(v) === NEW_CHARACTER || str(v) === NEW_PLACE ? '' : str(v));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const intOr = (v, d, min = 1, max = 30) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : d;
};

/** A person's name not in `used`. */
export function genName(rng, used = []) {
  for (let i = 0; i < 20; i++) {
    const n = `${rng.pick(GIVEN)} ${rng.pick(FAMILY)}`;
    if (!used.includes(n)) return n;
  }
  return `${rng.pick(GIVEN)} ${rng.pick(FAMILY)} ${used.length + 1}`;
}

/** A place name built from syllables ("Arvenmor"). */
export function genPlaceName(rng) {
  const n = rng.int(2) + 2;
  let s = '';
  for (let i = 0; i < n; i++) s += rng.pick(SYLLABLES);
  return cap(s);
}

function placeName(rng, kind, used) {
  for (let i = 0; i < 20; i++) {
    const n = `The ${rng.pick(PLACE_ADJ)} ${kind.split(' ').map(cap).join(' ')}`;
    if (!used.includes(n)) return n;
  }
  return `The ${cap(kind)} ${used.length + 1}`;
}

const kindsFor = (env) => PLACE_KINDS[env.genreId] || PLACE_KINDS.default;
const toneFor = (env) => TONES[env.genreId] || TONES.default;
const premiseOf = (env) => str(env.vars.premise) || str(env.proj.premise) || 'Someone in a small place finds a secret that will not stay buried.';

function salientWords(text) {
  const stop = new Set(['about', 'after', 'again', 'their', 'there', 'these', 'those', 'where', 'which', 'while', 'would', 'every',
    'until', 'never', 'other', 'being', 'night', 'someone', 'something', 'invent', 'original', 'premise', 'surprise']);
  return (str(text).toLowerCase().match(/\p{L}{5,}/gu) || []).filter((w) => !stop.has(w));
}

function others(env, self, n = 2) {
  return env.cast.filter((c) => c !== self).slice(0, n);
}

const BUILDERS = {
  'vision.read'() {
    // Offline: nobody has looked at the picture, and the answer says so.
    return {
      subjects: [{ label: 'figure in the foreground (offline demo: picture not seen)', kind: 'person', age: 'adult', appearance: 'unknown: no model has looked at this picture', clothing: 'dark coat (offline demo)', expression: 'guarded', pose: 'standing', doing: 'waiting', visualTags: 'adult, upper body, dark coat, guarded expression, dramatic lighting' }],
      setting: { place: 'a doorway at dusk (offline demo)', era: '', time: 'evening', weather: '', light: 'low' },
      objects: [], text: [], mood: 'expectant', artStyle: 'unknown (offline demo)', genre: '',
      situation: 'Offline demo: someone has just arrived with news nobody wants.',
      anchors: ['dark coat', 'doorway at dusk']
    };
  },
  'critic.check'() {
    // Offline: no second opinion was asked, and the answer says so (no issues, nothing invented).
    return { verdict: 'ok', issues: [] };
  },
  'idea.spark'(env) {
    const count = intOr(env.vars.count, 4, 1, 12);
    const named = GENRES.filter((g) => str(env.vars.genres).toLowerCase().includes(g.name.toLowerCase()));
    const seeds = env.rng.shuffle((named.length ? named : GENRES).flatMap((g) => g.seeds));
    return seeds.slice(0, count).map((premise) => ({ title: `The ${cap(salientWords(premise)[0] || 'secret')}`, premise }));
  },
  'forge.concept'(env) {
    const { rng } = env;
    const premise = premiseOf(env);
    const words = salientWords(premise);
    const world = genPlaceName(rng);
    const castCount = intOr(env.vars.castCount, 4, 0, 12);
    const placeCount = intOr(env.vars.placeCount, 4, 0, 12);
    const kinds = rng.shuffle(kindsFor(env));
    const used = [];
    const cast = [];
    for (let i = 0; i < castCount; i++) {
      const name = genName(rng, used);
      used.push(name);
      const role = i === 0 ? 'protagonist' : ROLES[1 + ((i - 1) % (ROLES.length - 1))];
      cast.push({ name, role, oneLine: `${name.split(' ')[0]} ${ROLE_LINES[role]}` });
    }
    const placesUsed = [];
    const places = [];
    for (let i = 0; i < placeCount; i++) {
      const kind = kinds[i % kinds.length];
      const name = placeName(rng, kind, placesUsed);
      placesUsed.push(name);
      places.push({ kind, name, oneLine: `a ${kind} in ${world} where people say more than they mean to` });
    }
    const hero = cast[0] ? cast[0].name : 'The stranger';
    return {
      title: words.length >= 2 ? `The ${cap(words[0])} of ${world}` : `${world} Nights`,
      logline: `${hero} wants to keep ${world} together, but ${premise.charAt(0).toLowerCase()}${premise.slice(1).replace(/\.$/, '')}, and the truth will cost everyone something.`,
      tone: toneFor(env),
      themes: rng.shuffle(THEMES).slice(0, 2),
      world: {
        name: world,
        summary: `${world} is a place that has learned to live with one old secret. ${premise} Everyone has a reason to keep quiet, and the newest arrivals have the least to lose. Favours are currency, gossip is weather, and the past keeps washing back in.`,
        era: 'A present that feels slightly out of time',
        rules: `Nothing in ${world} is free: every favour is remembered and every promise is collected. The one rule nobody breaks out loud is the one the story is about.`,
        visualStyle: 'moody painted illustration, deep shadows, warm lamplight, muted palette with one ember accent'
      },
      cast, places
    };
  },
  'forge.character'(env) {
    const { rng, vars } = env;
    const name = given(vars.name) || genName(rng, env.cast);
    const first = name.split(' ')[0];
    const role = str(vars.role) || 'ally';
    const oneLine = str(vars.oneLine) || ROLE_LINES[role] || ROLE_LINES.ally;
    const [hair, eyes, build, clothes, mark] = [rng.pick(HAIR), rng.pick(EYES), rng.pick(BUILD), rng.pick(CLOTHES), rng.pick(MARKS)];
    const rel = others(env, name).map((t, i) => ({ targetName: t, kind: i ? 'rival' : 'old friend', note: i ? `Wants what ${t} has and will not admit it.` : `Trusts ${t} with everything but the one thing that matters.` }));
    const place = env.places[0] || 'the market';
    const second = env.places[1] || place;
    return {
      name, aliases: [first], age: String(22 + rng.int(36)), species: 'human', pronouns: rng.pick(['she/her', 'he/him', 'they/them']),
      occupation: role === 'protagonist' ? 'keeps the place running' : 'works the edges of the trade', role,
      summary: `${first} ${oneLine.replace(new RegExp(`^${first}\\s+`), '')}. Clever, tired and not yet out of chances.`,
      appearance: `${cap(build)}, with ${hair} and ${eyes}. ${cap(mark)}. Dresses in ${clothes} and moves like someone who has been late for years. Hands are never still.`,
      visual: `adult, ${build}, ${hair}, ${eyes}, ${mark}, ${clothes}, expressive face, detailed`,
      voice: rng.pick(VOICES), personality: `${cap(rng.pick(TRAITS))} and ${rng.pick(TRAITS)}. Kind to strangers, sharp with anyone who wants something.`,
      drives: `Wants to ${role === 'antagonist' ? 'keep the old order standing' : 'set one old wrong right'}. Fears being the one who finally breaks.`,
      secrets: `${cap(rng.pick(SECRETS))}.`, backstory: `Grew up near ${place}. Left once, came back for a funeral, stayed for a debt. The town remembers the leaving more than the return.`,
      intimacy: 'Slow to trust and wholehearted once they do. Drawn to people who are hard to read. Shows interest by turning up.',
      speechSamples: ['You can have the truth or you can have a quiet life. Pick one.', 'I didn\'t say I didn\'t know. I said I wasn\'t telling.', `Ask ${rel[0] ? rel[0].targetName.split(' ')[0] : 'someone else'}. Then come back and ask me properly.`],
      goals: [`Find out who moved first at ${place}`, 'Get out from under the debt by winter'], relations: rel,
      scenario: `${first} is at ${place}, waiting for someone who is late, with a letter they have not opened.`,
      firstMessage: `${first} looks up as you come in. "You're not from here. Good. Sit down, I need someone who doesn't know anybody."`,
      schedule: `morning: ${place}; afternoon: ${second}; evening: ${place}; night: home`
    };
  },
  'forge.location'(env) {
    const { rng, vars } = env;
    const kind = str(vars.kind) || rng.pick(kindsFor(env));
    const name = given(vars.name) || placeName(rng, kind, env.places);
    const known = str(vars.otherPlaces).split(/\s*,\s*/).map(str).filter((p) => p && p !== 'none yet' && p !== name);
    return {
      name, kind, summary: str(vars.oneLine) || `A ${kind} where things are traded that nobody writes down.`,
      description: `${name} smells of ${rng.pick(SENSES.smell)}. ${cap(rng.pick(SENSES.sight))}. ${cap(rng.pick(SENSES.sound))}, and every newcomer is noticed before they find a seat.`,
      atmosphere: rng.pick(['watchful, warm, close', 'bleak, open, honest', 'hushed, orderly, guarded', 'loud, slippery, alive']),
      visual: `${kind} interior, ${rng.pick(['warm lamplight', 'cold blue light', 'grey daylight', 'candlelight'])}, worn wood, layered detail, atmospheric, no people`,
      features: [`a ${rng.pick(['locked cupboard', 'loose floorboard', 'noticeboard of old cards', 'back door to the alley'])}`, 'the corner everyone avoids', 'a window onto the street'],
      links: rng.shuffle(known).slice(0, Math.min(2, known.length))
    };
  },
  'forge.lore'(env) {
    const { rng } = env;
    const count = intOr(env.vars.count, 4, 1, 12);
    const names = rng.shuffle(LORE_NAMES).slice(0, count);
    const types = ['lore', 'faction', 'item', 'lore'];
    return names.map((name, i) => {
      const type = types[i % types.length];
      const category = type === 'faction' ? 'faction' : (type === 'item' ? 'artifact' : rng.pick(LORE_CATEGORIES.filter((c) => c !== 'faction')));
      const word = name.replace(/^The\s+/, '').split(' ').pop().toLowerCase();
      const who = env.cast[i % Math.max(1, env.cast.length)] || 'the oldest families';
      return {
        name, type, category, keys: [word, `${word}s`.replace(/ss$/, 's')].filter((k, j, a) => a.indexOf(k) === j),
        summary: `${name} shapes what people in ${env.worldName} will and will not do.`,
        body: `${name} dates from before anyone now living. Its terms are known to ${who}, who never speaks of them in public. Breaking it is not punished by law but by everyone at once. The last person to test it is still talked about.`
      };
    });
  },
  'forge.outline'(env) {
    const count = intOr(env.vars.count, 8, 1, 24);
    const names = env.cast.length ? env.cast : [genName(env.rng)];
    const places = env.places.length ? env.places : [env.worldName];
    return Array.from({ length: count }, (_, i) => {
      const a = names[i % names.length];
      const b = names[(i + 1) % names.length];
      return {
        title: BEATS[Math.min(BEATS.length - 1, Math.floor((i * BEATS.length) / count))],
        summary: `At ${places[i % places.length]}, ${a} chooses to ${i % 2 ? 'hide what they found' : 'push for the truth'}. ${b} reacts badly, and the situation turns: nothing can go back to how it was.`
      };
    });
  },
  'write.describe'(env) {
    const out = {};
    for (const k of Object.keys(SENSES)) out[k] = env.rng.shuffle(SENSES[k]);
    return out;
  },
  'write.brainstorm'(env) {
    const count = intOr(env.vars.count, 8, 1, 20);
    const topic = str(env.vars.topic) || 'what happens next';
    const names = env.cast.length ? env.cast : ['the stranger'];
    return Array.from({ length: count }, (_, i) => `${cap(topic)}: ${names[i % names.length]} ${['tells a lie that helps', 'finds the missing key', 'walks out mid-sentence', 'asks for a favour back', 'is seen where they should not be', 'burns the letter', 'confesses the wrong thing', 'changes sides for one night'][i % 8]}.`);
  },
  'write.twist'(env) {
    const n = env.cast.length ? env.cast : ['the stranger', 'the host'];
    return Array.from({ length: 5 }, (_, i) => ({
      twist: `${n[i % n.length]} ${['was the one who wrote the letter', 'has been paid to watch', 'is related to the victim', 'never left that night', 'already knows the ending'][i]}.`,
      setup: 'A detail already on the page: the hesitation, the wrong name, the door left open.',
      fallout: `${n[(i + 1) % n.length]} can no longer trust the one person they relied on.`
    }));
  },
  'write.suggest'(env) {
    const [a, b] = [env.cast[0] || 'the lead', env.cast[1] || 'a stranger'];
    return [`${a} confronts ${b} in public and it goes wrong.`, `${a} and ${b} share a quiet hour and one true sentence.`, `The building ${env.places[0] ? `at ${env.places[0]}` : ''} is suddenly empty, and the door is locked from outside.`.replace('  ', ' ')];
  },
  'memory.chapter'(env) {
    const text = str(env.vars.text);
    const sentences = text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+/g) || (text ? [text] : []);
    const summary = sentences.slice(0, 3).join(' ').split(' ').slice(0, 110).join(' ');
    return { title: `The ${cap(salientWords(text)[0] || 'beginning')}`, summary: summary || 'Nothing happened yet.' };
  },
  // RPG mode: anything active rolls (so the offline demo shows dice); looking and talking do not.
  'rpg.adjudicate'(env) {
    const action = str(env.vars.action);
    const quiet = !action || /^(i\s+)?(look|listen|ask|say|talk|wait|rest|think|nod|smile)\b/i.test(action);
    if (quiet) return { roll: false, stat: '', dc: 0, advantage: 'none', why: 'nothing at stake' };
    const stats = [['might', /\b(force|smash|break|attack|hit|lift|push|kick)\b/i], ['agility', /\b(sneak|climb|jump|dodge|shoot|pick|steal|run)\b/i],
      ['wits', /\b(hack|read|study|cast|repair|fix|disarm|solve)\b/i], ['presence', /\b(persuade|lie|charm|seduce|threaten|bribe)\b/i],
      ['insight', /\b(search|spot|notice|track|heal|examine)\b/i]];
    const hit = stats.find(([, re]) => re.test(action));
    return { roll: true, stat: hit ? hit[0] : 'toughness', dc: 10 + env.rng.int(3) * 2, advantage: 'none', why: 'it could go wrong' };
  },
  'play.suggest'(env) {
    const a = env.cast[0] || 'them';
    return [`Ask ${a.split(' ')[0]} what they are hiding`, 'Wait and watch the door', `Bluff about knowing ${env.cast[1] ? env.cast[1].split(' ')[0] : 'the truth'}`, 'Grab the letter and run'];
  },
  'vn.script'(env) {
    const { rng } = env;
    const total = intOr(env.vars.lines, 14, 4, 40);
    const names = env.cast.length ? env.cast.slice(0, 2) : [genName(rng)];
    const place = env.places[0] || env.worldName;
    const exprs = EXPRESSIONS.map((e) => e.id);
    const lines = [{ type: 'bg', name: place, text: '', expression: '', position: '', visual: env.places[0] ? '' : 'quiet street at dusk, lamplight', options: [] }];
    names.forEach((n, i) => lines.push({ type: 'enter', name: n, text: '', expression: 'neutral', position: i ? 'right' : 'left', visual: '', options: [] }));
    for (let i = 0; lines.length < total - 1; i++) {
      if (i % 3 === 0) lines.push({ type: 'narrate', name: '', text: `${cap(rng.pick(SENSES.sight))}. Somewhere ${rng.pick(SENSES.sound)}.`, expression: '', position: '', visual: '', options: [] });
      else {
        const n = names[i % names.length];
        lines.push({ type: 'say', name: n, text: rng.pick(['You came back. I did not think you would.', 'Say it plainly or do not say it.', 'Everyone here is lying about something.', 'Not here. Not where they can hear.']), expression: rng.pick(exprs), position: '', visual: '', options: [] });
      }
    }
    lines.push({ type: 'choice', name: '', text: '', expression: '', position: '', visual: '', options: ['Press for the truth', 'Let it go for tonight', 'Follow them outside'] });
    return lines;
  },
  'manga.page'(env) {
    const { rng } = env;
    const mentioned = MANGA_LAYOUTS.filter((l) => str(env.vars.layouts).includes(l.id));
    const layout = rng.pick(mentioned.length ? mentioned : MANGA_LAYOUTS);
    const names = env.cast.length ? env.cast : ['the stranger'];
    const shots = ['establishing', 'wide', 'medium', 'close-up', 'reaction', 'insert'];
    return {
      title: `${env.places[0] || env.worldName}`, purpose: 'talk', layout: layout.id,
      panels: layout.panels.map((_, i) => ({
        shot: shots[i % shots.length], motion: rng.pick(['none', 'zoom-in', 'pan-left', 'drift']),
        visual: `${names[i % names.length]}, ${rng.pick(['tense pose', 'leaning in', 'looking away', 'arms folded'])}, ${env.places[0] || 'street'} background, dramatic light`,
        bubbles: i % 2 ? [{ kind: 'speech', speaker: names[i % names.length], text: rng.pick(['Not here.', 'You knew.', 'Then say it.', 'Too late.']) }] : [{ kind: 'caption', speaker: '', text: rng.pick(['Later that night.', 'The fog came in at four.', 'Nobody moved.']) }]
      }))
    };
  },
  'image.prompt'(env) {
    const subject = str(env.vars.subject).split(/\s+/).slice(0, 30).join(' ') || 'a quiet street at dusk';
    return { prompt: `${subject}, ${str(env.vars.castVisuals).slice(0, 160)}, ${str(env.vars.style) || 'painterly'}, cinematic lighting, detailed`.replace(/,\s*,/g, ','), negative: 'text, watermark, blurry, extra fingers, deformed hands' };
  },
  'look.check'() {
    // Demo has no eyes: it agrees with every point, so a repaint is never forced offline.
    return { hairColour: true, eyeColour: true, hairLength: true, skinTone: true, marks: true };
  },
  'sim.setup'(env) {
    const names = env.cast.length ? env.cast : str(env.vars.names).split(/\s*,\s*/).filter(Boolean);
    const places = env.places.length ? env.places : str(env.vars.places).split(/\s*,\s*/).filter(Boolean);
    return names.map((name, i) => ({
      name, home: places[i % Math.max(1, places.length)] || '', work: places[(i + 1) % Math.max(1, places.length)] || '',
      schedule: `morning: ${places[(i + 1) % Math.max(1, places.length)] || 'work'}; afternoon: ${places[(i + 2) % Math.max(1, places.length)] || 'out'}; evening: ${places[0] || 'home'}; night: ${places[i % Math.max(1, places.length)] || 'home'}`,
      goal: `Find out what ${names[(i + 1) % names.length]} is hiding`, mood: env.rng.pick(MOODS),
      relations: names.filter((n) => n !== name).map((n) => ({ name: n, affinity: env.rng.int(61) - 20, trust: env.rng.int(61) - 20, attraction: env.rng.int(41), note: '' }))
    }));
  },
  'sim.tick'(env) {
    const state = str(env.vars.state);
    const present = env.cast.filter((n) => state.includes(n));
    const who = (present.length ? present : env.cast).slice(0, 8);
    return {
      actions: who.map((name, i) => {
        const move = env.places.length && env.rng.chance(0.3) ? env.rng.pick(env.places) : '';
        const to = who.length > 1 && env.rng.chance(0.3) ? who[(i + 1) % who.length] : '';
        return {
          name, moveTo: move, activity: env.rng.pick(['mends a net', 'reads an old letter', 'counts the till', 'watches the street', 'cooks for two']),
          event: `${name.split(' ')[0]} ${env.rng.pick(['pauses by the window', 'laughs at something nobody said', 'hides a paper in a coat pocket', 'stares a moment too long'])}.`,
          say: to ? env.rng.pick(['You look like you slept badly.', 'Did you hear about last night?', 'We should talk. Not here.']) : '', to,
          mood: env.rng.pick(MOODS), thought: `${name.split(' ')[0]} wonders who else knows.`, importance: 2 + env.rng.int(5)
        };
      }),
      worldEvent: env.rng.chance(0.15) ? 'The bells ring once at an hour when no bell should ring.' : ''
    };
  },
  'sim.talk'(env) {
    const p = str(env.vars.participants);
    const inTalk = env.cast.filter((n) => p.includes(n));
    const names = (inTalk.length >= 2 ? inTalk : env.cast).slice(0, 3);
    if (names.length < 2) names.push(names[0] ? 'A stranger' : 'Someone', 'Someone else');
    const count = intOr(env.vars.lines, 6, 2, 20);
    const lines = Array.from({ length: count }, (_, i) => ({
      speaker: names[i % names.length], action: i % 2 ? 'looks away' : '',
      text: ['You were out late.', 'So were you.', 'I saw the light on the point.', 'Everyone says that, and nobody goes to look.', 'Then let us go and look.', 'Not tonight.'][i % 6]
    }));
    return {
      lines, outcome: `${names[0]} and ${names[1]} agree on nothing except meeting again.`,
      relations: [{ a: names[0], b: names[1], affinity: 4, trust: 2, attraction: env.rng.int(6), note: 'A little closer.' }],
      memories: [{ who: names[0], text: `${names[1]} mentioned the light on the point.`, importance: 5 }]
    };
  },
  'sim.reflect'(env) {
    const other = env.cast.find((n) => n !== str(env.vars.name)) || 'the others';
    return {
      insights: ['I keep waiting for someone else to move first.', `${other} lies to me kindly, and I have let them.`],
      goal: 'Ask one direct question tomorrow and accept the answer', mood: env.rng.pick(MOODS)
    };
  },
  'sim.event'(env) {
    return {
      event: `A storm knocks out the lights across ${env.worldName}. In the dark, something that was locked is found open.`,
      place: env.places.length ? env.rng.pick(env.places) : '', importance: 6 + env.rng.int(3)
    };
  },
  'sim.society'(env) {
    // FACTIONS lines start "Name:"; every faction gets one move.
    const names = str(env.vars.factions).split('\n').map((l) => (/^([^:(]{2,60}?)\s*[:(]/.exec(l) || [])[1]).filter(Boolean);
    const moves = ['tax', 'festival', 'recruit', 'trade', 'scheme', 'build', 'preach'];
    return {
      decisions: names.map((faction, i) => {
        const action = env.rng.pick(moves);
        const target = action === 'trade' || action === 'scheme' ? (names[(i + 1) % names.length] || '') : '';
        return { faction, action, target, text: `${faction} ${env.rng.pick(['makes its move quietly', 'shows its strength in the streets', 'sends envoys out at night', 'counts its coin and its enemies'])}.`, treasury: env.rng.int(7) - 3, food: env.rng.int(5) - 2, force: env.rng.int(5) - 2, influence: env.rng.int(7) - 3 };
      }),
      event: env.rng.chance(0.3) ? { text: `Rumours run through ${env.worldName}: someone powerful has been seen where they should not be.`, place: env.places.length ? env.rng.pick(env.places) : '', importance: 6 } : { text: '', place: '', importance: 0 }
    };
  },
  'sim.reply'(env) {
    const said = str(env.vars.said);
    return {
      reply: env.rng.pick(['You came all this way to say that?', 'Say it again, slower.', 'I was wondering when you would ask.', 'Not here. Later, when it is dark.']),
      action: env.rng.pick(['steps closer', 'looks away', 'smiles despite themselves', '']),
      affinity: env.rng.int(9) - 2, trust: env.rng.int(7) - 3, attraction: env.rng.int(9) - 2,
      memory: `They said to me: ${said.slice(0, 80) || 'something I keep turning over'}.`, importance: 4 + env.rng.int(4)
    };
  },
  'sim.suggest'(env) {
    const who = env.cast[1] || env.cast[0] || 'the stranger';
    const where = env.places[1] || env.places[0] || 'outside';
    return [
      { label: `Go to ${where}`, kind: 'go', target: where, text: '' },
      { label: `Talk to ${who.split(' ')[0]}`, kind: 'talk', target: who, text: 'We need to talk. Now.' },
      { label: 'Search the room', kind: 'do', target: '', text: 'searches the room while nobody watches' },
      { label: 'Wait and watch', kind: 'wait', target: '', text: '' }
    ];
  },
  'sim.newcomer'(env) {
    const faction = /faction/i.test(str(env.vars.kind));
    const name = faction ? `The ${env.rng.pick(['Lantern', 'Iron', 'Salt', 'Velvet', 'Ash'])} ${env.rng.pick(['League', 'Company', 'Circle', 'Order'])}` : genName(env.rng, env.cast);
    return {
      name, summary: faction ? `${name} arrives with money, blades and a grudge.` : `${name} arrives with one bag and too many questions.`,
      occupation: faction ? 'faction' : env.rng.pick(['smuggler', 'courtesan', 'mercenary', 'scholar', 'healer']), age: String(22 + env.rng.int(30)),
      appearance: 'tall, sharp-eyed, travel-worn coat', visual: 'adult, tall, sharp eyes, travel-worn coat', personality: 'charming, restless, dangerous when cornered',
      goal: faction ? 'Take control of the trade' : 'Find out who here owes them', home: env.places.length ? env.rng.pick(env.places) : '', faction: '',
      secrets: 'Is not who they claim to be.', methods: faction ? 'bribes, blackmail and a few hard men' : ''
    };
  },
  'sim.directive'(env) {
    // DIRECTIVES lines start "id:"; the demo announces the order unless it names a listed id.
    const ids = str(env.vars.directives).split('\n').map((l) => (/^([a-z]+):/.exec(l) || [])[1]).filter(Boolean);
    const said = str(env.vars.said);
    const words = said.toLowerCase().split(/\W+/);
    const hit = ids.find((id) => id !== 'announce' && words.includes(id));
    const directive = hit || (ids.includes('announce') ? 'announce' : ids[0] || 'announce');
    return {
      directive, target: '', option: '', text: said.slice(0, 120) || 'Back to work, everyone.',
      line: `Your order goes out: ${said.slice(0, 80) || 'back to work'}. ${env.rng.pick(['People hurry to look busy.', 'Somebody laughs, then stops.', 'The room goes very quiet.'])}`,
      approval: env.rng.int(5) - 2, morale: env.rng.int(5) - 2
    };
  },
  'audio.music'(env) {
    const pick = env.rng.pick([
      { tags: 'dark ambient, low strings, slow pulse, distant choir pad, tense, cinematic, instrumental', bpm: 70, key: 'D minor' },
      { tags: 'warm acoustic guitar, soft hand drums, gentle flute, cozy, folk, intimate, instrumental', bpm: 92, key: 'G major' },
      { tags: 'slow synth pads, deep bass, sultry, smoky, late night, lo-fi beat, instrumental', bpm: 80, key: 'E minor' }
    ]);
    return { ...pick };
  },
  'audio.sfx'(env) {
    const cue = str(env.vars.cue) || 'thud';
    const loud = cue === cue.toUpperCase() && /[A-Z]/.test(cue);
    const place = str(env.vars.place) || 'a quiet room';
    return { prompt: `A ${loud ? 'loud, sharp' : 'soft'} ${cue.toLowerCase()} sound in ${place}, close up, short natural tail`, loud };
  }
};

/**
 * A value of the given shape with plausible filler (for tasks the demo has no builder for).
 * @param {unknown} shape
 * @param {object} env
 * @param {string} [key]
 * @returns {unknown}
 */
export function fillShape(shape, env, key = '') {
  if (shape === 'number') return 5;
  if (shape === 'boolean') return false;
  if (shape === 'string' || shape === 'any' || shape === undefined) {
    if (/name|speaker|who/i.test(key)) return env.cast[0] || genName(env.rng);
    if (/place|location/i.test(key)) return env.places[0] || env.worldName;
    return `Offline demo ${key || 'text'} for ${env.proj.title || 'this story'}.`;
  }
  if (Array.isArray(shape)) return [fillShape(shape[0], env, key), fillShape(shape[0], env, key)];
  if (shape && typeof shape === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(shape)) out[k] = fillShape(v, env, k);
    return out;
  }
  return '';
}

/**
 * JSON value for a json task (builder when there is one, else the shape filler).
 * @param {string} task
 * @param {object} env
 * @param {unknown} shape
 * @returns {unknown}
 */
export function demoJsonValue(task, env, shape) {
  const b = BUILDERS[task];
  return b ? b(env) : fillShape(shape, env);
}

/** Task ids with a dedicated JSON builder. */
export const DEMO_JSON_TASKS = Object.keys(BUILDERS);

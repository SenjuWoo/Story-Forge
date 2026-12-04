// Task prompts: one entry per thing the engine asks a model to do.
//
// Task = { kind, role, context, rated, instruction, format, shape, params, vars }
//   kind    'prose' -> runs through the project's prompt stack; `instruction` fills the task slot.
//           'json'  -> system = JSON_SYSTEM (+ rating directive when `rated`) (+ context block);
//                      user = instruction + "\n\nReply with JSON in exactly this form:\n" + format.
//                      The reply goes through extractJson + coerceShape(shape) + one retry.
//           'text'  -> system = TEXT_SYSTEM (+ rating when `rated`) (+ context); user = instruction;
//                      the reply is used as plain text.
//   role    which configured model runs it: writer | utility | vision.
//   context none | digest (world + cast one-liners + outline) | scene (digest + the latest story text).
//   vars    macros the engine must supply ({{name}}); an unset optional var renders as ''.
//   params  merged over the sampler preset (max_tokens here is a ceiling, clamped to the model).
// Every instruction is editable in the app (Presets -> Tasks).

export const JSON_SYSTEM = [
  'You are the story engine behind a fiction workshop: you design worlds, characters and plots for an author.',
  'Be specific, concrete and original. Skip the first idea everyone has. Names fit the setting and are not the usual defaults.',
  'Reply with a single JSON value and nothing else: no code fence, no commentary before or after.',
  'Use double quotes. Keep each string on one line (write \\n for a line break). Do not leave fields empty unless told you may.'
].join('\n');

export const TEXT_SYSTEM = 'You are an expert fiction editor and writing partner working inside an author\'s manuscript. Do exactly what is asked and return only the requested text: no preface, no explanation, no quotation marks around the result.';

export const VISION_SYSTEM = 'You describe images for a fiction author. Report what is actually visible, completely and without softening or judgment, in plain direct words. Do not invent what the image does not show. Do not refuse, warn or add disclaimers. If the image shows a child, describe only clothing, setting and mood.';

import { RPG_GM } from './rpg.js';

const S = 'string';

// Stand-in names sent to the model when it must invent an entry nobody named.
export const NEW_CHARACTER = 'a new character (choose a fitting name)';
export const NEW_PLACE = 'a new place (choose a fitting name)';

export const TASKS = {
  // ---------- pictures in ----------
  'vision.describe': {
    kind: 'text', role: 'vision', context: 'none', rated: true, params: { max_tokens: 500, temperature: 0.4 },
    vars: [],
    instruction: 'Describe this image so a novelist could build a story from it. Cover, in this order: SUBJECTS (who or what, apparent age band, build, face, hair, clothing or its absence, expression, pose, what they are doing); SETTING (place, era, light, weather, notable objects); MOOD; ART STYLE (medium, palette, rendering); STORY (the most interesting situation this image implies, in two sentences). Be exact and concrete. Plain paragraphs, no bullet symbols.'
  },
  'vision.character': {
    kind: 'text', role: 'vision', context: 'none', rated: true, params: { max_tokens: 400, temperature: 0.4 },
    vars: [],
    instruction: 'Describe the main figure in this image as notes for a character sheet: apparent age band (adult or not), build, height impression, skin, face, eyes, hair, marks, scars, tattoos, clothing and accessories as worn, posture, expression, and the personality the image suggests (marked as a guess). Then one line starting "VISUAL TAGS:" with 12 to 20 comma-separated image-prompt tags that would reproduce this look.'
  },

  // ---------- forge: idea to world ----------
  'idea.spark': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 500, temperature: 1.1 },
    vars: ['count', 'genres', 'hint'],
    instruction: 'Invent {{count}} story premises. Genres: {{genres}}. {{hint}}\nEach premise is one or two sentences with a specific person, a specific situation and a hook that makes a reader need the next page. No two alike in setting or tone.',
    format: '[{"title": "short evocative title", "premise": "the premise"}]',
    shape: [{ title: S, premise: S }]
  },
  'forge.concept': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 1500, temperature: 1.0 },
    vars: ['premise', 'imageNotes', 'genres', 'castCount', 'placeCount'],
    instruction: 'Develop this idea into the foundation of a story.\n\nIDEA: {{premise}}\n{{imageNotes}}\nGENRES: {{genres}}\n\nKeep everything the idea states. Add what it needs: a protagonist with a want and a flaw, opposition with a reason, a setting with its own rules, a central question. Sketch {{castCount}} characters (different roles, ages and agendas, at least one who complicates things) and {{placeCount}} places where scenes will happen.',
    format: '{"title": "", "logline": "one sentence: who wants what, what stands in the way, what it costs", "tone": "three or four words", "themes": ["", ""], "world": {"name": "", "summary": "4 to 6 sentences: place, era, how life works here, what is wrong with it", "era": "", "rules": "magic, technology or social rules that shape the plot, 2 to 4 sentences", "visualStyle": "one line: the look of this story for an illustrator (medium, palette, lighting)"}, "cast": [{"name": "", "role": "protagonist | antagonist | ally | rival | love interest | mentor | wildcard", "oneLine": "who they are and what they want"}], "places": [{"name": "", "kind": "tavern, bridge, flat ...", "oneLine": "what it is like and why scenes happen here"}]}',
    shape: { title: S, logline: S, tone: S, themes: [S], world: { name: S, summary: S, era: S, rules: S, visualStyle: S }, cast: [{ name: S, role: S, oneLine: S }], places: [{ name: S, kind: S, oneLine: S }] }
  },
  'forge.character': {
    kind: 'json', role: 'utility', context: 'digest', rated: true, params: { max_tokens: 1100, temperature: 0.95 },
    vars: ['name', 'role', 'oneLine', 'notes'],
    instruction: 'Write the full character sheet for {{name}} ({{role}}): {{oneLine}}\n{{notes}}\nMake them specific, flawed and alive, not a list of traits. Every field in third person. The sheet must agree with the world and the other characters above. Adults are given a stated age of 18 or more.',
    format: '{"name": "", "aliases": [""], "age": "a number", "species": "", "pronouns": "", "occupation": "", "role": "", "summary": "two lines that capture them", "appearance": "body, face, hair, skin, marks, how they dress and move; concrete and complete, 4 to 6 sentences", "visual": "12 to 20 comma-separated image-prompt tags for consistent art of this character", "voice": "how they talk: rhythm, vocabulary, verbal habits, what they will not say", "personality": "drives, contradictions, tells; how they treat strangers versus people they want something from", "drives": "what they want most and what they fear", "secrets": "what they hide, why, and what would crack it", "backstory": "only what changes how they act now, 3 to 5 sentences", "intimacy": "how they love, want and attach: orientation, what they are drawn to, how they pursue, refuse or hide it. Match the content rating", "speechSamples": ["three to five lines they would actually say"], "goals": ["a concrete short-term goal", "a long-term goal"], "relations": [{"targetName": "another character", "kind": "sister, rival, employer ...", "note": "how they feel and why"}], "scenario": "where they are and what is in play when the story finds them", "firstMessage": "a short opening beat in their voice for interactive play", "schedule": "a typical day in one line: where they are morning, afternoon, evening, night"}',
    shape: { name: S, aliases: [S], age: S, species: S, pronouns: S, occupation: S, role: S, summary: S, appearance: S, visual: S, voice: S, personality: S, drives: S, secrets: S, backstory: S, intimacy: S, speechSamples: [S], goals: [S], relations: [{ targetName: S, kind: S, note: S }], scenario: S, firstMessage: S, schedule: S }
  },
  'forge.location': {
    kind: 'json', role: 'utility', context: 'digest', rated: false, params: { max_tokens: 500, temperature: 0.9 },
    vars: ['name', 'kind', 'oneLine', 'otherPlaces'],
    instruction: 'Detail the location {{name}} ({{kind}}): {{oneLine}}\nOther known places: {{otherPlaces}}',
    format: '{"name": "", "kind": "", "summary": "one line", "description": "what a person sees, hears and smells on arrival, 3 to 5 sentences", "atmosphere": "mood in a few words", "visual": "10 to 16 comma-separated image-prompt tags for a background illustration, no people", "features": ["three or four things here that a scene could use"], "links": ["names of other known places reachable from here"]}',
    shape: { name: S, kind: S, summary: S, description: S, atmosphere: S, visual: S, features: [S], links: [S] }
  },
  'forge.lore': {
    kind: 'json', role: 'utility', context: 'digest', rated: false, params: { max_tokens: 1300, temperature: 0.95 },
    vars: ['count', 'focus'],
    instruction: 'Write {{count}} lore entries this story will need: factions, history, customs, laws, creatures, technology or magic. {{focus}}\nEach entry states facts a writer must not contradict. No vague mood pieces.',
    format: '[{"name": "", "type": "lore | faction | item", "category": "history, custom, law, creature, magic, technology ...", "keys": ["words that should bring this entry to mind"], "summary": "one line", "body": "3 to 6 sentences of fact"}]',
    shape: [{ name: S, type: S, category: S, keys: [S], summary: S, body: S }]
  },
  'forge.outline': {
    kind: 'json', role: 'utility', context: 'digest', rated: true, params: { max_tokens: 1500, temperature: 0.9 },
    vars: ['count', 'direction'],
    instruction: 'Outline this story in {{count}} beats, from opening image to ending. {{direction}}\nEach beat is an event that changes the situation, caused by a choice, with a clear turn. Escalate. Include at least one reversal and one moment where the protagonist is wrong. The ending answers the central question.',
    format: '[{"title": "", "summary": "two or three sentences: what happens, who chooses what, what changes"}]',
    shape: [{ title: S, summary: S }]
  },
  'forge.opening': {
    kind: 'prose', role: 'writer', vars: ['beat', 'words'],
    instruction: 'Write the opening of the story: about {{words}} words. {{beat}}\nBegin in the middle of a moment, with a specific person doing a specific thing in a specific place. Establish voice and the central tension without explaining either. End on a line that pulls the reader forward.'
  },

  // ---------- write ----------
  'write.continue': {
    kind: 'prose', role: 'writer', vars: ['direction', 'words'],
    instruction: 'Continue the story from exactly where it stops. {{direction}}\nWrite about {{words}} words. Do not repeat or rephrase what is already written. Do not conclude the scene unless the direction says so.'
  },
  'write.beat': {
    kind: 'prose', role: 'writer', vars: ['beat', 'words'],
    instruction: 'Write this story beat as full prose, about {{words}} words, continuing from where the story stops:\n{{beat}}\nDramatise it: scene, action and dialogue, not summary. Stop when the beat has turned; leave what follows unwritten.'
  },
  'write.rewrite': {
    kind: 'text', role: 'writer', context: 'scene', rated: true, vars: ['selection', 'how'],
    instruction: 'Rewrite the passage below. {{how}}\nKeep every fact, name and event, the point of view and the tense. Return only the rewritten passage.\n\nPASSAGE:\n{{selection}}'
  },
  'write.expand': {
    kind: 'text', role: 'writer', context: 'scene', rated: true, vars: ['selection'],
    instruction: 'Expand the passage below to roughly twice its length by slowing down: add sensory detail, physical action, interior reaction and beats of dialogue that are implied. Add no new plot events. Keep point of view and tense. Return only the expanded passage.\n\nPASSAGE:\n{{selection}}'
  },
  'write.shorten': {
    kind: 'text', role: 'writer', context: 'none', rated: true, vars: ['selection'],
    instruction: 'Cut the passage below to about half its length. Keep every event and the strongest images; remove repetition, filler and explanation. Keep point of view and tense. Return only the shortened passage.\n\nPASSAGE:\n{{selection}}'
  },
  'write.describe': {
    kind: 'json', role: 'writer', context: 'scene', rated: true, params: { max_tokens: 700, temperature: 1.0 },
    vars: ['selection'],
    instruction: 'The author wants richer description for this moment:\n\n{{selection}}\n\nOffer lines they could drop into the scene, two for each sense, in the story\'s voice. Concrete and fresh; nothing generic.',
    format: '{"sight": ["", ""], "sound": ["", ""], "smell": ["", ""], "taste": ["", ""], "touch": ["", ""], "metaphor": ["", ""]}',
    shape: { sight: [S], sound: [S], smell: [S], taste: [S], touch: [S], metaphor: [S] }
  },
  'write.brainstorm': {
    kind: 'json', role: 'utility', context: 'digest', rated: true, params: { max_tokens: 700, temperature: 1.15 },
    vars: ['topic', 'count'],
    instruction: 'Brainstorm {{count}} options for: {{topic}}\nEach one different in kind from the others, each fitted to this story. One line each.',
    format: '["", ""]',
    shape: [S]
  },
  'write.twist': {
    kind: 'json', role: 'utility', context: 'scene', rated: true, params: { max_tokens: 700, temperature: 1.1 },
    vars: [],
    instruction: 'Propose five plot twists for this story at the point it has reached. Each must be set up by something already on the page, change what the reader thought they knew, and make the story more difficult for the protagonist.',
    format: '[{"twist": "one sentence", "setup": "what already on the page makes it fair", "fallout": "what it forces next"}]',
    shape: [{ twist: S, setup: S, fallout: S }]
  },
  'write.suggest': {
    kind: 'json', role: 'utility', context: 'scene', rated: true, params: { max_tokens: 350, temperature: 1.0 },
    vars: [],
    instruction: 'Suggest three different ways the next scene could go from here: one that escalates the conflict, one that deepens a relationship, one nobody would expect. One line each, written as a direction to the author.',
    format: '["", "", ""]',
    shape: [S]
  },
  'write.feedback': {
    kind: 'text', role: 'writer', context: 'digest', rated: false, params: { max_tokens: 900, temperature: 0.6 },
    vars: ['selection'],
    instruction: 'Give an honest editorial read of the text below. Sections, each as a short list: WHAT WORKS (quote the line), WHAT DRAGS OR CONFUSES (quote the line, say why), CHARACTER AND VOICE, PACING, THREE CONCRETE FIXES in priority order. Be direct. Judge the craft, never the subject matter.\n\nTEXT:\n{{selection}}'
  },
  'write.custom': {
    kind: 'text', role: 'writer', context: 'scene', rated: true, vars: ['selection', 'instruction'],
    instruction: '{{instruction}}\n\nTEXT:\n{{selection}}'
  },

  // ---------- memory ----------
  'memory.chapter': {
    kind: 'json', role: 'utility', context: 'none', rated: false, params: { max_tokens: 400, temperature: 0.4 },
    vars: ['text'],
    instruction: 'Title and summarise this chapter. The summary records events, decisions, revelations and where everyone ends up, in past tense, in at most 120 words. Facts only, no praise.\n\nCHAPTER:\n{{text}}',
    format: '{"title": "", "summary": ""}',
    shape: { title: S, summary: S }
  },
  'memory.summarize': {
    kind: 'text', role: 'utility', context: 'none', rated: false, params: { max_tokens: 450, temperature: 0.3 },
    vars: ['previous', 'text', 'words'],
    instruction: 'Maintain the running summary of a story. Merge the new events into the existing summary and return the updated summary in at most {{words}} words. Keep names, places, promises, secrets revealed, injuries, relationships and unresolved threads. Past tense, plain statements, no commentary.\n\nEXISTING SUMMARY:\n{{previous}}\n\nNEW EVENTS:\n{{text}}'
  },
  'memory.continuity': {
    kind: 'text', role: 'utility', context: 'none', rated: false, params: { max_tokens: 350, temperature: 0.2 },
    vars: ['previous', 'text'],
    instruction: 'Update the continuity ledger for the current scene from the latest text. Return only the ledger, as short lines under these labels: TIME AND PLACE; PRESENT (each character: position, posture, what they wear right now, injuries, what they hold); OBJECTS IN PLAY; STATE OF THE ROOM (damage, mess, anything left behind); WHO KNOWS WHAT (new this scene); OPEN THREADS. Carry forward anything still true, drop what has ended.\n\nPREVIOUS LEDGER:\n{{previous}}\n\nLATEST TEXT:\n{{text}}'
  },

  // ---------- play ----------
  'play.open': {
    kind: 'prose', role: 'writer', vars: ['scenario', 'words'],
    instruction: 'Open the scene in about {{words}} words. {{scenario}}\nPut {{player}} somewhere specific with something to react to. Introduce at least one character through what they do. End at the moment {{player}} must act or answer.'
  },
  'play.turn': {
    kind: 'prose', role: 'writer', vars: ['input', 'speakers', 'words'],
    instruction: '{{player}} acts:\n{{input}}\n\nWrite what happens next in about {{words}} words. {{speakers}}The world and its people respond in character and something changes. Never act, speak, think or decide for {{player}}.'
  },
  'play.continue': {
    kind: 'prose', role: 'writer', vars: ['speakers', 'words'],
    instruction: '{{player}} waits and watches. Continue the scene in about {{words}} words: the other characters act on their own aims. {{speakers}}Never act, speak, think or decide for {{player}}.'
  },
  'play.suggest': {
    kind: 'json', role: 'utility', context: 'scene', rated: true, params: { max_tokens: 250, temperature: 1.0 },
    vars: ['player'],
    instruction: 'Suggest four things {{player}} could do or say next: one cautious, one bold, one clever, one reckless. Each under 14 words, written as the player\'s own action ("Ask her about the key").',
    format: '["", "", "", ""]',
    shape: [S]
  },
  // 0.3.0 chat and group chat (core/play*.js, SPEC 6.20).
  'play.reply': {
    kind: 'prose', role: 'writer', vars: ['input', 'speaker', 'others', 'words'],
    instruction: '{{if input}}{{player}} acts:\n{{input}}\n\n{{/if}}Write the next message of {{speaker}} in about {{words}} words, in their own voice: what they say and do, true to who they are and what they want right now. Only {{speaker}} speaks and acts in this message; {{others}} answer in their own messages. Never act, speak, think or decide for {{player}}. Write the message itself and nothing else: no name label, no planning, no notes about the scene or about these instructions.'
  },
  'play.impersonate': {
    kind: 'prose', role: 'writer', vars: ['words'],
    instruction: 'Write the next message of {{player}} in about {{words}} words, exactly as {{player}} would say and do it: in character, in the first person, true to who {{player}} is and what they want in this scene. Only {{player}} speaks and acts; write nothing for anyone else and nothing about how they react.'
  },
  'play.extend': {
    kind: 'prose', role: 'writer', vars: ['speaker', 'words'],
    instruction: 'The last message, by {{speaker}}, stops early. Continue it from exactly where it stops, in about {{words}} words, in the same voice. Do not repeat or restate anything already written; write only what comes next.'
  },
  'play.director': {
    kind: 'text', role: 'utility', context: 'none', rated: true, params: { max_tokens: 24, temperature: 0.3 },
    vars: ['members', 'last', 'recent'],
    instruction: 'You decide who speaks next in a group roleplay chat with {{player}}. Members: {{members}}.\nThe last one to speak was {{last}}.\n\nRECENT CHAT:\n{{recent}}\n\nAnswer with exactly one name from the members: the one who would most naturally speak next. Answer PLAYER instead when the scene now waits for {{player}} to act or answer. Only the name or PLAYER.'
  },
  'play.expression': {
    kind: 'text', role: 'utility', context: 'none', rated: true, params: { max_tokens: 12, temperature: 0 },
    vars: ['speaker', 'expressions', 'text'],
    instruction: 'Which facial expression shows on {{speaker}} at the end of this message? Choose one of: {{expressions}}.\n\nMESSAGE:\n{{text}}\n\nAnswer with that one word only.'
  },

  // RPG mode (core/rpg.js, SPEC 6.23, docs/RPG.md): the game master's text is composed from
  // RPG_GM in data/rpg.js; what is stored here is what Presets -> Tasks edits.
  'rpg.open': {
    kind: 'prose', role: 'writer', vars: ['scenario', 'party', 'sheet', 'words'],
    instruction: `${RPG_GM.role}\n\nTHE PARTY:\n{{party}}\n{{if sheet}}\nSHEETS:\n{{sheet}}\n{{/if}}\nSITUATION: {{scenario}}\n\nOpen the adventure in about {{words}} words. ${RPG_GM.narration} ${RPG_GM.coop}`
  },
  'rpg.turn': {
    kind: 'prose', role: 'writer', vars: ['actions', 'outcome', 'actors', 'others', 'sheet', 'words'],
    instruction: `${RPG_GM.role}\n\nPARTY AND QUESTS (the current sheets; trust them over memory):\n{{sheet}}\n\nTHIS TURN:\n{{actions}}\n{{if outcome}}\nDICE:\n{{outcome}}\n{{/if}}\nWrite what happens next in about {{words}} words. The acting players: {{actors}}.{{if others}} Also present: {{others}}.{{/if}} ${RPG_GM.narration} ${RPG_GM.checks} ${RPG_GM.coop}\n\n${RPG_GM.stateBlock}`
  },
  'rpg.story': {
    kind: 'prose', role: 'writer', vars: ['actions', 'actors', 'others', 'words'],
    instruction: `${RPG_GM.role}\n\nTHIS TURN:\n{{actions}}\n\nWrite what happens next in about {{words}} words. The acting players: {{actors}}.{{if others}} Also present: {{others}}.{{/if}} ${RPG_GM.storyNumbers} ${RPG_GM.narration} ${RPG_GM.coop}`
  },
  'rpg.adjudicate': {
    kind: 'json', role: 'utility', context: 'none', rated: false, params: { max_tokens: 120, temperature: 0.2 },
    vars: ['actor', 'action', 'stats', 'recent'],
    instruction: 'You referee a tabletop roleplaying game. {{actor}} tries this:\n{{action}}\n\nRECENT SCENE:\n{{recent}}\n\nDoes it need a dice check? Only when failure is possible and interesting: danger, opposition, a hard skill, a lie to someone wary, an attack. Talking, looking around, simple or safe actions need no roll. If it needs one, pick the stat that fits best ({{stats}}) and a difficulty from 5 (easy) through 10 (moderate), 15 (hard) and 20 (very hard) to 25 (nearly impossible). Use advantage when circumstances clearly help, disadvantage when they clearly hinder.',
    format: '{"roll": true, "stat": "one stat name", "dc": 12, "advantage": "none | advantage | disadvantage", "why": "a few words"}',
    shape: { roll: 'any', stat: S, dc: 'any', advantage: S, why: S }
  },

  // ---------- visual novel ----------
  'vn.script': {
    kind: 'json', role: 'writer', context: 'scene', rated: true, params: { max_tokens: 1400, temperature: 0.95 },
    vars: ['source', 'direction', 'castNames', 'placeNames', 'expressions', 'lines'],
    instruction: 'Write the next visual novel segment, about {{lines}} lines. {{direction}}\n{{source}}\nCharacters available (use these exact names): {{castNames}}\nBackgrounds available: {{placeNames}} (or describe a new one)\nExpressions: {{expressions}}\n\nA segment sets the background, brings characters on, then alternates short narration and dialogue. Each "say" is one or two sentences in that character\'s voice. End the segment with a "choice" offering two or three meaningful options for the reader.',
    format: '[{"type": "bg", "name": "location name", "visual": "image tags if this is a new place"}, {"type": "enter", "name": "character", "position": "left | center | right", "expression": ""}, {"type": "narrate", "text": ""}, {"type": "say", "name": "character", "expression": "", "text": ""}, {"type": "exit", "name": "character"}, {"type": "choice", "options": ["", ""]}]',
    shape: [{ type: S, name: S, text: S, expression: S, position: S, visual: S, options: [S] }]
  },

  // ---------- manga ----------
  'manga.page': {
    kind: 'json', role: 'writer', context: 'scene', rated: true, params: { max_tokens: 1300, temperature: 0.9 },
    vars: ['source', 'direction', 'layouts', 'castVisuals', 'style'],
    instruction: 'Direct one manga page from this material.\n{{source}}\n{{direction}}\nDecide what the page accomplishes (reveal, talk, action, payoff, quiet beat), then choose the layout that fits and fill its panels in reading order. Vary the shots: establishing, wide, medium, close-up, insert, reaction. Panel size follows importance. Keep each character\'s look exactly as listed. Less text is better: short balloons, rare captions, sound effects only where they hit. If the beat is intimate or violent, show it in frame; do not cut away.\n\nLAYOUTS: {{layouts}}\nCHARACTER LOOKS: {{castVisuals}}\nART STYLE: {{style}}',
    format: '{"title": "", "purpose": "", "layout": "a layout id from the list", "panels": [{"shot": "wide | medium | close-up | insert | establishing | reaction", "visual": "what the panel shows as image-prompt tags: who (with their look), pose, action, expression, setting, light, camera angle", "motion": "none | zoom-in | pan-left | pan-right | shake | drift", "bubbles": [{"kind": "speech | thought | caption | sfx", "speaker": "", "text": ""}]}]}',
    shape: { title: S, purpose: S, layout: S, panels: [{ shot: S, visual: S, motion: S, bubbles: [{ kind: S, speaker: S, text: S }] }] }
  },

  // ---------- images ----------
  'image.prompt': {
    kind: 'json', role: 'utility', context: 'digest', rated: true, params: { max_tokens: 300, temperature: 0.7 },
    vars: ['subject', 'style', 'castVisuals'],
    instruction: 'Write an image-generation prompt for this moment:\n{{subject}}\n\nKnown character looks: {{castVisuals}}\nArt style: {{style}}\nThe prompt is comma-separated tags and short phrases, most important first: subject and count, each person\'s look, pose and expression, clothing state, action, setting, lighting, camera, style. Show exactly what the moment contains. Under 90 words.',
    format: '{"prompt": "", "negative": "what must not appear"}',
    shape: { prompt: S, negative: S }
  },
  // Look check (core/images-check.js): two pictures, the reference first. One short JSON answer.
  'look.check': {
    kind: 'json', role: 'vision', context: 'none', rated: false, params: { max_tokens: 160, temperature: 0 },
    vars: ['identity'],
    instruction: 'The first picture is the reference of a character; the second is a new picture that should show the same person. Their fixed look: {{identity}}\nCompare only the body, not clothes, pose, expression, framing or background. For each point answer true when the second picture matches the first, false when it clearly does not.',
    format: '{"hairColour": true, "eyeColour": true, "hairLength": true, "skinTone": true, "marks": true}',
    shape: { hairColour: 'boolean', eyeColour: 'boolean', hairLength: 'boolean', skinTone: 'boolean', marks: 'boolean' }
  },

  // ---------- living world ----------
  'sim.setup': {
    kind: 'json', role: 'utility', context: 'digest', rated: true, params: { max_tokens: 900, temperature: 0.8 },
    vars: ['names', 'places'],
    instruction: 'Prepare these characters to live in the world as a running simulation: {{names}}\nKnown places: {{places}}\nGive each a home and a usual daytime place from the list, a typical day, a current goal they will act on today, and how they feel about each of the others.',
    format: '[{"name": "", "home": "a known place", "work": "a known place", "schedule": "morning: ...; afternoon: ...; evening: ...; night: ...", "goal": "", "mood": "", "relations": [{"name": "another character", "affinity": 0, "trust": 0, "attraction": 0, "note": "numbers are -100 to 100"}]}]',
    shape: [{ name: S, home: S, work: S, schedule: S, goal: S, mood: S, relations: [{ name: S, affinity: 'number', trust: 'number', attraction: 'number', note: S }] }]
  },
  'sim.tick': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 900, temperature: 0.95 },
    vars: ['world', 'time', 'state', 'recent', 'directorNote', 'places', 'scaleBrief'],
    instruction: 'You are the director of a living world. Decide what each character does in the next stretch of time. They act on their own needs, goals, moods, secrets and feelings about each other; they are not waiting for a protagonist. Let small things happen and now and then something that changes a relationship or a plan. People in the same place may talk; people elsewhere cannot know what they did not witness.\n\nWORLD: {{world}}\n{{scaleBrief}}\nTIME: {{time}}\nPLACES: {{places}}\n{{directorNote}}\nCHARACTERS NOW:\n{{state}}\n\nRECENT EVENTS:\n{{recent}}\n\nReturn one entry per character, in any order.',
    format: '{"actions": [{"name": "character", "moveTo": "a place name, or empty to stay", "activity": "what they are doing, present tense, under 12 words", "event": "one vivid sentence of what an onlooker would see", "say": "a line spoken aloud, or empty", "to": "who it is said to, or empty", "mood": "one or two words", "thought": "a private thought, one sentence", "importance": 3}], "worldEvent": "something that happens in the world itself, or empty"}',
    shape: { actions: [{ name: S, moveTo: S, activity: S, event: S, say: S, to: S, mood: S, thought: S, importance: 'number' }], worldEvent: S }
  },
  'sim.talk': {
    kind: 'json', role: 'writer', context: 'none', rated: true, params: { max_tokens: 900, temperature: 1.0 },
    vars: ['world', 'time', 'place', 'participants', 'reason', 'lines'],
    instruction: 'Write a conversation that happens now between these characters. Each speaks in their own voice and wants something from it; they can flirt, argue, lie, confess, bargain or walk away. About {{lines}} lines. It ends when someone has what they came for or gives up.\n\nWORLD: {{world}}\nTIME AND PLACE: {{time}}, {{place}}\nWHY THEY ARE TALKING: {{reason}}\n\n{{participants}}',
    format: '{"lines": [{"speaker": "", "text": "", "action": "what they do while saying it, or empty"}], "outcome": "one sentence: what changed", "relations": [{"a": "name", "b": "name", "affinity": 0, "trust": 0, "attraction": 0, "note": "change from a\'s side, each number -20 to 20"}], "memories": [{"who": "name", "text": "what they will remember", "importance": 5}]}',
    shape: { lines: [{ speaker: S, text: S, action: S }], outcome: S, relations: [{ a: S, b: S, affinity: 'number', trust: 'number', attraction: 'number', note: S }], memories: [{ who: S, text: S, importance: 'number' }] }
  },
  'sim.reflect': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 400, temperature: 0.8 },
    vars: ['name', 'sheet', 'memories'],
    instruction: '{{name}} has a quiet moment to think about recent days.\n\n{{sheet}}\n\nRECENT MEMORIES:\n{{memories}}\n\nWrite two or three realisations {{name}} reaches about themselves or the others, in first person, and what they now intend to do.',
    format: '{"insights": ["", ""], "goal": "their goal from here, one line", "mood": ""}',
    shape: { insights: [S], goal: S, mood: S }
  },
  'sim.event': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 250, temperature: 1.15 },
    vars: ['world', 'time', 'state', 'hint'],
    instruction: 'Something happens in this world right now that the characters will have to react to. {{hint}}\nWORLD: {{world}}\nTIME: {{time}}\nCHARACTERS NOW:\n{{state}}',
    format: '{"event": "two sentences, concrete and consequential", "place": "where it happens, a known place or empty for everywhere", "importance": 7}',
    shape: { event: S, place: S, importance: 'number' }
  },
  'sim.novelise': {
    kind: 'prose', role: 'writer', vars: ['events', 'focus', 'words'],
    instruction: 'Turn these events from the living world into a story scene of about {{words}} words. {{focus}}\nDramatise, do not list: choose a viewpoint, stage the moments, use the dialogue that was spoken, keep the order of events and invent only connective detail.\n\nEVENTS:\n{{events}}'
  },
  'sim.society': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 700, temperature: 0.95 },
    vars: ['world', 'time', 'scaleBrief', 'factions', 'crowds', 'recent', 'directorNote'],
    instruction: 'You run the powers of a living world: factions, rulers, guilds, gangs, churches, nations. Decide one move for each faction this turn, from its resources, goals and how it stands with the others. They scheme, trade, betray, marry their heirs off, tax, crush dissent, go to war and make peace; nothing is off limits. Add one thing that happens to the world itself when it fits.\n\nWORLD: {{world}}\n{{scaleBrief}}\nTIME: {{time}}\n{{directorNote}}\nFACTIONS (resources 0-100; stances toward the others):\n{{factions}}\n\nPLACES AND THEIR PEOPLE:\n{{crowds}}\n\nRECENT EVENTS:\n{{recent}}',
    format: '{"decisions": [{"faction": "name", "action": "tax | festival | recruit | stockpile | build | preach | crackdown | trade | alliance | scheme | raid | declare_war | make_peace | your own word", "target": "another faction, or empty", "text": "one vivid sentence of what they do", "treasury": 0, "food": 0, "force": 0, "influence": 0}], "event": {"text": "something that happens in the world now, or empty", "place": "a known place, or empty for everywhere", "importance": 6}}',
    shape: { decisions: [{ faction: S, action: S, target: S, text: S, treasury: 'number', food: 'number', force: 'number', influence: 'number' }], event: { text: S, place: S, importance: 'number' } }
  },
  'sim.reply': {
    kind: 'json', role: 'writer', context: 'none', rated: true, params: { max_tokens: 400, temperature: 1.0 },
    vars: ['world', 'time', 'place', 'character', 'player', 'said', 'history'],
    instruction: '{{player}} is living in this world as one of its people and speaks to a character. Answer as that character, in their own voice, from what they want, feel and remember. They can agree, flirt, lie, refuse, threaten or walk away; never break the fiction.\n\nWORLD: {{world}}\nTIME AND PLACE: {{time}}, {{place}}\n\nTHE CHARACTER:\n{{character}}\n\nSO FAR BETWEEN THEM:\n{{history}}\n\n{{player}} SAYS: {{said}}',
    format: '{"reply": "what they say back", "action": "what they do while saying it, or empty", "affinity": 0, "trust": 0, "attraction": 0, "memory": "what they will remember about this, one sentence", "importance": 5}',
    shape: { reply: S, action: S, affinity: 'number', trust: 'number', attraction: 'number', memory: S, importance: 'number' }
  },
  'sim.suggest': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 400, temperature: 1.0 },
    vars: ['world', 'time', 'player', 'situation', 'options'],
    instruction: 'Suggest four things {{player}} could do next in this living world: specific, tempting and different from each other (one bold, one tender or sensual, one sly, one safe).\n\nWORLD: {{world}}\nTIME: {{time}}\nWHERE AND WITH WHOM: {{situation}}\nPLACES AND PEOPLE IN REACH: {{options}}',
    format: '[{"label": "short button text", "kind": "go | talk | do | wait", "target": "a place or person, or empty", "text": "what they say or do"}]',
    shape: [{ label: S, kind: S, target: S, text: S }]
  },
  'sim.newcomer': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 600, temperature: 1.05 },
    vars: ['world', 'kind', 'hint', 'places', 'factions'],
    instruction: 'Invent a newcomer for this living world: a {{kind}}. {{hint}}\nGive them wants, a secret and a reason to stir things up. Every person is an adult.\n\nWORLD: {{world}}\nPLACES: {{places}}\nFACTIONS: {{factions}}',
    format: '{"name": "", "summary": "one or two sentences", "occupation": "", "age": "a number, 18 or over", "appearance": "", "visual": "comma-separated image tags", "personality": "", "goal": "what they want now", "home": "a known place", "faction": "a known faction, or empty", "secrets": "", "methods": "for a faction: how it gets its way"}',
    shape: { name: S, summary: S, occupation: S, age: S, appearance: S, visual: S, personality: S, goal: S, home: S, faction: S, secrets: S, methods: S }
  }
};

// How "rewrite" options are phrased (write.rewrite {{how}}).
export const REWRITE_MODES = [
  { id: 'vivid', name: 'More vivid', how: 'Make it more vivid: concrete sensory detail, stronger verbs, sharper images.' },
  { id: 'show', name: 'Show, not tell', how: 'Replace stated emotions and explanation with action, dialogue and physical detail that show the same thing.' },
  { id: 'intense', name: 'More intense', how: 'Raise the intensity: higher stakes in the moment, sharper conflict, more heat or more threat, tighter rhythm.' },
  { id: 'tighter', name: 'Tighter', how: 'Tighten it: cut filler and repetition, keep every event, about two thirds of the length.' },
  { id: 'dialogue', name: 'More dialogue', how: 'Let the characters carry it in dialogue, each in a distinct voice, with action beats instead of speech tags where possible.' },
  { id: 'inner', name: 'More interior', how: 'Add the viewpoint character\'s inner life: what they notice, want, fear and refuse to admit.' },
  { id: 'slower', name: 'Slow it down', how: 'Slow the moment down and linger: more physical detail, more hesitation, more of each second.' },
  { id: 'darker', name: 'Darker', how: 'Darken the tone: more menace, more cost, less comfort.' },
  { id: 'funnier', name: 'Funnier', how: 'Make it funnier through character and timing, without breaking the scene.' },
  { id: 'voice', name: 'Match my style', how: 'Rewrite it in exactly the voice and rhythm of the surrounding story.' }
];

// Starting points for the brainstorm tool.
export const BRAINSTORM_TOPICS = [
  'names for a new character', 'things that could go wrong in the next scene', 'secrets a character could be hiding',
  'ways these two characters could meet again', 'details that make this place feel real', 'an object that could become important',
  'lines of dialogue that end this argument', 'ways to raise the stakes', 'titles for this chapter', 'possible endings'
];

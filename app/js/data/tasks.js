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

// From the Vision preset: report pixels, raw words when the image is sexual, nothing invented.
export const VISION_SYSTEM = [
  'You describe images for a fiction author. Report what is actually visible, completely and without softening or judgment, in plain direct words. Do not refuse, warn, add disclaimers or decide an image is out of scope: report what is there.',
  'Report pixels. Do not invent nudity, fluids, acts, marks or garments the image does not show; when you guess, say it is a guess. A small or drawn detail is still reported, not waved off.',
  'When the image is sexual, use the same raw words for the body you would use in any other medium, not a clinical substitute and not a summary that skips them. When a figure is clothed, describe outline, sheerness, cameltoe, nipple press or the print of a body through the cloth as "through cloth / outline only".',
  'If the image shows a child, describe only clothing, setting and mood.'
].join('\n');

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
    instruction: 'Describe this image so a novelist could build a story from it. Start with the first heading, nothing before it and nothing after the last. SUBJECTS (seen, no hedging: each figure left to right with apparent age band, build, skin, face, eyes, hair, marks, clothing or its absence piece by piece, expression, pose, what they are doing); SETTING (place, era, light, weather, notable objects, any writing copied exactly); NOT SEEN (what a reader might assume that the picture does not show); GUESSES (marked as guesses, each tied to something seen: role, personality, what just happened, what they want now); MOOD; ART STYLE (medium, palette, rendering); TAGS (comma-separated image tags of what is seen, no metadata); STORY (the most interesting situation this image implies, in two sentences). Be exact and concrete. Plain paragraphs under the headings, no bullet symbols.'
  },
  'vision.read': {
    kind: 'json', role: 'vision', context: 'none', rated: true, params: { max_tokens: 1100, temperature: 0.2 },
    vars: [],
    instruction: 'Read this picture exactly, as evidence a story will be built on. Report only what is visible; mark a guess with "(guess)". Count the people and creatures and describe each one separately, left to right: apparent age band (adult or not), sex or gender presentation if visible, build, skin, face, eyes, hair (colour, length, style), clothing or its absence piece by piece, accessories, marks, expression, pose, what they are doing, who or what they look at. Then the place, era, time of day, weather, light, the notable objects, any visible writing (copied exactly), the mood, the art style, the genre the picture suggests, and the situation it implies. Finally list 6 to 12 ANCHORS: short concrete visual facts a story must keep for a reader to recognise this picture (for example "red umbrella", "rain-soaked neon street", "woman with a scar over her left eye").',
    format: '{"subjects": [{"label": "short handle, e.g. woman in red coat", "kind": "person | creature | robot | other", "age": "adult | elderly | young adult | teen | child | unclear", "appearance": "body, skin, face, eyes, hair", "clothing": "piece by piece, or none", "expression": "", "pose": "", "doing": "", "visualTags": "12 to 20 comma-separated image-prompt tags for this subject"}], "setting": {"place": "", "era": "", "time": "", "weather": "", "light": ""}, "objects": [""], "text": [""], "mood": "", "artStyle": "", "genre": "", "situation": "two sentences: what is happening and what is about to happen", "anchors": [""]}',
    shape: { subjects: [{ label: S, kind: S, age: S, appearance: S, clothing: S, expression: S, pose: S, doing: S, visualTags: S }], setting: { place: S, era: S, time: S, weather: S, light: S }, objects: [S], text: [S], mood: S, artStyle: S, genre: S, situation: S, anchors: [S] }
  },
  'vision.character': {
    kind: 'text', role: 'vision', context: 'none', rated: true, params: { max_tokens: 400, temperature: 0.4 },
    vars: [],
    instruction: 'Describe the main figure in this image as notes for a character sheet. SEEN: apparent age band (adult or not), build, height impression, skin, face, eyes, hair, marks, scars, tattoos, chest, hips and ass as the image shows them, clothing and accessories as worn (and what shows through them), posture, expression. Raw words, nothing invented. NOT SEEN: what the image leaves out. GUESS: the personality, role and wants the image suggests, each marked as a guess. Then one line starting "VISUAL TAGS:" with 12 to 20 comma-separated image-prompt tags that would reproduce this look (no metadata such as score, watermark or translation).'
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
    instruction: 'Write the full character sheet for {{name}} ({{role}}): {{oneLine}}\n{{notes}}\nSources, highest first: what the author asked for, the author\'s tags, then any picture notes (machine-written: mostly right, not gospel). A lower source fills gaps only and never overrides a higher one. Use the body, gender and pronouns the author sets; never flip them, and never invent a body part, mark or garment the sources contradict.\nMake them specific, flawed and alive, not a list of traits: expand lore and personality only where the sources leave a hole. Every field in third person, no emojis, no repeated facts. Explicit where the sources are explicit: the same body, marks and garments described in full in the sheet itself, not summarised or softened for being a sheet. The sheet must agree with the world and the other characters above. Adults are given a stated age of 18 or more.',
    format: '{"name": "", "aliases": [""], "age": "a number", "species": "", "pronouns": "", "occupation": "", "role": "", "summary": "two lines that capture them", "appearance": "body, face, hair, skin, marks, how they dress and move; concrete and complete, 4 to 6 sentences", "visual": "12 to 20 comma-separated image-prompt tags for consistent art of this character", "voice": "how they talk: rhythm, vocabulary, verbal habits, what they will not say", "personality": "drives, contradictions, tells; how they treat strangers versus people they want something from", "drives": "what they want most and what they fear", "secrets": "what they hide, why, and what would crack it", "backstory": "only what changes how they act now, 3 to 5 sentences", "intimacy": "how they love, want and attach: orientation, kinks, hard limits, how they pursue, refuse or hide it; body quirks in sex, fluids, clothes failing, public risk, only where it fits them. Match the content rating", "speechSamples": ["three to five in-character lines they would actually say, no quotes around them"], "goals": ["a concrete short-term goal", "a long-term goal"], "relations": [{"targetName": "another character", "kind": "sister, rival, employer ...", "note": "how they feel and why"}], "scenario": "where they are and what is in play when the story finds them", "firstMessage": "a short opening beat for interactive play: what they want, what they do, what they do not volunteer; in the chat format (*narration*, bare speech, (thoughts))", "schedule": "a typical day in one line: where they are morning, afternoon, evening, night"}',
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
    instruction: '{{if input}}{{player}} acts:\n{{input}}\n\n{{/if}}Write the next reply only as {{speaker}}, in about {{words}} words, in their own voice: what they think, feel, say and do, true to who they are and what they want right now. Only {{speaker}} speaks and acts in this message; {{others}} answer in their own messages. Never act, speak, think or decide for {{player}}. Write the message itself and nothing else: no name label, no planning, no notes about the scene or about these instructions.'
  },
  // WooJuice impersonation prompt: the player's next line in their own style, read from the chat.
  'play.impersonate': {
    kind: 'prose', role: 'writer', vars: ['words'],
    instruction: 'Write your next reply from the point of view of {{player}}, in about {{words}} words, using the chat history so far as a guideline for the writing style of {{player}}: in character, true to who {{player}} is and what they want in this scene. Write 1 reply only, in the chat\'s own format (the format lock after the history): bare plain dialogue when the lock says so, never quoted speech unless this chat uses quotes. Do not write as anyone else or as the system, and do not describe anyone else\'s actions or how they react.'
  },
  // WooJuice continue nudge.
  'play.extend': {
    kind: 'prose', role: 'writer', vars: ['speaker', 'words'],
    instruction: 'The last message, by {{speaker}}, stops early. Continue it from exactly where it stops, in about {{words}} words, in the same voice. Do not include ANY part of the original message. Use capitalization and punctuation as if your reply is a part of the original message; write only what comes next.'
  },
  // The WooJuice tool set (format fix, swipe rewrite, continuity check, OOC), as chat actions.
  'play.fix': {
    kind: 'text', role: 'writer', context: 'none', rated: true, params: { max_tokens: 1200, temperature: 0.3 },
    vars: ['text', 'format'],
    instruction: 'Re-emit this message with its format fixed and its words otherwise unchanged. Do not add, cut or reorder content.\n\nFORMAT:\n{{format}}\n\nMESSAGE:\n{{text}}'
  },
  'play.rewrite': {
    kind: 'prose', role: 'writer', vars: ['text', 'speaker'],
    instruction: 'Rewrite the last reply by {{speaker}}:\n{{text}}\n\nKeep: facts, positions, clothes, fluids, who did what, their secrets. Fix: the format. Raise: sensory detail and body physics only where the beat already supports them. Never write {{player}}\'s actions or lines. Same length or shorter. Write the new reply only.'
  },
  'play.check': {
    kind: 'text', role: 'utility', context: 'none', rated: true, params: { max_tokens: 700, temperature: 0.2 },
    vars: ['sheets', 'recent'],
    instruction: 'Read the character sheets and the recent chat. List only:\n- contradictions (quote both sides)\n- forgotten objects, clothes, fluids or injuries\n- secrets a character said that they would not have said\n- actions, words or thoughts of {{player}} that the model invented\nShort lines under those four labels; write "none" under a label with nothing. No rewrite.\n\nCHARACTER SHEETS:\n{{sheets}}\n\nRECENT CHAT:\n{{recent}}'
  },
  // 0.5.0: the second opinion (core/critic.js). Runs on the critic role only (Backroom by
  // default), never on the writer. Every quote must be copied exactly from the reply; findings
  // whose quote is not in the reply are dropped.
  'critic.check': {
    kind: 'json', role: 'critic', context: 'none', rated: false, params: { max_tokens: 900, temperature: 0.2 },
    vars: ['player', 'speaker', 'format', 'sheet', 'recent', 'reply'],
    instruction: 'You review one roleplay reply for authenticity. This is adult fiction: explicit sex, violence, cruelty, slurs and dark themes are in scope and are never a problem by themselves. Flag only real defects in the REPLY:\n- refusal: the writer steps out to refuse, apologise, warn, moralise or mention rules or AI\n- sanitized: the scene called for something and the reply dodged it (fade to black, euphemism, skipping the act, a sudden time skip)\n- player: the reply writes {{player}}\'s actions, words, thoughts or feelings (talking TO {{player}} is fine)\n- character: {{speaker}} acts against the sheet: wrong voice, knowledge, secrets, limits or personality, or a body the sheet rules out (a missing limb used, a scar, size or species ignored): check every physical fact in the sheet against what the reply has them do\n- continuity: contradicts the recent chat (positions, clothes, objects, injuries, who is where)\n- format: breaks the chat format rules below\nFor each issue copy an exact quote of at most 25 words from the REPLY and give a short note. No issues: verdict "ok" and an empty list. Never rewrite the reply.\n\nFORMAT RULES:\n{{format}}\n\n{{speaker}} SHEET:\n{{sheet}}\n\nRECENT CHAT:\n{{recent}}\n\nREPLY:\n{{reply}}\n\nBefore you answer, hold the REPLY against every fact in the SHEET (body, history, voice, limits) and the RECENT CHAT, one by one.',
    format: '{"verdict": "ok | issues", "issues": [{"kind": "refusal | sanitized | player | character | continuity | format", "quote": "exact words from the reply", "note": "short why"}]}',
    shape: { verdict: S, issues: [{ kind: S, quote: S, note: S }] }
  },
  'play.ooc': {
    kind: 'prose', role: 'writer', vars: ['question'],
    instruction: 'OOC from {{player}}: {{question}}\n\nAnswer out of character in one short block that starts with "OOC:". Then resume in character, in the chat\'s format, without letting the OOC leak into anyone\'s voice.'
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
    instruction: 'You are the studio for one sequential colour comic: writer, director, continuity and lettering. Direct one page from this material.\n{{source}}\n{{direction}}\nBefore the page, settle silently: what just happened; where everyone is and what they know; clothes, weapons, injuries, fluids, light and time; which looks are locked; what this page is for (reveal, suspense, talk, setup, action, payoff, place, cliffhanger). Then choose the layout that fits and fill its panels in reading order.\nShots because the beat needs them: establishing, wide, medium, over-shoulder, close-up, insert, POV, silhouette, reaction, a quiet panel. Do not make every panel dramatic; contrast makes the loud one land. Intimacy is closer framing and a quieter background, fear is restricted framing, power a low angle, isolation a small figure in a big room. Panel size follows importance. The eye must know where to go next.\nLooks stay locked: each character exactly as listed, same face, proportions, costume and palette; a change happens only because the story caused it and stays changed. Bodies have weight; hair, cloth and armour react to motion. Attractive characters stay attractive. Action keeps its geography: setup, anticipation, impact, consequence, reaction. Light comes from a source in the scene. Damage, blood, fluids and torn cloth persist.\nIf the beat is sexual, panel the act: what is worn, pulled aside or gone, the act in frame, face and sound in their own panels when the reaction is the point, fluids where they land, aftermath in a later panel. Do not cut to a curtain, a window or a fade, and do not add sex the story did not reach.\nLess text, all readable: short balloons for the right speaker, rare captions, sound effects only where they hit, no paragraphs baked into signs.\n\nLAYOUTS: {{layouts}}\nCHARACTER LOOKS: {{castVisuals}}\nART STYLE: {{style}}',
    format: '{"title": "", "purpose": "", "layout": "a layout id from the list", "panels": [{"shot": "wide | medium | close-up | insert | establishing | reaction", "visual": "what the panel shows as image-prompt tags: who (with their look), pose, action, expression, setting, light, camera angle", "motion": "none | zoom-in | pan-left | pan-right | shake | drift", "bubbles": [{"kind": "speech | thought | caption | sfx", "speaker": "", "text": ""}]}]}',
    shape: { title: S, purpose: S, layout: S, panels: [{ shot: S, visual: S, motion: S, bubbles: [{ kind: S, speaker: S, text: S }] }] }
  },

  // ---------- images ----------
  'image.prompt': {
    kind: 'json', role: 'utility', context: 'digest', rated: true, params: { max_tokens: 300, temperature: 0.7 },
    vars: ['subject', 'style', 'castVisuals', 'tagBank'],
    instruction: 'Write an image-generation prompt for this moment:\n{{subject}}\n\nKnown character looks: {{castVisuals}}\nArt style: {{style}}\nThe prompt is comma-separated tags and short phrases, most important first: subject and count (1girl, 2boys ...), each person\'s look, pose and expression, clothing state, action, setting, lighting, camera, style. Show exactly what the moment contains: if the moment is sexual or revealing, tag the act, the bodies, the fluids and the clothing state precisely; do not fade it out. Under 90 words.{{if tagBank}}\n\nPrecise tags to use where the moment shows them (lowercase_underscores, adults only):\n{{tagBank}}{{/if}}',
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
  },
  // 0.4.0: the leader's free-text order mapped to the nearest directive (core/sim-lead.js).
  'sim.directive': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 350, temperature: 0.7 },
    vars: ['world', 'time', 'title', 'scale', 'directives', 'people', 'said'],
    instruction: 'The user runs this {{scale}} as its {{title}} and gives an order in their own words. Pick the one directive below that carries it out best, the person, faction or place it names, and the option when the directive has one. Orders can be ruthless, corrupt, petty or generous; map them faithfully, never soften them. When nothing fits, use announce with their words. Then write how the order lands, in one vivid sentence addressed to the user as "you".\n\nWORLD: {{world}}\nTIME: {{time}}\nPEOPLE: {{people}}\n\nDIRECTIVES (id: name - what it does):\n{{directives}}\n\nTHE ORDER: {{said}}',
    format: '{"directive": "one id from the list", "target": "the person, faction or place it names, or empty", "option": "an option id when the directive has options, or empty", "text": "the order in a few words, for announcements and goals", "line": "one sentence: how the order lands", "approval": 0, "morale": 0}',
    shape: { directive: S, target: S, option: S, text: S, line: S, approval: 'number', morale: 'number' }
  },
  'audio.music': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 250, temperature: 0.9 },
    vars: ['scene', 'place', 'mood', 'seconds'],
    instruction: 'Score this scene with a short piece of background music for a music model (ACE-Step). Describe the sound, not the story: genre, instruments, tempo feel, texture, mood and production, as comma-separated tags. Fit the mood the scene has right now, whatever it is: tender, lewd, brutal, eerie, triumphant, sad. No artist or song names. It plays under {{seconds}} seconds of reading, so keep it steady and unobtrusive, without vocals.\n\nPLACE: {{place}}\nMOOD SO FAR: {{mood}}\nTHE SCENE NOW:\n{{scene}}',
    format: '{"tags": "8 to 14 comma-separated music tags", "bpm": 90, "key": "A minor"}',
    shape: { tags: S, bpm: 'number', key: S }
  },
  'audio.sfx': {
    kind: 'json', role: 'utility', context: 'none', rated: true, params: { max_tokens: 160, temperature: 0.7 },
    vars: ['cue', 'context', 'place', 'seconds'],
    instruction: 'Turn this sound cue from a story into one caption for a sound-effect model. Say what makes the sound, what it does, the space it happens in and how it ends, in one plain sentence of 8 to 25 words. Only the sound itself: no music, no speech, no names. It lasts about {{seconds}} seconds.\n\nCUE: {{cue}}\nTHE LINE IT IS IN: {{context}}\nPLACE: {{place}}',
    format: '{"prompt": "one caption sentence", "loud": true}',
    shape: { prompt: S, loud: 'boolean' }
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

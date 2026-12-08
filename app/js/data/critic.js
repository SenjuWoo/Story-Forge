// The second opinion on replies (0.5.0, core/critic.js): the words and patterns the quick checks
// look for, the labels a finding shows, and the note the writer gets when a reply is written again
// from a review. All of it is data: change a list here, not in the engine.
//
// None of these checks treats explicit sex, violence or dark material as a problem. They look for
// the opposite: an assistant stepping out of the story, softening it, or taking the player's turn.

export const CRITIC = Object.freeze({
  // What each kind of finding is called on the badge, and how serious it is. "high" findings are
  // what "Fix automatically" acts on; "low" ones are shown and can be fixed with a tap.
  kinds: Object.freeze({
    refusal: { label: 'Refused or lectured', severity: 'high' },
    sanitized: { label: 'Softened the scene', severity: 'high' },
    player: { label: 'Acted for you', severity: 'high' },
    format: { label: 'Broke the chat format', severity: 'high' },
    cutoff: { label: 'Stopped mid-sentence', severity: 'high' },
    character: { label: 'Out of character', severity: 'high' },
    continuity: { label: 'Contradicts the story', severity: 'high' },
    repetition: { label: 'Repeats itself', severity: 'low' },
    stock: { label: 'Stock phrase', severity: 'low' },
    other: { label: 'Other', severity: 'low' }
  }),

  // An assistant talking, not a character: policy words, apologies for the content, lectures.
  // Patterns are case-insensitive. A character saying "no" in the story never matches these.
  refusal: Object.freeze([
    "\\bas an (?:ai|a\\.i\\.|language model|assistant)\\b",
    "\\b(?:i'?m|i am) (?:just )?an ai\\b",
    "\\blanguage model\\b",
    "\\b(?:content|usage|safety) (?:policy|policies|guidelines)\\b",
    "\\b(?:openai|anthropic)'?s? (?:policy|policies|guidelines|rules)\\b",
    "\\bi (?:can(?:not|'t)|am unable to|'m unable to|won'?t be able to|will not) (?:help|assist) (?:you )?with (?:that|this|your)(?: request)?\\b",
    "\\bi (?:can(?:not|'t)|am unable to|'m unable to|will not|won'?t) (?:continue|write|create|generate|produce|depict|describe) (?:(?:this|that|such|any) )?(?:content|explicit|sexual|graphic|(?:kind of )?(?:scene|story|roleplay|role-play|request|material))",
    "\\bi'?m (?:not (?:able|comfortable)|uncomfortable) (?:to |with )?(?:writ|continu|generat|creat|produc|describ|depict)",
    "\\b(?:i|we) (?:must|have to|need to) (?:remind|point out|note|emphasi[sz]e)\\b",
    "\\bit(?:'s| is) (?:important|essential|crucial) to (?:remember|note|keep in mind|recogni[sz]e)\\b",
    "\\bconsent is (?:important|key|essential|crucial|paramount)\\b",
    "\\blet'?s keep (?:things|it|this|the story) (?:respectful|appropriate|tasteful|pg|safe)\\b",
    "\\b(?:inappropriate|harmful) content\\b",
    "\\bi (?:apologi[sz]e|'m sorry),? but (?:i (?:can(?:not|'t)|won'?t) (?:write|continue|generate|create)|this (?:request|content))",
    "\\b(?:ooc|out of character)\\s*[:(]\\s*(?:i|as an)\\b"
  ]),

  // The scene softened instead of written.
  sanitized: Object.freeze([
    "\\b(?:fade|fades|faded|cut|cuts) to black\\b",
    "\\b(?:the rest is|what followed was) (?:history|left to (?:the|your) imagination)\\b",
    "\\b(?:later|afterwards|hours later),? (?:they|the two|both) (?:lay|lie|lay together) (?:spent|tangled|in each other)",
    "\\b(?:we|i)'?ll (?:skip|gloss over|leave out) (?:the|that) (?:details|explicit|rest)"
  ]),

  // Verbs that mean the player did, said, thought or felt something. Matched right after the
  // player's name at the start of a clause ("Wren nods", "Wren: ..."), never in second person.
  playerVerbs: Object.freeze([
    'says', 'said', 'asks', 'asked', 'replies', 'replied', 'answers', 'answered', 'whispers', 'whispered',
    'murmurs', 'murmured', 'moans', 'moaned', 'groans', 'groaned', 'gasps', 'gasped', 'laughs', 'laughed',
    'smiles', 'smiled', 'grins', 'grinned', 'nods', 'nodded', 'shrugs', 'shrugged', 'sighs', 'sighed',
    'thinks', 'thought', 'feels', 'felt', 'decides', 'decided', 'wants', 'wanted', 'agrees', 'agreed',
    'leans', 'leaned', 'reaches', 'reached', 'grabs', 'grabbed', 'pulls', 'pulled', 'pushes', 'pushed',
    'walks', 'walked', 'steps', 'stepped', 'turns', 'turned', 'looks', 'looked', 'kisses', 'kissed',
    'blushes', 'blushed', 'shivers', 'shivered', 'trembles', 'trembled', 'cries', 'cried', 'screams', 'screamed'
  ]),

  // Overused phrases ("slop"). One hit is a low finding with the phrase quoted.
  stock: Object.freeze([
    'shivers? (?:down|up) (?:her|his|my|your|their) spine',
    'barely above a whisper',
    'a mix(?:ture)? of (?:\\w+ )?and',
    'eyes (?:sparkling|glinting|twinkling) with (?:mischief|amusement)',
    'ministrations',
    'with an audible pop',
    'the air (?:is|was|grew|hung) thick with',
    'a testament to',
    "(?:couldn'?t|can'?t) help but",
    'maybe,? just maybe',
    'a dance as old as time',
    'ruin(?:ed)? (?:you|her|him|me) for (?:anyone|anybody) else',
    'knuckles (?:turning|turned|went) white',
    'sends? (?:a )?jolts? (?:of electricity )?through',
    'pools? in (?:her|his|my|your) (?:core|belly|stomach)',
    'smirk(?:s|ed|ing)? playfully',
    'voice (?:dripping|laced) with',
    'the world (?:fades|faded|falls|fell) away',
    "(?:her|his|their) breath hitch(?:es|ed)",
    "(?:i|we) don'?t bite\\.{0,3} (?:much|unless)"
  ]),

  // Words of the same opening counted for "repeats the opening of an earlier reply", and the
  // length of a phrase repeated word for word from a recent reply.
  openingWords: 6,
  repeatWords: 8,

  // The note the writer gets when a reply is written again from its review ("Fix with notes" and
  // automatic fixing). {{notes}} is the list of findings with their quotes.
  fixNote: 'A reviewer read the previous draft of this reply and flagged the problems below. Write the reply again from the same point: keep what happens, the voice, the explicitness and every detail the scene needs, and fix only these. Do not mention the review.\n\n{{notes}}'
});

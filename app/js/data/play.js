// Chat and group chat (SPEC 6.20): who speaks next, the note for a chat, the live-chat switches,
// quick replies, the expression cues and the slash command list. Plain data: code imports it and
// never copies it; every text here is the user's to change.

// Who speaks next in a chat with several members. The SillyTavern name is in the hint.
export const TURN_ORDERS = [
  { id: 'natural', label: 'Natural', hint: 'Whoever you address or name answers; otherwise each one by how talkative they are, never the same one twice in a row (natural order).' },
  { id: 'list', label: 'In turn', hint: 'Everyone answers, one after another, in the order of the list (list order).' },
  { id: 'random', label: 'Random', hint: 'One of them answers, picked at random (pooled order).' },
  { id: 'manual', label: 'I choose', hint: 'Nobody answers until you tap a face (manual).' },
  { id: 'director', label: 'Director', hint: 'A quick model call picks who speaks next, or lets the scene wait for you. Falls back to Natural.' }
];

// Group settings of a chat (session.group, stored sparse: missing keys take these).
// talk: { charId: 0-100 } talkativeness; muted: [charId]; sheets: 'all' = everyone's sheet joined
// in, 'speaker' = only the speaker's; narrator: the narrator answers as a member too.
export const GROUP_DEFAULTS = {
  order: 'natural', selfReply: false, autoPlay: false, autoDelay: 4, autoCap: 3, sheets: 'all', narrator: false,
  talk: {}, muted: [], greeting: ''
};

// Talkativeness when neither the chat nor the card says (SillyTavern's default is 0.5).
export const DEFAULT_TALKATIVENESS = 50;

// A note for this chat (author's note) and a character's own note (session.note,
// project.play.charNotes[charId]). position: 'instructions' (with the instructions) | 'depth'
// (near the end, `depth` messages from it); interval: every N player turns (0 = never, only the
// {{authorsNote}} macro); role: who says it, 'system' | 'user' (the player) | 'assistant' (the character).
export const NOTE_DEFAULTS = { text: '', position: 'depth', depth: 4, interval: 1, role: 'system' };

// What makes the chat feel alive (session.live, stored sparse).
// layout: 'messages' | 'stage'; autoIllustrate: 'off' | 'every' | 'scene'.
export const LIVE_DEFAULTS = {
  layout: 'messages', followPlace: true, autoIllustrate: 'scene', illustrateEvery: 5, readAloud: false, askExpression: false
};

// Quick replies: the buttons above the input. label and text may hold macros ({{char}}, {{user}},
// {{random::a::b}}...). send: true sends at once, false puts the text in the box. mode: do | say |
// story (how the text is sent). A text starting with "/" runs that command.
export const QUICK_REPLIES = {
  chat: [
    { id: 'qr_continue', label: 'Continue', text: '/continue', send: true },
    { id: 'qr_room', label: 'Describe the room', text: 'I look around and take in the room: the light, the sounds, the smell, everything within reach.', send: true, mode: 'do' },
    { id: 'qr_thinking', label: 'What is {{char}} thinking?', text: 'I study {{char}} closely. What is going on behind those eyes right now, the thing left unsaid?', send: true, mode: 'do' },
    { id: 'qr_closer', label: 'Move closer', text: 'I close the distance to {{char}}, slowly, watching for the reaction.', send: true, mode: 'do' },
    { id: 'qr_hour', label: 'Skip an hour', text: 'An hour passes.', send: true, mode: 'story' },
    { id: 'qr_meanwhile', label: 'Meanwhile...', text: 'Meanwhile, ', send: false, mode: 'story' }
  ],
  adventure: [
    { id: 'qr_continue', label: 'Continue', text: '/continue', send: true },
    { id: 'qr_look', label: 'Look around', text: 'I stop and look around carefully: who is here, what is here, what stands out.', send: true, mode: 'do' },
    { id: 'qr_search', label: 'Search the place', text: 'I search the place thoroughly for anything hidden, useful or out of place.', send: true, mode: 'do' },
    { id: 'qr_listen', label: 'Listen', text: 'I keep still and listen.', send: true, mode: 'do' },
    { id: 'qr_hour', label: 'Skip an hour', text: 'An hour passes.', send: true, mode: 'story' },
    { id: 'qr_meanwhile', label: 'Meanwhile...', text: 'Meanwhile, elsewhere, ', send: false, mode: 'story' }
  ]
};

// Expression from a reply, by rule: each built-in expression id scores its words (whole words, any
// case), its emoji and its punctuation; the highest score wins, none means neutral. Words weigh
// 2, emoji 3, each matching punctuation mark 1. The last third of the reply counts double (the
// face at the end of the message is the one shown).
export const EXPRESSION_CUES = {
  happy: {
    words: ['smile', 'smiles', 'smiled', 'smiling', 'grin', 'grins', 'grinned', 'grinning', 'laugh', 'laughs', 'laughed', 'laughing', 'giggle', 'giggles', 'giggled', 'beam', 'beams', 'beamed', 'delighted', 'happy', 'glad', 'cheerful', 'joy', 'chuckle', 'chuckles', 'chuckled', 'warmly'],
    emoji: ['😊', '😄', '😁', '🙂', '😂', '🥰', '😃', ':)', ':D'], punct: []
  },
  sad: {
    words: ['sad', 'sadly', 'tears', 'tear', 'cry', 'cries', 'cried', 'crying', 'sob', 'sobs', 'sobbed', 'weep', 'wept', 'sigh', 'sighs', 'sighed', 'mournful', 'grief', 'lonely', 'miserable', 'heartbroken', 'sorrow', 'downcast'],
    emoji: ['😢', '😭', '😞', '😔', '☹️', ':('], punct: ['...', '…']
  },
  angry: {
    words: ['angry', 'anger', 'furious', 'rage', 'snarl', 'snarls', 'snarled', 'glare', 'glares', 'glared', 'scowl', 'scowls', 'scowled', 'shout', 'shouts', 'shouted', 'yell', 'yells', 'yelled', 'growl', 'growls', 'growled', 'hiss', 'hissed', 'slam', 'slams', 'slammed', 'damn', 'fuck', 'bastard'],
    emoji: ['😠', '😡', '🤬', '💢'], punct: ['!']
  },
  surprised: {
    words: ['gasp', 'gasps', 'gasped', 'surprised', 'shocked', 'startled', 'stunned', 'what', 'wait', 'really', 'blinks', 'blinked', 'wide-eyed', 'oh'],
    emoji: ['😮', '😲', '😯', '😳', '🤯'], punct: ['?!', '!?']
  },
  flustered: {
    words: ['blush', 'blushes', 'blushed', 'blushing', 'flustered', 'embarrassed', 'stammer', 'stammers', 'stammered', 'stutter', 'stutters', 'stuttered', 'shy', 'shyly', 'fidget', 'fidgets', 'fidgeted', 'averts', 'flushed'],
    emoji: ['😳', '☺️', '🙈'], punct: []
  },
  smug: {
    words: ['smirk', 'smirks', 'smirked', 'smirking', 'smug', 'smugly', 'tease', 'teases', 'teased', 'teasing', 'wink', 'winks', 'winked', 'raises an eyebrow', 'cocky', 'confident'],
    emoji: ['😏', '😉', '😼'], punct: []
  },
  afraid: {
    words: ['afraid', 'fear', 'scared', 'terrified', 'tremble', 'trembles', 'trembled', 'trembling', 'shiver', 'shivers', 'shivered', 'panic', 'panics', 'panicked', 'flinch', 'flinches', 'flinched', 'whimper', 'whimpers', 'whimpered', 'nervous', 'nervously'],
    emoji: ['😨', '😰', '😱', '😧'], punct: []
  },
  heated: {
    words: ['moan', 'moans', 'moaned', 'moaning', 'pant', 'pants', 'panted', 'panting', 'gasping', 'breathless', 'aroused', 'desire', 'lust', 'kiss', 'kisses', 'kissed', 'kissing', 'lips', 'naked', 'heat', 'hungry', 'shudder', 'shudders', 'shuddered', 'ahhn', 'mmm', 'nngh'],
    emoji: ['🥵', '😍', '💋', '🔥'], punct: ['~']
  },
  tired: {
    words: ['tired', 'yawn', 'yawns', 'yawned', 'exhausted', 'sleepy', 'weary', 'wearily', 'drowsy', 'slumps', 'slumped', 'rubs her eyes', 'rubs his eyes'],
    emoji: ['😴', '🥱', '😪'], punct: []
  }
};

// Slash commands typed in the input (handlers in core/play-commands.js). args is the hint shown in
// the autocomplete list.
export const SLASH_COMMANDS = [
  { name: 'continue', args: '', help: 'The scene goes on without you.' },
  { name: 'regenerate', args: '', help: 'Write the last reply again (adds a version).' },
  { name: 'swipe', args: '[next | prev]', help: 'Show the next or previous version of the last reply.' },
  { name: 'fix', args: '', help: 'Fix the last reply\'s format, words unchanged (adds a version).' },
  { name: 'rewrite', args: '', help: 'Rewrite the last reply: same facts, format fixed, richer senses (adds a version).' },
  { name: 'check', args: '', help: 'Check the chat against the sheets: contradictions, forgotten things, invented player actions.' },
  { name: 'ooc', args: '<question>', help: 'Ask out of character; the answer comes back, then the scene resumes.' },
  { name: 'call', args: '[on | off]', help: 'Voice call: replies are spoken words only (WooJuice speech).' },
  { name: 'as', args: '<name> <text>', help: 'Say something as one of the members.' },
  { name: 'sys', args: '<text>', help: 'Add narration as written.' },
  { name: 'note', args: '<text>', help: 'Set the note for this chat (empty clears it).' },
  { name: 'hide', args: '[n]', help: 'Hide the last message (or the last n) from the model; it stays on screen.' },
  { name: 'unhide', args: '[n | all]', help: 'Show the last hidden message (the last n, or all) to the model again.' },
  { name: 'del', args: '[n]', help: 'Delete the last message (or the last n). Branch first if you may want it back.' },
  { name: 'addswipe', args: '<text>', help: 'Add your own version to the last reply and show it.' },
  { name: 'delswipe', args: '', help: 'Delete the version of the last reply that is showing (one is always kept).' },
  { name: 'impersonate', args: '', help: 'Write your next line for you, in your voice, into the box (same as Write for me).' },
  { name: 'sendas', args: '<name> <text>', help: 'Same as /as: say something as one of the members.' },
  { name: 'comment', args: '<text>', help: 'A note on screen only; the model never sees it.' },
  { name: 'renamechat', args: '<title>', help: 'Rename this chat.' },
  { name: 'tokens', args: '', help: 'Roughly how many tokens this chat holds (what the model would get before trimming).' },
  { name: 'branch', args: '', help: 'Start a new chat from here; this one stays as it is.' },
  { name: 'checkpoint', args: '<name>', help: 'Name this point so you can come back to it.' },
  { name: 'persona', args: '<name>', help: 'Be someone else in this chat: a saved persona or a codex character.' },
  { name: 'member', args: 'add | remove | mute | unmute <name>', help: 'Change who is in the chat.' },
  { name: 'go', args: '<place>', help: 'Move the scene to a place.' },
  { name: 'time', args: '<hh:mm | +2h | +30m>', help: 'Set the time of day or move it forward.' },
  { name: 'roll', args: '<dice, e.g. 2d6+1>', help: 'Roll dice; the result goes into the chat.' },
  { name: 'imagine', args: '<what>', help: 'Paint a picture of this moment or of what you describe.' },
  { name: 'outfit', args: '<name> <outfit>', help: 'Change what someone wears in this chat.' },
  { name: 'setvar', args: '<name> <value>', help: 'Set a chat variable ({{getvar::name}} reads it).' },
  { name: 'getvar', args: '<name>', help: 'Show a chat variable.' },
  { name: 'help', args: '', help: 'List the commands.' }
];

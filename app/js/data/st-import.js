// SillyTavern import data (core/st-import.js): field maps and the plain words of the report. Plain
// data, no logic.

export const ST_IMPORT = Object.freeze({
  // SillyTavern text-completion sampler keys -> Story Forge sampler params.
  textgenSampler: Object.freeze({
    temp: 'temperature', temperature: 'temperature', top_p: 'top_p', top_k: 'top_k', min_p: 'min_p',
    rep_pen: 'repetition_penalty', repetition_penalty: 'repetition_penalty', freq_pen: 'frequency_penalty',
    presence_pen: 'presence_penalty', genamt: 'max_tokens'
  }),
  // A group's activation_strategy -> the chat's turn order (core/play-group.js TURN_ORDERS).
  groupOrder: Object.freeze({ 0: 'natural', 1: 'list', 2: 'manual', 3: 'random' }),
  // What each kind is called in the import sheet.
  kinds: Object.freeze({
    characters: 'Characters', worlds: 'Lorebooks (world info)', personas: 'Personas (you)', groups: 'Groups',
    chats: 'Chats', 'group chats': 'Group chats', 'OpenAI Settings': 'Chat presets (prompt and sampler)',
    'TextGen Settings': 'Sampler presets (randomness settings)', backgrounds: 'Backgrounds'
  }),
  // Kinds that are listed by the scan but have no Story Forge counterpart, with the reason shown.
  notNeeded: Object.freeze({
    instruct: 'Story Forge builds the chat format for each model itself.',
    context: 'Story Forge builds the prompt layout itself (Presets > prompt stacks).',
    sysprompt: 'Story Forge writes its own system prompt; paste yours into a prompt stack in Presets if you want it.',
    QuickReplies: 'Story Forge has its own quick actions in Play.'
  }),
  // A persona becomes a codex character with this tag (and isPlayer set).
  personaTag: 'persona',
  // Ledger document of what came in from SillyTavern (store collection 'settings').
  ledgerId: 'sillytavern-imports'
});

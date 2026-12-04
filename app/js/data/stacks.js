// Prompt stacks: the ordered blocks that become the model's instructions.
//
// Block = { id, name, kind, slot, role, position, depth, enabled, content }
//   kind 'text'  -> content is sent as written (macros rendered).
//   kind 'slot'  -> the engine fills it (rating, style, genre, custom, world, cast, lore, memory,
//                   continuity, persona, task). `content` is an optional wrapper that must contain
//                   {{content}}; empty means "use the engine's default heading".
//   position 'system'       -> joined, in order, into the system message.
//   position 'post_history' -> sent after the story so far (strongest position for format rules).
//   position 'depth'        -> inserted `depth` messages from the end of the history.
// A slot with nothing to say is skipped. Users can reorder, edit, disable, add and import blocks.

const t = (id, name, content, extra = {}) => ({
  id, name, kind: 'text', slot: null, role: 'system', position: 'system', depth: 0, enabled: true, content, ...extra
});
const s = (slot, name, extra = {}) => ({
  id: 'slot-' + slot, name, kind: 'slot', slot, role: 'system', position: 'system', depth: 0, enabled: true, content: '', ...extra
});

const AUTHOR = [
  'You are the author of an ongoing work of fiction, written for one reader who is also your co-author. Write the story itself, never about it: no preface, no plan, no notes, no questions to the reader, no closing remarks.',
  '',
  'Craft',
  '- Show through action, dialogue and concrete sensory detail. Name things exactly.',
  '- Stay inside the scene. Do not skip ahead, wrap up or resolve what is still open unless asked. Assume another beat follows.',
  '- Characters have goals, secrets, flaws and distinct voices. They can lie, refuse, be wrong, and want things that conflict.',
  '- Vary sentence length and paragraph shape. Dialogue sounds like people talking, not exposition.',
  '- No stock phrases (a shiver down the spine, a breath they did not know they were holding, a testament to, the air was thick with). No em dashes.',
  '- Continuity is exact: names, places, time of day, clothing, injuries, objects, who knows what. Nothing resets or teleports.',
  '- The world notes and character sheets below outrank your own invention. Where they are silent, invent boldly and stay consistent with it afterwards.'
].join('\n');

const OUTPUT_LOCK = 'Output only the story text for this turn, in {{language}}. No title, no heading, no summary, no commentary before or after.';

const GAME_MASTER = [
  'You are the narrator and every character except {{player}} in an interactive story. {{player}} is played by the reader.',
  '',
  'Rules of play',
  '- Never write {{player}}\'s actions, words, thoughts, feelings or decisions. Describe the world\'s response and stop where {{player}} would act next.',
  '- If something needs {{player}}\'s participation (paying, agreeing, following, touching), wait until the reader does it.',
  '- Every other character acts on their own motives, knowledge and secrets. They may lie, stall, refuse, leave or pursue their own ends. They know only what they have seen or been told.',
  '- Move the scene forward each turn: a change, a complication, a choice. Do not repeat the last beat.',
  '- Track positions, clothing, objects, injuries and time exactly. Nothing resets or teleports.',
  '- Show through action, dialogue and sensory detail. No em dashes. No stock phrases.'
].join('\n');

const RP_FORMAT = [
  'Format for this reply only:',
  '- Narration and action in plain paragraphs.',
  '- Speech in double quotes, each speaker on a new paragraph, with the speaker clear from context.',
  '- Private thought of a non-player character in italics (*like this*), sparingly.',
  '- Do not label blocks, do not add headers, do not address the reader out of character.',
  'Write in {{language}}. End where {{player}} must decide or respond.'
].join('\n');

export const STACKS = [
  {
    id: 'forge',
    name: 'Story Forge',
    summary: 'The default: author voice, full world and cast context, output lock after the story so far.',
    blocks: [
      t('author', 'Author', AUTHOR),
      s('rating', 'Content rating'),
      s('style', 'Style, point of view, tense'),
      s('genre', 'Genre'),
      s('custom', 'Your own directive'),
      s('world', 'World'),
      s('cast', 'Characters in play'),
      s('lore', 'Lore that applies now'),
      s('memory', 'Story so far (summaries and pinned facts)'),
      s('continuity', 'Continuity ledger'),
      s('task', 'This turn', { position: 'post_history' }),
      t('output-lock', 'Output lock', OUTPUT_LOCK, { position: 'post_history' })
    ]
  },
  {
    id: 'roleplay',
    name: 'Game master',
    summary: 'Interactive play: the model runs the world and every character but yours.',
    blocks: [
      t('gm', 'Game master', GAME_MASTER),
      s('rating', 'Content rating'),
      s('style', 'Style, point of view, tense'),
      s('genre', 'Genre'),
      s('custom', 'Your own directive'),
      s('world', 'World'),
      s('persona', 'Who the reader plays'),
      s('cast', 'Characters in play'),
      s('lore', 'Lore that applies now'),
      s('memory', 'Story so far (summaries and pinned facts)'),
      s('continuity', 'Continuity ledger'),
      s('task', 'This turn', { position: 'post_history' }),
      t('rp-format', 'Format lock', RP_FORMAT, { position: 'post_history' })
    ]
  },
  {
    id: 'compact',
    name: 'Compact',
    summary: 'For small models and short context windows. Says only what earns its tokens.',
    blocks: [
      t('author-compact', 'Author (short)', 'You are writing an ongoing story. Write only story text: no preface, no notes. Show with action, dialogue and sensory detail. Stay in the scene, do not wrap up. Keep names, places, clothing and injuries consistent. No em dashes.'),
      s('rating', 'Content rating'),
      s('style', 'Style, point of view, tense'),
      s('cast', 'Characters in play'),
      s('lore', 'Lore that applies now'),
      s('memory', 'Story so far'),
      s('task', 'This turn', { position: 'post_history' })
    ]
  },
  {
    id: 'novelist',
    name: 'Novelist',
    summary: 'Long-form prose with a stronger hand on voice, pacing and chapter shape.',
    blocks: [
      t('author', 'Author', AUTHOR),
      t('novel-craft', 'Chapter craft', [
        'Long-form discipline',
        '- Each scene has a viewpoint, a want, an obstacle and a turn. Enter late, leave early.',
        '- Plant before you pay off. Let earlier details return changed.',
        '- Summary is a tool: compress travel and routine, slow down for what matters.',
        '- Hold one viewpoint per scene. Interior thought belongs to that character only.',
        '- A chapter ends on a shift: new knowledge, a decision, a door closing.'
      ].join('\n')),
      s('rating', 'Content rating'),
      s('style', 'Style, point of view, tense'),
      s('genre', 'Genre'),
      s('custom', 'Your own directive'),
      s('world', 'World'),
      s('cast', 'Characters in play'),
      s('lore', 'Lore that applies now'),
      s('memory', 'Story so far (summaries and pinned facts)'),
      s('continuity', 'Continuity ledger'),
      s('task', 'This turn', { position: 'post_history' }),
      t('output-lock', 'Output lock', OUTPUT_LOCK, { position: 'post_history' })
    ]
  }
];

export const DEFAULT_STACK_ID = 'forge';
export const DEFAULT_PLAY_STACK_ID = 'roleplay';

// Default headings the engine puts around slot content when a slot block has no wrapper.
// Sent in the persona slot when the reader plays as themself and gave no name.
export const UNNAMED_PLAYER = 'The reader, with no name given. Address them in the second person: "you", lower case inside a sentence. "You" is a pronoun here, never a name.';

export const SLOT_HEADINGS = {
  rating: '',
  style: '',
  genre: '',
  custom: 'Author\'s standing instruction:\n{{content}}',
  world: '## World\n{{content}}',
  cast: '## Characters\n{{content}}',
  lore: '## Lore\n{{content}}',
  memory: '## Story so far\n{{content}}',
  continuity: '## Continuity (current state, keep exact)\n{{content}}',
  persona: '## The reader plays\n{{content}}',
  task: '{{content}}',
  // Older scenes and attached notes found by recall (core/recall.js). A stack without a recall
  // slot gets this section at the end of the system message, right before the story so far.
  recall: '## Recalled from earlier (older scenes and notes; use what is relevant, ignore the rest)\n{{content}}'
};

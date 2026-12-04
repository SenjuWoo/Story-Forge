// Prompt text for the lore engine and recall (core/lore.js, core/recall.js, core/prompt.js).
// Plain data; every string can be changed here. `{{content}}` marks where the engine puts its text.

// Headings around lore placed next to the character sheets (positions before_cast / after_cast).
// Lore with the default position goes into the stack's own `lore` slot (SLOT_HEADINGS.lore).
export const LORE_HEADINGS = {
  before_cast: '## Lore\n{{content}}',
  after_cast: '## Lore\n{{content}}'
};

// Labels that start each recalled chunk, so the model knows where it comes from.
// {{name}} is the document or chapter name.
export const RECALL_SOURCE_LABELS = {
  message: '[Earlier in this chat]',
  chapter: '[Earlier in the story: {{name}}]',
  document: '[From the notes "{{name}}"]'
};

// Lore controls for the codex, in plain words: "When this is used" on a lore-like entry (trigger
// words, where it goes, chance, who it belongs to, and the advanced SillyTavern switches folded
// away), a character's own card instructions, the Lore rules drawer (project lore, card
// instructions, recall) and the Data bank drawer (notes recall can search). Every control writes
// straight into the project and calls onChange / app.saveProject(); nothing here builds prompts.

import { h, Field, Toggle, Slider, Select, Segmented, TextInput, TextArea, Button, IconButton, Drawer, EmptyState, pickFile, readFileAsText, toast } from './kit.js';
import { section, grid, note } from './codex-fields.js';
import { entryLore, normProjectLore, normRecall, LORE_ENTRY_DEFAULTS, LORE_PROJECT_DEFAULTS, RECALL_DEFAULTS } from '../core/lore-settings.js';
import { cardFields, setCardField } from '../core/cards-prompt.js';
import { uid } from '../core/util.js';

const str = (v) => (v === null || v === undefined ? '' : String(v));

/** Where an entry can go, in plain words, with the SillyTavern name. */
export const POSITION_OPTIONS = [
  { value: 'lore', label: 'With the other lore', hint: 'The "Lore that applies now" part of the prompt' },
  { value: 'before_cast', label: 'Before the characters', hint: 'SillyTavern: Before Char Defs' },
  { value: 'after_cast', label: 'After the characters', hint: 'SillyTavern: After Char Defs' },
  { value: 'examples_top', label: 'Before the example dialogue', hint: 'SillyTavern: Before Example Messages' },
  { value: 'examples_bottom', label: 'After the example dialogue', hint: 'SillyTavern: After Example Messages' },
  { value: 'note_top', label: 'Above your own directive', hint: 'SillyTavern: Top of Author\'s Note' },
  { value: 'note_bottom', label: 'Below your own directive', hint: 'SillyTavern: Bottom of Author\'s Note' },
  { value: 'depth', label: 'Inside the story, some messages back', hint: 'SillyTavern: @ Depth' },
  { value: 'outlet', label: 'Only where {{outlet::name}} is written', hint: 'SillyTavern: Outlet' }
];

const LOGIC_OPTIONS = [
  { value: 'any', label: 'any of these words' },
  { value: 'all', label: 'all of these words' },
  { value: 'none', label: 'none of these words' },
  { value: 'not_all', label: 'not all of these words' }
];
const ROLE_OPTIONS = [{ value: 'system', label: 'System note' }, { value: 'user', label: 'As the reader' }, { value: 'assistant', label: 'As the story' }];
const TRISTATE = [{ value: 'default', label: 'Project setting' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }];

const listOf = (v) => (Array.isArray(v) ? v.join(', ') : '');
const splitWords = (v) => str(v).split(',').map((x) => x.trim()).filter(Boolean);
const numOrNull = (v) => {
  const s = str(v).trim();
  if (!s) return null;
  const n = Math.floor(Number(s));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** A number box where empty means "not set" (null). */
function numberBox({ value, placeholder = '', ariaLabel, onChange }) {
  return TextInput({ value: value === null || value === undefined ? '' : String(value), type: 'number', placeholder, ariaLabel, size: 'sm', onInput: (v) => onChange(numOrNull(v)) });
}

function field(label, hint, control, opts = {}) {
  return Field({ label, hint, inline: !!opts.inline, class: ['cx-field', opts.wide && 'cx-field--wide'] }, control);
}

/**
 * "When this is used": the lore settings of a lore, place, faction or item entry.
 * @param {object} project
 * @param {object} entry
 * @param {(path: string) => void} onChange
 * @returns {HTMLElement}
 */
export function LoreSection(project, entry, onChange) {
  const cur = () => entryLore(entry);
  const set = (key, value) => {
    if (!entry.lore || typeof entry.lore !== 'object') entry.lore = {};
    if (value === undefined || (LORE_ENTRY_DEFAULTS[key] !== undefined && JSON.stringify(value) === JSON.stringify(LORE_ENTRY_DEFAULTS[key]))) delete entry.lore[key];
    else entry.lore[key] = value;
    onChange(`lore.${key}`);
  };
  const l = cur();
  const tri = (key, label, hint) => field(label, hint, Select({
    value: l[key] === null ? 'default' : (l[key] ? 'on' : 'off'), options: TRISTATE, size: 'sm', ariaLabel: label,
    onChange: (v) => set(key, v === 'default' ? null : v === 'on')
  }));
  const toggle = (key, label, hint) => field(label, hint, Toggle({ checked: !!l[key], onChange: (v) => set(key, v) }), { inline: true });
  const num = (key, label, hint, placeholder) => field(label, hint, numberBox({ value: l[key], placeholder, ariaLabel: label, onChange: (v) => set(key, v) }));

  // Depth and outlet controls only matter for their position; shown when it applies.
  const depthRow = h('div.cx-grid.cx-lore-depth', { hidden: l.position !== 'depth' },
    field('Messages back', '0 is after the latest message. SillyTavern: Depth', numberBox({ value: l.depth, ariaLabel: 'Messages back', onChange: (v) => set('depth', v === null ? 4 : v) })),
    field('Sent as', 'SillyTavern: Role', Select({ value: l.role, options: ROLE_OPTIONS, size: 'sm', ariaLabel: 'Sent as', onChange: (v) => set('role', v) })));
  const outletRow = h('div.cx-lore-outlet', { hidden: l.position !== 'outlet' },
    field('Outlet name', 'Write {{outlet::this name}} in a prompt block or directive. SillyTavern: Outlet Name',
      TextInput({ value: str(l.outletName), placeholder: 'weather', size: 'sm', ariaLabel: 'Outlet name', onInput: (v) => set('outletName', v.trim()) })));
  const position = field('Where it goes', 'SillyTavern: Insertion Position', Select({
    value: l.position, options: POSITION_OPTIONS.map((o) => ({ value: o.value, label: o.label })), size: 'sm', ariaLabel: 'Where it goes',
    onChange: (v) => { set('position', v); depthRow.hidden = v !== 'depth'; outletRow.hidden = v !== 'outlet'; }
  }));

  const characters = (project.codex || []).filter((e) => e.type === 'character');
  const sessions = (project.play && project.play.sessions) || [];
  const ownerOptions = (scope) => (scope === 'character'
    ? characters.map((c) => ({ value: c.id, label: c.name || 'Unnamed' }))
    : scope === 'session' ? sessions.map((s) => ({ value: s.id, label: s.title || 'Untitled chat' }))
      : scope === 'persona' ? [{ value: 'persona', label: 'Whoever the reader plays' }, ...characters.filter((c) => c.fields && c.fields.isPlayer).map((c) => ({ value: c.id, label: c.name }))]
        : []);
  const ownerHost = h('div.cx-lore-owner');
  const renderOwner = (scope) => {
    const opts = ownerOptions(scope);
    ownerHost.replaceChildren(...(scope === 'project' ? [] : [opts.length
      ? field('Whose', null, Select({ value: cur().ownerId || opts[0].value, options: opts, size: 'sm', ariaLabel: 'Whose', onChange: (v) => set('ownerId', v) }))
      : note(scope === 'character' ? 'Add a character first.' : 'Start a chat first.')]));
    if (scope !== 'project' && opts.length && !cur().ownerId) set('ownerId', opts[0].value);
  };
  const scope = field('Belongs to', 'Character lore comes in only while that character is in the scene. SillyTavern: character lorebook / chat lore / persona lore', Select({
    value: l.scope, size: 'sm', ariaLabel: 'Belongs to',
    options: [{ value: 'project', label: 'The whole story' }, { value: 'character', label: 'A character' }, { value: 'session', label: 'One chat' }, { value: 'persona', label: 'The reader\'s persona' }],
    onChange: (v) => { set('scope', v); set('ownerId', null); renderOwner(v); }
  }));
  renderOwner(l.scope);

  const advanced = h('details.cx-lore-adv', null,
    h('summary', null, 'More switches (SillyTavern world info)'),
    grid(
      tri('caseSensitive', 'Match case', 'SillyTavern: Case-Sensitive'),
      tri('wholeWords', 'Whole words only', 'SillyTavern: Match Whole Words'),
      num('scanDepth', 'Look back this many messages', 'Empty: the project setting. SillyTavern: Scan Depth', 'project'),
      num('sticky', 'Stays for messages', 'Keeps coming in this many messages after it fired. SillyTavern: Sticky', '0'),
      num('cooldown', 'Rests for messages', 'Cannot fire again for this many messages. SillyTavern: Cooldown', '0'),
      num('delay', 'Not before message', 'Only once the chat has this many messages. SillyTavern: Delay', '0'),
      field('Group', 'Entries in one group: only one comes in. Commas for several. SillyTavern: Inclusion Group',
        TextInput({ value: str(l.group), size: 'sm', ariaLabel: 'Group', placeholder: 'weather', onInput: (v) => set('group', v.trim()) })),
      num('groupWeight', 'Group weight', 'Higher wins the group roll more often. SillyTavern: Group Weight', '100'),
      toggle('groupOverride', 'Wins its group by priority', 'SillyTavern: Prioritize Inclusion'),
      tri('useGroupScoring', 'Group: most matching words wins', 'SillyTavern: Use Group Scoring'),
      toggle('excludeRecursion', 'Not brought in by other lore', 'SillyTavern: Non-recursable'),
      toggle('preventRecursion', 'Does not bring in other lore', 'SillyTavern: Prevent further recursion'),
      num('delayUntilRecursion', 'Only through other lore, from level', 'Comes in only when other lore mentions it; 0 is off. SillyTavern: Delay until recursion', '0'),
      toggle('ignoreBudget', 'Ignores the lore budget', 'SillyTavern: Ignore budget'),
      toggle('matchName', 'Name and aliases are trigger words', 'Off for imported world info, which triggers on its keys only.')));

  return section('when', 'When this is used', 'Lore comes into the prompt when a trigger word shows up in the recent story, or always.',
    grid(
      field('Also needs', 'SillyTavern: Optional Filter (secondary keys) and logic', Select({ value: l.logic, options: LOGIC_OPTIONS, size: 'sm', ariaLabel: 'Logic', onChange: (v) => set('logic', v) })),
      field('Those words', 'Commas between words. Empty: the trigger words are enough.',
        TextInput({ value: listOf(l.secondary), size: 'sm', ariaLabel: 'Secondary words', placeholder: 'night, storm', onInput: (v) => {
          const words = splitWords(v);
          set('secondary', words);
          // Typed words are meant to count: an imported entry with SillyTavern's Selective off
          // would ignore them, so typing turns it back on (true is the default and is dropped).
          if (words.length) set('selective', true);
        } })),
      position,
      field('Chance', 'How often it comes in when triggered. SillyTavern: Trigger %',
        Slider({ value: l.probability, min: 0, max: 100, step: 1, ariaLabel: 'Chance', format: (v) => `${v}%`, onChange: (v) => set('probability', v) })),
      scope, ownerHost),
    depthRow, outletRow, advanced);
}

/**
 * A character's own card instructions: system prompt, post-history instructions, depth prompt.
 * @param {object} project
 * @param {object} entry character entry
 * @param {(path: string) => void} onChange
 * @returns {HTMLElement}
 */
export function CardInstructions(project, entry, onChange) {
  const c = cardFields(entry);
  const set = (key, v) => { setCardField(entry, key, v); onChange(`card.${key}`); };
  const area = (key, label, hint, value, placeholder) => field(label, hint,
    TextArea({ value, rows: 2, maxRows: 12, autosize: true, read: true, placeholder, ariaLabel: label, onInput: (v) => set(key, v) }), { wide: true });
  const dp = c.depthPrompt || { prompt: '', depth: 4, role: 'system' };
  const off = project.settings && project.settings.cardPrompts === false;
  return section('card', 'Card instructions', 'What this character\'s card asks of the model. Used when they lead a chat or a scene.',
    off ? note('Card instructions are turned off for this story (Codex, more, Lore rules).', 'info') : null,
    area('systemPrompt', 'Their system prompt', 'Replaces the stack\'s opening text; {{original}} keeps it. SillyTavern: Main Prompt override', c.systemPrompt, '{{original}}'),
    area('postHistory', 'After the story', 'Replaces the closing instruction; {{original}} keeps it. SillyTavern: Post-History Instructions', c.postHistory, '{{original}}'),
    area('depthPrompt', 'A note inside the story', 'Placed some messages back on every turn. SillyTavern: Character\'s Note', dp.prompt, ''),
    grid(
      field('Messages back', 'SillyTavern: depth', numberBox({ value: dp.depth, ariaLabel: 'Messages back', onChange: (v) => set('depthPromptDepth', v === null ? 4 : v) })),
      field('Sent as', 'SillyTavern: role', Select({ value: dp.role, options: ROLE_OPTIONS, size: 'sm', ariaLabel: 'Sent as', onChange: (v) => set('depthPromptRole', v) }))));
}

/**
 * Lore rules drawer: project lore settings, the card-instructions switch and recall.
 * @param {object} app
 * @param {object} project
 */
export function openLoreRules(app, project) {
  if (!project.settings) project.settings = {};
  const lore = () => normProjectLore(project.settings.lore);
  const recall = () => normRecall(project.settings.recall);
  const save = () => app.saveProject();
  const setLore = (k, v) => { project.settings.lore = { ...lore(), [k]: v }; save(); };
  const setRecall = (k, v) => { project.settings.recall = { ...recall(), [k]: v }; save(); };
  const L = lore();
  const R = recall();
  const D = LORE_PROJECT_DEFAULTS;
  const body = h('div.cx-lore-rules', null,
    h('section.cx-drawer-sec', null, h('h3.cx-h', null, 'Lore'),
      field('Look back', `Empty: the last ${1500} tokens of the story. A number: that many messages. SillyTavern: Scan Depth`,
        numberBox({ value: L.scanDepth, placeholder: 'automatic', ariaLabel: 'Look back', onChange: (v) => setLore('scanDepth', v) })),
      field('Lore may fill', 'Share of the context. SillyTavern: Context %',
        Slider({ value: L.budgetPercent, min: 1, max: 100, step: 1, ariaLabel: 'Lore may fill', format: (v) => `${v}%`, onChange: (v) => setLore('budgetPercent', v) })),
      field('But never more than', 'Tokens; empty or 0 is no cap. SillyTavern: Budget Cap',
        numberBox({ value: L.budgetCap || null, placeholder: 'no cap', ariaLabel: 'Budget cap', onChange: (v) => setLore('budgetCap', v || 0) })),
      field('At most entries', 'Entries that ignore the budget do not count.', numberBox({ value: L.maxEntries, placeholder: String(D.maxEntries), ariaLabel: 'At most entries', onChange: (v) => setLore('maxEntries', v === null ? D.maxEntries : v) })),
      field('Lore brings in more lore', 'An entry\'s text can trigger other entries. SillyTavern: Recursive Scan', Toggle({ checked: L.recursive, onChange: (v) => setLore('recursive', v) }), { inline: true }),
      field('How many rounds', '0: until nothing new. SillyTavern: Max Recursion Steps', numberBox({ value: L.recursionSteps || null, placeholder: '0', ariaLabel: 'Recursion rounds', onChange: (v) => setLore('recursionSteps', v || 0) })),
      field('Look further back for at least', 'Entries; 0 is off. SillyTavern: Min Activations', numberBox({ value: L.minActivations || null, placeholder: '0', ariaLabel: 'Min activations', onChange: (v) => setLore('minActivations', v || 0) })),
      field('Match case', 'SillyTavern: Case-sensitive keys', Toggle({ checked: L.caseSensitive, onChange: (v) => setLore('caseSensitive', v) }), { inline: true }),
      field('Whole words only', 'SillyTavern: Match Whole Words', Toggle({ checked: L.wholeWords, onChange: (v) => setLore('wholeWords', v) }), { inline: true }),
      field('Groups: most matching words wins', 'SillyTavern: Use Group Scoring', Toggle({ checked: L.useGroupScoring, onChange: (v) => setLore('useGroupScoring', v) }), { inline: true })),
    h('section.cx-drawer-sec', null, h('h3.cx-h', null, 'Character cards'),
      field('Use the card\'s own instructions', 'A card\'s system prompt, post-history instructions and character note go into the prompt when that character leads.',
        Toggle({ checked: project.settings.cardPrompts !== false, onChange: (v) => { project.settings.cardPrompts = v; save(); } }), { inline: true })),
    h('section.cx-drawer-sec', null, h('h3.cx-h', null, 'Recall'),
      note('Recall finds older scenes and data bank notes that fit the moment and adds them to the prompt.', 'info'),
      field('Find by', 'Meaning needs an embedding model on your text provider; without one it uses keywords. SillyTavern: Vector Storage',
        Segmented({ value: R.mode, size: 'sm', ariaLabel: 'Find by', options: [{ value: 'off', label: 'Off' }, { value: 'keywords', label: 'Keywords' }, { value: 'meaning', label: 'Meaning' }], onChange: (v) => setRecall('mode', v) })),
      field('Recall may fill', 'Share of the context.', Slider({ value: R.budgetPercent, min: 1, max: 50, step: 1, ariaLabel: 'Recall may fill', format: (v) => `${v}%`, onChange: (v) => setRecall('budgetPercent', v) })),
      field('At most pieces', null, numberBox({ value: R.maxChunks, placeholder: String(RECALL_DEFAULTS.maxChunks), ariaLabel: 'At most pieces', onChange: (v) => setRecall('maxChunks', v || RECALL_DEFAULTS.maxChunks) })),
      field('Embedding model', 'Empty: the first listed model with "embed" in its name.',
        TextInput({ value: R.model, size: 'sm', placeholder: 'nomic-embed-text', ariaLabel: 'Embedding model', onInput: (v) => setRecall('model', v.trim()) }))));
  return Drawer({ side: 'right', title: 'Lore rules', size: '440px', class: 'cx-lore-drawer', body });
}

/**
 * Data bank drawer: text the story, a character or one chat keeps for recall.
 * @param {object} app
 * @param {object} project
 */
export function openDataBank(app, project) {
  if (!project.memory) project.memory = {};
  const docs = () => {
    if (!Array.isArray(project.memory.documents)) project.memory.documents = [];
    return project.memory.documents;
  };
  const save = () => app.saveProject();
  const listEl = h('div.cx-bank-list');
  const characters = (project.codex || []).filter((e) => e.type === 'character');
  const sessions = (project.play && project.play.sessions) || [];
  const add = (name, text) => {
    docs().push({ id: uid('doc_'), name, scope: 'project', ownerId: null, text, createdAt: new Date().toISOString() });
    save();
    render(docs().length - 1);
  };
  const render = (focus = -1) => {
    const list = docs();
    if (!list.length) {
      listEl.replaceChildren(EmptyState({ icon: 'folder', title: 'No notes yet', body: 'Paste text or add a file: setting notes, a timeline, a long backstory. Recall pulls in the parts that fit the moment.' }));
      return;
    }
    listEl.replaceChildren(...list.map((d, i) => {
      const owners = d.scope === 'character' ? characters.map((c) => ({ value: c.id, label: c.name || 'Unnamed' }))
        : d.scope === 'session' ? sessions.map((s) => ({ value: s.id, label: s.title || 'Untitled chat' })) : [];
      const name = TextInput({ value: str(d.name), size: 'sm', placeholder: 'Name', ariaLabel: 'Note name', onInput: (v) => { d.name = v; save(); } });
      const text = TextArea({ value: str(d.text), rows: 4, maxRows: 18, autosize: true, read: true, placeholder: 'The text recall can search', ariaLabel: `Text of ${d.name || 'note'}`, onInput: (v) => { d.text = v; save(); } });
      if (i === focus) setTimeout(() => name.focus(), 0);
      return h('div.cx-bank-item', { dataset: { docId: d.id } },
        h('div.cx-bank-head', null, name,
          Select({
            value: d.scope || 'project', size: 'sm', ariaLabel: 'For',
            options: [{ value: 'project', label: 'Whole story' }, { value: 'character', label: 'A character' }, { value: 'session', label: 'One chat' }],
            onChange: (v) => { d.scope = v; d.ownerId = null; if (v === 'character' && characters[0]) d.ownerId = characters[0].id; if (v === 'session' && sessions[0]) d.ownerId = sessions[0].id; save(); render(); }
          }),
          owners.length ? Select({ value: d.ownerId || owners[0].value, size: 'sm', ariaLabel: 'Whose', options: owners, onChange: (v) => { d.ownerId = v; save(); } }) : null,
          IconButton({ icon: 'trash', title: `Remove ${d.name || 'this note'}`, size: 'sm', tipPos: 'left', onClick: () => { list.splice(i, 1); save(); render(); } })),
        text,
        h('p.faint.cx-bank-meta', null, `${str(d.text).length.toLocaleString()} characters`));
    }));
  };
  render();
  const body = h('div.cx-bank', null,
    note('Notes here are never sent whole. Recall picks the pieces that match the recent story (Lore rules, Recall).', 'info'),
    h('div.cx-row-actions', null,
      Button({ label: 'New note', icon: 'plus', size: 'sm', variant: 'quiet', class: 'cx-bank-add', onClick: () => add('', '') }),
      Button({
        label: 'Add a text file', icon: 'upload', size: 'sm', variant: 'quiet', class: 'cx-bank-file',
        onClick: async () => {
          const files = await pickFile({ accept: '.txt,.md,.markdown,.json,.csv,text/*', multiple: true });
          for (const f of files || []) {
            try {
              add(f.name.replace(/\.[^.]+$/, ''), await readFileAsText(f));
            } catch (err) {
              app.showError(err);
            }
          }
          if (files && files.length) toast(`Added ${files.length} note${files.length === 1 ? '' : 's'}.`, { tone: 'ok' });
        }
      })),
    listEl);
  return Drawer({ side: 'right', title: 'Data bank', size: '520px', class: 'cx-bank-drawer', body });
}

// Bible: everything the story stands on, editable in place. Title, logline, premise, the opening,
// world, story settings, cast and places (linking to the Codex), lore, the outline editor and the
// cover. Every model action goes through app.task; every edit saves through app.saveProject().
// Route: #/p/<id>/bible[?forged=1] (forged: arriving from the Forge, the opening leads).

import { h, mount as mountNodes, clear, signal, prose, Button, Select, TextInput, Chips, Card, EmptyState, promptDialog, pickFile, toast } from '../kit.js';
import { genCharacter, genLocation, genLore, genOutline, addEntry, linkRelations, linkLocations } from '../../core/forge.js';
import { entriesOfType, blockText } from '../../core/schema.js';
import { sceneImageRequest } from '../../core/images.js';
import { POVS, TENSES, LENGTHS } from '../../data/index.js';
import { CONTEXT_SIZES } from '../presets-data.js';
import { makeImage, importImage, LivingFrame } from '../media.js';
import { BeatsEditor } from '../write-beats.js';
import { InlineField, Section } from '../bible-fields.js';
import { storyWords, wordsLabel, readingTime } from '../write-model.js';

const LORE_TYPES = ['lore', 'faction', 'item'];

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: object }} params
 */
export async function mount(el, app, params = {}) {
  await Promise.all([app.css('view-bible'), app.css('view-write')]);
  const project = app.project.get();
  if (!project) return () => {};
  const rev = signal(0);
  const bump = () => rev.update((n) => n + 1);
  const disposers = [];
  const forged = params.query && params.query.forged === '1';
  const s = project.settings;
  const w = project.world;

  const toWrite = () => app.navigate(`#/p/${project.id}/write`);
  const codexLink = (e) => `#/p/${project.id}/codex/${e.id}`;
  const field = (id, label, obj, key, opts = {}) => InlineField(app, { id, label, get: () => obj[key], set: (v) => { obj[key] = v; }, ...opts });

  // ------------------------------------------------------------------------------------------
  // Cover
  // ------------------------------------------------------------------------------------------
  const cover = LivingFrame(app, { assetId: project.coverAssetId, ratio: '16 / 9', label: 'Story cover', hint: w.visualStyle || project.logline, class: 'bible-cover-frame' });
  const coverBusy = signal(false);
  const generateCover = async () => {
    coverBusy.set(true);
    try {
      const text = [w.visualStyle, project.logline || project.premise, w.summary].filter(Boolean).join('. ') || project.title;
      const req = await app.task('Imagining the cover', (signal) => sceneImageRequest(app.ctx, project, { text, signal })).catch(() => null);
      if (!req) return;
      const id = await makeImage(app, req, { label: 'Painting the cover', caption: 'Cover', link: { type: 'cover', id: project.id }, project, save: false });
      if (!id) return;
      project.coverAssetId = id;
      app.saveProject();
      cover.set({ assetId: id, hint: req.prompt, preset: req.livingPresetId });
      bump();
    } finally {
      coverBusy.set(false);
    }
  };
  const uploadCover = async () => {
    const [file] = await pickFile({ accept: 'image/*' });
    if (!file) return;
    try {
      const img = await importImage(app, file, { project, caption: 'Cover', link: { type: 'cover', id: project.id } });
      project.coverAssetId = img.id;
      app.saveProject();
      cover.set({ assetId: img.id });
      bump();
    } catch (err) {
      app.showError(err);
    }
  };
  const removeCover = () => {
    project.coverAssetId = null;
    app.saveProject();
    cover.set({ assetId: null });
    bump();
  };

  // ------------------------------------------------------------------------------------------
  // Generators
  // ------------------------------------------------------------------------------------------
  const newCharacter = async () => {
    const line = await promptDialog({ title: 'New character', label: 'Who are they? One line is enough.', placeholder: 'A retired smuggler who owes the harbour master a life', confirmLabel: 'Create' });
    if (line === null) return;
    const e = await app.task('Writing a character sheet', async (signal) => {
      const made = await genCharacter(app.ctx, project, { oneLine: line.trim(), role: 'supporting', signal });
      const entry = addEntry(project, made);
      linkRelations(project);
      app.saveProject();
      bump();
      return entry;
    }).catch(() => null);
    if (e) toast(`${e.name} joined the cast`, { tone: 'ok', action: { label: 'Open in Codex', onClick: () => app.navigate(codexLink(e)) } });
  };
  const newPlace = async () => {
    const line = await promptDialog({ title: 'New place', label: 'What is it? One line is enough.', placeholder: 'A flooded chapel the tide uncovers twice a day', confirmLabel: 'Create' });
    if (line === null) return;
    const e = await app.task('Describing a place', async (signal) => {
      const made = await genLocation(app.ctx, project, { oneLine: line.trim(), signal });
      const entry = addEntry(project, made);
      linkLocations(project);
      app.saveProject();
      bump();
      return entry;
    }).catch(() => null);
    if (e) toast(`${e.name} is on the map`, { tone: 'ok', action: { label: 'Open in Codex', onClick: () => app.navigate(codexLink(e)) } });
  };
  const moreLore = async () => {
    const focus = await promptDialog({ title: 'More lore', label: 'Focus (optional)', placeholder: 'The old religion, the smugglers’ code, the war nobody talks about', confirmLabel: 'Write lore' });
    if (focus === null) return;
    await app.task('Writing lore', async (signal) => {
      const list = await genLore(app.ctx, project, { count: 4, focus: focus.trim(), signal });
      for (const e of list) addEntry(project, e);
      app.saveProject();
      bump();
      toast(`${list.length} lore ${list.length === 1 ? 'entry' : 'entries'} added`, { tone: 'ok' });
      return list;
    }).catch(() => null);
  };
  const generateOutline = async () => {
    const direction = await promptDialog({ title: 'Generate the outline', label: 'Direction (optional)', placeholder: 'Slow burn, a betrayal at the midpoint, an ending that costs everything', hint: 'Beats already written stay. The rest are replaced.', confirmLabel: 'Generate' });
    if (direction === null) return;
    await app.task('Sketching the outline', async (signal) => {
      const beats = await genOutline(app.ctx, project, { count: 8, direction: direction.trim(), signal });
      if (!beats.length) throw new Error('The outline came back empty');
      const outline = project.story.outline;
      const done = outline.filter((b) => b.done);
      outline.splice(0, outline.length, ...done, ...beats);
      app.saveProject();
      bump();
      return beats;
    }).catch(() => null);
  };

  // ------------------------------------------------------------------------------------------
  // Sections
  // ------------------------------------------------------------------------------------------
  const genres = () => app.presets.list('genre');
  const genreChips = () => Chips({
    multiple: true, size: 'sm', ariaLabel: 'Genres', class: 'bible-genres',
    value: [...s.genreIds],
    options: genres().map((g) => ({ value: g.id, label: g.name, accent: g.accent, hint: g.blurb || '' })),
    onChange: (v) => { s.genreIds = v; app.saveProject(); }
  });

  const header = h('header.bible-hero', null,
    h('div.bible-cover', null,
      h('div.bible-cover-stage', null, cover.el,
        () => (rev.get(), project.coverAssetId ? null : h('div.bible-cover-empty', { 'aria-hidden': 'true' },
          h('span.bible-cover-empty-title', null, 'No cover yet'),
          h('span.bible-cover-empty-hint', null, 'Generate one from the world’s look, or upload your own')))),
      h('div.bible-cover-actions', null,
        Button({ label: 'Generate', icon: 'wand', size: 'sm', variant: 'ghost', busy: coverBusy, class: 'bible-cover-gen', title: 'Paint a cover from the world’s look and the logline', onClick: generateCover }),
        Button({ label: 'Upload', icon: 'upload', size: 'sm', variant: 'quiet', onClick: uploadCover }),
        () => (rev.get(), project.coverAssetId ? Button({ label: 'Remove', icon: 'trash', size: 'sm', variant: 'quiet', onClick: removeCover }) : null))),
    h('div.bible-hero-text', null,
      h('p.bible-kicker', null, 'Story bible'),
      field('title', '', project, 'title', { kind: 'title', placeholder: 'Untitled story', maxLength: 160 }),
      field('logline', 'Logline', project, 'logline', { kind: 'logline', placeholder: 'One sentence: who wants what, and what stands in the way' }),
      field('premise', 'Premise', project, 'premise', { multiline: true, placeholder: 'The idea, in your words' }),
      h('div.bible-hero-actions', null,
        Button({ label: 'Start writing', icon: 'feather', variant: 'primary', size: 'lg', class: 'bible-start', onClick: toWrite }),
        Button({ label: 'Read', icon: 'eye', variant: 'ghost', size: 'lg', onClick: () => app.navigate(`#/p/${project.id}/write?read=1`) })),
      h('p.bible-stats', null, () => {
        rev.get();
        const words = storyWords(project);
        const cast = entriesOfType(project, 'character').length;
        const places = entriesOfType(project, 'location').length;
        return [`${project.story.chapters.length} ${project.story.chapters.length === 1 ? 'chapter' : 'chapters'}`, wordsLabel(words), words ? readingTime(words) : '', `${cast} in the cast`, `${places} ${places === 1 ? 'place' : 'places'}`].filter(Boolean).join(' · ');
      })));

  const opening = () => {
    rev.get();
    const ch = project.story.chapters[0];
    const first = ch && ch.blocks.find((b) => b.kind === 'prose' && blockText(b).trim());
    if (!first) return null;
    const text = blockText(first);
    const short = text.length > 1400 ? `${text.slice(0, 1400).replace(/\s+\S*$/, '')}…` : text;
    return Section({ id: 'opening', title: 'The opening', lede: forged ? 'Freshly forged. This is where your story starts.' : `${ch.title || 'Chapter 1'}`, actions: [Button({ label: 'Continue in Write', icon: 'arrow-right', size: 'sm', variant: forged ? 'primary' : 'ghost', class: 'bible-continue', onClick: () => app.navigate(`#/p/${project.id}/write/${ch.id}`) })] },
      h('div.bible-opening.read', null, prose(short)));
  };

  const world = Section({ id: 'world', title: 'World', lede: 'Where it happens and what holds true there.' },
    h('div.bible-grid', null,
      field('world-name', 'Name', w, 'name', { placeholder: 'The world or setting' }),
      field('world-era', 'Era', w, 'era', { placeholder: 'When' }),
      field('world-tone', 'Tone', w, 'tone', { placeholder: 'How it feels' })),
    field('world-summary', 'Summary', w, 'summary', { multiline: true, kind: 'read', placeholder: 'The world in a paragraph' }),
    field('world-rules', 'Rules', w, 'rules', { multiline: true, placeholder: 'What is true here that is not true elsewhere: magic, technology, law, taboo' }),
    field('world-visual', 'Visual style', w, 'visualStyle', { multiline: true, placeholder: 'How it looks: light, palette, textures. Pictures follow this.' }));

  const sel = (label, value, options, onChange) => h('div.bible-setting', null,
    h('span.bible-label', null, label),
    Select({ value, options, size: 'sm', ariaLabel: label, onChange: (v) => { onChange(v); app.saveProject(); } }));

  const settings = Section({ id: 'settings', title: 'Story settings', lede: 'How the story is told. Every preset is yours to edit in Presets.' },
    h('div.bible-settings', null,
      sel('Rating', s.ratingId, app.presets.list('rating').map((r) => ({ value: r.id, label: r.name })), (v) => { s.ratingId = v; }),
      sel('Prose style', s.styleId, app.presets.list('style').map((r) => ({ value: r.id, label: r.name })), (v) => { s.styleId = v; }),
      sel('Writing stack', s.stackId, app.presets.list('stack').map((r) => ({ value: r.id, label: r.name })), (v) => { s.stackId = v; }),
      sel('Writing sampler', s.samplerId, app.presets.list('sampler').map((r) => ({ value: r.id, label: r.name })), (v) => { s.samplerId = v; }),
      sel('Writing context size', s.contextWrite || 0, CONTEXT_SIZES, (v) => { s.contextWrite = v || null; }),
      sel('Point of view', s.pov, POVS.map((p) => ({ value: p.id, label: p.name })), (v) => { s.pov = v; }),
      sel('Tense', s.tense, TENSES.map((p) => ({ value: p.id, label: p.name })), (v) => { s.tense = v; }),
      sel('Passage length', s.responseLength, LENGTHS.map((p) => ({ value: p.id, label: `${p.name} (~${p.words} words)` })), (v) => { s.responseLength = v; }),
      sel('Art style', s.artStyleId, app.presets.list('artStyle').map((r) => ({ value: r.id, label: r.name })), (v) => { s.artStyleId = v; }),
      sel('Living pictures', s.livingPresetId || null, [{ value: null, label: 'Automatic' }, ...app.presets.list('livingPreset').map((r) => ({ value: r.id, label: r.name }))], (v) => { s.livingPresetId = v; }),
      h('div.bible-setting', null, h('span.bible-label', null, 'Language'),
        TextInput({ value: s.language || 'English', size: 'sm', ariaLabel: 'Language', onChange: (v) => { s.language = v.trim() || 'English'; app.saveProject(); } }))),
    h('div.bible-setting.bible-setting--wide', null, h('span.bible-label', null, 'Genres'), genreChips()),
    field('directive', 'Your own directive', s, 'customDirective', { multiline: true, placeholder: 'Anything every passage should follow. Sent as its own block.' }));

  // Per-mode lanes (0.4.4): chat, adventure and voice calls carry their own stack, sampler and
  // style, independent of the writing picks above. Null follows the lane built-in (stacks) or the
  // writing setting (samplers and styles); the chat style slot itself is off in the WooJuice chat
  // stack until turned on in Presets.
  const stackOpts = (fallbackLabel) => [{ value: null, label: fallbackLabel },
    ...app.presets.list('stack').map((r) => ({ value: r.id, label: r.name }))];
  const samplerOpts = (fallbackLabel) => [{ value: null, label: fallbackLabel },
    ...app.presets.list('sampler').map((r) => ({ value: r.id, label: r.name }))];
  const styleOpts = () => [{ value: null, label: 'Same as writing style' },
    ...app.presets.list('style').map((r) => ({ value: r.id, label: r.name }))];
  const lanes = Section({ id: 'lanes', title: 'Presets by mode', lede: 'Each mode runs on its own preset set: chat and group chat, adventures, RPG mode, the living world, visual novels and voice calls never have to share the writing stack, sampler or style above.' },
    h('div.bible-settings', null,
      sel('Chat stack', s.chatStackId || null, stackOpts('WooJuice chat (default)'), (v) => { s.chatStackId = v; }),
      sel('Chat sampler', s.chatSamplerId || null, samplerOpts('Same as writing sampler'), (v) => { s.chatSamplerId = v; }),
      sel('Chat style', s.chatStyleId || null, styleOpts(), (v) => { s.chatStyleId = v; }),
      sel('Chat context size', s.contextChat || 0, CONTEXT_SIZES, (v) => { s.contextChat = v || null; }),
      sel('Adventure stack', s.playStackId || null, stackOpts('Game master (default)'), (v) => { s.playStackId = v; }),
      sel('Adventure sampler', s.playSamplerId || null, samplerOpts('Same as writing sampler'), (v) => { s.playSamplerId = v; }),
      sel('Adventure style', s.playStyleId || null, styleOpts(), (v) => { s.playStyleId = v; }),
      sel('Adventure context size', s.contextPlay || 0, CONTEXT_SIZES, (v) => { s.contextPlay = v || null; }),
      sel('RPG stack', s.rpgStackId || null, stackOpts('RPG game master (default)'), (v) => { s.rpgStackId = v; }),
      sel('RPG sampler', s.rpgSamplerId || null, samplerOpts('Same as writing sampler'), (v) => { s.rpgSamplerId = v; }),
      sel('RPG style', s.rpgStyleId || null, styleOpts(), (v) => { s.rpgStyleId = v; }),
      sel('RPG context size', s.contextRpg || 0, CONTEXT_SIZES, (v) => { s.contextRpg = v || null; }),
      sel('Living world stack', s.simStackId || null, stackOpts('Living world (default)'), (v) => { s.simStackId = v; }),
      sel('Living world sampler', s.simSamplerId || null, samplerOpts('Same as writing sampler'), (v) => { s.simSamplerId = v; }),
      sel('Living world style', s.simStyleId || null, styleOpts(), (v) => { s.simStyleId = v; }),
      sel('Living world context size', s.contextSim || 0, CONTEXT_SIZES, (v) => { s.contextSim = v || null; }),
      sel('Visual novel stack', s.vnStackId || null, stackOpts('Visual novel (default)'), (v) => { s.vnStackId = v; }),
      sel('Visual novel sampler', s.vnSamplerId || null, samplerOpts('Same as writing sampler'), (v) => { s.vnSamplerId = v; }),
      sel('Visual novel style', s.vnStyleId || null, styleOpts(), (v) => { s.vnStyleId = v; }),
      sel('Visual novel context size', s.contextVn || 0, CONTEXT_SIZES, (v) => { s.contextVn = v || null; }),
      sel('Voice call sampler', s.callSamplerId || null, samplerOpts('Same as chat sampler'), (v) => { s.callSamplerId = v; })));

  const entryCard = (e) => {
    const sub = e.type === 'character'
      ? [e.fields.role, e.fields.occupation, e.fields.age].filter(Boolean).join(' · ')
      : e.type === 'location' ? e.fields.kind || '' : e.type;
    const card = Card({
      title: e.name || 'Unnamed', subtitle: sub, body: e.summary ? h('p.bible-entry-sum', null, e.summary) : null,
      onClick: () => app.navigate(codexLink(e)), class: `bible-entry bible-entry--${e.type}`
    });
    card.dataset.entryId = e.id;
    return card;
  };

  const entries = (type, title, lede, emptyBody, action) => Section({
    id: type === 'character' ? 'cast' : type === 'location' ? 'places' : 'lore', title, lede,
    actions: [Button({ ...action, size: 'sm', variant: 'ghost' })]
  }, () => {
    rev.get();
    const list = type === 'lore' ? project.codex.filter((e) => LORE_TYPES.includes(e.type)) : entriesOfType(project, type);
    if (!list.length) return EmptyState({ icon: action.icon, title: `No ${title.toLowerCase()} yet`, body: emptyBody, action: { label: action.label, icon: action.icon, onClick: action.onClick }, class: 'bible-empty' });
    return h('div.bible-cards', { class: { 'bible-cards--lore': type === 'lore' } }, list.map(entryCard));
  });

  const cast = entries('character', 'Cast', 'Open a card to edit the full sheet in the Codex.', 'Characters drive the story. Describe one in a line and get a full sheet.', { label: 'New character', icon: 'user', class: 'bible-new-character', onClick: newCharacter });
  const places = entries('location', 'Places', 'Where scenes happen, linked to each other.', 'Places give scenes somewhere to stand.', { label: 'New place', icon: 'map', class: 'bible-new-place', onClick: newPlace });
  const lore = entries('lore', 'Lore', 'Factions, objects and history the model is reminded of when they come up.', 'Lore is remembered only when it is named in the story, so it never crowds the prompt.', { label: 'More lore', icon: 'scroll', class: 'bible-more-lore', onClick: moreLore });

  const outline = Section({
    id: 'outline', title: 'Outline', lede: 'The beats your story moves through. Write them in Write, one click each.',
    actions: [Button({ label: 'Generate outline', icon: 'sparkles', size: 'sm', variant: 'ghost', class: 'bible-gen-outline', onClick: generateOutline })]
  }, () => {
    rev.get();
    return BeatsEditor(app, {
      project,
      chapterTitle: (id) => (project.story.chapters.find((c) => c.id === id) || {}).title || '',
      emptyAction: { label: 'Generate outline', icon: 'sparkles', onClick: generateOutline }
    });
  });

  const root = h('div.bible', null, header, opening, world, settings, lanes, cast, places, lore, outline);
  mountNodes(el, root);

  const cmd = (id, title, run, icon) => disposers.push(app.commands.register({ id, title, hint: 'Bible', icon, run }));
  cmd('bible.write', 'Start writing', toWrite, 'feather');
  cmd('bible.outline', 'Generate the outline', generateOutline, 'sparkles');
  cmd('bible.lore', 'More lore', moreLore, 'scroll');
  cmd('bible.character', 'New character', newCharacter, 'user');
  cmd('bible.place', 'New place', newPlace, 'map');
  cmd('bible.cover', 'Generate a cover', generateCover, 'image');

  if (forged) setTimeout(() => root.querySelector('.bible-start')?.focus({ preventScroll: true }), 0);

  return () => {
    for (const d of disposers) d();
    cover.destroy();
    clear(el);
  };
}

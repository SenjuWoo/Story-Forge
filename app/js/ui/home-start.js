// Home: one start sheet per thing to do. Chat (one character), Group chat (several, from any
// worlds), Adventure (free-form or RPG, in Play) and Simulate (a house to a world, as watcher,
// resident, leader or god). Each sheet ends in the view that does the job, with a world made or
// picked for it, so a new user never has to know that a "story" holds everything. SPEC 6.25.

import { h, signal, Modal, Button, TextInput, Segmented, toast, pickFile } from './kit.js';
import { STARTERS } from '../data/index.js';
import { starterArt } from '../data/starter-art.js';
import { illustratedStarter } from './starter-art.js';
import { formatRoute } from './router.js';
import { newProject, newEntry } from '../core/schema.js';
import { uid } from '../core/util.js';
import { genCharacter, describeImage, addEntry } from '../core/forge.js';
import { startSession } from '../core/play.js';
import { createWorld } from '../core/sim-worlds.js';
import { setRole } from '../core/sim-player.js';
import { fillWorld } from './world-fill.js';
import { SCALES, SIM_ROLES, LEAD_TITLES } from '../data/simrules.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const isChar = (e) => e && e.type === 'character' && e.enabled !== false;

/** Starter art defaults, the way Home opens a starter. */
async function openStarter(app, starter) {
  const p = await illustratedStarter(app, starter);
  const d = app.settings.defaults || {};
  if (d.artStyleId && !p.settings.artStyleId) p.settings.artStyleId = d.artStyleId;
  return p;
}

/**
 * Every character that can be picked: the library's worlds (newest first) and the starter worlds.
 * @param {object} app
 * @returns {Promise<{ kind: 'project'|'starter', id: string, title: string, starter?: object, chars: object[] }[]>}
 */
export async function characterSources(app, { libraryMax = 16 } = {}) {
  let list = [];
  try { list = (await app.listProjects()).slice(0, libraryMax); } catch { list = []; }
  const docs = await Promise.all(list.map((s) => app.store.get('projects', s.id).catch(() => null)));
  const library = docs.filter(Boolean).map((d) => ({
    kind: 'project', id: d.id, title: d.title || 'Untitled',
    chars: (d.codex || []).filter(isChar).map((e) => ({ id: e.id, name: e.name, line: str(e.summary), assetId: e.imageAssetId || null }))
  })).filter((w) => w.chars.length);
  const starters = STARTERS.map((st) => {
    const art = starterArt(st);
    return {
      kind: 'starter', id: st.id, title: st.title, starter: st,
      chars: (st.cast || []).map((c) => ({ id: c.name, name: c.name, line: str(c.summary || c.oneLine), src: art.cast[c.name] || null }))
    };
  });
  return [...library, ...starters];
}

/**
 * Turn picked characters into one saved world and the ids of the picked characters in it. Picks
 * from one library world use it as it is; picks from one starter open that starter; picks from
 * several worlds are copied into a new world of their own (pictures shared, links between the
 * copies kept by name).
 * @param {object} app
 * @param {{ world: object, char: object }[]} picks
 * @returns {Promise<{ project: object, charIds: string[] }>}
 */
export async function worldForPicks(app, picks) {
  const keys = [...new Set(picks.map((p) => `${p.world.kind}:${p.world.id}`))];
  if (keys.length === 1) {
    const w = picks[0].world;
    if (w.kind === 'project') {
      const doc = await app.store.get('projects', w.id);
      return { project: doc, charIds: picks.map((p) => p.char.id) };
    }
    const saved = await app.addProject(await openStarter(app, w.starter));
    const ids = picks.map((p) => (saved.codex.find((e) => isChar(e) && e.name === p.char.name) || {}).id).filter(Boolean);
    return { project: saved, charIds: ids };
  }
  const names = picks.map((p) => p.char.name);
  const project = newProject({
    title: names.length > 3 ? `${names.slice(0, 3).join(', ')} and others` : names.join(', '),
    premise: `${names.join(', ')} meet, each from a world of their own.`
  });
  const charIds = [];
  const sources = new Map();
  for (const p of picks) {
    const key = `${p.world.kind}:${p.world.id}`;
    if (!sources.has(key)) {
      sources.set(key, p.world.kind === 'project' ? await app.store.get('projects', p.world.id) : await openStarter(app, p.world.starter));
    }
    const src = sources.get(key);
    const from = (src.codex || []).find((e) => isChar(e) && (e.id === p.char.id || e.name === p.char.name));
    if (!from) continue;
    const copy = JSON.parse(JSON.stringify(from));
    copy.id = uid('ent_');
    if (copy.fields) {
      copy.fields.homeId = null;
      copy.fields.workId = null;
      copy.fields.relations = (copy.fields.relations || []).map((r) => ({ ...r, targetId: null }));
    }
    project.codex.push(newEntry('character', copy));
    charIds.push(copy.id);
    // Face marks of a copied portrait travel with it (talking portraits).
    for (const key of ['assetMarks', 'assetLinks']) {
      const v = src[key] && copy.imageAssetId && src[key][copy.imageAssetId];
      if (v) {
        if (!project[key] || typeof project[key] !== 'object') project[key] = {};
        project[key][copy.imageAssetId] = JSON.parse(JSON.stringify(v));
      }
    }
  }
  const saved = await app.addProject(project);
  return { project: saved, charIds };
}

/** A character made from one line (and a picture, when given) in a world of its own. */
async function newCharacterWorld(app, { line = '', dataUrl = '', assetId = null, signal }) {
  const project = newProject({ title: 'New character', premise: line });
  let notes = '';
  if (dataUrl) {
    const reader = await app.ctx.pictureReader({ signal });
    if (!reader) {
      const err = new Error('No model here can see pictures. Pick one under Settings > Models > Eyes (vision), or describe the character in words.');
      err.code = 'no_vision';
      throw err;
    }
    notes = await describeImage(app.ctx, dataUrl, { mode: 'character', signal, project, route: reader.providerId ? { providerId: reader.providerId, model: reader.model } : null });
  }
  const e = await genCharacter(app.ctx, project, {
    oneLine: line || 'the person in the picture', role: 'protagonist', signal,
    notes: notes ? `What the picture shows (keep this look exactly):\n${notes}` : ''
  });
  if (assetId) e.imageAssetId = assetId;
  addEntry(project, e);
  project.title = e.name || project.title;
  return { project: await app.addProject(project), charIds: [e.id] };
}

// ---------------------------------------------------------------------------------------------
// The character picker (Chat and Group chat)
// ---------------------------------------------------------------------------------------------

function portraitFor(app, c) {
  const box = h('span.hs-face', { 'aria-hidden': 'true' }, h('span.hs-face-letter', null, (c.name || '?').slice(0, 1)));
  const show = (url) => { if (url && box.isConnected !== false) box.appendChild(h('img', { src: url, alt: '', loading: 'lazy', onerror: (ev) => ev.currentTarget.remove() })); };
  if (c.src) show(c.src);
  else if (c.assetId) app.asset(c.assetId).then(show, () => {});
  return box;
}

function picker(app, { multiple, onPick }) {
  const query = signal('');
  const sources = signal(null);
  const chosen = signal([]); // [{ world, char }]
  characterSources(app).then((s) => sources.set(s), () => sources.set([]));
  const isChosen = (w, c) => chosen.get().some((p) => p.world.id === w.id && p.char.id === c.id);
  const toggle = (w, c) => {
    if (!multiple) { onPick([{ world: w, char: c }]); return; }
    chosen.update((list) => (list.some((p) => p.world.id === w.id && p.char.id === c.id)
      ? list.filter((p) => !(p.world.id === w.id && p.char.id === c.id))
      : [...list, { world: w, char: c }]));
  };
  const body = () => {
    const all = sources.get();
    if (all === null) return h('p.dim', null, 'Gathering characters...');
    const q = query.get().trim().toLowerCase();
    const groups = all.map((w) => ({ w, chars: w.chars.filter((c) => !q || `${c.name} ${c.line} ${w.title}`.toLowerCase().includes(q)) })).filter((g) => g.chars.length);
    if (!groups.length) return h('p.dim', null, 'Nobody by that name. Make them below.');
    return h('div.hs-groups', null, groups.map(({ w, chars }) => h('section.hs-group', null,
      h('h3.hs-group-title', null, w.title, h('span.hs-group-kind', null, w.kind === 'starter' ? 'starter world' : 'your world')),
      h('div.hs-chars', null, chars.map((c) => h('button', {
        type: 'button', class: () => ['hs-char', isChosen(w, c) && 'is-on'], 'aria-pressed': () => String(isChosen(w, c)),
        dataset: { char: c.name }, onClick: () => toggle(w, c)
      }, portraitFor(app, c), h('span.hs-char-text', null, h('strong', null, c.name), c.line ? h('span.dim', null, c.line) : null)))))));
  };
  return { query, chosen, el: h('div.hs-picker', null,
    TextInput({ value: query, type: 'search', placeholder: 'Find a character', ariaLabel: 'Find a character', size: 'sm' }),
    h('div.hs-scroll', null, body)) };
}

function makeRow(app, { onMade }) {
  const line = signal('');
  const busy = signal(false);
  const make = async ({ withPicture = false, card = false } = {}) => {
    if (busy.peek()) return;
    if (card) {
      const files = await pickFile({ accept: '.png,.json,image/png,application/json' });
      if (!files || !files[0]) return;
      const p = await app.importProjectFile(files[0]);
      const e = p && (p.codex || []).find(isChar);
      if (e) onMade({ project: p, charIds: [e.id] });
      return;
    }
    let picture = null;
    if (withPicture) {
      const files = await pickFile({ accept: 'image/*' });
      if (!files || !files[0]) return;
      const { importImage } = await import('./media.js');
      picture = await importImage(app, files[0], { project: null, gallery: false });
    }
    if (!withPicture && !line.peek().trim()) { toast('Write one line about them first, or use a picture.', { tone: 'info' }); return; }
    busy.set(true);
    try {
      const made = await app.task('Making the character', (sig) => newCharacterWorld(app, { line: line.peek().trim(), dataUrl: picture && picture.dataUrl, assetId: picture && picture.id, signal: sig }), { silent: true });
      if (made) onMade(made);
    } catch (err) {
      if (err && err.code === 'no_vision') toast(err.message, { tone: 'warn', ms: 7000, action: { label: 'Open settings', onClick: () => app.navigate('#/settings?tab=models') } });
      else if (!(err && err.code === 'aborted')) app.showError(err);
    } finally { busy.set(false); }
  };
  return h('div.hs-make', null,
    h('p.hs-make-label', null, 'Or make someone new'),
    h('div.hs-make-row', null,
      TextInput({ value: line, placeholder: 'One line: "a retired assassin who runs a flower shop"', ariaLabel: 'Describe a new character', onEnter: () => make() }),
      Button({ label: () => (busy.get() ? 'Making...' : 'Make'), icon: 'sparkles', variant: 'primary', onClick: () => make() })),
    h('div.hs-make-row', null,
      Button({ label: 'From a picture', icon: 'image', variant: 'ghost', size: 'sm', onClick: () => make({ withPicture: true }), title: 'A model that can see reads the picture' }),
      Button({ label: 'Import a character card', icon: 'upload', variant: 'ghost', size: 'sm', onClick: () => make({ card: true }), title: 'SillyTavern / Tavern card, PNG or JSON' })));
}

// ---------------------------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------------------------

function openChat(app) {
  let dlg = null;
  const go = async (made) => {
    dlg && dlg.close();
    app.navigate(formatRoute('play', made.project.id, { query: { chatWith: made.charIds[0] } }));
  };
  const pick = picker(app, {
    multiple: false,
    onPick: async (picks) => {
      try { await go(await worldForPicks(app, picks)); } catch (err) { app.showError(err); }
    }
  });
  dlg = Modal({
    title: 'Chat with someone', icon: 'message', size: 'lg', class: 'hs-sheet',
    body: h('div.hs-body', null, h('p.dim', null, 'Pick anyone from your worlds or the starters. You talk, they answer in character, with their face, voice and memory.'), pick.el, makeRow(app, { onMade: go }))
  });
}

function openGroup(app) {
  let dlg = null;
  const pick = picker(app, { multiple: true, onPick: () => {} });
  const busy = signal(false);
  const start = async () => {
    const picks = pick.chosen.peek();
    if (picks.length < 2) { toast('Pick at least two people.', { tone: 'info' }); return; }
    busy.set(true);
    try {
      const { project, charIds } = await worldForPicks(app, picks);
      const session = await startSession(app.ctx, project, { mode: 'chat', castIds: charIds, group: { order: 'natural' }, useFirstMessage: true });
      const saved = await app.addProject(project);
      dlg && dlg.close();
      app.navigate(formatRoute('play', saved.id, { query: { session: session.id } }));
    } catch (err) {
      app.showError(err);
    } finally { busy.set(false); }
  };
  dlg = Modal({
    title: 'Group chat', icon: 'users', size: 'lg', class: 'hs-sheet',
    body: h('div.hs-body', null,
      h('p.dim', null, 'Tick two or more. They can come from different worlds: they are brought together in a new one. Each answers as themself, in their own message.'),
      pick.el,
      h('p.hs-chosen', null, () => {
        const n = pick.chosen.get();
        return n.length ? `With: ${n.map((p) => p.char.name).join(', ')}` : 'Nobody picked yet.';
      })),
    actions: [
      { label: 'Cancel', variant: 'quiet' },
      { label: 'Start the group chat', variant: 'primary', icon: 'users', onClick: () => { start(); return false; } }
    ]
  });
}

async function openAdventure(app) {
  let rpg = null;
  try { rpg = await import('../data/rpg.js'); } catch { rpg = null; }
  const scenarios = (rpg && rpg.RPG_SCENARIOS) || [];
  const rules = signal('rpg');
  const source = signal(scenarios.length ? `scenario:${scenarios[0].id}` : '');
  const worlds = signal([]);
  app.listProjects().then((l) => worlds.set(l.slice(0, 12)), () => {});
  let dlg = null;
  const go = async () => {
    const pick = source.peek();
    if (!pick) { toast('Pick an adventure or a world.', { tone: 'info' }); return; }
    try {
      let id;
      if (pick.startsWith('scenario:')) {
        const core = await import('../core/rpg.js');
        id = (await app.addProject(core.newRpgProject(pick.slice(9), { seed: Date.now() >>> 0 }))).id;
      } else if (pick.startsWith('starter:')) {
        id = (await app.addProject(await openStarter(app, STARTERS.find((s) => s.id === pick.slice(8))))).id;
      } else id = pick.slice(8);
      dlg && dlg.close();
      app.navigate(formatRoute('play', id, { query: { new: 'rpg', scenario: 'this', rules: rules.peek() } }));
    } catch (err) { app.showError(err); }
  };
  const option = (value, title, line, extra) => h('button', {
    type: 'button', class: () => ['hs-option', source.get() === value && 'is-on'], 'aria-pressed': () => String(source.get() === value),
    dataset: { option: value }, onClick: () => source.set(value)
  }, h('strong', null, title), line ? h('span.dim', null, line) : null, extra || null);
  dlg = Modal({
    title: 'Adventure', icon: 'swords', size: 'lg', class: 'hs-sheet',
    body: h('div.hs-body', null,
      h('p.dim', null, 'You act, the game master answers. Type anything you want to do.'),
      Segmented({ value: rules, ariaLabel: 'Rules', options: [
        { value: 'rpg', label: 'RPG: dice, sheets, party', hint: 'Stats, hit points, inventory, quests; a d20 decides what is risky. Up to six players on one screen.' },
        { value: 'story', label: 'Free-form story', hint: 'No numbers: do, say or steer anything, like AI Dungeon.' }
      ] }),
      scenarios.length ? h('h3.hs-h', null, 'Ready to play') : null,
      h('div.hs-options', null, scenarios.map((s) => option(`scenario:${s.id}`, s.title, s.premise))),
      h('h3.hs-h', null, 'In one of the starter worlds'),
      h('div.hs-options', null, STARTERS.map((s) => option(`starter:${s.id}`, s.title, s.premise))),
      () => (worlds.get().length ? h('div', null, h('h3.hs-h', null, 'In one of your worlds'),
        h('div.hs-options', null, worlds.get().map((w) => option(`project:${w.id}`, w.title || 'Untitled', (w.index && w.index.premise) || '')))) : null),
      h('p.dim.hs-foot', null, 'Want a new world for it? Forge one from a line or a picture first, then start an adventure in it from Play.')),
    actions: [
      { label: 'Cancel', variant: 'quiet' },
      { label: 'Next: players', variant: 'primary', icon: 'arrow-right', onClick: () => { go(); return false; } }
    ]
  });
}

/** The leader's title at a scale (the role row of the simulation names it). */
export function leaderName(scaleId) {
  return LEAD_TITLES[scaleId] || 'Leader';
}

function openSimulate(app) {
  const scales = SCALES.map((s) => s.id);
  const scale = signal(scales.includes('company') ? 'company' : 'house');
  const roleIds = SIM_ROLES.map((r) => r.id);
  const role = signal(roleIds.includes('lead') ? 'lead' : 'god');
  const mode = signal('rules');
  const source = signal('');
  const line = signal('');
  const worlds = signal([]);
  app.listProjects().then((l) => worlds.set(l.slice(0, 12)), () => {});
  const startersFor = (sc) => STARTERS.filter((s) => (s.scale || 'town') === sc);
  // A fitting starter is chosen whenever the scale changes and nothing of the user's is picked.
  const autoSource = () => {
    const cur = source.peek();
    if (cur.startsWith('project:') || cur === 'new') return;
    const st = startersFor(scale.peek())[0] || STARTERS[0];
    source.set(st ? `starter:${st.id}` : 'new');
  };
  autoSource();
  let dlg = null;
  const busy = signal(false);
  const stage = signal('');
  const go = async () => {
    if (busy.peek()) return;
    busy.set(true);
    try {
      const pick = source.peek();
      let project;
      if (pick === 'new') {
        if (!line.peek().trim()) { toast('Describe the world in one line first.', { tone: 'info' }); return; }
        const { forgeProject } = await import('../core/forge.js');
        project = await app.task('Forging the world', (sig) => forgeProject(app.ctx, {
          // The forge makes several model calls (concept, each person, each place, lore): the button
          // names the step so a slow model does not look stuck.
          onStage: (ev) => { if (ev.status === 'start' || ev.status === 'progress') stage.set(String(ev.detail || ev.stage || '')); },
          premise: `${line.peek().trim()} (a ${scale.peek()} to simulate: a large cast with jobs, rivalries and secrets, and the places they move between)`,
          castCount: 6, placeCount: 5, withLore: true, withOutline: false, withOpening: false, signal: sig
        }));
        if (!project) return;
      } else if (pick.startsWith('starter:')) {
        project = await openStarter(app, STARTERS.find((s) => s.id === pick.slice(8)));
      } else {
        project = await app.store.get('projects', pick.slice(8));
      }
      if (!project || !(await fillWorld(app, project, scale.peek()))) return;
      const r = roleIds.includes(role.peek()) ? role.peek() : 'watch';
      createWorld(project, { scale: scale.peek(), role: r, mode: mode.peek(), seed: Date.now() >>> 0, activate: true });
      if (r === 'live') {
        const first = (project.codex || []).find(isChar);
        if (first) setRole(project, 'live', { charId: first.id });
      }
      const saved = await app.addProject(project);
      dlg && dlg.close();
      app.navigate(formatRoute('world', saved.id));
    } catch (err) {
      app.showError(err);
    } finally { busy.set(false); stage.set(''); }
  };
  const roleLabel = (r) => (r.id === 'lead' ? `Lead it (${leaderName(scale.get())})` : r.name);
  const option = (value, title, lineText) => h('button', {
    type: 'button', class: () => ['hs-option', source.get() === value && 'is-on'], 'aria-pressed': () => String(source.get() === value),
    dataset: { option: value }, onClick: () => source.set(value)
  }, h('strong', null, title), lineText ? h('span.dim', null, lineText) : null);
  dlg = Modal({
    title: 'Simulate a world', icon: 'globe', size: 'lg', class: 'hs-sheet',
    body: h('div.hs-body', null,
      h('p.dim', null, 'People with needs, jobs, secrets and grudges live on their own. Watch, step in as one of them, run the place, or play god.'),
      h('h3.hs-h', null, 'How big'),
      h('div.hs-scales', null, SCALES.map((s) => h('button', {
        type: 'button', class: () => ['hs-scale', scale.get() === s.id && 'is-on'], 'aria-pressed': () => String(scale.get() === s.id),
        dataset: { scale: s.id }, title: s.line, onClick: () => { scale.set(s.id); autoSource(); }
      }, s.name))),
      h('p.dim.hs-line', null, () => (SCALES.find((s) => s.id === scale.get()) || {}).line || ''),
      h('h3.hs-h', null, 'Your part'),
      h('div.hs-scales', null, SIM_ROLES.map((r) => h('button', {
        type: 'button', class: () => ['hs-scale', role.get() === r.id && 'is-on'], 'aria-pressed': () => String(role.get() === r.id),
        dataset: { role: r.id }, title: r.line, onClick: () => role.set(r.id)
      }, () => roleLabel(r)))),
      h('p.dim.hs-line', null, () => (SIM_ROLES.find((r) => r.id === role.get()) || {}).line || ''),
      h('h3.hs-h', null, 'Who lives there'),
      h('div.hs-options', null,
        () => h('div.hs-options-inner', null,
          [...startersFor(scale.get()), ...STARTERS.filter((s) => (s.scale || 'town') !== scale.get())].map((s) => option(`starter:${s.id}`, s.title, s.premise)),
          worlds.get().map((w) => option(`project:${w.id}`, w.title || 'Untitled', (w.index && w.index.premise) || 'one of your worlds')),
          option('new', 'Make a new one', 'Describe it in one line and the forge builds the people and places'))),
      () => (source.get() === 'new' ? TextInput({ value: line, placeholder: 'One line: "a failing ad agency in 1980s Tokyo"', ariaLabel: 'Describe the world', autofocus: true }) : null),
      h('h3.hs-h', null, 'Who runs the people'),
      Segmented({ value: mode, ariaLabel: 'Who runs the people', options: [
        { value: 'rules', label: 'Rules only: instant, free', hint: 'Thousands of moments a minute with no model calls' },
        { value: 'llm', label: 'The model directs', hint: 'Richer moments and real dialogue; each step is a model call' }
      ] })),
    actions: [
      { label: 'Cancel', variant: 'quiet' },
      { label: () => (busy.get() ? (stage.get() ? `Building: ${stage.get().slice(0, 40)}...` : 'Building...') : 'Bring it to life'), variant: 'primary', icon: 'play', onClick: () => { go(); return false; } }
    ]
  });
}

/**
 * Open a start sheet.
 * @param {object} app
 * @param {'chat'|'group'|'adventure'|'simulate'} kind
 */
export function openStart(app, kind) {
  if (kind === 'chat') return openChat(app);
  if (kind === 'group') return openGroup(app);
  if (kind === 'adventure') return openAdventure(app);
  if (kind === 'simulate') return openSimulate(app);
  return null;
}

/** The things to do, in the order Home shows them. */
/** Home's two groups of things to do (0.5.0): chatting apart from making a story or a world. */
export const START_GROUPS = [
  { id: 'chat', label: 'Chat', modes: ['chat', 'group', 'adventure'] },
  { id: 'story', label: 'Story and worlds', modes: ['write', 'simulate'] }
];

export const START_MODES = [
  { id: 'chat', icon: 'message', title: 'Chat', line: 'Talk one-on-one with any character: they answer with a face, a voice and a memory.' },
  { id: 'group', icon: 'users', title: 'Group chat', line: 'Several characters, one conversation. Each speaks for themself.' },
  { id: 'adventure', icon: 'swords', title: 'Adventure', line: 'A game master runs it: free-form, or an RPG with dice, a party and co-op on one screen.' },
  { id: 'write', icon: 'feather', title: 'Write a story', line: 'A novel from one line or one picture, with a co-writer for every sentence.' },
  { id: 'simulate', icon: 'globe', title: 'Simulate', line: 'A house, a company, a city, a country or a world that lives on. Watch it, live in it, run it or play god.' }
];


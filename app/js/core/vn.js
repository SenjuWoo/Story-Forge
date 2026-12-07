// Visual novel engine (SPEC 6.9): model script segments normalised into valid VNLines, a pure
// stage replay for the renderer, cursor movement and choices.

import { newVNScene, newVNLine, chapterText, msgText } from './schema.js';
import { truncateToTokens } from './util.js';
import { EXPRESSIONS } from '../data/visuals.js';
import { resolveEntry, normalizeName, clip } from './sim-names.js';

const TYPES = ['bg', 'music', 'enter', 'exit', 'say', 'narrate', 'choice', 'sfx', 'cg'];
const TYPE_ALIASES = {
  background: 'bg', scene: 'bg', location: 'bg', setting: 'bg', backdrop: 'bg',
  dialogue: 'say', dialog: 'say', line: 'say', speech: 'say', speak: 'say', talk: 'say', said: 'say',
  narration: 'narrate', narrator: 'narrate', description: 'narrate', describe: 'narrate', text: 'narrate', action: 'narrate',
  show: 'enter', appear: 'enter', join: 'enter', arrive: 'enter', leave: 'exit', hide: 'exit', depart: 'exit', exits: 'exit',
  choices: 'choice', options: 'choice', menu: 'choice', decision: 'choice', sound: 'sfx', effect: 'sfx', bgm: 'music', song: 'music',
  image: 'cg', illustration: 'cg', event: 'cg'
};
const POSITIONS = ['left', 'center', 'right'];
const POS_ALIASES = { centre: 'center', middle: 'center', mid: 'center', l: 'left', r: 'right', c: 'center' };
const EXPR_IDS = EXPRESSIONS.map((e) => e.id);
const NARRATOR = /^(narrator|narration|none|n\/a|-)$/i;

/** Small error with a stable code (empty | bad_choice | not_found). */
export class VNError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VNError';
    this.code = code;
  }
}

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : typeof v === 'object' ? '' : String(v));

function chars(project) {
  return arr(project && project.codex).filter((e) => e && e.type === 'character' && e.enabled !== false);
}

function locs(project) {
  return arr(project && project.codex).filter((e) => e && e.type === 'location' && e.enabled !== false);
}

/** Normalise a position word to left | center | right, or '' when unknown. */
export function normPosition(p) {
  const s = str(p).trim().toLowerCase();
  if (POSITIONS.includes(s)) return s;
  return POS_ALIASES[s] || (s.includes('left') ? 'left' : s.includes('right') ? 'right' : s.includes('cent') || s.includes('middle') ? 'center' : '');
}

/** Normalise an expression to an EXPRESSIONS id; unknown -> 'neutral' (empty stays ''). */
export function normExpression(e, { keepEmpty = false } = {}) {
  const s = str(e).trim().toLowerCase();
  if (!s) return keepEmpty ? '' : 'neutral';
  if (EXPR_IDS.includes(s)) return s;
  const hit = EXPRESSIONS.find((x) => s.includes(x.id) || s.includes(x.name.toLowerCase()));
  if (hit) return hit.id;
  const syn = { smile: 'happy', smiling: 'happy', joy: 'happy', grin: 'smug', cry: 'sad', crying: 'sad', upset: 'sad', mad: 'angry', furious: 'angry', shocked: 'surprised', shock: 'surprised', blush: 'flustered', embarrassed: 'flustered', scared: 'afraid', fear: 'afraid', frightened: 'afraid', aroused: 'heated', lustful: 'heated', sleepy: 'tired', exhausted: 'tired', calm: 'neutral' };
  for (const [k, v] of Object.entries(syn)) if (s.includes(k)) return v;
  return 'neutral';
}

function normType(raw) {
  const t = str(raw && raw.type).trim().toLowerCase();
  if (TYPES.includes(t)) return t;
  if (TYPE_ALIASES[t]) return TYPE_ALIASES[t];
  const opts = arr(raw && raw.options);
  if (opts.length) return 'choice';
  const name = str(raw && (raw.name || raw.speaker || raw.character)).trim();
  const text = str(raw && (raw.text || raw.line || raw.dialogue)).trim();
  if (text && name && !NARRATOR.test(name)) return 'say';
  if (text) return 'narrate';
  return '';
}

function keyOf(charId, name) {
  return charId || `name:${normalizeName(name)}`;
}

function freeSlot(taken, wanted) {
  if (wanted && !taken.has(wanted)) return wanted;
  for (const p of ['center', 'left', 'right']) if (!taken.has(p)) return p;
  return '';
}

/**
 * Pure stage replay up to `cursor` (inclusive). Never throws: odd lines are skipped.
 * A `say` by a character not on stage implies an enter at a free position; an enter for someone
 * already on stage updates their expression (and position when that slot is free).
 * @param {object} project
 * @param {object} scene
 * @param {number} [cursor] defaults to scene.cursor
 * @returns {{ bg: { locationId, visual, assetId }, cast: { charId, name, position, expression, speaking, assetId }[],
 *   line: object|null, isChoice: boolean, atEnd: boolean }}
 */
export function stageAt(project, scene, cursor) {
  const lines = arr(scene && scene.lines);
  const cur = Math.min(lines.length - 1, Math.floor(Number(cursor === undefined ? scene && scene.cursor : cursor) || 0));
  const codex = arr(project && project.codex);
  const byId = new Map();
  for (const e of codex) if (e && e.id) byId.set(e.id, e);
  const bg = { locationId: null, visual: '', assetId: null };
  const cast = new Map(); // key -> { charId, name, position, expression }
  const taken = () => new Set([...cast.values()].map((c) => c.position).filter(Boolean));
  const find = (l) => {
    const k = keyOf(l.charId, l.name);
    if (cast.has(k)) return k;
    if (!l.charId && l.name) {
      const n = normalizeName(l.name);
      for (const [key, c] of cast) if (normalizeName(c.name) === n) return key;
    }
    return null;
  };
  const enter = (l, expression) => {
    const k = keyOf(l.charId, l.name);
    const entry = l.charId ? byId.get(l.charId) : null;
    const t = taken();
    const pos = freeSlot(t, normPosition(l.position));
    cast.set(k, { charId: l.charId || null, name: (entry && entry.name) || str(l.name), position: pos, expression: normExpression(expression) });
  };
  for (let i = 0; i <= cur; i++) {
    const l = lines[i];
    if (!l || typeof l !== 'object') continue;
    try {
      switch (l.type) {
        case 'bg': {
          const loc = l.locationId ? byId.get(l.locationId) : null;
          bg.locationId = l.locationId || null;
          bg.visual = str(l.visual) || (loc && loc.fields && str(loc.fields.visual)) || str(l.name);
          bg.assetId = l.assetId || (loc && loc.imageAssetId) || null;
          break;
        }
        case 'enter': {
          const k = find(l);
          if (k) {
            const c = cast.get(k);
            if (l.expression) c.expression = normExpression(l.expression);
            const p = normPosition(l.position);
            if (p && p !== c.position && !taken().has(p)) c.position = p;
          } else if (l.charId || str(l.name).trim()) enter(l, l.expression);
          break;
        }
        case 'exit': {
          const k = find(l);
          if (k) cast.delete(k);
          break;
        }
        case 'say': {
          const k = find(l);
          if (k) {
            if (l.expression) cast.get(k).expression = normExpression(l.expression);
          } else if (l.charId) enter(l, l.expression);
          break;
        }
        default:
          break;
      }
    } catch {
      // A malformed line never breaks the replay.
    }
  }
  const line = cur >= 0 ? lines[cur] || null : null;
  const speakingKey = line && line.type === 'say' ? find(line) : null;
  const out = [...cast.entries()].map(([k, c]) => {
    const entry = c.charId ? byId.get(c.charId) : null;
    const ex = entry && entry.fields && entry.fields.expressions && typeof entry.fields.expressions === 'object' ? entry.fields.expressions : {};
    return { ...c, speaking: k === speakingKey, assetId: ex[c.expression] || ex.neutral || (entry && entry.imageAssetId) || null };
  });
  return { bg, cast: out, line, isChoice: !!(line && line.type === 'choice'), atEnd: cur >= lines.length - 1 };
}

/**
 * Move the cursor to the next line and return it; null at the end or while an unanswered choice
 * is showing.
 * @param {object} scene
 */
export function advance(scene) {
  const lines = arr(scene && scene.lines);
  const cur = Math.floor(Number(scene.cursor) || 0);
  const here = lines[cur];
  if (here && here.type === 'choice' && !Number.isInteger(here.chosen)) return null;
  if (cur + 1 >= lines.length) return null;
  scene.cursor = cur + 1;
  return lines[scene.cursor];
}

/**
 * Answer the choice at the cursor: records `chosen` (index) and the option text as the line's
 * `text`, follows an option's `next` (a line id) when set, and returns the chosen text for the next
 * generateSegment's `choiceText`.
 * @param {object} scene
 * @param {number} optionIndex
 * @returns {string}
 */
export function choose(scene, optionIndex) {
  const lines = arr(scene && scene.lines);
  const line = lines[Math.floor(Number(scene.cursor) || 0)];
  if (!line || line.type !== 'choice') throw new VNError('bad_choice', 'There is no choice to make here');
  const opt = arr(line.options)[optionIndex];
  if (!opt) throw new VNError('bad_choice', 'No such option');
  line.chosen = optionIndex;
  line.text = str(opt.text);
  if (opt.next) {
    const idx = lines.findIndex((l) => l && l.id === opt.next);
    if (idx >= 0) scene.cursor = idx;
  }
  return line.text;
}

function renderScript(project, scene, count) {
  const byId = new Map(arr(project && project.codex).map((e) => [e.id, e]));
  return arr(scene && scene.lines).slice(-count).map((l) => {
    const who = (l.charId && byId.get(l.charId) && byId.get(l.charId).name) || l.name;
    switch (l.type) {
      case 'say': return `${who}: ${l.text}`;
      case 'narrate': return l.text;
      case 'bg': return `[Scene: ${(l.locationId && byId.get(l.locationId) && byId.get(l.locationId).name) || l.name || l.visual}]`;
      case 'enter': return `[${who} enters]`;
      case 'exit': return `[${who} leaves]`;
      case 'choice': return `[Choice: ${arr(l.options).map((o) => o.text).join(' / ')}${l.text ? ` -> chose "${l.text}"` : ''}]`;
      default: return '';
    }
  }).filter(Boolean).join('\n');
}

/**
 * Turn loose model line objects into valid VNLines against the stage at the end of `scene`.
 * Exported for tests and for UIs that import scripts.
 * @param {object} project
 * @param {object} scene
 * @param {unknown} raw model value (array of loose objects; an object with `lines` is accepted)
 * @returns {object[]} VNLines (not yet appended)
 */
export function normalizeSegment(project, scene, raw) {
  const list = Array.isArray(raw) ? raw : arr(raw && (raw.lines || raw.script || raw.segment));
  const cs = chars(project);
  const ls = locs(project);
  const stage = stageAt(project, scene, arr(scene && scene.lines).length - 1);
  const onStage = new Map(stage.cast.map((c) => [keyOf(c.charId, c.name), { ...c, lastSpoke: -1 }]));
  const out = [];
  let choice = null;
  const taken = () => new Set([...onStage.values()].map((c) => c.position).filter(Boolean));
  const who = (name) => {
    const n = str(name).trim();
    if (!n || NARRATOR.test(n)) return { charId: null, name: '' };
    const e = resolveEntry(cs, n);
    return e ? { charId: e.id, name: e.name } : { charId: null, name: clip(n, 60) };
  };
  const findOn = (w) => {
    const k = keyOf(w.charId, w.name);
    if (onStage.has(k)) return k;
    return null;
  };
  const doEnter = (w, position, expression) => {
    let pos = freeSlot(taken(), normPosition(position));
    if (!pos) {
      // Stage full: the one who spoke least recently steps off to make room.
      const [k, c] = [...onStage.entries()].sort((a, b) => a[1].lastSpoke - b[1].lastSpoke)[0];
      out.push(newVNLine('exit', { charId: c.charId, name: c.name }));
      onStage.delete(k);
      pos = c.position || freeSlot(taken(), '');
    }
    const line = newVNLine('enter', { charId: w.charId, name: w.name, position: pos, expression: normExpression(expression) });
    out.push(line);
    onStage.set(keyOf(w.charId, w.name), { charId: w.charId, name: w.name, position: pos, expression: line.expression, lastSpoke: out.length });
  };
  for (const item of list) {
    const r = item && typeof item === 'object' ? item : (typeof item === 'string' && item.trim() ? { type: 'narrate', text: item } : null);
    if (!r) continue;
    const type = normType(r);
    const text = str(r.text || r.line || r.dialogue).trim().replace(/^["“]+|["”]+$/g, '').trim();
    const nameRaw = r.name || r.speaker || r.character;
    switch (type) {
      case 'bg': {
        const n = str(nameRaw || r.location || r.place).trim();
        const loc = resolveEntry(ls, n);
        const visual = str(r.visual).trim();
        if (!loc && !n && !visual) break;
        out.push(newVNLine('bg', loc
          ? { locationId: loc.id, name: loc.name, visual: visual || '' }
          : { locationId: null, name: n, visual: visual || n }));
        break;
      }
      case 'enter': {
        const w = who(nameRaw);
        if (!w.charId && !w.name) break;
        const k = findOn(w);
        if (k) {
          const c = onStage.get(k);
          const ex = normExpression(r.expression, { keepEmpty: true });
          if (ex && ex !== c.expression) {
            out.push(newVNLine('enter', { charId: w.charId, name: w.name, position: c.position, expression: ex }));
            c.expression = ex;
          }
          break;
        }
        doEnter(w, r.position, r.expression);
        break;
      }
      case 'exit': {
        const w = who(nameRaw);
        const k = findOn(w);
        if (!k) break;
        onStage.delete(k);
        out.push(newVNLine('exit', { charId: w.charId, name: w.name }));
        break;
      }
      case 'say': {
        if (!text) break;
        const w = who(nameRaw);
        if (!w.charId && !w.name) {
          out.push(newVNLine('narrate', { text }));
          break;
        }
        if (w.charId && !findOn(w)) doEnter(w, r.position, r.expression);
        const ex = normExpression(r.expression, { keepEmpty: true });
        const k = findOn(w);
        if (k) {
          onStage.get(k).lastSpoke = out.length;
          if (ex) onStage.get(k).expression = ex;
        }
        out.push(newVNLine('say', { charId: w.charId, name: w.name, text, expression: ex }));
        break;
      }
      case 'narrate':
        if (text) out.push(newVNLine('narrate', { text }));
        break;
      case 'choice': {
        const opts = arr(r.options).map((o) => (o && typeof o === 'object' ? str(o.text || o.label || o.option) : str(o)).trim())
          .filter(Boolean).slice(0, 4).map((t) => ({ text: clip(t, 200), next: null }));
        if (opts.length) choice = opts;
        break;
      }
      case 'music':
        if (text || str(nameRaw).trim()) out.push(newVNLine('music', { text: text || str(nameRaw).trim(), name: str(nameRaw).trim() }));
        break;
      case 'sfx':
        if (text || str(nameRaw).trim()) out.push(newVNLine('sfx', { text: text || str(nameRaw).trim() }));
        break;
      case 'cg': {
        const visual = str(r.visual).trim() || text;
        if (visual) out.push(newVNLine('cg', { visual, text: str(r.visual).trim() ? text : '' }));
        break;
      }
      default:
        break;
    }
  }
  if (choice) out.push(newVNLine('choice', { options: choice }));
  return out;
}

/**
 * A fresh scene that starts with one character already on stage (0.4.9): the VN tab's own
 * character-first start, mirroring Play's "New chat with…". The first advance writes the next
 * segment with that character in it.
 * @param {object} project
 * @param {object} entry a codex character entry
 * @returns {object} VNScene (not yet pushed into the project)
 */
export function sceneWithCharacter(project, entry) {
  const c = entry || {};
  void project;
  return newVNScene({
    title: c.name || 'Scene',
    lines: [newVNLine('enter', { charId: c.id || null, name: c.name || '' })],
    cursor: 0
  });
}

/**
 * Generate the next segment of lines for a scene and append them. The model's JSON lines are
 * normalised against the project's cast and places; advances the cursor past stage cues when the
 * scene was empty. Throws VNError('empty') when nothing usable came back.
 * @param {object} ctx
 * @param {object} project
 * @param {object} scene
 * @param {{ direction?: string, sourceText?: string, choiceText?: string, lines?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<object[]>} the appended VNLines
 */
export async function generateSegment(ctx, project, scene, { direction = '', sourceText = '', choiceText = '', lines = 14, signal } = {}) {
  const parts = [];
  if (sourceText && String(sourceText).trim()) parts.push(`SOURCE:\n${truncateToTokens(String(sourceText).trim(), 1500, { from: 'end' })}`);
  if (arr(scene.lines).length) parts.push(`THE SCENE SO FAR (latest lines):\n${renderScript(project, scene, 16)}`);
  if (choiceText && String(choiceText).trim()) parts.push(`The reader chose: "${String(choiceText).trim()}". Begin with what that choice leads to.`);
  const vars = {
    source: parts.join('\n\n'),
    direction: direction ? `Direction: ${String(direction).trim()}` : '',
    castNames: chars(project).slice(0, 16).map((c) => c.name).join(', ') || '(invent who is needed)',
    placeNames: locs(project).slice(0, 16).map((l) => l.name).join(', ') || '(describe one)',
    expressions: EXPR_IDS.join(', '),
    lines: Math.max(4, Math.min(40, Math.floor(Number(lines) || 14)))
  };
  const res = await ctx.run('vn.script', { project, vars, signal, tail: sourceText || undefined });
  const out = normalizeSegment(project, scene, res && (res.value ?? res.text));
  if (!out.length) throw new VNError('empty', 'The model returned no usable visual novel lines; try again');
  if (!Array.isArray(scene.lines)) scene.lines = [];
  scene.lines.push(...out);
  return out;
}

function addScene(project, scene) {
  if (!project.vn || typeof project.vn !== 'object') project.vn = { scenes: [], activeSceneId: null };
  if (!Array.isArray(project.vn.scenes)) project.vn.scenes = [];
  project.vn.scenes.push(scene);
  project.vn.activeSceneId = scene.id;
  return scene;
}

/**
 * New scene whose first segment adapts a chapter (its prose via chapterText). Added to
 * project.vn.scenes and made active only once the first segment succeeded.
 * @returns {Promise<object>} VNScene
 */
export async function sceneFromChapter(ctx, project, chapterId, opts = {}) {
  const chapter = arr(project && project.story && project.story.chapters).find((c) => c && c.id === chapterId);
  if (!chapter) throw new VNError('not_found', 'Chapter not found');
  const text = chapterText(chapter);
  const scene = newVNScene({ title: chapter.title || 'Visual novel', sourceLink: { type: 'chapter', id: chapter.id } });
  await generateSegment(ctx, project, scene, { ...opts, sourceText: text || opts.sourceText || '' });
  return addScene(project, scene);
}

/**
 * New scene adapting the last ~20 messages of a play session.
 * @returns {Promise<object>} VNScene
 */
export async function sceneFromSession(ctx, project, sessionId, opts = {}) {
  const session = arr(project && project.play && project.play.sessions).find((s) => s && s.id === sessionId);
  if (!session) throw new VNError('not_found', 'Session not found');
  const byId = new Map(arr(project.codex).map((e) => [e.id, e]));
  const player = (session.playerId && byId.get(session.playerId) && byId.get(session.playerId).name) || (session.persona && session.persona.name) || 'You';
  const text = arr(session.messages).filter((m) => m && m.role !== 'system').slice(-20).map((m) => {
    const t = msgText(m).trim();
    if (!t) return '';
    if (m.role === 'player') return `${player}: ${t}`;
    if (m.role === 'character' && m.charId && byId.get(m.charId)) return `${byId.get(m.charId).name}: ${t}`;
    return t;
  }).filter(Boolean).join('\n\n');
  const scene = newVNScene({ title: session.title || 'Visual novel', sourceLink: { type: 'session', id: session.id } });
  await generateSegment(ctx, project, scene, { ...opts, sourceText: text || opts.sourceText || session.scenario || '' });
  return addScene(project, scene);
}

// What makes a chat feel alive, without a DOM: the speaker's expression from the reply (rule first,
// optionally one cheap model call), the picture for that expression, the scene following a place
// named in the last turn, and when to illustrate on its own. SPEC 6.20.

import { getEntry, msgText } from './schema.js';
import { findTerms } from './prompt-render.js';
import { EXPRESSIONS, EXPRESSION_CUES, LIVE_DEFAULTS } from '../data/index.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * The live-chat switches of a session with the defaults filled (never stored).
 * @param {object} session
 * @returns {object} see LIVE_DEFAULTS
 */
export function liveOf(session) {
  const l = { ...LIVE_DEFAULTS, ...(isObj(session && session.live) ? session.live : {}) };
  if (!['messages', 'stage'].includes(l.layout)) l.layout = 'messages';
  if (!['off', 'every', 'scene'].includes(l.autoIllustrate)) l.autoIllustrate = 'off';
  l.illustrateEvery = Math.max(1, Math.min(50, Math.floor(Number(l.illustrateEvery) || 1)));
  return l;
}

/**
 * Change live-chat switches (merged into `session.live`).
 * @param {object} session
 * @param {object} patch
 * @returns {object} the filled switches
 */
export function setLive(session, patch = {}) {
  session.live = { ...(isObj(session.live) ? session.live : {}), ...patch };
  return liveOf(session);
}

const wordRe = (w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'giu');
const count = (hay, needle) => {
  if (!needle) return 0;
  if (/^[\p{L}\p{N}][\p{L}\p{N}\s'-]*$/u.test(needle)) return (hay.match(wordRe(needle.toLowerCase())) || []).length;
  let n = 0;
  let at = hay.indexOf(needle);
  while (at >= 0) { n++; at = hay.indexOf(needle, at + needle.length); }
  return n;
};

/**
 * Expression of a reply by rule: every expression id in `cues` scores its words (2 each), emoji (3)
 * and punctuation (1); the last third of the text counts double. Highest score wins (ties: the
 * order of EXPRESSIONS); no cue at all -> 'neutral'.
 * @param {string} text
 * @param {{ cues?: object }} [opts]
 * @returns {{ id: string, scores: Record<string, number> }}
 */
export function scoreExpression(text, { cues = EXPRESSION_CUES } = {}) {
  const t = String(text || '');
  const tail = t.slice(Math.floor(t.length * 2 / 3));
  const scores = {};
  for (const [id, c] of Object.entries(cues || {})) {
    let s = 0;
    for (const part of [t.toLowerCase(), tail.toLowerCase()]) {
      for (const w of c.words || []) s += 2 * count(part, String(w).toLowerCase());
      for (const e of c.emoji || []) s += 3 * count(part, e);
      for (const p of c.punct || []) s += count(part, p);
    }
    scores[id] = s;
  }
  const order = EXPRESSIONS.map((e) => e.id);
  let best = 'neutral';
  let top = 0;
  for (const id of [...order, ...Object.keys(scores).filter((k) => !order.includes(k))]) {
    if ((scores[id] || 0) > top) { top = scores[id]; best = id; }
  }
  return { id: best, scores };
}

/**
 * Read an expression id out of a model answer ("Happy.", "flustered") -> a built-in id or null.
 * @param {string} answer
 * @returns {string|null}
 */
export function readExpression(answer) {
  const a = str(answer).toLowerCase();
  if (!a) return null;
  const hit = EXPRESSIONS.find((e) => wordRe(e.id).test(a) || wordRe(e.name.toLowerCase()).test(a));
  return hit ? hit.id : null;
}

/**
 * Expression for a reply: the rule, or with `ask` one cheap model call (play.expression) that falls
 * back to the rule on any failure. Never rejects except on an abort.
 * @param {object} ctx
 * @param {object} project
 * @param {object} session
 * @param {object} msg a character message
 * @param {{ ask?: boolean, signal?: AbortSignal }} [opts]
 * @returns {Promise<string>}
 */
export async function chooseExpression(ctx, project, session, msg, { ask = false, signal } = {}) {
  const text = msgText(msg);
  const rule = scoreExpression(text).id;
  if (!ask || !ctx) return rule;
  const who = msg && msg.charId ? getEntry(project, msg.charId) : null;
  try {
    const r = await ctx.run('play.expression', {
      project, session, signal, vars: { speaker: who ? who.name : 'the speaker', expressions: EXPRESSIONS.map((e) => e.id).join(', '), text: text.slice(-1500) }
    });
    return readExpression(r.text) || rule;
  } catch (err) {
    if (err && err.code === 'aborted') throw err;
    return rule;
  }
}

/**
 * The picture for a character's expression: `fields.expressions[id]`, else the neutral sprite,
 * else the portrait, else null.
 * @param {object|null} entry
 * @param {string} [id]
 * @returns {string|null} asset id
 */
export function expressionAsset(entry, id) {
  if (!entry) return null;
  const ex = (entry.fields && isObj(entry.fields.expressions)) ? entry.fields.expressions : {};
  return (id && ex[id]) || ex.neutral || entry.imageAssetId || null;
}

/**
 * A codex place named in a text (its whole name or an alias, whole words), the last one named.
 * @param {object} project
 * @param {string} text
 * @param {{ exclude?: string|null }} [opts] a place id to ignore (the current one)
 * @returns {object|null}
 */
export function placeNamedIn(project, text, { exclude = null } = {}) {
  if (!str(text)) return null;
  let best = null;
  let bestPos = -1;
  for (const e of (project.codex || [])) {
    if (e.type !== 'location' || e.enabled === false || e.id === exclude) continue;
    const pos = findTerms(text, [e.name, ...(e.aliases || [])]);
    if (pos > bestPos) { best = e; bestPos = pos; }
  }
  return best;
}

/**
 * The scene follows a place named in the last turn (the newest message, and the player's message
 * before it): when it names a codex place other than the current one, `session.locationId`
 * changes. -> { from, to } (ids; give `from` back to undo) or null. Off when the chat's
 * `followPlace` switch is off.
 * @param {object} project
 * @param {object} session
 * @param {{ messages?: object[] }} [opts] the messages of the last turn (default: the newest two)
 * @returns {{ from: string|null, to: string }|null}
 */
export function followPlace(project, session, { messages } = {}) {
  if (!liveOf(session).followPlace) return null;
  const list = messages || ((session && session.messages) || []).slice(-2);
  const text = list.filter((m) => m && !m.hidden).map((m) => msgText(m)).join('\n');
  const place = placeNamedIn(project, text, { exclude: session.locationId || null });
  if (!place) return null;
  const from = session.locationId || null;
  session.locationId = place.id;
  return { from, to: place.id };
}

/**
 * Whether to illustrate on its own after a reply: 'every' -> every `illustrateEvery` replies;
 * 'scene' -> when the place changed this turn.
 * @param {object} session
 * @param {{ sceneChanged?: boolean }} [opts]
 * @returns {boolean}
 */
export function illustrateDue(session, { sceneChanged = false } = {}) {
  const l = liveOf(session);
  if (l.autoIllustrate === 'scene') return !!sceneChanged;
  if (l.autoIllustrate !== 'every') return false;
  const replies = ((session && session.messages) || []).filter((m) => m.role === 'character' || m.role === 'narrator').length;
  return replies > 0 && replies % l.illustrateEvery === 0;
}

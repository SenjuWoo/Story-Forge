// RPG mode (SPEC 6.23, docs/RPG.md): a game master with real rules on top of Play. Character
// sheets on the session, d20 checks rolled locally from a seed stored on the session (a retry or a
// regenerate is reproducible), a small adjudication call that decides whether an action rolls, a
// state line the GM writes at the end of each turn (parsed tolerantly, applied with clamping and
// level-ups, stripped from the shown text), hot-seat co-op in turns or rounds, and built-in
// scenarios that become projects. DOM-free; everything the UI and Home need is exported here.

import { newSession, newMsg, newEntry, newProject, msgText, touch } from './schema.js';
import { nowIso, createRng, deepClone, uid, isAbortError } from './util.js';
import { sessionHistory, resolveStack } from './prompt.js';
import { formatInput, formatProfileOf } from './prompt-render.js';
import { updateSessionSummary, transcript } from './memory.js';
import { looksCutOff, completeProse } from './context-text.js';
import { extractJson } from './json.js';
import { runPlayReply, markStaleAfter, keepReport } from './play.js';
import {
  RPG_RULES, RPG_COOP, RPG_MAX_PLAYERS, RPG_STATS, RPG_STAT_ALIASES, RPG_LEVEL_XP, RPG_DC, RPG_OUTCOMES, RPG_DOWN,
  RPG_ARCHETYPES, RPG_SCENARIOS, RPG_WAIT_ACTION
} from '../data/rpg.js';

export {
  RPG_RULES, RPG_COOP, RPG_MAX_PLAYERS, RPG_STATS, RPG_STAT_ALIASES, RPG_LEVEL_XP, RPG_DC, RPG_OUTCOMES, RPG_DOWN,
  RPG_ARCHETYPES, RPG_SCENARIOS, RPG_WAIT_ACTION
} from '../data/rpg.js';

/** Thrown by RPG functions. code: 'not_rpg' | 'empty_input' | 'no_player' | 'not_found' | 'bad_message'. */
export class RpgError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RpgError';
    this.code = code;
  }
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const int = (v, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : d; };
const clampInt = (v, lo, hi, d) => Math.max(lo, Math.min(hi, int(v, d)));
const aborted = (err, signal) => isAbortError(err) || !!(err && err.code === 'aborted') || !!(signal && signal.aborted);
const MAX_LEVEL = RPG_LEVEL_XP.length;
const LOG_CAP = 200;

function fnv(s) {
  let h = 0x811c9dc5;
  const t = String(s);
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Names compared loosely: no accents, no case, no punctuation, a trailing "'s" dropped. */
export function looseName(s) {
  return str(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’]s\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

// ---------- stats, archetypes, scenarios ----------

/** Modifier of a stat score: floor((score - 10) / 2). */
export function statMod(score) {
  return Math.floor((int(score, 10) - 10) / 2);
}

/** "+2" / "-1" / "+0". */
export function fmtMod(n) {
  return `${n >= 0 ? '+' : ''}${n}`;
}

/** The stat id a word names (Might, AGI, dexterity, "Perception" ...), or ''. */
export function statIdOf(word, { loose = true } = {}) {
  const w = looseName(word);
  if (!w) return '';
  for (const s of RPG_STATS) if (w === s.id || w === s.short.toLowerCase() || w === s.name.toLowerCase()) return s.id;
  for (const [id, words] of Object.entries(RPG_STAT_ALIASES)) if (words.includes(w)) return id;
  if (loose) for (const [id, words] of Object.entries(RPG_STAT_ALIASES)) if (words.some((x) => x.length > 3 && w.includes(x))) return id;
  return '';
}

/** @returns {object|null} */
export function archetypeById(id) {
  return RPG_ARCHETYPES.find((a) => a.id === id) || null;
}

/** @returns {object|null} */
export function scenarioById(id) {
  return RPG_SCENARIOS.find((s) => s.id === id) || null;
}

/** Level for an XP total (1..10). */
export function levelForXp(xp) {
  let level = 1;
  while (level < MAX_LEVEL && int(xp, 0) >= RPG_LEVEL_XP[level]) level++;
  return level;
}

/** XP needed for the next level, or null at the cap. */
export function nextLevelXp(level) {
  return level >= MAX_LEVEL ? null : RPG_LEVEL_XP[level];
}

// ---------- sheets and session state (normalisers mutate in place and return the object) ----------

/**
 * A character sheet, new or normalised in place: `{ id, name, archetypeId, charId, persona, stats,
 * hp, maxHp, level, xp, gold, inventory: [{ name, qty, note }], conditions: [], abilities: [{ name,
 * text }] }`. Missing values come from the archetype.
 * @param {object} [input] { name, archetypeId, charId?, persona?, stats?, ... }
 * @param {number} [index] for the default name
 * @returns {object}
 */
export function normSheet(input = {}, index = 0) {
  const p = isObj(input) ? input : {};
  const arch = archetypeById(p.archetypeId) || RPG_ARCHETYPES[0];
  const fresh = p.hp === undefined && p.maxHp === undefined;
  if (!str(p.id)) p.id = uid('pc_');
  p.name = str(p.name) || `Player ${index + 1}`;
  p.archetypeId = arch.id;
  p.charId = str(p.charId) || null;
  p.persona = str(p.persona);
  const stats = isObj(p.stats) ? p.stats : {};
  for (const s of RPG_STATS) stats[s.id] = clampInt(stats[s.id], 1, 30, arch.stats[s.id] || 10);
  for (const k of Object.keys(stats)) if (!RPG_STATS.some((s) => s.id === k)) delete stats[k];
  p.stats = stats;
  p.level = clampInt(p.level, 1, MAX_LEVEL, 1);
  p.xp = Math.max(0, int(p.xp, RPG_LEVEL_XP[p.level - 1] || 0));
  p.maxHp = clampInt(p.maxHp, 1, 999, arch.hp + statMod(stats.toughness));
  p.hp = clampInt(p.hp, 0, p.maxHp, p.maxHp);
  p.gold = Math.max(0, int(p.gold, arch.gold));
  const inv = Array.isArray(p.inventory) ? p.inventory : (fresh ? deepClone(arch.gear) : []);
  p.inventory = inv.filter((x) => isObj(x) || typeof x === 'string').map((x) => (typeof x === 'string' ? { name: x } : x))
    .map((x) => ({ ...x, name: str(x.name), qty: Math.max(1, int(x.qty, 1)), note: str(x.note) })).filter((x) => x.name);
  const conds = Array.isArray(p.conditions) ? p.conditions.map(str).filter(Boolean) : [];
  p.conditions = conds.filter((c, i) => conds.findIndex((d) => d.toLowerCase() === c.toLowerCase()) === i);
  const abil = Array.isArray(p.abilities) ? p.abilities : (fresh ? [deepClone(arch.ability)] : []);
  p.abilities = abil.filter((a) => isObj(a) || typeof a === 'string').map((a) => (typeof a === 'string' ? { name: a, text: '' } : { ...a, name: str(a.name), text: str(a.text) })).filter((a) => a.name);
  return p;
}

/**
 * The RPG state of a session, new or normalised in place: `{ rules, coop, party, quests, turn:
 * { order, index, round }, log, seed, rolls, pending, scenarioId }`.
 * @param {object} [input]
 * @returns {object}
 */
export function normRpg(input = {}) {
  const r = isObj(input) ? input : {};
  r.rules = RPG_RULES.some((x) => x.id === r.rules) ? r.rules : 'rpg';
  r.coop = RPG_COOP.some((x) => x.id === r.coop) ? r.coop : 'turns';
  r.party = (Array.isArray(r.party) ? r.party : []).filter(isObj).slice(0, RPG_MAX_PLAYERS).map((p, i) => normSheet(p, i));
  r.quests = (Array.isArray(r.quests) ? r.quests : []).filter(isObj).map((q) => {
    q.id = str(q.id) || uid('q_');
    q.title = str(q.title);
    q.status = ['active', 'done', 'failed'].includes(q.status) ? q.status : 'active';
    q.notes = str(q.notes);
    return q;
  }).filter((q) => q.title);
  const ids = r.party.map((p) => p.id);
  const t = isObj(r.turn) ? r.turn : {};
  const order = (Array.isArray(t.order) ? t.order : []).filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i);
  for (const id of ids) if (!order.includes(id)) order.push(id);
  t.order = order;
  t.index = order.length ? clampInt(t.index, 0, order.length - 1, 0) : 0;
  t.round = Math.max(1, int(t.round, 1));
  r.turn = t;
  r.log = (Array.isArray(r.log) ? r.log : []).filter(isObj).slice(-LOG_CAP);
  r.seed = Number.isFinite(Number(r.seed)) && r.seed !== null && r.seed !== '' ? (Number(r.seed) >>> 0) : fnv(uid('seed_'));
  r.rolls = Math.max(0, int(r.rolls, 0));
  r.pending = isObj(r.pending) ? r.pending : {};
  r.scenarioId = str(r.scenarioId) || null;
  return r;
}

/**
 * New RPG state for a session.
 * @param {{ rules?: string, coop?: string, players?: object[], quests?: object[], seed?: number, scenarioId?: string }} [opts]
 * @returns {object}
 */
export function newRpgState({ rules = 'rpg', coop = 'turns', players = [], quests = [], seed, scenarioId = null } = {}) {
  return normRpg({
    rules, coop, party: players.map((p) => ({ ...p })), quests: quests.map((q) => ({ ...q })),
    turn: { order: [], index: 0, round: 1 }, log: [], seed: seed === undefined ? undefined : seed, rolls: 0, pending: {}, scenarioId
  });
}

/** The session's RPG state (normalised in place), or null for a session without one. */
export function rpgOf(session) {
  if (!session || !isObj(session.rpg)) return null;
  return normRpg(session.rpg);
}

/** True when the session plays in RPG mode. */
export const isRpg = (session) => !!(session && isObj(session.rpg));

/** A party member by id. */
export function playerById(session, id) {
  const r = rpgOf(session);
  return r ? r.party.find((p) => p.id === id) || null : null;
}

/**
 * The party member a name means, loosely: full name, first name, accents and case ignored, one
 * typo allowed in names of four letters or more; "you" / "player" is `fallback`. Unknown -> null
 * (a monster's hp in the state line is dropped, never given to a player).
 * @param {object[]} party
 * @param {string} name
 * @param {object|null} [fallback]
 * @returns {object|null}
 */
export function matchPlayer(party, name, fallback = null) {
  const n = looseName(name);
  if (!n) return fallback;
  if (['you', 'player', 'me', 'self', 'the player', 'your character'].includes(n)) return fallback;
  const rows = (party || []).map((p) => ({ p, full: looseName(p.name), first: looseName(p.name).split(' ')[0] }));
  const hit = rows.find((x) => x.full === n) || rows.find((x) => x.first === n) || rows.find((x) => n.split(' ')[0] === x.first)
    || rows.find((x) => x.full.startsWith(n) && n.length >= 3) || rows.find((x) => n.startsWith(`${x.first} `));
  if (hit) return hit.p;
  if (n.length >= 4) {
    const near = rows.filter((x) => editDistance(x.first, n.split(' ')[0]) <= 1);
    if (near.length === 1) return near[0].p;
  }
  return null;
}

// ---------- turns ----------

/** Whose turn it is (hot-seat), or null with no party. */
export function activePlayer(session) {
  const r = rpgOf(session);
  if (!r || !r.party.length) return null;
  return r.party.find((p) => p.id === r.turn.order[r.turn.index]) || r.party[0];
}

/** Pass the turn to the next player; a new round starts after the last. -> the player now up. */
export function nextTurn(session) {
  const r = rpgOf(session);
  if (!r || !r.party.length) return null;
  r.turn.index += 1;
  if (r.turn.index >= r.turn.order.length) { r.turn.index = 0; r.turn.round += 1; }
  return activePlayer(session);
}

/** Make it this player's turn. -> the player or null. */
export function setTurn(session, playerId) {
  const r = rpgOf(session);
  if (!r) return null;
  const i = r.turn.order.indexOf(playerId);
  if (i < 0) return null;
  r.turn.index = i;
  return activePlayer(session);
}

// ---------- dice ----------

/** A DC clamped to 5..25 (default 12). */
export function clampDc(dc) {
  return clampInt(dc, RPG_DC.min, RPG_DC.max, 12);
}

/** Difficulty word for a DC ("hard"). */
export function dcWord(dc) {
  let word = RPG_DC.words[0][1];
  for (const [n, w] of RPG_DC.words) if (clampDc(dc) >= n) word = w;
  return word;
}

/**
 * Roll a d20 check for a player: d20 (two with advantage / disadvantage, the higher / lower kept)
 * plus the stat modifier against the DC. A natural 20 is a critical success, a natural 1 a critical
 * failure. The dice come from the session seed and its roll counter, so the same session rolls the
 * same numbers in the same order. The roll is added to `rpg.log`.
 * @param {object} session
 * @param {string} playerId
 * @param {string} stat a stat id or any word for one
 * @param {number} dc
 * @param {{ advantage?: 'none'|'advantage'|'disadvantage', why?: string }} [opts]
 * @returns {{ id, playerId, name, stat, mod, dc, dice: number[], kept, total, advantage, outcome: 'crit'|'success'|'fail'|'fumble', margin, why, n }}
 */
export function rollCheck(session, playerId, stat, dc, { advantage = 'none', why = '' } = {}) {
  const r = rpgOf(session);
  if (!r) throw new RpgError('not_rpg', 'This session is not an RPG session');
  const p = r.party.find((x) => x.id === playerId) || activePlayer(session);
  if (!p) throw new RpgError('no_player', 'Add a player first');
  const statId = statIdOf(stat) || 'might';
  const mod = statMod(p.stats[statId]);
  const adv = advantage === 'advantage' || advantage === 'disadvantage' ? advantage : 'none';
  const n = r.rolls;
  const rng = createRng(`${r.seed}:${n}`);
  r.rolls = n + 1;
  const a = 1 + rng.int(20);
  const dice = adv === 'none' ? [a] : [a, 1 + rng.int(20)];
  const kept = adv === 'advantage' ? Math.max(...dice) : adv === 'disadvantage' ? Math.min(...dice) : a;
  const target = clampDc(dc);
  const total = kept + mod;
  const outcome = kept === 20 ? 'crit' : kept === 1 ? 'fumble' : total >= target ? 'success' : 'fail';
  const roll = { id: uid('roll_'), playerId: p.id, name: p.name, stat: statId, mod, dc: target, dice, kept, total, advantage: adv, outcome, margin: total - target, why: str(why), n };
  r.log.push(roll);
  if (r.log.length > LOG_CAP) r.log.splice(0, r.log.length - LOG_CAP);
  return roll;
}

/** One line for the GM: "Mara, Agility check against DC 15 (hard): rolled 12 +3 = 15, success by 0." */
export function outcomeLine(roll) {
  if (!roll) return '';
  const s = RPG_STATS.find((x) => x.id === roll.stat);
  const adv = roll.advantage && roll.advantage !== 'none' ? ` with ${roll.advantage} (${roll.dice.join(' and ')})` : '';
  const how = roll.outcome === 'success' ? `success by ${roll.margin}` : roll.outcome === 'fail' ? `failure by ${-roll.margin}` : RPG_OUTCOMES[roll.outcome].line;
  return `${roll.name}, ${s ? s.name : roll.stat} check against DC ${roll.dc} (${dcWord(roll.dc)})${adv}: rolled ${roll.kept} ${fmtMod(roll.mod)} = ${roll.total}, ${how}.${roll.why ? ` (${roll.why})` : ''}`;
}

// ---------- adjudication ----------

const STAT_HINTS = [
  [/\b(attack|hit|punch|smash|break|force|lift|push|shove|grab|grapple|wrestle|bash|kick|swing|stab|slash|chop)\b/i, 'might'],
  [/\b(sneak|hide|climb|jump|dodge|shoot|aim|throw|pick|steal|pickpocket|run|flee|balance|tumble|catch|draw)\b/i, 'agility'],
  [/\b(endure|resist|hold my breath|drink|survive|withstand|hold on|push through)\b/i, 'toughness'],
  [/\b(hack|decode|decipher|study|recall|remember|cast|spell|repair|fix|disarm|analy[sz]e|research|craft|build|solve)\b/i, 'wits'],
  [/\b(search|look for|listen|spot|notice|sense|track|heal|treat|read (?:him|her|them)|inspect|examine)\b/i, 'insight'],
  [/\b(persuade|convince|lie|bluff|charm|seduce|flirt|intimidate|threaten|bribe|negotiate|command|perform|sing|deceive)\b/i, 'presence']
];

/** The stat an action most likely uses, by its words ('' when nothing fits). */
export function statForAction(text) {
  for (const [re, id] of STAT_HINTS) if (re.test(String(text || ''))) return id;
  return '';
}

/**
 * Read an adjudication answer tolerantly: a JSON object, JSON text with junk around it, or plain
 * words ("yes, Agility, DC 14"). Anything unreadable means "no roll". -> `{ roll, stat, dc,
 * advantage, why }`.
 * @param {unknown} value
 * @param {{ action?: string }} [opts]
 * @returns {{ roll: boolean, stat: string, dc: number, advantage: string, why: string }}
 */
export function parseAdjudication(value, { action = '' } = {}) {
  const none = { roll: false, stat: '', dc: 0, advantage: 'none', why: '' };
  let v = value;
  if (typeof v === 'string') {
    const parsed = extractJson(v);
    if (parsed.ok && isObj(parsed.value)) v = parsed.value;
    else {
      const t = v.toLowerCase();
      if (!t.trim()) return none;
      const no = /\b(no roll|no check|not needed|false|no)\b/.test(t) && !/\b(yes|true|roll:\s*true)\b/.test(t);
      const dcm = /\bdc\s*[:=]?\s*(\d{1,2})\b/.exec(t) || /\b(\d{1,2})\b/.exec(t);
      const statWord = (t.match(/[a-z]+/g) || []).map((x) => statIdOf(x, { loose: false })).find(Boolean) || '';
      if (no || (!dcm && !statWord)) return none;
      v = { roll: true, stat: statWord, dc: dcm ? Number(dcm[1]) : 12, advantage: /disadvantage/.test(t) ? 'disadvantage' : /advantage/.test(t) ? 'advantage' : 'none' };
    }
  }
  if (Array.isArray(v)) v = v.find(isObj);
  if (!isObj(v)) return none;
  const rv = v.roll;
  let roll = rv === true || /^(true|yes|y|1|roll|needed|required)$/i.test(str(rv));
  if (rv === undefined && (v.dc !== undefined || v.stat)) roll = true;
  if (!roll) return { ...none, why: str(v.why) };
  const stat = statIdOf(v.stat) || statForAction(action) || 'might';
  const dcNum = /(\d+)/.exec(str(v.dc));
  const dc = clampDc(dcNum ? Number(dcNum[1]) : 12);
  const a = str(v.advantage).toLowerCase();
  const advantage = /dis/.test(a) ? 'disadvantage' : /adv/.test(a) ? 'advantage' : 'none';
  return { roll: true, stat, dc, advantage, why: str(v.why).slice(0, 140) };
}

/**
 * Does this action roll? One small JSON call (rpg.adjudicate, utility role, no retry). A failed,
 * empty or unreadable answer is "no roll", never an error; a stop is rethrown.
 * @returns {Promise<{ roll: boolean, stat: string, dc: number, advantage: string, why: string, error?: string }>}
 */
export async function adjudicate(ctx, project, session, { player, text, signal } = {}) {
  const recent = (session.messages || []).filter((m) => !m.hidden).slice(-3).map((m) => msgText(m)).join('\n').slice(-700);
  const arch = player ? archetypeById(player.archetypeId) : null;
  try {
    const r = await ctx.run('rpg.adjudicate', {
      project, session, signal, retries: 0,
      vars: {
        actor: player ? `${player.name}${arch ? ` (${arch.name.toLowerCase()})` : ''}` : 'The player',
        action: str(text), stats: RPG_STATS.map((s) => s.name).join(', '), recent: recent || '(the adventure has just begun)'
      }
    });
    return parseAdjudication(r.value !== undefined && r.value !== null ? r.value : r.text, { action: text });
  } catch (err) {
    if (aborted(err, signal)) throw err;
    if (err && err.raw) {
      const loose = parseAdjudication(String(err.raw), { action: text });
      if (loose.roll) return loose;
    }
    return { roll: false, stat: '', dc: 0, advantage: 'none', why: '', error: (err && err.message) || 'no answer' };
  }
}

// ---------- the state line ----------

const KEY_ALIASES = {
  hp: ['hp', 'health', 'hit points', 'hitpoints', 'damage', 'heal', 'life', 'wounds'],
  xp: ['xp', 'exp', 'experience'],
  gold: ['gold', 'money', 'coins', 'coin', 'credits', 'cash', 'silver', 'gp', 'funds', 'loot gold'],
  item: ['item', 'items', 'inventory', 'inv', 'gear', 'loot', 'equipment', 'object'],
  cond: ['cond', 'condition', 'conditions', 'status', 'effect', 'effects', 'state'],
  quest: ['quest', 'quests', 'task', 'objective', 'goal', 'mission'],
  level: ['level', 'lvl', 'lv']
};

function keyOf(word) {
  const w = looseName(word);
  for (const [k, list] of Object.entries(KEY_ALIASES)) if (list.includes(w)) return k;
  return '';
}

const STATE_KEYS_RE = /\b(hp|health|xp|exp|experience|gold|money|coins|credits|item|items|inventory|loot|gear|cond|condition|status|quest|quests|level)\b\s*[:=]/i;

/**
 * Find the GM's state line: the last `[[...]]` (an unclosed one at the very end counts), else a
 * last line in single brackets that names a state key. -> `{ text, entries: [{ key, value }],
 * found, raw }`; `text` is the reply without it (and without leftover wrappers such as a code
 * fence or "State:"). A reply without a state line comes back unchanged with no entries.
 * @param {string} text
 */
export function parseStateBlock(text) {
  const t = String(text || '');
  let start = -1;
  let end = -1;
  let body = null;
  const i = t.lastIndexOf('[[');
  if (i >= 0) {
    const j = t.indexOf(']]', i);
    const inner = t.slice(i + 2, j < 0 ? t.length : j);
    if (j >= 0 || !/\n\s*\S/.test(inner)) { body = inner; start = i; end = j < 0 ? t.length : j + 2; }
  }
  if (body === null) {
    const lines = t.replace(/\s+$/, '').split('\n');
    const last = lines[lines.length - 1] || '';
    const m = /^\W*\[([^[\]]*)\]\W*$/.exec(last);
    if (m && STATE_KEYS_RE.test(m[1])) { body = m[1]; start = t.lastIndexOf(last); end = start + last.length; }
  }
  if (body === null || (!STATE_KEYS_RE.test(body) && body.trim())) return { text: t.trim(), entries: [], found: false, raw: '' };
  let rest = (t.slice(0, start) + t.slice(end)).replace(/\s+$/, '');
  // Leftovers of the line the block sat on: a code fence, bold markers, a "State:" label.
  for (let k = 0; k < 3; k++) rest = rest.replace(/\n?[ \t]*(?:```\w*|\*\*|__|(?:state(?: line)?|changes|status)\s*:?)[ \t]*$/i, '').replace(/\s+$/, '');
  const entries = [];
  for (const part of body.split(/[;\n|]+/)) {
    const p = part.trim();
    if (!p) continue;
    let m = /^([A-Za-z][A-Za-z ]{0,20}?)\s*[:=]\s*(.*)$/.exec(p);
    if (!m) m = /^(hp|xp|gold|item|cond|quest|level)\s+(.*)$/i.exec(p);
    if (!m) continue;
    const key = keyOf(m[1]);
    if (key && str(m[2])) entries.push({ key, value: str(m[2]) });
  }
  return { text: rest.trim(), entries, found: true, raw: body };
}

// "Mara -4", "-4", "all +2", "Mara 4/12", "to 6"
function namedNumber(s) {
  const m = /^(.*?)\s*([+\-−–]?)\s*(\d+)\s*(?:\/\s*\d+)?\s*(?:hp|xp|gold|points?)?\s*$/i.exec(s.replace(/\bto\b/i, '='));
  if (!m) return null;
  const sign = m[2] === '+' ? 1 : m[2] ? -1 : 0;
  const set = /\//.test(s) || /=/.test(m[1]);
  return { name: m[1].replace(/[=:]\s*$/, '').trim(), sign, n: Number(m[3]), set };
}

// "Mara +Rusty key", "+2 Arrows", "-Torch x2", "Rusty key", "Mara gains a rope"
function namedThing(s, party) {
  let name = '';
  let sign = 1;
  let thing = s.trim();
  const verb = /^(.*?)\b(gains?|gets?|finds?|found|receives?|takes?|picks? up|loses?|lost|uses?|used|drops?|dropped|spends?|spent|gives? away)\b\s*(.+)$/i.exec(thing);
  const signed = /^(.*?)(?:^|\s)([+\-−–])\s*(.+)$/.exec(thing);
  if (verb) {
    name = verb[1].trim();
    sign = /^(lo|us|dr|sp|gi)/i.test(verb[2]) ? -1 : 1;
    thing = verb[3];
  } else if (signed) {
    name = signed[1].trim();
    sign = signed[2] === '+' ? 1 : -1;
    thing = signed[3];
  }
  if (name && !matchPlayer(party, name) && !/^(you|player)$/i.test(name)) return { dropped: true, name };
  let qty = 1;
  let m = /^(\d+)\s*[x×]?\s+(.+)$/.exec(thing);
  if (m) { qty = Number(m[1]); thing = m[2]; } else {
    m = /^(.+?)\s*(?:[x×]\s*(\d+)|\((\d+)\))$/.exec(thing);
    if (m) { qty = Number(m[2] || m[3]); thing = m[1]; }
  }
  thing = thing.replace(/^(a|an|the|some)\s+/i, '').trim();
  return { name, sign, qty: Math.max(1, qty), thing };
}

const sameThing = (a, b) => {
  const x = looseName(a).replace(/s$/, '');
  const y = looseName(b).replace(/s$/, '');
  return !!x && x === y;
};

function grantXp(p, n, changes) {
  p.xp = Math.max(0, p.xp + n);
  const arch = archetypeById(p.archetypeId) || RPG_ARCHETYPES[0];
  while (p.level < MAX_LEVEL && p.xp >= RPG_LEVEL_XP[p.level]) {
    p.level += 1;
    const growth = Math.max(1, arch.hpGrowth + statMod(p.stats.toughness));
    p.maxHp += growth;
    p.hp = Math.min(p.maxHp, p.hp + growth);
    changes.push({ kind: 'level', playerId: p.id, name: p.name, delta: 1, tone: 'ok', text: `${p.name} reached level ${p.level} (+${growth} max HP)` });
  }
}

function syncDown(p, changes) {
  const down = p.conditions.findIndex((c) => c.toLowerCase() === RPG_DOWN.toLowerCase());
  if (p.hp <= 0 && down < 0) {
    p.conditions.push(RPG_DOWN);
    changes.push({ kind: 'cond', playerId: p.id, name: p.name, tone: 'danger', text: `${p.name} is down` });
  } else if (p.hp > 0 && down >= 0) {
    p.conditions.splice(down, 1);
    changes.push({ kind: 'cond', playerId: p.id, name: p.name, tone: 'ok', text: `${p.name} is back up` });
  }
}

/**
 * Apply the GM's state line to the session: HP (0..max; 0 sets "Down", it never ends the game),
 * XP (shared by the party when no name is given; level-ups grow max HP), gold (never below 0),
 * items (quantities merge by loose name), conditions and quests. Names match loosely; an entry for
 * someone outside the party is dropped. Unnamed HP, gold, items and conditions go to the first of
 * `actorIds` (else the player whose turn it is). Never throws on a bad line.
 * @param {object} session
 * @param {string} text the GM's reply
 * @param {{ actorIds?: string[] }} [opts]
 * @returns {{ text: string, changes: { kind: string, playerId?: string, name?: string, delta?: number, tone: string, text: string }[], found: boolean }}
 */
export function applyStateBlock(session, text, { actorIds = [] } = {}) {
  const parsed = parseStateBlock(text);
  const r = rpgOf(session);
  const changes = [];
  if (!r || !parsed.entries.length) return { text: parsed.text, changes, found: parsed.found };
  const party = r.party;
  const first = actorIds.map((id) => party.find((p) => p.id === id)).find(Boolean) || activePlayer(session) || party[0] || null;
  const targets = (name, whenEmpty) => {
    const n = looseName(name);
    if (!n) return whenEmpty;
    if (['all', 'party', 'everyone', 'the party', 'all players', 'group', 'team', 'us'].includes(n)) return party.slice();
    const p = matchPlayer(party, name, first);
    return p ? [p] : [];
  };
  for (const { key, value } of parsed.entries) {
    try {
      if (key === 'hp' || key === 'xp' || key === 'gold' || key === 'level') {
        for (const part of value.split(/\s*,\s*|\s+and\s+/)) {
          const nn = namedNumber(part);
          if (!nn) continue;
          const who = targets(nn.name, key === 'xp' ? party.slice() : (first ? [first] : []));
          for (const p of who) {
            if (key === 'hp') {
              const before = p.hp;
              const delta = nn.set ? nn.n - p.hp : (nn.sign === 0 ? -nn.n : nn.sign * nn.n);
              p.hp = Math.max(0, Math.min(p.maxHp, p.hp + delta));
              const d = p.hp - before;
              if (d) changes.push({ kind: 'hp', playerId: p.id, name: p.name, delta: d, tone: d < 0 ? 'danger' : 'ok', text: `${p.name} ${fmtMod(d)} HP` });
              syncDown(p, changes);
            } else if (key === 'xp') {
              const d = nn.sign < 0 ? -nn.n : nn.n;
              if (!d) continue;
              changes.push({ kind: 'xp', playerId: p.id, name: p.name, delta: d, tone: 'accent', text: `${p.name} ${fmtMod(d)} XP` });
              grantXp(p, d, changes);
            } else if (key === 'gold') {
              const before = p.gold;
              p.gold = Math.max(0, nn.set ? nn.n : p.gold + (nn.sign < 0 ? -nn.n : nn.n));
              const d = p.gold - before;
              if (d) changes.push({ kind: 'gold', playerId: p.id, name: p.name, delta: d, tone: d < 0 ? 'warn' : 'gold', text: `${p.name} ${fmtMod(d)} gold` });
            } else if (key === 'level' && nn.sign > 0) {
              const want = Math.min(MAX_LEVEL, p.level + nn.n);
              if (want > p.level) grantXp(p, RPG_LEVEL_XP[want - 1] - p.xp, changes);
            }
          }
        }
      } else if (key === 'item' || key === 'cond') {
        for (const part of value.split(/\s*,\s*(?=[+\-−–]|\S+\s+[+\-−–])/)) {
          const t = namedThing(part, party);
          if (t.dropped || !t.thing) continue;
          const who = targets(t.name, first ? [first] : []);
          for (const p of who) {
            if (key === 'item') {
              const have = p.inventory.find((x) => sameThing(x.name, t.thing));
              if (t.sign > 0) {
                if (have) have.qty += t.qty; else p.inventory.push({ name: t.thing, qty: t.qty, note: '' });
                changes.push({ kind: 'item', playerId: p.id, name: p.name, delta: t.qty, tone: 'ok', text: `${p.name} +${t.qty > 1 ? `${t.qty} ` : ''}${t.thing}` });
              } else if (have) {
                have.qty -= t.qty;
                if (have.qty <= 0) p.inventory.splice(p.inventory.indexOf(have), 1);
                changes.push({ kind: 'item', playerId: p.id, name: p.name, delta: -t.qty, tone: 'warn', text: `${p.name} -${t.qty > 1 ? `${t.qty} ` : ''}${have.name}` });
              }
            } else {
              const at = p.conditions.findIndex((c) => sameThing(c, t.thing));
              if (t.sign > 0 && at < 0) {
                p.conditions.push(t.thing.replace(/^./, (c) => c.toUpperCase()));
                changes.push({ kind: 'cond', playerId: p.id, name: p.name, tone: 'warn', text: `${p.name}: ${t.thing}` });
              } else if (t.sign < 0 && at >= 0) {
                const gone = p.conditions.splice(at, 1)[0];
                changes.push({ kind: 'cond', playerId: p.id, name: p.name, tone: 'ok', text: `${p.name}: no longer ${gone.toLowerCase()}` });
              }
            }
          }
        }
      } else if (key === 'quest') {
        let v = value;
        let status = 'active';
        let m;
        if ((m = /^(?:done|complete[d]?|finished|solved)\s*[:\-]?\s*(.+)$/i.exec(v)) || (m = /^(.+?)\s*[:\-(]?\s*(?:done|complete[d]?|finished|solved)\)?$/i.exec(v))) { status = 'done'; v = m[1]; } else if ((m = /^(?:fail(?:ed)?|lost|abandon(?:ed)?)\s*[:\-]?\s*(.+)$/i.exec(v)) || (m = /^(.+?)\s*[:\-(]?\s*(?:fail(?:ed)?)\)?$/i.exec(v))) { status = 'failed'; v = m[1]; } else if ((m = /^[\-−–]\s*(.+)$/.exec(v))) { status = 'failed'; v = m[1]; } else if ((m = /^(?:\+|new\s*:?)\s*(.+)$/i.exec(v))) { v = m[1]; }
        const title = str(v).replace(/^["“']|["”']$/g, '');
        if (!title) continue;
        const lt = looseName(title);
        const q = r.quests.find((x) => looseName(x.title) === lt) || r.quests.find((x) => lt.length > 4 && (looseName(x.title).includes(lt) || lt.includes(looseName(x.title))));
        if (status === 'active') {
          if (!q) {
            r.quests.push({ id: uid('q_'), title, status: 'active', notes: '' });
            changes.push({ kind: 'quest', tone: 'accent', text: `New quest: ${title}` });
          } else if (q.status !== 'active') { q.status = 'active'; changes.push({ kind: 'quest', tone: 'accent', text: `Quest again: ${q.title}` }); }
        } else if (q && q.status !== status) {
          q.status = status;
          changes.push({ kind: 'quest', tone: status === 'done' ? 'ok' : 'danger', text: `Quest ${status === 'done' ? 'done' : 'failed'}: ${q.title}` });
        } else if (!q) {
          r.quests.push({ id: uid('q_'), title, status, notes: '' });
          changes.push({ kind: 'quest', tone: status === 'done' ? 'ok' : 'danger', text: `Quest ${status === 'done' ? 'done' : 'failed'}: ${title}` });
        }
      }
    } catch { /* one bad entry never stops the rest */ }
  }
  return { text: parsed.text, changes, found: parsed.found };
}

// ---------- the sheet the GM sees ----------

/**
 * Compact party and quest state for the GM's context, every turn, within `maxChars`: ability texts
 * shrink to their names first, then gear lists, then the line is cut.
 * @param {object} session
 * @param {{ maxChars?: number, actorIds?: string[] }} [opts]
 * @returns {string}
 */
export function sheetSummary(session, { maxChars = 1800, actorIds } = {}) {
  const r = rpgOf(session);
  if (!r || !r.party.length) return '';
  const acting = (actorIds && actorIds.length ? actorIds : [activePlayer(session) && activePlayer(session).id]).map((id) => r.party.find((p) => p.id === id)).filter(Boolean);
  const build = (level) => {
    const lines = [`Round ${r.turn.round}.${acting.length ? ` Acting now: ${acting.map((p) => p.name).join(', ')}.` : ''}`];
    for (const p of r.party) {
      const arch = archetypeById(p.archetypeId);
      const stats = RPG_STATS.map((s) => `${s.short} ${p.stats[s.id]} (${fmtMod(statMod(p.stats[s.id]))})`).join(' ');
      const gearList = p.inventory.map((x) => `${x.name}${x.qty > 1 ? ` x${x.qty}` : ''}`);
      const gear = level >= 2 ? gearList.slice(0, 5).join(', ') + (gearList.length > 5 ? ', ...' : '') : gearList.join(', ');
      const abil = p.abilities.map((a) => (level >= 1 || !a.text ? a.name : `${a.name}: ${a.text}`)).join('; ');
      lines.push(`- ${p.name} (${arch ? arch.name : p.archetypeId}, level ${p.level}): HP ${p.hp}/${p.maxHp}, XP ${p.xp}, gold ${p.gold}. ${stats}.`
        + `${gear ? ` Gear: ${gear}.` : ''}${p.conditions.length ? ` Conditions: ${p.conditions.join(', ')}.` : ''}${abil ? ` Ability: ${abil}.` : ''}${p.persona && level < 1 ? ` ${p.persona}` : ''}`);
    }
    const qs = r.quests.filter((q) => q.status === 'active' || level < 2);
    lines.push(`Quests: ${qs.length ? qs.map((q) => `${q.title} (${q.status})`).join('; ') : 'none yet'}.`);
    return lines.join('\n');
  };
  for (let level = 0; level < 3; level++) {
    const s = build(level);
    if (s.length <= maxChars) return s;
  }
  return `${build(2).slice(0, Math.max(0, maxChars - 1))}…`;
}

/** "Mara", "Mara and Kel", "Mara, Kel and Ines". */
export function partyLabel(names) {
  const list = (names || []).filter(Boolean);
  if (list.length <= 1) return list[0] || 'You';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function partyText(r) {
  return r.party.map((p) => {
    const arch = archetypeById(p.archetypeId);
    return `${p.name}, ${arch ? arch.name.toLowerCase() : 'adventurer'}${p.persona ? `: ${p.persona}` : ''}`;
  }).join('\n');
}

// ---------- projects from scenarios ----------

/**
 * A ready-to-save project for a built-in scenario: title, premise, world, rating, genres, and its
 * NPCs, places and lore in the Codex (places linked in order). Nothing needs saving first.
 * `project.ext.rpg.scenarioId` remembers the scenario so "this world" opens with its situation.
 * @param {string} scenarioId
 * @param {{ title?: string, ratingId?: string }} [opts]
 * @returns {object} Project
 */
export function newRpgProject(scenarioId, opts = {}) {
  const sc = scenarioById(scenarioId) || RPG_SCENARIOS[0];
  const chars = sc.npcs.map((n) => newEntry('character', {
    name: n.name, summary: n.summary, tags: ['rpg', 'npc'],
    fields: { age: n.age, pronouns: n.pronouns, role: n.role, occupation: n.occupation, appearance: n.appearance, personality: n.personality, voice: n.voice }
  }));
  const places = sc.places.map((p) => newEntry('location', {
    name: p.name, summary: p.summary, tags: ['rpg'], fields: { kind: p.kind, description: p.description }
  }));
  places.forEach((p, i) => {
    p.fields.links = [places[i - 1], places[i + 1]].filter(Boolean).map((x) => x.id);
  });
  const lore = (sc.lore || []).map((l) => newEntry('lore', { name: l.name, keys: l.keys || [], body: l.body, summary: l.body.split('. ')[0], tags: ['rpg'] }));
  const quest = newEntry('lore', { name: `Quest: ${sc.quest.title}`, keys: ['quest'], body: `${sc.quest.title}. ${sc.quest.notes}`, summary: sc.quest.title, tags: ['rpg', 'quest'] });
  const project = newProject({
    title: str(opts.title) || sc.title,
    premise: sc.premise,
    logline: sc.premise,
    world: { ...sc.world, themes: [] },
    codex: [...chars, ...places, ...lore, quest],
    settings: { genreIds: sc.genreIds.slice(), ratingId: str(opts.ratingId) || sc.ratingId }
  });
  project.ext = { ...(isObj(project.ext) ? project.ext : {}), rpg: { scenarioId: sc.id } };
  return project;
}

/** The scenario a project was made from, or null. */
export function projectScenario(project) {
  const id = project && isObj(project.ext) && isObj(project.ext.rpg) ? project.ext.rpg.scenarioId : null;
  return id ? scenarioById(id) : null;
}

// ---------- snapshots (regenerate and swipe follow the state) ----------

const snapshot = (r) => ({ party: deepClone(r.party), quests: deepClone(r.quests) });

function restore(session, snap) {
  if (!snap || !Array.isArray(snap.party)) return;
  const r = rpgOf(session);
  // In place: a sheet object the panel holds stays the same object.
  r.party = deepClone(snap.party).map((p) => {
    const have = r.party.find((x) => x.id === p.id);
    if (!have) return p;
    for (const k of Object.keys(have)) delete have[k];
    return Object.assign(have, p);
  });
  r.quests = deepClone(snap.quests || []);
  normRpg(r);
}

// Only the newest reply keeps its snapshots: older ones are text-only when regenerated.
function pruneSnapshots(session, keepId) {
  for (const m of session.messages || []) {
    if (m.id === keepId) continue;
    if (m.rpgBefore) delete m.rpgBefore;
    for (const v of m.versions || []) if (v && isObj(v.rpg) && v.rpg.after) delete v.rpg.after;
  }
}

/**
 * After a swipe: when this is the newest reply and its shown version kept its state, the party and
 * quests follow that version. -> true when the state changed.
 * @param {object} session
 * @param {object} msg
 * @returns {boolean}
 */
export function syncRpgVersion(session, msg) {
  if (!isRpg(session) || !msg) return false;
  const msgs = session.messages || [];
  if (msgs[msgs.length - 1] !== msg) return false;
  const v = msg.versions && msg.versions[msg.active];
  if (!v || !isObj(v.rpg) || !v.rpg.after) return false;
  restore(session, v.rpg.after);
  return true;
}

/** The change lines of a message's shown version (for the chips under a GM reply). */
export function changesOf(msg) {
  const v = msg && msg.versions && msg.versions[msg.active];
  return v && isObj(v.rpg) && Array.isArray(v.rpg.changes) ? v.rpg.changes : [];
}

// ---------- the GM ----------

// Streams the GM's words but holds back the state line (from "[[" on) so it never flashes.
function blockFilter(onDelta) {
  if (!onDelta) return undefined;
  let hold = '';
  let stopped = false;
  return (chunk) => {
    if (stopped) return;
    const buf = hold + String(chunk || '');
    hold = '';
    const i = buf.indexOf('[[');
    if (i >= 0) {
      stopped = true;
      if (i > 0) onDelta(buf.slice(0, i));
      return;
    }
    if (buf.endsWith('[')) { hold = '['; if (buf.length > 1) onDelta(buf.slice(0, -1)); } else if (buf) onDelta(buf);
  };
}

function version(res, text, extra = {}) {
  return { text, ts: nowIso(), model: res.model || '', ...extra };
}

/**
 * One GM narration for the given player messages (their rolls already on them), or the party
 * waiting when there are none. Applies the state line unless `apply` is false. -> `{ text,
 * changes, model, report }`.
 */
async function narrate(ctx, project, session, { actions = [], history, signal, onDelta, onStatus, generationType, apply = true } = {}) {
  const r = rpgOf(session);
  const actorIds = actions.map((m) => m.rpgPlayerId).filter(Boolean).filter((id, i, a) => a.indexOf(id) === i);
  const actors = actorIds.map((id) => r.party.find((p) => p.id === id)).filter(Boolean);
  const actorNames = actors.length ? actors.map((p) => p.name) : r.party.map((p) => p.name);
  const others = r.party.filter((p) => actors.length && !actors.includes(p)).map((p) => p.name);
  const fmtProfile = (() => { try { return formatProfileOf(resolveStack(ctx.presets, project, null, session, 'rpg.turn')); } catch { return 'generic'; } })();
  const lines = actions.map((m) => formatInput(msgText(m), m.inputMode || 'do', str(m.name) || 'The player', fmtProfile));
  const rolls = actions.flatMap((m) => (Array.isArray(m.rolls) ? m.rolls : []));
  const isRules = r.rules === 'rpg';
  const vars = {
    actions: lines.length ? lines.join('\n') : RPG_WAIT_ACTION,
    actors: partyLabel(actorNames),
    others: partyLabel(others) === 'You' ? '' : partyLabel(others)
  };
  if (isRules) {
    vars.outcome = rolls.map(outcomeLine).join('\n');
    vars.sheet = sheetSummary(session, { actorIds: actors.map((p) => p.id) });
  }
  const res = await runPlayReply(ctx, project, session, {
    taskId: isRules ? 'rpg.turn' : 'rpg.story', history: history || sessionHistory(project, session, { presets: ctx.presets }), castIds: session.castIds,
    vars, signal, onDelta: blockFilter(onDelta), onStatus, trimIncomplete: false, generationType
  });
  const applied = isRules && apply ? applyStateBlock(session, res.text, { actorIds: actors.map((p) => p.id) }) : { text: parseStateBlock(res.text).text, changes: [] };
  let text = applied.text;
  if (res.finishReason === 'length' || looksCutOff(text)) text = completeProse(text);
  return { text: text || '…', changes: applied.changes, model: res.model, report: res.report };
}

function addReply(project, session, out, before) {
  const r = rpgOf(session);
  const msg = newMsg('narrator', '', { versions: [version(out, out.text, { rpg: { changes: out.changes, after: snapshot(r) } })] });
  msg.rpgBefore = before;
  keepReport(msg.id, out.report);
  session.messages.push(msg);
  pruneSnapshots(session, msg.id);
  session.updatedAt = nowIso();
  touch(project);
  return msg;
}

function scheduleSummary(ctx, project, session) {
  return updateSessionSummary(ctx, project, session).catch((err) => ({ updated: false, error: err, summary: session.summary || '' }));
}

/**
 * Start an RPG session: the party's sheets, the scenario's situation, quest, NPCs and place, and
 * the GM's opening (rpg.open). The session (mode 'adventure', `session.rpg` set) is added to the
 * project and made active before any model call; a failed opening carries `err.session`.
 * @param {object} ctx
 * @param {object} project
 * @param {{ scenarioId?: string, players?: { name: string, archetypeId?: string, charId?: string, persona?: string }[],
 *   rules?: 'story'|'rpg', coop?: 'turns'|'rounds', title?: string, opening?: string, quest?: string, seed?: number,
 *   signal?: AbortSignal, onDelta?: Function, onStatus?: Function }} [opts]
 * @returns {Promise<object>} Session
 */
export async function startRpg(ctx, project, opts = {}) {
  const { rules = 'rpg', coop = 'turns', signal, onDelta, onStatus } = opts;
  const sc = (opts.scenarioId && opts.scenarioId !== 'this' ? scenarioById(opts.scenarioId) : null) || projectScenario(project);
  const codex = project.codex || [];
  const list = (Array.isArray(opts.players) && opts.players.length ? opts.players : [{ name: 'You', archetypeId: 'fighter' }]).slice(0, RPG_MAX_PLAYERS);
  const players = list.map((p, i) => {
    const e = p.charId ? codex.find((x) => x.id === p.charId) : null;
    return { name: str(p.name) || (e && e.name) || `Player ${i + 1}`, archetypeId: p.archetypeId || 'fighter', charId: e ? e.id : null, persona: str(p.persona) || (e ? str(e.summary) : '') };
  });
  const pcIds = players.map((p) => p.charId).filter(Boolean);
  const chars = codex.filter((e) => e.type === 'character' && e.enabled !== false && !pcIds.includes(e.id) && !(e.tags || []).includes('persona'));
  const byName = (list2, name) => list2.find((e) => looseName(e.name) === looseName(name));
  let castIds = sc ? sc.npcs.map((n) => byName(chars, n.name)).filter(Boolean).map((e) => e.id) : [];
  if (!castIds.length) castIds = chars.slice(0, 3).map((e) => e.id);
  const placeList = codex.filter((e) => e.type === 'location' && e.enabled !== false);
  const place = (sc && byName(placeList, sc.places[0].name)) || placeList[0] || null;
  const scenario = str(opts.opening) || (sc ? sc.opening : '') || str(project.premise);
  const quests = sc ? [{ title: sc.quest.title, notes: sc.quest.notes }] : (str(opts.quest) ? [{ title: str(opts.quest) }] : []);
  const session = newSession({
    title: str(opts.title) || (sc ? sc.title : `${project.title || 'Adventure'}: an adventure`),
    mode: 'adventure',
    playerId: players.length === 1 && players[0].charId ? players[0].charId : null,
    persona: { name: partyLabel(players.map((p) => p.name)), description: players.map((p) => `${p.name}, ${(archetypeById(p.archetypeId) || {}).name || 'adventurer'}${p.persona ? `: ${p.persona}` : ''}`).join('; ') },
    castIds, locationId: place ? place.id : null, scenario
  });
  session.rpg = newRpgState({ rules, coop, players, quests, seed: opts.seed === undefined ? fnv(session.id) : opts.seed, scenarioId: sc ? sc.id : null });
  project.play.sessions.push(session);
  project.play.activeSessionId = session.id;
  try {
    const r = rpgOf(session);
    const res = await runPlayReply(ctx, project, session, {
      taskId: 'rpg.open', history: [], castIds, signal, onDelta: blockFilter(onDelta), onStatus,
      vars: { scenario: [scenario, place ? `It begins at ${place.name}${place.summary ? `: ${place.summary}` : '.'}` : ''].filter(Boolean).join(' '), party: partyText(r), sheet: rules === 'rpg' ? sheetSummary(session) : '' }
    });
    const text = parseStateBlock(res.text).text || res.text;
    const msg = newMsg('narrator', '', { versions: [version(res, text)] });
    keepReport(msg.id, res.report);
    session.messages.push(msg);
  } catch (err) {
    err.session = session;
    throw err;
  }
  session.updatedAt = nowIso();
  touch(project);
  return session;
}

function needRpg(session) {
  const r = rpgOf(session);
  if (!r) throw new RpgError('not_rpg', 'This session is not an RPG session');
  if (!r.party.length) throw new RpgError('no_player', 'Add a player first');
  return r;
}

function newAction(player, text, inputMode) {
  return newMsg('player', text, { inputMode, charId: player.charId || null, name: player.name, rpgPlayerId: player.id });
}

/**
 * One hot-seat turn: the player whose turn it is (or `playerId`) acts. With RPG rules a Do action
 * is adjudicated (one small call) and, when it rolls, the d20 is rolled here and recorded on the
 * player's message (`msg.rolls`); Say and Story never roll. The GM narrates with the outcome and
 * the sheets, the state line is applied and stripped, and the turn passes on ('turns' co-op). On a
 * failure or a stop nothing stays: the message, the roll and the turn are undone and the error
 * rethrown (a retry rolls the same number).
 * @returns {Promise<{ player: object, reply: object, rolls: object[], changes: object[], next: object|null, summary: Promise<object> }>}
 */
export async function rpgTurn(ctx, project, session, { input, inputMode = 'do', playerId, signal, onDelta, onStatus } = {}) {
  const r = needRpg(session);
  const text = str(input);
  if (!text) throw new RpgError('empty_input', 'Write what you do or say first');
  const actor = (playerId && r.party.find((p) => p.id === playerId)) || activePlayer(session);
  const saved = deepClone(r);
  const history = sessionHistory(project, session, { presets: ctx.presets });
  const before = snapshot(r);
  const msg = newAction(actor, text, inputMode);
  session.messages.push(msg);
  try {
    if (r.rules === 'rpg' && inputMode === 'do') {
      const d = await adjudicate(ctx, project, session, { player: actor, text, signal });
      if (d.roll) msg.rolls = [rollCheck(session, actor.id, d.stat, d.dc, { advantage: d.advantage, why: d.why })];
    }
    const out = await narrate(ctx, project, session, { actions: [msg], history, signal, onDelta, onStatus });
    const reply = addReply(project, session, out, before);
    const next = r.coop === 'turns' ? nextTurn(session) : activePlayer(session);
    return { player: msg, reply, rolls: msg.rolls || [], changes: out.changes, next, summary: scheduleSummary(ctx, project, session) };
  } catch (err) {
    const i = session.messages.indexOf(msg);
    if (i >= 0) session.messages.splice(i, 1);
    session.rpg = normRpg(saved);
    throw err;
  }
}

/** Store a player's action for this round ('rounds' co-op) until the round is resolved. */
export function setPending(session, playerId, text, inputMode = 'do') {
  const r = rpgOf(session);
  if (!r) return;
  if (str(text)) r.pending[playerId] = { text: String(text), inputMode };
  else delete r.pending[playerId];
}

/**
 * Resolve a round ('rounds' co-op): every player's action becomes its own message (with their
 * name), each Do is adjudicated and rolled, and one GM call answers them all. Without `actions`
 * the stored pending ones are used, in turn order. Undone completely on failure or stop.
 * @returns {Promise<{ players: object[], reply: object, rolls: object[], changes: object[], summary: Promise<object> }>}
 */
export async function resolveRound(ctx, project, session, { actions, signal, onDelta, onStatus } = {}) {
  const r = needRpg(session);
  const list = (Array.isArray(actions) ? actions : r.turn.order.map((id) => ({ playerId: id, ...(r.pending[id] || {}) })))
    .map((a) => ({ player: r.party.find((p) => p.id === a.playerId), text: str(a.text), inputMode: a.inputMode || 'do' }))
    .filter((a) => a.player && a.text);
  if (!list.length) throw new RpgError('empty_input', 'Nobody has written an action for this round yet');
  const saved = deepClone(r);
  const history = sessionHistory(project, session, { presets: ctx.presets });
  const before = snapshot(r);
  const msgs = list.map((a) => newAction(a.player, a.text, a.inputMode));
  session.messages.push(...msgs);
  try {
    if (r.rules === 'rpg') {
      for (let i = 0; i < msgs.length; i++) {
        if (list[i].inputMode !== 'do') continue;
        const d = await adjudicate(ctx, project, session, { player: list[i].player, text: list[i].text, signal });
        if (d.roll) msgs[i].rolls = [rollCheck(session, list[i].player.id, d.stat, d.dc, { advantage: d.advantage, why: d.why })];
      }
    }
    const out = await narrate(ctx, project, session, { actions: msgs, history, signal, onDelta, onStatus });
    const reply = addReply(project, session, out, before);
    r.turn.round += 1;
    r.turn.index = 0;
    r.pending = {};
    return { players: msgs, reply, rolls: msgs.flatMap((m) => m.rolls || []), changes: out.changes, summary: scheduleSummary(ctx, project, session) };
  } catch (err) {
    session.messages = session.messages.filter((m) => !msgs.includes(m));
    session.rpg = normRpg(saved);
    throw err;
  }
}

/**
 * The party waits: the GM moves the world on (state line applied with RPG rules). -> the new Msg.
 * @returns {Promise<object>}
 */
export async function rpgContinue(ctx, project, session, { signal, onDelta, onStatus } = {}) {
  const r = needRpg(session);
  const before = snapshot(r);
  const out = await narrate(ctx, project, session, { actions: [], signal, onDelta, onStatus });
  const msg = addReply(project, session, out, before);
  scheduleSummary(ctx, project, session);
  return msg;
}

/**
 * A new version of a GM message. The rolls already on the player messages it answers are used
 * again (nothing is re-rolled). For the newest reply the party first goes back to the state before
 * it and the new state line is applied, so XP and loot are never counted twice; an older reply
 * gets new words only and the messages after it are marked stale. The opening is narrated again
 * from the session's situation. A failed call changes nothing.
 * @returns {Promise<object>} Msg
 */
export async function regenerateRpgReply(ctx, project, session, { msgId, signal, onDelta, onStatus } = {}) {
  const r = needRpg(session);
  const msgs = session.messages || [];
  let idx = -1;
  if (msgId) idx = msgs.findIndex((m) => m.id === msgId);
  else for (let i = msgs.length - 1; i >= 0 && idx < 0; i--) if (msgs[i].role === 'narrator') idx = i;
  if (idx < 0) throw new RpgError('not_found', 'That message no longer exists');
  const msg = msgs[idx];
  if (msg.role === 'player') throw new RpgError('bad_message', 'Player messages are yours; edit them instead of regenerating');
  let j = idx - 1;
  while (j >= 0 && msgs[j].role === 'player') j--;
  const actions = msgs.slice(j + 1, idx);
  const isLast = idx === msgs.length - 1;
  const upto = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  const stopId = actions.length ? actions[0].id : msg.id;
  const history = sessionHistory(project, idx < upto ? { ...session, summarizedUpTo: 0 } : session, { uptoMsgId: stopId, presets: ctx.presets });
  const saved = deepClone(r);
  let out;
  try {
    if (idx === 0 && !actions.length) {
      const res = await runPlayReply(ctx, project, session, {
        taskId: 'rpg.open', history: [], castIds: session.castIds, signal, onDelta: blockFilter(onDelta), onStatus, generationType: 'regenerate',
        vars: { scenario: str(session.scenario), party: partyText(r), sheet: r.rules === 'rpg' ? sheetSummary(session) : '' }
      });
      out = { text: parseStateBlock(res.text).text || res.text, changes: [], model: res.model, report: res.report };
    } else {
      const apply = isLast && !!msg.rpgBefore;
      if (apply) restore(session, msg.rpgBefore);
      out = await narrate(ctx, project, session, { actions, history, signal, onDelta, onStatus, generationType: 'regenerate', apply });
    }
  } catch (err) {
    session.rpg = normRpg(saved);
    throw err;
  }
  const keep = isLast && msg.rpgBefore;
  msg.versions.push(version(out, out.text, { rpg: { changes: out.changes, ...(keep ? { after: snapshot(rpgOf(session)) } : {}) } }));
  msg.active = msg.versions.length - 1;
  keepReport(msg.id, out.report);
  if (!isLast) markStaleAfter(session, msg.id);
  session.updatedAt = nowIso();
  touch(project);
  return msg;
}

// ---------- hand edits (the party panel) ----------

/** Add a player (at most six). -> the sheet or null when the party is full. */
export function addPlayer(session, opts = {}) {
  const r = rpgOf(session);
  if (!r || r.party.length >= RPG_MAX_PLAYERS) return null;
  const p = normSheet({ ...opts }, r.party.length);
  r.party.push(p);
  normRpg(r);
  return p;
}

/** Remove a player; their messages stay. */
export function removePlayer(session, playerId) {
  const r = rpgOf(session);
  if (!r) return false;
  const before = r.party.length;
  const current = activePlayer(session);
  r.party = r.party.filter((p) => p.id !== playerId);
  delete r.pending[playerId];
  r.turn.order = r.turn.order.filter((id) => id !== playerId);
  normRpg(r);
  if (current && current.id !== playerId) setTurn(session, current.id);
  return r.party.length !== before;
}

/**
 * Change a sheet by hand (any fields), clamped and normalised; HP 0 sets Down, above 0 lifts it;
 * a raised XP total levels up. -> the sheet.
 */
export function updateSheet(session, playerId, patch = {}) {
  const r = rpgOf(session);
  const p = r ? r.party.find((x) => x.id === playerId) : null;
  if (!p) return null;
  const xpBefore = p.xp;
  for (const [k, v] of Object.entries(patch || {})) if (k !== 'id') p[k] = v;
  if (isObj(patch.stats)) p.stats = { ...patch.stats };
  normSheet(p);
  const changes = [];
  if (p.xp > xpBefore && patch.level === undefined) {
    const gain = p.xp - xpBefore;
    p.xp = xpBefore;
    grantXp(p, gain, changes);
    // HP typed by hand wins over the level-up's growth.
    if (patch.hp !== undefined) p.hp = clampInt(patch.hp, 0, p.maxHp, p.hp);
  }
  syncDown(p, changes);
  return p;
}

/** Add a quest by hand. */
export function addQuest(session, title, notes = '') {
  const r = rpgOf(session);
  if (!r || !str(title)) return null;
  const q = { id: uid('q_'), title: str(title), status: 'active', notes: str(notes) };
  r.quests.push(q);
  return q;
}

/** Set a quest's status ('active' | 'done' | 'failed') or remove it (status null). */
export function setQuest(session, questId, status) {
  const r = rpgOf(session);
  if (!r) return false;
  const q = r.quests.find((x) => x.id === questId);
  if (!q) return false;
  if (status === null) r.quests = r.quests.filter((x) => x !== q);
  else if (['active', 'done', 'failed'].includes(status)) q.status = status;
  return true;
}

/** Switch rules ('story' | 'rpg') or co-op ('turns' | 'rounds') mid-game. */
export function setRpgMode(session, { rules, coop } = {}) {
  const r = rpgOf(session);
  if (!r) return null;
  if (rules) r.rules = rules;
  if (coop) r.coop = coop;
  return normRpg(r);
}

/** The adventure so far as text (for exports and tests): actions carry their player's name. */
export function rpgTranscript(project, session) {
  return transcript(project, session);
}

// Lore activation engine (SillyTavern world info semantics, Story Forge defaults). DOM-free.
//
// One call decides which codex entries (lore, places, factions, items; never characters) go into
// this prompt, and why the others did not: keys (plain, whole-word or substring, case switch,
// `/regex/flags`), secondary keys with any / all / none / not-all, chance, per-entry scan depth,
// recursion (with "cannot be triggered by others", "does not trigger others", "only on a
// recursion pass" and delay levels), sticky / cooldown / delay counted in chat messages, inclusion
// groups with weights or a priority winner, scope (project, character, chat, persona), a token
// budget and an entry cap. Placement (before or after the cast, with the note, at depth...) is
// read from each entry and applied by prompt.js. The timed-effect state is returned, never
// mutated: the caller stores it (ctx.run keeps it on the session).

import { estimateTokens, truncateToTokens } from './util.js';
import { normalizeForMatch, lastWordMatch } from './prompt-render.js';
import { entryLore, normProjectLore, normLoreState } from './lore-settings.js';

export {
  LORE_ENTRY_DEFAULTS, LORE_PROJECT_DEFAULTS, LORE_POSITIONS, LORE_LOGIC, LORE_SCOPES, entryLore, normEntryLore,
  normProjectLore, normLoreState
} from './lore-settings.js';

/** Tokens of the last-messages window when no scan depth is set (Story Forge 0.2 behaviour). */
export const AUTO_SCAN_TOKENS = 1500;
const MAX_LOOPS = 200;
const MAX_RECURSION = 10;

/**
 * A `/pattern/flags` key as a RegExp (SillyTavern's rules: `/` inside the pattern must be
 * escaped; flags g i m s u y). Anything else -> null.
 * @param {string} key
 * @returns {RegExp|null}
 */
export function parseRegexKey(key) {
  const m = /^\/([\w\W]+?)\/([gimsuy]*)$/.exec(String(key || ''));
  if (!m) return null;
  let [, pattern, flags] = m;
  if (/(^|[^\\])\//.test(pattern)) return null;
  pattern = pattern.replace(/\\\//g, '/');
  try {
    return new RegExp(pattern, flags.replace('g', ''));
  } catch {
    return null;
  }
}

const keepCase = (s) => String(s ?? '').replace(/[‘’ʼʹ`´＇]/g, '\'');

/**
 * Last match position of `key` in `text`, or -1. Regex keys match the raw text. Plain keys follow
 * the switches: whole words (Unicode-aware; no boundary needed next to CJK and other unspaced
 * scripts) or anywhere; case-insensitive unless `caseSensitive`.
 * @param {string} text
 * @param {string} key
 * @param {{ caseSensitive?: boolean, wholeWords?: boolean, _cache?: Map }} [opts]
 * @returns {number}
 */
export function matchKey(text, key, { caseSensitive = false, wholeWords = true, _cache } = {}) {
  const k = String(key ?? '').trim();
  if (!k || !text) return -1;
  const rx = parseRegexKey(k);
  if (rx) {
    const g = new RegExp(rx.source, `${rx.flags}g`);
    let last = -1;
    let m;
    let guard = 0;
    while ((m = g.exec(text)) && guard++ < 10000) {
      last = m.index;
      if (m[0] === '') g.lastIndex++;
    }
    return last;
  }
  const norm = caseSensitive ? keepCase : normalizeForMatch;
  let hay;
  const ck = caseSensitive ? 'c' : 'i';
  if (_cache) {
    if (!_cache.has(text)) _cache.set(text, {});
    const slot = _cache.get(text);
    hay = slot[ck] ?? (slot[ck] = norm(text));
  } else {
    hay = norm(text);
  }
  const needle = norm(k);
  return wholeWords ? lastWordMatch(hay, needle) : hay.lastIndexOf(needle);
}

/**
 * Primary trigger words of an entry: its keys, plus name and aliases unless `matchName` is off.
 * @param {object} entry
 * @param {object} [lore] entryLore(entry)
 * @returns {string[]}
 */
export function primaryKeys(entry, lore = entryLore(entry)) {
  const list = [...(lore.matchName ? [entry && entry.name, ...((entry && entry.aliases) || [])] : []), ...((entry && entry.keys) || [])];
  const out = [];
  for (const t of list) {
    const s = String(t ?? '').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Is the entry's scope part of this scene? project: always; character: its owner is in the cast;
 * session: this chat; persona: the player is its owner (or any persona when no owner is set).
 * @param {object} lore entryLore(entry)
 * @param {{ castIds?: string[], sessionId?: string|null, playerId?: string|null, hasSession?: boolean }|null} scene
 * @returns {boolean}
 */
export function inScope(lore, scene) {
  if (!scene) return true;
  switch (lore.scope) {
    case 'character': return !lore.ownerId || (scene.castIds || []).includes(lore.ownerId) || scene.playerId === lore.ownerId;
    case 'session': return !!scene.sessionId && (!lore.ownerId || scene.sessionId === lore.ownerId);
    case 'persona': return !!scene.hasSession && (!lore.ownerId || scene.playerId === lore.ownerId || lore.ownerId === 'persona');
    default: return true;
  }
}

const groupsOf = (lore) => String(lore.group || '').split(/,\s*/).map((g) => g.trim()).filter(Boolean);
const levelOf = (dur) => (dur === true ? 1 : Number(dur) || 0);

/**
 * Decide which lore goes into the prompt.
 * @param {{
 *   entries: object[],            codex entries (characters are ignored)
 *   messages?: string[],          history texts, oldest first
 *   scanText?: string,            scan this text instead of messages (no depth logic)
 *   extraText?: string,           always scanned (task variables, the player's input)
 *   settings?: object,            project lore settings (project.settings.lore)
 *   state?: object,               timed-effect state from the last call (not mutated)
 *   turn?: number,                chat length used as the clock for sticky / cooldown / delay
 *   timed?: boolean,              apply timed effects (default true)
 *   rng?: { next(): number } | (() => number),
 *   contextTokens?: number,       for the percent budget
 *   max?: number,                 entry cap (default settings.maxEntries)
 *   scene?: object|null,          { castIds, sessionId, playerId, hasSession }; null = every scope
 *   textOf?: (entry) => string,   text that is sent (budget and recursion)
 *   expandKey?: (key) => string,  macros in keys ({{char}})
 *   tokens?: (text) => number
 * }} opts
 * @returns {{ active: object[], report: object[], state: object, budget: number, loops: number }}
 *   active: [{ entry, id, name, position, depth, role, outletName, reason, detail, tokens, text,
 *   priority, pos, ignoreBudget }] sorted by priority (high first), then latest mention.
 *   report: one row per candidate: { id, name, type, fired, reason, detail, position, tokens }.
 */
export function runLore(opts = {}) {
  const cfg = normProjectLore(opts.settings);
  const messages = (opts.messages || []).map((m) => String(m ?? ''));
  const extra = String(opts.extraText ?? '');
  const turn = Number.isFinite(Number(opts.turn)) ? Number(opts.turn) : messages.length;
  const timed = opts.timed !== false;
  const nextRandom = typeof opts.rng === 'function' ? opts.rng : (opts.rng && typeof opts.rng.next === 'function' ? () => opts.rng.next() : Math.random);
  const tokensOf = opts.tokens || estimateTokens;
  const textOf = opts.textOf || ((e) => String((e && (e.body || e.summary)) || ''));
  const expandKey = opts.expandKey || ((k) => k);
  const contextTokens = Math.max(1, Number(opts.contextTokens) || 8192);
  const max = Number.isFinite(Number(opts.max)) ? Math.max(0, Math.floor(Number(opts.max))) : cfg.maxEntries;
  let budget = Math.max(1, Math.round((cfg.budgetPercent * contextTokens) / 100));
  if (cfg.budgetCap > 0 && budget > cfg.budgetCap) budget = cfg.budgetCap;

  // ----- candidates and their report rows -----
  const rows = new Map();
  const cands = [];
  for (const e of opts.entries || []) {
    if (!e || e.type === 'character') continue;
    const lore = entryLore(e);
    const row = { id: e.id, name: e.name || 'Unnamed', type: e.type, fired: false, reason: 'no-match', detail: '', position: lore.position, tokens: 0 };
    rows.set(e.id, row);
    if (e.enabled === false) { row.reason = 'disabled'; continue; }
    if (!inScope(lore, opts.scene === undefined ? null : opts.scene)) { row.reason = 'scope'; row.detail = lore.scope; continue; }
    const keys = primaryKeys(e, lore).map((k) => String(expandKey(k) ?? '').trim()).filter(Boolean);
    const secondary = lore.secondary.map((k) => String(expandKey(k) ?? '').trim()).filter(Boolean);
    const text = String(textOf(e) ?? '');
    cands.push({ e, lore, row, keys, secondary, text, priority: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 50 });
  }
  const byId = new Map(cands.map((c) => [c.e.id, c]));

  // ----- timed effects (SillyTavern: chat length is the clock) -----
  const next = normLoreState(opts.state);
  const sticky = new Set();
  const cooling = new Set();
  if (timed) {
    for (const type of ['sticky', 'cooldown']) {
      for (const [id, eff] of Object.entries(next[type])) {
        const c = byId.get(id);
        if (turn <= eff.start && !eff.protected) { delete next[type][id]; continue; } // the chat went back
        if (!c) { if (turn >= eff.end) delete next[type][id]; continue; }
        if (!c.lore[type]) { delete next[type][id]; continue; }
        if (turn >= eff.end) {
          delete next[type][id];
          if (type === 'sticky' && c.lore.cooldown) {
            next.cooldown[id] = { start: turn, end: turn + c.lore.cooldown, protected: true };
            cooling.add(id);
          }
          continue;
        }
        (type === 'sticky' ? sticky : cooling).add(id);
      }
    }
  }
  const delayed = (c) => timed && c.lore.delay && turn < c.lore.delay;

  // ----- scan buffers -----
  const cache = new Map();
  const recurse = [];
  let skew = 0;
  const allText = messages.join('\n\n');
  const window = (tokensBudget) => truncateToTokens(allText, tokensBudget, { from: 'end' });
  const lastN = (n) => messages.slice(Math.max(0, messages.length - n)).join('\n\n');
  const baseFor = (lore) => {
    if (opts.scanText !== undefined) return String(opts.scanText ?? '');
    if (lore.scanDepth !== null) return lastN(lore.scanDepth);
    if (cfg.scanDepth !== null) return lastN(cfg.scanDepth + skew);
    return window(AUTO_SCAN_TOKENS * (1 + skew));
  };
  const scanFor = (lore, state) => {
    const parts = [baseFor(lore)];
    if (extra) parts.push(extra);
    if (recurse.length && state !== 'min') parts.push(recurse.join('\n'));
    return parts.join('\n');
  };
  const depthExhausted = () => {
    if (opts.scanText !== undefined) return true;
    if (cfg.minActivationsDepthMax > 0 && skew + 1 > cfg.minActivationsDepthMax) return true;
    if (cfg.scanDepth !== null) return cfg.scanDepth + skew >= messages.length;
    return window(AUTO_SCAN_TOKENS * (1 + skew)) === allText;
  };

  const opt = (lore) => ({
    caseSensitive: lore.caseSensitive === null ? cfg.caseSensitive : lore.caseSensitive,
    wholeWords: lore.wholeWords === null ? cfg.wholeWords : lore.wholeWords,
    _cache: cache
  });
  const firstMatch = (c, text) => {
    let key = null;
    let pos = -1;
    for (const k of c.keys) {
      const at = matchKey(text, k, opt(c.lore));
      if (at >= 0 && key === null) key = k;
      if (at > pos) pos = at;
    }
    return { key, pos };
  };
  const secondaryOk = (c, text) => {
    if (!c.lore.selective || !c.secondary.length) return true;
    let any = false;
    let all = true;
    for (const k of c.secondary) {
      const hit = matchKey(text, k, opt(c.lore)) >= 0;
      if (hit) any = true; else all = false;
      if (c.lore.logic === 'any' && hit) return true;
      if (c.lore.logic === 'not_all' && !hit) return true;
    }
    if (c.lore.logic === 'none') return !any;
    if (c.lore.logic === 'all') return all;
    return false;
  };
  const score = (c, text) => [...c.keys, ...c.secondary].filter((k) => matchKey(text, k, opt(c.lore)) >= 0).length;

  // ----- passes -----
  const activated = new Map();
  const failedChance = new Set();
  let overflow = false;
  let used = 0;
  let counted = 0;
  const levels = [...new Set(cands.map((c) => levelOf(c.lore.delayUntilRecursion)).filter((n) => n > 0))].sort((a, b) => a - b);
  let level = levels.shift() || 0;
  let state = 'initial';
  let loops = 0;
  const recursionCap = cfg.recursionSteps > 0 ? cfg.recursionSteps : MAX_RECURSION + 1;

  while (state && loops < MAX_LOOPS) {
    if (state === 'recursion' && loops >= recursionCap) break;
    loops++;
    const now = [];
    for (const c of cands) {
      const id = c.e.id;
      if (activated.has(id) || failedChance.has(id)) continue;
      const isSticky = sticky.has(id);
      const dur = levelOf(c.lore.delayUntilRecursion);
      if (delayed(c)) { c.row.reason = 'delay'; c.row.detail = String(c.lore.delay); continue; }
      if (cooling.has(id) && !isSticky) { c.row.reason = 'cooldown'; continue; }
      if (state !== 'recursion' && dur && !isSticky) { c.row.reason = 'recursion-only'; continue; }
      if (state === 'recursion' && dur && dur > level && !isSticky) { c.row.reason = 'recursion-only'; continue; }
      if (state === 'recursion' && c.lore.excludeRecursion && !isSticky) continue;
      const text = scanFor(c.lore, state);
      if (c.e.always) { now.push({ c, reason: 'always', detail: '', pos: firstMatch(c, text).pos, sticky: isSticky }); continue; }
      if (isSticky) { now.push({ c, reason: 'sticky', detail: '', pos: firstMatch(c, text).pos, sticky: true }); continue; }
      if (!c.keys.length) { c.row.reason = 'no-keys'; continue; }
      const m = firstMatch(c, text);
      if (m.key === null) { if (c.row.reason !== 'secondary') c.row.reason = 'no-match'; continue; }
      if (!secondaryOk(c, text)) { c.row.reason = 'secondary'; c.row.detail = c.lore.logic; continue; }
      now.push({ c, reason: state === 'recursion' ? 'recursion' : 'key', detail: m.key, pos: m.pos, sticky: false, text });
    }
    now.sort((a, b) => (b.sticky ? 1 : 0) - (a.sticky ? 1 : 0) || b.c.priority - a.c.priority || b.pos - a.pos);

    // Inclusion groups: one entry per group.
    const groups = new Map();
    for (const it of now) for (const g of groupsOf(it.c.lore)) {
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(it);
    }
    const lose = (it, detail) => {
      const i = now.indexOf(it);
      if (i >= 0) now.splice(i, 1);
      it.c.row.reason = 'group';
      it.c.row.detail = detail;
    };
    for (const [g, members] of groups) {
      let list = members.filter((it) => now.includes(it));
      const stickies = list.filter((it) => it.sticky);
      if (stickies.length) { for (const it of list) if (!it.sticky) lose(it, `"${g}" is held by ${stickies[0].c.e.name}`); continue; }
      if (cfg.useGroupScoring || list.some((it) => it.c.lore.useGroupScoring)) {
        const scores = list.map((it) => score(it.c, it.text || scanFor(it.c.lore, state)));
        const top = Math.max(...scores);
        list = list.filter((it, i) => {
          const scored = it.c.lore.useGroupScoring === null ? cfg.useGroupScoring : it.c.lore.useGroupScoring;
          if (scored && scores[i] < top) { lose(it, `fewer key matches in "${g}"`); return false; }
          return true;
        });
      }
      const holder = [...activated.values()].find((a) => groupsOf(a.c.lore).includes(g));
      if (holder) { for (const it of list) lose(it, `"${g}" already has ${holder.c.e.name}`); continue; }
      if (list.length <= 1) continue;
      const prio = list.filter((it) => it.c.lore.groupOverride).sort((a, b) => b.c.priority - a.c.priority);
      let winner = prio[0] || null;
      if (!winner) {
        const total = list.reduce((n, it) => n + (it.c.lore.groupWeight ?? 100), 0);
        const roll = nextRandom() * total;
        let acc = 0;
        for (const it of list) {
          acc += it.c.lore.groupWeight ?? 100;
          if (roll <= acc) { winner = it; break; }
        }
        winner = winner || list[list.length - 1];
      }
      for (const it of list) if (it !== winner) lose(it, `lost "${g}" to ${winner.c.e.name}`);
    }

    // Chance, entry cap and budget, in priority order.
    const fresh = [];
    for (const it of now) {
      const { c } = it;
      if (overflow && !c.lore.ignoreBudget) { c.row.reason = 'budget'; c.row.detail = `budget ${budget} tokens reached`; continue; }
      if (c.lore.useProbability && c.lore.probability < 100 && !it.sticky) {
        const roll = nextRandom() * 100;
        if (roll > c.lore.probability) {
          failedChance.add(c.e.id);
          c.row.reason = 'chance';
          c.row.detail = `rolled ${Math.round(roll)} against ${c.lore.probability}%`;
          continue;
        }
      }
      if (!c.lore.ignoreBudget && counted >= max) { c.row.reason = 'max-entries'; c.row.detail = `at most ${max}`; continue; }
      const tokens = c.text ? tokensOf(c.text) + 4 : 0;
      if (!c.lore.ignoreBudget && used + tokens > budget) {
        overflow = true;
        c.row.reason = 'budget';
        c.row.detail = `${tokens} tokens would pass the lore budget of ${budget}`;
        continue;
      }
      used += tokens;
      if (!c.lore.ignoreBudget) counted++;
      const item = {
        c, entry: c.e, id: c.e.id, name: c.e.name, position: c.lore.position, depth: c.lore.depth, role: c.lore.role,
        outletName: c.lore.outletName, reason: it.reason, detail: it.detail, tokens, text: c.text, priority: c.priority,
        pos: it.pos, ignoreBudget: c.lore.ignoreBudget, loop: loops
      };
      activated.set(c.e.id, item);
      fresh.push(item);
      Object.assign(c.row, { fired: true, reason: it.reason, detail: it.detail, tokens });
    }

    const forRecursion = fresh.filter((it) => !it.c.lore.preventRecursion);
    let following = null;
    if (cfg.recursive && !overflow && forRecursion.length && loops < recursionCap) following = 'recursion';
    if (cfg.recursive && !overflow && state === 'min' && recurse.length) following = 'recursion';
    if (!following && !overflow && cfg.minActivations > 0 && activated.size < cfg.minActivations && !depthExhausted()) {
      following = 'min';
      skew++;
    }
    if (!following && levels.length) {
      following = 'recursion';
      level = levels.shift();
    }
    state = following;
    if (state) {
      const text = forRecursion.map((it) => it.text).filter(Boolean).join('\n');
      if (text) recurse.push(text);
    }
  }

  const active = [...activated.values()].sort((a, b) => b.priority - a.priority || b.pos - a.pos);
  if (timed) {
    for (const it of active) {
      const { lore } = it.c;
      if (lore.sticky && !next.sticky[it.id]) next.sticky[it.id] = { start: turn, end: turn + lore.sticky };
      if (lore.cooldown && !next.cooldown[it.id]) next.cooldown[it.id] = { start: turn, end: turn + lore.cooldown };
    }
  }
  const report = [...rows.values()].sort((a, b) => (b.fired ? 1 : 0) - (a.fired ? 1 : 0));
  return { active, report, state: next, budget, loops };
}

/** Plain-language line for a report row (the context inspector shows it). */
export function loreReason(row) {
  const d = row.detail ? ` (${row.detail})` : '';
  switch (row.reason) {
    case 'always': return 'always in context';
    case 'key': return `key "${row.detail}" matched`;
    case 'recursion': return `key "${row.detail}" matched in other lore`;
    case 'sticky': return 'still staying from an earlier message';
    case 'no-match': return 'no key in the recent text';
    case 'no-keys': return 'has no trigger words';
    case 'secondary': return `the "and also" words did not fit${d}`;
    case 'chance': return `chance roll failed${d}`;
    case 'cooldown': return 'resting after its last use';
    case 'delay': return `waits until message ${row.detail}`;
    case 'recursion-only': return 'only comes in through other lore';
    case 'group': return `group${d}`;
    case 'budget': return `lore budget full${d}`;
    case 'max-entries': return `entry limit reached${d}`;
    case 'scope': return `not part of this scene (${row.detail})`;
    case 'disabled': return 'disabled';
    case 'cut': return `cut to fit the context${d}`;
    case 'no-place': return 'this prompt stack has no place for it';
    default: return row.reason;
  }
}

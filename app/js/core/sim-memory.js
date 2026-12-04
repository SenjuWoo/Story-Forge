// Memory stream for living-world agents (after Park et al., "Generative Agents", 2023).
// Same names and semantics as SPEC 6.5 (memory.js); kept here so the simulation does not depend on
// the prose layer. Scoring: recency + importance + relevance, each min-max normalised.

import { uid } from './util.js';
import { MEMORY } from '../data/simrules.js';

const STOP = new Set(('a an the and or but if then than so of to in on at by for with from into onto over under '
  + 'is are was were be been being am do does did done have has had having it its it\'s this that these those '
  + 'i me my mine you your yours he him his she her hers we us our they them their theirs who whom whose which '
  + 'what when where why how not no nor all any both each few more most other some such only own same too very '
  + 'can will just should would could may might must shall s t d ll re ve m o up out off about again once here there '
  + 'as also very still yet ever even').split(/\s+/));

/**
 * Lowercase words with stop words and one-letter tokens removed.
 * @param {unknown} text
 * @returns {string[]}
 */
export function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[‘’]/g, '\'')
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, '').replace(/'s$/, ''))
    .filter((w) => w.length > 1 && !STOP.has(w));
}

function counts(words) {
  const m = new Map();
  for (const w of words) m.set(w, (m.get(w) || 0) + 1);
  return m;
}

/**
 * Cosine similarity over term counts, 0..1. Either side empty -> 0.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function lexicalSimilarity(a, b) {
  const ca = counts(tokenize(a));
  const cb = counts(tokenize(b));
  if (!ca.size || !cb.size) return 0;
  let dot = 0;
  for (const [w, n] of ca) if (cb.has(w)) dot += n * cb.get(w);
  let na = 0;
  let nb = 0;
  for (const n of ca.values()) na += n * n;
  for (const n of cb.values()) nb += n * n;
  return dot / Math.sqrt(na * nb);
}

function normalise(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;
  // A component that does not discriminate contributes nothing (0) instead of dividing by zero.
  return values.map((v) => (range > 1e-12 ? (v - min) / range : 0));
}

/**
 * Rank memories for retrieval.
 * @param {object[]} memories agent memories
 * @param {{ nowT?: number, query?: string, top?: number, touch?: boolean }} [opts]
 *   touch (default true) writes `lastAccess = nowT` on the returned top memories; pass false for
 *   read-only views so looking at an agent never changes the simulation.
 * @returns {{ memory: object, score: number, recency: number, importance: number, relevance: number }[]}
 */
export function scoreMemories(memories, { nowT = 0, query = '', top = MEMORY.retrieveTop, touch = true } = {}) {
  const list = (Array.isArray(memories) ? memories : []).filter((m) => m && typeof m === 'object');
  if (!list.length) return [];
  const rec = list.map((m) => {
    const last = Number.isFinite(Number(m.lastAccess)) ? Number(m.lastAccess) : Number(m.t) || 0;
    const hours = Math.max(0, (Number(nowT) - last) / 60);
    return MEMORY.recencyDecayPerHour ** hours;
  });
  const imp = list.map((m) => Math.min(10, Math.max(1, Number(m.importance) || MEMORY.defaultImportance)));
  const rel = list.map((m) => (query ? lexicalSimilarity(query, m.text) : 0));
  const nr = normalise(rec);
  const ni = normalise(imp);
  const nl = normalise(rel);
  const scored = list.map((memory, i) => ({
    memory, i, score: nr[i] + ni[i] + nl[i], recency: rec[i], importance: imp[i], relevance: rel[i]
  }));
  // Ties: newer first, then original order (stable and deterministic).
  scored.sort((a, b) => b.score - a.score || (Number(b.memory.t) || 0) - (Number(a.memory.t) || 0) || a.i - b.i);
  const n = top === undefined || top === null ? scored.length : Math.max(0, Math.floor(top));
  const out = scored.slice(0, n).map(({ i, ...rest }) => rest);
  if (touch) for (const s of out) s.memory.lastAccess = Number(nowT) || 0;
  return out;
}

/**
 * Append a memory to an agent. Its importance is added to `importanceSince` (the reflection
 * trigger) unless `count` is false (the simulation passes false for things merely witnessed,
 * private thoughts and reflections themselves, so reflection follows what an agent lived through).
 * @param {object} agent
 * @param {{ t?: number, kind?: string, text: string, importance?: number, count?: boolean }} m
 * @returns {object} the memory
 */
export function addMemory(agent, { t = 0, kind = 'event', text = '', importance = MEMORY.defaultImportance, count = true } = {}) {
  if (!Array.isArray(agent.memories)) agent.memories = [];
  const imp = Math.round(Math.min(10, Math.max(1, Number(importance) || MEMORY.defaultImportance)));
  const mem = { id: uid('mem_'), t: Number(t) || 0, kind, text: String(text || '').trim(), importance: imp, lastAccess: Number(t) || 0 };
  agent.memories.push(mem);
  if (count) agent.importanceSince = (Number(agent.importanceSince) || 0) + imp;
  return mem;
}

/**
 * Keep at most `keepMax` memories: the lowest-importance ones go first, oldest first among equals;
 * reflections count as 4 points more important so they outlive the events they summarise.
 * Survivors keep their order. Returns the number removed.
 * @param {object} agent
 * @param {number} [keepMax]
 */
export function pruneMemories(agent, keepMax = MEMORY.keepMax) {
  const list = Array.isArray(agent.memories) ? agent.memories : [];
  const max = Math.max(0, Math.floor(keepMax));
  if (list.length <= max) return 0;
  const ranked = list.map((m, i) => ({
    i, keep: (Number(m.importance) || 1) + (m.kind === 'reflection' ? 4 : 0), t: Number(m.t) || 0
  }));
  ranked.sort((a, b) => a.keep - b.keep || a.t - b.t || a.i - b.i);
  const drop = new Set(ranked.slice(0, list.length - max).map((r) => r.i));
  agent.memories = list.filter((_, i) => !drop.has(i));
  return drop.size;
}

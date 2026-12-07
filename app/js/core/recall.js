// Long-chat recall without a dependency: older messages (already folded into the summary),
// earlier chapters and the data bank (text the user attached to the project, a character or a
// chat) are cut into chunks and scored against the recent turns. Keywords: BM25 over Unicode word
// tokens (CJK as character pairs). Meaning: cosine similarity of embeddings from the text
// provider's embeddings endpoint, cached per chunk hash, with keywords as the fallback.
// buildProse (sync) places, budgets and reports the chunks; ctx.run fetches embeddings first.

import { estimateTokens, renderMacros } from './util.js';
import { tokenize } from './memory.js';
import { msgText, getEntry, chapterText } from './schema.js';
import { formatInput, playerName } from './prompt-render.js';
import { normRecall } from './lore-settings.js';
import { bytesToBase64, base64ToBytes } from './cards-png.js';
import { RECALL_SOURCE_LABELS } from '../data/index.js';

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const CHUNK_TOKENS = 160;
const MAX_CACHE = 4000;
// The cache is saved inside the project: keep it far below what one save may carry.
const MAX_CACHE_CHARS = 8 * 1024 * 1024;

/**
 * Tokens for recall scoring: memory.tokenize (lower case, stop words out), with runs of CJK and
 * other unspaced scripts split into overlapping character pairs.
 * @param {string} text
 * @returns {string[]}
 */
export function recallTokens(text) {
  const out = [];
  for (const t of tokenize(text)) {
    if (!CJK.test(t)) { out.push(t); continue; }
    const chars = Array.from(t);
    if (chars.length === 1) out.push(t);
    for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
  }
  return out;
}

/** FNV-1a hash of a chunk's text, as a short base-36 string (cache key). */
export function chunkHash(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}${s.length.toString(36)}`;
}

/**
 * Cut text into chunks of about `maxTokens`, on paragraph edges, then sentence edges.
 * @param {string} text
 * @param {{ maxTokens?: number }} [opts]
 * @returns {string[]}
 */
export function chunkText(text, { maxTokens = CHUNK_TOKENS } = {}) {
  const paras = String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const pieces = [];
  for (const p of paras) {
    if (estimateTokens(p) <= maxTokens) { pieces.push(p); continue; }
    const sentences = p.match(/[^.!?…。！？]+[.!?…。！？]*["'”’)\]]*\s*/g) || [p];
    let cur = '';
    for (const s of sentences) {
      if (cur && estimateTokens(cur + s) > maxTokens) { pieces.push(cur.trim()); cur = ''; }
      if (estimateTokens(s) > maxTokens) {
        const words = s.split(/(\s+)/);
        for (const w of words) {
          if (cur && estimateTokens(cur + w) > maxTokens) { pieces.push(cur.trim()); cur = ''; }
          cur += w;
        }
      } else cur += s;
    }
    if (cur.trim()) pieces.push(cur.trim());
  }
  const chunks = [];
  let cur = '';
  for (const p of pieces) {
    if (cur && estimateTokens(`${cur}\n\n${p}`) > maxTokens) { chunks.push(cur); cur = ''; }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

function label(kind, name) {
  return renderMacros(RECALL_SOURCE_LABELS[kind] || '', { name: name || '' });
}

function activeChapterIndex(project, chapterId) {
  const chapters = (project.story && project.story.chapters) || [];
  let i = chapters.findIndex((c) => c.id === chapterId);
  if (i < 0) i = chapters.findIndex((c) => c.id === (project.story && project.story.activeChapterId));
  return i < 0 ? chapters.length - 1 : i;
}

/**
 * Every chunk recall may use for this scene: messages before `session.summarizedUpTo` (in a
 * session) or the prose of chapters before the active one (in the story), and the data bank
 * documents in scope (project; a character's while they are in the cast; a chat's in that chat).
 * @param {object} project
 * @param {object|null} session
 * @param {{ castIds?: string[], chapterId?: string, maxTokens?: number }} [opts]
 * @returns {{ id: string, source: 'message'|'chapter'|'document', name: string, label: string, text: string, order: number }[]}
 */
export function recallChunks(project, session, { castIds = [], chapterId, maxTokens = CHUNK_TOKENS, fmtProfile } = {}) {
  const out = [];
  let order = 0;
  const push = (source, name, text) => {
    for (const t of chunkText(text, { maxTokens })) out.push({ id: chunkHash(`${source}:${name}:${t}`), source, name, label: label(source, name), text: t, order: order++ });
  };
  if (session && Array.isArray(session.messages)) {
    const upto = Math.max(0, Math.min(session.messages.length, Math.floor(Number(session.summarizedUpTo) || 0)));
    const who = playerName(project, session);
    const lines = [];
    for (let i = 0; i < upto; i++) {
      const m = session.messages[i];
      const t = msgText(m).trim();
      if (!t || m.role === 'system' || m.hidden) continue; // hidden from the model (0.3.0)
      if (m.role === 'player') lines.push(formatInput(t, m.inputMode || 'do', who, fmtProfile));
      else if (m.role === 'character' && m.charId) {
        const n = (getEntry(project, m.charId) || {}).name;
        lines.push(n && !t.startsWith(`${n}:`) ? `${n}: ${t}` : t);
      } else lines.push(t);
    }
    if (lines.length) push('message', session.title || '', lines.join('\n\n'));
  } else if (project && project.story) {
    const chapters = project.story.chapters || [];
    const idx = activeChapterIndex(project, chapterId);
    chapters.slice(0, Math.max(0, idx)).forEach((c, i) => {
      const t = chapterText(c);
      if (t) push('chapter', c.title || `Chapter ${i + 1}`, t);
    });
  }
  const docs = (project && project.memory && Array.isArray(project.memory.documents)) ? project.memory.documents : [];
  for (const d of docs) {
    if (!d || !String(d.text || '').trim()) continue;
    if (d.scope === 'character' && d.ownerId && !castIds.includes(d.ownerId)) continue;
    if (d.scope === 'session' && (!session || (d.ownerId && d.ownerId !== session.id))) continue;
    push('document', d.name || 'Notes', String(d.text));
  }
  return out;
}

/**
 * BM25 score of each chunk against the query (k1 1.2, b 0.75). 0 when no query term occurs.
 * @param {string} query
 * @param {{ text: string }[]} chunks
 * @param {{ k1?: number, b?: number }} [opts]
 * @returns {number[]}
 */
export function bm25Scores(query, chunks, { k1 = 1.2, b = 0.75 } = {}) {
  const docs = chunks.map((c) => recallTokens(c.text));
  const n = docs.length;
  if (!n) return [];
  const avg = docs.reduce((s, d) => s + d.length, 0) / n || 1;
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const q = [...new Set(recallTokens(query))];
  return docs.map((d) => {
    if (!d.length) return 0;
    const tf = new Map();
    for (const t of d) tf.set(t, (tf.get(t) || 0) + 1);
    let s = 0;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      const nt = df.get(t) || 0;
      const idf = Math.log(1 + (n - nt + 0.5) / (nt + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avg)));
    }
    return s;
  });
}

/** Cosine similarity of two vectors (0 when either is empty or zero). */
export function cosine(a, b) {
  if (!a || !b || !a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * The text recall searches for: the last few turns plus the player's input.
 * @param {{ content: unknown }[]} turns
 * @param {object} [vars]
 * @param {{ turns?: number }} [opts]
 * @returns {string}
 */
export function recallQuery(turns, vars = {}, { turns: n = 4 } = {}) {
  const text = (turns || []).slice(-n).map((t) => (typeof t.content === 'string' ? t.content
    : Array.isArray(t.content) ? t.content.map((p) => (p && p.text) || '').join(' ') : '')).join('\n');
  const extra = ['input', 'direction'].map((k) => (vars && typeof vars[k] === 'string' ? vars[k] : '')).filter(Boolean).join('\n');
  return [text, extra].filter(Boolean).join('\n');
}

/**
 * Pick the best chunks within a token budget: score above `minScore`, best first, at most
 * `maxChunks`; returned in story order with their score and tokens.
 * @param {object[]} chunks
 * @param {number[]} scores
 * @param {{ budgetTokens: number, maxChunks?: number, minScore?: number }} opts
 * @returns {object[]}
 */
export function selectRecall(chunks, scores, { budgetTokens, maxChunks = 6, minScore = 0 }) {
  const ranked = chunks.map((c, i) => ({ ...c, score: scores[i] || 0 })).filter((c) => c.score > minScore)
    .sort((a, b) => b.score - a.score || b.order - a.order);
  const out = [];
  let used = 0;
  for (const c of ranked) {
    if (out.length >= maxChunks) break;
    const tokens = estimateTokens(`${c.label}\n${c.text}`) + 2;
    if (used + tokens > budgetTokens) continue;
    used += tokens;
    out.push({ ...c, score: Number(c.score.toFixed(4)), tokens });
  }
  return out.sort((a, b) => a.order - b.order);
}

/** Recall budget in tokens for a context size. */
export function recallBudget(project, contextTokens) {
  const cfg = normRecall(project && project.settings && project.settings.recall);
  return Math.max(0, Math.round((cfg.budgetPercent * (Number(contextTokens) || 8192)) / 100));
}

/**
 * Keyword recall (sync).
 * @param {object} project
 * @param {object|null} session
 * @param {{ query: string, castIds?: string[], chapterId?: string, contextTokens?: number }} opts
 * @returns {{ chunks: object[], mode: 'keywords'|'off', note: string }}
 */
export function keywordRecall(project, session, { query, castIds = [], chapterId, contextTokens = 8192 } = {}) {
  const cfg = normRecall(project && project.settings && project.settings.recall);
  if (cfg.mode === 'off') return { chunks: [], mode: 'off', note: '' };
  const all = recallChunks(project, session, { castIds, chapterId });
  if (!all.length || !String(query || '').trim()) return { chunks: [], mode: 'keywords', note: '' };
  // BM25 scores have no fixed scale (they grow with the corpus), so the floor is relative: a chunk
  // scoring under a quarter of the best one matched a word in passing and would only add noise.
  const scores = bm25Scores(query, all);
  const top = scores.reduce((m, s) => Math.max(m, s), 0);
  const chunks = selectRecall(all, scores, { budgetTokens: recallBudget(project, contextTokens), maxChunks: cfg.maxChunks, minScore: top * 0.25 });
  return { chunks, mode: 'keywords', note: '' };
}

// ----- embedding cache: project.memory.embeddings = { model, vectors: { [hash]: base64 Float32 } } -----

function encodeVector(v) {
  const f = Float32Array.from(v);
  return bytesToBase64(new Uint8Array(f.buffer));
}

function decodeVector(s) {
  try {
    const b = base64ToBytes(s);
    return Array.from(new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4)));
  } catch {
    return null;
  }
}

/**
 * Meaning recall: embeddings through `ctx.embed`, cached per chunk hash and model on
 * `project.memory.embeddings`. Any failure (no endpoint, no embedding model, network) falls back
 * to keyword recall and says why in `note`; it never fails the turn.
 * @param {object} ctx app context (needs ctx.embed)
 * @param {object} project
 * @param {object|null} session
 * @param {{ query: string, castIds?: string[], chapterId?: string, contextTokens?: number, signal?: AbortSignal }} opts
 * @returns {Promise<{ chunks: object[], mode: string, note: string }>}
 */
export async function recallFor(ctx, project, session, opts = {}) {
  const cfg = normRecall(project && project.settings && project.settings.recall);
  if (cfg.mode !== 'meaning') return keywordRecall(project, session, opts);
  const all = recallChunks(project, session, { castIds: opts.castIds || [], chapterId: opts.chapterId, fmtProfile: opts.fmtProfile });
  const query = String(opts.query || '').trim();
  if (!all.length || !query) return { chunks: [], mode: 'meaning', note: '' };
  try {
    if (!ctx || typeof ctx.embed !== 'function') throw new Error('no embeddings route');
    const mem = project.memory || (project.memory = {});
    const want = cfg.model || '';
    let cache = mem.embeddings && typeof mem.embeddings === 'object' ? mem.embeddings : null;
    const vectors = new Map();
    const missing = [];
    for (const c of all) {
      const hit = cache && (!want || cache.model === want) && cache.vectors && cache.vectors[c.id];
      const v = hit ? decodeVector(hit) : null;
      if (v) vectors.set(c.id, v); else missing.push(c);
    }
    const texts = [query, ...missing.map((c) => c.text)];
    const out = [];
    let model = want;
    for (let i = 0; i < texts.length; i += 64) {
      const r = await ctx.embed(texts.slice(i, i + 64), { model: want, signal: opts.signal });
      if (!r || !Array.isArray(r.vectors) || r.vectors.length !== Math.min(64, texts.length - i)) throw new Error('the embeddings answer did not match the request');
      out.push(...r.vectors);
      model = r.model || model;
    }
    const qv = out[0];
    if (!cache || (model && cache.model !== model)) cache = { model, vectors: {} };
    missing.forEach((c, i) => {
      vectors.set(c.id, out[i + 1]);
      cache.vectors[c.id] = encodeVector(out[i + 1]);
    });
    const keys = Object.keys(cache.vectors);
    let drop = Math.max(0, keys.length - MAX_CACHE);
    let chars = keys.reduce((n, k) => n + String(cache.vectors[k]).length, 0);
    for (let i = 0; i < keys.length && (i < drop || chars > MAX_CACHE_CHARS); i++) {
      chars -= String(cache.vectors[keys[i]]).length;
      delete cache.vectors[keys[i]];
    }
    mem.embeddings = cache;
    const scores = all.map((c) => cosine(qv, vectors.get(c.id)));
    const chunks = selectRecall(all, scores, { budgetTokens: recallBudget(project, opts.contextTokens), maxChunks: cfg.maxChunks, minScore: 0.2 });
    return { chunks, mode: 'meaning', note: model ? `embeddings: ${model}` : '' };
  } catch (err) {
    if (err && (err.code === 'aborted' || err.name === 'AbortError')) throw err;
    const kw = keywordRecall(project, session, opts);
    return { ...kw, mode: 'keywords', note: `meaning search unavailable (${(err && err.message) || 'unknown error'}); used keywords` };
  }
}

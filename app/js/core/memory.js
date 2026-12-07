// Memory: lexical retrieval for simulation agents (after Park et al., "Generative Agents") and the
// model-backed roll-ups that keep long stories inside the context window (chapter summaries,
// session summaries, continuity ledgers). SPEC 6.5.

import { MEMORY } from '../data/index.js';
import { uid, clamp, estimateTokens, truncateToTokens } from './util.js';
import { chapterText, msgText, getEntry } from './schema.js';
import { playerName, formatInput } from './prompt-render.js';

// One memory-stream implementation serves the simulation and everything else (sim-memory.js).
export { tokenize, lexicalSimilarity, scoreMemories, addMemory, pruneMemories } from './sim-memory.js';

/**
 * Title and summarise a chapter with the memory.chapter task. Sets `chapter.summary`, and the
 * title when the chapter has none (or only "Chapter N").
 * @param {object} ctx
 * @param {object} project
 * @param {object} chapter
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<{ title: string, summary: string }>}
 */
export async function summarizeChapter(ctx, project, chapter, { signal } = {}) {
  const text = truncateToTokens(chapterText(chapter), 6000, { from: 'end' });
  const r = await ctx.run('memory.chapter', { project, vars: { text }, signal });
  const title = String((r.value && r.value.title) || '').trim();
  const summary = String((r.value && r.value.summary) || '').trim();
  if (summary) chapter.summary = summary;
  if (title && (!chapter.title || /^chapter\s+\d+$/i.test(chapter.title.trim()))) chapter.title = title;
  return { title: title || chapter.title || '', summary: summary || chapter.summary || '' };
}

/** Plain transcript lines for a slice of session messages ("Name: text"); hidden messages are left out. */
export function transcript(project, session, from = 0, to = undefined, fmtProfile) {
  const name = playerName(project, session);
  return (session.messages || []).slice(from, to).map((m) => {
    const t = m.hidden ? '' : msgText(m).trim();
    if (!t) return '';
    if (m.role === 'player') return formatInput(t, m.inputMode || 'do', String(m.name || '').trim() || name, fmtProfile);
    if (m.role === 'character' && (m.charId || m.name)) {
      const who = (m.charId && (getEntry(project, m.charId) || {}).name) || String(m.name || '').trim();
      return who && !t.startsWith(`${who}:`) ? `${who}: ${t}` : t;
    }
    return t;
  }).filter(Boolean).join('\n\n');
}

/**
 * Fold older play messages into `session.summary` when the unsummarised history exceeds half the
 * writer's context (or always with `force`): everything but the last `keepTurns` messages goes
 * through memory.summarize and `summarizedUpTo` advances.
 * @param {object} ctx
 * @param {object} project
 * @param {object} session
 * @param {{ signal?: AbortSignal, keepTurns?: number, force?: boolean, contextTokens?: number }} [opts]
 * @returns {Promise<{ updated: boolean, summary: string, summarizedUpTo: number }>}
 */
export async function updateSessionSummary(ctx, project, session, { signal, keepTurns = 12, force = false, contextTokens, fmtProfile } = {}) {
  const from = Math.max(0, Math.floor(Number(session.summarizedUpTo) || 0));
  const total = (session.messages || []).length;
  const to = total - Math.max(0, keepTurns);
  const result = () => ({ updated: false, summary: session.summary || '', summarizedUpTo: from });
  if (to <= from) return result();
  if (!force) {
    const ctxTokens = contextTokens || (typeof ctx.contextLength === 'function' ? await ctx.contextLength('writer') : 8192);
    if (estimateTokens(transcript(project, session, from, undefined, fmtProfile)) <= ctxTokens / 2) return result();
  }
  const text = truncateToTokens(transcript(project, session, from, to, fmtProfile), 6000, { from: 'end' });
  const r = await ctx.run('memory.summarize', {
    project, session, signal, vars: { previous: session.summary || '(nothing yet)', text, words: 250 }
  });
  session.summary = r.text.trim();
  session.summarizedUpTo = to;
  return { updated: true, summary: session.summary, summarizedUpTo: to };
}

/**
 * Update a continuity ledger (project.memory or a session) from recent text with memory.continuity.
 * @param {object} ctx
 * @param {object} project
 * @param {{ continuity: string }} target
 * @param {string} recentText
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<string>} the new ledger
 */
export async function updateContinuity(ctx, project, target, recentText, { signal } = {}) {
  const r = await ctx.run('memory.continuity', {
    project, signal,
    vars: { previous: (target && target.continuity) || '(empty)', text: truncateToTokens(String(recentText || ''), 3000, { from: 'end' }) }
  });
  const ledger = r.text.trim();
  if (target) target.continuity = ledger;
  return ledger;
}

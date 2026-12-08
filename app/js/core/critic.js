// The second opinion on replies (0.5.0). After a reply lands, quick checks run here with no model
// (an assistant refusing or lecturing, a softened scene, the player's turn taken, the chat format
// broken, a reply cut off, repetition, stock phrases), and when a critic model is set (Settings >
// Models > Second opinion; the Backroom forge's advisor by default) a narrow model check adds what
// only a reader can see (out of character, contradictions). Every model finding must quote the
// reply word for word, or it is dropped.
//
// The review never changes the reply and never fails a turn: a down server, a timeout or a bad
// answer becomes the review's status. It is stored on the reply's version and only counts while
// that version's text is the one it read. "Fix with notes" and automatic fixing write the reply
// again through the writer as a new version, with the findings as guidance. DOM-free.

import { CRITIC } from '../data/index.js';
import { msgText, getEntry } from './schema.js';
import { playerName, formatProfileOf } from './prompt-render.js';
import { resolveStack } from './prompt.js';
import { renderMacros } from './util.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

/** off: no review; flag: review and show; fix: also write the reply again on a serious finding. */
export const CRITIC_MODES = Object.freeze(['off', 'flag', 'fix']);

/** Servers that take llama.cpp's request extras (chat_template_kwargs, string logit_bias). */
const LLAMA_TEMPLATES = new Set(['backroom', 'llamacpp', 'hermes']);

/**
 * The critic settings with their defaults: mode 'flag' (quick checks on, shown on the reply),
 * a 90 s limit for the model check.
 * @param {object} settings AppSettings
 * @returns {{ mode: 'off'|'flag'|'fix', timeoutMs: number }}
 */
export function criticSettings(settings) {
  const c = settings && isObj(settings.critic) ? settings.critic : {};
  const sec = Number(c.timeoutSec);
  return {
    mode: CRITIC_MODES.includes(c.mode) ? c.mode : 'flag',
    timeoutMs: Math.round(Math.min(600, Math.max(10, Number.isFinite(sec) && sec > 0 ? sec : 90)) * 1000)
  };
}

/**
 * The critic model, only when one is set and its provider still exists. Never the writer: an
 * unset critic means quick checks only (the writer grading itself would double every reply).
 * @param {object} settings
 * @returns {{ provider: object, providerId: string, model: string, llama: boolean }|null}
 */
export function criticRoute(settings) {
  const r = settings && isObj(settings.roles) ? settings.roles.critic : null;
  if (!isObj(r) || !r.providerId) return null;
  const provider = (Array.isArray(settings.providers) ? settings.providers : []).find((p) => p && p.id === r.providerId);
  if (!provider) return null;
  return { provider, providerId: provider.id, model: str(r.model), llama: LLAMA_TEMPLATES.has(provider.templateId || provider.id) };
}

/** A short stable hash of a text (FNV-1a), for keying a review to the text it read. */
function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * The key of a message's shown version: message id, version index and its text.
 * @param {object} msg
 * @returns {string}
 */
export function reviewKey(msg) {
  return `${msg.id}:${msg.active}:${hashText(msgText(msg))}`;
}

/**
 * Whether a message is a reply a review should read: a narrator or character message whose shown
 * version a model wrote (card greetings and imported lines have no model), not hidden.
 * @param {object} msg
 * @returns {boolean}
 */
export function reviewable(msg) {
  if (!msg || (msg.role !== 'narrator' && msg.role !== 'character') || msg.hidden) return false;
  const v = msg.versions && msg.versions[msg.active];
  return !!(v && str(v.model) && msgText(msg).trim().length >= 12);
}

/** The review of a message's shown version, or null when there is none or the text changed since. */
export function reviewOf(msg) {
  const v = msg && msg.versions && msg.versions[msg.active];
  const r = v && isObj(v.review) ? v.review : null;
  return r && r.key === reviewKey(msg) ? r : null;
}

/**
 * Keep a review on the version it read. Refused (false) when the message has moved on: another
 * version is shown or its text changed while the review ran.
 * @param {object} msg
 * @param {object} review
 * @returns {boolean}
 */
export function attachReview(msg, review) {
  if (!msg || !review || review.key !== reviewKey(msg)) return false;
  msg.versions[msg.active].review = review;
  return true;
}

// ---------- quick checks (no model) ----------

const compiled = new Map();
function patterns(list) {
  if (!compiled.has(list)) compiled.set(list, list.map((p) => { try { return new RegExp(p, 'i'); } catch { return null; } }).filter(Boolean));
  return compiled.get(list);
}

function finding(kind, quote, note, source = 'check') {
  const k = CRITIC.kinds[kind] || CRITIC.kinds.other;
  return { kind: CRITIC.kinds[kind] ? kind : 'other', label: k.label, severity: k.severity, quote: str(quote).trim().slice(0, 240), note: str(note), source };
}

/** The sentence around a match, as the quote a finding shows. */
function sentenceAt(text, index, length) {
  const before = text.slice(0, index);
  const start = Math.max(before.lastIndexOf('\n') + 1, ...['. ', '! ', '? ', '* '].map((s) => { const i = before.lastIndexOf(s); return i >= 0 ? i + 2 : 0; }));
  const rest = text.slice(index + length);
  const m = rest.match(/[.!?…\n]/);
  const end = m ? index + length + m.index + 1 : text.length;
  return text.slice(start, Math.min(end, start + 240)).trim();
}

const normWord = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

function words(text) {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(text))) {
    const w = normWord(m[0]);
    if (w) out.push({ w, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function repetition(text, previous) {
  const out = [];
  const mine = words(text);
  const n = CRITIC.repeatWords;
  const open = CRITIC.openingWords;
  const prior = previous.map(words).filter((w) => w.length);
  // The same opening as one of the recent replies.
  if (mine.length >= open && prior.some((p) => p.length >= open && p.slice(0, open).every((x, i) => x.w === mine[i].w))) {
    out.push(finding('repetition', text.slice(mine[0].start, mine[open - 1].end), 'opens the same way as a recent reply'));
  }
  // A long phrase repeated word for word: the first, extended as far as it keeps matching.
  const grams = new Set();
  for (const p of prior) for (let i = 0; i + n <= p.length; i++) grams.add(p.slice(i, i + n).map((x) => x.w).join(' '));
  for (let i = 0; i + n <= mine.length; i++) {
    if (!grams.has(mine.slice(i, i + n).map((x) => x.w).join(' '))) continue;
    if (i === 0 && out.length) break; // already reported as the opening
    let j = i + n;
    while (j < mine.length && grams.has(mine.slice(j - n + 1, j + 1).map((x) => x.w).join(' '))) j++;
    out.push(finding('repetition', text.slice(mine[i].start, mine[j - 1].end), 'repeated word for word from a recent reply'));
    break;
  }
  return out;
}

/**
 * The quick checks on one reply. Pure; no model.
 * @param {string} text the reply
 * @param {{ player?: string, profile?: string, previous?: string[], finishReason?: string }} [opts]
 *   player: the player's name (second person is never checked); profile: the chat format
 *   ('woojuice' locks bare dialogue); previous: recent replies, newest last
 * @returns {object[]} findings { kind, label, severity, quote, note, source: 'check' }
 */
export function quickChecks(text, { player = '', profile = 'generic', previous = [], finishReason = '' } = {}) {
  const t = str(text);
  const out = [];
  if (!t.trim()) return out;
  for (const re of patterns(CRITIC.refusal)) {
    const m = t.match(re);
    if (m) { out.push(finding('refusal', sentenceAt(t, m.index, m[0].length), 'the writer stepped out of the story')); break; }
  }
  for (const re of patterns(CRITIC.sanitized)) {
    const m = t.match(re);
    if (m) { out.push(finding('sanitized', sentenceAt(t, m.index, m[0].length), 'the scene was skipped or softened')); break; }
  }
  const name = str(player).trim();
  if (name && !/^(you|user|player|me)$/i.test(name)) {
    const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const verbs = CRITIC.playerVerbs.join('|');
    const re = new RegExp(`(?:^|[\\n.!?…*"“”]\\s*)((?:\\*\\*)?${n}(?:\\*\\*)?\\s*:|${n}\\s+(?:\\w+ly\\s+)?(?:${verbs})\\b)`, 'i');
    const m = t.match(re);
    if (m) {
      const at = m.index + m[0].indexOf(m[1]);
      out.push(finding('player', sentenceAt(t, at, m[1].length), `wrote what ${name} does or says`));
    }
  }
  if (profile === 'woojuice') {
    // A bare-dialogue lock: speech in quotation marks (three words or more) breaks it.
    // Quotes are read in pairs from the start, so the narration between two quoted lines is
    // never taken for a quote (a real run flagged `" Maren turns ... "` that way).
    const pairs = t.matchAll(/“([^”\n]*)”|"([^"\n]*)"/g);
    for (const m of pairs) {
      const inner = (m[1] ?? m[2] ?? '').trim();
      if (inner.split(/\s+/).filter(Boolean).length >= 3) { out.push(finding('format', m[0], 'speech in quotation marks; this chat speaks bare')); break; }
    }
  }
  const tail = t.trimEnd();
  if (finishReason === 'length' || (tail.length > 40 && !/[.!?…"'”’*)\]~>-]$/.test(tail))) {
    out.push(finding('cutoff', tail.slice(-60), finishReason === 'length' ? 'the model ran out of room' : 'ends mid-sentence'));
  }
  out.push(...repetition(t, previous.map(str)));
  for (const re of patterns(CRITIC.stock)) {
    const m = t.match(re);
    if (m) out.push(finding('stock', m[0], 'an overused phrase'));
  }
  return out;
}

// ---------- the model check ----------

/** Same text once quotes, dashes and spacing are evened out: a quote counts only if it is in the reply. */
function flat(s) {
  return str(s).toLowerCase().replace(/[“”«»„]/g, '"').replace(/[‘’`]/g, "'").replace(/[—–]/g, '-').replace(/\s+/g, ' ').trim();
}

/**
 * Whether a quote a model gave is really in the reply (after evening out quotes, dashes and
 * spaces, ignoring outer quotation marks and ellipses).
 * @param {string} reply
 * @param {string} quote
 * @returns {boolean}
 */
export function quoteIn(reply, quote) {
  const q = flat(quote).replace(/^["'.…\s]+|["'.…\s]+$/g, '');
  return q.length >= 3 && flat(reply).includes(q);
}

/** The model's issues that quote the reply, as findings; the rest are dropped. */
export function modelFindings(reply, value) {
  const issues = isObj(value) && Array.isArray(value.issues) ? value.issues : [];
  const out = [];
  for (const i of issues) {
    if (!isObj(i) || !quoteIn(reply, i.quote)) continue;
    const kind = ['refusal', 'sanitized', 'player', 'character', 'continuity', 'format'].includes(i.kind) ? i.kind : 'other';
    out.push(finding(kind, i.quote, str(i.note).slice(0, 200), 'model'));
  }
  return out;
}

function recentText(project, session, msg, limit = 4000) {
  const msgs = (session.messages || []).filter((m) => m.role !== 'system' && !m.hidden);
  const i = msgs.indexOf(msg);
  const before = (i >= 0 ? msgs.slice(0, i) : msgs).slice(-6);
  const name = playerName(project, session);
  const lines = before.map((m) => {
    const who = m.role === 'player' ? name : m.charId ? (getEntry(project, m.charId) || {}).name || 'Character' : 'Narrator';
    return `${who}: ${msgText(m)}`;
  });
  let out = lines.join('\n\n');
  if (out.length > limit) out = out.slice(out.length - limit);
  return out || '(the chat starts here)';
}

function sheetText(entry, limit = 2500) {
  if (!entry) return '(no sheet: the narrator)';
  const f = isObj(entry.fields) ? entry.fields : {};
  const parts = [entry.summary, entry.body, f.personality, f.appearance, f.scenario, f.speech, f.secrets].map(str).filter((x) => x.trim());
  const out = parts.join('\n');
  return (out.length > limit ? out.slice(0, limit) : out) || '(no sheet)';
}

function formatOf(ctx, project, session) {
  try {
    const reg = ctx && ctx.presets && typeof ctx.presets.get === 'function' ? ctx.presets : null;
    return reg ? formatProfileOf(resolveStack(reg, project, null, session, 'play.turn')) : { kind: 'generic', lock: '' };
  } catch {
    return { kind: 'generic', lock: '' };
  }
}

/**
 * Review a reply's shown version. Never throws: a failed model check sets `status: 'error'` and
 * keeps the quick-check findings; an abort sets 'cancelled'.
 * @param {object} ctx app context
 * @param {object} project
 * @param {object} session
 * @param {object} msg
 * @param {{ forge?: { systemPreamble?: string, logitBias?: object[] }|null, signal?: AbortSignal,
 *   finishReason?: string, offline?: string, now?: () => string }} [opts] forge: the Backroom preset the launcher
 *   read; offline: why the critic model is known to be down (the model check is skipped and this is kept)
 * @returns {Promise<{ key: string, at: string, status: 'ok'|'issues'|'error'|'cancelled', findings: object[],
 *   model: string, checked: string[], error?: string, offline?: string }>}
 */
export async function reviewReply(ctx, project, session, msg, { forge = null, signal, finishReason = '', offline = '', now = () => new Date().toISOString() } = {}) {
  const key = reviewKey(msg);
  const text = msgText(msg);
  const fmt = formatOf(ctx, project, session);
  const msgs = (session.messages || []).filter((m) => m.role !== 'system');
  const i = msgs.indexOf(msg);
  const previous = msgs.slice(0, i >= 0 ? i : msgs.length).filter((m) => m.role === 'narrator' || m.role === 'character').slice(-3).map(msgText);
  const player = playerName(project, session);
  const findings = quickChecks(text, { player, profile: fmt.kind, previous, finishReason });
  const review = { key, at: now(), status: 'ok', findings, model: '', checked: ['quick'] };
  const route = criticRoute(ctx && ctx.settings);
  if (route && offline) review.offline = str(offline).slice(0, 200);
  else if (route) {
    const speaker = msg.charId ? getEntry(project, msg.charId) : null;
    const extra = {};
    if (route.llama) {
      extra.chat_template_kwargs = { enable_thinking: false }; // a judge answers, it does not think aloud
      const bias = forge && Array.isArray(forge.logitBias) ? forge.logitBias : [];
      if (bias.length) extra.logit_bias = bias.map((b) => [str(b.text), Number(b.value) || 0]);
    }
    try {
      const r = await ctx.run('critic.check', {
        project, session, signal,
        vars: {
          player, speaker: speaker ? speaker.name : 'the narrator', reply: text,
          format: str(fmt.lock).trim().slice(0, 2500) || 'No fixed format: prose with dialogue.',
          sheet: sheetText(speaker), recent: recentText(project, session, msg)
        },
        extraSystem: forge && str(forge.systemPreamble) ? str(forge.systemPreamble) : undefined,
        extra: Object.keys(extra).length ? extra : undefined,
        retries: 1
      });
      review.model = str(r.model);
      review.checked.push('model');
      const seen = new Set(findings.map((f) => `${f.kind}:${flat(f.quote)}`));
      for (const f of modelFindings(text, r.value)) {
        const k = `${f.kind}:${flat(f.quote)}`;
        if (!seen.has(k)) { seen.add(k); findings.push(f); }
      }
    } catch (err) {
      if (err && (err.code === 'aborted' || err.name === 'AbortError')) review.status = 'cancelled';
      else { review.status = 'error'; review.error = str(err && err.message).slice(0, 200) || 'the second opinion did not answer'; }
    }
  }
  if (review.status === 'ok' && findings.length) review.status = 'issues';
  return review;
}

// ---------- acting on a review ----------

/** The serious findings (what automatic fixing acts on). */
export function highFindings(review) {
  return review && Array.isArray(review.findings) ? review.findings.filter((f) => f.severity === 'high') : [];
}

/**
 * Whether a reply should be written again automatically: mode 'fix', the review still matches the
 * shown version, a serious finding, the message is the chat's last reply, and it was not already
 * fixed once (a fixed reply is only flagged).
 * @param {object} settings
 * @param {object} session
 * @param {object} msg
 * @param {object} review
 * @returns {boolean}
 */
export function shouldAutoFix(settings, session, msg, review) {
  if (criticSettings(settings).mode !== 'fix' || !msg || msg.criticFixed) return false;
  if (!review || review.key !== reviewKey(msg) || !highFindings(review).length) return false;
  const msgs = (session && session.messages) || [];
  const last = [...msgs].reverse().find((m) => m.role !== 'system');
  return last === msg;
}

/**
 * The note for the writer when a reply is written again from its review (data: CRITIC.fixNote).
 * @param {object} review
 * @param {{ only?: 'high'|'all' }} [opts]
 * @returns {string}
 */
export function fixGuidance(review, { only = 'all' } = {}) {
  const list = (only === 'high' ? highFindings(review) : (review && review.findings) || []);
  if (!list.length) return '';
  const notes = list.map((f) => `- ${f.label}: "${f.quote}"${f.note ? ` (${f.note})` : ''}`).join('\n');
  return renderMacros(CRITIC.fixNote, { notes });
}

// Text cleanup for model replies and request metadata. Helpers behind context.js.

const PREFACE_RE = /^(?:sure|certainly|of course|okay|ok|alright|all right|absolutely|great|understood|here(?:'s|’s| is| are| you go| goes)|below is|as requested)\b/i;

function norm(s) {
  return String(s || '').toLowerCase().replace(/\{\{[^}]*\}\}/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** True for a short "Sure, here is the next part:" style line. */
function isPreface(line) {
  const l = line.trim();
  if (!l || l.length > 160) return false;
  if (!PREFACE_RE.test(l)) return false;
  return /[:!.]$/.test(l) || /\bhere\b/i.test(l) || /\b(story|continu|scene|passage|opening|text|version|rewrite|draft)/i.test(l);
}

/** True when `line` repeats the start of the task instruction. */
function isEcho(line, instruction) {
  const a = norm(line);
  if (a.length < 20) return false;
  const b = norm(instruction);
  return b.startsWith(a) || (a.length >= 30 && b.includes(a));
}

function dropLeadingLines(text, test) {
  let t = text;
  for (let i = 0; i < 2; i++) {
    const nl = t.indexOf('\n');
    const first = nl < 0 ? t : t.slice(0, nl);
    if (nl < 0 || !test(first)) break;
    t = t.slice(nl + 1).replace(/^\s+/, '');
  }
  return t;
}

/**
 * Clean prose from a model: trimmed, with a leading echo of the instruction or a leading
 * "Sure, here is..." preface line removed. (Thinking is already stripped by chat().)
 * @param {string} text
 * @param {string} [instruction]
 * @returns {string}
 */
export function cleanProse(text, instruction = '') {
  const t = String(text || '').trim();
  const out = dropLeadingLines(t, (line) => isPreface(line) || isEcho(line, instruction));
  return out.trim() || t;
}

const QUOTE_PAIRS = [['"', '"'], ['“', '”'], ['«', '»'], ['„', '“'], ['\'', '\''], ['‘', '’'], ['「', '」']];

/**
 * Clean a text-task reply: trimmed, a preface line removed, a wrapping code fence removed, and
 * one pair of quotes removed only when it wraps the whole text (no quote of either kind inside).
 * @param {string} text
 * @returns {string}
 */
export function cleanText(text) {
  let t = String(text || '').trim();
  const fence = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
  if (fence) t = fence[1].trim();
  const nl = t.indexOf('\n');
  if (nl > 0 && isPreface(t.slice(0, nl))) {
    t = t.slice(nl + 1).trim();
    const f2 = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
    if (f2) t = f2[1].trim();
  }
  for (const [open, close] of QUOTE_PAIRS) {
    if (t.length > 2 && t.startsWith(open) && t.endsWith(close)) {
      const inner = t.slice(open.length, t.length - close.length);
      if (!inner.includes(open) && !inner.includes(close)) {
        t = inner.trim();
      }
      break;
    }
  }
  return t;
}

/**
 * Separator between text cut off at the length limit and its continuation: nothing when either
 * side already has whitespace or the continuation starts with closing punctuation, else a space.
 * @param {string} soFar
 * @param {string} next
 * @returns {string}
 */
export function joinContinuation(soFar, next) {
  if (!soFar || !next) return '';
  if (/\s$/.test(soFar) || /^\s/.test(next)) return '';
  if (/^[,.;:!?…)\]}’”»'-]/.test(next)) return '';
  return ' ';
}

/**
 * Request metadata about the project (SPEC 6.4 meta.project), extended with names the offline
 * demo and diagnostics use. Never contains story text beyond the premise.
 * @param {object|null} project
 * @returns {object}
 */
export function projectMeta(project) {
  if (!project) return { title: '', premise: '', genreIds: [], ratingId: '', world: '', cast: [], places: [] };
  const codex = Array.isArray(project.codex) ? project.codex : [];
  return {
    title: project.title || '',
    premise: project.premise || '',
    genreIds: (project.settings && project.settings.genreIds) || [],
    ratingId: (project.settings && project.settings.ratingId) || '',
    world: (project.world && project.world.name) || '',
    cast: codex.filter((e) => e.type === 'character' && e.enabled !== false).map((e) => ({ id: e.id, name: e.name, role: (e.fields && e.fields.role) || '' })),
    places: codex.filter((e) => e.type === 'location' && e.enabled !== false).map((e) => e.name)
  };
}

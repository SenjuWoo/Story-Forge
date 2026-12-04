// Context inspector drawer: what the last model request sent (token counts per part, lore and cast
// names, cuts, the messages themselves). Reads app.lastReport (fed by ctx 'call' events).

import { h, Drawer, Meter, Badge, Button, EmptyState, copyText, toast } from './kit.js';
import { compactNumber } from './shell-topbar.js';

function contentText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (p && p.type === 'text' ? p.text : p && p.type === 'image_url' ? '[image]' : '')).join('\n');
  return '';
}

function section(title, ...children) {
  return h('section.insp-section', null, h('h3.insp-h', null, title), ...children.filter(Boolean));
}

// Lore rows: what went in and why, then what stayed out and why (core/lore.js loreReason).
function loreRows(rows) {
  const sent = rows.filter((x) => x.fired);
  const out = rows.filter((x) => !x.fired && x.reason !== 'disabled');
  const row = (x) => h('li.insp-lore-row', { dataset: { reason: x.reason } }, h('span', null, String(x.name)), h('span.faint', null, ` ${x.why || x.reason}`));
  return h('div.insp-lore-wrap', null,
    sent.length ? h('ul.insp-cuts.insp-lore', null, sent.map(row)) : h('p.faint', null, 'None'),
    out.length ? h('details.insp-lore-out', null, h('summary.faint', null, `${out.length} not sent`), h('ul.insp-cuts.insp-lore', null, out.map(row))) : null);
}

function cardLine(c) {
  if (!c.on) return `${c.name}: the project has card instructions turned off.`;
  const parts = [c.systemPrompt ? 'system prompt' : '', c.postHistory ? 'post-history instructions' : '', (c.depthPrompts || []).length ? `depth prompt (${c.depthPrompts.join(', ')})` : ''].filter(Boolean);
  return parts.length ? `${c.name}: ${parts.join(', ')}.` : `${c.name} brings no instructions of their own.`;
}

/**
 * Build the inspector body for a report. Exported for views that embed it.
 * @param {object|null} r report (SPEC 6.3 + ctx extras)
 * @returns {HTMLElement}
 */
export function inspectorBody(r) {
  if (!r) {
    return EmptyState({ icon: 'layers', title: 'Nothing sent yet', body: 'After the next model request this shows every part of the prompt: system text, story so far, lore and cast, and what was cut to fit.' });
  }
  const t = r.tokens || {};
  const budget = Number(r.budget) || Number(r.contextTokens) || 0;
  const meter = (label, v) => Meter({ label, value: Number(v) || 0, max: budget || Math.max(1, Number(t.total) || 1), format: (x) => `${compactNumber(x)} tok` });
  const names = (list) => (list && list.length
    ? h('div.insp-chips', null, list.map((n) => Badge({ label: String(n) })))
    : h('p.faint', null, 'None'));
  return h('div.insp', null,
    h('div.insp-summary', null,
      Meter({ label: 'Total', value: Number(t.total) || 0, max: budget || 1, tone: 'auto', format: (v, m) => `${compactNumber(v)} / ${compactNumber(m)} tokens` }),
      h('p.insp-model.dim', null, [r.provider, r.model].filter(Boolean).join(' · ') || 'Unknown model', r.taskId ? ` · task ${r.taskId}` : '')),
    section('Parts', meter('System and directives', t.system), meter('Story so far', t.history), meter('Instruction', t.post),
      h('p.faint.insp-line', null, `${r.historyTurns ?? 0} history turns kept, ${r.droppedTurns ?? 0} dropped${r.maxOutputTokens ? `, ${compactNumber(r.maxOutputTokens)} tokens reserved for the reply` : ''}.`)),
    section('Lore in context', Array.isArray(r.loreDetail) && r.loreDetail.length ? loreRows(r.loreDetail) : names(r.lore)),
    section('Cast in context', names(r.cast)),
    r.card ? section('Card instructions', h('p.faint.insp-line', null, cardLine(r.card))) : null,
    Array.isArray(r.recall) && (r.recall.length || r.recallNote) ? section('Recalled from earlier',
      r.recall.length
        ? h('ul.insp-cuts.insp-lore', null, r.recall.map((c) => h('li.insp-lore-row', null, h('span', null, String(c.label || c.name || '')), h('span.faint', null, ` score ${c.score}, ${c.tokens} tok`))))
        : null,
      h('p.faint.insp-line', null, `${r.recallMode === 'meaning' ? 'By meaning' : 'By keywords'}${r.recallNote ? `. ${r.recallNote}` : '.'}`)) : null,
    Array.isArray(r.banned) && r.banned.length ? section('Banned words', names(r.banned)) : null,
    section('Cuts to fit the budget', r.cuts && r.cuts.length
      ? h('ul.insp-cuts', null, r.cuts.map((c) => h('li', null, String(c))))
      : h('p.faint', null, 'Nothing was cut.')),
    Array.isArray(r.messages) && r.messages.length
      ? section('Messages',
        h('div.insp-msgs', null, r.messages.map((m, i) => h('details.insp-msg', { open: i === r.messages.length - 1 },
          h('summary', null, h('span.insp-role', null, m.role), h('span.faint', null, ` ${compactNumber(contentText(m.content).length / 3.6)} tok`)),
          h('pre.insp-pre', null, contentText(m.content))))),
        Button({
          label: 'Copy prompt', icon: 'copy', variant: 'ghost', size: 'sm',
          onClick: async () => {
            const ok = await copyText(r.messages.map((m) => `### ${m.role}\n${contentText(m.content)}`).join('\n\n'));
            toast(ok ? 'Prompt copied' : 'Copy failed', { tone: ok ? 'ok' : 'warn', ms: 1800 });
          }
        }))
      : null);
}

/**
 * Open the drawer.
 * @param {object} app
 */
export function openContextInspector(app) {
  return Drawer({ side: 'right', title: 'Context inspector', size: '460px', class: 'shell-inspector', body: inspectorBody(app.lastReport.peek()) });
}

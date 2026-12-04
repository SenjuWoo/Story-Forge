// World view: the leader's panel (0.4.0). In the role "lead" you run the world by orders: CEO of a
// company, mayor of a town or city, ruler of a country, sovereign of the world, head of a house.
// The panel shows your approval and its trend, who backs you and who wants you gone, the company
// dashboard at the company scale (cash, revenue, burn, morale, reputation, product, valuation, each
// with a trend arrow), the directives you can give now and a box for orders in your own words.
// The engine decides what an order does (core/sim-lead.js); this file only asks what and whom.
//
// `v` is the view context: { app, getProject, runner, refresh(), root, render(), changeRole() }.

import { h, clear, Button, TextArea, Meter, Modal, Select, Field, Segmented, toast, icon, signal } from './kit.js';
import { leadOptions, leadAct, leadView } from '../core/sim-lead.js';
import { leadTitle } from '../core/sim.js';

const TREND_ICON = { 1: 'arrow-up', '-1': 'arrow-down' };
const TREND_WORD = { 1: 'rising', '-1': 'falling', 0: 'steady' };
const TARGET_LABEL = { person: 'Who', department: 'Which department', rival: 'Which rival', faction: 'Which faction', place: 'Where' };

/** Give one order through the runner. Resolves the result or null. */
async function runOrder(v, directive, label) {
  const res = await v.runner.act(label, (signal) => leadAct(v.app.ctx, v.getProject(), directive, { signal }));
  if (res && res.value) {
    const d = res.value.delta;
    toast(`${res.value.name}: approval ${d > 0 ? '+' : ''}${d}`, { tone: d >= 0 ? 'ok' : 'warn' });
    v.refresh();
  }
  return res;
}

/** The small form for an order with a target, an option or words. */
function orderForm(v, o, title) {
  const values = {
    targetId: o.choices && o.choices.length ? o.choices[0].id : '',
    option: o.options ? o.options[0].id : '',
    text: ''
  };
  const parts = [];
  if (o.choices) {
    parts.push(Field({ label: TARGET_LABEL[o.target] || 'Who' }, Select({
      value: values.targetId, class: 'world-lead-field-target',
      options: [...(o.target === 'department' && o.id === 'hire' ? [{ value: '', label: 'Wherever they are needed' }] : []), ...o.choices.map((c) => ({ value: c.id, label: c.name }))],
      onChange: (x) => { values.targetId = x; }
    })));
  }
  if (o.options) {
    const opt = signal(values.option);
    parts.push(Field({ label: 'How' }, Segmented({ value: opt, size: 'sm', ariaLabel: 'How', class: 'world-lead-field-option', options: o.options.map((x) => ({ value: x.id, label: x.name })), onChange: (x) => { values.option = x; } })));
  }
  if (o.text) {
    parts.push(Field({ label: o.text === 'required' ? 'In your words' : 'In your words (optional)' }, TextArea({
      rows: 2, autosize: true, class: 'world-lead-field-text', placeholder: o.id === 'goal' ? 'Ship Spark 3.0 by the end of the month.' : 'From Monday, everyone is in the office by eight.',
      onInput: (x) => { values.text = x; }
    })));
  }
  return Modal({
    title, icon: 'star', class: 'world-lead-dialog', size: 'sm',
    body: h('div.world-form', null, h('p.world-faint', null, o.hint), ...parts),
    actions: [
      { label: 'Cancel' },
      {
        label: 'Give the order', variant: 'primary', icon: 'send',
        onClick: async () => {
          if (o.text === 'required' && !values.text.trim()) { toast('Write what you want to say first.', { tone: 'warn' }); return false; }
          const res = await runOrder(v, { id: o.id, targetId: values.targetId || undefined, option: values.option || undefined, text: values.text.trim() || undefined }, o.name);
          return res ? undefined : false;
        }
      }
    ]
  });
}

/** One dashboard tile: label, value, trend arrow; the hint is the tooltip. */
function tile(m) {
  return h('div.world-lead-tile', { dataset: { metric: m.id, good: m.good === null ? 'none' : String(m.good) }, title: m.hint },
    h('span.world-lead-tile-label', null, m.label),
    h('strong.world-lead-tile-value', null, m.text),
    h('span.world-lead-trend', { 'aria-label': TREND_WORD[m.trend] }, m.trend ? icon(TREND_ICON[m.trend], { size: 14 }) : h('span.world-lead-flat', { 'aria-hidden': 'true' }, '–')));
}

/** "Lead": approval, dashboard, directives and free orders. */
export function createLeadPanel(v) {
  const el = h('div.world-lead');
  let text = '';

  const sendFree = async (input) => {
    const t = input.getValue().trim();
    if (!t) { toast('Write the order first.', { tone: 'warn' }); return; }
    const res = await runOrder(v, { text: t }, 'Your order');
    if (res) { text = ''; refresh({ force: true }); }
  };

  function refresh({ force = false } = {}) {
    // A tick redraws the panel; never while you are typing an order.
    const active = globalThis.document && globalThis.document.activeElement;
    if (!force && active && el.contains(active) && active.matches('textarea')) return;
    clear(el);
    const p = v.getProject();
    if (!p || !p.sim) return;
    const sim = p.sim;
    const title = leadTitle(sim.scale);
    if (sim.role !== 'lead') {
      el.appendChild(h('div.world-player-off.world-lead-off', null,
        h('p', null, `As ${title} you run this world by orders instead of miracles: every directive moves the numbers, people remember it, and your approval rises or falls with what you do.`),
        Button({ label: `Take charge as ${title}`, icon: 'star', size: 'sm', variant: 'primary', class: 'world-lead-start', onClick: (e) => v.changeRole('lead', e.currentTarget) })));
      return;
    }
    const view = leadView(p);
    const options = leadOptions(p);
    const approval = Meter({ label: 'Approval', value: view.approval, max: 100, tone: view.approval < 25 ? 'danger' : view.approval < 45 ? 'warn' : 'ok', format: (x) => `${Math.round(x)}%` });
    const company = view.company;
    const input = TextArea({
      rows: 2, autosize: true, value: text, class: 'world-lead-input', ariaLabel: 'Your order',
      placeholder: sim.scale === 'company' ? 'Fire Marcus. Cut the design budget. Everyone works Saturday.' : 'Raise taxes on the harbour. Put the guards on the market. Declare a holiday.',
      onInput: (t) => { text = t; }, onSubmit: () => sendFree(input)
    });
    const who = (list, label) => (list.length ? h('p.world-lead-people', null, h('span.world-faint', null, `${label}: `), list.map((x) => `${x.name} (${x.opinion > 0 ? '+' : ''}${x.opinion})`).join(', ')) : null);
    // h() drops null children, so optional parts go through it.
    el.appendChild(h('div.world-lead-body', null,
      h('header.world-lead-head', null,
        h('div.world-lead-who', null,
          h('strong.world-lead-title', null, company ? `${title} of ${company.name}` : title),
          h('span.world-faint', null, `${view.orders} ${view.orders === 1 ? 'order' : 'orders'} given${view.ruler ? ` · ruling through ${view.ruler}` : ''}${view.crises ? ` · ${view.crises} ${view.crises === 1 ? 'crisis' : 'crises'}` : ''}`)),
        h('div.world-lead-approval', { dataset: { trend: String(view.trend) } }, approval,
          h('span.world-lead-trend', { 'aria-label': `approval ${TREND_WORD[view.trend]}` }, view.trend ? icon(TREND_ICON[view.trend], { size: 14 }) : null))),
      who(view.supporters, 'Behind you'),
      who(view.critics, 'Against you'),
      company ? h('section.world-lead-dash', { 'aria-label': `${company.name} dashboard` },
        h('div.world-lead-tiles', null, company.metrics.map(tile)),
        h('p.world-lead-runway.world-faint', null, [
          company.runway >= 99 ? 'Profitable' : `${company.runway} ${company.runway === 1 ? 'month' : 'months'} of runway`,
          company.crunch ? 'crunch on' : '',
          company.launches ? `${company.launches} ${company.launches === 1 ? 'launch' : 'launches'}` : '',
          company.owner ? `owned by ${company.owner}` : ''
        ].filter(Boolean).join(' · ')),
        company.offer ? h('p.world-lead-offer', null, icon('star', { size: 13 }), ` ${company.offer.from} offers ${company.offer.text} for the company.`) : null) : null,
      view.goal ? h('p.world-lead-goal', null, h('span.world-faint', null, 'Goal: '), view.goal) : null,
      view.last ? h('p.world-lead-last', null, h('span.world-faint', null, 'Last order: '), view.last.line) : null,
      // Your own words first (always in view), then the grid of directives.
      h('div.world-lead-free', null, input,
        h('div.world-player-actions', null,
          Button({ label: 'Give the order', icon: 'send', size: 'sm', variant: 'primary', class: 'world-lead-send', disabled: () => v.runner.busy.get(), onClick: () => sendFree(input) }),
          h('span.world-faint.world-lead-free-note', null, sim.settings.mode === 'rules' ? 'Rules mode: matched to the nearest order.' : 'One model call picks the order.'))),
      h('section.world-lead-orders', null,
        h('h3.world-soc-h', null, 'Orders'),
        h('div.world-lead-grid', { role: 'group', 'aria-label': 'Directives' }, options.map((o) => h('button.world-lead-dir', {
          type: 'button', dataset: { directive: o.id }, title: o.hint, disabled: () => v.runner.busy.get(),
          onClick: () => {
            if (!o.choices && !o.options && !o.text) runOrder(v, { id: o.id }, o.name);
            else orderForm(v, o, o.name);
          }
        }, h('strong.world-lead-dir-name', null, o.name), h('span.world-lead-dir-hint', null, o.hint)))))));
  }
  return { el, refresh };
}

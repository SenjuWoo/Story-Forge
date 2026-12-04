// Self-test steps for the leader role (0.4.0). Run by ../selftest.js under ?selftest=1 against the
// offline demo writer and a memory store: the company starter in rules mode, take charge as CEO,
// give orders, watch the dashboard and the approval move.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';

const S = { id: null };
const P = (app) => app.project.get();
const sim = (app) => P(app).sim;
const all = (sel) => [...document.querySelectorAll(sel)];
const tileText = (id) => (document.querySelector(`.world-lead-tile[data-metric="${id}"] .world-lead-tile-value`) || {}).textContent || '';

async function clickText(waitFor, sel, label) {
  const el = await waitFor(() => all(sel).find((b) => b.textContent.includes(label) && !b.disabled));
  el.click();
  return el;
}

export const steps = [
  {
    name: 'company starter: rules mode, take charge as CEO, the dashboard shows',
    async run(app, { go, click, waitFor, expect }) {
      const starter = STARTERS.find((s) => s.scale === 'company');
      expect(!!starter, 'a company starter ships');
      const p = await app.addProject(projectFromStarter(starter));
      S.id = p.id;
      await go(`#/p/${p.id}/world`);
      await waitFor('.world-scale-card[data-scale="company"][aria-pressed="true"]');
      await clickText(waitFor, '.world-mode-card', 'Rules only');
      await click('.world-begin');
      await waitFor(() => P(app).sim);
      expect(sim(app).scale === 'company' && sim(app).settings.mode === 'rules', 'a company in rules mode');
      // Watch first, then take charge from the role switch: the leader is named for the scale.
      await waitFor('.world-role');
      await clickText(waitFor, '.world-role [role="radio"]', 'Watch');
      await waitFor(() => sim(app).role === 'watch');
      await clickText(waitFor, '.world-role [role="radio"]', 'CEO');
      await waitFor(() => sim(app).role === 'lead');
      expect(!!sim(app).lead, 'the leader has a standing');
      await waitFor('.world-lead-tile[data-metric="cash"]');
      expect(all('.world-lead-tile').length === 7, 'seven dashboard tiles');
      expect(document.querySelector('.world-lead-title').textContent.startsWith('CEO of '), 'the panel names the CEO');
      expect(all('.world-lead-dir').length >= 10, 'directives to give');
    }
  },
  {
    name: 'an order moves the dashboard and the approval; free words work without a model',
    async run(app, { go, click, type, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      await waitFor('.world-lead-dir[data-directive="bonus"]');
      const cash = tileText('cash');
      const morale = tileText('morale');
      const approval = sim(app).lead.approval;
      await click('.world-lead-dir[data-directive="bonus"]');
      await waitFor(() => sim(app).lead.orders === 1);
      await waitFor(() => tileText('cash') !== cash);
      expect(tileText('morale') !== morale || sim(app).lead.approval !== approval, 'morale or approval moved');
      expect(sim(app).lead.approval > approval, 'a bonus is popular');
      expect(sim(app).log.some((e) => e.leadId === 'bonus'), 'the order is in the feed');
      // An order with a target opens a small form.
      await click('.world-lead-dir[data-directive="budget"]');
      await waitFor('.world-lead-dialog');
      await clickText(waitFor, '.world-lead-dialog button', 'Give the order');
      await waitFor(() => sim(app).lead.orders === 2);
      // Free words, rules mode: keyword mapping.
      await type('textarea.world-lead-input', 'Lay off a third of the staff');
      await click('.world-lead-send');
      await waitFor(() => sim(app).lead.orders === 3);
      expect(sim(app).lead.last.id === 'layoffs', `free words became layoffs (got ${sim(app).lead.last.id})`);
    }
  }
];

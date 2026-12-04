// Self-test steps for the Play view (V2). Run by ../selftest.js under ?selftest=1 with the offline
// demo writer and a memory store. Steps share one project created in the first step.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { newSession, newMsg, msgText } from '../../core/schema.js';

let pid = null;
const project = (app) => app.project.get();
const active = (app) => {
  const p = project(app);
  return p && p.play.sessions.find((s) => s.id === p.play.activeSessionId);
};
const lastMsgEl = () => [...document.querySelectorAll('.play-column .play-msg:not(.play-msg--pending)')].pop();

async function ensureProject(app, go) {
  if (!pid || !(await app.store.get('projects', pid))) {
    const p = await app.addProject(projectFromStarter(STARTERS[0]));
    pid = p.id;
  }
  await go(`#/p/${pid}/play`);
}

export const steps = [
  {
    name: 'new adventure session with two cast members opens with a message',
    async run(app, { go, click, waitFor, expect }) {
      pid = null;
      await ensureProject(app, go);
      expect(document.querySelector('#view').dataset.viewState === 'ready', 'play view is ready');
      await click('.play-empty .sf-btn--primary');
      await waitFor('.play-new-modal');
      const picked = document.querySelectorAll('.play-pick[aria-pressed="true"]').length;
      expect(picked === 2, `two cast members are picked by default (got ${picked})`);
      await click('.play-new-modal .sf-modal-foot .sf-btn--primary');
      const s = await waitFor(() => { const x = active(app); return x && x.messages.length === 1 && x; });
      expect(s.mode === 'adventure' && s.castIds.length === 2, 'adventure with two in the cast');
      await waitFor('.play-column .play-msg--narrator');
      expect(msgText(s.messages[0]).length > 20, 'the opening has text');
      expect(document.querySelectorAll('.play-cast-chip').length === 2, 'the scene bar shows both');
    }
  },
  {
    name: 'a Say turn gets a reply',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      await click('.play-modes [role="radio"]:nth-child(2)');
      expect(document.querySelector('.play-input-box').placeholder.includes('say'), 'placeholder follows the mode');
      await type('.play-input-box', 'Who left the lantern burning?');
      await click('.play-send');
      const s = active(app);
      await waitFor(() => s.messages.length === 3 && !document.querySelector('.play-msg--pending'));
      expect(s.messages[1].role === 'player' && s.messages[1].inputMode === 'say', 'the player line is stored as Say');
      expect(['narrator', 'character'].includes(s.messages[2].role) && msgText(s.messages[2]).length > 0, 'a reply came back');
      await waitFor('.play-msg--player.play-msg--say');
      expect(document.querySelector('.play-input-box').value === '', 'the input is cleared');
    }
  },
  {
    name: 'regenerate adds a version and swiping changes the shown text',
    async run(app, { go, click, type, waitFor, expect, text }) {
      await ensureProject(app, go);
      const s = active(app);
      const reply = s.messages[s.messages.length - 1];
      await click('.play-regen');
      await waitFor(() => reply.versions.length === 2 && reply.active === 1);
      await waitFor(() => text('.play-swipe-count') === '2 / 2');
      // Make version 2 distinct through the editor (the demo writer is deterministic).
      await click(`[data-msg-id="${reply.id}"] .play-edit-btn`);
      await type('.play-edit', 'The second telling: the lantern gutters and goes out.');
      await click('.play-edit-save');
      await waitFor(() => msgText(reply) === 'The second telling: the lantern gutters and goes out.');
      const before = lastMsgEl().querySelector('.play-msg-text').textContent;
      await click(`[data-msg-id="${reply.id}"] .play-swipe-prev`);
      await waitFor(() => reply.active === 0 && text('.play-swipe-count') === '1 / 2');
      const after = lastMsgEl().querySelector('.play-msg-text').textContent;
      expect(after !== before && !after.includes('second telling'), 'the shown text changed back to version 1');
      await click(`[data-msg-id="${reply.id}"] .play-swipe-next`);
      await waitFor(() => reply.active === 1);
    }
  },
  {
    name: 'suggested actions appear and one fills the input',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      await click('.play-suggest-btn');
      const n = await waitFor(() => document.querySelectorAll('.play-chip').length);
      expect(n === 3, `three suggestions (got ${n})`);
      const chip = document.querySelector('.play-chip');
      const t = chip.textContent;
      await click('.play-chip');
      expect(document.querySelector('.play-input-box').value === t, 'the input holds the suggestion');
      expect(document.querySelector('.play-modes [aria-checked="true"]').textContent.trim() === 'Do', 'an action goes in Do mode');
      expect(!document.querySelector('.play-chip'), 'chips are cleared');
      document.querySelector('.play-input-box').value = '';
    }
  },
  {
    name: 'an edited message persists after save and reload',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const first = s.messages[0];
      await click(`[data-msg-id="${first.id}"] .play-edit-btn`);
      await type('.play-edit', 'Edited opening: fog over Saltmarsh Lane.');
      await click('.play-edit-save');
      expect(msgText(first) === 'Edited opening: fog over Saltmarsh Lane.', 'edited in memory');
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', pid);
      const stored = doc.play.sessions.find((x) => x.id === s.id).messages[0];
      expect(msgText(stored) === 'Edited opening: fog over Saltmarsh Lane.', 'the stored project has the edit');
      await go('#/home');
      await go(`#/p/${pid}/play`);
      await waitFor(() => (document.querySelector(`[data-msg-id="${first.id}"] .play-msg-text`)?.textContent || '').includes('fog over Saltmarsh Lane'));
    }
  },
  {
    name: 'continuity Update now fills the ledger',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      s.continuity = '';
      await click('.play-cont-btn');
      await waitFor('.play-cont-drawer');
      await click('.play-ledger-update');
      await waitFor(() => s.continuity && document.querySelector('.play-ledger').value.length > 10);
      expect(s.continuity.includes('PRESENT') || s.continuity.length > 20, 'the ledger has content');
    }
  },
  {
    name: '?session= opens the named session',
    async run(app, { go, waitFor, expect, text }) {
      await ensureProject(app, go);
      const p = project(app);
      const other = newSession({ title: 'Possessed by the tide', mode: 'adventure', castIds: [] });
      other.messages.push(newMsg('narrator', 'The water rose to the third step and stopped, listening.'));
      p.play.sessions.push(other);
      expect(await app.saveProject({ now: true }), 'saved');
      await go(`#/p/${pid}/play?session=${other.id}`);
      await waitFor(() => text('.play-scene-title') === 'Possessed by the tide');
      await waitFor(() => (document.querySelector('.play-column')?.textContent || '').includes('third step'));
      expect(p.play.activeSessionId === other.id, 'it became the active session');
    }
  }
];

// Self-test steps for the World view (V4). Run by ../selftest.js under ?selftest=1 against the
// offline demo writer and a memory store. Steps share one project (created in the first step).

import { STARTERS, NEEDS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { simTime } from '../../core/sim.js';

const S = { id: null, charId: null };
const P = (app) => app.project.get();
const sim = (app) => P(app).sim;
const all = (sel) => [...document.querySelectorAll(sel)];
const visibleTokens = () => all('.world-token').filter((t) => !t.hidden);
const lastId = (app) => { const log = sim(app).log; return log.length ? log[log.length - 1].id : null; };
const newEvents = (app, since) => { const log = sim(app).log; const i = since ? log.findIndex((e) => e.id === since) : -1; return log.slice(i + 1); };

/** Click the first element matching `sel` whose text includes `label`. */
async function clickText(waitFor, sel, label) {
  const el = await waitFor(() => all(sel).find((b) => b.textContent.includes(label) && !b.disabled));
  el.click();
  return el;
}

async function setMode(waitFor, mode) {
  const label = mode === 'rules' ? 'Rules' : 'Model';
  await clickText(waitFor, '.world-mode [role="radio"]', label);
}

export const steps = [
  {
    name: 'start screen shows the cast and brings the world to life',
    async run(app, { go, click, type, waitFor, expect }) {
      const p = await app.addProject(projectFromStarter(STARTERS[0]));
      S.id = p.id;
      await go(`#/p/${p.id}/world`);
      await waitFor('.world-start');
      const chars = P(app).codex.filter((e) => e.type === 'character' && e.enabled !== false);
      S.charId = chars[0].id;
      expect(all('.world-cast').length === chars.length, `the cast lists ${chars.length} characters (got ${all('.world-cast').length})`);
      expect(P(app).sim === null, 'no simulation before starting');
      await type('.world-start-opts input[type="number"]', '1');
      await click('.world-begin');
      await waitFor(() => P(app).sim);
      expect(Object.keys(sim(app).agents).length === chars.length, 'one agent per character');
      expect(sim(app).seed === 1, 'the seed from the start screen is used');
      expect(sim(app).settings.mode === 'llm', 'model-directed is the default mode');
      await waitFor('.world-map');
    }
  },
  {
    name: 'map renders one node per location and one token per agent',
    async run(app, { go, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      await waitFor('.world-node');
      const locs = P(app).codex.filter((e) => e.type === 'location' && e.enabled !== false);
      expect(all('.world-node').length === locs.length, `${locs.length} place nodes (got ${all('.world-node').length})`);
      const agents = Object.keys(sim(app).agents).length;
      await waitFor(() => visibleTokens().length === agents);
      for (const t of visibleTokens()) expect(all(`.world-node[data-loc-id="${t.dataset.loc}"]`).length === 1, 'every token sits at a node');
      expect(all('.world-edge').length > 0, 'links are drawn as edges');
    }
  },
  {
    name: 'Step advances the clock and adds feed items',
    async run(app, { go, click, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      const t0 = simTime(sim(app)).t;
      const items0 = all('.world-ev').length;
      await click('.world-step');
      await waitFor(() => simTime(sim(app)).t > t0);
      await waitFor(() => all('.world-ev').length > items0);
      expect(document.querySelector('.world-time-label').textContent === simTime(sim(app)).label, 'the clock bar shows simTime');
      await waitFor(() => app.tasks.get().length === 0);
    }
  },
  {
    name: 'rules mode: skip ahead one hour adds events without model calls',
    async run(app, { go, click, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      await setMode(waitFor, 'rules');
      await waitFor(() => sim(app).settings.mode === 'rules');
      const calls0 = P(app).stats.llmCalls;
      const simCalls0 = sim(app).stats.llmCalls;
      const ticks0 = sim(app).stats.ticks;
      const since = lastId(app);
      await click('.world-god-skip');
      await clickText(waitFor, '.sf-menu-item', 'One hour');
      await waitFor(() => sim(app).stats.ticks >= ticks0 + 2 && !document.querySelector('.world-skip') && app.tasks.get().length === 0);
      expect(newEvents(app, since).length > 0, 'the hour produced events');
      expect(P(app).stats.llmCalls === calls0 && sim(app).stats.llmCalls === simCalls0, 'no model calls');
      expect(sim(app).settings.mode === 'rules', 'still in rules mode');
    }
  },
  {
    name: 'model mode: one Step makes at most 3 calls',
    async run(app, { go, click, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      await setMode(waitFor, 'llm');
      await waitFor(() => sim(app).settings.mode === 'llm');
      const calls0 = sim(app).stats.llmCalls;
      const pcalls0 = P(app).stats.llmCalls;
      const ticks0 = sim(app).stats.ticks;
      await click('.world-step');
      await waitFor(() => sim(app).stats.ticks === ticks0 + 1 && app.tasks.get().length === 0);
      const d = sim(app).stats.llmCalls - calls0;
      expect(d >= 1 && d <= 3, `1..3 model calls (got ${d})`);
      expect(P(app).stats.llmCalls - pcalls0 <= 3, 'project call count grew by at most 3');
    }
  },
  {
    name: 'a world event appears in the feed',
    async run(app, { go, click, type, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      await click('.world-god-event');
      await type('.world-event-text', 'A bell rings once at midnight.');
      await clickText(waitFor, '.sf-modal-foot button', 'Make it happen');
      await waitFor(() => all('.world-ev[data-kind="user"] .world-ev-text').some((e) => e.textContent.includes('A bell rings once')));
      expect(sim(app).log.some((e) => e.type === 'user' && e.text === 'A bell rings once at midnight.'), 'logged as a user event');
    }
  },
  {
    name: 'inspector opens from ?agent=, shows needs and memories, a whisper adds a memory',
    async run(app, { go, click, type, waitFor, expect, text }) {
      await go(`#/p/${S.id}/world?agent=${S.charId}`);
      const name = P(app).codex.find((e) => e.id === S.charId).name;
      await waitFor(() => text('.world-insp-name') === name);
      expect(all('.world-need .sf-meter').length === NEEDS.length, `${NEEDS.length} need meters`);
      await waitFor('.world-mem');
      const thought = 'Nobody here is telling the truth about the light.';
      await click('.world-whisper');
      await type('.sf-modal textarea', thought);
      await click('.sf-modal-foot .sf-btn--primary');
      await waitFor(() => sim(app).agents[S.charId].memories.some((m) => m.kind === 'thought' && m.text === thought));
      await waitFor(() => all('.world-ev[data-kind="thought"]').length > 0);
      expect(all('.world-mem-text').every((e) => e.textContent.trim()), 'memories show their text');
      await type('.world-insp input[type="search"]', 'truth light');
      await waitFor(() => text('.world-mem-text') === thought);
      expect(!document.querySelector('.world-insp-body').textContent.includes('null'), 'no stray null text');
    }
  },
  {
    name: 'stepping at the call cap shows the cap notice instead of throwing',
    async run(app, { go, click, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      await setMode(waitFor, 'llm');
      sim(app).settings.callCap = sim(app).stats.llmCalls;
      const ticks0 = sim(app).stats.ticks;
      await click('.world-step');
      await waitFor('.world-notice[data-code="call_cap"]');
      expect(sim(app).stats.ticks === ticks0, 'no tick ran past the cap');
      await click('.world-notice-rules');
      await waitFor(() => sim(app).settings.mode === 'rules' && !document.querySelector('.world-notice'));
      sim(app).settings.callCap = 200;
    }
  },
  {
    name: 'novelise previews first and adds one prose block to the manuscript',
    async run(app, { go, click, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      const chapter = () => (P(app).story.chapters || []).find((c) => c.title === 'Living World');
      const before = chapter() ? chapter().blocks.length : 0;
      await click('.world-god-novel');
      await click('.world-novel-go');
      await waitFor(() => { const b = document.querySelector('.world-novel-add'); return b && !b.disabled; });
      expect(document.querySelector('.world-novel-text').textContent.trim().length > 40, 'the preview shows prose');
      expect((chapter() ? chapter().blocks.length : 0) === before, 'nothing is in the manuscript before Add');
      await click('.world-novel-add');
      await waitFor(() => chapter() && chapter().blocks.length === before + 1);
      document.querySelector('.world-novel-add').click(); // a second press must not add it again
      expect(chapter().blocks.length === before + 1, 'added exactly once');
      expect(chapter().blocks[chapter().blocks.length - 1].kind === 'prose', 'a prose block');
      await waitFor('.world-novel-write');
    }
  },
  {
    name: 'Step into them creates a session and opens Play on it',
    async run(app, { go, click, waitFor, expect }) {
      await go(`#/p/${S.id}/world?agent=${S.charId}`);
      const n0 = P(app).play.sessions.length;
      await click('.world-possess');
      await waitFor(() => app.route.get().name === 'play');
      const sessions = P(app).play.sessions;
      expect(sessions.length === n0 + 1, 'one new session');
      const s = sessions[sessions.length - 1];
      expect(app.route.get().params.query.session === s.id, 'the play route carries ?session=');
      expect(s.playerId === S.charId, 'the user plays that character');
    }
  },
  {
    name: 'Play then Pause runs at least one tick and leaves no task running',
    async run(app, { go, click, waitFor, expect, sleep }) {
      await go(`#/p/${S.id}/world`);
      await setMode(waitFor, 'rules');
      const ticks0 = sim(app).stats.ticks;
      await click('.world-play');
      await waitFor(() => sim(app).stats.ticks > ticks0);
      expect(app.tasks.get().some((t) => t.label === 'The world is living'), 'the loop shows as a task');
      await click('.world-play');
      await waitFor(() => app.tasks.get().length === 0);
      const after = sim(app).stats.ticks;
      await sleep(200);
      expect(sim(app).stats.ticks === after, 'nothing ticks after Pause');
      expect(document.querySelector('.world-play').textContent.includes('Play'), 'the button says Play again');
    }
  },
  {
    name: 'the simulation persists through a save and a reload from the store',
    async run(app, { go, waitFor, expect }) {
      await go(`#/p/${S.id}/world`);
      const ticks = sim(app).stats.ticks;
      const t = simTime(sim(app)).t;
      const logLen = sim(app).log.length;
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', S.id);
      expect(doc && doc.sim && doc.sim.stats.ticks === ticks, 'the stored project has the sim');
      await app.closeProject();
      await go(`#/p/${S.id}/world`);
      await waitFor('.world-node');
      expect(P(app).sim && P(app).sim.stats.ticks === ticks && simTime(P(app).sim).t === t, 'clock and ticks survive the reload');
      expect(P(app).sim.log.length === logLen, 'the event log survives');
      await waitFor(() => all('.world-ev').length > 0);
    }
  }
];

// Self-test steps for RPG mode in Play (SPEC 6.23). Run by ../selftest.js under ?selftest=1 with the
// offline demo writer: open the New adventure dialog through `?new=rpg`, start a built-in
// scenario with two players, take a Do turn (dice chip, a sheet change, the hot-seat turn passes),
// then resolve a round; last, Home's route (a newRpgProject doc with scenario=this&rules=story).

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { msgText } from '../../core/schema.js';
import { newRpgProject } from '../../core/rpg.js';

const active = (app) => {
  const p = app.project.get();
  return p && p.play.sessions.find((s) => s.id === p.play.activeSessionId);
};
const idle = () => !document.querySelector('.play-msg--pending');

export const steps = [
  {
    name: 'New adventure (?new=rpg): a built-in scenario with two players opens as its own story',
    async run(app, { go, click, type, waitFor, expect }) {
      const start = await app.addProject(projectFromStarter(STARTERS[0]));
      await go(`#/p/${start.id}/play?new=rpg&scenario=glass-vault&rules=rpg`);
      await waitFor('.rpg-new-modal');
      expect(document.querySelector('.rpg-scn[data-scenario="glass-vault"]').getAttribute('aria-pressed') === 'true', 'the scenario from the address is picked');
      await type('.rpg-player-name', 'Mara');
      await click('.rpg-add-row');
      const second = await waitFor(() => document.querySelectorAll('.rpg-player-name')[1]);
      await type(second, 'Kel');
      await click('.rpg-new-modal .sf-modal-foot .sf-btn--primary');
      const s = await waitFor(() => {
        const p = app.project.get();
        const x = active(app);
        return p && p.id !== start.id && p.ext && p.ext.rpg && p.ext.rpg.scenarioId === 'glass-vault' && x && x.rpg && x.messages.length === 1 && idle() && x;
      }, 15000);
      expect(s.rpg.party.map((x) => x.name).join(',') === 'Mara,Kel', 'two players on the sheet');
      expect(msgText(s.messages[0]).length > 30, 'the game master opened the scene');
      await waitFor(() => document.querySelectorAll('.rpg-panel:not([hidden]) .rpg-card').length === 2);
      expect(document.querySelector('.rpg-stat-mod') && document.querySelector('.rpg-hp-text').textContent.startsWith('HP '), 'stats and HP show');
      await waitFor(() => (document.querySelector('.rpg-turn') || {}).textContent?.includes('Mara\'s turn'));
      expect(s.rpg.quests.length === 1, 'the starting quest is listed');
    }
  },
  {
    name: 'A Do turn rolls a die, changes a sheet and passes the hot-seat turn',
    async run(app, { click, type, waitFor, expect }) {
      const s = active(app);
      expect(s && s.rpg, 'an RPG session is open');
      const before = JSON.stringify(s.rpg.party.map((p) => [p.hp, p.xp, p.gold, p.inventory.length]));
      await click('.play-modes [role="radio"]:nth-child(1)');
      await type('.play-input-box', 'I pick the lock on the service door');
      await click('.play-send');
      await waitFor(() => s.messages.length === 3 && idle(), 15000);
      const player = s.messages[1];
      expect(player.role === 'player' && player.name === 'Mara', 'the action carries the player\'s name');
      expect(Array.isArray(player.rolls) && player.rolls.length === 1, 'the action rolled');
      const chip = await waitFor('.play-msg--player .rpg-roll .rpg-die-face');
      expect(chip.textContent === String(player.rolls[0].kept), 'the dice chip shows the d20 face');
      const after = JSON.stringify(s.rpg.party.map((p) => [p.hp, p.xp, p.gold, p.inventory.length]));
      expect(after !== before, 'HP, XP, gold or gear changed');
      await waitFor('.play-msg--narrator .rpg-change');
      expect(!msgText(s.messages[2]).includes('[['), 'the state line is not shown');
      await waitFor(() => (document.querySelector('.rpg-turn') || {}).textContent?.includes('Kel\'s turn'));
      expect(document.querySelector('.play-input-box').placeholder.includes('Kel'), 'the input speaks for Kel now');
      expect(document.querySelector('.rpg-card.is-active .rpg-card-name').textContent === 'Kel', 'Kel\'s card is the active one');
    }
  },
  {
    name: 'Rounds: every player writes, Resolve round answers them all at once',
    async run(app, { click, type, waitFor, expect }) {
      const s = active(app);
      const n = s.messages.length;
      const round = s.rpg.turn.round;
      await click('.rpg-mode-btn');
      const item = await waitFor(() => [...document.querySelectorAll('.sf-menu-item')].find((b) => b.textContent.includes('Rounds')));
      item.click();
      await waitFor(() => document.querySelectorAll('.rpg-round-input').length === 2);
      expect(getComputedStyle(document.querySelector('.play-inputrow')).display === 'none', 'the single input gives way to one per player');
      const inputs = document.querySelectorAll('.rpg-round-input');
      await type(inputs[0], 'I climb the cable shaft');
      await type(inputs[1], 'I smash the camera');
      await click('.rpg-resolve');
      await waitFor(() => s.messages.length === n + 3 && idle(), 15000);
      expect(s.messages[n].name === 'Mara' && s.messages[n + 1].name === 'Kel', 'both actions, each with its player');
      expect(s.messages[n + 2].role === 'narrator', 'one answer for the round');
      expect(s.rpg.turn.round === round + 1, 'the next round began');
      expect(document.querySelectorAll('.rpg-roll').length >= 3, 'every Do rolled');
    }
  },
  {
    name: 'Home\'s route: a newRpgProject doc opened with scenario=this&rules=story plays in place',
    async run(app, { go, click, type, waitFor, expect }) {
      const saved = await app.addProject(newRpgProject('ashgrove'));
      await go(`#/p/${saved.id}/play?new=rpg&scenario=this&rules=story`);
      await waitFor('.rpg-new-modal');
      expect(document.querySelector('.rpg-scn[data-scenario="this"]').getAttribute('aria-pressed') === 'true', 'this story is picked');
      const on = document.querySelector('.rpg-new-rules [role="radio"][aria-checked="true"]');
      expect(on && on.textContent.trim() === 'Story', 'Story rules come from the address');
      await type('.rpg-player-name', 'Ines');
      await click('.rpg-new-modal .sf-modal-foot .sf-btn--primary');
      const s = await waitFor(() => {
        const x = active(app);
        return x && x.rpg && x.messages.length === 1 && idle() && x;
      }, 15000);
      expect(app.project.get().id === saved.id, 'no second project: the adventure starts in the one Home made');
      expect(s.rpg.rules === 'story' && s.rpg.scenarioId === 'ashgrove', 'story rules, the Ashgrove scenario');
      expect(s.rpg.quests.length === 1 && s.rpg.party[0].name === 'Ines', 'the scenario quest and the player');
    }
  }
];

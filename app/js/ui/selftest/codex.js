// Self-test steps for the Codex (views/codex.js). Run by ../selftest.js under ?selftest=1 against
// the offline demo writer and a memory store. No step calls the image engine.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { cardFromPng } from '../../core/cards.js';
import { buildCardFile, importCardBytes, buildWorldInfoFile, importWorldInfoInto, isPng } from '../codex-io.js';
import { openLoreRules, openDataBank } from '../codex-lore.js';
import { cardFields } from '../../core/cards-prompt.js';

// Pick an option of a kit Select by its visible text and fire the change.
function choose(select, label) {
  const i = [...select.options].findIndex((o) => o.textContent.trim() === label);
  select.selectedIndex = i;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return i >= 0;
}

let projectId = null;
let returnTo = null;

async function starterProject(app) {
  const p = await app.addProject(projectFromStarter(STARTERS[0]));
  projectId = p.id;
  return p;
}

const project = (app) => app.project.get();const rowCount = () => document.querySelectorAll('.cx-row').length;
const sheetId = () => document.querySelector('.cx-sheet')?.dataset.entryId || null;

async function stored(app, id) {
  return app.store.get('projects', id);
}

export const steps = [
  {
    name: 'codex lists the starter with counts and search narrows it',
    async run(app, { go, waitFor, expect, type, text, click }) {
      const p = await starterProject(app);
      await go(`#/p/${p.id}/codex`);
      await waitFor('.codex .cx-row');
      const chars = p.codex.filter((e) => e.type === 'character').length;
      const places = p.codex.filter((e) => e.type === 'location').length;
      expect(text('.cx-tab[data-type="character"] .cx-tab-count') === String(chars), `character count shows ${chars}`);
      expect(text('.cx-tab[data-type="location"] .cx-tab-count') === String(places), `place count shows ${places}`);
      expect(text('.cx-tab[data-type="all"] .cx-tab-count') === String(p.codex.length), 'all count');
      expect(rowCount() === p.codex.length, `every entry is listed (${rowCount()} of ${p.codex.length})`);
      await click('.cx-tab[data-type="character"]');
      await waitFor(() => rowCount() === chars);
      const first = p.codex.find((e) => e.type === 'character');
      await click('.cx-tab[data-type="all"]');
      await type('input.cx-search', first.name);
      await waitFor(() => rowCount() >= 1 && rowCount() < p.codex.length);
      expect(document.querySelector(`.cx-row[data-entry-id="${first.id}"]`), 'the searched entry is listed');
      expect(sheetId(), 'a sheet is open beside the list');
    }
  },
  {
    name: 'an entry opens by route and an edited summary persists',
    async run(app, { go, waitFor, expect, type }) {
      const p = project(app);
      const e = p.codex.find((x) => x.type === 'character');
      await go(`#/p/${p.id}/codex/${e.id}`);
      const sheetOpened = () => sheetId() === e.id;
      await waitFor(sheetOpened);
      expect(document.querySelector(`.cx-row[data-entry-id="${e.id}"]`).getAttribute('aria-current') === 'true', 'the row is marked current');
      await type(`.cx-sheet [data-field="summary"]`, 'Edited by the self-test: keeps the lamp lit.');
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await stored(app, p.id);
      expect(doc.codex.find((x) => x.id === e.id).summary === 'Edited by the self-test: keeps the lamp lit.', 'the summary is in the store');
      // `e` is the live entry: keep the original name before the input renames it.
      const original = e.name;
      await type('.cx-sheet input[data-field="name"]', `${original} Prime`);
      const rowRenamed = () => document.querySelector(`.cx-row[data-entry-id="${e.id}"] .cx-row-name`)?.textContent === `${original} Prime`;
      await waitFor(rowRenamed);
      await type('.cx-sheet input[data-field="name"]', original);
      await waitFor(() => e.name === original);
    }
  },
  {
    name: 'a character from one line goes through Keep',
    async run(app, { go, waitFor, expect, type, click }) {
      const p = project(app);
      const before = p.codex.filter((e) => e.type === 'character').length;
      await go(`#/p/${p.id}/codex?new=character`);
      await waitFor('.cx-create');
      await click('.cx-create-routes [data-value="line"]');
      await type('.cx-create-name', 'Odile Varga');
      await type('.cx-create-line', 'A disgraced harbour pilot who smuggles letters for the drowned');
      await click('.cx-create-generate');
      await waitFor('[data-review="entry"] .cx-sheet.is-draft', 15000);
      expect(p.codex.filter((e) => e.type === 'character').length === before, 'nothing is added before Keep');
      const keep = [...document.querySelectorAll('[data-review="entry"] .sf-modal-foot .sf-btn')].find((b) => b.textContent.includes('Keep'));
      keep.click();
      await waitFor(() => p.codex.filter((e) => e.type === 'character').length === before + 1);
      const added = p.codex[p.codex.length - 1];
      await waitFor(() => sheetId() === added.id);
      expect(added.fields.appearance || added.fields.personality || added.summary, 'the sheet is filled');
    }
  },
  {
    name: 'a blank place is created and linked both ways',
    async run(app, { go, waitFor, expect, type, click }) {
      const p = project(app);
      await go(`#/p/${p.id}/codex?new=location`);
      await waitFor('.cx-create');
      await type('.cx-create-name', 'Self-test Quay');
      await click('.cx-create-blank');
      const quay = await waitFor(() => p.codex.find((e) => e.name === 'Self-test Quay'));
      await waitFor(() => sheetId() === quay.id);
      const other = p.codex.find((e) => e.type === 'location' && e.id !== quay.id);
      const chip = await waitFor(() => [...document.querySelectorAll('.cx-sheet [data-section="links"] .sf-chip')].find((c) => c.textContent.trim() === other.name));
      chip.click();
      await waitFor(() => quay.fields.links.includes(other.id));
      expect(other.fields.links.includes(quay.id), 'the other place links back');
      chip.click();
      await waitFor(() => !quay.fields.links.includes(other.id));
      expect(!other.fields.links.includes(quay.id), 'unlinking removes both sides');
      chip.click();
      await waitFor(() => other.fields.links.includes(quay.id));
    }
  },
  {
    name: 'a relation is added to a character',
    async run(app, { go, waitFor, expect, type, click }) {
      const p = project(app);
      const [a, b] = p.codex.filter((e) => e.type === 'character');
      await go(`#/p/${p.id}/codex/${a.id}`);
      await waitFor(() => sheetId() === a.id);
      const before = a.fields.relations.length;
      await click('.cx-sheet .cx-rel-add');
      await waitFor(() => document.querySelectorAll('.cx-sheet .cx-rel-row').length === before + 1);
      const row = document.querySelectorAll('.cx-sheet .cx-rel-row')[before];
      const sel = row.querySelector('.cx-rel-target select');
      const opt = [...sel.options].findIndex((o) => o.textContent.startsWith(b.name));
      sel.selectedIndex = opt;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(() => a.fields.relations[before] && a.fields.relations[before].targetId === b.id);
      const kind = document.querySelectorAll('.cx-sheet .cx-rel-row')[before].querySelector('[data-rel="kind"]');
      await type(kind, 'debtor');
      expect(a.fields.relations[before].kind === 'debtor', 'the kind is stored');
    }
  },
  {
    name: 'deleting an entry cleans every reference to it',
    async run(app, { go, waitFor, expect, click }) {
      const p = project(app);
      const target = p.codex.find((c) => c.type === 'character' && p.codex.some((o) => o.type === 'character' && o.fields.relations.some((r) => r.targetId === c.id)));
      expect(target, 'a character someone relates to');
      await go(`#/p/${p.id}/codex/${target.id}`);
      await waitFor(() => sheetId() === target.id);
      await click('.cx-sheet .cx-more');
      const del = await waitFor(() => [...document.querySelectorAll('.sf-menu .sf-menu-item')].find((b) => b.textContent.includes('Delete')));
      del.click();
      const confirm = await waitFor(() => [...document.querySelectorAll('.sf-modal-foot .sf-btn')].find((b) => b.textContent.includes('Delete')));
      confirm.click();
      await waitFor(() => !p.codex.some((e) => e.id === target.id));
      for (const c of p.codex.filter((e) => e.type === 'character')) expect(!c.fields.relations.some((r) => r.targetId === target.id), `${c.name} no longer points at it`);
      await waitFor(() => !document.querySelector(`.cx-row[data-entry-id="${target.id}"]`));
      expect(await app.saveProject({ now: true }), 'saved');
    }
  },
  {
    name: 'a character exports as card V2 JSON and PNG, and the PNG imports into a fresh story',
    async run(app, { go, waitFor, expect }) {
      const p = project(app);
      const c = p.codex.find((e) => e.type === 'character');
      const v2 = await buildCardFile(app, p, c, 'v2');
      expect(v2.card.spec === 'chara_card_v2' && v2.card.data.name === c.name, 'V2 card carries the name');
      expect(JSON.parse(await v2.blob.text()).data.name === c.name, 'the V2 file is JSON');
      const png = await buildCardFile(app, p, c, 'png');
      expect(isPng(png.bytes), 'PNG signature bytes');
      expect(cardFromPng(png.bytes).data.name === c.name, 'cardFromPng reads the name back');
      const fresh = app.newProject({ title: 'Card import test' });
      await app.whenWritten(fresh.id);
      await go(`#/p/${fresh.id}/codex`);
      await waitFor('.cx-welcome');
      const r = await importCardBytes(app, project(app), { name: png.name, bytes: png.bytes });
      expect(r.character && r.character.name === c.name, 'the character is imported');
      expect(r.character.imageAssetId, 'the card picture became the portrait');
      expect(r.character.fields.personality === c.fields.personality, 'structured fields came back');
      await go(`#/p/${fresh.id}/codex/${r.character.id}`);
      await waitFor(() => sheetId() === r.character.id);
    }
  },
  {
    name: 'lore exports as world info and imports back',
    async run(app, { go, waitFor, expect }) {
      const src = await app.store.get('projects', projectId);
      const lore = src.codex.filter((e) => e.type !== 'character');
      const file = buildWorldInfoFile(src);
      expect(Object.keys(file.json.entries).length === lore.length, 'every non-character entry is exported');
      const fresh = app.newProject({ title: 'World info import test' });
      await app.whenWritten(fresh.id);
      await go(`#/p/${fresh.id}/codex`);
      const added = importWorldInfoInto(app, project(app), JSON.stringify(file.json));
      expect(added.length === lore.length, `imported ${added.length} of ${lore.length}`);
      await waitFor(() => document.querySelectorAll('.cx-row').length === lore.length);
      expect(added.some((e) => e.name === lore[0].name), 'names survive');
    }
  },
  {
    name: 'lore: "When this is used" writes entry.lore; the depth controls follow the position',
    async run(app, { go, waitFor, expect }) {
      // Later suites expect the story that was open before these steps; the last step goes back.
      returnTo = project(app) ? project(app).id : null;
      await go(`#/p/${projectId}/codex`);
      await waitFor(() => project(app) && project(app).id === projectId);
      const p = project(app);
      const e = p.codex.find((x) => x.type !== 'character');
      await go(`#/p/${p.id}/codex/${e.id}`);
      await waitFor(() => sheetId() === e.id);
      const when = await waitFor('.cx-sheet [data-section="when"]');
      const depthRow = when.querySelector('.cx-lore-depth');
      expect(depthRow.hidden, 'depth controls hidden for the default position');
      expect(choose(when.querySelector('select[aria-label="Where it goes"]'), 'Inside the story, some messages back'), 'the depth position is offered');
      await waitFor(() => e.lore && e.lore.position === 'depth');
      expect(!depthRow.hidden, 'depth controls shown');
      expect(when.querySelector('details.cx-lore-adv'), 'advanced switches are folded away');
      expect(choose(when.querySelector('select[aria-label="Where it goes"]'), 'With the other lore'), 'back to the default');
      await waitFor(() => !e.lore.position);
      expect(await app.saveProject({ now: true }), 'saved');
    }
  },
  {
    name: 'card instructions on a character land in the card fields',
    async run(app, { go, waitFor, expect, type }) {
      const p = project(app);
      const c = p.codex.find((x) => x.type === 'character');
      await go(`#/p/${p.id}/codex/${c.id}`);
      await waitFor(() => sheetId() === c.id);
      const area = await waitFor('.cx-sheet [data-section="card"] textarea[aria-label="Their system prompt"]');
      await type(area, 'You are {{char}}. {{original}}');
      expect(cardFields(c).systemPrompt === 'You are {{char}}. {{original}}', 'the system prompt is stored where card export reads it');
      await type(area, '');
      expect(cardFields(c).systemPrompt === '', 'cleared again');
    }
  },
  {
    name: 'lore rules and the data bank write project settings and notes',
    async run(app, { go, waitFor, expect, type }) {
      const p = project(app);
      const rules = openLoreRules(app, p);
      const sw = await waitFor(() => [...document.querySelectorAll('.cx-lore-drawer .sf-field')].find((f) => f.textContent.includes('Use the card\'s own instructions'))?.querySelector('[role="switch"]'));
      sw.click();
      await waitFor(() => p.settings.cardPrompts === false);
      sw.click();
      await waitFor(() => p.settings.cardPrompts === true);
      rules.close();
      const before = (p.memory.documents || []).length;
      const bank = openDataBank(app, p);
      (await waitFor('.cx-bank-drawer .cx-bank-add')).click();
      await waitFor(() => (p.memory.documents || []).length === before + 1);
      const area = await waitFor(() => [...document.querySelectorAll('.cx-bank-drawer .cx-bank-item textarea')].pop());
      await type(area, 'The harbour ledger lists every ship that ever docked.');
      expect(p.memory.documents[before].text.startsWith('The harbour ledger'), 'the note text is stored');
      [...document.querySelectorAll('.cx-bank-drawer .cx-bank-item')].pop().querySelector('.cx-bank-head button').click();
      await waitFor(() => p.memory.documents.length === before);
      bank.close();
      expect(await app.saveProject({ now: true }), 'saved');
      if (returnTo) {
        await go(`#/p/${returnTo}/codex`);
        await waitFor(() => project(app) && project(app).id === returnTo);
      }
    }
  }
];

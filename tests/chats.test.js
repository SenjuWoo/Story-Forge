import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, newEntry, newSession, newMsg } from '../app/js/core/schema.js';
import {
  chatSummaries, recentChats, withFullChats, isFavourite, setFavourite, libraryCharacters, filterCharacters, characterTags, chatTarget, CHATS_INDEXED
} from '../app/js/core/chats.js';
import { parseCard, toCardV2 } from '../app/js/core/cards.js';
import { addListingIndex } from '../app/js/ui/app.js';
import { touch } from '../app/js/core/schema.js';
import { filterChats } from '../app/js/ui/views/chats.js';
import { RAIL_GROUPS, RAIL_PROJECT } from '../app/js/ui/shell.js';
import { PROJECT_VIEWS, TOP_VIEWS, parseRoute, formatRoute } from '../app/js/ui/router.js';

function world() {
  const p = newProject({ title: 'Harbour' });
  const mara = newEntry('character', { name: 'Mara', imageAssetId: 'ast_m' });
  const ivo = newEntry('character', { name: 'Ivo' });
  p.codex.push(mara, ivo);
  const old = newSession({ title: 'Mara', mode: 'chat', castIds: [mara.id], updatedAt: '2026-01-01T10:00:00.000Z' });
  old.messages.push(newMsg('character', 'Hello.', { charId: mara.id }), newMsg('player', 'Hi   there,\n friend.'));
  const group = newSession({ title: 'Docks', mode: 'chat', castIds: [mara.id, ivo.id], updatedAt: '2026-03-01T10:00:00.000Z' });
  const sys = newMsg('system', 'ignored');
  group.messages.push(newMsg('narrator', 'Rain on the docks.'), sys);
  const adv = newSession({ title: '', mode: 'adventure', castIds: [ivo.id], updatedAt: '2026-02-01T10:00:00.000Z' });
  p.play.sessions.push(old, group, adv);
  return { p, mara, ivo, old, group, adv };
}

test('chatSummaries: newest first, last line, cast names and avatar, system lines left out', () => {
  const { p, mara, old, group, adv } = world();
  const list = chatSummaries(p);
  assert.deepEqual(list.map((c) => c.id), [group.id, adv.id, old.id]);
  assert.equal(list[0].group, true);
  assert.deepEqual(list[0].castNames, ['Mara', 'Ivo']);
  assert.equal(list[0].avatarId, 'ast_m', 'the first cast member with a picture');
  assert.equal(list[0].last, 'Rain on the docks.', 'system lines are not the last line');
  assert.equal(list[0].messages, 1);
  assert.equal(list[1].title, 'Adventure', 'an untitled adventure gets a name');
  assert.equal(list[2].last, 'Hi there, friend.', 'whitespace folded');
  assert.equal(list[2].lastRole, 'player');
  assert.deepEqual(list[2].castIds, [mara.id]);
  assert.equal(chatSummaries(p, 1).length, 1);
  assert.deepEqual(chatSummaries({}), []);
  assert.deepEqual(chatSummaries(null), []);
  const long = newSession({ mode: 'chat' });
  long.messages.push(newMsg('character', 'x'.repeat(500)));
  assert.ok(chatSummaries({ play: { sessions: [long] }, codex: [] })[0].last.length <= 140);
  assert.ok(CHATS_INDEXED >= 20);
});

test('the listing index carries the chat summaries, and recentChats merges worlds', () => {
  const { p, group } = world();
  touch(p);
  addListingIndex(p);
  assert.equal(p.index.chats[0].id, group.id);
  const other = newProject({ title: 'Ash' });
  const s = newSession({ mode: 'chat', title: 'Late', updatedAt: '2026-06-01T00:00:00.000Z' });
  other.play.sessions.push(s);
  touch(other);
  addListingIndex(other);
  const listing = [{ id: p.id, title: p.title, index: p.index }, { id: other.id, title: 'Ash', index: other.index }, { id: 'x', index: null }, null];
  const all = recentChats(listing);
  assert.equal(all[0].id, s.id);
  assert.equal(all[0].projectTitle, 'Ash');
  assert.equal(all[1].projectId, p.id);
  assert.equal(all.length, 4);
  assert.equal(recentChats(listing, { cap: 2 }).length, 2);
  assert.deepEqual(filterChats(all, 'docks mara').map((c) => c.id), [group.id], 'words match title, cast and last line together');
  assert.equal(filterChats(all, '').length, 4);
  assert.deepEqual(filterChats(all, 'ash').map((c) => c.id), [s.id], 'the world name matches');
});

test('favourites: own flag, a SillyTavern card fav, and the card keeps it on export', () => {
  const e = newEntry('character', { name: 'A' });
  assert.equal(isFavourite(e), false);
  setFavourite(e, true);
  assert.equal(isFavourite(e), true);
  const fromCard = parseCard({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: 'Bee', description: 'x', extensions: { fav: true } } }).character;
  assert.equal(isFavourite(fromCard), true, "a card's own fav counts");
  setFavourite(fromCard, false);
  assert.equal(isFavourite(fromCard), false);
  assert.equal(toCardV2(fromCard).data.extensions.fav, false, 'the card follows, so SillyTavern sees it');
  assert.equal(setFavourite(null, true), null);
});

test('characters shelf: favourites first, tags, filters and one tap to chat', () => {
  const { p, mara, ivo, old, group } = world();
  mara.tags = ['sailor', 'flirty'];
  ivo.tags = ['sailor'];
  setFavourite(ivo, true);
  const lib = newProject({ title: 'Characters' });
  lib.ext = { libraryKind: 'characters' };
  lib.codex.push(newEntry('character', { name: 'Zed', tags: ['flirty'] }));
  const r = libraryCharacters([p, lib]);
  assert.deepEqual(r.all.map((c) => c.name), ['Ivo', 'Mara', 'Zed'], 'favourites first, then by name');
  assert.equal(r.all[2].library, true);
  assert.deepEqual(characterTags(r.all), [{ tag: 'flirty', count: 2 }, { tag: 'sailor', count: 2 }]);
  assert.deepEqual(filterCharacters(r.all, { tag: 'Sailor' }).map((c) => c.name), ['Ivo', 'Mara']);
  assert.deepEqual(filterCharacters(r.all, { favOnly: true }).map((c) => c.name), ['Ivo']);
  assert.deepEqual(filterCharacters(r.all, { q: 'flirty harb' }).map((c) => c.name), ['Mara'], 'words over tags and world');
  assert.equal(filterCharacters(r.all).length, 3);
  // One tap: the newest one-on-one chat with them, never a group chat; else a new chat.
  const chats = chatSummaries(p).map((c) => ({ ...c, projectId: p.id }));
  const maraCard = r.all.find((c) => c.name === 'Mara');
  assert.deepEqual(chatTarget(maraCard, chats), { projectId: p.id, query: { session: old.id } });
  assert.notEqual(chatTarget(maraCard, chats).query.session, group.id);
  const ivoCard = r.all.find((c) => c.name === 'Ivo');
  assert.deepEqual(chatTarget(ivoCard, chats), { projectId: p.id, query: { chatWith: ivo.id } }, 'an adventure is not their chat');
  assert.deepEqual(chatTarget(maraCard, []), { projectId: p.id, query: { chatWith: mara.id } });
});

test('one tap finds a chat older than the index keeps (a big characters library)', () => {
  const lib = newProject({ title: 'Characters' });
  const people = Array.from({ length: CHATS_INDEXED + 5 }, (_, i) => newEntry('character', { name: `P${i}` }));
  lib.codex.push(...people);
  people.forEach((e, i) => lib.play.sessions.push(newSession({ mode: 'chat', title: e.name, castIds: [e.id], updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })));
  touch(lib);
  addListingIndex(lib);
  const listing = [{ id: lib.id, title: lib.title, index: lib.index }];
  const oldest = { projectId: lib.id, id: people[0].id };
  assert.equal(lib.index.chats.length, CHATS_INDEXED, 'the index keeps the newest only');
  assert.ok('chatWith' in chatTarget(oldest, recentChats(listing, { cap: Infinity })).query, 'from the index alone: a duplicate would start');
  const full = recentChats(withFullChats(listing, new Map([[lib.id, lib]])), { cap: Infinity });
  assert.equal(full.length, CHATS_INDEXED + 5);
  assert.deepEqual(chatTarget(oldest, full).query, { session: lib.play.sessions[0].id }, 'with the world loaded: their chat');
  assert.equal(withFullChats(listing, new Map())[0], listing[0], 'a world not loaded keeps its index');
});

test('Chats is a top view; the rail groups the world views into Chat, Story and World', () => {
  assert.ok(TOP_VIEWS.includes('chats'));
  assert.deepEqual(parseRoute('#/chats?q=mara'), { name: 'chats', projectId: null, params: { rest: [], query: { q: 'mara' } } });
  assert.equal(formatRoute('chats'), '#/chats');
  assert.deepEqual(RAIL_GROUPS.map((g) => g.id), ['chat', 'story', 'world']);
  assert.deepEqual(RAIL_GROUPS[0].items.map((i) => i[0]), ['play']);
  assert.deepEqual([...RAIL_PROJECT.map((i) => i[0])].sort(), PROJECT_VIEWS.filter((v) => v !== 'bible').sort(), 'every world view is on the rail once');
});

// Pure parts of the shell package (U0): router, explainError, PKCE, palette ranking, model
// filters, listing helpers, and the app object's save queue and task semantics (DOM-free paths).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';

import { parseRoute, formatRoute, toHash, sameRoute, VIEW_NAMES, PROJECT_VIEWS } from '../app/js/ui/router.js';
import { explainError, formatWait } from '../app/js/ui/errors.js';
import { pkceChallenge, base64Url, randomVerifier, buildAuthUrl, stripAuthParams } from '../app/js/ui/oauth.js';
import { fuzzyScore, rankItems } from '../app/js/ui/shell-palette.js';
import { filterModels, priceLabel, autoLabel } from '../app/js/ui/shell-models.js';
import { compactNumber, elapsedLabel } from '../app/js/ui/shell-topbar.js';
import { createApp, speechChunks, addListingIndex } from '../app/js/ui/app.js';
import { collectAssetIds, slugify, projectFromCard } from '../app/js/ui/shell-data.js';
import { relativeTime, countsLine, libraryCharacters, visibleWorlds, toggleSelected, CHARACTERS_SHOWN } from '../app/js/ui/views/home.js';
import { LLMError } from '../app/js/core/llm.js';
import { MemoryStore } from '../app/js/core/store.js';
import { firstRunSettings } from '../app/js/core/settings.js';
import { createPresets } from '../app/js/core/presets.js';
import { newProject, newEntry } from '../app/js/core/schema.js';
import { parseCard } from '../app/js/core/cards.js';

test('router: top-level, project, rest and query', () => {
  assert.deepEqual(parseRoute('#/home'), { name: 'home', projectId: null, params: { rest: [], query: {} } });
  assert.deepEqual(parseRoute(''), { name: 'home', projectId: null, params: { rest: [], query: {} } });
  assert.equal(parseRoute('#/forge').name, 'forge');
  assert.equal(parseRoute('#/settings?tab=models').params.query.tab, 'models');
  const r = parseRoute('#/p/prj_abc123/write/ch1/blk2?focus=1&q=a%20b');
  assert.deepEqual(r, { name: 'write', projectId: 'prj_abc123', params: { rest: ['ch1', 'blk2'], query: { focus: '1', q: 'a b' } } });
  assert.equal(parseRoute('#/p/prj_x').name, 'write', '#/p/<id> -> write');
  assert.equal(parseRoute('#/p/prj_x').projectId, 'prj_x');
  assert.equal(parseRoute('#/p/prj_x/nonsense').name, 'write', 'unknown project view -> write');
  assert.equal(parseRoute('#/nowhere').name, 'home', 'unknown route -> home');
  assert.equal(parseRoute('#/p/bad id!/write').name, 'home', 'invalid id -> home');
  for (const v of PROJECT_VIEWS) assert.equal(parseRoute(`#/p/x/${v}`).name, v);
  assert.equal(VIEW_NAMES.length, 13, '0.5.0: + chats');
});

test('router: formatRoute round-trips and toHash normalises', () => {
  const routes = ['#/home', '#/forge', '#/presets', '#/settings?tab=data', '#/p/prj_1/bible', '#/p/prj_1/vn/scene%201?auto=1'];
  for (const h of routes) assert.equal(formatRoute(parseRoute(h)), h);
  assert.equal(formatRoute('play', 'prj_9'), '#/p/prj_9/play');
  assert.equal(formatRoute('play'), '#/home', 'project view without id -> home');
  assert.equal(toHash('#/forge'), '#/forge');
  assert.equal(toHash('/settings'), '#/settings');
  assert.equal(toHash('settings'), '#/settings');
  assert.equal(toHash('codex', 'prj_2'), '#/p/prj_2/codex');
  assert.equal(toHash('codex'), '#/home');
  assert.equal(toHash({ name: 'gallery', projectId: 'p1', params: { rest: ['a'] } }), '#/p/p1/gallery/a');
  assert.ok(sameRoute(parseRoute('#/p/a/write'), parseRoute('#/p/a')));
});

test('explainError: every LLMError code has plain words and real next routes', () => {
  const calls = [];
  const hooks = {
    retry: () => calls.push('retry'), openSettings: () => calls.push('settings'),
    openModelSwitch: () => calls.push('switch'), useDemo: () => calls.push('demo'),
    provider: { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' }
  };
  for (const code of ['auth', 'credits', 'rate_limit', 'moderation', 'context', 'network', 'empty', 'server', 'bad_request', 'unknown']) {
    const ex = explainError(new LLMError(code, undefined, { retryAfter: 30, status: 500 }), hooks);
    assert.ok(ex.title.length > 5, `${code} title`);
    assert.ok(ex.body.length > 20, `${code} body`);
    assert.ok(ex.actions.length >= 1, `${code} has actions`);
    for (const a of ex.actions) {
      assert.equal(typeof a.label, 'string');
      assert.equal(typeof a.run, 'function');
    }
    assert.equal(ex.quiet, false);
  }
  const rl = explainError(new LLMError('rate_limit', undefined, { retryAfter: 42 }), hooks);
  assert.match(rl.body, /about 42 s/);
  assert.ok(explainError(new LLMError('auth'), hooks).actions.some((a) => a.label === 'Open settings'));
  assert.ok(explainError(new LLMError('credits'), hooks).actions.some((a) => a.label === 'Switch model'));
  assert.ok(explainError(new LLMError('network'), hooks).actions.some((a) => a.label === 'Use the offline demo'));
  const stop = explainError(new LLMError('aborted'), hooks);
  assert.equal(stop.quiet, true);
  assert.equal(stop.actions.length, 0);
});

test('explainError: local server down, launcher missing, AI Horde wording', () => {
  const lm = { id: 'lmstudio', kind: 'openai', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', useProxy: true };
  const down = explainError(new LLMError('network'), { provider: lm, isLauncher: true, retry() {} });
  assert.match(down.title, /local server looks down/i);
  assert.match(down.body, /127\.0\.0\.1:1234/);
  const noLauncher = explainError(new LLMError('network'), { provider: lm, isLauncher: false });
  assert.match(noLauncher.body, /launcher/i);
  const horde = { id: 'horde', kind: 'horde', name: 'AI Horde (free, no key)', baseUrl: 'https://oai.aihorde.net/v1' };
  const hr = explainError(new LLMError('rate_limit', undefined, { retryAfter: 90 }), { provider: horde, openModelSwitch() {}, retry() {} });
  assert.match(hr.body, /free community service/);
  assert.match(hr.body, /OpenRouter/);
});

test('explainError: SimPaused, ImageError, JsonError, StoreError, generic', () => {
  const mk = (name, code, extra = {}) => Object.assign(new Error(`${name} ${code}`), { name, code, ...extra });
  const hooks = { retry() {}, openSettings() {}, openModelSwitch() {}, useDemo() {} };
  assert.match(explainError(mk('SimPaused', 'call_cap'), hooks).title, /call cap/);
  assert.match(explainError(mk('SimPaused', 'rate_limit', { retryAfter: 20 }), hooks).body, /about 20 s/);
  for (const c of ['none', 'network', 'auth', 'rate_limit', 'failed']) {
    const ex = explainError(mk('ImageError', c), hooks);
    assert.ok(ex.title && ex.actions.length, `ImageError ${c}`);
  }
  assert.match(explainError(Object.assign(new Error('bad'), { name: 'JsonError', code: 'json' }), hooks).title, /wrong shape/);
  const se = explainError(mk('StoreError', 'network'), hooks);
  assert.match(se.title, /Saving failed/);
  assert.equal(se.actions[0].label, 'Retry');
  const generic = explainError(new TypeError('boom'), hooks);
  assert.equal(generic.title, 'Something went wrong');
  assert.match(generic.body, /boom/);
  assert.equal(explainError('plain string').body, 'plain string');
  assert.equal(formatWait(0), '');
  assert.equal(formatWait(300), 'about 5 min');
});

test('PKCE: RFC 7636 appendix B vector, cross-checked with node:crypto', async () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const expected = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  assert.equal(expected, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(await pkceChallenge(verifier, webcrypto), expected);
  assert.equal(await pkceChallenge(verifier), expected);
  const v = randomVerifier(webcrypto);
  assert.match(v, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(base64Url(new Uint8Array([251, 255])), '-_8');
  const url = new URL(buildAuthUrl('http://localhost:7707/', expected));
  assert.equal(url.origin + url.pathname, 'https://openrouter.ai/auth');
  assert.equal(url.searchParams.get('callback_url'), 'http://localhost:7707/');
  assert.equal(url.searchParams.get('code_challenge'), expected);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(stripAuthParams('http://localhost:7707/?code=abc&debug=1#/home'), '/?debug=1#/home');
  assert.equal(stripAuthParams('http://localhost:7707/?code=abc'), '/');
});

test('palette: fuzzy ranking prefers prefixes and word starts', () => {
  assert.ok(fuzzyScore('set', 'Settings') > fuzzyScore('set', 'Reset onboarding'));
  assert.ok(fuzzyScore('vn', 'Visual novel') > 0);
  assert.equal(fuzzyScore('zzz', 'Settings'), 0);
  assert.equal(fuzzyScore('', 'anything'), 1);
  const items = [{ title: 'Gallery' }, { title: 'Settings' }, { title: 'Story bible' }, { title: 'Theme: Paper' }];
  assert.equal(rankItems(items, 'sett')[0].title, 'Settings');
  assert.equal(rankItems(items, 'stb')[0].title, 'Story bible');
  assert.equal(rankItems(items, '').length, 4);
});

test('model picker: filters, prices and labels', () => {
  const list = [
    { id: 'a/free:free', name: 'A', free: true, moderated: false, vision: false, imageOutput: false, pricePrompt: 0, priceCompletion: 0 },
    { id: 'b/vision', name: 'B Vision', free: false, moderated: true, vision: true, imageOutput: false, pricePrompt: 0.15, priceCompletion: 0.6 },
    { id: 'c/img', name: 'C', free: false, moderated: null, vision: true, imageOutput: true, pricePrompt: null, priceCompletion: null }
  ];
  assert.deepEqual(filterModels(list, { filters: ['free'] }).map((m) => m.id), ['a/free:free']);
  assert.deepEqual(filterModels(list, { filters: ['unmoderated'] }).map((m) => m.id), ['a/free:free']);
  assert.deepEqual(filterModels(list, { filters: ['vision'] }).map((m) => m.id), ['b/vision', 'c/img']);
  assert.deepEqual(filterModels(list, { filters: ['vision', 'image'] }).map((m) => m.id), ['c/img']);
  assert.deepEqual(filterModels(list, { query: 'vision' }).map((m) => m.id), ['b/vision']);
  assert.equal(priceLabel(list[0]), 'free');
  assert.equal(priceLabel(list[1]), '$0.15 / $0.60 per 1M');
  assert.equal(priceLabel(list[2]), '');
  assert.match(autoLabel({ kind: 'horde' }), /community/);
  assert.match(autoLabel({ kind: 'openrouter' }), /openrouter\/free/);
  assert.equal(compactNumber(8192), '8.2k');
  assert.equal(compactNumber(32000), '32k');
  assert.equal(elapsedLabel(65000), '1:05');
});

test('listing helpers: relative time, counts, asset ids, slugs, speech chunks', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');
  assert.equal(relativeTime('2026-12-04T11:59:50Z', now), 'just now');
  assert.equal(relativeTime('2026-12-04T11:30:00Z', now), '30 min ago');
  assert.equal(relativeTime('2026-12-04T09:00:00Z', now), '3 h ago');
  assert.equal(relativeTime('2026-12-03T06:00:00Z', now), 'yesterday');
  assert.equal(relativeTime('2026-11-30T12:00:00Z', now), '4 days ago');
  assert.equal(relativeTime('nope', now), '');
  assert.equal(countsLine({ chapters: 1, words: 1240, characters: 4 }), '1 chapter · 1,240 words · 4 characters');
  assert.equal(countsLine({}), '');
  const p = newProject({ coverAssetId: 'ast_cover' });
  p.codex.push(newEntry('character', { imageAssetId: 'ast_face', fields: { expressions: { happy: 'ast_happy' } } }));
  p.gallery.push({ id: 'g1', assetId: 'ast_gal', caption: '', prompt: '', link: null, createdAt: '' });
  assert.deepEqual(collectAssetIds(p).sort(), ['ast_cover', 'ast_face', 'ast_gal', 'ast_happy']);
  assert.equal(slugify('The Ashen Court: Part II!'), 'the-ashen-court-part-ii');
  const chunks = speechChunks(`${'A sentence that goes on. '.repeat(30)}End`, 120);
  assert.ok(chunks.length > 3 && chunks.every((c) => c.length <= 120));
  assert.equal(chunks.join(' ').replace(/\s+/g, ' ').trim(), `${'A sentence that goes on. '.repeat(30)}End`.trim());
  assert.deepEqual(speechChunks(''), []);
  addListingIndex(p);
  assert.equal(p.index.coverAssetId, 'ast_cover');
  assert.deepEqual(p.index.genreIds, []);
});

test('libraryCharacters: cast entries flattened across worlds, personas and lore left out (0.4.5)', () => {
  const world = newProject({ title: 'My SillyTavern' });
  world.codex.push(
    newEntry('character', { name: 'Zora', summary: 'A smuggler.\nMore detail.', imageAssetId: 'ast_z' }),
    newEntry('character', { name: 'You', fields: { isPlayer: true } }),
    newEntry('character', { name: 'Ghost', enabled: false }),
    newEntry('lore', { name: 'Some lore' }),
    newEntry('location', { name: 'Some place' })
  );
  const other = newProject({ title: 'Ash' });
  other.codex.push(newEntry('character', { name: 'Maren', summary: 'Runs the pub.' }));
  const { shown, total } = libraryCharacters([world, null, other, {}]);
  assert.equal(total, 2, 'only enabled non-player characters');
  assert.deepEqual(shown.map((c) => c.name), ['Maren', 'Zora'], 'sorted by name across worlds');
  assert.equal(shown[1].projectTitle, 'My SillyTavern');
  assert.equal(shown[1].line, 'A smuggler.', 'first summary line only');
  assert.equal(shown[1].assetId, 'ast_z');
  const many = libraryCharacters([{ id: 'w', title: 'W', codex: Array.from({ length: 30 }, (_, i) => newEntry('character', { name: `C${i}` })) }]);
  assert.equal(many.total, 30);
  assert.equal(many.shown.length, CHARACTERS_SHOWN, 'the shelf caps the cards but not the count');
  assert.deepEqual(libraryCharacters([]), { shown: [], total: 0, all: [] });
  assert.deepEqual(libraryCharacters(), { shown: [], total: 0, all: [] });
  // Worlds list: the characters library is not a world; selection toggling is pure.
  assert.deepEqual(visibleWorlds([
    { id: 'w1', index: { libraryKind: null } },
    { id: 'lib', index: { libraryKind: 'characters' } },
    { id: 'w2' },
    null
  ]).map((s) => s.id), ['w1', 'w2']);
  assert.deepEqual(toggleSelected([], 'a'), ['a']);
  assert.deepEqual(toggleSelected(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(toggleSelected(undefined, 'a'), ['a']);
});

test('import: a character card becomes a project with that character', () => {
  const card = parseCard({ spec: 'chara_card_v2', data: { name: 'Mira Lark', description: 'Tall, scarred.', scenario: 'A storm at the lighthouse.', first_mes: 'Hello.' } });
  const p = projectFromCard(card, { ratingId: 'mature', styleId: 'noir', artStyleId: 'anime' });
  assert.equal(p.title, 'Mira Lark');
  assert.equal(p.premise, 'A storm at the lighthouse.');
  assert.equal(p.codex[0].name, 'Mira Lark');
  assert.equal(p.settings.ratingId, 'mature');
  assert.equal(p.settings.styleId, 'noir');
});

function nodeApp() {
  const store = new MemoryStore();
  let puts = 0;
  const put = store.put.bind(store);
  store.put = async (...a) => { puts++; await new Promise((r) => setTimeout(r, 5)); return put(...a); };
  const app = createApp({ store, settings: firstRunSettings(), presets: createPresets(), ctx: null, mirrorUi: false });
  return { app, store, puts: () => puts };
}

test('app.saveProject: coalesced, never overlapping, round-trips through the store', async () => {
  const { app, store, puts } = nodeApp();
  const p = newProject({ title: 'First' });
  app.project.set(p);
  const a = app.saveProject();
  p.title = 'Second';
  const b = app.saveProject();
  const c = app.saveProject({ now: true });
  assert.equal(app.saveState.peek(), 'saving');
  assert.deepEqual(await Promise.all([a, b, c]), [true, true, true]);
  assert.equal(puts(), 1, 'three calls -> one write');
  assert.equal((await store.get('projects', p.id)).title, 'Second');
  assert.equal(app.saveState.peek(), 'saved');
  // A change during an in-flight write queues exactly one trailing write.
  p.title = 'Third';
  const d = app.saveProject({ now: true });
  p.title = 'Fourth';
  const e = app.saveProject({ now: true });
  await Promise.all([d, e]);
  assert.equal(puts(), 3);
  assert.equal((await store.get('projects', p.id)).title, 'Fourth');
  assert.ok(app.revision.peek() >= 5, 'revision bumps on every save call');
});

test('app.task: result, abort resolves undefined, errors rethrow (silent)', async () => {
  const { app } = nodeApp();
  assert.equal(await app.task('ok', async () => 42), 42);
  const long = app.task('long', (signal) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve('late'), 5000);
    signal.addEventListener('abort', () => { clearTimeout(t); reject(new LLMError('aborted')); });
  }));
  assert.equal(app.tasks.peek().length, 1);
  assert.equal(app.stopTask(), true);
  assert.equal(await long, undefined);
  assert.equal(app.tasks.peek().length, 0);
  let status = null;
  await app.task('status', async (signal, t) => { t.setStatus('queue 3'); status = app.tasks.peek()[0].status.peek(); });
  assert.equal(status, 'queue 3');
  await assert.rejects(app.task('boom', async () => { throw new LLMError('server'); }, { silent: true }), (err) => err.code === 'server');
  assert.equal(app.stopTask(), false);
});

test('app: newProject applies settings.defaults; commands register and dispose; events', async () => {
  const { app, store } = nodeApp();
  app.settings.defaults = { ratingId: 'teen', styleId: 'noir', artStyleId: 'anime' };
  const p = app.newProject({ title: 'Defaults' });
  assert.equal(p.settings.ratingId, 'teen');
  assert.equal(p.settings.styleId, 'noir');
  await app.whenWritten(p.id);
  assert.equal((await store.get('projects', p.id)).title, 'Defaults');
  assert.equal((await app.listProjects())[0].id, p.id);
  const off = app.commands.register({ id: 'x', title: 'X', run() {}, when: () => true });
  assert.equal(app.commands.list().length, 1);
  off();
  assert.equal(app.commands.list().length, 0);
  const seen = [];
  const un = app.on('project:open', (x) => seen.push(x.id));
  const opened = await app.openProject(p.id);
  assert.equal(opened.id, p.id);
  assert.deepEqual(seen, [p.id]);
  un();
  const id = await app.saveAsset({ dataUrl: 'data:image/png;base64,AAAA', mime: 'image/png' });
  assert.match(id, /^ast_/);
  assert.equal(await app.asset(id), 'data:image/png;base64,AAAA');
  assert.equal(await app.asset('missing_one'), null);
});

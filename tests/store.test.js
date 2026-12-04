import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as storeMod from '../app/js/core/store.js';
import { MemoryStore, IdbStore, HttpStore, detectStore, StoreError } from '../app/js/core/store.js';
import { createFakeIndexedDB } from './fixtures/fake-idb.js';
import { fakeFetch, jsonResponse } from './fixtures/http.js';

test('exports the frozen names', () => {
  for (const n of ['MemoryStore', 'IdbStore', 'HttpStore', 'detectStore']) assert.equal(typeof storeMod[n], 'function', n);
});

/** Shared contract every store must meet. */
async function contract(store) {
  assert.deepEqual(await store.list('projects'), []);
  assert.equal(await store.get('projects', 'nope'), null);
  const doc = { kind: 'project', title: 'Ash', updatedAt: '2026-01-02T00:00:00.000Z', index: { words: 5 }, nested: { a: [1] } };
  assert.equal(await store.put('projects', 'p1', doc), undefined);
  await store.put('projects', 'p2', { name: 'Named only', updatedAt: '2026-03-01T00:00:00.000Z' });
  await store.put('projects', 'p3', {});
  const got = await store.get('projects', 'p1');
  assert.deepEqual(got, doc);
  got.nested.a.push(2);
  assert.deepEqual((await store.get('projects', 'p1')).nested.a, [1], 'reads do not alias storage');
  const list = await store.list('projects');
  assert.deepEqual(list.map((x) => x.id), ['p2', 'p1', 'p3'], 'newest first');
  assert.deepEqual(list[1], { id: 'p1', title: 'Ash', updatedAt: '2026-01-02T00:00:00.000Z', kind: 'project', index: { words: 5 } });
  assert.equal(list[0].title, 'Named only');
  assert.equal(list[2].title, 'p3', 'title falls back to id');
  assert.deepEqual(await store.list('assets'), [], 'collections are separate');
  await store.del('projects', 'p1');
  await store.del('projects', 'p1'); // missing doc: not an error
  assert.equal(await store.get('projects', 'p1'), null);
  assert.equal((await store.list('projects')).length, 2);
  await assert.rejects(store.put('projects', 'bad id!', {}), (e) => e instanceof StoreError && e.code === 'bad_id');
  await assert.rejects(store.get('projects', 'x'.repeat(65)), (e) => e.code === 'bad_id');
  await assert.rejects(store.get('projects', '../etc'), (e) => e.code === 'bad_id');
  await assert.rejects(store.list('secrets'), (e) => e.code === 'bad_collection');
  await assert.rejects(store.put('projects', 'ok', [1, 2]), (e) => e.code === 'bad_doc');
}

test('MemoryStore meets the contract', async () => {
  const s = new MemoryStore();
  assert.equal(s.kind, 'memory');
  await contract(s);
});

test('IdbStore is importable and lazy; meets the contract on a fake IndexedDB', async () => {
  const fake = createFakeIndexedDB();
  const s = new IdbStore('test-db', fake);
  assert.equal(s.kind, 'idb');
  assert.equal(fake.opened, 0, 'constructor does not touch IndexedDB');
  await contract(s);
  assert.equal(fake.opened, 1, 'one open, reused');
  // data persists across instances on the same factory
  await s.put('settings', 'app', { schema: 1 });
  const s2 = new IdbStore('test-db', fake);
  assert.deepEqual(await s2.get('settings', 'app'), { schema: 1 });
});

test('IdbStore without IndexedDB rejects with unavailable', async () => {
  const s = new IdbStore();
  assert.equal(typeof globalThis.indexedDB, 'undefined');
  await assert.rejects(s.list('projects'), (e) => e instanceof StoreError && e.code === 'unavailable');
  await assert.rejects(new IdbStore('x', createFakeIndexedDB({ failOpen: true })).get('projects', 'a'), (e) => e.code === 'unavailable');
});

/** A fake /api/store server in memory, answering like server/storyforge.py. */
function fakeServer() {
  const data = new Map();
  return fakeFetch((call) => {
    const m = /^\/api\/store\/([a-z]+)(?:\/([^/]+))?$/.exec(call.url);
    if (call.url === '/api/ping') return jsonResponse({ app: 'storyforge', version: '0.1.0', store: true, proxy: true });
    if (!m) return jsonResponse({ error: 'not found' }, 404);
    const [, coll, id] = m;
    const key = `${coll}/${id}`;
    if (!id) {
      const list = [...data].filter(([k]) => k.startsWith(`${coll}/`)).map(([k, v]) => {
        const d = JSON.parse(v);
        return { id: k.split('/')[1], title: d.title || d.name || k.split('/')[1], updatedAt: d.updatedAt || null, kind: d.kind || null, index: d.index || null };
      });
      return jsonResponse(list);
    }
    if (call.method === 'GET') return data.has(key) ? new Response(data.get(key), { headers: { 'content-type': 'application/json' } }) : jsonResponse({ error: 'not found' }, 404);
    if (call.method === 'PUT') {
      data.set(key, call.init.body);
      return jsonResponse({ ok: true });
    }
    if (call.method === 'DELETE') {
      const had = data.delete(key);
      return had ? jsonResponse({ ok: true }) : jsonResponse({ error: 'not found' }, 404);
    }
    return jsonResponse({ error: 'method' }, 405);
  });
}

test('HttpStore meets the contract against a fake server', async () => {
  const f = fakeServer();
  const s = new HttpStore('/api/store', f);
  assert.equal(s.kind, 'http');
  await contract(s);
  const put = f.calls.find((c) => c.method === 'PUT');
  assert.equal(put.url, '/api/store/projects/p1');
  assert.equal(put.headers['Content-Type'], 'application/json');
  // invalid ids never reach the network
  assert.equal(f.calls.some((c) => c.url.includes('bad id') || c.url.includes('..')), false);
});

test('HttpStore errors: HTTP failures and network failures', async () => {
  const s = new HttpStore('/api/store', fakeFetch(() => jsonResponse({ error: 'disk full' }, 500)));
  await assert.rejects(s.put('projects', 'a', {}), (e) => e.code === 'http' && e.status === 500 && /disk full/.test(e.message));
  const launcherShape = new HttpStore('/api/store', fakeFetch(() => jsonResponse({ error: { code: 'bad_request', message: 'body too large' } }, 413)));
  await assert.rejects(launcherShape.put('projects', 'a', {}), (e) => e.code === 'http' && e.status === 413 && /body too large/.test(e.message));
  const down = new HttpStore('/api/store', async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(down.get('projects', 'a'), (e) => e.code === 'network');
});

test('detectStore: Http when ping answers, else IndexedDB, else memory', async () => {
  const http = await detectStore({ fetchImpl: fakeServer() });
  assert.ok(http instanceof HttpStore);
  assert.equal(http.base, '/api/store');

  const wrong = fakeFetch(() => jsonResponse({ app: 'something-else' }));
  const idb = await detectStore({ fetchImpl: wrong, idb: createFakeIndexedDB() });
  assert.ok(idb instanceof IdbStore);

  const noServer = async () => { throw new TypeError('fetch failed'); };
  assert.ok((await detectStore({ fetchImpl: noServer, idb: createFakeIndexedDB() })) instanceof IdbStore);
  assert.ok((await detectStore({ fetchImpl: noServer })) instanceof MemoryStore);
  assert.ok((await detectStore({ fetchImpl: noServer, idb: createFakeIndexedDB({ failOpen: true }) })) instanceof MemoryStore);

  const html = fakeFetch(() => new Response('<html>static host</html>', { headers: { 'content-type': 'text/html' } }));
  assert.ok((await detectStore({ fetchImpl: html })) instanceof MemoryStore);

  const noStore = fakeFetch(() => jsonResponse({ app: 'storyforge', store: false }));
  assert.ok((await detectStore({ fetchImpl: noStore })) instanceof MemoryStore);
});

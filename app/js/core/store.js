// Document storage behind one interface:
//   { kind, list(coll), get(coll, id), put(coll, id, doc), del(coll, id) }
// MemoryStore (tests, last resort), IdbStore (browser), HttpStore (the local launcher's disk
// library). detectStore picks the best one available.
//
// Shared behaviour: collections are projects | presets | assets | settings; ids match
// ^[A-Za-z0-9_-]{1,64}$; get() of a missing document resolves to null; del() of a missing document
// is not an error; put() resolves to undefined; list() is sorted by updatedAt, newest first.

/** Store failure. code: bad_id | bad_collection | bad_doc | unavailable | http | network. */
export class StoreError extends Error {
  constructor(code, message, { status = 0, cause } = {}) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.status = status;
    if (cause !== undefined) this.cause = cause;
  }
}

/** Allowed collection names. */
export const COLLECTIONS = Object.freeze(['projects', 'presets', 'assets', 'settings']);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function check(coll, id) {
  if (!COLLECTIONS.includes(coll)) return Promise.reject(new StoreError('bad_collection', `Unknown collection "${coll}"`));
  if (id !== undefined && (typeof id !== 'string' || !ID_RE.test(id))) {
    return Promise.reject(new StoreError('bad_id', 'Ids may only use letters, digits, "_" and "-" (1-64 characters)'));
  }
  return null;
}

function checkDoc(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return Promise.reject(new StoreError('bad_doc', 'Only JSON objects can be stored'));
  }
  return null;
}

/**
 * Listing summary of a document: { id, title, updatedAt, kind, index }.
 * title = doc.title || doc.name || id.
 */
export function summarize(id, doc) {
  const d = doc || {};
  return {
    id,
    title: d.title || d.name || id,
    updatedAt: d.updatedAt || d.createdAt || null,
    kind: d.kind || null,
    index: d.index && typeof d.index === 'object' ? d.index : null
  };
}

function sortList(list) {
  return list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || a.id.localeCompare(b.id));
}

/** In-memory store. Documents are stored as JSON text, so reads never alias writes. */
export class MemoryStore {
  constructor() {
    this.kind = 'memory';
    this._data = new Map();
  }

  _coll(coll) {
    if (!this._data.has(coll)) this._data.set(coll, new Map());
    return this._data.get(coll);
  }

  /** @returns {Promise<object[]>} summaries */
  async list(coll) {
    const bad = check(coll);
    if (bad) return bad;
    return sortList([...this._coll(coll)].map(([id, s]) => summarize(id, JSON.parse(s))));
  }

  /** @returns {Promise<object|null>} */
  async get(coll, id) {
    const bad = check(coll, id);
    if (bad) return bad;
    const s = this._coll(coll).get(id);
    return s === undefined ? null : JSON.parse(s);
  }

  /** @returns {Promise<void>} */
  async put(coll, id, doc) {
    const bad = check(coll, id) || checkDoc(doc);
    if (bad) return bad;
    this._coll(coll).set(id, JSON.stringify(doc));
  }

  /** @returns {Promise<void>} */
  async del(coll, id) {
    const bad = check(coll, id);
    if (bad) return bad;
    this._coll(coll).delete(id);
  }
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

/**
 * Browser IndexedDB store. Touches indexedDB only when a method is called. Each collection is an
 * object store; a `meta` store keeps listing summaries so list() never loads full documents
 * (assets hold large data URLs).
 */
export class IdbStore {
  /**
   * @param {string} [dbName='storyforge']
   * @param {IDBFactory} [idb] defaults to globalThis.indexedDB at first use
   */
  constructor(dbName = 'storyforge', idb) {
    this.kind = 'idb';
    this.dbName = dbName;
    this._idb = idb;
    this._db = null;
  }

  _open() {
    if (this._db) return this._db;
    const factory = this._idb || globalThis.indexedDB;
    if (!factory) return Promise.reject(new StoreError('unavailable', 'IndexedDB is not available in this browser'));
    this._db = new Promise((resolve, reject) => {
      let r;
      try {
        r = factory.open(this.dbName, 1);
      } catch (err) {
        reject(new StoreError('unavailable', 'IndexedDB could not be opened', { cause: err }));
        return;
      }
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const c of COLLECTIONS) if (!db.objectStoreNames.contains(c)) db.createObjectStore(c);
        if (!db.objectStoreNames.contains('meta')) {
          const meta = db.createObjectStore('meta', { keyPath: 'key' });
          meta.createIndex('coll', 'coll', { unique: false });
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(new StoreError('unavailable', 'IndexedDB could not be opened', { cause: r.error }));
      r.onblocked = () => reject(new StoreError('unavailable', 'IndexedDB is blocked by another tab'));
    });
    this._db.catch(() => {
      this._db = null; // allow a later retry
    });
    return this._db;
  }

  async list(coll) {
    const bad = check(coll);
    if (bad) return bad;
    const db = await this._open();
    const tx = db.transaction('meta', 'readonly');
    const rows = await req(tx.objectStore('meta').index('coll').getAll(coll));
    return sortList(rows.map((r) => r.summary));
  }

  async get(coll, id) {
    const bad = check(coll, id);
    if (bad) return bad;
    const db = await this._open();
    const tx = db.transaction(coll, 'readonly');
    const doc = await req(tx.objectStore(coll).get(id));
    return doc === undefined ? null : doc;
  }

  async put(coll, id, doc) {
    const bad = check(coll, id) || checkDoc(doc);
    if (bad) return bad;
    let clean;
    try {
      clean = JSON.parse(JSON.stringify(doc)); // same contract as the disk store: plain JSON only
    } catch (err) {
      throw new StoreError('bad_doc', 'The document is not JSON-serialisable', { cause: err });
    }
    const db = await this._open();
    const tx = db.transaction([coll, 'meta'], 'readwrite');
    const done = txDone(tx);
    tx.objectStore(coll).put(clean, id);
    tx.objectStore('meta').put({ key: `${coll}/${id}`, coll, summary: summarize(id, clean) });
    await done;
  }

  async del(coll, id) {
    const bad = check(coll, id);
    if (bad) return bad;
    const db = await this._open();
    const tx = db.transaction([coll, 'meta'], 'readwrite');
    const done = txDone(tx);
    tx.objectStore(coll).delete(id);
    tx.objectStore('meta').delete(`${coll}/${id}`);
    await done;
  }
}

/** Store backed by the launcher's /api/store routes (one JSON file per document on disk). */
export class HttpStore {
  /**
   * @param {string} [base='/api/store']
   * @param {Function} [fetchImpl] defaults to globalThis.fetch, resolved at call time
   */
  constructor(base = '/api/store', fetchImpl) {
    this.kind = 'http';
    this.base = String(base).replace(/\/+$/, '');
    this._fetch = fetchImpl ? (...a) => fetchImpl(...a) : (...a) => globalThis.fetch(...a);
  }

  async _call(method, path, body) {
    let res;
    try {
      res = await this._fetch(`${this.base}/${path}`, {
        method,
        headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : body
      });
    } catch (err) {
      throw new StoreError('network', 'The Story Forge server did not answer', { cause: err });
    }
    return res;
  }

  async _fail(res, what) {
    let detail = '';
    try {
      const j = await res.json();
      // The launcher answers { error: { code, message } }; tolerate { error: '...' } and { message }.
      const e = j && j.error;
      detail = (e && typeof e === 'object' ? e.message || e.code : e) || (j && j.message) || '';
    } catch {
      /* ignore */
    }
    return new StoreError('http', `${what} failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`, { status: res.status });
  }

  async list(coll) {
    const bad = check(coll);
    if (bad) return bad;
    const res = await this._call('GET', coll);
    if (!res.ok) throw await this._fail(res, 'Listing');
    const j = await res.json();
    const list = Array.isArray(j) ? j : (j && (j.items || j.list)) || [];
    return sortList(list.map((x) => ({ ...summarize(x.id, x), ...x })));
  }

  async get(coll, id) {
    const bad = check(coll, id);
    if (bad) return bad;
    const res = await this._call('GET', `${coll}/${id}`);
    if (res.status === 404) return null;
    if (!res.ok) throw await this._fail(res, 'Loading');
    return res.json();
  }

  async put(coll, id, doc) {
    const bad = check(coll, id) || checkDoc(doc);
    if (bad) return bad;
    let body;
    try {
      body = JSON.stringify(doc);
    } catch (err) {
      throw new StoreError('bad_doc', 'The document is not JSON-serialisable', { cause: err });
    }
    const res = await this._call('PUT', `${coll}/${id}`, body);
    if (!res.ok) throw await this._fail(res, 'Saving');
  }

  async del(coll, id) {
    const bad = check(coll, id);
    if (bad) return bad;
    const res = await this._call('DELETE', `${coll}/${id}`);
    if (!res.ok && res.status !== 404) throw await this._fail(res, 'Deleting');
  }
}

/**
 * Pick the best store: HttpStore when GET {base}/ping answers {app:'storyforge'} (and does not
 * report store:false); else IdbStore when IndexedDB opens; else MemoryStore.
 * @param {{ fetchImpl?: Function, base?: string, idb?: IDBFactory, timeoutMs?: number,
 *   log?: (event: object) => void }} [opts]
 * @returns {Promise<MemoryStore|IdbStore|HttpStore>}
 */
export async function detectStore({ fetchImpl, base = '/api', idb, timeoutMs = 2500, log } = {}) {
  const note = (e) => typeof log === 'function' && log(e);
  const f = fetchImpl ? (...a) => fetchImpl(...a) : globalThis.fetch ? (...a) => globalThis.fetch(...a) : null;
  const root = String(base).replace(/\/+$/, '');
  if (f) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const res = await f(`${root}/ping`, { method: 'GET', headers: { Accept: 'application/json' }, signal: ctl ? ctl.signal : undefined });
      if (res.ok) {
        const j = await res.json();
        if (j && j.app === 'storyforge' && j.store !== false) {
          note({ type: 'store', kind: 'http' });
          return new HttpStore(`${root}/store`, fetchImpl);
        }
      }
    } catch (err) {
      note({ type: 'store-ping-failed', message: err && err.message });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const factory = idb || globalThis.indexedDB;
  if (factory) {
    const s = new IdbStore('storyforge', factory);
    try {
      await s._open(); // private modes can refuse IndexedDB; fall back instead of failing later
      note({ type: 'store', kind: 'idb' });
      return s;
    } catch (err) {
      note({ type: 'store-idb-failed', message: err && err.message });
    }
  }
  note({ type: 'store', kind: 'memory' });
  return new MemoryStore();
}

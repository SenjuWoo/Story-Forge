// Minimal in-memory IndexedDB stand-in: just enough of IDBFactory / IDBDatabase / IDBTransaction /
// IDBObjectStore / IDBIndex for IdbStore's logic (open + upgrade, get, put, delete, index.getAll,
// transaction completion). Callbacks fire asynchronously like the real API. Not a test file.

const later = (fn) => setTimeout(fn, 0);

function request(tx, work) {
  const r = { onsuccess: null, onerror: null, result: undefined, error: null };
  tx._pending++;
  later(() => {
    try {
      r.result = work();
      if (r.onsuccess) r.onsuccess({ target: r });
    } catch (err) {
      r.error = err;
      if (r.onerror) r.onerror({ target: r });
      tx._fail(err);
    }
    tx._pending--;
    tx._check();
  });
  return r;
}

class FakeStore {
  constructor(def, tx) {
    this._def = def;
    this._tx = tx;
  }

  _key(value, key) {
    return this._def.keyPath ? value[this._def.keyPath] : key;
  }

  get(key) {
    return request(this._tx, () => {
      const v = this._def.data.get(key);
      return v === undefined ? undefined : structuredClone(v);
    });
  }

  put(value, key) {
    if (this._tx.mode !== 'readwrite') throw new Error('ReadOnlyError');
    const clone = structuredClone(value);
    return request(this._tx, () => {
      const k = this._key(clone, key);
      this._def.data.set(k, clone);
      return k;
    });
  }

  delete(key) {
    if (this._tx.mode !== 'readwrite') throw new Error('ReadOnlyError');
    return request(this._tx, () => {
      this._def.data.delete(key);
    });
  }

  createIndex(name, keyPath) {
    this._def.indexes[name] = keyPath;
  }

  index(name) {
    const keyPath = this._def.indexes[name];
    if (!keyPath) throw new Error(`NotFoundError: index ${name}`);
    return {
      getAll: (value) => request(this._tx, () => [...this._def.data.values()].filter((v) => v[keyPath] === value).map((v) => structuredClone(v)))
    };
  }
}

class FakeTx {
  constructor(db, names, mode) {
    this._db = db;
    this._names = new Set(Array.isArray(names) ? names : [names]);
    this.mode = mode || 'readonly';
    this._pending = 0;
    this._failed = null;
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
    this.error = null;
    // An empty transaction still completes.
    later(() => this._check());
  }

  objectStore(name) {
    if (!this._names.has(name)) throw new Error(`NotFoundError: ${name} not in transaction`);
    const def = this._db._stores.get(name);
    if (!def) throw new Error(`NotFoundError: ${name}`);
    return new FakeStore(def, this);
  }

  _fail(err) {
    this._failed = err;
    this.error = err;
  }

  _check() {
    if (this._pending > 0 || this._done) return;
    later(() => {
      if (this._done || this._pending > 0) return;
      this._done = true;
      if (this._failed) {
        if (this.onerror) this.onerror({ target: this });
      } else if (this.oncomplete) {
        this.oncomplete({ target: this });
      }
    });
  }
}

class FakeDb {
  constructor(name) {
    this.name = name;
    this.version = 0;
    this._stores = new Map();
  }

  get objectStoreNames() {
    const names = [...this._stores.keys()];
    return { contains: (n) => names.includes(n), length: names.length };
  }

  createObjectStore(name, opts = {}) {
    const def = { keyPath: opts.keyPath || null, data: new Map(), indexes: {} };
    this._stores.set(name, def);
    return new FakeStore(def, { mode: 'versionchange', _pending: 0, _check() {}, _fail() {} });
  }

  transaction(names, mode) {
    return new FakeTx(this, names, mode);
  }

  close() {}
}

/** Create a fresh fake factory. `opened` counts open() calls (to prove laziness). */
export function createFakeIndexedDB({ failOpen = false } = {}) {
  const dbs = new Map();
  const factory = {
    opened: 0,
    open(name, version) {
      factory.opened++;
      const r = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, result: null, error: null };
      later(() => {
        if (failOpen) {
          r.error = new Error('InvalidStateError: private mode');
          if (r.onerror) r.onerror({ target: r });
          return;
        }
        let db = dbs.get(name);
        if (!db) {
          db = new FakeDb(name);
          dbs.set(name, db);
        }
        r.result = db;
        if (db.version < version) {
          db.version = version;
          if (r.onupgradeneeded) r.onupgradeneeded({ target: r, oldVersion: 0, newVersion: version });
        }
        if (r.onsuccess) r.onsuccess({ target: r });
      });
      return r;
    }
  };
  return factory;
}

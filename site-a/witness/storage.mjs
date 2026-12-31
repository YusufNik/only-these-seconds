// SPDX-License-Identifier: Apache-2.0
// Shared transaction primitive. Reads are [store, key] or [store] for getAll.
// Never await crypto, network I/O or application callbacks inside an IDB transaction.
const memory = new Map();

export function openStorage(name, stores, {
  backend, indexedDB = globalThis.indexedDB, memoryScope = memory
} = {}) {
  const kind = backend ?? (indexedDB ? 'indexedDB' : 'memory');
  if (kind === 'memory') {
    if (!memoryScope.has(name)) memoryScope.set(name, new Map(stores.map(s => [s, new Map()])));
    const db = memoryScope.get(name);
    return {
      backend: kind,
      async run(reads, change) {
        // No yielding between read and commit. Queue cloned writes for rollback on error.
        const values = reads.map(([s, k]) => structuredClone(
          k === undefined ? [...db.get(s).values()] : db.get(s).get(k)));
        if (!change) return values;
        const writes = [];
        const result = change(values, {
          put(s, k, v) {
            const copy = structuredClone(v);
            writes.push(() => db.get(s).set(k, copy));
          },
          delete: (s, k) => writes.push(() => db.get(s).delete(k)),
          clear: s => writes.push(() => db.get(s).clear())
        });
        if (result?.then) throw new TypeError('Asynchronous transaction callback');
        for (const write of writes) write();
        return result;
      },
      dispose() {} // Closing one tab does not erase the namespace for a later reload.
    };
  }
  if (kind !== 'indexedDB' || !indexedDB) throw new TypeError('Unavailable storage backend');
  let opening;
  function connect() {
    return opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        for (const store of stores) request.result.createObjectStore(store);
      };
      request.onerror = () => { opening = null; reject(request.error); };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
    });
  }
  return {
    backend: kind,
    async run(reads, change) {
      const db = await connect();
      return new Promise((resolve, reject) => {
        const tx = change ? db.transaction(stores, 'readwrite', { durability: 'strict' })
          : db.transaction([...new Set(reads.map(([s]) => s))], 'readonly');
        const values = [];
        let remaining = reads.length, result, failure;
        tx.onabort = () => reject(failure ?? tx.error ?? new Error('Storage transaction aborted'));
        tx.oncomplete = () => resolve(result);
        function finish() {
          try {
            result = change ? change(values, {
              put: (s, k, v) => tx.objectStore(s).put(v, k),
              delete: (s, k) => tx.objectStore(s).delete(k),
              clear: s => tx.objectStore(s).clear()
            }) : values;
            if (result?.then) throw new TypeError('Asynchronous transaction callback');
          } catch (error) {
            failure = error;
            tx.abort();
          }
        }
        if (!remaining) finish();
        reads.forEach(([store, key], i) => {
          const table = tx.objectStore(store);
          const request = key === undefined ? table.getAll() : table.get(key);
          request.onsuccess = () => {
            values[i] = request.result;
            if (--remaining === 0) finish();
          };
        });
      });
    },
    async dispose() { (await opening)?.close(); opening = null; }
  };
}

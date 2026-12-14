/**
 * Phase 2B (§8.4) — the one IndexedDB database everything offline lives in.
 * Hand-rolled promise wrapper around the raw callback API rather than a
 * dependency (matches the project's existing zero-dep calls — the router,
 * the PNG icon encoder) — the raw API is verbose but entirely mechanical at
 * this scope; `fake-indexeddb` (test-only, see src/test-setup.ts) is what
 * makes it testable under Vitest/jsdom, which has no native IndexedDB.
 *
 * Three stores:
 * - `cache`      (keyPath "key")   — whole-document blobs: 'plan',
 *                                    'grocery-list', 'ingredients-master'.
 * - `recipeCache` (keyPath "slug") — per-recipe detail (ingredients+steps)
 *                                    for THIS WEEK'S planned recipes only;
 *                                    pruned on every plan refresh (§8.4:
 *                                    "not cached: the full 193-recipe
 *                                    library").
 * - `outbox`     (keyPath "opId", indexed on "status") — queued write ops.
 */
let dbName = 'cooking-app-offline'
const DB_VERSION = 1

/** Test-only — gives each test its own fake-indexeddb database so tests never need to coordinate closing/deleting a shared one. */
export function _setDbNameForTests(name: string): void {
  dbName = name
  dbPromise = null
}

export const STORE_CACHE = 'cache'
export const STORE_RECIPE_CACHE = 'recipeCache'
export const STORE_OUTBOX = 'outbox'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' })
      }
      if (!db.objectStoreNames.contains(STORE_RECIPE_CACHE)) {
        db.createObjectStore(STORE_RECIPE_CACHE, { keyPath: 'slug' })
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        const outbox = db.createObjectStore(STORE_OUTBOX, { keyPath: 'opId' })
        outbox.createIndex('status', 'status')
      }
    }
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => {
        if (dbPromise === promise) dbPromise = null
      }
      db.onversionchange = () => {
        db.close()
        if (dbPromise === promise) dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      if (dbPromise === promise) dbPromise = null
      reject(req.error)
    }
    req.onblocked = () => {
      if (dbPromise === promise) dbPromise = null
      reject(new Error('IndexedDB open blocked'))
    }
  })
  dbPromise = promise
  return promise
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

export async function idbGet<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb()
  const tx = db.transaction(store, 'readonly')
  return wrap(tx.objectStore(store).get(key)) as Promise<T | undefined>
}

export async function idbGetAll<T>(store: string, indexName?: string, query?: IDBValidKey): Promise<T[]> {
  const db = await openDb()
  const tx = db.transaction(store, 'readonly')
  const source = indexName ? tx.objectStore(store).index(indexName) : tx.objectStore(store)
  return wrap(source.getAll(query)) as Promise<T[]>
}

export async function idbPut(store: string, value: unknown): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).put(value)
  await txDone(tx)
}

export async function idbPutAll(store: string, values: unknown[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  const os = tx.objectStore(store)
  for (const value of values) os.put(value)
  await txDone(tx)
}

export async function idbDelete(store: string, key: IDBValidKey): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).delete(key)
  await txDone(tx)
}

export async function idbClear(store: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).clear()
  await txDone(tx)
}

/** Replace an entire store's contents (used to prune recipeCache to only this week's slugs). */
export async function idbReplaceAll(store: string, values: unknown[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  const os = tx.objectStore(store)
  os.clear()
  for (const value of values) os.put(value)
  await txDone(tx)
}

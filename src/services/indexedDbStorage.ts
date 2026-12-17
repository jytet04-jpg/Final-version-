const IDB_NAME = 'inkpad_storage_v1';
const IDB_VERSION = 2;
const IDB_STORE_NAME = 'kv';
const IDB_BLOBS_STORE_NAME = 'blobs';

let cachedDbPromise: Promise<IDBDatabase> | null = null;
let cachedDbInstance: IDBDatabase | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();
let persistenceRequested = false;

export function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (persistenceRequested) return true;
  persistenceRequested = true;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      if (typeof navigator.storage.persisted === 'function') {
        const already = await navigator.storage.persisted();
        if (already) return true;
      }
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported persistent storage API errors
  }
  return false;
}

function openDatabase(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
        if (!db.objectStoreNames.contains(IDB_BLOBS_STORE_NAME)) {
          db.createObjectStore(IDB_BLOBS_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        cachedDbInstance = db;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
          cachedDbInstance = null;
        };
        db.onclose = () => {
          cachedDbPromise = null;
          cachedDbInstance = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        cachedDbPromise = null;
        cachedDbInstance = null;
        reject(request.error || new Error('Failed to open IndexedDB.'));
      };
      request.onblocked = () => {
        cachedDbPromise = null;
        cachedDbInstance = null;
        reject(new Error('IndexedDB connection blocked.'));
      };
    } catch (err) {
      cachedDbPromise = null;
      cachedDbInstance = null;
      reject(err);
    }
  });

  return cachedDbPromise;
}

export function tryIdbSetSync<T>(key: string, value: T): boolean {
  if (!cachedDbInstance) return false;
  try {
    const tx = cachedDbInstance.transaction(IDB_STORE_NAME, 'readwrite');
    tx.objectStore(IDB_STORE_NAME).put(value, key);
    return true;
  } catch {
    return false;
  }
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise<T | undefined>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB read aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  void requestPersistentStorage();
  return new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbSetMany(entries: Array<[string, unknown]>): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDatabase();
  void requestPersistentStorage();
  return new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      for (const [key, value] of entries) {
        store.put(value, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB batch write failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB batch write aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbSetMany(entries: Array<[string, unknown]>): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDatabase();
  void requestPersistentStorage();
  return new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      for (const [key, value] of entries) {
        store.put(value, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB batch write failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB batch write aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbDelete(key: string): Promise<void> {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbBlobGet<T>(key: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise<T | undefined>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_BLOBS_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_BLOBS_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error || new Error('IndexedDB blob read failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB blob read aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbBlobSet<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  void requestPersistentStorage();
  return new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_BLOBS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_BLOBS_STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB blob write failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB blob write aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbBlobDelete(key: string): Promise<void> {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_BLOBS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_BLOBS_STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB blob delete failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB blob delete aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbBlobKeys(): Promise<string[]> {
  const db = await openDatabase();
  return new Promise<string[]>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_BLOBS_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_BLOBS_STORE_NAME);
      const req = store.getAllKeys();
      req.onsuccess = () =>
        resolve((req.result || []).map((k) => String(k)));
      req.onerror = () => reject(req.error || new Error('IndexedDB blob keys failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB blob keys aborted.'));
    } catch (err) {
      reject(err);
    }
  });
}

export function enqueueStorageWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => undefined);
  return next;
}

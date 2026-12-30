/**
 * The device media store for the Author's Well.
 *
 * Voice notes and page photos are too heavy for the book library save
 * (localStorage), so their sound and pictures live here, in the
 * browser's IndexedDB, one blob per Well item, keyed by the item id.
 * The book itself keeps only the item's small record (title, date,
 * size), so the library stays light and the media stays on the device
 * that made it.
 *
 * Every function fails soft: on a device or browser without IndexedDB
 * they resolve quietly (null / false) and the Well says plainly that
 * the recording or photo could not be kept, rather than crashing.
 */

const DB_NAME = "clarity-loop-well-media";
const STORE_NAME = "media";

function openWellDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

function runRequest<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = run(transaction.objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
      transaction.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Keep a voice note or page photo on this device. True when it landed. */
export async function saveWellMedia(itemId: string, blob: Blob): Promise<boolean> {
  const db = await openWellDb();
  if (!db) return false;
  const result = await runRequest(db, "readwrite", (store) => store.put(blob, itemId));
  db.close();
  return result !== null;
}

/** Read a stored voice note or page photo back, or null when it is gone. */
export async function loadWellMedia(itemId: string): Promise<Blob | null> {
  const db = await openWellDb();
  if (!db) return null;
  const result = await runRequest<Blob>(db, "readonly", (store) => store.get(itemId) as IDBRequest<Blob>);
  db.close();
  return result ?? null;
}

/** Remove a stored voice note or page photo from this device. */
export async function deleteWellMedia(itemId: string): Promise<void> {
  const db = await openWellDb();
  if (!db) return;
  await runRequest(db, "readwrite", (store) => store.delete(itemId));
  db.close();
}

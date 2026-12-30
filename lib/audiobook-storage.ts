// Saved chapter audio for the Audiobook Studio.
//
// Narration used to live only in the Audiobook Studio component state:
// close the Export Center and the finished chapter audio was gone, and
// the author had to narrate (and wait) again. WAV files are far too big
// for localStorage, so finished chapters are kept in IndexedDB, keyed
// by book and chapter. The audio belongs to one book only: every read
// and delete is scoped by book id, and a record saved under one book
// can never be listed or removed through another.
//
// The store sits behind a small driver interface. The browser driver
// uses IndexedDB; the memory driver exists so the keying, listing and
// delete behaviour can be tested without a browser. Every public
// function is failure safe: when storage is missing or full it reports
// the failure (null, false, or an empty list) instead of throwing, so
// a storage problem can never break narration itself.

export interface SavedChapterAudio {
  key: string;
  bookId: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  filename: string;
  voiceLabel: string;
  mimeType: string;
  size: number;
  createdAt: string;
  blob: Blob;
}

export type SavedChapterAudioMeta = Omit<SavedChapterAudio, "blob">;

export interface SaveChapterAudioInput {
  bookId: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  filename: string;
  voiceLabel: string;
  blob: Blob;
  createdAt?: string;
}

export interface AudioStoreDriver {
  put(record: SavedChapterAudio): Promise<void>;
  getAllForBook(bookId: string): Promise<SavedChapterAudio[]>;
  remove(key: string): Promise<void>;
}

export function audioStorageKey(bookId: string, chapterId: string): string {
  return `${bookId}::${chapterId}`;
}

export function toAudioMeta(record: SavedChapterAudio): SavedChapterAudioMeta {
  const meta: Partial<SavedChapterAudio> = { ...record };
  delete meta.blob;
  return meta as SavedChapterAudioMeta;
}

export function totalSavedAudioSize(records: readonly { size: number }[]): number {
  return records.reduce((sum, record) => sum + (Number.isFinite(record.size) ? record.size : 0), 0);
}

export function formatAudioSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : Math.round(kb * 10) / 10} KB`;
  const mb = kb / 1024;
  return `${mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

export function createMemoryAudioDriver(): AudioStoreDriver {
  const records = new Map<string, SavedChapterAudio>();
  return {
    async put(record) { records.set(record.key, record); },
    async getAllForBook(bookId) {
      return [...records.values()]
        .filter((record) => record.bookId === bookId)
        .sort((a, b) => a.chapterNumber - b.chapterNumber || a.createdAt.localeCompare(b.createdAt));
    },
    async remove(key) { records.delete(key); },
  };
}

const DB_NAME = "clarity-loop-audiobook-audio";
const STORE_NAME = "chapter-audio";

function openAudioDatabase(): Promise<IDBDatabase | null> {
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
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("byBook", "bookId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => resolve(false);
    transaction.onabort = () => resolve(false);
  });
}

export function createIndexedDbAudioDriver(): AudioStoreDriver {
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const getDb = () => {
    if (!dbPromise) dbPromise = openAudioDatabase();
    return dbPromise;
  };
  return {
    async put(record) {
      const db = await getDb();
      if (!db) throw new Error("IndexedDB is not available on this device.");
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(record);
      const done = await transactionDone(transaction);
      if (!done) throw new Error("The chapter audio could not be saved on this device.");
    },
    async getAllForBook(bookId) {
      const db = await getDb();
      if (!db) return [];
      const transaction = db.transaction(STORE_NAME, "readonly");
      const index = transaction.objectStore(STORE_NAME).index("byBook");
      const rows = await requestToPromise(index.getAll(bookId));
      if (!rows) return [];
      return (rows as SavedChapterAudio[])
        .filter((record) => record.bookId === bookId && record.blob)
        .sort((a, b) => a.chapterNumber - b.chapterNumber || a.createdAt.localeCompare(b.createdAt));
    },
    async remove(key) {
      const db = await getDb();
      if (!db) return;
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(key);
      await transactionDone(transaction);
    },
  };
}

let sharedDriver: AudioStoreDriver | null = null;
function defaultDriver(): AudioStoreDriver {
  if (!sharedDriver) sharedDriver = createIndexedDbAudioDriver();
  return sharedDriver;
}

// Save one finished chapter. Returns the saved record metadata, or null
// when the audio could not be kept (storage missing or full). Saving
// the same chapter again replaces the older recording.
export async function saveChapterAudio(input: SaveChapterAudioInput, driver: AudioStoreDriver = defaultDriver()): Promise<SavedChapterAudioMeta | null> {
  const record: SavedChapterAudio = {
    key: audioStorageKey(input.bookId, input.chapterId),
    bookId: input.bookId,
    chapterId: input.chapterId,
    chapterNumber: input.chapterNumber,
    chapterTitle: input.chapterTitle,
    filename: input.filename,
    voiceLabel: input.voiceLabel,
    mimeType: input.blob.type || "audio/wav",
    size: input.blob.size,
    createdAt: input.createdAt || new Date().toISOString(),
    blob: input.blob,
  };
  try {
    await driver.put(record);
    return toAudioMeta(record);
  } catch {
    return null;
  }
}

// Every saved chapter for one book, oldest chapter first. Records from
// other books are never included.
export async function listSavedChapterAudio(bookId: string, driver: AudioStoreDriver = defaultDriver()): Promise<SavedChapterAudio[]> {
  try {
    const rows = await driver.getAllForBook(bookId);
    return rows.filter((record) => record.bookId === bookId);
  } catch {
    return [];
  }
}

// Delete one chapter's saved audio, scoped to its book. Returns true
// only when a record for that exact book and chapter was removed.
export async function deleteSavedChapterAudio(bookId: string, chapterId: string, driver: AudioStoreDriver = defaultDriver()): Promise<boolean> {
  try {
    const rows = await driver.getAllForBook(bookId);
    const target = rows.find((record) => record.bookId === bookId && record.chapterId === chapterId);
    if (!target) return false;
    await driver.remove(target.key);
    return true;
  } catch {
    return false;
  }
}

import type { BetaFeedback, Book, SavedStudioState } from "./types";

export const STORAGE_KEY = "clarity-loop-studio-v4";
export const LEGACY_STORAGE_KEYS = ["clarity-loop-books-v3", "clarity-loop-books-v2"];
export const BACKUP_STORAGE_KEY = "clarity-loop-studio-backup-v4";
export const FAILED_SAVE_KEY = "clarity-loop-studio-failed-save";

export interface StudioStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type StudioLoadResult =
  | { status: "empty" }
  | { status: "loaded"; books: Book[]; feedback: BetaFeedback[] }
  | { status: "failed"; error: string; hasBackup: boolean };

export type StudioSaveResult =
  | { ok: true }
  | { ok: false; reason: "quota" | "unavailable"; message: string };

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: string; code?: number };
  return candidate.name === "QuotaExceededError" || candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" || candidate.code === 22 || candidate.code === 1014;
}

export function readBackupState(storage: StudioStorageLike): { books: Book[]; feedback: BetaFeedback[] } | null {
  try {
    const raw = storage.getItem(BACKUP_STORAGE_KEY);
    if (!raw) return null;
    return parseStudioState(raw);
  } catch {
    return null;
  }
}

// Load the saved library without ever destroying it. A save that cannot be
// read (corrupt JSON, or a schema version this build does not understand,
// including a NEWER one) is preserved byte for byte under FAILED_SAVE_KEY
// and reported as "failed" so the caller can stop autosave and ask the user
// what to do. It is never overwritten by starter or sample data.
export function loadStudioState(storage: StudioStorageLike): StudioLoadResult {
  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY) || LEGACY_STORAGE_KEYS.map((key) => storage.getItem(key)).find(Boolean) || null;
  } catch {
    raw = null;
  }
  if (!raw) return { status: "empty" };
  try {
    const state = parseStudioState(raw);
    return { status: "loaded", books: state.books, feedback: state.feedback };
  } catch (error) {
    try { storage.setItem(FAILED_SAVE_KEY, raw); } catch { /* preservation is best effort if storage itself is broken */ }
    return { status: "failed", error: error instanceof Error ? error.message : "Saved data could not be read.", hasBackup: readBackupState(storage) !== null };
  }
}

// Save the library and rotate a backup of the last good save. Failures are
// reported, never thrown, so a full device cannot crash the app or quietly
// stop saving: the caller keeps the in-memory state and tells the user.
export function saveStudioState(storage: StudioStorageLike, books: Book[], feedback: BetaFeedback[]): StudioSaveResult {
  const raw = serializeStudioState(books, feedback);
  try {
    storage.setItem(STORAGE_KEY, raw);
  } catch (error) {
    return isQuotaError(error)
      ? { ok: false, reason: "quota", message: "This device's storage is full, so your latest changes could not be saved on this device." }
      : { ok: false, reason: "unavailable", message: "Your latest changes could not be saved on this device." };
  }
  try { storage.setItem(BACKUP_STORAGE_KEY, raw); } catch { /* the main save landed; the backup is best effort */ }
  return { ok: true };
}

// Restore the rotating backup into the main save slot and return it.
export function restoreBackupState(storage: StudioStorageLike): { books: Book[]; feedback: BetaFeedback[] } | null {
  let raw: string | null = null;
  try { raw = storage.getItem(BACKUP_STORAGE_KEY); } catch { raw = null; }
  if (!raw) return null;
  try {
    const state = parseStudioState(raw);
    try { storage.setItem(STORAGE_KEY, raw); } catch { /* state is returned either way; the next save rewrites it */ }
    return state;
  } catch {
    return null;
  }
}

export function serializeStudioState(books: Book[], feedback: BetaFeedback[]): string {
  const state: SavedStudioState = { schemaVersion: 4, books, feedback, savedAt: new Date().toISOString() };
  return JSON.stringify(state);
}

export function parseStudioState(raw: string): { books: Book[]; feedback: BetaFeedback[] } {
  const parsed = JSON.parse(raw) as SavedStudioState | Book[];
  if (Array.isArray(parsed)) return { books: parsed, feedback: [] };
  if (parsed.schemaVersion !== 4 || !Array.isArray(parsed.books)) throw new Error("Unsupported saved project format.");
  return { books: parsed.books, feedback: Array.isArray(parsed.feedback) ? parsed.feedback : [] };
}

export function deleteBookFromState(books: Book[], bookId: string, permanent = false, deletedAt = new Date().toISOString()): Book[] {
  if (permanent) return books.filter((book) => book.id !== bookId);
  return books.map((book) => book.id === bookId ? {
    ...book,
    deletedAt,
    status: "deleted",
    updatedAt: deletedAt,
  } : book);
}

export function visibleBooks(books: Book[]): Book[] {
  return books.filter((book) => !book.deletedAt && !book.archivedAt && book.status !== "deleted");
}

// The workspace "Exports" total: every completed download recorded on
// the books, publish-ready and stamped draft alike (audit item L6).
export function countExports(books: Book[]): number {
  return books.reduce((total, book) => total + (book.exportHistory?.length ?? 0), 0);
}

/** The studio's shipped sample book, marked as an example. A sample
    sits on the shelf to be read; it is never the author's own work. */
export function isSampleBook(book: Book): boolean {
  return book.isSample === true;
}

/** The author's own books among the visible ones: samples excluded. */
export function ownVisibleBooks(books: Book[]): Book[] {
  return visibleBooks(books).filter((book) => !isSampleBook(book));
}

/** The book Continue Writing should offer: the author's own most
    recently edited book. The sample never leads, however its saved
    timestamp compares, and a visitor with no book of their own gets
    no Continue Writing card at all. */
export function mostRecentOwnBook(books: Book[]): Book | undefined {
  return ownVisibleBooks(books).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/** The free studio holds one of the author's OWN books. The shipped
    sample is an example and never uses up that book, so a brand new
    visitor can always start one real book; only a second book of
    their own reaches the limit. */
export function freeBookLimitReached(books: Book[], paidStudio: boolean): boolean {
  if (paidStudio) return false;
  return books.some((book) => !book.deletedAt && !isSampleBook(book));
}

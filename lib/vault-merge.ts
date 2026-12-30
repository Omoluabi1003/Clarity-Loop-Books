// Restore planning for the Author's Vault. Pure functions, shared by the
// client and the tests: given the books on this device and the metadata
// of the books in the Vault, decide what should move which way.
//
// The rules are deliberately conservative:
// - A Vault book that is not on this device comes down (restore-new).
// - A book on both sides where the Vault copy is newer comes down and
//   replaces the device copy (replace-local). The replaced copy is
//   never silently lost: the winner carries a version history note and
//   the author is told plainly which copy was kept.
// - A book on both sides where the device copy is newer or the same
//   stays (keep-local), and the device copy is the one to back up.
// - A device book missing from the Vault goes up (upload-local).
// Nothing is ever deleted by a restore, on either side.

import type { Book } from "./types";
import type { VaultBookMeta } from "./vault-store";

export type RestoreAction = "restore-new" | "replace-local" | "keep-local" | "upload-local";

export interface RestorePlanItem {
  bookId: string;
  title: string;
  action: RestoreAction;
  remote: VaultBookMeta | null;
  localUpdatedAt: string | null;
}

/** Book dates are ISO strings in practice; anything unreadable counts as the oldest possible copy. */
export function bookTime(updatedAt: string | null | undefined): number {
  if (!updatedAt) return 0;
  const time = Date.parse(updatedAt);
  return Number.isFinite(time) ? time : 0;
}

export function planRestore(localBooks: Book[], remoteBooks: VaultBookMeta[], excludeIds: ReadonlySet<string> = new Set()): RestorePlanItem[] {
  const plan: RestorePlanItem[] = [];
  const localById = new Map(localBooks.map((book) => [book.id, book]));
  const remoteIds = new Set<string>();
  for (const remote of remoteBooks) {
    if (excludeIds.has(remote.bookId)) continue;
    remoteIds.add(remote.bookId);
    const local = localById.get(remote.bookId);
    if (!local) {
      plan.push({ bookId: remote.bookId, title: remote.title, action: "restore-new", remote, localUpdatedAt: null });
    } else if (bookTime(remote.updatedAt) > bookTime(local.updatedAt)) {
      plan.push({ bookId: remote.bookId, title: remote.title, action: "replace-local", remote, localUpdatedAt: local.updatedAt });
    } else {
      plan.push({ bookId: remote.bookId, title: remote.title, action: "keep-local", remote, localUpdatedAt: local.updatedAt });
    }
  }
  for (const local of localBooks) {
    if (excludeIds.has(local.id) || remoteIds.has(local.id)) continue;
    plan.push({ bookId: local.id, title: local.title, action: "upload-local", remote: null, localUpdatedAt: local.updatedAt });
  }
  return plan;
}

/** The plan items that need a download from the Vault. */
export function downloadsInPlan(plan: RestorePlanItem[]): RestorePlanItem[] {
  return plan.filter((item) => item.action === "restore-new" || item.action === "replace-local");
}

/**
 * Merge downloaded Vault books into the local library. Newer Vault
 * copies win their slot; a replaced local copy leaves a version history
 * note on the winner with the date of the copy it replaced, so the swap
 * is on the record. Local books the Vault does not have are untouched.
 */
export function mergeRestoredBooks(localBooks: Book[], downloaded: Book[], plan: RestorePlanItem[], now: Date = new Date()): Book[] {
  const byId = new Map(localBooks.map((book) => [book.id, book]));
  const replaced = new Map(plan.filter((item) => item.action === "replace-local").map((item) => [item.bookId, item]));
  for (const book of downloaded) {
    const local = byId.get(book.id);
    const item = replaced.get(book.id);
    if (local && item) {
      const note = `Vault restore ${now.toISOString()}: the Vault copy saved ${item.remote?.updatedAt || "earlier"} replaced the copy on this device saved ${item.localUpdatedAt || "earlier"}. The Vault copy was newer, so it was kept.`;
      byId.set(book.id, { ...book, versionHistory: [...(book.versionHistory || []), note] });
    } else {
      byId.set(book.id, book);
    }
  }
  return [...byId.values()];
}

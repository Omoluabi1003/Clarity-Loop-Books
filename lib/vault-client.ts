// Client side of the Author's Vault. Thin fetch wrappers over
// /api/vault plus the restore run itself. Every call carries the
// session cookie (same-origin) and nothing else: the server takes the
// author from the cookie, never from anything this code sends.

import { sampleBooks } from "./templates";
import type { Book } from "./types";
import type { VaultBookMeta } from "./vault-store";
import { downloadsInPlan, mergeRestoredBooks, planRestore } from "./vault-merge";

export interface VaultStatusResponse {
  enabled: boolean;
  signedIn: boolean;
  encrypted: boolean;
  count: number;
  lastBackupAt: string | null;
  books: VaultBookMeta[];
}

/** The seeded sample book is the studio's own furniture, not the author's work; it never enters the Vault. */
export const VAULT_EXCLUDED_IDS: ReadonlySet<string> = new Set(sampleBooks.map((book) => book.id));

export async function fetchVaultStatus(): Promise<VaultStatusResponse | null> {
  try {
    const response = await fetch("/api/vault", { credentials: "same-origin" });
    if (!response.ok) return null;
    return (await response.json()) as VaultStatusResponse;
  } catch {
    return null;
  }
}

export async function backupBookToVault(book: Book): Promise<{ ok: true; meta: VaultBookMeta } | { ok: false; error: string }> {
  try {
    const response = await fetch("/api/vault", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ book }),
    });
    const data = (await response.json().catch(() => null)) as { ok?: boolean; book?: VaultBookMeta; error?: string } | null;
    if (response.ok && data?.book) return { ok: true, meta: data.book };
    return { ok: false, error: data?.error || "The backup did not go through. Your book is still safe on this device." };
  } catch {
    return { ok: false, error: "The backup did not go through. Your book is still safe on this device." };
  }
}

export async function loadVaultBook(bookId: string): Promise<Book | null> {
  try {
    const response = await fetch(`/api/vault/${encodeURIComponent(bookId)}`, { credentials: "same-origin" });
    if (!response.ok) return null;
    const data = (await response.json()) as { book?: Book };
    return data.book ?? null;
  } catch {
    return null;
  }
}

export async function deleteVaultBook(bookId: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/vault/${encodeURIComponent(bookId)}`, { method: "DELETE", credentials: "same-origin" });
    return response.ok;
  } catch {
    return false;
  }
}

export interface RestoreOutcome {
  books: Book[];
  restoredTitles: string[];
  replacedTitles: string[];
  failedTitles: string[];
}

/**
 * Bring the Vault copies that should win down into the local library.
 * Only the downloads in the plan move; local-only and local-newer books
 * are left exactly as they are. A failed download keeps the local copy
 * and names the book, so nothing is lost to a bad connection.
 */
export async function restoreFromVault(localBooks: Book[], status: VaultStatusResponse): Promise<RestoreOutcome> {
  const plan = planRestore(localBooks, status.books, VAULT_EXCLUDED_IDS);
  const downloads = downloadsInPlan(plan);
  const downloaded: Book[] = [];
  const restoredTitles: string[] = [];
  const replacedTitles: string[] = [];
  const failedTitles: string[] = [];
  for (const item of downloads) {
    const book = await loadVaultBook(item.bookId);
    if (!book) {
      failedTitles.push(item.title);
      continue;
    }
    downloaded.push(book);
    if (item.action === "replace-local") replacedTitles.push(item.title);
    else restoredTitles.push(item.title);
  }
  return { books: mergeRestoredBooks(localBooks, downloaded, plan), restoredTitles, replacedTitles, failedTitles };
}

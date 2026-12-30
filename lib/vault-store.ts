// The Author's Vault store seam. The Vault service (lib/vault.ts) talks
// to storage only through this interface, the same way code sign-in
// talks to its CodeStore. Two adapters ship here:
//
// - FileVaultStore: one JSON document on disk. Used in tests and local
//   development (VAULT_FILE_PATH). Never the production answer on a
//   serverless host, because that disk does not persist.
// - HttpVaultStore: talks to a small JSON document endpoint over HTTPS
//   (VAULT_STORE_URL plus VAULT_STORE_TOKEN). Production points this at
//   a tiny always free host running scripts/vault-server.mjs, or any
//   service that honours the same contract:
//
//     GET    {base}/authors/{authorKey}/books           -> { books: [meta, ...] }
//     GET    {base}/authors/{authorKey}/books/{bookId}  -> record | 404
//     PUT    {base}/authors/{authorKey}/books/{bookId}  -> the stored record
//     DELETE {base}/authors/{authorKey}/books/{bookId}  -> { deleted: true } | 404
//
//   Every request carries "Authorization: Bearer <token>". The endpoint
//   treats authorKey as an opaque folder name; isolation between
//   authors is enforced by the Vault service keying every call with the
//   session author's own key, and by the endpoint keeping each author's
//   folder separate.
//
// Records hold book metadata in the clear (title, dates, counts) and the
// full book as one payload string. The payload is encrypted by the
// service before it reaches the store when a vault encryption key is
// configured, so the store itself never needs to be trusted with text.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface VaultBookMeta {
  bookId: string;
  title: string;
  /** The book's own updatedAt, as the author last saved it. */
  updatedAt: string;
  /** When the Vault copy was written, ISO. */
  savedAt: string;
  chapters: number;
  words: number;
}

export interface VaultStoredBook extends VaultBookMeta {
  /** The full book, serialized. Encrypted envelope when a key is set. */
  payload: string;
}

export interface VaultStore {
  get(authorKey: string, bookId: string): Promise<VaultStoredBook | null>;
  put(authorKey: string, record: VaultStoredBook): Promise<void>;
  list(authorKey: string): Promise<VaultBookMeta[]>;
  remove(authorKey: string, bookId: string): Promise<boolean>;
}

function metaOf(record: VaultStoredBook): VaultBookMeta {
  return {
    bookId: record.bookId,
    title: record.title,
    updatedAt: record.updatedAt,
    savedAt: record.savedAt,
    chapters: record.chapters,
    words: record.words,
  };
}

function isStoredBook(value: unknown): value is VaultStoredBook {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<VaultStoredBook>;
  return typeof candidate.bookId === "string"
    && typeof candidate.title === "string"
    && typeof candidate.updatedAt === "string"
    && typeof candidate.savedAt === "string"
    && typeof candidate.chapters === "number"
    && typeof candidate.words === "number"
    && typeof candidate.payload === "string";
}

// ---------------------------------------------------------------------------
// File adapter: one JSON file, shaped { authors: { [authorKey]: { [bookId]: record } } }.
// Writes go through a temp file plus rename so a crash mid-write cannot
// tear the only copy.
// ---------------------------------------------------------------------------

type FileShape = { authors: Record<string, Record<string, VaultStoredBook>> };

export class FileVaultStore implements VaultStore {
  constructor(private readonly filePath: string) {}

  private async readAll(): Promise<FileShape> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<FileShape>;
      if (!parsed || typeof parsed !== "object" || !parsed.authors || typeof parsed.authors !== "object") return { authors: {} };
      return { authors: parsed.authors as FileShape["authors"] };
    } catch {
      return { authors: {} };
    }
  }

  private async writeAll(shape: FileShape): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.tmp-${process.pid}`;
    await writeFile(temp, JSON.stringify(shape), "utf8");
    await rename(temp, this.filePath);
  }

  async get(authorKey: string, bookId: string): Promise<VaultStoredBook | null> {
    const shape = await this.readAll();
    const record = shape.authors[authorKey]?.[bookId];
    return isStoredBook(record) ? record : null;
  }

  async put(authorKey: string, record: VaultStoredBook): Promise<void> {
    const shape = await this.readAll();
    if (!shape.authors[authorKey]) shape.authors[authorKey] = {};
    shape.authors[authorKey][record.bookId] = record;
    await this.writeAll(shape);
  }

  async list(authorKey: string): Promise<VaultBookMeta[]> {
    const shape = await this.readAll();
    const books = shape.authors[authorKey];
    if (!books) return [];
    return Object.values(books).filter(isStoredBook).map(metaOf).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async remove(authorKey: string, bookId: string): Promise<boolean> {
    const shape = await this.readAll();
    const books = shape.authors[authorKey];
    if (!books || !books[bookId]) return false;
    delete books[bookId];
    await this.writeAll(shape);
    return true;
  }
}

// ---------------------------------------------------------------------------
// HTTP adapter: the production route. A failed or unreachable endpoint
// throws a plain VaultStoreError; the service turns that into an honest
// "backup did not go through" answer, never a silent success.
// ---------------------------------------------------------------------------

export class VaultStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultStoreError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class HttpVaultStore implements VaultStore {
  private readonly base: string;

  constructor(baseUrl: string, private readonly token: string, private readonly fetchImpl: FetchLike = fetch) {
    this.base = baseUrl.replace(/\/+$/, "");
  }

  private async call(path: string, init?: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", ...(init?.headers || {}) },
      });
    } catch {
      throw new VaultStoreError("The Vault storage service could not be reached.");
    }
    if (response.status !== 404 && !response.ok) {
      throw new VaultStoreError(`The Vault storage service answered with an error (${response.status}).`);
    }
    return response;
  }

  private authorPath(authorKey: string): string {
    return `/authors/${encodeURIComponent(authorKey)}/books`;
  }

  async get(authorKey: string, bookId: string): Promise<VaultStoredBook | null> {
    const response = await this.call(`${this.authorPath(authorKey)}/${encodeURIComponent(bookId)}`);
    if (response.status === 404) return null;
    const data = (await response.json()) as unknown;
    return isStoredBook(data) ? data : null;
  }

  async put(authorKey: string, record: VaultStoredBook): Promise<void> {
    await this.call(`${this.authorPath(authorKey)}/${encodeURIComponent(record.bookId)}`, {
      method: "PUT",
      body: JSON.stringify(record),
    });
  }

  async list(authorKey: string): Promise<VaultBookMeta[]> {
    const response = await this.call(this.authorPath(authorKey));
    if (response.status === 404) return [];
    const data = (await response.json()) as { books?: unknown };
    if (!Array.isArray(data.books)) return [];
    return data.books.filter((item): item is VaultBookMeta => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Partial<VaultBookMeta>;
      return typeof candidate.bookId === "string" && typeof candidate.title === "string"
        && typeof candidate.updatedAt === "string" && typeof candidate.savedAt === "string"
        && typeof candidate.chapters === "number" && typeof candidate.words === "number";
    });
  }

  async remove(authorKey: string, bookId: string): Promise<boolean> {
    const response = await this.call(`${this.authorPath(authorKey)}/${encodeURIComponent(bookId)}`, { method: "DELETE" });
    return response.status !== 404;
  }
}

// ---------------------------------------------------------------------------
// Configuration. The Vault is ON only when a store is configured:
// VAULT_STORE_URL plus VAULT_STORE_TOKEN for production, or
// VAULT_FILE_PATH for local development. Nothing set means off, and the
// app says so plainly instead of pretending books are backed up.
// ---------------------------------------------------------------------------

export function vaultStoreFromEnv(env: NodeJS.ProcessEnv = process.env): VaultStore | null {
  const url = env.VAULT_STORE_URL?.trim();
  const token = env.VAULT_STORE_TOKEN?.trim();
  if (url && token) return new HttpVaultStore(url, token);
  const filePath = env.VAULT_FILE_PATH?.trim();
  if (filePath) return new FileVaultStore(filePath);
  return null;
}

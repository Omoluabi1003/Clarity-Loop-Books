// The Author's Vault service. Paul's settled design: the code is the
// account, and a signed-in author's books are backed up on a server, so
// a cleared browser or a new phone never wipes out their work.
//
// Identity comes only from the signed session cookie (lib/code-auth.ts).
// The author key is the normalized name the session was issued to, the
// same key the code store uses, so a session can only ever reach its
// own folder in the store. There is no author parameter anywhere in the
// API: isolation is enforced here, server side, by construction.
//
// When VAULT_ENCRYPTION_KEY is set, each book's full text is encrypted
// with AES-256-GCM under a key derived per author from that secret, so
// the storage host holds ciphertext, not manuscripts. Metadata (title,
// dates, counts) stays readable so the Vault panel can list books
// without opening them. Without the key the payload is stored as plain
// JSON and the status says encryption is off, honestly.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { normalizeAuthorName, type SessionPayload } from "./code-auth";
import { vaultStoreFromEnv, VaultStoreError, type VaultBookMeta, type VaultStore, type VaultStoredBook } from "./vault-store";
import type { Book } from "./types";

/** One book, serialized, may not exceed this. Covers included. */
export const MAX_BOOK_BYTES = 8 * 1024 * 1024;
/** One author may keep at most this many books in the Vault. */
export const MAX_BOOKS_PER_AUTHOR = 200;

export class VaultError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "VaultError";
    this.status = status;
  }
}

export function authorKeyForSession(session: SessionPayload): string {
  return normalizeAuthorName(session.name);
}

// ---------------------------------------------------------------------------
// Payload validation. A backup is the author's own book object coming
// back from their browser; the server checks the shape it is about to
// trust, caps the size, and answers with plain words when it is wrong.
// ---------------------------------------------------------------------------

const BOOK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function validateBookPayload(value: unknown): Book {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new VaultError("That was not a book. Nothing was backed up.");
  }
  const book = value as Partial<Book>;
  if (typeof book.id !== "string" || !BOOK_ID_PATTERN.test(book.id)) {
    throw new VaultError("That book has no usable id. Nothing was backed up.");
  }
  if (typeof book.title !== "string" || !book.title.trim()) {
    throw new VaultError("That book has no title. Nothing was backed up.");
  }
  if (typeof book.authorName !== "string") {
    throw new VaultError("That book has no author name. Nothing was backed up.");
  }
  if (!Array.isArray(book.chapters)) {
    throw new VaultError("That book has no chapters list. Nothing was backed up.");
  }
  if (typeof book.updatedAt !== "string" || !book.updatedAt) {
    throw new VaultError("That book has no saved date. Nothing was backed up.");
  }
  const serialized = JSON.stringify(book);
  if (new TextEncoder().encode(serialized).length > MAX_BOOK_BYTES) {
    throw new VaultError("That book is too large to back up. The limit is 8 MB including cover pictures.");
  }
  return book as Book;
}

function bookMeta(book: Book, savedAt: string): VaultBookMeta {
  const words = typeof book.actualWords === "number" && book.actualWords > 0
    ? book.actualWords
    : book.chapters.reduce((sum, chapter) => sum + (chapter.content ? chapter.content.trim().split(/\s+/).filter(Boolean).length : 0), 0);
  return { bookId: book.id, title: book.title, updatedAt: book.updatedAt, savedAt, chapters: book.chapters.length, words };
}

// ---------------------------------------------------------------------------
// Per-author encryption. The envelope is self-describing JSON; a payload
// that is not an envelope is read as plain JSON, so turning the key on
// later never strands older backups.
// ---------------------------------------------------------------------------

interface VaultEnvelope {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  data: string;
}

function deriveKey(secret: string, authorKey: string): Buffer {
  return scryptSync(secret, `clarity-loop-vault:${authorKey}`, 32);
}

export function encryptPayload(plain: string, secret: string, authorKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret, authorKey), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const envelope: VaultEnvelope = {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
  return JSON.stringify(envelope);
}

export function decryptPayload(payload: string, secret: string | null, authorKey: string): string {
  let envelope: VaultEnvelope | null = null;
  try {
    const parsed = JSON.parse(payload) as Partial<VaultEnvelope>;
    if (parsed && parsed.v === 1 && parsed.alg === "aes-256-gcm" && typeof parsed.iv === "string" && typeof parsed.tag === "string" && typeof parsed.data === "string") {
      envelope = parsed as VaultEnvelope;
    }
  } catch {
    envelope = null;
  }
  if (!envelope) return payload;
  if (!secret) throw new VaultError("This backup is encrypted and the Vault key is not set on the server, so it cannot be opened.", 500);
  try {
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret, authorKey), Buffer.from(envelope.iv, "base64"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new VaultError("This backup could not be opened. Its encryption check failed.", 500);
  }
}

// ---------------------------------------------------------------------------
// The service. Constructed with an explicit store so tests drive the
// real code paths; the app uses getVaultService() and the env store.
// ---------------------------------------------------------------------------

export interface VaultStatus {
  enabled: boolean;
  encrypted: boolean;
  count: number;
  lastBackupAt: string | null;
  books: VaultBookMeta[];
}

export interface VaultService {
  readonly enabled: boolean;
  readonly encrypted: boolean;
  status(session: SessionPayload): Promise<VaultStatus>;
  saveBook(session: SessionPayload, value: unknown): Promise<VaultBookMeta>;
  loadBook(session: SessionPayload, bookId: string): Promise<Book>;
  deleteBook(session: SessionPayload, bookId: string): Promise<boolean>;
}

export function createVaultService(store: VaultStore | null, options: { encryptionSecret?: string | null } = {}): VaultService {
  const secret = options.encryptionSecret?.trim() || null;
  const encrypted = Boolean(store && secret);

  async function guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof VaultError) throw error;
      if (error instanceof VaultStoreError) throw new VaultError(error.message, 502);
      throw new VaultError("The Vault could not complete that. Your book is still safe on this device.", 500);
    }
  }

  return {
    enabled: Boolean(store),
    encrypted,
    async status(session) {
      if (!store) return { enabled: false, encrypted: false, count: 0, lastBackupAt: null, books: [] };
      const books = await guard(() => store.list(authorKeyForSession(session)));
      return {
        enabled: true,
        encrypted,
        count: books.length,
        lastBackupAt: books.length ? books[0].savedAt : null,
        books,
      };
    },
    async saveBook(session, value) {
      if (!store) throw new VaultError("The Author's Vault is not switched on yet, so this book stays on this device only.", 503);
      const book = validateBookPayload(value);
      const authorKey = authorKeyForSession(session);
      const existing = await guard(() => store.list(authorKey));
      if (!existing.some((item) => item.bookId === book.id) && existing.length >= MAX_BOOKS_PER_AUTHOR) {
        throw new VaultError(`The Vault holds at most ${MAX_BOOKS_PER_AUTHOR} books per author. Nothing was backed up.`);
      }
      const savedAt = new Date().toISOString();
      const plain = JSON.stringify(book);
      const record: VaultStoredBook = {
        ...bookMeta(book, savedAt),
        payload: secret ? encryptPayload(plain, secret, authorKey) : plain,
      };
      await guard(() => store.put(authorKey, record));
      return bookMeta(book, savedAt);
    },
    async loadBook(session, bookId) {
      if (!store) throw new VaultError("The Author's Vault is not switched on yet.", 503);
      if (!BOOK_ID_PATTERN.test(bookId)) throw new VaultError("That book id is not usable.", 400);
      const authorKey = authorKeyForSession(session);
      const record = await guard(() => store.get(authorKey, bookId));
      if (!record) throw new VaultError("That book is not in your Vault.", 404);
      const plain = decryptPayload(record.payload, secret, authorKey);
      let parsed: unknown;
      try {
        parsed = JSON.parse(plain);
      } catch {
        throw new VaultError("That backup could not be read. The copy on this device is untouched.", 500);
      }
      return validateBookPayload(parsed);
    },
    async deleteBook(session, bookId) {
      if (!store) throw new VaultError("The Author's Vault is not switched on yet.", 503);
      if (!BOOK_ID_PATTERN.test(bookId)) throw new VaultError("That book id is not usable.", 400);
      return guard(() => store.remove(authorKeyForSession(session), bookId));
    },
  };
}

let cachedService: VaultService | null = null;

export function getVaultService(): VaultService {
  if (!cachedService) {
    cachedService = createVaultService(vaultStoreFromEnv(), { encryptionSecret: process.env.VAULT_ENCRYPTION_KEY });
  }
  return cachedService;
}

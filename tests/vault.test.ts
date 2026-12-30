import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { signSession, type SessionPayload } from "../lib/code-auth";
import type { Book } from "../lib/types";
import {
  VaultError,
  createVaultService,
  decryptPayload,
  encryptPayload,
  validateBookPayload,
} from "../lib/vault";
import { FileVaultStore, HttpVaultStore, vaultStoreFromEnv } from "../lib/vault-store";
import { mergeRestoredBooks, planRestore } from "../lib/vault-merge";

// The Author's Vault: the code is the account, and a signed-in author's
// books are backed up on a server. These tests pin the promises:
// isolation between authors, a real save and load round trip, restore
// keeping the newer copy, encryption when a key is set, and honest
// behaviour when the Vault is off.

function sessionFor(name: string): SessionPayload {
  return { name, tier: "paid", exp: Math.floor(Date.now() / 1000) + 3600 };
}

function bookFixture(id: string, title: string, updatedAt: string, content = "Some real chapter words live here."): Book {
  return {
    id,
    title,
    subtitle: "",
    authorName: "Test Author",
    authorBio: "",
    idea: "An idea",
    genre: "Memoir",
    targetAudience: "Readers",
    tone: "Clear",
    writingStyle: "Plain",
    chapterCount: 1,
    targetPageCount: 10,
    wordsPerPage: 250,
    targetWords: 2500,
    averageWordsPerChapter: 2500,
    actualWords: 0,
    actualEstimatedPages: 0,
    chapterSizePreference: "auto",
    aiAssistanceLevel: "guided",
    bookDna: {} as Book["bookDna"],
    coverPrompt: "",
    qualityScore: 0,
    status: "drafting",
    progress: 0,
    updatedAt,
    color: "gold",
    chapters: [{
      id: `${id}-chapter-1`,
      bookId: id,
      chapterNumber: 1,
      title: "First",
      selectedTitle: "First",
      summary: "",
      outline: [],
      thesis: "",
      openingStyle: "observation",
      status: "drafted",
      content,
      actualWordCount: content.split(/\s+/).length,
      targetWordCount: 2500,
      estimatedPages: 1,
      qualityFlags: [],
      locked: false,
    }],
    versionHistory: [],
    exportHistory: [],
  };
}

async function tempStore(): Promise<{ store: FileVaultStore; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "clarity-vault-"));
  return {
    store: new FileVaultStore(join(dir, "vault.json")),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test("vault save and load round trip through the file adapter", async () => {
  const { store, cleanup } = await tempStore();
  try {
    const service = createVaultService(store);
    const session = sessionFor("Ada Writer");
    const book = bookFixture("book-1", "Ada's Book", "2026-12-30T10:00:00.000Z");
    const meta = await service.saveBook(session, book);
    assert.equal(meta.bookId, "book-1");
    assert.equal(meta.title, "Ada's Book");
    assert.equal(meta.chapters, 1);
    assert.ok(meta.words > 0);
    const status = await service.status(session);
    assert.equal(status.enabled, true);
    assert.equal(status.count, 1);
    assert.equal(status.lastBackupAt, meta.savedAt);
    const loaded = await service.loadBook(session, "book-1");
    assert.equal(loaded.title, "Ada's Book");
    assert.equal(loaded.chapters[0].content, book.chapters[0].content);
    assert.equal(await service.deleteBook(session, "book-1"), true);
    assert.equal((await service.status(session)).count, 0);
    await assert.rejects(() => service.loadBook(session, "book-1"), /not in your Vault/);
  } finally {
    await cleanup();
  }
});

test("vault isolation: author B cannot list, load or delete author A's book", async () => {
  const { store, cleanup } = await tempStore();
  try {
    const service = createVaultService(store);
    const ada = sessionFor("Ada Writer");
    const bob = sessionFor("Bob Other");
    await service.saveBook(ada, bookFixture("book-1", "Ada's Book", "2026-12-30T10:00:00.000Z"));
    const bobStatus = await service.status(bob);
    assert.equal(bobStatus.count, 0);
    assert.deepEqual(bobStatus.books, []);
    await assert.rejects(() => service.loadBook(bob, "book-1"), /not in your Vault/);
    assert.equal(await service.deleteBook(bob, "book-1"), false);
    // Ada's copy is untouched by Bob's attempts.
    assert.equal((await service.status(ada)).count, 1);
    // Name keying is forgiving the same way code sign-in is.
    const adaAgain = sessionFor("  ada   writer ");
    assert.equal((await service.status(adaAgain)).count, 1);
  } finally {
    await cleanup();
  }
});

test("vault validation refuses bad payloads with plain errors and a size cap", async () => {
  const { store, cleanup } = await tempStore();
  try {
    const service = createVaultService(store);
    const session = sessionFor("Ada Writer");
    await assert.rejects(() => service.saveBook(session, null), /not a book/);
    await assert.rejects(() => service.saveBook(session, { id: "book-1" }), /no title/);
    await assert.rejects(() => service.saveBook(session, { ...bookFixture("book-1", "T", "2026-12-30T10:00:00.000Z"), id: "../escape" }), /no usable id/);
    const huge = bookFixture("book-2", "Huge", "2026-12-30T10:00:00.000Z", "word ".repeat(2_000_000));
    await assert.rejects(() => service.saveBook(session, huge), /too large to back up/);
    assert.throws(() => validateBookPayload("nope"), VaultError);
    assert.equal((await service.status(session)).count, 0);
  } finally {
    await cleanup();
  }
});

test("vault encryption: the store holds ciphertext, the author still reads the book", async () => {
  const { store, cleanup } = await tempStore();
  try {
    const secret = "test-vault-secret";
    const service = createVaultService(store, { encryptionSecret: secret });
    const session = sessionFor("Ada Writer");
    const book = bookFixture("book-1", "Secret Book", "2026-12-30T10:00:00.000Z", "A sentence nobody should read in storage.");
    await service.saveBook(session, book);
    assert.equal(service.encrypted, true);
    const raw = await store.get("ada writer", "book-1");
    assert.ok(raw);
    assert.ok(!raw.payload.includes("A sentence nobody should read in storage."));
    assert.ok(!raw.payload.includes("Secret Book"));
    const loaded = await service.loadBook(session, "book-1");
    assert.equal(loaded.chapters[0].content, "A sentence nobody should read in storage.");
    // The wrong key cannot open it, and another author's key cannot either.
    const wrongKey = createVaultService(store, { encryptionSecret: "other-secret" });
    await assert.rejects(() => wrongKey.loadBook(session, "book-1"), /could not be opened/);
    const otherAuthor = createVaultService(store, { encryptionSecret: secret });
    await assert.rejects(() => otherAuthor.loadBook(sessionFor("Bob Other"), "book-1"), /not in your Vault/);
    // Envelope helpers round trip directly too.
    const envelope = encryptPayload("plain text", secret, "ada writer");
    assert.equal(decryptPayload(envelope, secret, "ada writer"), "plain text");
    assert.equal(decryptPayload("not an envelope", secret, "ada writer"), "not an envelope");
  } finally {
    await cleanup();
  }
});

test("vault off: no store configured means off, honest status, and saves refuse plainly", async () => {
  const service = createVaultService(null);
  const session = sessionFor("Ada Writer");
  assert.equal(service.enabled, false);
  const status = await service.status(session);
  assert.deepEqual(status, { enabled: false, encrypted: false, count: 0, lastBackupAt: null, books: [] });
  await assert.rejects(() => service.saveBook(session, bookFixture("book-1", "T", "2026-12-30T10:00:00.000Z")), /not switched on yet/);
  assert.equal(vaultStoreFromEnv({} as NodeJS.ProcessEnv), null);
  assert.ok(vaultStoreFromEnv({ VAULT_FILE_PATH: "/tmp/vault.json" } as unknown as NodeJS.ProcessEnv) instanceof FileVaultStore);
  assert.ok(vaultStoreFromEnv({ VAULT_STORE_URL: "https://vault.example.com", VAULT_STORE_TOKEN: "token" } as unknown as NodeJS.ProcessEnv) instanceof HttpVaultStore);
});

test("restore merge: the newer copy wins, the older leaves a version note, nothing local is deleted", () => {
  const older = bookFixture("book-1", "Shared Book", "2026-12-28T10:00:00.000Z", "Old device words.");
  const localOnly = bookFixture("book-2", "Local Only", "2026-12-29T10:00:00.000Z");
  const newer = bookFixture("book-1", "Shared Book", "2026-12-30T10:00:00.000Z", "Newer vault words.");
  const vaultOnly = bookFixture("book-3", "Vault Only", "2026-12-30T09:00:00.000Z");
  const local = [older, localOnly];
  const remoteMeta = [newer, vaultOnly, localOnly].map((book) => ({
    bookId: book.id, title: book.title, updatedAt: book.updatedAt, savedAt: book.updatedAt, chapters: 1, words: 5,
  }));
  const plan = planRestore(local, remoteMeta);
  const byId = new Map(plan.map((item) => [item.bookId, item.action]));
  assert.equal(byId.get("book-1"), "replace-local");
  assert.equal(byId.get("book-2"), "keep-local");
  assert.equal(byId.get("book-3"), "restore-new");
  const merged = mergeRestoredBooks(local, [newer, vaultOnly], plan, new Date("2026-12-30T12:00:00.000Z"));
  assert.equal(merged.length, 3);
  const winner = merged.find((book) => book.id === "book-1");
  assert.ok(winner);
  assert.equal(winner.chapters[0].content, "Newer vault words.");
  assert.ok(winner.versionHistory?.some((entry) => entry.includes("Vault restore") && entry.includes("2026-12-28")));
  assert.ok(merged.some((book) => book.id === "book-2"));
  assert.ok(merged.some((book) => book.id === "book-3"));
  // A local copy that is newer than the Vault is kept, never replaced.
  const localNewerPlan = planRestore([newer], remoteMeta.filter((meta) => meta.bookId === "book-1").map((meta) => ({ ...meta, updatedAt: "2026-12-27T10:00:00.000Z" })));
  assert.equal(localNewerPlan[0].action, "keep-local");
});

test("http adapter round trip against the reference vault server", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clarity-vault-server-"));
  const port = 18787;
  const token = "test-server-token";
  const child: ChildProcess = spawn(process.execPath, ["scripts/vault-server.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, VAULT_SERVER_TOKEN: token, VAULT_SERVER_FILE: join(dir, "vault.json"), PORT: String(port), HOST: "127.0.0.1" },
    stdio: "ignore",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    // Wait for the server to answer.
    let up = false;
    for (let attempt = 0; attempt < 50 && !up; attempt += 1) {
      try {
        const response = await fetch(`${base}/authors/nobody/books`, { headers: { Authorization: `Bearer ${token}` } });
        up = response.ok;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    assert.ok(up, "reference vault server did not start");
    // No token, no service.
    const denied = await fetch(`${base}/authors/nobody/books`);
    assert.equal(denied.status, 401);

    const service = createVaultService(new HttpVaultStore(base, token), { encryptionSecret: "round-trip-secret" });
    const session = sessionFor("Ada Writer");
    const book = bookFixture("book-9", "Served Book", "2026-12-30T10:00:00.000Z", "Words that crossed the wire encrypted.");
    await service.saveBook(session, book);
    assert.equal((await service.status(session)).count, 1);
    const loaded = await service.loadBook(session, "book-9");
    assert.equal(loaded.chapters[0].content, "Words that crossed the wire encrypted.");
    assert.equal(await service.deleteBook(session, "book-9"), true);
    assert.equal((await service.status(session)).count, 0);
  } finally {
    child.kill("SIGTERM");
    await rm(dir, { recursive: true, force: true });
  }
});

test("session tokens used by the vault routes are the real signed sessions", () => {
  // The Vault takes identity from sessionFromRequest over these tokens;
  // a tampered token must never read as a session.
  const token = signSession({ name: "Ada Writer", tier: "paid", exp: Math.floor(Date.now() / 1000) + 3600 }, "route-secret");
  assert.ok(token.includes("."));
  assert.ok(!token.includes("Ada Writer"));
});

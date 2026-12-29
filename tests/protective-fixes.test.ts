import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextResponse } from "next/server";
import {
  BACKUP_STORAGE_KEY,
  FAILED_SAVE_KEY,
  STORAGE_KEY,
  loadStudioState,
  parseStudioState,
  restoreBackupState,
  saveStudioState,
  serializeStudioState,
  type StudioStorageLike,
} from "../lib/persistence";
import { rateLimited, readJsonCapped } from "../lib/request-guard";
import { POST as blueprintPOST } from "../app/api/blueprint/route";
import { POST as chapterPOST } from "../app/api/chapter/route";
import type { Book } from "../lib/types";

class FakeStorage implements StudioStorageLike {
  map = new Map<string, string>();
  failKeys = new Set<string>();
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (this.failKeys.has(key)) { const error = new Error("quota exceeded"); error.name = "QuotaExceededError"; throw error; }
    this.map.set(key, value);
  }
  removeItem(key: string): void { this.map.delete(key); }
}

const book = { id: "book-1", title: "A Real Book" } as Book;

test("corrupt save is preserved byte for byte and never overwritten by the load", () => {
  const storage = new FakeStorage();
  const corrupt = "{ this is not json, and it is someone's whole library";
  storage.map.set(STORAGE_KEY, corrupt);
  const result = loadStudioState(storage);
  assert.equal(result.status, "failed");
  assert.equal(storage.map.get(FAILED_SAVE_KEY), corrupt);
  assert.equal(storage.map.get(STORAGE_KEY), corrupt);
});

test("a save from a newer schema version is preserved, not downgraded or wiped", () => {
  const storage = new FakeStorage();
  const future = JSON.stringify({ schemaVersion: 99, books: [book], feedback: [], savedAt: new Date().toISOString() });
  storage.map.set(STORAGE_KEY, future);
  const result = loadStudioState(storage);
  assert.equal(result.status, "failed");
  assert.equal(storage.map.get(FAILED_SAVE_KEY), future);
  assert.equal(storage.map.get(STORAGE_KEY), future);
});

test("empty storage loads as empty, and a good save loads back", () => {
  const storage = new FakeStorage();
  assert.equal(loadStudioState(storage).status, "empty");
  const saved = saveStudioState(storage, [book], []);
  assert.equal(saved.ok, true);
  const loaded = loadStudioState(storage);
  assert.equal(loaded.status, "loaded");
  if (loaded.status === "loaded") assert.equal(loaded.books[0].title, "A Real Book");
});

test("every successful save rotates a backup of the last good save, and restore round-trips", () => {
  const storage = new FakeStorage();
  saveStudioState(storage, [book], []);
  assert.equal(storage.map.get(BACKUP_STORAGE_KEY), serializeStudioState([book], []));
  // The main save gets corrupted after the good save landed.
  storage.map.set(STORAGE_KEY, "corrupted{{{");
  const failed = loadStudioState(storage);
  assert.equal(failed.status, "failed");
  if (failed.status === "failed") assert.equal(failed.hasBackup, true);
  const restored = restoreBackupState(storage);
  assert.ok(restored);
  assert.equal(restored.books[0].id, "book-1");
  // Restore also repairs the main slot: it parses cleanly again.
  assert.equal(parseStudioState(storage.map.get(STORAGE_KEY)!).books[0].id, "book-1");
});

test("quota failure on save is reported, never thrown, and in-memory data is untouched", () => {
  const storage = new FakeStorage();
  storage.failKeys.add(STORAGE_KEY);
  const result = saveStudioState(storage, [book], []);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "quota");
  assert.equal(storage.map.has(STORAGE_KEY), false);
});

test("rate limiter allows the limit then answers 429", () => {
  const scope = `unit-${Date.now()}`;
  const make = () => new Request("http://localhost/api/x", { method: "POST", headers: { "x-forwarded-for": "203.0.113.7" } });
  for (let i = 0; i < 3; i += 1) assert.equal(rateLimited(make(), scope, 3), null);
  const blocked = rateLimited(make(), scope, 3);
  assert.ok(blocked instanceof NextResponse);
  assert.equal(blocked.status, 429);
});

test("readJsonCapped enforces the cap with 413 and bad JSON with 400", async () => {
  const big = JSON.stringify({ data: "x".repeat(5000) });
  const byHeader = await readJsonCapped(new Request("http://localhost", { method: "POST", headers: { "content-length": String(big.length) }, body: big }), 1000);
  assert.ok(byHeader instanceof NextResponse);
  assert.equal(byHeader.status, 413);
  const byBody = await readJsonCapped(new Request("http://localhost", { method: "POST", body: big }), 1000);
  assert.ok(byBody instanceof NextResponse);
  assert.equal(byBody.status, 413);
  const bad = await readJsonCapped(new Request("http://localhost", { method: "POST", body: "{nope" }), 1000);
  assert.ok(bad instanceof NextResponse);
  assert.equal(bad.status, 400);
  const good = await readJsonCapped<{ ok: boolean }>(new Request("http://localhost", { method: "POST", body: JSON.stringify({ ok: true }) }), 1000);
  assert.deepEqual(good, { ok: true });
});

test("blueprint route: a normal request passes the guard, an oversized one gets 413", async () => {
  const form = { title: "T", authorName: "A", idea: "An idea with enough substance to plan a book around.", targetAudience: "Readers" };
  const ok = await blueprintPOST(new Request("http://localhost/api/blueprint", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.9" }, body: JSON.stringify(form) }));
  assert.equal(ok.status, 200);
  const big = await blueprintPOST(new Request("http://localhost/api/blueprint", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.9", "content-length": "300000" }, body: "{}" }));
  assert.equal(big.status, 413);
});

test("chapter route: repeated calls past the limit get 429", async () => {
  let lastStatus = 0;
  for (let i = 0; i < 31; i += 1) {
    const response = await chapterPOST(new Request("http://localhost/api/chapter", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.23" }, body: "{}" }));
    lastStatus = response.status;
  }
  assert.equal(lastStatus, 429);
});

test("updateBook no longer recalculates or saves inside a React state updater", () => {
  const source = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
  const start = source.indexOf("const updateBook");
  assert.ok(start >= 0);
  const body = source.slice(start, source.indexOf(";", source.indexOf("};", start)) + 2);
  assert.doesNotMatch(body, /setBooks\(\(current\)/);
  assert.doesNotMatch(body, /localStorage\.setItem/);
  assert.match(body, /recalculateBook/);
  assert.match(body, /booksRef\.current\.map/);
  assert.match(body, /setBooks\(updated\)/);
});

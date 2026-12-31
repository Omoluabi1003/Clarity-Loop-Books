import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { freeBookLimitReached, isSampleBook, mostRecentOwnBook, ownVisibleBooks } from "../lib/persistence";
import { refreshStudioSample } from "../lib/sample-refresh";
import { sampleBooks } from "../lib/templates";
import type { Book } from "../lib/types";

/* The front door (audit B1, B2, L1): the shipped sample book is an
   example on the shelf. It must never use up a new visitor's one free
   book, never lead Continue Writing or the greeting, and never be
   counted in the visitor's own numbers. These tests pin the data and
   the rules the workspace and the studio guard now share. */

function ownBook(overrides: Partial<Book> = {}): Book {
  return {
    ...structuredClone(sampleBooks[0]),
    id: "my-own-book",
    title: "My Own Book",
    authorName: "A New Author",
    isSample: false,
    updatedAt: "2026-12-01T00:00:00.000Z",
    deletedAt: null,
    archivedAt: null,
    ...overrides,
  };
}

test("the shipped sample carries the sample marker and a real timestamp", () => {
  const sample = sampleBooks[0];
  assert.equal(sample.isSample, true);
  assert.equal(isSampleBook(sample), true);
  assert.ok(!Number.isNaN(Date.parse(sample.updatedAt)), `sample updatedAt is not a date: ${sample.updatedAt}`);
});

test("an author's own book is not a sample", () => {
  assert.equal(isSampleBook(ownBook()), false);
  assert.equal(isSampleBook(ownBook({ isSample: undefined })), false);
});

test("free limit: the sample alone never blocks a first book", () => {
  const library = [structuredClone(sampleBooks[0])];
  assert.equal(freeBookLimitReached(library, false), false);
});

test("free limit: one book of their own is allowed, a second is blocked", () => {
  const sample = structuredClone(sampleBooks[0]);
  const mine = ownBook();
  assert.equal(freeBookLimitReached([sample], false), false, "sample present, no own book yet");
  assert.equal(freeBookLimitReached([sample, mine], false), true, "one own book already started");
  assert.equal(freeBookLimitReached([mine], false), true, "the limit is about the author's own book, sample or not");
});

test("free limit: a paid studio and a deleted own book never block", () => {
  const mine = ownBook();
  assert.equal(freeBookLimitReached([mine], true), false);
  const deleted = ownBook({ deletedAt: "2026-12-02T00:00:00.000Z", status: "deleted" });
  assert.equal(freeBookLimitReached([structuredClone(sampleBooks[0]), deleted], false), false);
});

test("recency: Continue Writing follows the author's own book, never the sample", () => {
  const sample = structuredClone(sampleBooks[0]);
  sample.updatedAt = "2999-01-01T00:00:00.000Z"; // even a far future stamp must not let the sample lead
  const mine = ownBook();
  assert.equal(mostRecentOwnBook([sample, mine])?.id, mine.id);
  assert.equal(mostRecentOwnBook([mine, sample])?.id, mine.id);
});

test("recency: with no book of their own there is nothing to continue", () => {
  assert.equal(mostRecentOwnBook([structuredClone(sampleBooks[0])]), undefined);
  assert.equal(mostRecentOwnBook([]), undefined);
});

test("recency: the newest own book wins among the author's own books", () => {
  const older = ownBook({ id: "older-book", updatedAt: "2026-11-01T00:00:00.000Z" });
  const newer = ownBook({ id: "newer-book", updatedAt: "2026-12-20T00:00:00.000Z" });
  assert.equal(mostRecentOwnBook([older, newer])?.id, "newer-book");
  assert.equal(mostRecentOwnBook([newer, older])?.id, "newer-book");
});

test("own numbers: the sample is excluded from the author's own visible books", () => {
  const sample = structuredClone(sampleBooks[0]);
  const mine = ownBook();
  const own = ownVisibleBooks([sample, mine]);
  assert.deepEqual(own.map((book) => book.id), [mine.id]);
});

test("shelf label: the book card marks a sample book as a sample", () => {
  const source = readFileSync(new URL("../components/BookCard.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("book.isSample"), "BookCard does not read the sample marker");
  assert.ok(source.includes(">Sample<"), "BookCard does not render the Sample label");
});

test("studio guard: the new book guard uses the shared free limit rule", () => {
  const source = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("freeBookLimitReached(books, paidStudio)"), "BookStudio does not use the shared free limit rule");
});

test("refresh: a pre-marker current sample gains the marker and a real timestamp, once", () => {
  const stored = structuredClone(sampleBooks[0]);
  delete stored.isSample;
  stored.updatedAt = "Updated recently";
  const library = [stored];
  const refreshed = refreshStudioSample(library);
  assert.notEqual(refreshed, library);
  assert.equal(refreshed[0].isSample, true);
  assert.ok(!Number.isNaN(Date.parse(refreshed[0].updatedAt)), "the stamped timestamp must be a real date");
  // The writing is the seed's own and is not touched by the stamping.
  assert.equal(refreshed[0].title, sampleBooks[0].title);
  assert.deepEqual(refreshed[0].chapters, sampleBooks[0].chapters);
  // Once stamped, later loads return the same array: no churn.
  assert.equal(refreshStudioSample(refreshed), refreshed);
});

test("refresh: a stamped sample with the author's own newer timestamp keeps it", () => {
  const stored = structuredClone(sampleBooks[0]);
  delete stored.isSample;
  stored.updatedAt = "2026-12-29T10:00:00.000Z";
  const refreshed = refreshStudioSample([stored]);
  assert.equal(refreshed[0].isSample, true);
  assert.equal(refreshed[0].updatedAt, "2026-12-29T10:00:00.000Z");
});

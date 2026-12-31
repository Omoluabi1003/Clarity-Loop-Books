import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  bookForTranslationRequest,
  buildTranslatedBookCopy,
  countBookWords,
  splitStoredTranslations,
  storedTranslationIsCurrent,
  translationSourceHash,
  type StoredChapterTranslation,
} from "../lib/book-content-translation";
import type { Book, Chapter } from "../lib/types";

// Regression tests for the three Translation Studio faults found after
// PR #96 shipped: the code switching lockout, the uploaded cover that
// broke every chapter request, and the stale translation kept after
// an edit. Each test fails on the shipped behavior and passes on the
// fix.

function chapterFixture(id: string, chapterNumber: number, content: string, title = `Chapter ${chapterNumber}`): Chapter {
  return {
    id, chapterNumber, title, selectedTitle: title, summary: `Summary of ${chapterNumber}`, outline: [], openingStyle: "observation",
    content, targetWordCount: 100, actualWordCount: 0, estimatedPages: 1, qualityFlags: [], status: "drafted", locked: false,
  } as Chapter;
}

function bookFixture(id: string, chapters: Chapter[], extra: Partial<Book> = {}): Book {
  return {
    id, title: "The Lighthouse Log", subtitle: "A keeper's year", authorName: "Test Author", authorBio: "A writer of the coast.",
    language: "en", wordsPerPage: 275, chapters, ...extra,
  } as unknown as Book;
}

const panelSource = () => readFile(new URL("../components/TranslationStudio.tsx", import.meta.url), "utf8");

// ---------------------------------------------------------------------------
// Fault 1: once one code was active, the code entry form disappeared,
// so a second book or a second language had no way to enter its code.
// ---------------------------------------------------------------------------

test("fault 1: a code entry stays available while a code is active, so codes can be switched", async () => {
  const panel = await panelSource();
  assert.match(panel, /Have a different translation code\?/, "the studio offers a second code entry beside the active code");
  assert.match(panel, /translation-code-switch-input/, "the switch entry is its own field, rendered when an unlock is active");
  assert.match(panel, /Switch to this code/, "the switch action is named plainly");
  assert.match(panel, /stays bound to the book and language it was bought for/, "the active code and its binding stay visible and honest");
  const submitButtons = panel.match(/void submitCode\(\)/g) ?? [];
  assert.ok(submitButtons.length >= 3, "both the first entry and the switch entry submit a code (Enter key and button on each)");
  assert.match(panel, /if \(!hadUnlock\) setUnlock\(null\)/, "a failed switch attempt keeps the code that already works active");
});

// ---------------------------------------------------------------------------
// Fault 2: every chapter request carried the whole book, cover artwork
// included, and a cover over about 1.5 MB busted the 2 MB request cap.
// ---------------------------------------------------------------------------

test("fault 2: chapter requests leave the cover artwork behind, and the shelf copy keeps it", async () => {
  const chapter = chapterFixture("cov1", 1, "Mara kept the lighthouse log in a steady hand.");
  const heavyCover = `data:image/jpeg;base64,${"A".repeat(1_600_000)}`;
  const book = bookFixture("cover-book", [chapter], { coverImageUrl: heavyCover, coverArtUrl: heavyCover } as Partial<Book>);

  const fullPayload = JSON.stringify({ book, chapter, targetLanguage: "fr" });
  assert.ok(fullPayload.length > 2_000_000, "the shipped payload really does bust the chapter route's 2 MB cap");

  const slim = bookForTranslationRequest(book);
  assert.equal(slim.coverImageUrl, undefined, "the composed cover does not travel with a chapter request");
  assert.equal(slim.coverArtUrl, undefined, "the raw cover artwork does not travel either");
  const slimPayload = JSON.stringify({ book: slim, chapter, targetLanguage: "fr" });
  assert.ok(slimPayload.length < 2_000_000, "the fixed payload fits the cap");
  assert.equal(countBookWords(slim), countBookWords(book), "the server still counts the same words from the slim book");
  assert.equal(book.coverImageUrl, heavyCover, "the author's own book object keeps its cover untouched");

  const copy = buildTranslatedBookCopy(book, "fr", {
    chapters: { cov1: { title: "Chapitre un", summary: "Résumé", content: "FR>> Mara kept the lighthouse log." } },
  }, "cover-copy-1", "2026-12-30T00:00:00.000Z");
  assert.equal(copy.coverImageUrl, heavyCover, "the translated shelf copy is still built from the full book, cover included");

  const panel = await panelSource();
  assert.match(panel, /bookForTranslationRequest\(book\)/, "the studio sends the slim book on chapter requests");
  assert.ok(!panel.includes("JSON.stringify({ book, chapter, targetLanguage })"), "the whole book no longer goes on the wire");
});

// ---------------------------------------------------------------------------
// Fault 3: a chapter edited after it was translated kept its old
// translation on resume, so the finished book mixed old and new words.
// ---------------------------------------------------------------------------

test("fault 3: an edited chapter's kept translation is stale and is redone, an untouched one is kept", async () => {
  const original = chapterFixture("e1", 1, "The harbour froze early that year.");
  const untouched = chapterFixture("e2", 2, "Tomas repaired nets and argued about rope.");
  const keptFor = (chapter: Chapter): StoredChapterTranslation => ({
    title: `FR>> ${chapter.title}`,
    summary: `FR>> ${chapter.summary}`,
    content: `FR>> ${chapter.content}`,
    sourceHash: translationSourceHash(chapter),
  });
  const stored: Record<string, StoredChapterTranslation> = { e1: keptFor(original), e2: keptFor(untouched) };
  assert.equal(storedTranslationIsCurrent(stored.e1, original), true, "an unedited chapter's translation is current");

  const edited: Chapter = { ...original, content: "The harbour froze early that year, and the boats stayed in." };
  assert.equal(storedTranslationIsCurrent(stored.e1, edited), false, "editing the chapter makes its kept translation stale");

  const book = bookFixture("edit-book", [edited, untouched]);
  const { current, stale } = splitStoredTranslations(book, stored);
  assert.deepEqual(Object.keys(current), ["e2"], "only the untouched chapter is carried into the finished book");
  assert.deepEqual(stale.map((chapter) => chapter.id), ["e1"], "the edited chapter is named for retranslation");

  const legacy: StoredChapterTranslation = { title: "FR>> Chapter 1", summary: "FR>> Summary", content: "FR>> Old words." };
  assert.equal(storedTranslationIsCurrent(legacy, original), false, "a translation kept before fingerprints existed is stale too, never silently trusted");

  const panel = await panelSource();
  assert.match(panel, /storedTranslationIsCurrent\(kept, chapter\)/, "resume skips only translations that are still current");
  assert.match(panel, /sourceHash: translationSourceHash\(chapter\)/, "each finished chapter is kept with the fingerprint of the words it came from");
  assert.match(panel, /changed after being translated/, "the author is told in plain words which chapters were redone and why");
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  audioStorageKey,
  createMemoryAudioDriver,
  deleteSavedChapterAudio,
  formatAudioSize,
  listSavedChapterAudio,
  saveChapterAudio,
  totalSavedAudioSize,
  type AudioStoreDriver,
} from "../lib/audiobook-storage";

function wavBlob(text: string): Blob {
  return new Blob([text], { type: "audio/wav" });
}

function input(bookId: string, chapterId: string, chapterNumber: number, body = "fake wav bytes") {
  return {
    bookId,
    chapterId,
    chapterNumber,
    chapterTitle: `Chapter ${chapterNumber}`,
    filename: `book-chapter-${chapterNumber}.wav`,
    voiceLabel: "Warm Female",
    blob: wavBlob(body),
  };
}

test("a saved chapter is listed back for its own book, with its audio", async () => {
  const driver = createMemoryAudioDriver();
  const saved = await saveChapterAudio(input("book-a", "ch-1", 1, "hello audio"), driver);
  assert.ok(saved);
  assert.equal(saved.bookId, "book-a");
  assert.equal(saved.chapterId, "ch-1");
  assert.equal(saved.size, "hello audio".length);
  const rows = await listSavedChapterAudio("book-a", driver);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, audioStorageKey("book-a", "ch-1"));
  assert.equal(await rows[0].blob.text(), "hello audio");
});

test("saved audio belongs to its book only and never lists for another", async () => {
  const driver = createMemoryAudioDriver();
  await saveChapterAudio(input("book-a", "ch-1", 1), driver);
  await saveChapterAudio(input("book-b", "ch-1", 1), driver);
  const forA = await listSavedChapterAudio("book-a", driver);
  const forB = await listSavedChapterAudio("book-b", driver);
  assert.equal(forA.length, 1);
  assert.equal(forB.length, 1);
  assert.equal(forA[0].bookId, "book-a");
  assert.equal(forB[0].bookId, "book-b");
  assert.deepEqual(await listSavedChapterAudio("book-c", driver), []);
});

test("chapters list in chapter order, and narrating again replaces the old copy", async () => {
  const driver = createMemoryAudioDriver();
  await saveChapterAudio(input("book-a", "ch-2", 2, "second"), driver);
  await saveChapterAudio(input("book-a", "ch-1", 1, "first"), driver);
  await saveChapterAudio(input("book-a", "ch-1", 1, "first, narrated again"), driver);
  const rows = await listSavedChapterAudio("book-a", driver);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.chapterNumber), [1, 2]);
  assert.equal(await rows[0].blob.text(), "first, narrated again");
});

test("delete removes only the named chapter of the named book", async () => {
  const driver = createMemoryAudioDriver();
  await saveChapterAudio(input("book-a", "ch-1", 1), driver);
  await saveChapterAudio(input("book-a", "ch-2", 2), driver);
  await saveChapterAudio(input("book-b", "ch-1", 1), driver);
  assert.equal(await deleteSavedChapterAudio("book-b", "ch-2", driver), false, "a chapter that belongs to another book is not deleted");
  assert.equal((await listSavedChapterAudio("book-a", driver)).length, 2);
  assert.equal(await deleteSavedChapterAudio("book-a", "ch-1", driver), true);
  const remaining = await listSavedChapterAudio("book-a", driver);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].chapterId, "ch-2");
  assert.equal((await listSavedChapterAudio("book-b", driver)).length, 1, "the other book keeps its audio");
  assert.equal(await deleteSavedChapterAudio("book-a", "ch-1", driver), false, "deleting twice reports nothing removed");
});

test("total size and size labels are honest arithmetic", async () => {
  const driver = createMemoryAudioDriver();
  await saveChapterAudio(input("book-a", "ch-1", 1, "12345"), driver);
  await saveChapterAudio(input("book-a", "ch-2", 2, "1234567"), driver);
  const rows = await listSavedChapterAudio("book-a", driver);
  assert.equal(totalSavedAudioSize(rows), 12);
  assert.equal(formatAudioSize(0), "0 KB");
  assert.equal(formatAudioSize(512), "512 B");
  assert.equal(formatAudioSize(2048), "2 KB");
  assert.equal(formatAudioSize(1_500_000), "1.4 MB");
});

test("a broken store never throws: saves report null and lists come back empty", async () => {
  const broken: AudioStoreDriver = {
    async put() { throw new Error("quota"); },
    async getAllForBook() { throw new Error("broken"); },
    async remove() { throw new Error("broken"); },
  };
  assert.equal(await saveChapterAudio(input("book-a", "ch-1", 1), broken), null);
  assert.deepEqual(await listSavedChapterAudio("book-a", broken), []);
  assert.equal(await deleteSavedChapterAudio("book-a", "ch-1", broken), false);
});

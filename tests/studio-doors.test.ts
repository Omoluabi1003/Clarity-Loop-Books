import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/* M5: Cover Studio and Audiobook Studio have doors of their own in the
   open book's navigation, and the Export Center keeps its copies.
   M6: the Audiobook Studio keeps finished chapters on the device. */

const chapterStudio = readFileSync(new URL("../components/ChapterStudio.tsx", import.meta.url), "utf8");
const blueprintView = readFileSync(new URL("../components/BlueprintView.tsx", import.meta.url), "utf8");
const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
const exportCenter = readFileSync(new URL("../components/ExportCenter.tsx", import.meta.url), "utf8");
const doorModal = readFileSync(new URL("../components/StudioDoorModal.tsx", import.meta.url), "utf8");
const audiobookStudio = readFileSync(new URL("../components/AudiobookStudio.tsx", import.meta.url), "utf8");

test("the Chapter Studio top bar names both studios as one-tap doors", () => {
  assert.match(chapterStudio, /onClick=\{onOpenCover\}[^>]*>\s*<ImageIcon[^>]*\/> Cover Studio/);
  assert.match(chapterStudio, /onClick=\{onOpenAudiobook\}[^>]*>\s*<Headphones[^>]*\/> Audiobook Studio/);
  assert.match(chapterStudio, /onOpenCover: \(\) => void/);
  assert.match(chapterStudio, /onOpenAudiobook: \(\) => void/);
});

test("the Blueprint header names both studios too", () => {
  assert.match(blueprintView, /onClick=\{onOpenCover\}[^>]*>\s*<ImageIcon[^>]*\/> Cover Studio/);
  assert.match(blueprintView, /onClick=\{onOpenAudiobook\}[^>]*>\s*<Headphones[^>]*\/> Audiobook Studio/);
});

test("the doors open a modal that hosts the one studio, from both book views", () => {
  assert.match(bookStudio, /studioDoor === "cover"|door=\{studioDoor\}/);
  assert.match(bookStudio, /setStudioDoor\("cover"\)/);
  assert.match(bookStudio, /setStudioDoor\("audiobook"\)/);
  assert.match(bookStudio, /setStudioDoor\("translation"\)/);
  assert.match(doorModal, /<CoverStudio book=\{book\} onUpdateBook=\{onUpdateBook\} \/>/);
  assert.match(doorModal, /<AudiobookStudio book=\{book\} \/>/);
  assert.match(doorModal, /<TranslationStudio book=\{book\} onAddBook=\{onAddBook\} \/>/);
  assert.match(doorModal, /aria-label=\{label\}/);
  assert.match(doorModal, /"Translation Studio"/);
});

test("the Chapter Studio top bar and the Blueprint header name the Translation Studio door too", () => {
  assert.match(chapterStudio, /onClick=\{onOpenTranslation\}[^>]*>\s*<Languages[^>]*\/> Translation Studio/);
  assert.match(chapterStudio, /onOpenTranslation: \(\) => void/);
  assert.match(blueprintView, /onClick=\{onOpenTranslation\}[^>]*>\s*<Languages[^>]*\/> Translation Studio/);
});

test("the Export Center still hosts both studios, as before", () => {
  assert.match(exportCenter, /<CoverStudio book=\{book\} onUpdateBook=\{onUpdateBook\} \/>/);
  assert.match(exportCenter, /<AudiobookStudio book=\{book\} \/>/);
});

test("the Audiobook Studio keeps finished chapters in the device store", () => {
  assert.match(audiobookStudio, /from "@\/lib\/audiobook-storage"/);
  assert.match(audiobookStudio, /saveChapterAudio\(/);
  assert.match(audiobookStudio, /listSavedChapterAudio\(book\.id\)/);
  assert.match(audiobookStudio, /deleteSavedChapterAudio\(book\.id, chapterId\)/);
  assert.match(audiobookStudio, /Delete saved audio/);
  assert.match(audiobookStudio, /saved on this device, like your books/);
  assert.match(audiobookStudio, /until the Vault exists/);
  assert.ok(!audiobookStudio.includes("—") && !audiobookStudio.includes("–"), "panel copy carries no em or en dashes");
});

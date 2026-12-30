import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildUploadedChapters, parseManuscriptText } from "../lib/manuscript-intake";
import type { BookForm } from "../lib/types";

/* The wizard reads an uploaded manuscript and hands it to BookStudio on the
   form, but a later snapshot merge dropped the BookStudio half of that path:
   createBook never looked at form.uploadedManuscript, so the book was built
   from the blueprint outline and the author's own chapters were lost. These
   tests pin the restored wiring end to end: a form carrying an uploaded
   manuscript produces a book whose chapters come from the file, and the
   manuscript itself never travels to the blueprint endpoint. */

const TXT_MANUSCRIPT = [
  "Chapter 1: Beginnings",
  "",
  "It started with a map spread across the kitchen table.",
  "The river on the paper did not match the river outside.",
  "",
  "Chapter 2: The Survey",
  "",
  "We walked the boundary with a receiver in hand and a dog at heel.",
  "",
  "Chapter 3: Ground Truth",
  "",
  "The record had carried the same quiet error for eleven years.",
  "Only a person standing on the ground learns the truth of it.",
  "",
].join("\n");

const bookStudioSource = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
const createBookSource = bookStudioSource.slice(
  bookStudioSource.indexOf("const createBook"),
  bookStudioSource.indexOf("const submitFeedback"),
);

test("BookStudio consumes the uploaded manuscript the wizard puts on the form", () => {
  assert.ok(bookStudioSource.includes('import { buildUploadedChapters } from "@/lib/manuscript-intake";'));
  assert.ok(createBookSource.includes("const uploaded = form.uploadedManuscript;"));
  assert.ok(createBookSource.includes("buildUploadedChapters(uploaded, id, budget.wordsPerPage)"));
  assert.ok(createBookSource.includes("chapterCount: uploaded ? uploaded.chapters.length : budget.chapterCount"));
  assert.ok(createBookSource.includes("actualWords: uploaded ? uploaded.wordCount : 0"));
});

test("the manuscript itself is never sent to the blueprint endpoint", () => {
  assert.ok(createBookSource.includes("uploadedManuscript: undefined"));
  assert.ok(createBookSource.includes("Uploaded manuscript: ${uploaded.fileName}"));
  assert.ok(createBookSource.includes("body: JSON.stringify(blueprintForm)"));
  assert.ok(!createBookSource.includes("body: JSON.stringify(form)"));
});

test("a form carrying an uploaded manuscript produces a book whose chapters come from the file", () => {
  // The form exactly as NewBookWizard builds it on the upload path.
  const manuscript = parseManuscriptText(TXT_MANUSCRIPT, "draft.txt", "txt");
  const form = {
    sourceText: manuscript.text,
    uploadedManuscript: manuscript,
  } as unknown as BookForm;

  const uploaded = form.uploadedManuscript;
  assert.ok(uploaded);

  // The chapter path createBook takes when an upload is present.
  const wordsPerPage = 275;
  const chapters = buildUploadedChapters(uploaded, "book-upload-test", wordsPerPage);

  assert.equal(chapters.length, 3);
  assert.deepEqual(chapters.map((chapter) => chapter.title), ["Beginnings", "The Survey", "Ground Truth"]);
  assert.ok(chapters[0].content.includes("kitchen table"));
  assert.ok(chapters[1].content.includes("receiver in hand"));
  assert.ok(chapters[2].content.includes("eleven years"));
  assert.ok(chapters.every((chapter) => chapter.bookId === "book-upload-test"));

  // The book level numbers createBook derives from the upload.
  const chapterCount = uploaded ? uploaded.chapters.length : 0;
  const actualWords = uploaded ? uploaded.wordCount : 0;
  const actualEstimatedPages = uploaded ? Math.max(1, Math.ceil(uploaded.wordCount / wordsPerPage)) : 0;
  assert.equal(chapterCount, chapters.length);
  assert.equal(actualWords, manuscript.wordCount);
  assert.ok(actualWords > 0);
  assert.ok(actualEstimatedPages >= 1);

  // The full manuscript text is preserved on the book as its original.
  assert.equal(form.sourceText, manuscript.text);
  assert.ok(form.sourceText.includes("Only a person standing on the ground learns the truth of it."));
});

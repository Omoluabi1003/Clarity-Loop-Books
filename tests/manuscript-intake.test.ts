import assert from "node:assert/strict";
import test from "node:test";
import { Document, Packer, Paragraph, TextRun } from "docx";
import {
  MAX_MANUSCRIPT_TEXT_CHARS,
  ManuscriptIntakeError,
  buildUploadedChapters,
  extractDocxText,
  manuscriptFileFormat,
  manuscriptFileRefusal,
  parseManuscriptText,
  readManuscriptFile,
  splitManuscriptIntoChapters,
} from "../lib/manuscript-intake";

/* Upload Manuscript must read the file. Before this suite, picking a file
   recorded only its name and the manuscript itself was thrown away, while
   the screen promised the original would be preserved. These tests pin the
   real behaviour: text is extracted, preserved in full, split on the
   chapter headings in it, reported honestly, and refused plainly when the
   studio cannot read it. */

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

test("txt manuscript: full text preserved and split into three named chapters", () => {
  const intake = parseManuscriptText(TXT_MANUSCRIPT, "draft.txt", "txt");
  assert.equal(intake.text, TXT_MANUSCRIPT.trim());
  assert.equal(intake.chapters.length, 3);
  assert.deepEqual(intake.chapters.map((chapter) => chapter.title), ["Beginnings", "The Survey", "Ground Truth"]);
  assert.ok(intake.chapters[0].content.includes("kitchen table"));
  assert.ok(intake.chapters[2].content.includes("eleven years"));
  assert.equal(intake.wordCount, TXT_MANUSCRIPT.trim().split(/\s+/).length);
  assert.ok(intake.notices.some((notice) => notice.includes("Found 3 chapter headings")));
  assert.deepEqual(intake.skipped, []);
});

test("txt manuscript: chapters become real book chapters with the author's words", () => {
  const intake = parseManuscriptText(TXT_MANUSCRIPT, "draft.txt", "txt");
  const chapters = buildUploadedChapters(intake, "book-test", 275);
  assert.equal(chapters.length, 3);
  assert.deepEqual(chapters.map((chapter) => chapter.chapterNumber), [1, 2, 3]);
  assert.equal(chapters[0].title, "Beginnings");
  assert.ok(chapters[1].content.includes("receiver in hand"));
  assert.ok(chapters.every((chapter) => chapter.bookId === "book-test"));
  assert.ok(chapters.every((chapter) => chapter.actualWordCount > 0 && chapter.status === "drafted"));
});

test("docx manuscript: text is extracted and split the same way", async () => {
  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({ children: [new TextRun("Chapter 1: Beginnings")] }),
        new Paragraph({ children: [new TextRun("It started with a map spread across the kitchen table.")] }),
        new Paragraph({ children: [new TextRun("Chapter 2: The Survey")] }),
        new Paragraph({ children: [new TextRun("We walked the boundary with a receiver in hand and a dog at heel.")] }),
        new Paragraph({ children: [new TextRun("Chapter 3: Ground Truth")] }),
        new Paragraph({ children: [new TextRun("The record had carried the same quiet error for eleven years.")] }),
      ],
    }],
  });
  const buffer = await Packer.toBuffer(doc);
  const text = await extractDocxText(buffer);
  const intake = parseManuscriptText(text, "draft.docx", "docx");
  assert.equal(intake.chapters.length, 3);
  assert.deepEqual(intake.chapters.map((chapter) => chapter.title), ["Beginnings", "The Survey", "Ground Truth"]);
  assert.ok(intake.text.includes("eleven years"));
});

test("markdown manuscript: hash headings split chapters", () => {
  const md = "# First Light\n\nThe harbour was grey.\n\n# Second Light\n\nThe boats came in.\n";
  const { chapters } = splitManuscriptIntoChapters(md);
  assert.deepEqual(chapters.map((chapter) => chapter.title), ["First Light", "Second Light"]);
});

test("heading-less manuscript: one opening chapter plus the plain notice", () => {
  const prose = "This book has no chapter headings at all.\n\nIt is one long piece of writing from start to finish, and the studio must keep every word of it.";
  const intake = parseManuscriptText(prose, "notes.txt", "txt");
  assert.equal(intake.chapters.length, 1);
  assert.equal(intake.chapters[0].title, "Opening Chapter");
  assert.equal(intake.chapters[0].content, prose);
  assert.ok(intake.notices.some((notice) => notice.includes("No chapter headings were found")));
});

test("a long preamble becomes an opening chapter; a title-page scrap is reported as skipped", () => {
  const preamble = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");
  const withPreamble = `${preamble}\n\nChapter 1: Start\n\nBody text here.`;
  const split = splitManuscriptIntoChapters(withPreamble);
  assert.equal(split.chapters[0].title, "Opening Pages");
  assert.equal(split.chapters.length, 2);

  const scrap = `My Book\nby A. Writer\n\nChapter 1: Start\n\nBody text here.`;
  const splitScrap = splitManuscriptIntoChapters(scrap);
  assert.equal(splitScrap.chapters.length, 1);
  assert.ok(splitScrap.skipped.some((item) => item.includes("not made into a chapter")));
});

test("oversize manuscript text is refused plainly and creates nothing", () => {
  const huge = "word ".repeat(Math.ceil((MAX_MANUSCRIPT_TEXT_CHARS + 10) / 5));
  assert.throws(
    () => parseManuscriptText(huge, "huge.txt", "txt"),
    (error: unknown) => error instanceof ManuscriptIntakeError && /too large/.test((error as Error).message) && /Nothing was created/.test((error as Error).message),
  );
});

test("empty manuscript is refused plainly", () => {
  assert.throws(() => parseManuscriptText("   \n\n  ", "blank.txt", "txt"), ManuscriptIntakeError);
});

test("unsupported files are refused at pick time with the honest reason", () => {
  assert.equal(manuscriptFileFormat("book.pdf"), null);
  assert.match(manuscriptFileRefusal("book.pdf") || "", /PDF files cannot be read in the studio yet/);
  assert.match(manuscriptFileRefusal("book.epub") || "", /EPUB files cannot be read in the studio yet/);
  assert.equal(manuscriptFileFormat("book.docx"), "docx");
  assert.equal(manuscriptFileFormat("book.md"), "md");
  assert.equal(manuscriptFileRefusal("book.txt"), null);
});

test("readManuscriptFile: a picked txt file is read end to end; a pdf is refused before reading", async () => {
  const file = new File([TXT_MANUSCRIPT], "draft.txt", { type: "text/plain" });
  const intake = await readManuscriptFile(file);
  assert.equal(intake.chapters.length, 3);
  assert.equal(intake.fileName, "draft.txt");

  const pdf = new File(["%PDF-1.4 fake"], "book.pdf", { type: "application/pdf" });
  await assert.rejects(() => readManuscriptFile(pdf), ManuscriptIntakeError);
});

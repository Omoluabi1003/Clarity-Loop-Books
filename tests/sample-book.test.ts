import assert from "node:assert/strict";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { countWords, recalculateBook } from "../lib/book-budget";
import { renderDocx, renderPdf } from "../lib/export-renderers";
import { analyzeBookOriginality } from "../lib/originality";
import { sampleBooks } from "../lib/templates";

/* The sample book is the shop window: Paul Iyogun's own "Clarity Loop",
   written out in full. A sample with empty chapters reads as an empty
   app, so every chapter carries real sample prose in his voice, and
   everything the studio derives from the words (counts, progress,
   preview, exports) must read true against them. */

const book = sampleBooks[0];

test("sample book: every chapter is written, none is an empty shell", () => {
  assert.equal(book.chapters.length, 8);
  for (const chapter of book.chapters) {
    assert.ok(chapter.content.trim().length > 0, `chapter ${chapter.chapterNumber} ("${chapter.title}") has no prose`);
  }
});

test("sample book: chapter word counts sit in the sample range and chapter 1 is untouched", () => {
  const counts = book.chapters.map((chapter) => countWords(chapter.content));
  assert.equal(counts[0], 355, "chapter 1 is Paul's shipped text and must not change");
  for (let index = 1; index < counts.length; index += 1) {
    assert.ok(counts[index] >= 350 && counts[index] <= 550, `chapter ${index + 1} has ${counts[index]} words, outside the 350 to 550 sample range`);
  }
  const total = counts.reduce((sum, count) => sum + count, 0);
  assert.ok(total > 3000, `the written-out sample should carry a real manuscript, got ${total} words`);
});

test("sample book: the prose carries no word processor dashes", () => {
  for (const chapter of book.chapters) {
    assert.ok(!chapter.content.includes("—") && !chapter.content.includes("–"), `chapter ${chapter.chapterNumber} contains an em or en dash`);
  }
});

test("sample book: recalculated counts, progress inputs and status read true", () => {
  const recalculated = recalculateBook(structuredClone(book));
  const expected = book.chapters.reduce((sum, chapter) => sum + countWords(chapter.content), 0);
  assert.equal(recalculated.actualWords, expected);
  for (const chapter of recalculated.chapters) {
    assert.equal(chapter.actualWordCount, countWords(chapter.content));
    assert.ok(chapter.actualWordCount > 0, `chapter ${chapter.chapterNumber} recalculates to zero words`);
  }
  assert.equal(recalculated.status, "drafting");
  assert.ok(recalculated.actualEstimatedPages > 0);
});

test("sample book: the originality shield reports the manuscript clean", () => {
  const report = analyzeBookOriginality(book);
  assert.equal(report.clean, true, `flagged chapters: ${report.flaggedChapterNumbers.join(", ")}`);
  assert.deepEqual(report.flaggedChapterNumbers, []);
});

/* Read one entry out of a DOCX (a zip) so the test can see the actual
   document text instead of guessing from file sizes. */
function docxEntry(buffer: Buffer, name: string): string {
  let offset = 0;
  while (offset < buffer.length - 4 && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const entryName = buffer.toString("utf8", offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;
    if (entryName === name) {
      const data = buffer.subarray(dataStart, dataStart + compressedSize);
      return (method === 8 ? inflateRawSync(data) : Buffer.from(data)).toString("utf8");
    }
    offset = dataStart + compressedSize;
  }
  throw new Error(`entry ${name} not found in DOCX`);
}

test("sample book: exports carry the full manuscript, not just the cover", async () => {
  const withProse = structuredClone(book);
  const emptied = structuredClone(book);
  for (const chapter of emptied.chapters) chapter.content = chapter.chapterNumber === 1 ? chapter.content : "";

  // The DOCX document body holds the prose itself, chapter by chapter.
  const docx = await renderDocx(withProse, { draft: true });
  const documentXml = docxEntry(docx, "word/document.xml");
  for (const phrase of ["cleaner stack", "It will go down", "bridging the divide between reality and virtuosity", "Surveyors have a ritual"]) {
    assert.ok(documentXml.includes(phrase), `the DOCX manuscript is missing "${phrase}"`);
  }
  const emptyDocumentXml = docxEntry(await renderDocx(emptied, { draft: true }), "word/document.xml");
  assert.ok(!emptyDocumentXml.includes("Surveyors have a ritual"), "the emptied comparison book must not contain the new prose");

  // The PDF grows in real bytes when the manuscript is in. Page count
  // is not the measure here: since the PDF font fix, each sample
  // chapter fits the single page its empty shell also takes, so the
  // two books tie on pages and the byte growth carries the proof
  // (the DOCX assertions above already prove the prose itself).
  const pdf = await renderPdf(withProse, { draft: true });
  const emptyPdf = await renderPdf(emptied, { draft: true });
  const pdfPages = (await PDFDocument.load(pdf)).getPageCount();
  const emptyPdfPages = (await PDFDocument.load(emptyPdf)).getPageCount();
  assert.ok(pdfPages >= emptyPdfPages, `the written manuscript must never shrink the PDF (got ${pdfPages} against ${emptyPdfPages})`);
  assert.ok(pdf.length > emptyPdf.length + 4000, `the written manuscript should add substance to the PDF (got ${pdf.length} against ${emptyPdf.length})`);
});

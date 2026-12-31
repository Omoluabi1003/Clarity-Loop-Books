import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import { checkFinishedBookCompleteness } from "../lib/finished-book";
import { assembleManuscript, resolveBookSynopsis } from "../lib/manuscript";
import { isWinAnsiEncodable, renderDocx, renderPdf } from "../lib/export-renderers";
import { sampleBooks } from "../lib/templates";
import type { Book, Chapter } from "../lib/types";

/* A proper finished book: cover, title page, copyright, synopsis,
   about the author, contents, chapters, closing notes. These tests pin
   the synopsis as a real front matter section, the completeness check
   that names every missing piece before export, and the synopsis and
   author bio landing inside the actual exported files. */

function chapter(number: number, title: string, content: string): Chapter {
  return {
    id: `fb-c${number}`, bookId: "finished-book-fixture", chapterNumber: number, title, summary: `${title} summary.`,
    outline: [], content, actualWordCount: 0, targetWordCount: 300, estimatedPages: 2, status: "drafted", qualityFlags: [],
  } as unknown as Chapter;
}

function fixtureBook(overrides: Partial<Book> = {}): Book {
  const now = new Date().toISOString();
  return {
    id: "finished-book-fixture",
    title: "The Lantern Keeper",
    subtitle: "A story of tides and patience",
    authorName: "Adaeze Okonkwo",
    authorBio: "Adaeze Okonkwo is a cartographer who spent a decade charting ferry routes before she wrote this book.",
    copyrightPage: "Copyright © 2026 Adaeze Okonkwo. All rights reserved.",
    synopsis: "A lantern keeper on a tidal island learns that the lanternfish return only when the harbour lights go dark, and must choose between the safe lit channel and the living one.",
    idea: "A novel about a lantern keeper, a tidal island and the cost of safe channels.",
    genre: "Fiction",
    targetAudience: "Readers of quiet literary fiction",
    tone: "Calm and vivid",
    writingStyle: "Plain and image-led",
    chapterCount: 3,
    targetPageCount: 60,
    wordsPerPage: 275,
    targetWords: 16500,
    averageWordsPerChapter: 5500,
    actualWords: 0,
    actualEstimatedPages: 0,
    chapterSizePreference: "auto",
    aiAssistanceLevel: "guided",
    bookDna: { promise: "Show a reader how patience changes a harbour.", tone: "Calm and vivid", audience: "Readers of quiet literary fiction", readingLevel: "Clear", voice: "Plain and image-led", themes: ["tides", "patience"], styleRules: ["Plain words first"] },
    coverPrompt: "A lighthouse over a dark tidal harbour",
    qualityScore: 100,
    status: "drafting",
    progress: 40,
    updatedAt: now,
    createdAt: now,
    color: "gold",
    chapters: [
      chapter(1, "The Dark Channel", "The ferry stopped running in October, and nobody on the island pretended otherwise. Mara kept the lantern lit anyway, trimming the wick each evening the way her father had, out of a discipline older than the harbour board and its letters.\n\nOn the first night of the spring tide she saw them: small lights moving under the water, answering hers. The old fishermen had a word for them and a rule to go with it. When the fish carry their own light, put yours out."),
      chapter(2, "What the Tide Returns", "The harbour board wrote twice that winter. Their letters used the word liability, which Mara read as fear wearing a suit. She answered neither letter. She was busy learning the tide tables the way her grandmother had taught her, by watching where the water argued with the rocks.\n\nEverything the tide takes, it returns changed. A boot. A bottle. A name carved into a spar by someone who expected to be forgotten. Mara kept each return on the shelf by the lamp, a small museum of almosts."),
      chapter(3, "The Living Channel", "On the last night of the season she climbed the tower at dusk and did the hardest thing a keeper can do. She put the lantern out. The dark came down whole, and then, slowly, the water lit itself: a channel of small green fires, steering by a map no board had drawn.\n\nThe ferry came back in June. The captain never asked why the light had changed its hours. Some things a harbour understands without being told, the way a family does."),
    ],
    exportHistory: [],
    ...overrides,
  } as Book;
}

test("finished book: the manuscript carries synopsis and author bio sections in front matter order", () => {
  const manuscript = assembleManuscript(fixtureBook());
  const kinds = manuscript.sections.map((section) => section.kind);
  assert.deepEqual(kinds.slice(0, 6), ["cover", "title_page", "copyright", "synopsis", "author_bio", "toc"]);
  const synopsis = manuscript.sections.find((section) => section.kind === "synopsis");
  assert.equal(synopsis?.title, "Synopsis");
  assert.equal(synopsis?.pageBreakBefore, true);
  assert.ok(synopsis?.paragraphs.join(" ").includes("lanternfish"));
  const bio = manuscript.sections.find((section) => section.kind === "author_bio");
  assert.ok(bio?.paragraphs.join(" ").includes("cartographer"));
});

test("finished book: the Export Center names the real book plainly and keeps drafts separate", () => {
  const exportCenter = readFileSync(new URL("../components/ExportCenter.tsx", import.meta.url), "utf8");
  assert.ok(exportCenter.includes("Download the finished book (PDF)"), "the main PDF download must say it is the finished book");
  assert.ok(exportCenter.includes("Download the finished book (DOCX)"), "the main DOCX download must say it is the finished book");
  assert.ok(exportCenter.includes("Download a draft PDF") && exportCenter.includes("Download a draft DOCX"), "draft downloads stay separate and labelled as drafts");
  assert.ok(exportCenter.includes("will download without"), "a missing front matter page must be named at the download, never silent");
  assert.ok(exportCenter.includes("Finished book check"), "the completeness check lives where exports are made");
  assert.ok(!exportCenter.includes("Publishing PDF"), "the old ambiguous label is gone");
});

test("finished book: the author's own synopsis wins over every derived source", () => {
  const resolved = resolveBookSynopsis(fixtureBook());
  assert.equal(resolved?.source, "author");
  assert.ok(resolved?.text.includes("lanternfish"));
});

test("finished book: with no written synopsis, the page is filled from the book's own idea", () => {
  const book = fixtureBook({ synopsis: "" });
  const resolved = resolveBookSynopsis(book);
  assert.equal(resolved?.source, "book_idea");
  assert.equal(resolved?.text, book.idea);
  const kinds = assembleManuscript(book).sections.map((section) => section.kind);
  assert.ok(kinds.includes("synopsis"));
});

test("finished book: the completeness check passes a complete book", () => {
  const check = checkFinishedBookCompleteness(fixtureBook());
  assert.equal(check.allPresent, true, JSON.stringify(check.pieces));
  assert.equal(check.presentCount, check.totalCount);
  assert.equal(check.synopsisSource, "author");
  assert.deepEqual(check.missingChapterNumbers, []);
  assert.ok(check.estimatedPages > 0);
});

test("finished book: the completeness check flags each missing piece by name", () => {
  const book = fixtureBook({
    authorBio: "",
    chapters: [chapter(1, "The Dark Channel", "Some opening prose that stands on its own feet and carries the story forward one clear step at a time.")],
  });
  const check = checkFinishedBookCompleteness(book);
  const byId = Object.fromEntries(check.pieces.map((piece) => [piece.id, piece]));
  assert.equal(byId.author_bio.status, "missing");
  assert.match(byId.author_bio.detail, /About the Author/);
  assert.equal(byId.chapters.status, "missing");
  assert.deepEqual(check.missingChapterNumbers, [2, 3]);
  assert.equal(byId.cover.status, "present");
  assert.equal(check.allPresent, false);
});

test("finished book: a derived synopsis is present in the book but marked as filled from book details", () => {
  const check = checkFinishedBookCompleteness(fixtureBook({ synopsis: "" }));
  const synopsis = check.pieces.find((piece) => piece.id === "synopsis");
  assert.equal(synopsis?.status, "from_book_details");
  assert.match(synopsis?.detail || "", /publishing details|own/);
});

test("finished book: the sample book carries its own synopsis and bio in the manuscript", () => {
  const sample = sampleBooks[0];
  assert.ok(sample.synopsis?.trim(), "the sample seed carries an author synopsis");
  assert.ok(sample.authorBio.trim(), "the sample seed carries an author bio");
  const manuscript = assembleManuscript(structuredClone(sample));
  const kinds = manuscript.sections.map((section) => section.kind);
  assert.deepEqual(kinds.slice(0, 6), ["cover", "title_page", "copyright", "synopsis", "author_bio", "toc"]);
  const synopsis = manuscript.sections.find((section) => section.kind === "synopsis");
  assert.ok(synopsis?.paragraphs.join(" ").includes("GIS consultant"));
  const check = checkFinishedBookCompleteness(structuredClone(sample));
  assert.equal(check.pieces.find((piece) => piece.id === "synopsis")?.status, "present");
  assert.equal(check.pieces.find((piece) => piece.id === "author_bio")?.status, "present");
});

/* Read one entry out of a DOCX (a zip), the same way the sample book
   tests read the real document text. */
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

/* Pull the text out of a PDF through the fonts' ToUnicode maps, the
   same machinery real readers use (and the approach
   tests/pdf-readable.test.ts proves). The older version of this
   helper decoded the hex Tj strings as Latin-1, which stopped
   reading anything once the renderer began embedding full font
   programs — the text is CID-coded, not Latin-1 — and this test has
   been red on main ever since for that reason alone. */
function parseCMap(text: string): Map<number, string> {
  const map = new Map<number, string>();
  const hexToStr = (hex: string): string => {
    let out = "";
    for (let i = 0; i < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return out;
  };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(parseInt(pair[1], 16), hexToStr(pair[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const entry of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]+>)/g)) {
      const lo = parseInt(entry[1], 16); const hi = parseInt(entry[2], 16);
      if (entry[3].startsWith("[")) {
        const dsts = [...entry[3].matchAll(/<([0-9A-Fa-f]+)>/g)].map((d) => d[1]);
        dsts.forEach((d, i) => map.set(lo + i, hexToStr(d)));
      } else {
        const dst = parseInt(entry[3].slice(1, -1), 16);
        for (let code = lo; code <= hi; code++) map.set(code, String.fromCharCode(dst + (code - lo)));
      }
    }
  }
  return map;
}

async function pdfText(buffer: Buffer): Promise<string> {
  const { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } = await import("pdf-lib");
  const doc = await PDFDocument.load(buffer);
  const pieces: string[] = [];
  for (const page of doc.getPages()) {
    const fontsDict = page.node.Resources()?.lookup(PDFName.of("Font"), PDFDict);
    const maps = new Map<string, Map<number, string>>();
    if (fontsDict) {
      for (const [key, ref] of fontsDict.entries()) {
        const fontDict = doc.context.lookup(ref, PDFDict);
        const toUnicode = fontDict.get(PDFName.of("ToUnicode"));
        const stream = toUnicode ? doc.context.lookup(toUnicode) : undefined;
        if (stream instanceof PDFRawStream) maps.set(key.toString(), parseCMap(Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1")));
      }
    }
    let content = "";
    const collect = (obj: unknown): void => {
      if (obj instanceof PDFRawStream) content += `${Buffer.from(decodePDFRawStream(obj).decode()).toString("latin1")}\n`;
      else if (obj instanceof PDFArray) obj.asArray().forEach((ref) => collect(doc.context.lookup(ref)));
    };
    const contents = page.node.Contents();
    if (contents) collect(contents);
    let currentFont: string | null = null;
    const tokenRe = /\/(\S+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>\s*Tj|\[([^\]]*)\]\s*TJ/g;
    for (const token of content.matchAll(tokenRe)) {
      if (token[1]) { currentFont = `/${token[1]}`; continue; }
      const hex = token[2] ?? [...(token[3] ?? "").matchAll(/<([0-9A-Fa-f]+)>/g)].map((h) => h[1]).join("");
      if (!hex) continue;
      const map = currentFont ? maps.get(currentFont) : undefined;
      let out = "";
      for (let i = 0; i + 4 <= hex.length; i += 4) out += map?.get(parseInt(hex.slice(i, i + 4), 16)) ?? "�";
      pieces.push(out);
    }
  }
  return pieces.join(" ");
}

test("finished book: the exported DOCX contains the synopsis page and the About the Author page", async () => {
  const documentXml = docxEntry(await renderDocx(fixtureBook()), "word/document.xml");
  assert.ok(documentXml.includes("Synopsis"), "the DOCX has no Synopsis heading");
  assert.ok(documentXml.includes("lanternfish"), "the DOCX is missing the synopsis text");
  assert.ok(documentXml.includes("About the Author"), "the DOCX has no About the Author heading");
  assert.ok(documentXml.includes("cartographer"), "the DOCX is missing the author bio text");
  assert.ok(documentXml.indexOf("lanternfish") < documentXml.indexOf("cartographer"), "the synopsis must come before About the Author");
});

test("finished book: ordinary book punctuation stays on the standard PDF fonts", () => {
  // The copyright sign, curly quotes, dashes and accented letters are
  // all WinAnsi. Sending them to the embedded WOFF path used to blank
  // every page of the PDF in common readers.
  assert.equal(isWinAnsiEncodable("Copyright © 2026. “Quoted,” he said — café, naïve, £10."), true);
  assert.equal(isWinAnsiEncodable("Plain ASCII text."), true);
  assert.equal(isWinAnsiEncodable("A Greek letter Ω is outside WinAnsi."), false);
  assert.equal(isWinAnsiEncodable("A snowman ☃ is outside WinAnsi."), false);
});

test("finished book: the exported PDF contains the synopsis text and the About the Author text", async () => {
  const text = await pdfText(await renderPdf(fixtureBook()));
  assert.ok(text.includes("Synopsis"), "the PDF has no Synopsis heading");
  assert.ok(text.includes("lanternfish"), "the PDF is missing the synopsis text");
  assert.ok(text.includes("About the Author"), "the PDF has no About the Author heading");
  assert.ok(text.includes("cartographer"), "the PDF is missing the author bio text");
});

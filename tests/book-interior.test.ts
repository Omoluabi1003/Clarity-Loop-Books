import assert from "node:assert/strict";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { renderDocx, renderPdf } from "../lib/export-renderers";
import type { Book, Chapter } from "../lib/types";

/* The finished book's interior: a real published-book layout, not a
   journal. These tests pin the structure (cover, title, copyright,
   contents, chapters, back matter), the 6x9 trim, chapters opening
   on fresh pages, and — the point of the two-pass layout — the
   contents page numbers being the very numbers printed at the foot
   of the pages the chapters open on. Drafts must stay on the old
   plain renderer, and non-Latin books keep it too. */

interface TextOp { text: string; x: number; y: number }
interface PageText { text: string; ops: TextOp[]; width: number; height: number }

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

async function extractPages(bytes: Uint8Array): Promise<PageText[]> {
  const doc = await PDFDocument.load(bytes);
  const pages: PageText[] = [];
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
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
    const ops: TextOp[] = [];
    let currentFont: string | null = null;
    let matrix: number[] = [1, 0, 0, 1, 0, 0];
    const decodeHex = (hex: string): string => {
      const map = currentFont ? maps.get(currentFont) : undefined;
      let out = "";
      for (let i = 0; i + 4 <= hex.length; i += 4) out += map?.get(parseInt(hex.slice(i, i + 4), 16)) ?? "�";
      return out;
    };
    const tokenRe = /\/(\S+)\s+[\d.]+\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|<([0-9A-Fa-f]+)>\s*Tj|\[([^\]]*)\]\s*TJ/g;
    for (const token of content.matchAll(tokenRe)) {
      if (token[1]) { currentFont = `/${token[1]}`; continue; }
      if (token[2] !== undefined) { matrix = token.slice(2, 8).map(Number); continue; }
      const hex = token[8] ?? [...(token[9] ?? "").matchAll(/<([0-9A-Fa-f]+)>/g)].map((h) => h[1]).join("");
      if (hex) ops.push({ text: decodeHex(hex), x: matrix[4], y: matrix[5] });
    }
    pages.push({ text: ops.map((op) => op.text).join(""), ops, width, height });
  }
  return pages;
}

function longChapter(number: number, title: string, seed: string): Chapter {
  const paragraphs: string[] = [];
  for (let i = 1; i <= 7; i += 1) {
    paragraphs.push(`${seed} Part ${i} opens with a walk along the harbour wall at first light, when the water is flat and the gulls are still deciding what the day owes them. The keeper counts the lamps, checks the oil, and writes the weather in the small book by the door, the way keepers on this island have written it for a hundred years, in pencil, in a hand that changes only when a keeper does. Nothing about the ritual is efficient, and that is rather the point of it: the island trusts the lamp because somebody attends to it slowly, on purpose, every single morning without exception.`);
  }
  return {
    id: `interior-c${number}`, bookId: "interior-fixture", chapterNumber: number, title, summary: `${title} summary.`,
    outline: [], content: paragraphs.join("\n\n"), actualWordCount: 0, targetWordCount: 900, estimatedPages: 3, status: "drafted", qualityFlags: [],
  } as unknown as Chapter;
}

function fixtureBook(): Book {
  const now = new Date().toISOString();
  return {
    id: "interior-fixture",
    title: "The Lantern Keeper",
    subtitle: "A story of tides and patience",
    authorName: "Adaeze Okonkwo",
    authorBio: "Adaeze Okonkwo is a cartographer who spent a decade charting ferry routes before she wrote this book.",
    copyrightPage: "Copyright © 2026 Adaeze Okonkwo. All rights reserved.",
    synopsis: "A lantern keeper on a tidal island learns that the lanternfish return only when the harbour lights go dark, and must choose between the safe lit channel and the living one.",
    idea: "A novel about a lantern keeper.",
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
    bookDna: { promise: "Show patience.", tone: "Calm", audience: "Readers", readingLevel: "Clear", voice: "Plain", themes: ["tides"], styleRules: [] },
    coverPrompt: "A lighthouse",
    qualityScore: 100,
    status: "drafting",
    progress: 40,
    updatedAt: now,
    createdAt: now,
    color: "gold",
    chapters: [
      longChapter(1, "The Dark Channel", "Mara"),
      longChapter(2, "What the Tide Returns", "Tomas"),
      longChapter(3, "The Living Channel", "Ines"),
    ],
    exportHistory: [],
  } as unknown as Book;
}

function footerNumber(page: PageText): string | null {
  const op = page.ops.find((candidate) => candidate.y === 30 && /^\d+$/.test(candidate.text));
  return op ? op.text : null;
}

test("book interior: the finished PDF is a 6x9 book with cover, title, copyright and contents before the chapters", async () => {
  const pages = await extractPages(await renderPdf(fixtureBook()));
  for (const page of pages) {
    assert.equal(page.width, 432, "finished pages use the 6 inch trim width");
    assert.equal(page.height, 648, "finished pages use the 9 inch trim height");
  }
  assert.ok(pages[1].text.includes("The Lantern Keeper") && pages[1].text.includes("ADAEZE OKONKWO"), "page 2 is the title page");
  assert.ok(pages[2].text.includes("Copyright © 2026 Adaeze Okonkwo"), "page 3 is the copyright page");
  assert.ok(pages[2].text.includes("Published with Clarity Loop."), "the copyright page carries the Clarity Loop line");
  assert.ok(pages[3].text.includes("Contents"), "page 4 is the contents page");
  /* Front matter carries no page numbers. */
  for (const index of [0, 1, 2, 3]) assert.equal(footerNumber(pages[index]), null, `front page ${index + 1} must be unnumbered`);
});

test("book interior: contents numbers are the numbers printed on the chapter opening pages", async () => {
  const pages = await extractPages(await renderPdf(fixtureBook()));
  const contents = pages[3];
  const listed = new Map<number, number>();
  for (const match of contents.text.matchAll(/Chapter (\d+): ([^.]+?)\.+(\d+)/g)) listed.set(Number(match[1]), Number(match[3]));
  assert.deepEqual([...listed.keys()].sort(), [1, 2, 3], "contents lists all three chapters");
  assert.equal(listed.get(1), 1, "chapter 1 opens on body page 1");
  pages.forEach((page, index) => {
    const label = page.ops.find((op) => /^Chapter \d+$/.test(op.text));
    if (!label) return;
    const number = Number(label.text.split(" ")[1]);
    assert.equal(footerNumber(page), String(listed.get(number)), `chapter ${number} opens on the page the contents promises`);
    assert.equal(index, 3 + (listed.get(number) ?? 0), `chapter ${number} sits after the four front pages plus its body offset`);
    /* A chapter opening carries no running header. */
    assert.ok(!page.ops.some((op) => op.y === 614), "chapter openings have no running header");
  });
  /* Body continuation pages carry the running header and a number. */
  const continuation = pages.find((page, index) => index > 4 && !page.ops.some((op) => /^Chapter \d+$/.test(op.text)) && !page.text.includes("Synopsis") && !page.text.includes("About the Author"));
  assert.ok(continuation, "the book has body continuation pages");
  assert.ok(continuation.ops.some((op) => op.y === 614 && op.text.includes("The Lantern Keeper")), "continuation pages carry the book title header");
  assert.ok(footerNumber(continuation) !== null, "continuation pages are numbered");
});

test("book interior: synopsis and About the Author are back matter, after the last chapter", async () => {
  const pages = await extractPages(await renderPdf(fixtureBook()));
  const synopsisIndex = pages.findIndex((page) => page.text.includes("lanternfish"));
  const bioIndex = pages.findIndex((page) => page.text.includes("cartographer"));
  const lastChapterIndex = pages.map((page, index) => (page.ops.some((op) => op.text === "Chapter 3") ? index : -1)).filter((index) => index >= 0).pop() ?? -1;
  assert.ok(lastChapterIndex >= 0, "chapter 3 opens somewhere");
  assert.ok(synopsisIndex > lastChapterIndex, "the synopsis follows the chapters");
  assert.ok(bioIndex > synopsisIndex, "About the Author follows the synopsis");
  assert.equal(bioIndex, pages.length - 1, "About the Author is the last page of the book");
});

test("book interior: the draft PDF stays the plain Letter working document", async () => {
  const doc = await PDFDocument.load(await renderPdf(fixtureBook(), { draft: true }));
  const { width, height } = doc.getPages()[0].getSize();
  assert.equal(width, 612);
  assert.equal(height, 792);
});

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

function docxEntries(buffer: Buffer): string[] {
  const names: string[] = [];
  let offset = 0;
  while (offset < buffer.length - 4 && buffer.readUInt32LE(offset) === 0x04034b50) {
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    names.push(buffer.toString("utf8", offset + 30, offset + 30 + nameLength));
    offset = offset + 30 + nameLength + extraLength + compressedSize;
  }
  return names;
}

test("book interior: the finished DOCX has a title page, a real contents field, Heading 1 chapters and footer page numbers", async () => {
  const buffer = await renderDocx(fixtureBook());
  const documentXml = docxEntry(buffer, "word/document.xml");
  assert.ok(documentXml.includes("TOC"), "the DOCX carries a table of contents field");
  assert.ok(documentXml.includes('w:w="8640"') && documentXml.includes('w:h="12960"'), "the DOCX page is 6x9 inches");
  assert.equal((documentXml.match(/w:val="Heading1"/g) || []).length, 5, "three chapters plus synopsis and bio are Heading 1");
  assert.ok(documentXml.includes('w:jc w:val="both"'), "body text is justified");
  assert.ok(documentXml.includes("w:firstLine="), "following paragraphs carry a first-line indent");
  assert.ok(documentXml.includes("Published with Clarity Loop."), "the copyright page carries the Clarity Loop line");
  assert.ok(documentXml.indexOf("lanternfish") > documentXml.indexOf("The Living Channel"), "the synopsis sits behind the chapters");
  assert.ok(documentXml.indexOf("lanternfish") < documentXml.indexOf("cartographer"), "the synopsis comes before About the Author");
  const footerName = docxEntries(buffer).find((name) => /word\/footer\d+\.xml$/.test(name));
  assert.ok(footerName, "the DOCX has a footer part");
  assert.ok(docxEntry(buffer, footerName!).includes("PAGE"), "the footer carries a live page number field");
});

test("book interior: the draft DOCX stays on the old single-section layout", async () => {
  const buffer = await renderDocx(fixtureBook(), { draft: true });
  const documentXml = docxEntry(buffer, "word/document.xml");
  assert.ok(!documentXml.includes('w:w="8640"'), "draft pages keep the old size");
});

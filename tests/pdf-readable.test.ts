import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { renderPdf } from "../lib/export-renderers";
import { sampleBooks } from "../lib/templates";
import type { Book } from "../lib/types";

// Text extraction built on the PDF's own ToUnicode maps, the same
// machinery real readers and pdftotext use. If a character is drawn
// with a glyph the map cannot name, it comes back as U+FFFD here, so
// these tests fail on hollow box output instead of passing on bytes.
interface TextOp { text: string; x: number; y: number; rotated: boolean }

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

async function extractPages(bytes: Uint8Array): Promise<{ text: string; ops: TextOp[] }[]> {
  const doc = await PDFDocument.load(bytes);
  const pages: { text: string; ops: TextOp[] }[] = [];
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
      if (hex) ops.push({ text: decodeHex(hex), x: matrix[4], y: matrix[5], rotated: matrix[0] !== 1 || matrix[1] !== 0 });
    }
    pages.push({ text: ops.map((op) => op.text).join(""), ops });
  }
  return pages;
}

const chapterOne = [
  "“We don’t wait for perfect weather,” Amara said, closing the café door against the rain. “We start where we are… and we keep going — even when the road bends.”",
  "The señor from Łódź laughed. “Crème brûlée, naïve travellers, and one very über-precise map — that is the whole recipe.” He paused… then nodded. “It’s enough.”",
].join("\n\n");
const chapterTwo = [
  "București, Gdańsk, and İstanbul all appear in her notebook, beside a note that reads: don’t trust a shortcut that costs you the story.",
  "“Señora,” the driver said, “the pass at Câmpina is closed — snow, again.” She smiled… “Then we take the long way. It’s the one with the view.”",
].join("\n\n");

function fixtureBook(withCoverImage = false): Book {
  const base = structuredClone(sampleBooks[0]);
  const coverB64 = fs.readFileSync(new URL("../cover-art-src/the-old-house.jpg.b64", import.meta.url), "utf8").trim();
  return {
    ...base,
    id: "pdf-readable-fixture",
    title: "The Bend in the Road",
    subtitle: "Notes on starting where you are",
    authorName: "Amara Okafor",
    authorBio: "Amara writes about work, weather, and the roads between towns.",
    coverImageUrl: withCoverImage ? `data:image/jpeg;base64,${coverB64}` : undefined,
    coverArtUrl: undefined,
    chapterCount: 2,
    chapters: [chapterOne, chapterTwo].map((content, index) => ({
      ...structuredClone(base.chapters[0]),
      id: `pdf-fixture-chapter-${index + 1}`,
      chapterNumber: index + 1,
      title: index === 0 ? "Starting Where We Are" : "The Recipe",
      selectedTitle: index === 0 ? "Starting Where We Are" : "The Recipe",
      summary: `Summary of chapter ${index + 1}`,
      content,
    })),
  };
}

test("PDF text layer carries the real words of a book full of curly punctuation and accented letters", async () => {
  const pages = await extractPages(await renderPdf(fixtureBook()));
  /* The text is rebuilt from the draw operations with a space at
     each operation boundary: extraction otherwise joins the lines
     of a page with no separator, so a phrase that wraps across a
     line break — which happens at different places in the finished
     book's narrower 6x9 measure than in the old Letter measure —
     would fail on the join, not on the glyphs. Every glyph
     assertion below is unchanged. */
  const all = pages.flatMap((page) => page.ops.map((op) => op.text)).join(" ");
  for (const expected of [
    "“We don’t wait for perfect weather,”",
    "“We start where we are… and we keep going — even when the road bends.”",
    "café", "señor", "Łódź", "Crème brûlée", "naïve", "über",
    "București", "Gdańsk", "İstanbul", "Câmpina", "Señora",
    "Copyright © 2026 Amara Okafor. All rights reserved.",
  ]) assert.ok(all.includes(expected), `extracted text should contain: ${expected}`);
  assert.ok(!all.includes("�"), "no character may come back unmapped, which is what hollow boxes extract as");
});

test("the Latin body font is embedded as a full font program, not a subset", async () => {
  const doc = await PDFDocument.load(await renderPdf(fixtureBook()));
  const lengths: number[] = [];
  const seen = new Set<string>();
  for (const page of doc.getPages()) {
    const fontsDict = page.node.Resources()?.lookup(PDFName.of("Font"), PDFDict);
    if (!fontsDict) continue;
    for (const [, ref] of fontsDict.entries()) {
      if (seen.has(ref.toString())) continue;
      seen.add(ref.toString());
      let fontDict = doc.context.lookup(ref, PDFDict);
      const descendants = fontDict.lookup(PDFName.of("DescendantFonts"), PDFArray);
      if (descendants) fontDict = doc.context.lookup(descendants.asArray()[0], PDFDict);
      const descriptor = fontDict.lookup(PDFName.of("FontDescriptor"), PDFDict);
      const program = descriptor?.get(PDFName.of("FontFile2"));
      const stream = program ? doc.context.lookup(program) : undefined;
      if (stream instanceof PDFRawStream) lengths.push(decodePDFRawStream(stream).decode().length);
    }
  }
  assert.ok(lengths.length >= 2, "expected embedded body and bold font programs");
  assert.ok(Math.max(...lengths) > 200_000, `a full Noto font program is hundreds of KB, got: ${lengths.join(", ")}`);
});

test("draft stamp on the designed cover sits in the clear band, below the subtitle and above the author name", async () => {
  const pages = await extractPages(await renderPdf(fixtureBook(), { draft: true }));
  const cover = pages[0];
  const stamp = cover.ops.find((op) => op.text === "DRAFT: NOT FOR PUBLICATION");
  assert.ok(stamp, "draft stamp should be drawn on the cover page");
  const titleOps = cover.ops.filter((op) => op.text.includes("BEND") || op.text.includes("ROAD") || op.text.includes("Notes on starting"));
  assert.ok(titleOps.length >= 2, "cover title lines should be present");
  const author = cover.ops.find((op) => op.text.includes("AMARA OKAFOR"));
  assert.ok(author, "author name should be present on the cover");
  assert.ok(stamp.y < Math.min(...titleOps.map((op) => op.y)) - 100, `stamp at y=${stamp.y} must sit well below the title block`);
  assert.ok(stamp.y > author.y, `stamp at y=${stamp.y} must sit above the author name at y=${author.y}`);
});

test("draft stamp on an uploaded cover image runs diagonally through the middle band, not across the top", async () => {
  const pages = await extractPages(await renderPdf(fixtureBook(true), { draft: true }));
  const stamp = pages[0].ops.find((op) => op.text === "DRAFT: NOT FOR PUBLICATION");
  assert.ok(stamp, "draft stamp should be drawn over the cover image");
  assert.equal(stamp.rotated, true, "stamp should be rotated diagonally");
  assert.ok(stamp.y > 150 && stamp.y < 650, `stamp should start in the middle band of the page, got y=${stamp.y}`);
});

function scriptBook(title: string, subtitle: string, bio: string, summary: string, body: string): Book {
  const base = structuredClone(sampleBooks[0]);
  return {
    ...base,
    id: `pdf-script-${title.codePointAt(0)}`,
    title,
    subtitle,
    authorName: title,
    authorBio: bio,
    coverImageUrl: undefined,
    coverArtUrl: undefined,
    chapterCount: 1,
    chapters: [{ ...structuredClone(base.chapters[0]), id: "pdf-script-chapter", chapterNumber: 1, title, selectedTitle: title, summary, content: body }],
  };
}

test("Arabic book PDF carries its body text and the English template pages in real glyphs", async () => {
  const body = "في الصباح الباكر خرجت سارة إلى السوق القديم تحمل دفترها الصغير. كانت تكتب كل ما تراه: ألوان الفاكهة، وأصوات الباعة، وضحكات الأطفال قرب النافورة. قالت لنفسها إن الوضوح يبدأ من ملاحظة الأشياء الصغيرة، وإن الكتاب الجيد يشبه السوق في الصباح، مليئا بالحياة ومرتبا في الوقت نفسه.";
  const book = scriptBook("كتاب الوضوح", "حكايات من السوق القديم", "سارة كاتبة تحب الملاحظة الهادئة.", "ملخص قصير", body);
  const pages = await extractPages(await renderPdf(book));
  const all = pages.map((page) => page.text).join("\n");
  // Arabic glyphs are encoded in visual order, so a right to left
  // phrase reads correctly in a real reader and appears reversed in
  // this raw code order extraction. Either direction proves the glyphs
  // and their map are real.
  const reversed = [...all].reverse().join("");
  assert.ok(all.includes("في الصباح الباكر خرجت سارة") || reversed.includes("في الصباح الباكر خرجت سارة"), "Arabic body text should extract as real words");
  assert.ok(all.includes("Copyright © 2026"), "the English copyright line should extract through the fallback font");
  assert.ok(all.includes("All rights reserved."), "the English copyright line should extract in full");
  assert.ok(!all.includes("�"), "no unmapped glyphs anywhere in the Arabic book");
});

test("Chinese book PDF carries its body text in real glyphs", async () => {
  const body = "清晨的城市刚刚醒来，街角的面包房飘出温暖的香气。林晓抱着笔记本走过长长的街道，把看到的每一处细节都记下来。她相信，清楚的文字来自耐心的观察，就像园丁照料花草一样，每天一点点，故事自然会长大。";
  const book = scriptBook("清晰之书", "城市清晨的笔记", "林晓是一位记录城市生活的作者。", "简短摘要", body);
  const pages = await extractPages(await renderPdf(book));
  const all = pages.map((page) => page.text).join("\n");
  assert.ok(all.includes("清晨的城市刚刚醒来"), "Chinese body text should extract as real words");
  assert.ok(all.includes("故事自然会长大"), "the end of the Chinese paragraph should be present");
  assert.ok(all.includes("Chapter 1"), "the chapter number should survive extraction in a Chinese book");
  assert.ok(all.includes("Copyright © 2026"), "the copyright year should survive extraction in a Chinese book");
  assert.ok(!all.includes("�"), "no unmapped glyphs anywhere in the Chinese book");
});

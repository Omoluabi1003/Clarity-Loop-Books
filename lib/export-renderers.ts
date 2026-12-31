import { AlignmentType, BorderStyle, Document, HeadingLevel, HeightRule, ImageRun, Packer, PageBreak, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType } from "docx";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, degrees, rgb, type PDFFont } from "pdf-lib";
import notoSansArabicDataUrl from "./fonts/NotoSansArabic-Regular";
import notoSansBoldDataUrl from "./fonts/NotoSans-Bold";
import notoSansScDataUrl from "./fonts/NotoSansSC-Regular";
import notoSerifBoldDataUrl from "./fonts/NotoSerif-Bold";
import notoSerifRegularDataUrl from "./fonts/NotoSerif-Regular";
import { assembleManuscript } from "./manuscript";
import type { Book } from "./types";

const MIME = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" } as const;
const MIDNIGHT = "101D35", GOLD = "C89A4B", IVORY = "F7F0E3";

export function safeFilename(title: string, extension: keyof typeof MIME): string {
  const base = title.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLocaleLowerCase() || "book";
  return `${base}.${extension}`;
}

function decodeFontData(dataUrl: string): Buffer {
  const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Buffer.from(encoded, "base64");
}

type ExportTypography = { fontName: string; script: "latin" | "arabic" | "chinese"; rtl: boolean };

/* The standard PDF fonts speak WinAnsi: plain ASCII plus the Latin-1
   range and the usual book punctuation (curly quotes, dashes, the
   copyright sign, accented letters). Text inside that range must use
   them. The embedded WOFF path below exists for scripts WinAnsi
   cannot write at all, but a single non-ASCII character used to send
   a whole English book down it, and the subset WOFF font it embeds
   renders as empty boxes in common PDF readers: one copyright sign
   on the copyright page was enough to blank every page of the book.
   Only text WinAnsi truly cannot encode takes that path now. */
const WIN_ANSI_EXTRA = new Set([0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178]);

export function isWinAnsiEncodable(text: string): boolean {
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d) continue;
    if (codePoint >= 0x20 && codePoint <= 0x7e) continue;
    if (codePoint >= 0xa0 && codePoint <= 0xff) continue;
    if (WIN_ANSI_EXTRA.has(codePoint)) continue;
    return false;
  }
  return true;
}

function exportTypography(text: string): ExportTypography {
  if (/\p{Script=Arabic}/u.test(text)) return { fontName: "Noto Sans Arabic", script: "arabic", rtl: true };
  if (/[\u3400-\u9fff\uf900-\ufaff]/u.test(text)) return { fontName: "Noto Sans SC", script: "chinese", rtl: false };
  // Every Latin book, plain ASCII or full of curly quotes and accented
  // letters, takes the same road now. The old road switched any book
  // containing a non ASCII character to the fontsource latin-ext subset
  // file, and that file holds only Latin Extended additions: it has no
  // ordinary letters, no digits, and none of the usual punctuation. The
  // whole book therefore rendered as hollow boxes and extracted as
  // nothing. PDFs now embed the full font programs vendored in
  // lib/fonts for every script, so the glyphs a book uses are always
  // in the file.
  return { fontName: "Georgia", script: "latin", rtl: false };
}

function paragraphToDocx(text: string, typography: ExportTypography): Paragraph {
  const shared = { bidirectional: typography.rtl, alignment: typography.rtl ? AlignmentType.RIGHT : AlignmentType.LEFT };
  if (text.startsWith("## ")) return new Paragraph({ ...shared, text: text.slice(3), heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120 }, keepNext: true });
  if (text.startsWith("# ")) return new Paragraph({ ...shared, text: text.slice(2), heading: HeadingLevel.HEADING_1, spacing: { before: 280, after: 160 }, keepNext: true });
  return new Paragraph({ ...shared, children: [new TextRun({ text, size: 23, font: typography.fontName, color: "243247", rightToLeft: typography.rtl })], spacing: { after: 180, line: 330 }, widowControl: true });
}

interface CoverImageData { data: Buffer; type: "png" | "jpg" }

// The author's own cover (uploaded, or composed in the Cover Studio)
// travels inside the book as coverImageUrl. Exports open with it when it
// can be read; any failure falls back to the designed cover, so a broken
// cover reference can never break an export.
async function loadCoverImage(book: Book): Promise<CoverImageData | null> {
  const url = book.coverImageUrl?.trim();
  if (!url) return null;
  try {
    if (url.startsWith("data:")) {
      const match = /^data:(image\/(?:png|jpeg|jpg));base64,([\s\S]+)$/i.exec(url);
      if (!match) return null;
      return { data: Buffer.from(match[2], "base64"), type: match[1].toLowerCase().includes("png") ? "png" : "jpg" };
    }
    // First-party artwork the app itself serves (the Cover Studio
    // gallery art and the studio sample's composed cover). The pattern
    // is strict, and the bytes come through the one cover-art reader,
    // so a crafted book can never point this code anywhere else.
    const artMatch = /^\/cover-art\/([\w.-]+)$/.exec(url);
    if (artMatch) {
      const { readCoverArtFile } = await import("./cover-art-files");
      const data = await readCoverArtFile(artMatch[1]);
      return data ? { data, type: "jpg" } : null;
    }
    if (/^https?:\/\//i.test(url)) {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return null;
      const data = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("png") || (data[0] === 0x89 && data[1] === 0x50)) return { data, type: "png" };
      if (contentType.includes("jpeg") || contentType.includes("jpg") || (data[0] === 0xff && data[1] === 0xd8)) return { data, type: "jpg" };
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

function designedDocxCover(book: Book, typography: ExportTypography, draft = false): Table {
  const noBorders = { top: { style: BorderStyle.NONE }, bottom: { style: BorderStyle.NONE }, left: { style: BorderStyle.NONE }, right: { style: BorderStyle.NONE }, insideHorizontal: { style: BorderStyle.NONE }, insideVertical: { style: BorderStyle.NONE } };
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, borders: noBorders,
    rows: [new TableRow({ height: { value: 11520, rule: HeightRule.EXACT }, children: [new TableCell({
      verticalAlign: VerticalAlign.CENTER, shading: { fill: MIDNIGHT, type: ShadingType.CLEAR }, margins: { top: 900, bottom: 900, left: 720, right: 720 },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 420 }, children: [new TextRun({ text: "◯  ━━━  ◇", color: GOLD, size: 34, font: typography.fontName, rightToLeft: typography.rtl })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 300 }, children: [new TextRun({ text: book.title.toUpperCase(), color: IVORY, bold: true, size: 54, font: typography.fontName, rightToLeft: typography.rtl })] }),
        ...(draft ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 300 }, children: [new TextRun({ text: "DRAFT: NOT FOR PUBLICATION", color: GOLD, bold: true, size: 22, font: typography.fontName, rightToLeft: typography.rtl })] })] : []),
        ...(book.subtitle ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 900 }, children: [new TextRun({ text: book.subtitle, color: "D9CDBA", italics: true, size: 25, font: typography.fontName, rightToLeft: typography.rtl })] })] : []),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 700 }, children: [new TextRun({ text: book.authorName.toUpperCase(), color: GOLD, bold: true, size: 25, font: typography.fontName, rightToLeft: typography.rtl })] }),
        ...(book.publisherCredit ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 420 }, children: [new TextRun({ text: book.publisherCredit, color: "B9B3A8", size: 17, font: typography.fontName, rightToLeft: typography.rtl })] })] : []),
      ],
    })] })],
  });
}

export async function renderDocx(book: Book, options: { draft?: boolean } = {}): Promise<Buffer> {
  if (!options.draft) {
    /* The finished book gets the real published-book interior (see
       lib/book-interior). Drafts keep the plain working document
       below, unchanged. */
    const { renderFinishedDocx } = await import("./book-interior");
    const manuscript = assembleManuscript(book);
    const fullText = manuscript.sections.flatMap((section) => [section.title, ...section.paragraphs]).join("\n");
    return renderFinishedDocx(book, { rtl: exportTypography(fullText).rtl });
  }
  return renderLegacyDocx(book, options);
}

async function renderLegacyDocx(book: Book, options: { draft?: boolean } = {}): Promise<Buffer> {
  const manuscript = assembleManuscript(book);
  const fullText = manuscript.sections.flatMap((section) => [section.title, ...section.paragraphs]).join("\n");
  const typography = exportTypography(fullText);
  const coverImage = await loadCoverImage(book);
  const children: (Paragraph | Table)[] = [];
  manuscript.sections.forEach((section, index) => {
    if (index > 0 && section.pageBreakBefore) children.push(new Paragraph({ children: [new PageBreak()] }));
    if (section.kind === "cover") {
      if (coverImage) {
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: coverImage.type, data: coverImage.data, transformation: { width: 600, height: 900 } })] }));
        if (options.draft) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 240 }, children: [new TextRun({ text: "DRAFT: NOT FOR PUBLICATION", color: GOLD, bold: true, size: 22, font: typography.fontName, rightToLeft: typography.rtl })] }));
        return;
      }
      children.push(designedDocxCover(book, typography, options.draft)); return;
    }
    const centered = section.kind === "title_page" || section.kind === "part_divider";
    children.push(new Paragraph({ text: section.title, heading: section.kind === "chapter" ? HeadingLevel.HEADING_1 : HeadingLevel.TITLE, alignment: centered ? AlignmentType.CENTER : typography.rtl ? AlignmentType.RIGHT : AlignmentType.LEFT, bidirectional: typography.rtl, spacing: { before: centered ? 1200 : 0, after: 280 }, pageBreakBefore: false }));
    section.paragraphs.forEach((paragraph) => children.push(paragraphToDocx(paragraph, typography)));
  });
  const document = new Document({
    creator: book.authorName, title: book.title, description: book.subtitle,
    sections: [{ properties: { page: { margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 }, pageNumbers: { start: 1 } } }, children }],
    styles: { default: { document: { run: { font: typography.fontName, size: 23, color: "243247", rightToLeft: typography.rtl }, paragraph: { spacing: { line: 330 } } } } },
  });
  return Buffer.from(await Packer.toBuffer(document));
}

function wrapText(text: string, font: { widthOfTextAtSize(text: string, size: number): number }, size: number, maxWidth: number): string[] {
  const rawWords = text.replace(/^#{1,6}\s+/, "").split(/\s+/);
  // A single unspaced run wider than the page (a Chinese or Japanese
  // sentence has no spaces to wrap on) is split at character level, so
  // its lines stay on the page instead of running off the edge.
  const words: string[] = [];
  for (const word of rawWords) {
    if (font.widthOfTextAtSize(word, size) <= maxWidth) { words.push(word); continue; }
    let chunk = "";
    for (const char of word) { const candidate = chunk + char; if (chunk && font.widthOfTextAtSize(candidate, size) > maxWidth) { words.push(chunk); chunk = char; } else chunk = candidate; }
    if (chunk) words.push(chunk);
  }
  const lines: string[] = []; let line = "";
  for (const word of words) { const candidate = line ? `${line} ${word}` : word; if (font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate; else { if (line) lines.push(line); line = word; } }
  if (line) lines.push(line); return lines;
}

// Splits a line into runs of number characters and runs of everything
// else. Needed for the Chinese font: it is a CFF program, and in this
// stack a drawText call that mixes Latin letters and digits encodes
// the digits with codes the text layer cannot map back, so years and
// chapter numbers render on the page but vanish from extraction.
// Digits drawn in their own call encode correctly.
function segmentDigitRuns(text: string): string[] {
  const chars = [...text];
  const isDigit = chars.map((char) => /[0-9]/.test(char));
  const inNumber = chars.map((char, index) => isDigit[index] || (/[.,:/-]/.test(char) && Boolean(isDigit[index - 1]) && Boolean(isDigit[index + 1])));
  const runs: string[] = [];
  chars.forEach((char, index) => {
    const last = runs[runs.length - 1];
    if (last !== undefined && inNumber[index] === inNumber[index - 1]) runs[runs.length - 1] = last + char;
    else runs.push(char);
  });
  return runs;
}

interface CoverageFont { hasGlyphForCodePoint(codePoint: number): boolean }

function coverageOf(dataUrl: string): CoverageFont {
  return (fontkit as unknown as { create(buffer: Buffer): CoverageFont }).create(decodeFontData(dataUrl));
}

function uncoveredShare(text: string, kit: CoverageFont): number {
  let total = 0; let missing = 0;
  for (const char of text) { if (char.trim() === "") continue; total += 1; if (!kit.hasGlyphForCodePoint(char.codePointAt(0)!)) missing += 1; }
  return total === 0 ? 0 : missing / total;
}

export async function renderPdf(book: Book, options: { draft?: boolean } = {}): Promise<Buffer> {
  if (!options.draft) {
    /* The finished book gets the real published-book interior (see
       lib/book-interior) for Latin scripts. Drafts, and Arabic and
       Chinese books, keep the renderer below: its fallback-font
       machinery is what those scripts depend on, and the interior
       engine has not earned their trust yet. */
    const probe = assembleManuscript(book);
    const probeText = probe.sections.flatMap((section) => [section.title, ...section.paragraphs]).join("\n");
    if (exportTypography(probeText).script === "latin") {
      const { renderFinishedPdf } = await import("./book-interior");
      return renderFinishedPdf(book);
    }
  }
  return renderLegacyPdf(book, options);
}

async function renderLegacyPdf(book: Book, options: { draft?: boolean } = {}): Promise<Buffer> {
  const manuscript = assembleManuscript(book);
  const pdf = await PDFDocument.create(); pdf.setTitle(book.title); pdf.setAuthor(book.authorName); pdf.setSubject(book.subtitle);
  const fullText = manuscript.sections.flatMap((section) => [section.title, ...section.paragraphs]).join("\n");
  const typography = exportTypography(fullText);
  let bodyFont: PDFFont; let boldFont: PDFFont; let sans: PDFFont;
  pdf.registerFontkit(fontkit);
  // Every PDF embeds a full font program from lib/fonts, whole. Two
  // rules came out of the unreadable export failure and must not be
  // traded away: never subset (in this stack the subset output renders
  // as scattered wrong glyphs in standard readers even though its text
  // layer looks right), and never embed a WOFF subset file (the old
  // latin-ext file held no ordinary letters at all, and whole WOFF
  // programs come out of the converter invalid). Full TrueType and
  // OpenType programs are what readers render faithfully, and fontkit
  // writes a ToUnicode map for them, so the text layer reads back as
  // the real words.
  // Arabic books also embed the Latin fonts as a fallback. Noto Sans
  // Arabic carries no Latin letters and no copyright sign, while the
  // manuscript adds plain English strings of its own (the copyright
  // page, the contents heading, the chapter labels). Without a
  // fallback those strings rendered as boxes. The draw code below
  // switches runs of text to the fallback font whenever the main font
  // has no glyph for a character. bodyKit tracks glyph coverage of the
  // main font; fallbackKit does the same for the fallback.
  let bodyKit: CoverageFont | null = null;
  let fallbackFonts: { regular: PDFFont; bold: PDFFont; sans: PDFFont; regularKit: CoverageFont; boldKit: CoverageFont } | null = null;
  if (typography.script === "arabic") {
    bodyFont = await pdf.embedFont(decodeFontData(notoSansArabicDataUrl));
    boldFont = bodyFont;
    sans = bodyFont;
    bodyKit = coverageOf(notoSansArabicDataUrl);
    fallbackFonts = {
      regular: await pdf.embedFont(decodeFontData(notoSerifRegularDataUrl)),
      bold: await pdf.embedFont(decodeFontData(notoSerifBoldDataUrl)),
      sans: await pdf.embedFont(decodeFontData(notoSansBoldDataUrl)),
      regularKit: coverageOf(notoSerifRegularDataUrl),
      boldKit: coverageOf(notoSerifBoldDataUrl),
    };
  } else if (typography.script === "chinese") {
    bodyFont = await pdf.embedFont(decodeFontData(notoSansScDataUrl));
    boldFont = bodyFont;
    sans = bodyFont;
  } else {
    bodyFont = await pdf.embedFont(decodeFontData(notoSerifRegularDataUrl));
    boldFont = await pdf.embedFont(decodeFontData(notoSerifBoldDataUrl));
    sans = await pdf.embedFont(decodeFontData(notoSansBoldDataUrl));
  }
  const coverImage = await loadCoverImage(book);
  let coverPdfImage: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (coverImage) {
    try {
      coverPdfImage = coverImage.type === "png" ? await pdf.embedPng(coverImage.data) : await pdf.embedJpg(coverImage.data);
    } catch {
      coverPdfImage = null;
    }
  }
  const width = 612, height = 792, margin = 72, maxWidth = width - margin * 2;
  let page = pdf.addPage([width, height]); let y = height - margin; let pageNumber = 0; let numberPages = false;
  const footer = () => { if (numberPages) page.drawText(String(pageNumber), { x: width / 2 - 3, y: 32, size: 9, font: bodyFont, color: rgb(.35, .39, .45) }); };
  const addPage = () => { footer(); page = pdf.addPage([width, height]); y = height - margin; if (numberPages) pageNumber += 1; };
  const digitSensitive = typography.script === "chinese";
  const drawString = (text: string, options: { x: number; y: number; size: number; font: PDFFont; color: ReturnType<typeof rgb>; opacity?: number; rotate?: ReturnType<typeof degrees> }) => {
    if (!digitSensitive || !/[0-9]/.test(text) || !/[A-Za-z]/.test(text)) { page.drawText(text, options); return; }
    let cursor = options.x;
    for (const run of segmentDigitRuns(text)) {
      page.drawText(run, { ...options, x: cursor });
      cursor += options.font.widthOfTextAtSize(run, options.size);
    }
  };
  const lineFont = (text: string, main: PDFFont, mainKit: CoverageFont | null, fallback: PDFFont | null): PDFFont => {
    if (!fallback || !mainKit || uncoveredShare(text, mainKit) === 0) return main;
    return fallback;
  };
  const drawRuns = (line: string, size: number, bold: boolean, centered: boolean, color: ReturnType<typeof rgb>) => {
    // Only reached for Arabic books, where fallbackFonts is set.
    const fb = fallbackFonts!;
    let mainPdf = bold ? boldFont : bodyFont;
    let mainKit = bodyKit!;
    let altPdf = bold ? fb.bold : fb.regular;
    let altKit = bold ? fb.boldKit : fb.regularKit;
    // A line the main font mostly cannot draw (an English template
    // string in an Arabic book) is laid out in the fallback font, with
    // the main font as its fallback instead.
    if (uncoveredShare(line, mainKit) > .5) { [mainPdf, altPdf] = [altPdf, mainPdf]; [mainKit, altKit] = [altKit, mainKit]; }
    const runs: { text: string; font: PDFFont }[] = [];
    for (const char of line) {
      const useAlt = !mainKit.hasGlyphForCodePoint(char.codePointAt(0)!);
      const font = useAlt ? altPdf : mainPdf;
      const last = runs[runs.length - 1];
      if (last && last.font === font) last.text += char; else runs.push({ text: char, font });
    }
    const widths = runs.map((run) => run.font.widthOfTextAtSize(run.text, size));
    const total = widths.reduce((sum, value) => sum + value, 0);
    if (typography.rtl) {
      let cursor = centered ? (width + total) / 2 : width - margin;
      runs.forEach((run, index) => { cursor -= widths[index]; page.drawText(run.text, { x: cursor, y, size, font: run.font, color }); });
    } else {
      let cursor = centered ? (width - total) / 2 : margin;
      runs.forEach((run, index) => { page.drawText(run.text, { x: cursor, y, size, font: run.font, color }); cursor += widths[index]; });
    }
  };
  const draw = (text: string, size = 11, bold = false, gap = 16, centered = false, color = rgb(.12, .18, .27)) => {
    const font = bold ? boldFont : bodyFont;
    // When most of the text is outside the main font, wrap on the
    // fallback font so line breaks match the glyphs actually drawn.
    const wrapFont = fallbackFonts && bodyKit && uncoveredShare(text, bodyKit) > .5 ? (bold ? fallbackFonts.bold : fallbackFonts.regular) : font;
    for (const line of wrapText(text, wrapFont, size, maxWidth)) {
      if (y < margin + 24) addPage();
      if (fallbackFonts && bodyKit && uncoveredShare(line, bodyKit) > 0) { drawRuns(line, size, bold, centered, color); y -= gap; continue; }
      const x = centered ? (width - font.widthOfTextAtSize(line, size)) / 2 : typography.rtl ? width - margin - font.widthOfTextAtSize(line, size) : margin;
      drawString(line, { x, y, size, font, color }); y -= gap;
    }
    y -= gap * .5;
  };
  manuscript.sections.forEach((section, index) => {
    if (index > 0 && section.pageBreakBefore) { if (section.kind === "chapter" && !numberPages) { numberPages = true; pageNumber = 0; } addPage(); }
    if (section.kind === "cover") {
      if (coverPdfImage) {
        const scale = Math.max(width / coverPdfImage.width, height / coverPdfImage.height);
        const drawnWidth = coverPdfImage.width * scale, drawnHeight = coverPdfImage.height * scale;
        page.drawImage(coverPdfImage, { x: (width - drawnWidth) / 2, y: (height - drawnHeight) / 2, width: drawnWidth, height: drawnHeight });
        if (options.draft) {
          // Diagonal stamp across the middle of the cover art. The old
          // stamp sat in a straight line at the top of the page, exactly
          // where a typeset cover puts its title, and struck through
          // it. The middle band of a cover carries picture, not words:
          // titles sit at the top and author names at the bottom, so a
          // diagonal across the centre stays clear of both.
          const stamp = "DRAFT: NOT FOR PUBLICATION";
          const stampSize = 30;
          const stampFont = lineFont(stamp, sans, bodyKit, fallbackFonts?.sans ?? null);
          const stampWidth = stampFont.widthOfTextAtSize(stamp, stampSize);
          const angle = Math.PI / 6;
          const runX = stampWidth * Math.cos(angle), runY = stampWidth * Math.sin(angle);
          drawString(stamp, { x: (width - runX) / 2, y: (height - runY) / 2, size: stampSize, font: stampFont, color: rgb(.78, .60, .29), opacity: .92, rotate: degrees(30) });
        }
        return;
      }
      page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(.063, .114, .208) });
      page.drawCircle({ x: 142, y: 595, size: 68, borderColor: rgb(.78, .60, .29), borderWidth: 4 });
      page.drawCircle({ x: 222, y: 595, size: 39, borderColor: rgb(.78, .60, .29), borderWidth: 3 });
      page.drawLine({ start: { x: 257, y: 595 }, end: { x: 475, y: 595 }, thickness: 4, color: rgb(.78, .60, .29) });
      [335, 405, 475].forEach((x, i) => page.drawCircle({ x, y: 595 - i * 24, size: 7, color: rgb(.78, .60, .29) }));
      y = 470; const titleSize = book.title.length > 28 ? 34 : 43; for (const line of wrapText(book.title.toUpperCase(), boldFont, titleSize, maxWidth)) { const titleFont = lineFont(line, boldFont, bodyKit, fallbackFonts?.bold ?? null); drawString(line, { x: (width - titleFont.widthOfTextAtSize(line, titleSize)) / 2, y, size: titleSize, font: titleFont, color: rgb(.97, .94, .88) }); y -= titleSize * 1.12; }
      y -= 22; if (book.subtitle) draw(book.subtitle, 16, false, 22, true, rgb(.85, .80, .70));
      const authorLine = book.authorName.toUpperCase(); const authorFont = lineFont(authorLine, sans, bodyKit, fallbackFonts?.sans ?? null);
      drawString(authorLine, { x: (width - authorFont.widthOfTextAtSize(authorLine, 14)) / 2, y: 92, size: 14, font: authorFont, color: rgb(.78, .60, .29) });
      // The designed cover keeps its stamp as a plain line in the empty
      // band above the author name, the same place the DOCX cover puts
      // it. The title and subtitle sit far above this line, so nothing
      // overlaps.
      if (options.draft) { const stamp = "DRAFT: NOT FOR PUBLICATION"; const stampFont = lineFont(stamp, sans, bodyKit, fallbackFonts?.sans ?? null); drawString(stamp, { x: (width - stampFont.widthOfTextAtSize(stamp, 13)) / 2, y: 140, size: 13, font: stampFont, color: rgb(.78, .60, .29) }); }
      if (book.publisherCredit) { const creditFont = lineFont(book.publisherCredit, bodyFont, bodyKit, fallbackFonts?.regular ?? null); drawString(book.publisherCredit, { x: (width - creditFont.widthOfTextAtSize(book.publisherCredit, 9)) / 2, y: 57, size: 9, font: creditFont, color: rgb(.72, .70, .66) }); }
      return;
    }
    const centered = section.kind === "title_page" || section.kind === "part_divider";
    if (centered) y = height * .65;
    draw(section.title, section.kind === "chapter" ? 20 : section.kind === "part_divider" ? 28 : 24, true, section.kind === "part_divider" ? 34 : 27, centered);
    section.paragraphs.forEach((paragraph) => { const heading = /^#{1,6}\s+/.test(paragraph); draw(paragraph, heading ? 14 : 11, heading, heading ? 20 : 16, centered && section.kind !== "title_page"); });
  });
  footer(); return Buffer.from(await pdf.save());
}

export { MIME };

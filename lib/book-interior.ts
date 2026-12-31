import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, setCharacterSpacing, setWordSpacing, type PDFFont, type RGB } from "pdf-lib";
import { AlignmentType, Document, Footer, HeadingLevel, ImageRun, Packer, PageBreak, PageNumber, Paragraph, TableOfContents, TextRun } from "docx";
import notoSansBoldDataUrl from "./fonts/NotoSans-Bold";
import notoSerifBoldDataUrl from "./fonts/NotoSerif-Bold";
import notoSerifRegularDataUrl from "./fonts/NotoSerif-Regular";
import { assembleManuscript, type ManuscriptSection } from "./manuscript";
import type { Book } from "./types";

/* The finished book's interior.
 *
 * The draft export stays the plain working document it has always
 * been (lib/export-renderers). This module renders the FINISHED book
 * only: a real published-book interior with a cover page, a composed
 * title page, a copyright page, a contents page whose page numbers
 * are computed from the laid-out pages (the layout runs twice; the
 * second pass prints the numbers the first pass measured), chapters
 * that open on fresh pages with a designed heading treatment, book
 * body craft (first paragraph flush, following paragraphs indented,
 * justified lines, scene-break ornaments), and quiet running
 * furniture: a header on body pages and a page number at the foot of
 * every body page. Front matter carries no numbers; numbering starts
 * at 1 on the first chapter page.
 *
 * Section order for the finished book: cover, title page, copyright,
 * contents, part dividers and chapters, closing notes, then the
 * synopsis and About the Author as back matter. The manuscript
 * assembler keeps its own front-matter order for every other reader;
 * the reordering lives here, in the finished book's plan.
 *
 * The PDF path is Latin-script only. Arabic and Chinese books keep
 * the previous renderer (see renderPdf in lib/export-renderers):
 * their fallback-font machinery is delicate, and this layout engine
 * has not earned their trust yet. That limit is stated in the PR. */

const NAVY = rgb(0.063, 0.114, 0.208);
const GOLD = rgb(0.784, 0.604, 0.294);
const IVORY = rgb(0.969, 0.941, 0.89);
const INK = rgb(0.13, 0.16, 0.22);
const SLATE = rgb(0.38, 0.42, 0.49);
const FAINT = rgb(0.55, 0.58, 0.63);

/* 6 x 9 inch trim, the standard trade paperback page. */
const PAGE_W = 432;
const PAGE_H = 648;
const MARGIN_X = 50;
const TOP_Y = PAGE_H - 54; /* first baseline zone, PDF coordinates */
const BOTTOM_Y = 58;
const TEXT_W = PAGE_W - MARGIN_X * 2;
const BODY_SIZE = 11;
const BODY_LEADING = 17;
const INDENT = 16;

function decodeFontData(dataUrl: string): Buffer {
  const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Buffer.from(encoded, "base64");
}

interface CoverImageData { data: Buffer; type: "png" | "jpg" }

/* The same cover rules as the draft renderer: the author's own cover
   travels inside the book; any failure falls back to the designed
   cover so a broken reference can never break an export. */
async function loadCoverImage(book: Book): Promise<CoverImageData | null> {
  const url = book.coverImageUrl?.trim();
  if (!url) return null;
  try {
    if (url.startsWith("data:")) {
      const match = /^data:(image\/(?:png|jpeg|jpg));base64,([\s\S]+)$/i.exec(url);
      if (!match) return null;
      return { data: Buffer.from(match[2], "base64"), type: match[1].toLowerCase().includes("png") ? "png" : "jpg" };
    }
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

type FontKey = "serif" | "serifBold" | "sans";

interface TextOp {
  kind: "text";
  text: string;
  x: number;
  y: number; /* baseline, PDF coordinates */
  size: number;
  font: FontKey;
  color: RGB;
  wordSpacing?: number;
  charSpacing?: number;
}
interface LineOp { kind: "line"; x1: number; y1: number; x2: number; y2: number; thickness: number; color: RGB }
interface RectOp { kind: "rect"; x: number; y: number; width: number; height: number; color: RGB }
interface CircleOp { kind: "circle"; x: number; y: number; size: number; borderWidth?: number; borderColor?: RGB; color?: RGB }
type DrawOp = TextOp | LineOp | RectOp | CircleOp | { kind: "coverImage" } | { kind: "designedCover" };

interface PageModel {
  role: "front" | "body";
  opener: boolean; /* chapter / part / back-matter opening page: no running header */
  ops: DrawOp[];
}

interface Fonts { serif: PDFFont; serifBold: PDFFont; sans: PDFFont }

/* Word wrap that reports each line's width and word count, so the
   layout can justify by stretching the spaces between words. A single
   unspaced run wider than the measure is split at character level, as
   in the draft renderer, so no line ever runs off the page. */
interface WrappedLine { text: string; width: number; spaces: number }
function wrapLines(text: string, font: PDFFont, size: number, maxWidth: number, firstWidth = maxWidth): WrappedLine[] {
  const rawWords = text.replace(/^#{1,6}\s+/, "").split(/\s+/).filter(Boolean);
  const words: string[] = [];
  for (const word of rawWords) {
    if (font.widthOfTextAtSize(word, size) <= Math.max(maxWidth, firstWidth)) { words.push(word); continue; }
    let chunk = "";
    for (const char of word) {
      const candidate = chunk + char;
      if (chunk && font.widthOfTextAtSize(candidate, size) > maxWidth) { words.push(chunk); chunk = char; } else chunk = candidate;
    }
    if (chunk) words.push(chunk);
  }
  const lines: WrappedLine[] = [];
  let line = "";
  let limit = firstWidth;
  const flush = () => { if (line) lines.push({ text: line, width: font.widthOfTextAtSize(line, size), spaces: (line.match(/ /g) || []).length }); line = ""; limit = maxWidth; };
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= limit) line = candidate;
    else { flush(); line = word; }
  }
  flush();
  return lines;
}

const SCENE_BREAK = /^(\*\s*){3,}$|^\*\s*\*\s*\*$|^•\s*•\s*•$|^-{3,}$|^§+$/;
function isSceneBreak(paragraph: string): boolean { return SCENE_BREAK.test(paragraph.trim()); }
function isHeadingParagraph(paragraph: string): boolean { return /^#{1,6}\s+/.test(paragraph); }

interface TocEntry { label: string; chapterId: string | null; partTitle: boolean }

interface BookPlan {
  front: ManuscriptSection[]; /* cover, title_page, copyright */
  tocSection: ManuscriptSection;
  body: ManuscriptSection[]; /* part dividers, chapters, closing notes, synopsis, author bio */
  tocEntries: TocEntry[];
}

function planFinishedBook(book: Book): BookPlan {
  const manuscript = assembleManuscript(book);
  const byKind = (kind: ManuscriptSection["kind"]) => manuscript.sections.filter((section) => section.kind === kind);
  const front = [...byKind("cover"), ...byKind("title_page"), ...byKind("copyright")];
  const tocSection = byKind("toc")[0];
  /* The manuscript lists synopsis and bio as front matter; the
     finished book moves them behind the chapters as back matter, so
     the body is assembled in finished-book order explicitly, never
     by filtering the manuscript's own order. */
  const body = [
    ...manuscript.sections.filter((section) => section.kind === "part_divider" || section.kind === "chapter"),
    ...byKind("closing_notes"),
    ...byKind("synopsis"),
    ...byKind("author_bio"),
  ];
  const tocEntries: TocEntry[] = [];
  let part = "";
  for (const chapter of manuscript.chapters) {
    if (chapter.partTitle && chapter.partTitle !== part) { tocEntries.push({ label: chapter.partTitle, chapterId: null, partTitle: true }); part = chapter.partTitle; }
    tocEntries.push({ label: `Chapter ${chapter.chapterNumber}: ${chapter.title}`, chapterId: chapter.id, partTitle: false });
  }
  return { front, tocSection, body, tocEntries };
}

/* ------------------------------------------------------------------ */
/* PDF layout                                                          */
/* ------------------------------------------------------------------ */

class Layout {
  pages: PageModel[] = [];
  private ops: DrawOp[] = [];
  private role: "front" | "body" = "front";
  private opener = false;
  y = TOP_Y; /* current baseline cursor, PDF coordinates */
  chapterStartPages = new Map<string, number>(); /* chapter id -> physical page index */
  chapterStartSections = new Map<string, ManuscriptSection>();

  constructor(private fonts: Fonts, private book: Book) {}

  private startPage(role: "front" | "body", opener: boolean) {
    this.ops = [];
    this.role = role;
    this.opener = opener;
    this.y = TOP_Y;
    this.pages.push({ role, opener, ops: this.ops });
  }
  get pageIndex() { return this.pages.length - 1; }
  private spaceLeft() { return this.y - BOTTOM_Y; }

  private text(text: string, x: number, size: number, font: FontKey, color: RGB, extra: Partial<TextOp> = {}) {
    this.ops.push({ kind: "text", text, x, y: this.y, size, font, color, ...extra });
  }
  private centered(text: string, size: number, font: FontKey, color: RGB, extra: Partial<TextOp> = {}) {
    const f = this.fonts[font];
    this.text(text, (PAGE_W - f.widthOfTextAtSize(text, size)) / 2, size, font, color, extra);
  }
  private line(x1: number, x2: number, thickness: number, color: RGB, y = this.y) {
    this.ops.push({ kind: "line", x1, y1: y, x2, y2: y, thickness, color });
  }

  coverPage(hasImage: boolean) {
    this.startPage("front", true);
    if (hasImage) { this.ops.push({ kind: "coverImage" }); return; }
    this.ops.push({ kind: "designedCover" });
  }

  titlePage(section: ManuscriptSection) {
    this.startPage("front", true);
    const book = this.book;
    /* Title block centred in the upper half. */
    this.y = PAGE_H * 0.68;
    const titleLines = wrapLines(book.title, this.fonts.serifBold, 27, TEXT_W - 20);
    for (const line of titleLines) { this.centered(line.text, 27, "serifBold", NAVY); this.y -= 32; }
    if (book.subtitle) {
      this.y -= 8;
      for (const line of wrapLines(book.subtitle, this.fonts.serif, 13.5, TEXT_W - 40)) { this.centered(line.text, 13.5, "serif", SLATE); this.y -= 19; }
    }
    this.y -= 16;
    this.line(PAGE_W / 2 - 24, PAGE_W / 2 + 24, 1.6, GOLD);
    /* Author name in the lower third, publisher credit at the foot. */
    const author = book.authorName.toUpperCase();
    this.y = 168;
    this.centered(author, 11.5, "sans", GOLD, { charSpacing: 1.6 });
    if (book.publisherCredit) { this.y = 66; this.centered(book.publisherCredit, 8.5, "serif", FAINT); }
    void section;
  }

  copyrightPage(section: ManuscriptSection) {
    this.startPage("front", true);
    /* The copyright block sits low on the page, small and plain:
       title, the author's own copyright words, the publisher credit
       when there is one, and the Clarity Loop line. No invented
       legal claims beyond what the book itself carries. */
    const lines: { text: string; size: number; font: FontKey; color: RGB; gap: number }[] = [];
    lines.push({ text: this.book.title, size: 10.5, font: "serifBold", color: INK, gap: 15 });
    lines.push({ text: `by ${this.book.authorName}`, size: 9.5, font: "serif", color: INK, gap: 20 });
    for (const paragraph of section.paragraphs) {
      if (!paragraph.trim()) continue;
      for (const line of wrapLines(paragraph, this.fonts.serif, 9, TEXT_W - 90)) lines.push({ text: line.text, size: 9, font: "serif", color: INK, gap: 13 });
      lines.push({ text: "", size: 9, font: "serif", color: INK, gap: 7 });
    }
    lines.push({ text: "Published with Clarity Loop.", size: 9, font: "serif", color: SLATE, gap: 13 });
    this.y = 96 + lines.reduce((sum, line) => sum + line.gap, 0);
    for (const line of lines) { if (line.text) this.text(line.text, MARGIN_X, line.size, line.font, line.color); this.y -= line.gap; }
  }

  contentsPage(entries: TocEntry[], numbers: Map<string, number> | null) {
    this.startPage("front", true);
    this.y = TOP_Y - 6;
    this.text("Contents", MARGIN_X, 21, "serifBold", NAVY);
    this.y -= 12;
    this.line(MARGIN_X, MARGIN_X + 36, 1.6, GOLD);
    this.y -= 30;
    const numberColumn = TEXT_W - 34; /* page numbers right-align ending at MARGIN_X + TEXT_W */
    for (const entry of entries) {
      if (this.spaceLeft() < 20) { this.startPage("front", false); this.y = TOP_Y - 6; }
      if (entry.partTitle) {
        this.y -= 8;
        this.text(entry.label.toUpperCase(), MARGIN_X, 9, "sans", GOLD, { charSpacing: 1.2 });
        this.y -= 22;
        continue;
      }
      const size = 11;
      const numberText = entry.chapterId && numbers ? String(numbers.get(entry.chapterId) ?? "") : "00";
      const numberWidth = this.fonts.serif.widthOfTextAtSize(numberText, size);
      let label = entry.label;
      while (label.length > 4 && this.fonts.serif.widthOfTextAtSize(label, size) > numberColumn - 26) label = `${label.slice(0, -2).trimEnd()}…`;
      const labelWidth = this.fonts.serif.widthOfTextAtSize(label, size);
      this.text(label, MARGIN_X, size, "serif", INK);
      /* Dot leaders fill the space between the label and the number. */
      const dotsStart = MARGIN_X + labelWidth + 6;
      const dotsEnd = MARGIN_X + TEXT_W - numberWidth - 6;
      if (dotsEnd > dotsStart) {
        const dotWidth = this.fonts.serif.widthOfTextAtSize(".", size);
        const count = Math.max(0, Math.floor((dotsEnd - dotsStart) / dotWidth));
        if (count > 2) this.text(".".repeat(count), dotsStart, size, "serif", FAINT);
      }
      this.text(numberText, MARGIN_X + TEXT_W - numberWidth, size, "serif", INK);
      this.y -= 21;
    }
  }

  partDivider(section: ManuscriptSection) {
    this.startPage("body", true);
    this.y = PAGE_H * 0.6;
    const lines = wrapLines(section.title, this.fonts.serifBold, 25, TEXT_W - 30);
    for (const line of lines) { this.centered(line.text, 25, "serifBold", NAVY); this.y -= 30; }
    this.y -= 10;
    this.line(PAGE_W / 2 - 24, PAGE_W / 2 + 24, 1.6, GOLD);
    const note = section.paragraphs[0];
    if (note) {
      this.y -= 26;
      for (const line of wrapLines(note, this.fonts.serif, 11.5, TEXT_W - 60)) { this.centered(line.text, 11.5, "serif", SLATE); this.y -= 17; }
    }
  }

  /* A chapter or back-matter opening: gold label (chapters only),
     serif title, gold rule, then the body. */
  openingHead(section: ManuscriptSection, label: string | null) {
    this.startPage("body", true);
    this.y = TOP_Y - 26;
    if (label) { this.text(label, MARGIN_X, 9.5, "sans", GOLD, { charSpacing: 2 }); this.y -= 26; }
    const titleText = section.kind === "chapter" && section.chapter ? section.chapter.title : section.title;
    for (const line of wrapLines(titleText, this.fonts.serifBold, 22, TEXT_W)) { this.text(line.text, MARGIN_X, 22, "serifBold", NAVY); this.y -= 27; }
    this.y -= 4;
    this.line(MARGIN_X, MARGIN_X + 36, 1.6, GOLD);
    this.y -= 30;
  }

  private bodyParagraph(text: string, first: boolean) {
    const indent = first ? 0 : INDENT;
    /* Only the first line carries the indent's narrower measure. */
    const rebuilt = wrapLines(text, this.fonts.serif, BODY_SIZE, TEXT_W, TEXT_W - indent);
    let offset = 0;
    while (offset < rebuilt.length) {
      const remaining = rebuilt.length - offset;
      const fit = Math.floor((this.spaceLeft() + 4) / BODY_LEADING);
      if (fit <= 0) { this.startPage("body", false); continue; }
      let take = Math.min(fit, remaining);
      /* Widow and orphan control: never leave one line behind or
         carry one line over. */
      if (remaining - take === 1) take -= 1;
      if (take === 1 && remaining > 1) { this.startPage("body", false); continue; }
      if (take <= 0) { this.startPage("body", false); continue; }
      for (let i = 0; i < take; i += 1) {
        const line = rebuilt[offset + i];
        const isFirst = offset + i === 0;
        const isLast = offset + i === rebuilt.length - 1;
        const x = MARGIN_X + (isFirst ? indent : 0);
        const available = TEXT_W - (isFirst ? indent : 0);
        let wordSpacing = 0;
        if (!isLast && line.spaces > 0) {
          const extra = (available - line.width) / line.spaces;
          if (extra > 0 && extra <= 3.4) wordSpacing = extra;
        }
        this.text(line.text, x, BODY_SIZE, "serif", INK, wordSpacing ? { wordSpacing } : {});
        this.y -= BODY_LEADING;
      }
      offset += take;
      if (offset < rebuilt.length) this.startPage("body", false);
    }
  }

  private subHeading(text: string, nextBlockLines: number) {
    const needed = 14 + 6 + Math.min(2, nextBlockLines) * BODY_LEADING;
    if (this.spaceLeft() < needed) this.startPage("body", false);
    this.y -= 12;
    for (const line of wrapLines(text, this.fonts.serifBold, 12.5, TEXT_W)) { this.text(line.text, MARGIN_X, 12.5, "serifBold", NAVY); this.y -= 18; }
    this.y -= 4;
  }

  private ornament() {
    if (this.spaceLeft() < BODY_LEADING * 2) this.startPage("body", false);
    this.y -= 8;
    this.centered("•   •   •", 10, "serif", GOLD);
    this.y -= BODY_LEADING + 6;
  }

  bodySection(section: ManuscriptSection) {
    if (section.kind === "chapter" && section.chapter) {
      this.openingHead(section, `Chapter ${section.chapter.chapterNumber}`);
      this.chapterStartPages.set(section.chapter.id, this.pageIndex);
      this.chapterStartSections.set(section.chapter.id, section);
    } else if (section.kind === "part_divider") {
      this.partDivider(section);
      return;
    } else {
      this.openingHead(section, null);
    }
    let first = true;
    const paragraphs = section.paragraphs;
    paragraphs.forEach((paragraph, index) => {
      if (isSceneBreak(paragraph)) { this.ornament(); first = true; return; }
      if (isHeadingParagraph(paragraph)) {
        const next = paragraphs[index + 1];
        const nextLines = next && !isSceneBreak(next) && !isHeadingParagraph(next) ? wrapLines(next, this.fonts.serif, BODY_SIZE, TEXT_W).length : 0;
        this.subHeading(paragraph.replace(/^#{1,6}\s+/, ""), nextLines);
        first = true;
        return;
      }
      this.bodyParagraph(paragraph, first);
      first = false;
    });
  }
}

function paginate(book: Book, fonts: Fonts, plan: BookPlan, hasCover: boolean, tocNumbers: Map<string, number> | null) {
  const layout = new Layout(fonts, book);
  for (const section of plan.front) {
    if (section.kind === "cover") layout.coverPage(hasCover);
    else if (section.kind === "title_page") layout.titlePage(section);
    else if (section.kind === "copyright") layout.copyrightPage(section);
  }
  layout.contentsPage(plan.tocEntries, tocNumbers);
  for (const section of plan.body) layout.bodySection(section);
  return layout;
}

export async function renderFinishedPdf(book: Book): Promise<Buffer> {
  const plan = planFinishedBook(book);
  const pdf = await PDFDocument.create();
  pdf.setTitle(book.title);
  pdf.setAuthor(book.authorName);
  pdf.setSubject(book.subtitle);
  pdf.registerFontkit(fontkit);
  /* Full embedded font programs, never subsets: the rule the
     readable-PDF work established, kept here. */
  const fonts: Fonts = {
    serif: await pdf.embedFont(decodeFontData(notoSerifRegularDataUrl)),
    serifBold: await pdf.embedFont(decodeFontData(notoSerifBoldDataUrl)),
    sans: await pdf.embedFont(decodeFontData(notoSansBoldDataUrl)),
  };
  const coverImage = await loadCoverImage(book);
  let coverPdfImage: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (coverImage) {
    try {
      coverPdfImage = coverImage.type === "png" ? await pdf.embedPng(coverImage.data) : await pdf.embedJpg(coverImage.data);
    } catch {
      coverPdfImage = null;
    }
  }

  /* Pass 1 measures where every chapter starts; pass 2 prints the
     contents page with those real numbers. The contents page count
     cannot change between passes: every entry is one line (long
     labels are shortened to fit), and the page-number column has a
     fixed reserved width. */
  const first = paginate(book, fonts, plan, Boolean(coverPdfImage), null);
  const bodyStart = first.pages.findIndex((page) => page.role === "body");
  const displayNumbers = new Map<string, number>();
  for (const [chapterId, pageIndex] of first.chapterStartPages) displayNumbers.set(chapterId, pageIndex - bodyStart + 1);
  const layout = paginate(book, fonts, plan, Boolean(coverPdfImage), displayNumbers);
  if (layout.pages.length !== first.pages.length) throw new Error("Contents page count changed between layout passes.");

  layout.pages.forEach((model, index) => {
    const page = pdf.addPage([PAGE_W, PAGE_H]);
    const displayNumber = index - bodyStart + 1;
    for (const op of model.ops) {
      if (op.kind === "text") {
        const font = fonts[op.font];
        if (op.wordSpacing) page.pushOperators(setWordSpacing(op.wordSpacing));
        if (op.charSpacing) page.pushOperators(setCharacterSpacing(op.charSpacing));
        page.drawText(op.text, { x: op.x, y: op.y, size: op.size, font, color: op.color });
        if (op.wordSpacing) page.pushOperators(setWordSpacing(0));
        if (op.charSpacing) page.pushOperators(setCharacterSpacing(0));
      } else if (op.kind === "line") {
        page.drawLine({ start: { x: op.x1, y: op.y1 }, end: { x: op.x2, y: op.y2 }, thickness: op.thickness, color: op.color });
      } else if (op.kind === "rect") {
        page.drawRectangle({ x: op.x, y: op.y, width: op.width, height: op.height, color: op.color });
      } else if (op.kind === "circle") {
        page.drawCircle({ x: op.x, y: op.y, size: op.size, borderWidth: op.borderWidth, borderColor: op.borderColor, color: op.color });
      } else if (op.kind === "coverImage") {
        if (coverPdfImage) {
          const scale = Math.max(PAGE_W / coverPdfImage.width, PAGE_H / coverPdfImage.height);
          const drawnWidth = coverPdfImage.width * scale;
          const drawnHeight = coverPdfImage.height * scale;
          page.drawImage(coverPdfImage, { x: (PAGE_W - drawnWidth) / 2, y: (PAGE_H - drawnHeight) / 2, width: drawnWidth, height: drawnHeight });
        }
      } else if (op.kind === "designedCover") {
        drawDesignedCover(page, book, fonts);
      }
    }
    if (model.role === "body") {
      if (!model.opener) {
        const headerY = PAGE_H - 34;
        page.drawText(book.title, { x: MARGIN_X, y: headerY, size: 7.5, font: fonts.sans, color: FAINT });
        const authorWidth = fonts.sans.widthOfTextAtSize(book.authorName.toUpperCase(), 7.5);
        page.drawText(book.authorName.toUpperCase(), { x: PAGE_W - MARGIN_X - authorWidth, y: headerY, size: 7.5, font: fonts.sans, color: FAINT });
        page.drawLine({ start: { x: MARGIN_X, y: headerY - 7 }, end: { x: PAGE_W - MARGIN_X, y: headerY - 7 }, thickness: 0.6, color: rgb(0.85, 0.83, 0.78) });
      }
      const numberText = String(displayNumber);
      page.drawText(numberText, { x: (PAGE_W - fonts.serif.widthOfTextAtSize(numberText, 9.5)) / 2, y: 30, size: 9.5, font: fonts.serif, color: SLATE });
    }
  });
  return Buffer.from(await pdf.save());
}

function drawDesignedCover(page: ReturnType<PDFDocument["addPage"]>, book: Book, fonts: Fonts) {
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: NAVY });
  /* The Quiet Studio loop-rings mark, carried from the app's cover. */
  page.drawCircle({ x: 104, y: 478, size: 50, borderColor: GOLD, borderWidth: 3.4 });
  page.drawCircle({ x: 162, y: 478, size: 29, borderColor: GOLD, borderWidth: 2.6 });
  page.drawLine({ start: { x: 187, y: 478 }, end: { x: 348, y: 478 }, thickness: 3.4, color: GOLD });
  [245, 296, 347].forEach((x, i) => page.drawCircle({ x, y: 478 - i * 19, size: 5.4, color: GOLD }));
  let y = 372;
  const titleSize = book.title.length > 28 ? 30 : 37;
  for (const line of wrapLines(book.title.toUpperCase(), fonts.serifBold, titleSize, TEXT_W)) {
    page.drawText(line.text, { x: (PAGE_W - fonts.serifBold.widthOfTextAtSize(line.text, titleSize)) / 2, y, size: titleSize, font: fonts.serifBold, color: IVORY });
    y -= titleSize * 1.14;
  }
  if (book.subtitle) {
    y -= 14;
    for (const line of wrapLines(book.subtitle, fonts.serif, 13.5, TEXT_W - 30)) {
      page.drawText(line.text, { x: (PAGE_W - fonts.serif.widthOfTextAtSize(line.text, 13.5)) / 2, y, size: 13.5, font: fonts.serif, color: rgb(0.85, 0.8, 0.7) });
      y -= 19;
    }
  }
  const author = book.authorName.toUpperCase();
  page.drawText(author, { x: (PAGE_W - fonts.sans.widthOfTextAtSize(author, 12)) / 2, y: 74, size: 12, font: fonts.sans, color: GOLD });
  if (book.publisherCredit) {
    page.drawText(book.publisherCredit, { x: (PAGE_W - fonts.serif.widthOfTextAtSize(book.publisherCredit, 8)) / 2, y: 46, size: 8, font: fonts.serif, color: rgb(0.72, 0.7, 0.66) });
  }
}

/* ------------------------------------------------------------------ */
/* DOCX                                                                */
/* ------------------------------------------------------------------ */

const DOCX_NAVY = "101D35";
const DOCX_GOLD = "C89A4B";
const DOCX_INK = "21293A";
const DOCX_SLATE = "5D6675";
const DOCX_FONT = "Georgia";

function docxBodyParagraph(text: string, options: { first?: boolean; rtl?: boolean } = {}): Paragraph {
  return new Paragraph({
    alignment: options.rtl ? AlignmentType.RIGHT : AlignmentType.JUSTIFIED,
    bidirectional: Boolean(options.rtl),
    children: [new TextRun({ text, size: 22, font: DOCX_FONT, color: DOCX_INK, rightToLeft: options.rtl })],
    spacing: { line: 360, after: 0 },
    indent: options.first ? undefined : { firstLine: 360 },
    widowControl: true,
  });
}

function docxSceneBreak(): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 160, after: 160 },
    children: [new TextRun({ text: "•   •   •", size: 20, font: DOCX_FONT, color: DOCX_GOLD })],
  });
}

export async function renderFinishedDocx(book: Book, options: { rtl?: boolean } = {}): Promise<Buffer> {
  const plan = planFinishedBook(book);
  const coverImage = await loadCoverImage(book);
  const front: (Paragraph | TableOfContents)[] = [];
  const body: (Paragraph | TableOfContents)[] = [];

  for (const section of plan.front) {
    if (section.kind === "cover") {
      if (coverImage) {
        front.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: coverImage.type, data: coverImage.data, transformation: { width: 432, height: 648 } })] }));
      } else {
        front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 2880 }, children: [new TextRun({ text: book.title.toUpperCase(), bold: true, size: 44, font: DOCX_FONT, color: DOCX_NAVY })] }));
        if (book.subtitle) front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 240 }, children: [new TextRun({ text: book.subtitle, size: 26, font: DOCX_FONT, color: DOCX_SLATE })] }));
        front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1440 }, children: [new TextRun({ text: book.authorName.toUpperCase(), bold: true, size: 22, font: DOCX_FONT, color: DOCX_GOLD })] }));
      }
      front.push(new Paragraph({ children: [new PageBreak()] }));
    } else if (section.kind === "title_page") {
      front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 2400 }, children: [new TextRun({ text: book.title, bold: true, size: 54, font: DOCX_FONT, color: DOCX_NAVY })] }));
      if (book.subtitle) front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 300 }, children: [new TextRun({ text: book.subtitle, size: 27, font: DOCX_FONT, color: DOCX_SLATE })] }));
      front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1800 }, children: [new TextRun({ text: book.authorName, size: 24, font: DOCX_FONT, color: DOCX_INK })] }));
      if (book.publisherCredit) front.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 240 }, children: [new TextRun({ text: book.publisherCredit, size: 17, font: DOCX_FONT, color: DOCX_SLATE })] }));
      front.push(new Paragraph({ children: [new PageBreak()] }));
    } else if (section.kind === "copyright") {
      front.push(new Paragraph({ spacing: { before: 4320 }, children: [new TextRun({ text: book.title, bold: true, size: 19, font: DOCX_FONT, color: DOCX_INK })] }));
      front.push(new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: `by ${book.authorName}`, size: 18, font: DOCX_FONT, color: DOCX_INK })] }));
      for (const paragraph of section.paragraphs) {
        if (!paragraph.trim()) continue;
        front.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: paragraph, size: 18, font: DOCX_FONT, color: DOCX_INK })] }));
      }
      front.push(new Paragraph({ children: [new TextRun({ text: "Published with Clarity Loop.", size: 18, font: DOCX_FONT, color: DOCX_SLATE })] }));
    }
  }

  /* Contents: a real Word table-of-contents field. Word and the
     other editors fill in the entries and page numbers when the
     field is updated (right-click, Update Field); the file cannot
     carry finished numbers of its own, and this build does not fake
     them with typed numbers that would go stale on the first edit.
     It sits in the front section, so the body section's page numbers
     start at 1 on the first chapter page, as in the PDF. */
  front.push(new Paragraph({ pageBreakBefore: true, spacing: { after: 240 }, children: [new TextRun({ text: "Contents", bold: true, size: 32, font: DOCX_FONT, color: DOCX_NAVY })] }));
  front.push(new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-1" }));

  let firstBodySection = true;
  const pushBodySection = (section: ManuscriptSection) => {
    /* The body section itself opens on a fresh page, so its first
       section must not also demand a page break: that pair would
       leave a blank page at the front of the body. */
    const breakBefore = !firstBodySection;
    firstBodySection = false;
    if (section.kind === "part_divider") {
      body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: breakBefore, alignment: AlignmentType.CENTER, spacing: { before: 2400, after: 200 }, children: [new TextRun({ text: section.title, bold: true, size: 40, font: DOCX_FONT, color: DOCX_NAVY })] }));
      const note = section.paragraphs[0];
      if (note) body.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: note, size: 22, font: DOCX_FONT, color: DOCX_SLATE })] }));
      return;
    }
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: breakBefore, spacing: { before: 480, after: 300 }, keepNext: true, children: [new TextRun({ text: section.title, bold: true, size: 32, font: DOCX_FONT, color: DOCX_NAVY })] }));
    let first = true;
    for (const paragraph of section.paragraphs) {
      if (isSceneBreak(paragraph)) { body.push(docxSceneBreak()); first = true; continue; }
      if (isHeadingParagraph(paragraph)) {
        body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 100 }, keepNext: true, children: [new TextRun({ text: paragraph.replace(/^#{1,6}\s+/, ""), bold: true, size: 25, font: DOCX_FONT, color: DOCX_NAVY })] }));
        first = true;
        continue;
      }
      body.push(docxBodyParagraph(paragraph, { first, rtl: options.rtl }));
      first = false;
    }
  };
  for (const section of plan.body) pushBodySection(section);

  const pageSetup = {
    size: { width: 8640, height: 12960 }, /* 6 x 9 inches in twips */
    margin: { top: 1080, right: 1008, bottom: 1080, left: 1008 },
  };
  const document = new Document({
    creator: book.authorName,
    title: book.title,
    description: book.subtitle,
    styles: { default: { document: { run: { font: DOCX_FONT, size: 22, color: DOCX_INK }, paragraph: { spacing: { line: 360 } } } } },
    sections: [
      { properties: { page: pageSetup }, children: front },
      {
        properties: { page: { ...pageSetup, pageNumbers: { start: 1 } } },
        footers: {
          default: new Footer({
            children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ size: 18, font: DOCX_FONT, color: DOCX_SLATE, children: [PageNumber.CURRENT] })] })],
          }),
        },
        children: body,
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(document));
}

import { countWords } from "./book-budget";
import type { Chapter, UploadedManuscript, UploadedManuscriptChapter } from "./types";

/**
 * Manuscript intake for the Upload Manuscript creation path.
 *
 * The file is read in the author's browser. Plain text and Markdown are read
 * directly; DOCX text is extracted with mammoth (the standard browser DOCX
 * reader; the project previously had only the `docx` writer, which cannot
 * read files). PDF and EPUB are refused at pick time with plain words,
 * because this stack has no reliable in-browser reader for them, and the
 * studio will not pretend to have read a file it has not read.
 *
 * Size limits, stated on the upload screen and enforced here: the file may
 * be at most 10 MB, and the text taken from it at most 600,000 characters
 * (about 100,000 words). Books are stored in the browser, and the manuscript
 * is kept twice over (the preserved original plus the working chapters), so
 * the text limit is what keeps a real book storable on a phone.
 */
export const MAX_MANUSCRIPT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_MANUSCRIPT_TEXT_CHARS = 600_000;
export const MANUSCRIPT_LIMIT_WORDS = "about 100,000 words";

export type ManuscriptFormat = UploadedManuscript["format"];

export class ManuscriptIntakeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManuscriptIntakeError";
  }
}

const FORMAT_LABELS: Record<ManuscriptFormat, string> = { txt: "Text", md: "Markdown", docx: "Word (DOCX)" };

export function manuscriptFormatLabel(format: ManuscriptFormat): string {
  return FORMAT_LABELS[format];
}

/** What kind of file is this, by name? Null when the studio cannot read it. */
export function manuscriptFileFormat(fileName: string): ManuscriptFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "md";
  if (lower.endsWith(".docx")) return "docx";
  return null;
}

/** The plain refusal for a file the studio cannot read, or null when it can. */
export function manuscriptFileRefusal(fileName: string): string | null {
  if (manuscriptFileFormat(fileName)) return null;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".pdf")) {
    return "PDF files cannot be read in the studio yet. Save the manuscript as a Word document (.docx), a text file (.txt), or Markdown (.md) and upload that instead. Nothing was created from this file.";
  }
  if (lower.endsWith(".epub")) {
    return "EPUB files cannot be read in the studio yet. Save the manuscript as a Word document (.docx), a text file (.txt), or Markdown (.md) and upload that instead. Nothing was created from this file.";
  }
  if (lower.endsWith(".doc")) {
    return "Old Word files (.doc) cannot be read in the studio. Save the manuscript as .docx, .txt, or .md and upload that instead. Nothing was created from this file.";
  }
  return "That file type cannot be read in the studio. Upload a Word document (.docx), a text file (.txt), or Markdown (.md). Nothing was created from this file.";
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, "twenty-one": 21, "twenty-two": 22, "twenty-three": 23,
  "twenty-four": 24, "twenty-five": 25, "twenty-six": 26, "twenty-seven": 27, "twenty-eight": 28,
  "twenty-nine": 29, thirty: 30,
};

const NAMED_SECTIONS = ["prologue", "epilogue", "introduction", "conclusion", "foreword", "preface", "afterword", "acknowledgements", "acknowledgments"];

interface HeadingMatch {
  title: string;
}

/**
 * Is this line a chapter heading? Recognizes "Chapter 3", "Chapter Three:
 * The River", Markdown "# ..." and "## ..." headings, and named sections
 * standing on their own line (Prologue, Epilogue, and friends). A heading
 * must be a short line; a long line that happens to start with "Chapter" is
 * body text.
 */
export function matchChapterHeading(rawLine: string): HeadingMatch | null {
  const line = rawLine.trim();
  if (!line || line.length > 120) return null;

  const markdown = /^#{1,2}\s+(.+)$/.exec(line);
  const text = (markdown ? markdown[1] : line).trim();

  const chapter = /^chapter\s+(\d{1,3}|[a-z][a-z-]*)\b\s*(?:[:.\u2014\u2013-]\s*)?(.*)$/i.exec(text);
  if (chapter) {
    const token = chapter[1].toLowerCase();
    const isNumber = /^\d+$/.test(token) || token in NUMBER_WORDS;
    if (isNumber) {
      const rest = chapter[2].trim();
      return { title: rest || text };
    }
  }

  const named = new RegExp(`^(${NAMED_SECTIONS.join("|")})\\b\\s*(?:[:.\\u2014\\u2013-]\\s*)?(.*)$`, "i").exec(text);
  if (named && (markdown || line.split(/\s+/).length <= 8)) {
    const rest = named[2].trim();
    const name = named[1].charAt(0).toUpperCase() + named[1].slice(1).toLowerCase();
    return { title: rest ? `${name}: ${rest}` : name };
  }

  if (markdown) return { title: text };
  return null;
}

export interface SplitResult {
  chapters: UploadedManuscriptChapter[];
  notices: string[];
  skipped: string[];
}

/**
 * Split extracted manuscript text into chapters on the headings found in
 * it. Text before the first heading becomes an opening chapter when it has
 * real substance (40 words or more); a shorter scrap is reported as skipped
 * instead of being dressed up as a chapter. With no headings at all, the
 * whole text goes into one opening chapter and the report says so plainly.
 */
export function splitManuscriptIntoChapters(text: string): SplitResult {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const found: { title: string; lines: string[] }[] = [];
  const preamble: string[] = [];
  let current: { title: string; lines: string[] } | null = null;

  for (const line of lines) {
    const heading = matchChapterHeading(line);
    if (heading) {
      current = { title: heading.title, lines: [] };
      found.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }

  const notices: string[] = [];
  const skipped: string[] = [];
  const chapters: UploadedManuscriptChapter[] = [];

  const preambleText = preamble.join("\n").trim();
  const preambleWords = countWords(preambleText);
  if (preambleText && found.length) {
    if (preambleWords >= 40) {
      chapters.push({ title: "Opening Pages", content: preambleText });
      notices.push("The writing before the first chapter heading was kept as an opening chapter, Opening Pages.");
    } else {
      skipped.push(`The ${preambleWords} word${preambleWords === 1 ? "" : "s"} before the first chapter heading (usually the title page lines) were not made into a chapter. They are still in the preserved original.`);
    }
  }

  for (const chapter of found) {
    const content = chapter.lines.join("\n").trim();
    if (!content) notices.push(`"${chapter.title}" has a heading but no writing under it yet, so it was kept as an empty chapter.`);
    chapters.push({ title: chapter.title, content });
  }

  if (!found.length) {
    const whole = text.trim();
    chapters.push({ title: "Opening Chapter", content: whole });
    notices.push("No chapter headings were found, so the whole manuscript was placed in one opening chapter. You can split it into chapters in the studio.");
  } else {
    notices.unshift(`Found ${found.length} chapter heading${found.length === 1 ? "" : "s"}.`);
  }

  return { chapters, notices, skipped };
}

/**
 * Turn extracted text into a full intake record, or throw a
 * ManuscriptIntakeError with the plain words the author should see.
 */
export function parseManuscriptText(text: string, fileName: string, format: ManuscriptFormat): UploadedManuscript {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  if (normalized.length > MAX_MANUSCRIPT_TEXT_CHARS) {
    throw new ManuscriptIntakeError(
      `This manuscript is too large for the studio. The text taken from it is ${normalized.length.toLocaleString()} characters, and the limit is ${MAX_MANUSCRIPT_TEXT_CHARS.toLocaleString()} characters (${MANUSCRIPT_LIMIT_WORDS}), because books are stored in your browser. Split the manuscript or trim it and upload again. Nothing was created from this file.`,
    );
  }
  if (!normalized.trim()) {
    throw new ManuscriptIntakeError("No readable text was found in that file. Check that the file holds the manuscript text and upload it again. Nothing was created from this file.");
  }
  const { chapters, notices, skipped } = splitManuscriptIntoChapters(normalized);
  return {
    fileName,
    format,
    text: normalized.trim(),
    wordCount: countWords(normalized),
    chapters,
    notices,
    skipped,
  };
}

/** Extract the raw text of a DOCX file. Accepts an ArrayBuffer in the
 * browser and a Node Buffer in tests; mammoth wants a different option key
 * for each. */
export async function extractDocxText(data: ArrayBuffer | Uint8Array): Promise<string> {
  const mammoth = await import("mammoth");
  const result = typeof Buffer !== "undefined" && (Buffer.isBuffer(data) || data instanceof Uint8Array)
    ? await mammoth.extractRawText({ buffer: Buffer.isBuffer(data) ? data : Buffer.from(data as Uint8Array) })
    : await mammoth.extractRawText({ arrayBuffer: data as ArrayBuffer });
  return result.value;
}

/**
 * Read a manuscript file the author picked, in the browser. Returns the
 * intake record (text preserved, chapters split, structure report) or
 * throws a ManuscriptIntakeError whose message is ready to show the author.
 */
export async function readManuscriptFile(file: File): Promise<UploadedManuscript> {
  const refusal = manuscriptFileRefusal(file.name);
  if (refusal) throw new ManuscriptIntakeError(refusal);
  if (file.size > MAX_MANUSCRIPT_FILE_BYTES) {
    throw new ManuscriptIntakeError(
      `That file is ${(file.size / (1024 * 1024)).toFixed(1)} MB, and the upload limit is ${MAX_MANUSCRIPT_FILE_BYTES / (1024 * 1024)} MB. Save a smaller copy of the manuscript and upload it again. Nothing was created from this file.`,
    );
  }
  const format = manuscriptFileFormat(file.name) as ManuscriptFormat;
  let text: string;
  try {
    text = format === "docx" ? await extractDocxText(await file.arrayBuffer()) : await file.text();
  } catch {
    throw new ManuscriptIntakeError("That file could not be read. It may be damaged, or it may not be the file type its name claims. Save a fresh copy and upload it again. Nothing was created from this file.");
  }
  return parseManuscriptText(text, file.name, format);
}

/**
 * Build real Chapter records from an uploaded manuscript. The author's own
 * words are the content; targets are set to the words already written, so
 * the studio's completion math treats a written chapter as written.
 */
export function buildUploadedChapters(manuscript: UploadedManuscript, bookId: string, wordsPerPage: number): Chapter[] {
  const perPage = Math.max(1, Math.round(wordsPerPage) || 275);
  const now = new Date().toISOString();
  return manuscript.chapters.map((chapter, index) => {
    const words = countWords(chapter.content);
    const firstLine = chapter.content.split("\n").map((line) => line.trim()).find(Boolean) || "";
    return {
      id: `${bookId}-chapter-${index + 1}`,
      bookId,
      chapterNumber: index + 1,
      title: chapter.title,
      selectedTitle: chapter.title,
      titleLocked: true,
      summary: firstLine.slice(0, 200),
      outline: [],
      openingStyle: "observation" as const,
      content: chapter.content,
      targetWordCount: Math.max(words, 1),
      actualWordCount: words,
      cleanWordCount: words,
      estimatedPages: Math.max(1, Math.ceil(words / perPage)),
      qualityFlags: [],
      qualityScore: 100,
      status: words ? ("drafted" as const) : ("pending" as const),
      locked: false,
      createdAt: now,
      updatedAt: now,
    };
  });
}

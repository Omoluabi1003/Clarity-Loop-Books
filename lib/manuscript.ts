import { publishingPackageFor } from "./author-success";
import { analyzeBookQuality, cleanManuscriptContent, normalizeForComparison } from "./quality";
import type { Book, Chapter } from "./types";

export interface ManuscriptSection {
  kind: "cover" | "title_page" | "copyright" | "synopsis" | "author_bio" | "toc" | "part_divider" | "chapter" | "closing_notes";
  title: string;
  paragraphs: string[];
  chapter?: Chapter;
  pageBreakBefore?: boolean;
}

export interface AssembledManuscript {
  bookId: string;
  title: string;
  authorName: string;
  sections: ManuscriptSection[];
  chapters: Chapter[];
  missingChapterNumbers: number[];
}

export function orderedChapters(book: Book): Chapter[] {
  return [...book.chapters].sort((a, b) => a.chapterNumber - b.chapterNumber || a.id.localeCompare(b.id));
}

export function findMissingChapterNumbers(book: Book): number[] {
  const present = new Set(book.chapters.map((chapter) => chapter.chapterNumber));
  return Array.from({ length: book.chapterCount }, (_, index) => index + 1).filter((number) => !present.has(number));
}

export function contentParagraphs(content: string): string[] {
  return content.replace(/\r\n/g, "\n").split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
}

function cleanCanonicalChapters(book: Book): Chapter[] {
  const analysis = analyzeBookQuality(book);
  const paragraphCounts = new Map<string, number>();
  for (const chapter of analysis.chapters) {
    for (const block of contentParagraphs(chapter.content).filter((item) => !item.startsWith("#"))) {
      const key = normalizeForComparison(block);
      if (key.split(" ").length >= 8) paragraphCounts.set(key, (paragraphCounts.get(key) || 0) + 1);
    }
  }
  const duplicates = new Set([...paragraphCounts].filter(([, count]) => count > 1).map(([key]) => key));
  return orderedChapters({ ...book, chapters: analysis.chapters }).map((chapter) => ({ ...chapter, content: cleanManuscriptContent(chapter.content, duplicates) }));
}

/* Where the finished book's Synopsis page gets its words.
 *
 * First, the author's own synopsis, exactly as written. Second, a
 * synopsis already saved on the book (the adaptation assets). After
 * that, only this book's own material, in the order it reads best:
 * the idea the book was built from, when the author wrote it as prose
 * (the wizard's labelled intake format is a form, not prose, and is
 * skipped); the book's positioning pitch (its publishing package's
 * short description); the promise in its book DNA; and finally its
 * publishing package's long description. Those package texts are
 * generated from this book's own details and nothing else. Nothing is
 * invented from outside the book, and when none of it exists the book
 * simply has no Synopsis page and the finished-book check flags it. */
export type SynopsisSource = "author" | "adaptation" | "book_idea" | "positioning_pitch" | "book_promise" | "publishing_package";

export interface ResolvedSynopsis {
  text: string;
  source: SynopsisSource;
}

function isLabelledIntake(text: string): boolean {
  const paragraphs = text.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
  return paragraphs.length > 1 && paragraphs.every((paragraph) => /^[^:\n]{2,40}: /.test(paragraph));
}

export function resolveBookSynopsis(book: Book): ResolvedSynopsis | null {
  const own = (book.synopsis || "").trim();
  if (own) return { text: own, source: "author" };
  const adapted = (book.adaptationAssets?.synopsis || "").trim();
  if (adapted) return { text: adapted, source: "adaptation" };
  const idea = (book.idea || "").trim();
  if (idea && !isLabelledIntake(idea)) return { text: idea, source: "book_idea" };
  try {
    const publishing = publishingPackageFor(book);
    const pitch = (publishing.shortBookDescription || "").trim();
    if (pitch) return { text: pitch, source: "positioning_pitch" };
    const promise = (book.bookDna?.promise || "").trim();
    if (promise) return { text: promise, source: "book_promise" };
    const long = (publishing.longBookDescription || "").trim();
    if (long) return { text: long, source: "publishing_package" };
  } catch {
    // A book too sparse for its publishing package still falls through
    // to its own promise below; a failed lookup must never break an export.
  }
  const promise = (book.bookDna?.promise || "").trim();
  if (promise) return { text: promise, source: "book_promise" };
  if (idea) return { text: idea, source: "book_idea" };
  return null;
}

export function assembleManuscript(book: Book): AssembledManuscript {
  const chapters = cleanCanonicalChapters(book);
  const sections: ManuscriptSection[] = [
    { kind: "cover", title: book.title, paragraphs: [book.subtitle, book.authorName, book.publisherCredit || ""].filter(Boolean) },
    { kind: "title_page", title: book.title, paragraphs: [book.subtitle, `By ${book.authorName}`, book.publisherCredit || ""].filter(Boolean), pageBreakBefore: true },
  ];
  sections.push({ kind: "copyright", title: "Copyright", paragraphs: [book.copyrightPage || `Copyright © ${new Date().getUTCFullYear()} ${book.authorName}. All rights reserved.`, book.publisherCredit || ""].filter(Boolean), pageBreakBefore: true });
  const synopsis = resolveBookSynopsis(book);
  if (synopsis) sections.push({ kind: "synopsis", title: "Synopsis", paragraphs: contentParagraphs(synopsis.text), pageBreakBefore: true });
  if (book.authorBio) sections.push({ kind: "author_bio", title: "About the Author", paragraphs: contentParagraphs(book.authorBio), pageBreakBefore: true });
  const toc: string[] = [];
  let tocPart = "";
  for (const chapter of chapters) {
    if (chapter.partTitle && chapter.partTitle !== tocPart) { toc.push(chapter.partTitle); tocPart = chapter.partTitle; }
    toc.push(`Chapter ${chapter.chapterNumber}: ${chapter.title}`);
  }
  sections.push({ kind: "toc", title: "Table of Contents", paragraphs: toc, pageBreakBefore: true });
  let currentPart = "";
  for (const chapter of chapters) {
    if (chapter.partTitle && chapter.partTitle !== currentPart) {
      currentPart = chapter.partTitle;
      sections.push({ kind: "part_divider", title: currentPart, paragraphs: [chapter.thesis || chapter.summary].filter(Boolean), pageBreakBefore: true });
    }
    sections.push({ kind: "chapter", title: `Chapter ${chapter.chapterNumber}: ${chapter.title}`, paragraphs: contentParagraphs(chapter.content), chapter, pageBreakBefore: true });
  }
  if (book.closingNotes) sections.push({ kind: "closing_notes", title: "Closing Notes", paragraphs: contentParagraphs(book.closingNotes), pageBreakBefore: true });
  return { bookId: book.id, title: book.title, authorName: book.authorName, sections, chapters, missingChapterNumbers: findMissingChapterNumbers(book) };
}

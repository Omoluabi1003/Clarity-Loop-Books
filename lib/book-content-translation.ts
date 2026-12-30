// Book-content translation: the real manuscript translation workflow.
//
// UI localization (lib/i18n) never changes author content. Manuscript
// translation is a separate, explicit, paid workflow: the author picks
// a book and a target language, a translation code unlocks it on the
// server ($99 per book, per language, up to 60,000 words), and the
// Gemini brain in lib/translation.ts translates the book chapter by
// chapter through the /api/translation routes. The result is always a
// NEW book on the shelf; the original is never overwritten.
//
// This module is the pure, shared core of that workflow: the word
// limit, the word count, and the assembly of the translated copy. It
// runs on the client (the studio builds the copy from the chapters the
// server translated) and in tests. The brain calls themselves stay
// server-only in lib/translation.ts.

import { countWords } from "./book-budget";
import { bookLanguagePromptName, normalizeBookLanguage } from "./book-language";
import type { Book, Chapter } from "./types";

/** Manuscript translation is live. The gate is the translation code,
    checked on the server by the /api/translation routes. */
export const BOOK_CONTENT_TRANSLATION_ENABLED = true;

/** The paid offer is one book, one language, up to this many words. */
export const TRANSLATION_WORD_LIMIT = 60_000;

/** Words that count toward the limit: the chapter prose an author reads. */
export function countBookWords(book: Pick<Book, "chapters">): number {
  return book.chapters.reduce((total, chapter) => total + countWords(chapter.content ?? ""), 0);
}

export function bookOverTranslationLimit(book: Pick<Book, "chapters">): boolean {
  return countBookWords(book) > TRANSLATION_WORD_LIMIT;
}

/**
 * The book as a chapter translation request may carry it. The chapter
 * route needs the book's id, title, language and chapters (for the
 * word count and to translate the chapter as it sits in the book);
 * it never needs the cover artwork. An uploaded cover is a data URL
 * that can run past a megabyte and a half, and the route caps request
 * bodies at 2 MB, so a heavy cover used to bust every chapter request
 * while the small meta request still went through. The artwork fields
 * stay on the author's own copy of the book; only the wire payload
 * shrinks, and the translated shelf copy is built from the full book,
 * cover included.
 */
export function bookForTranslationRequest(book: Book): Book {
  if (!book.coverImageUrl && !book.coverArtUrl) return book;
  const copy = { ...book };
  delete copy.coverImageUrl;
  delete copy.coverArtUrl;
  return copy;
}

/**
 * A short fingerprint of the exact chapter words a translation was
 * made from: title, summary and body, the three fields the brain
 * translates. FNV-1a over the joined text; it only has to notice a
 * change, not to prove identity, so a collision would have to survive
 * an edit that leaves every character count identical in effect.
 */
export function translationSourceHash(chapter: Pick<Chapter, "title" | "summary" | "content">): string {
  const text = `${chapter.title ?? ""}\n${chapter.summary ?? ""}\n${chapter.content ?? ""}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** One chapter translation kept on the device for resume, with the
    fingerprint of the source words it was translated from. */
export interface StoredChapterTranslation {
  title: string;
  summary: string;
  content: string;
  sourceHash?: string;
}

/**
 * A kept translation is current only when it was made from the
 * chapter exactly as it stands now. A chapter edited after it was
 * translated, and a kept translation from before fingerprints were
 * recorded, are both stale: the old words must never quietly ship
 * beside the author's new ones.
 */
export function storedTranslationIsCurrent(
  entry: StoredChapterTranslation | undefined,
  chapter: Pick<Chapter, "title" | "summary" | "content">,
): boolean {
  return Boolean(entry) && entry?.sourceHash === translationSourceHash(chapter);
}

/**
 * Split the translations kept for a book into the ones still current
 * and the chapters whose kept translation went stale, so the studio
 * can retranslate the stale ones on resume and tell the author.
 */
export function splitStoredTranslations(
  book: Pick<Book, "chapters">,
  stored: Record<string, StoredChapterTranslation>,
): { current: Record<string, StoredChapterTranslation>; stale: Chapter[] } {
  const current: Record<string, StoredChapterTranslation> = {};
  const stale: Chapter[] = [];
  for (const chapter of book.chapters) {
    const entry = stored[chapter.id];
    if (!entry) continue;
    if (storedTranslationIsCurrent(entry, chapter)) current[chapter.id] = entry;
    else stale.push(chapter);
  }
  return { current, stale };
}

/** The pieces of a book the brain translated, keyed back to the original. */
export interface TranslatedBookParts {
  /** Translated book title, before the language suffix is added. */
  title?: string;
  subtitle?: string;
  authorBio?: string;
  closingNotes?: string;
  synopsis?: string;
  /** Translated chapter fields, keyed by the ORIGINAL chapter id. */
  chapters: Record<string, { title: string; summary: string; content: string }>;
}

/**
 * Build the translated copy of a book. Pure: the original book object
 * is never mutated, and chapters without a translated part keep their
 * original text (an untranslated chapter is the author's own words,
 * never invented ones). The copy carries the original's cover, genre,
 * audience and studio settings, is written in the target language, and
 * is titled with the translated title plus the language name so it is
 * unmistakable on the shelf.
 */
export function buildTranslatedBookCopy(
  original: Book,
  targetLanguage: string,
  parts: TranslatedBookParts,
  newId: string,
  now: string = new Date().toISOString(),
): Book {
  const language = normalizeBookLanguage(targetLanguage);
  const languageName = bookLanguagePromptName(language);
  const chapters: Chapter[] = original.chapters.map((chapter, index) => {
    const translated = parts.chapters[chapter.id];
    const content = translated?.content ?? chapter.content;
    const words = countWords(content);
    return {
      ...chapter,
      id: `${newId}-chapter-${index + 1}`,
      bookId: newId,
      title: translated?.title ?? chapter.title,
      selectedTitle: translated?.title ?? chapter.selectedTitle,
      summary: translated?.summary ?? chapter.summary,
      content,
      actualWordCount: words,
      estimatedPages: Math.max(1, Math.ceil(words / Math.max(1, original.wordsPerPage || 275))),
      locked: false,
    };
  });
  const totalWords = chapters.reduce((total, chapter) => total + chapter.actualWordCount, 0);
  const translatedTitle = parts.title?.trim() || original.title;
  const withSynopsis = original as Book & { synopsis?: string };
  return {
    ...original,
    id: newId,
    sourceProjectId: original.id,
    language,
    title: `${translatedTitle} (${languageName})`,
    subtitle: parts.subtitle ?? original.subtitle,
    authorBio: parts.authorBio ?? original.authorBio,
    closingNotes: parts.closingNotes ?? original.closingNotes,
    ...(typeof withSynopsis.synopsis === "string" ? { synopsis: parts.synopsis ?? withSynopsis.synopsis } : {}),
    adaptationAssets: original.adaptationAssets
      ? { ...original.adaptationAssets, synopsis: parts.synopsis ?? original.adaptationAssets.synopsis }
      : original.adaptationAssets,
    chapters,
    chapterCount: chapters.length,
    actualWords: totalWords,
    actualEstimatedPages: Math.max(1, Math.ceil(totalWords / Math.max(1, original.wordsPerPage || 275))),
    status: "drafting",
    progress: 0,
    exportHistory: [],
    versionHistory: [now],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
  };
}

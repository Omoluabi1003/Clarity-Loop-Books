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

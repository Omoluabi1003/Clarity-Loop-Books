import { sampleBooks } from "./templates";
import type { Book } from "./types";

/* Safe sample refresh.
 *
 * The studio sample book used to ship as "The Clear Way Forward" by
 * Jordan Ellis. It now ships as Paul Iyogun's own "Clarity Loop". A seed
 * change alone never reaches a library that is already saved on an
 * author's device, so on load the stored library is checked for the old
 * sample IN ITS UNTOUCHED SEEDED STATE and only then replaced with the
 * new sample.
 *
 * "Untouched" is decided by the writing itself: the book's title,
 * subtitle and author name, and every chapter's number, title and text
 * must match the shipped legacy seed exactly (LEGACY_SAMPLE_SIGNATURE,
 * extracted from that seed). View counts, word-count recomputation,
 * save timestamps and other derived fields are ignored on purpose:
 * merely opening the sample does not disqualify it. But ANY edit to the
 * words - a renamed book or chapter, a changed sentence, a chapter added
 * or removed - breaks the match, and the book is then the author's real
 * work: it is never touched. Books with any other id are never touched
 * under any condition. This is the Strike 1 rule applied to the seed:
 * no silent overwrite of anything a person wrote. */
export const LEGACY_SAMPLE_SIGNATURE = {
  "id": "clear-way-forward",
  "title": "The Clear Way Forward",
  "subtitle": "A practical guide to making confident decisions",
  "authorName": "Jordan Ellis",
  "chapters": [
    {
      "chapterNumber": 1,
      "title": "When the Path Feels Foggy",
      "content": "There is a particular kind of tiredness that comes from carrying a decision you have not made. It follows you from room to room, quietly asking for attention.\n\nMost of us assume clarity arrives like a flash of light. In practice, it is more often built through a series of small, honest questions. The goal is not to see the entire road. It is to see enough of the next step to begin."
    },
    {
      "chapterNumber": 2,
      "title": "The Noise Around the Decision",
      "content": ""
    },
    {
      "chapterNumber": 3,
      "title": "Name What Matters Most",
      "content": ""
    },
    {
      "chapterNumber": 4,
      "title": "Make the Smallest Honest Move",
      "content": ""
    },
    {
      "chapterNumber": 5,
      "title": "Trust the Evidence You Create",
      "content": ""
    },
    {
      "chapterNumber": 6,
      "title": "When the Plan Changes",
      "content": ""
    },
    {
      "chapterNumber": 7,
      "title": "Build a Clarity Practice",
      "content": ""
    },
    {
      "chapterNumber": 8,
      "title": "The Way Forward Is Made",
      "content": ""
    }
  ]
} as {
  id: string;
  title: string;
  subtitle: string;
  authorName: string;
  chapters: { chapterNumber: number; title: string; content: string }[];
};

export function isUntouchedLegacySample(book: Book): boolean {
  const legacy = LEGACY_SAMPLE_SIGNATURE;
  if (book.id !== legacy.id) return false;
  if (book.title !== legacy.title) return false;
  if (book.subtitle !== legacy.subtitle) return false;
  if (book.authorName !== legacy.authorName) return false;
  if (!Array.isArray(book.chapters) || book.chapters.length !== legacy.chapters.length) return false;
  return legacy.chapters.every((legacyChapter, index) => {
    const chapter = book.chapters[index];
    return chapter.chapterNumber === legacyChapter.chapterNumber
      && chapter.title === legacyChapter.title
      && chapter.content === legacyChapter.content;
  });
}

/* Return the library with an untouched legacy sample replaced by the
   current seed. When there is nothing safe to refresh, the SAME array
   is returned, so callers can rely on reference equality for "no
   change" and a refreshed library is persisted by the normal autosave. */
export function refreshStudioSample(books: Book[]): Book[] {
  const index = books.findIndex((book) => book.id === LEGACY_SAMPLE_SIGNATURE.id);
  if (index === -1) return books;
  if (!isUntouchedLegacySample(books[index])) return books;
  const next = books.slice();
  next[index] = structuredClone(sampleBooks[0]);
  return next;
}

import { recalculateBook } from "./book-budget";
import { findMissingChapterNumbers, resolveBookSynopsis, type SynopsisSource } from "./manuscript";
import type { Book } from "./types";

/* The finished-book check.
 *
 * A proper finished book is more than its chapters: it opens with a
 * cover, carries a synopsis and an About the Author page in its front
 * matter, holds every chapter the blueprint promises, and runs to a
 * real page count. Until now a book could export with some of those
 * silently missing. This check names each piece, says plainly whether
 * it is in the book, and is shown where exports are made so the author
 * can fix what is missing before the file leaves. Exporting with a
 * piece missing stays the author's choice; the check never blocks. */

export type FinishedBookPieceId = "cover" | "synopsis" | "author_bio" | "chapters" | "pages";
export type FinishedBookPieceStatus = "present" | "from_book_details" | "missing";

export interface FinishedBookPiece {
  id: FinishedBookPieceId;
  label: string;
  status: FinishedBookPieceStatus;
  detail: string;
}

export interface FinishedBookCompleteness {
  pieces: FinishedBookPiece[];
  presentCount: number;
  totalCount: number;
  allPresent: boolean;
  synopsisSource: SynopsisSource | null;
  missingChapterNumbers: number[];
  estimatedPages: number;
}

export function checkFinishedBookCompleteness(book: Book): FinishedBookCompleteness {
  const current = recalculateBook(book);
  const missingChapterNumbers = findMissingChapterNumbers(current);
  const synopsis = resolveBookSynopsis(current);
  const coverPresent = Boolean(current.coverImageUrl || (current.useDesignedCover !== false && current.title.trim() && current.authorName.trim()));
  const writtenChapters = current.chapters.filter((chapter) => chapter.content.trim()).length;

  const pieces: FinishedBookPiece[] = [
    {
      id: "cover",
      label: "Cover",
      status: coverPresent ? "present" : "missing",
      detail: coverPresent
        ? current.coverImageUrl ? "Your cover opens the book." : "The designed cover opens the book."
        : "No cover yet. Add one in the Cover Studio below.",
    },
    {
      id: "synopsis",
      label: "Synopsis",
      status: !synopsis ? "missing" : synopsis.source === "author" || synopsis.source === "adaptation" ? "present" : "from_book_details",
      detail: !synopsis
        ? "No synopsis yet, and nothing on this book to build one from. Write one below."
        : synopsis.source === "author"
          ? "Your own synopsis, printed as its own page before About the Author."
          : synopsis.source === "adaptation"
            ? "The synopsis saved with this book, printed as its own page."
            : "Filled from this book's own publishing details. Write your own below to replace it.",
    },
    {
      id: "author_bio",
      label: "About the Author",
      status: current.authorBio.trim() ? "present" : "missing",
      detail: current.authorBio.trim()
        ? "Your About the Author page is in the book."
        : "No About the Author page yet. A finished book carries one. Write yours below.",
    },
    {
      id: "chapters",
      label: "Chapters",
      status: missingChapterNumbers.length ? "missing" : "present",
      detail: missingChapterNumbers.length
        ? `Chapter number(s) ${missingChapterNumbers.join(", ")} are not in the book yet.`
        : `${writtenChapters} of ${current.chapterCount} chapters are in the book.`,
    },
    {
      id: "pages",
      label: "Pages",
      status: current.actualEstimatedPages > 0 ? "present" : "missing",
      detail: current.actualEstimatedPages > 0
        ? `About ${current.actualEstimatedPages} pages at ${current.wordsPerPage} words a page, against a ${current.targetPageCount} page target.`
        : "No pages yet. The page count appears once chapters carry words.",
    },
  ];

  const presentCount = pieces.filter((piece) => piece.status !== "missing").length;
  return {
    pieces,
    presentCount,
    totalCount: pieces.length,
    allPresent: presentCount === pieces.length,
    synopsisSource: synopsis?.source ?? null,
    missingChapterNumbers,
    estimatedPages: current.actualEstimatedPages,
  };
}

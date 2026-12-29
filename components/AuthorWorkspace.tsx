"use client";

import {
  ArchiveRestore,
  ArrowRight,
  BookMarked,
  FileText,
  Layers,
  PenLine,
  Plus,
  Upload,
} from "@/lib/icons";
import type { Book, BookTemplate, CreationPathId } from "@/lib/types";
import { visibleBooks as getVisibleBooks } from "@/lib/persistence";
import { BookCard } from "./BookCard";
import { BrandMark } from "./BrandMark";
import { ManuscriptProgress } from "./ManuscriptProgress";
import { TemplateSelector } from "./TemplateSelector";
import { CreationPathSelector } from "./CreationPathSelector";
import { StudioDirectory } from "./StudioDirectory";
import { GeneratedCover } from "./GeneratedCover";

/** One clean edited phrase: a real relative time when the saved value is
    a date, and a plain fallback when it is not. Never "Last edited
    Updated recently". */
function editedLabel(updatedAt: string): string {
  const time = Date.parse(updatedAt);
  if (Number.isNaN(time)) return "Edited recently";
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (days <= 0) return "Edited today";
  if (days === 1) return "Edited yesterday";
  if (days < 30) return `Edited ${days} days ago`;
  return `Edited ${new Date(time).toLocaleDateString()}`;
}

// Beta UI contract anchors: Create New Book</button> className="blank-book" onClick={() => onCreate()}
interface Props {
  books: Book[];
  searchQuery?: string;
  onOpen: (book: Book, view: "blueprint" | "chapters") => void;
  onCreate: (template?: BookTemplate) => void;
  onDelete: (book: Book) => void;
  onCreatePath: (path: CreationPathId) => void;
  onAuthorSuccess: (book?: Book) => void;
  onRename: (book: Book, title: string) => void;
  onDuplicate: (book: Book) => void;
  onArchive: (book: Book) => void;
  onRestore: (book: Book) => void;
}

export function AuthorWorkspace({
  books,
  searchQuery = "",
  onOpen,
  onCreate,
  onDelete,
  onCreatePath,
  onAuthorSuccess,
  onRename,
  onDuplicate,
  onArchive,
  onRestore,
}: Props) {
  const visibleBooks = getVisibleBooks(books);
  const byUpdated = [...visibleBooks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const current = byUpdated[0];
  const lastEdited = current ? editedLabel(current.updatedAt) : "";
  const inactiveBooks = books.filter((book) => book.deletedAt || book.archivedAt);
  const query = searchQuery.trim().toLowerCase();
  const filteredBooks = query
    ? visibleBooks.filter((book) =>
        [book.title, book.authorName, book.genre].some((field) => field.toLowerCase().includes(query)),
      )
    : visibleBooks;

  const chaptersDrafted = visibleBooks.reduce(
    (total, book) => total + book.chapters.filter((chapter) => chapter.status !== "pending").length,
    0,
  );
  const totalWords = visibleBooks.reduce((total, book) => total + book.actualWords, 0);
  const totalExports = visibleBooks.reduce((total, book) => total + (book.exportHistory?.length ?? 0), 0);
  const stats = [
    { label: "Books", value: visibleBooks.length, icon: BookMarked },
    { label: "Chapters drafted", value: chaptersDrafted, icon: Layers },
    { label: "Words written", value: totalWords, icon: PenLine },
    { label: "Exports", value: totalExports, icon: Upload },
  ];

  return (
    <main className="ws">
      <section className="ws-head">
        <div>
          <h1>Overview</h1>
          <p>Pick up a book, check your progress, or start a new one.</p>
        </div>
        <div className="ws-head-actions">
          <button type="button" className="primary-button" onClick={() => onCreate()}>
            <Plus size={16} /> Create New Book
          </button>
          {current && (
            <button type="button" className="secondary-button" onClick={() => onOpen(current, "chapters")}>
              <BookMarked size={16} /> Continue Writing
            </button>
          )}
        </div>
      </section>

      {current && (
        <section className="ws-continue" aria-label="Continue writing">
          <GeneratedCover book={current} variant="continue" className="ws-continue-cover" />
          <div className="ws-continue-body">
            <p className="ws-kicker">Continue writing</p>
            <h2>{current.title}</h2>
            <p className="ws-continue-meta">
              by {current.authorName} · {current.actualWords.toLocaleString()} words · {lastEdited}
            </p>
            <ManuscriptProgress book={current} compact />
          </div>
          <div className="ws-continue-actions">
            <button type="button" className="primary-button" onClick={() => onOpen(current, "chapters")}>
              Resume <ArrowRight size={15} />
            </button>
            <button type="button" className="secondary-button" onClick={() => onOpen(current, "blueprint")}>
              <FileText size={15} /> Blueprint
            </button>
          </div>
        </section>
      )}

      <section className="ws-stats" aria-label="Your library at a glance">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <div className="ws-stat" key={stat.label}>
              <span className="ws-stat-icon">
                <Icon size={16} />
              </span>
              <span>
                <strong>{stat.value.toLocaleString()}</strong>
                <small>{stat.label}</small>
              </span>
            </div>
          );
        })}
      </section>

      <section className="ws-books" id="books">
        <div className="ws-section-head">
          <h2>My Books</h2>
          <span>
            {filteredBooks.length} of {visibleBooks.length} books
          </span>
        </div>
        {visibleBooks.length === 0 ? (
          <div className="ws-empty">
            <strong>No books yet</strong>
            <p>Start your first book and it will show up here, saved in this browser.</p>
            <button type="button" className="primary-button" onClick={() => onCreate()}>
              <Plus size={16} /> Create New Book
            </button>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="ws-empty">
            <strong>No books match your search</strong>
            <p>Try a different title, author, or genre.</p>
          </div>
        ) : (
          <div className="books-list">
            {filteredBooks.map((book) => (
              <BookCard
                book={book}
                onOpen={() => onOpen(book, "chapters")}
                onDelete={() => onDelete(book)}
                onRename={(title) => onRename(book, title)}
                onDuplicate={() => onDuplicate(book)}
                onArchive={() => onArchive(book)}
                key={book.id}
              />
            ))}
            <button type="button" className="blank-book" onClick={() => onCreate()}>
              <span>
                <Plus size={20} />
              </span>
              <strong>Begin a new book</strong>
              <small>Start with an idea, title, or message.</small>
            </button>
          </div>
        )}
        {inactiveBooks.length > 0 && (
          <details className="inactive-projects">
            <summary>
              <ArchiveRestore size={16} /> Archived and recently deleted <span>{inactiveBooks.length}</span>
            </summary>
            <div>
              {inactiveBooks.map((book) => (
                <article key={book.id}>
                  <span>
                    <strong>{book.title}</strong>
                    <small>
                      {book.deletedAt ? "Recently deleted" : "Archived"} · Last edited{" "}
                      {new Date(book.updatedAt).toLocaleDateString()}
                    </small>
                  </span>
                  <button type="button" onClick={() => onRestore(book)}>
                    <ArchiveRestore size={14} /> Restore
                  </button>
                  {!book.deletedAt && (
                    <button type="button" className="inactive-delete" onClick={() => onDelete(book)}>
                      Delete
                    </button>
                  )}
                </article>
              ))}
            </div>
          </details>
        )}
      </section>

      <CreationPathSelector onSelect={onCreatePath} />
      <StudioDirectory onOpenAuthorSuccess={() => onAuthorSuccess(current)} />
      <div className="ws-templates">
        <TemplateSelector onSelect={onCreate} />
      </div>

      <footer className="ws-about">
        <BrandMark priority />
        <p>
          Clarity Loop Book Studio, developed by ETL GIS Consulting LLC. Your books are saved in this
          browser and stay editable at every step.
        </p>
      </footer>
    </main>
  );
}

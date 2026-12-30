import { X } from "@/lib/icons";
import { AudiobookStudio } from "./AudiobookStudio";
import { TranslationStudio } from "./TranslationStudio";
import { CoverStudio } from "./CoverStudio";
import type { StudioSaveResult } from "@/lib/persistence";
import type { Book } from "@/lib/types";

export type StudioDoor = "cover" | "audiobook" | "translation";

/* A door of their own for the book level studios. Cover Studio,
   Audiobook Studio and Translation Studio used to exist only inside
   the Export Book modal, so an author looking for a cover, an
   audiobook or a translation had no reason to find them. This modal
   hosts one studio on its own, opened straight from the open book's
   navigation (the Chapter Studio top bar and the Blueprint header).
   The Export Center keeps its own copies of all three studios. */
export function StudioDoorModal({ book, door, onClose, onUpdateBook, onAddBook }: { book: Book; door: StudioDoor; onClose: () => void; onUpdateBook?: (book: Book) => StudioSaveResult | void; onAddBook?: (book: Book) => void }) {
  const isCover = door === "cover";
  const isTranslation = door === "translation";
  const label = isCover ? "Cover Studio" : isTranslation ? "Translation Studio" : "Audiobook Studio";
  return (
    <div className="modal-backdrop">
      <section className="export-modal studio-door-modal" role="dialog" aria-modal="true" aria-label={label}>
        <div className="export-header">
          <div>
            <p className="eyebrow">{isCover ? "COVER STUDIO" : isTranslation ? "TRANSLATION STUDIO" : "AUDIOBOOK STUDIO"}</p>
            <h2>{label}</h2>
            <p>{book.title} by {book.authorName}</p>
          </div>
          <button aria-label={`Close ${label}`} onClick={onClose}><X /></button>
        </div>
        {isCover ? <CoverStudio book={book} onUpdateBook={onUpdateBook} /> : isTranslation ? <TranslationStudio book={book} onAddBook={onAddBook} /> : <AudiobookStudio book={book} />}
      </section>
    </div>
  );
}

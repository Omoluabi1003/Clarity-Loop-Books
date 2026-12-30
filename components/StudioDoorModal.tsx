import { X } from "@/lib/icons";
import { AudiobookStudio } from "./AudiobookStudio";
import { CoverStudio } from "./CoverStudio";
import type { Book } from "@/lib/types";

export type StudioDoor = "cover" | "audiobook";

/* A door of their own for the two studios. Cover Studio and Audiobook
   Studio used to exist only inside the Export Book modal, so an author
   looking for a cover or an audiobook had no reason to find them. This
   modal hosts one studio on its own, opened straight from the open
   book's navigation (the Chapter Studio top bar and the Blueprint
   header). The Export Center keeps its own copies of both studios. */
export function StudioDoorModal({ book, door, onClose, onUpdateBook }: { book: Book; door: StudioDoor; onClose: () => void; onUpdateBook?: (book: Book) => void }) {
  const isCover = door === "cover";
  return (
    <div className="modal-backdrop">
      <section className="export-modal studio-door-modal" role="dialog" aria-modal="true" aria-label={isCover ? "Cover Studio" : "Audiobook Studio"}>
        <div className="export-header">
          <div>
            <p className="eyebrow">{isCover ? "COVER STUDIO" : "AUDIOBOOK STUDIO"}</p>
            <h2>{isCover ? "Cover Studio" : "Audiobook Studio"}</h2>
            <p>{book.title} by {book.authorName}</p>
          </div>
          <button aria-label={isCover ? "Close Cover Studio" : "Close Audiobook Studio"} onClick={onClose}><X /></button>
        </div>
        {isCover ? <CoverStudio book={book} onUpdateBook={onUpdateBook} /> : <AudiobookStudio book={book} />}
      </section>
    </div>
  );
}

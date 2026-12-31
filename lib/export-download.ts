import { getPublishingReadiness } from "./book-budget";
import { deliverBlobFile } from "./file-delivery";
import { prepareBookForExport, readExportError } from "./export-payload";
import { analyzeBookOriginality } from "./originality";
import type { Book } from "./types";

/** Direct PDF/DOCX download through the export API, used by the command
    palette. Mirrors the Export Center flow: the server enforces publishing
    readiness, the cover travels at cover size (see
    lib/export-payload.ts), and the file is delivered the iPhone-safe
    way (see lib/file-delivery.ts) — never a blob anchor whose URL is
    revoked in the same breath as the click. */
export async function downloadBookExport(book: Book, format: "pdf" | "docx"): Promise<void> {
  const readiness = getPublishingReadiness(book);
  if (readiness.exportReadinessStatus === "blocked") {
    throw new Error("Export is blocked until the publishing checks pass. Open the Export Center to see what needs attention.");
  }
  const originality = analyzeBookOriginality(book);
  if (!originality.clean) {
    throw new Error(`Publish-ready export is paused: the originality report flags chapter ${originality.flaggedChapterNumbers.join(", ")}. Open the Export Center to fix the flagged passages, or export a stamped draft instead.`);
  }
  const exportBook = await prepareBookForExport(book);
  const response = await fetch("/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ book: exportBook, format }) });
  if (!response.ok) {
    throw new Error(await readExportError(response));
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `${book.title}.${format}`;
  await deliverBlobFile(blob, filename);
}

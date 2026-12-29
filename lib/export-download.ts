import { getPublishingReadiness } from "./book-budget";
import type { Book } from "./types";

/** Direct PDF/DOCX download through the export API, used by the command
    palette. Mirrors the Export Center flow: the server enforces publishing
    readiness, and the browser saves the returned file. */
export async function downloadBookExport(book: Book, format: "pdf" | "docx"): Promise<void> {
  const readiness = getPublishingReadiness(book);
  if (readiness.exportReadinessStatus === "blocked") {
    throw new Error("Export is blocked until the publishing checks pass. Open the Export Center to see what needs attention.");
  }
  const response = await fetch("/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ book, format }) });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || "Export failed.");
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `${book.title}.${format}`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

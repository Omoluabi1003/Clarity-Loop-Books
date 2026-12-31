import { isDataUrl, shrinkCoverDataUrl } from "./cover-image";
import type { Book } from "./types";

/**
 * The copy of a book that is actually sent to /api/export.
 *
 * Why this exists (found 2026-12-30, export investigation): the export
 * request carries the whole book as JSON, including the cover picture
 * as a data URL. A book saved before the cover-size discipline landed
 * (PR #103) can still carry a full-resolution phone photo as its
 * cover — several megabytes of base64. Measured live on
 * 2026-12-30: a book whose cover data URL is ~4.6 MB of picture makes
 * a 6,138,972-byte request, and Vercel refuses it before the app code
 * ever runs — HTTP 413 "Request Entity Too Large
 * (FUNCTION_PAYLOAD_TOO_LARGE)", a plain-text body the old download
 * code could not read, so the author saw a generic failure or
 * nothing. The platform body limit (~4.5 MB) sits below the route's
 * own 6 MB cap, so the cap never gets to speak.
 *
 * The fix is to send only what the export needs, at cover size:
 *
 *   - The raw artwork (coverArtUrl) never travels at all. Nothing in
 *     the export path reads it — the cover page is built from
 *     coverImageUrl alone (lib/export-renderers.ts) — yet on Paul's
 *     own book it was ~594k characters, over a third of the request,
 *     carried for nothing on every tap.
 *   - The cover itself (coverImageUrl) travels at cover size: the
 *     same shrink the studio applies when a cover is stored
 *     (lib/cover-image.ts), applied to the export copy only.
 *
 * The author's stored book is never touched, and a cover that already
 * fits travels unchanged. If a picture cannot be read or shrunk, the
 * original travels as it was — the export then succeeds or fails
 * honestly, never silently altered.
 *
 * Measured live on 2026-12-30 at the sizes on Paul's own book
 * (cover ~962k base64 characters, artwork ~629k, whole request
 * 1,596,732 bytes): the route answers 200 with the complete finished
 * PDF (1,496,835 bytes, cover embedded) and DOCX (726,341 bytes), so
 * at today's sizes the platform does not refuse — the payload work
 * here is cliff protection and speed, not the whole story. The tap
 * itself failed in the client delivery (see lib/file-delivery.ts).
 */
export async function prepareBookForExport(book: Book): Promise<Book> {
  let prepared = book;
  if (prepared.coverArtUrl) {
    prepared = { ...prepared, coverArtUrl: undefined };
  }
  if (isDataUrl(prepared.coverImageUrl)) {
    const coverImageUrl = await shrinkCoverDataUrl(prepared.coverImageUrl).catch(() => prepared.coverImageUrl as string);
    if (coverImageUrl !== prepared.coverImageUrl) prepared = { ...prepared, coverImageUrl };
  }
  return prepared;
}

/**
 * Turn an export response that was not OK into a plain sentence the
 * author can act on. The platform's 413 arrives as plain text, not
 * JSON, so a JSON-only read used to lose it entirely; a 409 carries
 * the server's own explanation in JSON and keeps it.
 */
export async function readExportError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  if (response.status === 413 || /Request Entity Too Large|FUNCTION_PAYLOAD_TOO_LARGE/.test(text)) {
    return "This book is too large to send for export in one piece, because of its cover picture. Open Cover Studio, choose the cover again so it is stored at cover size, then export again.";
  }
  try {
    const detail = JSON.parse(text) as { error?: string };
    if (detail.error) return detail.error;
  } catch {
    // Not JSON: fall through to the plain message below.
  }
  if (response.status === 409) return "The publishing checks paused this export. Read the checks above, fix what they name, or export a stamped draft instead.";
  return `Export failed (the server answered ${response.status}). Your project remains saved; please retry.`;
}

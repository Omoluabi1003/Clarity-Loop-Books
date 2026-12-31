import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BLOB_URL_REVOKE_DELAY_MS, chooseDeliveryMethod } from "../lib/file-delivery";

/* Paul, 2026-12-30 23:37 EST: "Export not downloading" — and then,
   specifically: Finished PDF, nothing happens, no error shown.

   The investigation (live, same night) found the server healthy and
   the client delivery broken:
   - POST /api/export on production returns a proper finished PDF
     (200, Content-Disposition attachment) for a book that passes the
     checks, and a proper 409 for one that does not. The route was
     never the failure.
   - Both client download paths wrapped the file in a blob URL,
     click()ed a synthetic anchor, and revoked the URL in the same
     breath — a pattern WebKit can cancel before the save starts, and
     one that has no download shelf to land in inside the iOS
     home-screen app. The tap looked like nothing happened.
   - A book carrying a legacy full-resolution cover data URL makes a
     request over Vercel's ~4.5 MB platform body limit (measured:
     6,138,972 bytes), which answers 413 as plain text; the old code
     only understood JSON errors, and the one error line it could show
     rendered at the top of a long modal, far from the buttons.
   - The finished path also returned silently when the publishing
     checks blocked it.

   These tests pin the delivery discipline so a future restyle or
   merge cannot bring the silent tap back. */

const exportCenter = readFileSync(new URL("../components/ExportCenter.tsx", import.meta.url), "utf8");
const exportDownload = readFileSync(new URL("../lib/export-download.ts", import.meta.url), "utf8");
const exportPayload = readFileSync(new URL("../lib/export-payload.ts", import.meta.url), "utf8");
const fileDelivery = readFileSync(new URL("../lib/file-delivery.ts", import.meta.url), "utf8");

test("the standalone app delivers through the share sheet, everywhere else through the anchor", () => {
  assert.equal(chooseDeliveryMethod({ standalone: true, canShareFiles: true }), "share");
  assert.equal(chooseDeliveryMethod({ standalone: true, canShareFiles: false }), "anchor");
  assert.equal(chooseDeliveryMethod({ standalone: false, canShareFiles: true }), "anchor");
  assert.equal(chooseDeliveryMethod({ standalone: false, canShareFiles: false }), "anchor");
});

test("a blob URL is never revoked in the same breath as the click", () => {
  assert.ok(BLOB_URL_REVOKE_DELAY_MS >= 30_000, "the revoke delay must give WebKit time to start the save");
  assert.match(fileDelivery, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), BLOB_URL_REVOKE_DELAY_MS\)/);
  for (const source of [exportCenter, exportDownload]) {
    assert.doesNotMatch(source, /link\.click\(\);\s*link\.remove\(\);\s*URL\.revokeObjectURL\(url\)/);
    assert.doesNotMatch(source, /document\.createElement\("a"\)/);
  }
});

test("both download paths send the book through the cover-size payload preparation", () => {
  assert.match(exportPayload, /shrinkCoverDataUrl/);
  assert.match(exportPayload, /prepareBookForExport/);
  assert.match(exportCenter, /prepareBookForExport\(book\)/);
  assert.match(exportDownload, /prepareBookForExport\(book\)/);
});

test("the export copy drops the raw artwork the export route never reads", () => {
  assert.match(exportPayload, /coverArtUrl: undefined/);
});

test("a non-JSON refusal (the platform 413) becomes a plain, actionable sentence", () => {
  assert.match(exportPayload, /readExportError/);
  assert.match(exportPayload, /FUNCTION_PAYLOAD_TOO_LARGE/);
  assert.match(exportPayload, /too large to send for export/);
  assert.match(exportCenter, /readExportError\(response\)/);
  assert.match(exportDownload, /readExportError\(response\)/);
});

test("the finished-PDF gate speaks instead of returning silently", () => {
  assert.doesNotMatch(exportCenter, /if \(!draft && publishBlocked\) return;/);
  assert.match(exportCenter, /if \(!draft && publishBlocked\) \{ setError\(/);
});

test("a successful export leaves a real, tappable save bar beside the buttons", () => {
  assert.match(exportCenter, /className="export-ready-bar"/);
  assert.match(exportCenter, /<a className="export-ready-save" href=\{readyFile\.url\} download=\{readyFile\.filename\}>/);
  assert.match(exportCenter, /Share \/ Save to Files/);
  assert.match(exportCenter, /anchorDownload\(url, filename, \{ keepUrl: true \}\)/);
  assert.match(exportCenter, /isStandaloneDisplayMode\(\)/);
});

test("the error line renders at the download buttons and scrolls itself into view", () => {
  const errorAtAction = exportCenter.indexOf("export-error-at-action");
  const finishedGroup = exportCenter.indexOf("The finished book");
  const coverStudio = exportCenter.indexOf("<CoverStudio");
  assert.ok(errorAtAction > coverStudio, "the error must sit below the studios, with the buttons it belongs to");
  assert.ok(errorAtAction < finishedGroup, "the error must sit directly above the finished-book downloads");
  assert.match(exportCenter, /errorRef\.current\?\.scrollIntoView/);
});

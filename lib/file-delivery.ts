// File delivery that survives iPhone Safari and the home-screen app.
//
// Why this file exists (Paul, 2026-12-30, 23:37 EST: "Export not
// downloading" — specifically Finished PDF, nothing happens, no error):
// the export code used to fetch the file, wrap it in a blob URL, call
// click() on a synthetic anchor, and revoke the blob URL in the same
// breath. That pattern is unreliable exactly where Paul uses the app:
//
//   - Revoking the object URL synchronously after click() can cancel
//     the download before WebKit has started reading the blob. The tap
//     appears to do nothing at all.
//   - In the iOS standalone (home-screen) app there is no browser
//     download shelf for a synthetic anchor click to land in, so the
//     click is swallowed. The share sheet is the working route there:
//     it offers "Save to Files" for the generated document.
//
// The delivery here is therefore layered:
//   1. In the standalone app, when the browser can share files, the
//      file goes through the share sheet first (Save to Files lives
//      there). A share the author dismisses counts as delivered —
//      they made the choice — anything else falls through.
//   2. Everywhere else, an anchor click starts the download and the
//      blob URL is revoked only after a long delay, never in the same
//      breath as the click.
//   3. The Export Center additionally keeps the file behind a real,
//      visible "Tap to save" link (see components/ExportCenter.tsx),
//      so even if a synthetic click is ignored, a direct finger tap on
//      a real link — a genuine user gesture — still saves the file.

/** How long a blob URL stays alive after an anchor download starts.
 *  WebKit needs the URL alive while it begins reading the blob; the
 *  old code revoked it synchronously, which could cancel the save. */
export const BLOB_URL_REVOKE_DELAY_MS = 60_000;

export interface DeliveryEnvironment {
  /** True when the app runs as an installed home-screen app. */
  standalone: boolean;
  /** True when this browser can share a File through the share sheet. */
  canShareFiles: boolean;
}

export type DeliveryMethod = "share" | "anchor";

/**
 * The delivery route for an environment: the share sheet only where
 * the anchor route is known to be swallowed (the standalone app) and
 * only when file sharing exists; the anchor everywhere else.
 */
export function chooseDeliveryMethod(environment: DeliveryEnvironment): DeliveryMethod {
  return environment.standalone && environment.canShareFiles ? "share" : "anchor";
}

/** True in an installed PWA / iOS home-screen app. */
export function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) return true;
  const navigatorWithStandalone = window.navigator as Navigator & { standalone?: boolean };
  return navigatorWithStandalone.standalone === true;
}

export function fileFromBlob(blob: Blob, filename: string): File {
  return new File([blob], filename, { type: blob.type || "application/octet-stream" });
}

/** True when this browser can hand a File to the share sheet. */
export function canShareFile(file: File): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  if (typeof nav.canShare !== "function") return false;
  try {
    return nav.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Offer a file through the share sheet (where "Save to Files" lives).
 * Returns true when the sheet completed or the author dismissed it —
 * both are the author's own choice — and false when sharing is not
 * available or failed, so the caller can fall back to the anchor.
 */
export async function shareBlobFile(blob: Blob, filename: string): Promise<boolean> {
  const file = fileFromBlob(blob, filename);
  if (!canShareFile(file)) return false;
  const nav = navigator as Navigator & { share: (data: { files: File[]; title?: string }) => Promise<void> };
  try {
    await nav.share({ files: [file], title: filename });
    return true;
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") return true;
    return false;
  }
}

/**
 * Start a download from an existing object URL through a real anchor.
 * The URL is revoked only after BLOB_URL_REVOKE_DELAY_MS — never
 * synchronously — unless keepUrl is set, in which case the caller owns
 * the URL's lifetime (the Export Center keeps it for its ready bar).
 */
export function anchorDownload(url: string, filename: string, options?: { keepUrl?: boolean }): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (!options?.keepUrl) {
    window.setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_REVOKE_DELAY_MS);
  }
}

/**
 * Deliver a freshly generated file: share sheet first in the
 * standalone app, anchor download elsewhere. Returns the method that
 * carried the file, plus the object URL when the anchor route created
 * one that stays alive for the delay window.
 */
export async function deliverBlobFile(blob: Blob, filename: string): Promise<{ method: DeliveryMethod; url?: string }> {
  const file = fileFromBlob(blob, filename);
  const method = chooseDeliveryMethod({ standalone: isStandaloneDisplayMode(), canShareFiles: canShareFile(file) });
  if (method === "share" && (await shareBlobFile(blob, filename))) {
    return { method: "share" };
  }
  const url = URL.createObjectURL(blob);
  anchorDownload(url, filename);
  return { method: "anchor", url };
}

// Cover image sizing and storage discipline.
//
// Why this file exists: an author's uploaded cover photo used to be
// stored in the book library exactly as the phone produced it — a
// full-resolution picture turned into a data URL, several megabytes of
// base64 text. The library lives in the browser's localStorage, which
// allows roughly 5 MB for the whole app, and the save is written twice
// (main save plus its backup). One uploaded cover could therefore push
// the save past the limit on its own. The save failed, the studio still
// said "Your cover is set", and on the next refresh the app loaded the
// last save that had fitted — the one without the cover — so the cover
// appeared to wipe off.
//
// The discipline here: artwork is shrunk to a sane cover size and
// re-encoded as JPEG before it is ever stored, the raw original is
// never kept alongside the finished cover, and the caller always hears
// whether the save truly landed (see lib/persistence.ts).

/** The largest artwork the studio stores: big enough for a book cover,
 *  small enough that its data URL stays a few hundred kilobytes. */
export const COVER_UPLOAD_MAX_WIDTH = 1200;
export const COVER_UPLOAD_MAX_HEIGHT = 1920;
export const COVER_UPLOAD_JPEG_QUALITY = 0.85;

/** The artwork kept beside a finished cover, so the author can set
 *  the words on it again, is stored smaller than a cover itself. It
 *  is a working copy, not the book's face, and every stored copy is
 *  paid for twice in the library save (the main save plus its
 *  backup), so its size is held tighter. */
export const COVER_ART_STORE_MAX_WIDTH = 1000;
export const COVER_ART_STORE_MAX_HEIGHT = 1600;

/** A stored data URL larger than this is re-encoded even when its
 *  pixel size already fits (a within-bounds PNG photo can still weigh
 *  several megabytes as base64 text). */
export const COVER_ART_REENCODE_BYTES = 1_000_000;

export type CoverArtSource = "generated" | "upload" | "gallery";

/**
 * The size an image of the given natural size is stored at: fitted
 * inside the cover bounds, aspect preserved, never enlarged.
 */
export function coverUploadTargetSize(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number = COVER_UPLOAD_MAX_WIDTH,
  maxHeight: number = COVER_UPLOAD_MAX_HEIGHT,
): { width: number; height: number } {
  if (!naturalWidth || !naturalHeight) return { width: 0, height: 0 };
  const scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

/** Approximate byte size of the picture carried by a base64 data URL. */
export function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) return 0;
  const base64 = dataUrl.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function isDataUrl(value: string | undefined | null): value is string {
  return typeof value === "string" && value.startsWith("data:");
}

/**
 * The artwork Cover Studio should open with for a book that already has
 * a cover, so a saved cover is still there — in the typeset panel, not
 * only in the header thumbnail — when the author comes back after a
 * refresh. The artwork (coverArtUrl) wins; a book whose finished cover
 * is itself the uploaded picture (no separate artwork) opens with that
 * picture. A cover that is only a served file path (the designed
 * sample covers) is not artwork the author can re-typeset, so it does
 * not open the panel.
 */
export function initialCoverArt(book: { coverArtUrl?: string; coverImageUrl?: string }): { art: string; source: CoverArtSource } | null {
  if (book.coverArtUrl) {
    return { art: book.coverArtUrl, source: isDataUrl(book.coverArtUrl) ? "upload" : "gallery" };
  }
  if (isDataUrl(book.coverImageUrl)) {
    return { art: book.coverImageUrl, source: "upload" };
  }
  return null;
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The picture could not be read."));
    image.src = source;
  });
}

function encodeShrunk(image: HTMLImageElement, maxWidth: number = COVER_UPLOAD_MAX_WIDTH, maxHeight: number = COVER_UPLOAD_MAX_HEIGHT): string {
  const { width, height } = coverUploadTargetSize(image.naturalWidth, image.naturalHeight, maxWidth, maxHeight);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The picture could not be prepared.");
  context.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", COVER_UPLOAD_JPEG_QUALITY);
}

/**
 * Read an author's uploaded picture file and return it as a data URL
 * already shrunk to cover size and encoded as JPEG, ready to store.
 * Browser only; rejects when the picture cannot be read.
 */
export async function downscaleImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    return encodeShrunk(image);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Shrink a data URL that is too big to store — over the cover pixel
 * bounds, or over the re-encode byte threshold — down to cover size as
 * JPEG. A data URL that already fits is returned untouched, and a
 * served file path (gallery/sample artwork) is returned as it is: the
 * path itself costs almost nothing to store.
 */
export async function shrinkCoverDataUrl(value: string, maxWidth: number = COVER_UPLOAD_MAX_WIDTH, maxHeight: number = COVER_UPLOAD_MAX_HEIGHT): Promise<string> {
  if (!isDataUrl(value) || typeof document === "undefined") return value;
  const image = await loadImage(value);
  const target = coverUploadTargetSize(image.naturalWidth, image.naturalHeight, maxWidth, maxHeight);
  const fitsPixels = target.width === image.naturalWidth && target.height === image.naturalHeight;
  if (fitsPixels && estimateDataUrlBytes(value) <= COVER_ART_REENCODE_BYTES) return value;
  return encodeShrunk(image, maxWidth, maxHeight);
}

/**
 * Shrink artwork that will be stored beside a finished cover (the
 * re-typeset working copy) to the tighter artwork bounds above.
 */
export async function shrinkArtworkForStorage(value: string): Promise<string> {
  return shrinkCoverDataUrl(value, COVER_ART_STORE_MAX_WIDTH, COVER_ART_STORE_MAX_HEIGHT);
}

import type { Book, WellItem } from "./types";

/**
 * The Author's Well: the author's own material for a book, gathered in
 * one place. Notes and text-bearing uploads carry their words with the
 * book; voice notes and page photos keep their sound or picture in the
 * device media store (lib/well-media.ts) and only their small record
 * travels with the book.
 *
 * Two promises shape this module:
 * - Nothing enters the Well before the author has agreed, in plain
 *   words, that the material is theirs or they have the right to use
 *   it. The agreement and its time are stored on the book.
 * - Nothing leaves the Well silently. A note reaches a chapter only
 *   when the author picks the item, picks the chapter, and taps the
 *   button; the words land at the end of that chapter, nowhere else.
 *
 * Note on overlap: the Upload Manuscript fix (audit item B3) builds the
 * same small docx text extraction for the new book wizard. That work
 * had not landed in main when the Well was built, so the extraction
 * lives here; when both are in, the two readers should be folded into
 * one shared module rather than kept as twins.
 */

export const WELL_ATTESTATION_TEXT =
  "This material is mine, or I have the right to use it in my book.";

export function wellItemsOf(book: Book): WellItem[] {
  return book.wellItems ?? [];
}

export function hasWellAttestation(book: Book): boolean {
  return Boolean(book.wellAttestation?.agreedAt);
}

/** Record the author's agreement on the book, with the time they agreed. */
export function attestWell(book: Book, agreedAt = new Date().toISOString()): Book {
  return { ...book, wellAttestation: { agreedAt } };
}

export function newWellItemId(now = Date.now()): string {
  return `well-${now}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Add an item to the book's Well. Refuses, with a plain error, when the
 * author has not yet given the ownership attestation: the Well never
 * holds material the author has not claimed the right to use.
 */
export function addWellItem(book: Book, item: WellItem): Book {
  if (!hasWellAttestation(book)) {
    throw new Error("Agree that the material is yours first, then add it to your Well.");
  }
  return { ...book, wellItems: [item, ...wellItemsOf(book)] };
}

export function renameWellItem(book: Book, itemId: string, title: string): Book {
  const clean = title.trim();
  if (!clean) return book;
  return {
    ...book,
    wellItems: wellItemsOf(book).map((item) => (item.id === itemId ? { ...item, title: clean } : item)),
  };
}

export function removeWellItem(book: Book, itemId: string): Book {
  return { ...book, wellItems: wellItemsOf(book).filter((item) => item.id !== itemId) };
}

/**
 * Append a text item's words to the end of the chosen chapter. This is
 * the only road from the Well into the manuscript, and the author walks
 * it on purpose: the component asks for the chapter every time.
 */
export function appendWellItemToChapter(book: Book, itemId: string, chapterId: string): Book {
  const item = wellItemsOf(book).find((candidate) => candidate.id === itemId);
  if (!item) throw new Error("That item is no longer in your Well.");
  const text = (item.text ?? "").trim();
  if (!text) throw new Error("That item has no words to add to a chapter.");
  if (!book.chapters.some((chapter) => chapter.id === chapterId)) {
    throw new Error("Pick the chapter this belongs in first.");
  }
  return {
    ...book,
    chapters: book.chapters.map((chapter) => {
      if (chapter.id !== chapterId) return chapter;
      const existing = chapter.content.replace(/\s+$/, "");
      return { ...chapter, content: existing ? `${existing}\n\n${text}` : text };
    }),
  };
}

/** A short human size for one item: words for text, kilobytes for media. */
export function wellItemSizeLabel(item: WellItem): string {
  if (item.text !== undefined) {
    const words = item.text.trim() ? item.text.trim().split(/\s+/).length : 0;
    return `${words.toLocaleString()} word${words === 1 ? "" : "s"}`;
  }
  if (item.size < 1024) return `${item.size} bytes`;
  if (item.size < 1024 * 1024) return `${Math.max(1, Math.round(item.size / 1024))} KB`;
  return `${(item.size / (1024 * 1024)).toFixed(1)} MB`;
}

/* ------------------------------------------------------------------ */
/* Reading words out of an uploaded file                               */
/* ------------------------------------------------------------------ */

export type WellUploadKind = "txt" | "md" | "docx";

export function wellUploadKind(fileName: string): WellUploadKind | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".md")) return "md";
  if (lower.endsWith(".docx")) return "docx";
  return null;
}

/**
 * Read the words out of an uploaded file. Plain text and markdown are
 * decoded directly; a docx is unzipped and its document XML is turned
 * back into paragraphs. Anything else is refused in plain words, and a
 * file with no readable words in it is refused too: the Well never
 * stores an empty promise.
 */
export async function extractWellText(fileName: string, data: ArrayBuffer): Promise<string> {
  const kind = wellUploadKind(fileName);
  if (!kind) {
    throw new Error("The Well can read .txt, .md and .docx files. That file is a different kind.");
  }
  let text: string;
  if (kind === "docx") {
    text = await extractDocxText(data);
  } else {
    text = new TextDecoder("utf-8").decode(data).replace(/^\uFEFF/, "");
  }
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) throw new Error("No readable words were found in that file.");
  return clean;
}

interface ZipEntry {
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

/** Find one entry in a zip archive by reading its central directory. */
function findZipEntry(data: Uint8Array, wanted: string): ZipEntry | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The end of central directory record sits in the last 64 KB or so.
  let eocd = -1;
  const scanStart = Math.max(0, data.length - 65558);
  for (let index = data.length - 22; index >= scanStart; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) { eocd = index; break; }
  }
  if (eocd < 0) return null;
  const total = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  for (let entry = 0; entry < total; entry += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) return null;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder("utf-8").decode(data.subarray(offset + 46, offset + 46 + nameLength));
    if (name === wanted) return { method, compressedSize, localHeaderOffset };
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This device cannot open that file here.");
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readZipEntryText(data: ArrayBuffer, wanted: string): Promise<string | null> {
  const bytes = new Uint8Array(data);
  const entry = findZipEntry(bytes, wanted);
  if (!entry) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameLength = view.getUint16(entry.localHeaderOffset + 26, true);
  const extraLength = view.getUint16(entry.localHeaderOffset + 28, true);
  const start = entry.localHeaderOffset + 30 + nameLength + extraLength;
  const compressed = bytes.subarray(start, start + entry.compressedSize);
  const plain = entry.method === 0 ? compressed : entry.method === 8 ? await inflateRaw(compressed) : null;
  if (!plain) throw new Error("That file is packed in a way the Well cannot open.");
  return new TextDecoder("utf-8").decode(plain);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(parseInt(code, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Turn Word document XML into plain paragraphs of text. */
export function docxXmlToText(xml: string): string {
  return xml
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .split(/<\/w:p>/)
    .map((paragraph) => decodeXmlEntities(paragraph.replace(/<[^>]+>/g, "")).trim())
    .filter(Boolean)
    .join("\n\n");
}

export async function extractDocxText(data: ArrayBuffer): Promise<string> {
  const xml = await readZipEntryText(data, "word/document.xml");
  if (!xml) throw new Error("No readable words were found in that file.");
  return docxXmlToText(xml);
}

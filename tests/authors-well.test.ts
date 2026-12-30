import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  addWellItem,
  appendWellItemToChapter,
  attestWell,
  extractWellText,
  hasWellAttestation,
  removeWellItem,
  renameWellItem,
  wellItemsOf,
} from "../lib/authors-well";
import { sampleBooks } from "../lib/templates";
import type { Book, WellItem } from "../lib/types";

/* The Author's Well holds the author's own material. These tests pin
   the promises the studio makes about it: nothing goes in before the
   ownership attestation, uploaded words are really read, a note lands
   only where the author puts it, and deleting removes the item. */

function freshBook(): Book {
  const book = structuredClone(sampleBooks[0]) as Book;
  delete book.wellItems;
  delete book.wellAttestation;
  return book;
}

function noteItem(text: string, id = "well-note-1"): WellItem {
  return { id, type: "note", title: "A note", createdAt: "2026-12-30T10:00:00.000Z", text, size: text.length };
}

function bufferOf(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Build a small real zip archive in memory, stored or deflated. */
function zipOf(entries: { name: string; data: Uint8Array; deflate?: boolean }[]): ArrayBuffer {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const payload = entry.deflate ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const method = entry.deflate ? 8 : 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, method, true);
    local.setUint32(18, payload.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, name.length, true);
    locals.push(new Uint8Array(local.buffer), name, payload);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(10, method, true);
    central.setUint32(20, payload.length, true);
    central.setUint32(24, entry.data.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);
    centrals.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.length + payload.length;
  }
  const localBytes = locals.reduce((sum, part) => sum + part.length, 0);
  const centralBytes = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralBytes, true);
  eocd.setUint32(16, localBytes, true);
  const out = new Uint8Array(localBytes + centralBytes + 22);
  let cursor = 0;
  for (const part of [...locals, ...centrals]) { out.set(part, cursor); cursor += part.length; }
  out.set(new Uint8Array(eocd.buffer), cursor);
  return out.buffer as ArrayBuffer;
}

test("well: the attestation comes first and is stored on the book", () => {
  const book = freshBook();
  assert.equal(hasWellAttestation(book), false);
  assert.throws(() => addWellItem(book, noteItem("Mine.")), /Agree that the material is yours first/);
  const attested = attestWell(book, "2026-12-30T10:00:00.000Z");
  assert.equal(hasWellAttestation(attested), true);
  assert.equal(attested.wellAttestation?.agreedAt, "2026-12-30T10:00:00.000Z");
  const withItem = addWellItem(attested, noteItem("Mine."));
  assert.equal(wellItemsOf(withItem).length, 1);
});

test("well: a txt upload is read and stored with its real words", async () => {
  const words = "The orchard behind the house flooded every March.\n\nWe kept the good tools on the top shelf.";
  const text = await extractWellText("orchard notes.txt", bufferOf(words));
  assert.equal(text, words);
  const book = addWellItem(attestWell(freshBook()), {
    id: "well-upload-1", type: "upload", title: "orchard notes", createdAt: "2026-12-30T10:00:00.000Z",
    text, fileName: "orchard notes.txt", size: text.length,
  });
  const stored = wellItemsOf(book)[0];
  assert.equal(stored.text, words);
  assert.equal(stored.fileName, "orchard notes.txt");
});

test("well: a docx upload gives up its paragraphs", async () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`
    + `<w:p><w:r><w:t>First paragraph, kept whole.</w:t></w:r></w:p>`
    + `<w:p><w:r><w:t>Second paragraph with &amp; an ampersand.</w:t></w:r></w:p>`
    + `</w:body></w:document>`;
  const data = zipOf([{ name: "word/document.xml", data: new TextEncoder().encode(xml), deflate: true }]);
  const text = await extractWellText("draft.docx", data);
  assert.equal(text, "First paragraph, kept whole.\n\nSecond paragraph with & an ampersand.");
});

test("well: other file kinds and empty files are refused in plain words", async () => {
  await assert.rejects(() => extractWellText("photo.png", bufferOf("not words")), /can read .txt, .md and .docx/);
  await assert.rejects(() => extractWellText("blank.txt", bufferOf("   \n ")), /No readable words/);
});

test("well: a note lands at the end of the chapter the author chose, and nowhere else", () => {
  const base = freshBook();
  const target = base.chapters[1];
  const bystander = base.chapters[0];
  const book = addWellItem(attestWell(base), noteItem("A line the author wants kept."));
  const next = appendWellItemToChapter(book, "well-note-1", target.id);
  const changed = next.chapters.find((chapter) => chapter.id === target.id);
  const untouched = next.chapters.find((chapter) => chapter.id === bystander.id);
  assert.ok(changed);
  assert.ok(untouched);
  assert.equal(changed.content, `${target.content.replace(/\s+$/, "")}\n\nA line the author wants kept.`);
  assert.equal(untouched.content, bystander.content);
  assert.throws(() => appendWellItemToChapter(book, "well-note-1", "no-such-chapter"), /Pick the chapter/);
});

test("well: a media item cannot be appended to a chapter", () => {
  const book = addWellItem(attestWell(freshBook()), {
    id: "well-voice-1", type: "voice", title: "Voice note", createdAt: "2026-12-30T10:00:00.000Z", mediaType: "audio/webm", size: 2048,
  });
  assert.throws(() => appendWellItemToChapter(book, "well-voice-1", book.chapters[0].id), /no words/);
});

test("well: rename and delete touch only the chosen item", () => {
  let book = attestWell(freshBook());
  book = addWellItem(book, noteItem("First.", "well-a"));
  book = addWellItem(book, noteItem("Second.", "well-b"));
  const renamed = renameWellItem(book, "well-a", "Field notes");
  assert.equal(wellItemsOf(renamed).find((item) => item.id === "well-a")?.title, "Field notes");
  assert.equal(wellItemsOf(renamed).find((item) => item.id === "well-b")?.title, "A note");
  const afterDelete = removeWellItem(renamed, "well-a");
  assert.deepEqual(wellItemsOf(afterDelete).map((item) => item.id), ["well-b"]);
});

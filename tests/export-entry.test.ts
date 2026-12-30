import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/* Paul, 2026-12-30: "I am now unable to export. No export button."
   The Export Book button existed in the Chapter Studio top bar, but it
   was the LAST item in a top action row wider than a phone screen
   (More, Cover, Audiobook, Translation, Export). The page clips
   sideways overflow, so on a phone the button sat off the right edge
   where nobody could see or tap it. The workspace book card and the
   Blueprint header had no export entry at all. These tests pin the
   export entry on the book's working surfaces so a future merge or
   restyle cannot silently push it off screen again. */

const chapterStudio = readFileSync(new URL("../components/ChapterStudio.tsx", import.meta.url), "utf8");
const blueprintView = readFileSync(new URL("../components/BlueprintView.tsx", import.meta.url), "utf8");
const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
const globalsCss = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("the Chapter Studio top bar carries a plainly labelled Export Book button wired to onExport", () => {
  assert.match(chapterStudio, /className="studio2-export" onClick=\{onExport\}>/);
  assert.match(chapterStudio, /<Download[^>]*\/> Export Book/);
  assert.match(chapterStudio, /onExport: \(\) => void/);
});

test("the phone bottom bar carries an Export button too, always on screen", () => {
  assert.match(chapterStudio, /className="studio2-mobilebar-export" onClick=\{onExport\}>/);
  assert.match(chapterStudio, /studio2-mobilebar-export[^>]*>[\s\S]{0,80}Export/);
});

test("on phone widths the top action row wraps and Export comes first, so it cannot sit off-screen", () => {
  assert.match(globalsCss, /\.studio2-top-actions\{flex-wrap:wrap;max-width:100%\}/);
  assert.match(globalsCss, /\.studio2-top-actions \.studio2-export\{order:-1\}/);
  assert.match(globalsCss, /\.studio2-mobilebar-export\{/);
});

test("BookStudio opens the existing Export Center from both book views", () => {
  const openers = bookStudio.match(/onExport=\{\(\) => setExportOpen\(true\)\}/g) || [];
  assert.ok(openers.length >= 2, "both the Chapter Studio and the Blueprint receive the export opener");
  const renders = bookStudio.match(/exportOpen && <ExportCenter book=\{activeBook\}/g) || [];
  assert.ok(renders.length >= 2, "the Export Center renders in both the chapters and the blueprint view");
});

test("the Blueprint header names an Export Book button wired to onExport", () => {
  assert.match(blueprintView, /onExport\?: \(\) => void/);
  assert.match(blueprintView, /onClick=\{onExport\}>[\s\S]{0,60}Export Book/);
});

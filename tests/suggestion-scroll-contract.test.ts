import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { aiCardParagraphs } from "../lib/studio-v2";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const chapterStudio = readFileSync(new URL("../components/ChapterStudio.tsx", import.meta.url), "utf8");

/* Paul, 2026-12-30, from his iPhone: the Chapter Studio Suggestion card
   cut the AI draft off with "..." and could not be scrolled, so the full
   text could not be read before Insert or Discard. These tests pin the
   fix: full text, scrolling inside the card, buttons always visible. */

test("the phone suggestion card is height capped and its text scrolls inside it", () => {
  assert.match(css, /\.studio2-overlay-card\{[^}]*display:flex[^}]*max-height:62dvh/);
  assert.match(css, /\.studio2-overlay-preview\{[^}]*overflow-y:auto/);
  assert.match(css, /\.studio2-overlay-preview\{[^}]*-webkit-overflow-scrolling:touch/);
  assert.match(css, /\.studio2-overlay-card>footer\{flex:none\}/);
});

test("the suggestion text is never line clamped", () => {
  assert.doesNotMatch(css, /\.studio2-overlay-preview\{[^}]*line-clamp/);
  assert.doesNotMatch(css, /\.studio2-card-preview\{[^}]*line-clamp/);
});

test("the panel suggestion card also shows its text in a scrollable region", () => {
  assert.match(css, /\.studio2-card-preview\{[^}]*max-height:240px[^}]*overflow-y:auto/);
});

test("suggestion cards render the full draft, not the truncated preview", () => {
  assert.match(chapterStudio, /aiCardParagraphs\(chapterCards\[0\]\.content\)/);
  assert.match(chapterStudio, /aiCardParagraphs\(card\.content\)/);
  assert.doesNotMatch(chapterStudio, /aiCardPreview\(/);
});

test("aiCardParagraphs returns the whole draft with nothing cut off", () => {
  const paragraphs = ["Alpha ".repeat(40).trim(), "Bravo ".repeat(40).trim(), "Charlie ".repeat(40).trim()];
  const result = aiCardParagraphs(`# Heading\n\n${paragraphs.join("\n\n")}`);
  assert.deepEqual(result.slice(1), paragraphs);
  assert.ok(result.join(" ").length > 600);
  assert.ok(!result.some((paragraph) => paragraph.endsWith("...")));
});

/* Paul, same day: "No option to move to next chapter. It's difficult to
   find after insert is done." Pin one clear Next Chapter step. */

test("inserting a suggestion raises the next chapter prompt for that chapter", () => {
  assert.match(chapterStudio, /setInsertedChapterId\(card\.chapterId\)/);
  assert.match(chapterStudio, /insertedChapterId === chapter\.id/);
  assert.match(chapterStudio, /Draft added to this chapter\./);
});

test("the studio offers one clear Next Chapter button with a large touch target", () => {
  assert.match(chapterStudio, /className="studio2-next-chapter" onClick=\{goNextChapter\}>Next Chapter/);
  assert.match(chapterStudio, /const goNextChapter = \(\) => \{ if \(index >= 0 && index < chapters\.length - 1\) selectChapter\(chapters\[index \+ 1\]\.id\); \};/);
  assert.match(css, /\.studio2-next-chapter\{[^}]*min-height:52px/);
});

test("the last chapter shows an end state instead of a dead Next button", () => {
  assert.match(chapterStudio, /className="studio2-last-chapter">Last chapter<\/span>/);
  assert.match(chapterStudio, /Back to My Books/);
});

/* Paul, same day: leaving the app mid run killed the writing, and the
   wait showed nothing. Generation now runs in the job store with a
   live progress view fed by real server stages. */

const chapterRoute = readFileSync(new URL("../app/api/chapter/route.ts", import.meta.url), "utf8");
const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");

test("the chapter route can stream its real stages as ndjson events", () => {
  assert.match(chapterRoute, /application\/x-ndjson/);
  assert.match(chapterRoute, /runChapterGeneration\(body, \(stage\) => send\(\{ type: "stage", stage \}\)\)/);
  assert.match(chapterRoute, /emit\("reading"\)/);
  assert.match(chapterRoute, /emit\("finishing"\)/);
  // The dedupe wrapper must call the callback it was given, captured
  // before the wrapper existed. Reassigning the parameter instead made
  // the wrapper call itself and swallowed every stage (caught live).
  assert.match(chapterRoute, /const report = onStage;/);
  assert.doesNotMatch(chapterRoute, /onStage = emit/);
});

test("the studio runs generation through the job store, never a component owned fetch", () => {
  assert.match(chapterStudio, /startChapterGeneration\(book, chapter, action\)/);
  assert.doesNotMatch(chapterStudio, /fetch\("\/api\/chapter"/);
  assert.match(chapterStudio, /subscribeGenerationJobs/);
});

test("the finished run conversion cannot be skipped by stale effect deps", () => {
  // The job store updates job objects in place, so an effect keyed on
  // the job object identity never refires when a run finishes. The
  // conversion effect must run on every render and guard itself with
  // the consumed set. Caught live: jobs finished, no card appeared.
  assert.match(chapterStudio, /consumeGenerationJob\(book\.id, activeJob\.chapterId\);\n  \}\);/);
  assert.doesNotMatch(chapterStudio, /consumeGenerationJob\(book\.id, activeJob\.chapterId\);\n  \}, \[activeJob/);
});

test("the studio shows the live progress view while a chapter is being written", () => {
  assert.match(chapterStudio, /function GenerationProgressView/);
  assert.match(chapterStudio, /Writing your chapter/);
  assert.match(chapterStudio, /progressSteps\(job\)/);
  assert.match(css, /\.studio2-progress-steps li\.step-active \.studio2-progress-dot/);
});

test("the app picks cut off writing back up on load", () => {
  assert.match(bookStudio, /resumePendingGenerations\(\);/);
});

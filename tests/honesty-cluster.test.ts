import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { POST as feedbackPOST } from "../app/api/feedback/route";
import { POST as previewSignupPOST } from "../app/api/preview-signup/route";
import { buildBlueprint } from "../lib/ai";
import { generateAuthorSuccessPlan } from "../lib/author-success";
import { getCompletionReadiness } from "../lib/book-budget";
import { buildBookDna, ideaLeadText } from "../lib/book-dna";
import { generateClarityLaunchPlan } from "../lib/clarity-launch-engine";
import { getFeedbackLog, resetFeedbackLog } from "../lib/feedback-log";
import { clearLastPosition, loadLastPosition, saveLastPosition, type LastPosition } from "../lib/last-position";
import { countExports, type StudioStorageLike } from "../lib/persistence";
import { getPreviewSignups, resetPreviewSignups } from "../lib/preview-signups";
import type { Book, BookForm, Chapter } from "../lib/types";

const baseForm: BookForm = {
  title: "Clarity at Work", subtitle: "A field guide to deciding with evidence", authorName: "Test Author", authorBio: "", authorEmail: "", authorWebsite: "", publisherCredit: "ETL GIS Consulting LLC",
  idea: "Modernization is the adoption of new ways of creating clarity.", genre: "Business", targetAudience: "Leaders modernizing professional workflows",
  tone: "Professional and insightful", writingStyle: "Framework-driven and practical", chapterCount: 10, targetPageCount: 100, wordsPerPage: 275,
  chapterSizePreference: "auto", customChapterWords: 0, aiAssistanceLevel: "full", coverDirection: "",
};

function words(count: number, seed: string): string {
  return Array.from({ length: count }, (_, index) => `${seed}term${index}`).join(" ");
}

function chapter(chapterNumber: number, contentWords: number, targetWordCount = 1000): Chapter {
  return {
    id: `chapter-${chapterNumber}`, chapterNumber, title: `Chapter Title ${chapterNumber}`, selectedTitle: `Chapter Title ${chapterNumber}`,
    summary: `A focused summary for chapter ${chapterNumber}`, outline: [], openingStyle: "direct_claim",
    content: contentWords ? words(contentWords, `ch${chapterNumber}`) : "", targetWordCount,
    actualWordCount: contentWords, cleanWordCount: contentWords, estimatedPages: 4, qualityFlags: [], qualityScore: 100, status: contentWords ? "drafted" : "pending", locked: false,
  } as Chapter;
}

function bookWithChapters(chapters: Chapter[], overrides: Partial<Book> = {}): Book {
  return {
    id: "honesty-book", projectType: "nonfiction", title: "Clarity at Work", subtitle: "A field guide", authorName: "Test Author",
    authorBio: "Test Author writes practical books.", publisherCredit: "ETL GIS Consulting LLC",
    idea: "Modernization is the adoption of new ways of creating clarity.", genre: "Business",
    targetAudience: "Leaders modernizing professional workflows", tone: "Professional", writingStyle: "Clear",
    chapterCount: chapters.length, targetPageCount: 100, wordsPerPage: 275, targetWords: chapters.length * 1000,
    averageWordsPerChapter: 1000, actualWords: 0, actualEstimatedPages: 0, chapterSizePreference: "auto", aiAssistanceLevel: "guided",
    bookDna: { promise: "decide with evidence", tone: "Professional", audience: "leaders", readingLevel: "General", voice: "Guide", themes: ["clarity"], styleRules: [] },
    coverPrompt: "Professional cover", qualityScore: 90, status: "drafting", progress: 10,
    updatedAt: new Date(0).toISOString(), color: "gold", chapters, exportHistory: [],
    ...overrides,
  } as Book;
}

/* B6: the remembered place round trips and rejects junk */

function memoryStorage(): StudioStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

test("B6: last position saves, loads, and clears on this device", () => {
  const storage = memoryStorage();
  assert.equal(loadLastPosition(storage), null);
  const position: LastPosition = { bookId: "book-1", view: "chapters", chapterId: "chapter-7" };
  saveLastPosition(storage, position);
  assert.deepEqual(loadLastPosition(storage), position);
  clearLastPosition(storage);
  assert.equal(loadLastPosition(storage), null);
});

test("B6: an unreadable or wrong-shaped remembered place is ignored", () => {
  const storage = memoryStorage();
  storage.setItem("clarity-loop-last-position-v1", "{not json");
  assert.equal(loadLastPosition(storage), null);
  storage.setItem("clarity-loop-last-position-v1", JSON.stringify({ bookId: "book-1", view: "settings" }));
  assert.equal(loadLastPosition(storage), null);
  storage.setItem("clarity-loop-last-position-v1", JSON.stringify({ bookId: "", view: "chapters" }));
  assert.equal(loadLastPosition(storage), null);
});

/* B7: fallback blueprint titles never repeat inside one book */

test("B7: fallback blueprint gives every chapter its own title", () => {
  for (const genre of ["Business", "Self-Help", "Memoir", "Historical Fiction", "Faith & Spiritual Growth"]) {
    const chapters = buildBlueprint({ ...baseForm, genre, chapterCount: 10 });
    assert.equal(chapters.length, 10);
    const titles = chapters.map((item) => (item.selectedTitle || item.title).trim().toLowerCase());
    assert.equal(new Set(titles).size, titles.length, `${genre} blueprint repeated a title: ${titles.join(" | ")}`);
  }
});

test("B7: dedupe holds at twelve chapters too", () => {
  const chapters = buildBlueprint({ ...baseForm, genre: "Self-Help", chapterCount: 12 });
  const titles = chapters.map((item) => (item.selectedTitle || item.title).trim().toLowerCase());
  assert.equal(new Set(titles).size, 12);
});

/* B8: the promise is built from the author's words, not the form label */

test("B8: idea lead text strips the wizard's field labels", () => {
  const idea = "Where did this idea come from?: A memoir about learning to see the world in layers. It begins in a machine room.\n\nWhat should this become?: A book people can hold.";
  assert.equal(ideaLeadText(idea), "A memoir about learning to see the world in layers");
});

test("B8: idea lead text skips answers the author did not provide", () => {
  const idea = "Where did this idea come from?: Not provided\n\nWhat should this become?: A clear guide for first-time managers.";
  assert.equal(ideaLeadText(idea), "A clear guide for first-time managers");
});

test("B8: book DNA promise never ends in a form field label", () => {
  const form: BookForm = { ...baseForm, genre: "Memoir", idea: "Where did this idea come from?: A memoir about learning to see the world in layers after twenty years in IT.\n\nWhat should this become?: A book." };
  const dna = buildBookDna(form);
  const promise = dna.corePromise ?? "";
  assert.ok(!promise.includes("Where did this idea come from"), promise);
  assert.match(promise, /learning to see the world in layers/);
});

test("B8: a plain idea still leads the promise", () => {
  const dna = buildBookDna(baseForm);
  assert.match(dna.corePromise ?? "", /Modernization is the adoption of new ways of creating clarity/);
});

/* L4 and L5: readiness comes from real completion and reads early for a barely started book */

test("L5: a book with one of ten chapters finished reads as early, not 72 percent", () => {
  const chapters = [chapter(1, 1000), ...Array.from({ length: 9 }, (_, index) => chapter(index + 2, 0))];
  const readiness = getCompletionReadiness(bookWithChapters(chapters));
  assert.equal(readiness.chaptersShare, 0.1);
  assert.ok(readiness.percent <= 30, `expected an early reading, got ${readiness.percent}`);
  assert.ok(readiness.percent < 72);
});

test("L5: a finished book reads as nearly complete", () => {
  const chapters = Array.from({ length: 10 }, (_, index) => chapter(index + 1, 1000));
  const readiness = getCompletionReadiness(bookWithChapters(chapters));
  assert.ok(readiness.percent >= 90, `expected a high reading, got ${readiness.percent}`);
});

test("L4: Publishing Center scores move with the book instead of sitting at fixed numbers", () => {
  const early = generateClarityLaunchPlan(bookWithChapters([chapter(1, 1000), ...Array.from({ length: 9 }, (_, index) => chapter(index + 2, 0))]));
  assert.ok(early.launch.launchReadinessScore <= 30, `early book launch readiness was ${early.launch.launchReadinessScore}`);
  assert.notEqual(early.launch.launchReadinessScore, 72);
  const finished = generateClarityLaunchPlan(bookWithChapters(Array.from({ length: 10 }, (_, index) => chapter(index + 1, 1000))));
  assert.ok(finished.launch.launchReadinessScore >= 90);
  assert.ok(finished.blueprint.authorSuccessScore > early.blueprint.authorSuccessScore);
});

test("L4: author success plan launch readiness is the completion readiness", () => {
  const book = bookWithChapters([chapter(1, 1000), ...Array.from({ length: 9 }, (_, index) => chapter(index + 2, 0))]);
  const plan = generateAuthorSuccessPlan(book);
  assert.equal(plan.launch.launchReadinessScore, getCompletionReadiness(book).percent);
});

/* L6: real exports, drafts included, are what the workspace counts */

test("L6: export counting includes draft downloads", () => {
  const book = bookWithChapters([chapter(1, 10)], {
    exportHistory: [
      { id: "e1", bookId: "honesty-book", format: "pdf", status: "completed", fileUrl: "browser-download", errorMessage: "", createdAt: new Date(0).toISOString(), draft: true },
      { id: "e2", bookId: "honesty-book", format: "docx", status: "completed", fileUrl: "browser-download", errorMessage: "", createdAt: new Date(0).toISOString(), draft: true },
      { id: "e3", bookId: "honesty-book", format: "pdf", status: "completed", fileUrl: "browser-download", errorMessage: "", createdAt: new Date(0).toISOString() },
    ],
  });
  assert.equal(countExports([book]), 3);
  assert.equal(countExports([bookWithChapters([chapter(1, 10)])]), 0);
});

/* M8: feedback reaches the operator's server log */

function jsonRequest(url: string, body: unknown, ip: string): Request {
  return new Request(url, { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });
}

test("M8: feedback is recorded in the team log and the route says so", async () => {
  resetFeedbackLog();
  const response = await feedbackPOST(jsonRequest("http://localhost/api/feedback", { type: "bug", severity: "high", message: "The export button stopped responding on my phone.", bookTitle: "Clarity at Work" }, "203.0.113.201"));
  assert.equal(response.status, 200);
  const data = (await response.json()) as { delivered?: boolean; channel?: string };
  assert.equal(data.delivered, true);
  assert.equal(data.channel, "team_log");
  const log = getFeedbackLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].type, "bug");
  assert.equal(log[0].severity, "high");
  assert.match(log[0].message, /export button stopped/);
});

test("M8: feedback without a message is refused and not recorded", async () => {
  resetFeedbackLog();
  const response = await feedbackPOST(jsonRequest("http://localhost/api/feedback", { type: "bug", severity: "low", message: "" }, "203.0.113.202"));
  assert.equal(response.status, 400);
  assert.equal(getFeedbackLog().length, 0);
});

/* M9: preview signups are captured on the server */

test("M9: a preview signup is captured in the server record", async () => {
  resetPreviewSignups();
  const response = await previewSignupPOST(jsonRequest("http://localhost/api/preview-signup", { email: "reader@example.com", bookId: "book-9", bookTitle: "Clarity at Work" }, "203.0.113.203"));
  assert.equal(response.status, 200);
  const data = (await response.json()) as { captured?: boolean };
  assert.equal(data.captured, true);
  const signups = getPreviewSignups();
  assert.equal(signups.length, 1);
  assert.equal(signups[0].email, "reader@example.com");
  assert.equal(signups[0].bookId, "book-9");
});

test("M9: an invalid preview signup email is refused and not captured", async () => {
  resetPreviewSignups();
  const response = await previewSignupPOST(jsonRequest("http://localhost/api/preview-signup", { email: "not-an-email", bookId: "book-9" }, "203.0.113.204"));
  assert.equal(response.status, 400);
  assert.equal(getPreviewSignups().length, 0);
});

/* Source contracts for the copy and wiring that tests cannot click */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("L3: studio directory offers no fake ready badge or next-release placeholder", () => {
  const source = read("../components/StudioDirectory.tsx");
  assert.ok(!source.includes("Workspace ready"));
  assert.ok(!source.includes("Coming in the next release"));
  assert.match(source, /not built yet/);
});

test("B8: the wizard no longer lets format or platform answers replace the genre", () => {
  const source = read("../components/NewBookWizard.tsx");
  assert.ok(!/genre: data\.genre \|\| data\.adaptationFormat/.test(source));
  assert.match(source, /genre: data\.genre \|\| form\.genre/);
});

test("L5 and L6: export center uses completion readiness and records draft downloads", () => {
  const source = read("../components/ExportCenter.tsx");
  assert.match(source, /getCompletionReadiness\(book\)\.percent/);
  assert.match(source, /onExported\?\.\(format, draft\)/);
  assert.match(source, /Internal estimate from this book's own state/);
});

test("B9: the market intelligence hero heading takes the light role on its dark surface", () => {
  const css = read("../app/globals.css");
  assert.match(css, /\.market-intel-hero h2\{color:var\(--v4-ivory\)!important\}/);
});

test("L4: the launch engine carries no fixed score constants", () => {
  const source = read("../lib/clarity-launch-engine.ts");
  assert.ok(!source.includes("launchReadinessScore: 72"));
  assert.ok(!source.includes("authorSuccessScore: 76"));
  assert.ok(!source.includes("marketabilityScore: 78"));
});

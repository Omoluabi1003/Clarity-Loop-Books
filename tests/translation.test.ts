import assert from "node:assert/strict";
import { test } from "node:test";
import { POST as chapterPOST } from "../app/api/translation/chapter/route";
import {
  buildTranslatedBookCopy,
  countBookWords,
  TRANSLATION_WORD_LIMIT,
} from "../lib/book-content-translation";
import type { BrainGenerateFn } from "../lib/brain";
import {
  buildTranslationPrompt,
  chunkParagraphs,
  cleanBrainTranslation,
  splitParagraphs,
  translateBookMetaFields,
  translateChapterContent,
  translateChapterFields,
} from "../lib/translation";
import { generateTranslationCodeRecord } from "../lib/translation-code-auth";
import { resetTranslationCodeThrottle } from "../lib/translation-code-throttle";
import { resetTranslationCodeAuditLog } from "../lib/translation-code-audit";
import type { Book, Chapter } from "../lib/types";

// ---------------------------------------------------------------------------
// Fixtures and a mocked brain. The mock answers in a marker French: it
// prefixes each paragraph with "FR>> " and keeps the paragraph breaks,
// so structure preservation is directly observable.
// ---------------------------------------------------------------------------

function chapterFixture(id: string, chapterNumber: number, content: string, title = `Chapter ${chapterNumber}`): Chapter {
  return {
    id, chapterNumber, title, selectedTitle: title, summary: `Summary of ${chapterNumber}`, outline: [], openingStyle: "observation",
    content, targetWordCount: 100, actualWordCount: 0, estimatedPages: 1, qualityFlags: [], status: "drafted", locked: false,
  } as Chapter;
}

function bookFixture(id: string, chapters: Chapter[], extra: Partial<Book> = {}): Book {
  return {
    id, title: "The Lighthouse Log", subtitle: "A keeper's year", authorName: "Test Author", authorBio: "A writer of the coast.",
    language: "en", wordsPerPage: 275, chapters, ...extra,
  } as unknown as Book;
}

const PARA_ONE = "Mara kept the lighthouse log in a steady hand, noting each ship that passed the point.";
const PARA_TWO = "In the village below, Tomas repaired nets and argued cheerfully about the price of rope.";
const PARA_THREE = "By winter the harbour froze, and the log turned to weather, stores, and patience.";

const markerBrain: BrainGenerateFn = async (prompt: string) => {
  const match = /<text>\n([\s\S]*?)\n<\/text>/.exec(prompt);
  const source = match ? match[1] : "";
  const translated = source.split("\n\n").map((paragraph) => `FR>> ${paragraph}`).join("\n\n");
  return { text: translated, model: "mock-brain" };
};

const failingBrain: BrainGenerateFn = async () => null;

// ---------------------------------------------------------------------------
// Structure preservation through the engine
// ---------------------------------------------------------------------------

test("paragraph splitting and chunking keep whole paragraphs and their order", () => {
  const content = [PARA_ONE, PARA_TWO, PARA_THREE].join("\n\n");
  assert.deepEqual(splitParagraphs(content), [PARA_ONE, PARA_TWO, PARA_THREE]);
  const chunks = chunkParagraphs(splitParagraphs(content), 25);
  assert.equal(chunks.join("\n\n"), content, "chunks rejoin to the exact original text");
  assert.ok(chunks.length >= 2, "a small word budget forces more than one chunk");
});

test("the translation prompt carries the fidelity rules and the target language", () => {
  const prompt = buildTranslationPrompt("Hello.", "French", "book chapter text");
  assert.match(prompt, /into French/);
  assert.match(prompt, /Return ONLY the translation/);
  assert.match(prompt, /same paragraph breaks/);
});

test("brain wrappers are cleaned off a translation", () => {
  assert.equal(cleanBrainTranslation("```\nBonjour le monde.\n```"), "Bonjour le monde.");
  assert.equal(cleanBrainTranslation("Translation: Bonjour."), "Bonjour.");
  assert.equal(cleanBrainTranslation("  Bonjour.  "), "Bonjour.");
});

test("chapter content keeps its chapter structure and paragraph breaks through a mocked brain", async () => {
  const content = [PARA_ONE, PARA_TWO, PARA_THREE].join("\n\n");
  const result = await translateChapterContent(content, "fr", markerBrain);
  assert.ok(result);
  assert.equal(result.text, [`FR>> ${PARA_ONE}`, `FR>> ${PARA_TWO}`, `FR>> ${PARA_THREE}`].join("\n\n"));
  assert.equal(splitParagraphs(result.text).length, 3, "the translated chapter still has three paragraphs");
  assert.equal(result.model, "mock-brain");
});

test("chapter fields translate title, summary and body, and a silent brain returns null", async () => {
  const chapter = chapterFixture("c1", 1, [PARA_ONE, PARA_TWO].join("\n\n"));
  const translated = await translateChapterFields(chapter, "fr", markerBrain);
  assert.ok(translated);
  assert.equal(translated.title, "FR>> Chapter 1");
  assert.equal(translated.summary, "FR>> Summary of 1");
  assert.equal(translated.content, `FR>> ${PARA_ONE}\n\nFR>> ${PARA_TWO}`);
  assert.equal(await translateChapterFields(chapter, "fr", failingBrain), null);
  assert.equal(await translateChapterContent(PARA_ONE, "fr", failingBrain), null);
});

test("book meta translates the fields the book has and leaves the rest empty", async () => {
  const book = bookFixture("meta-book", []);
  const meta = await translateBookMetaFields(book, "fr", markerBrain);
  assert.ok(meta);
  assert.equal(meta.title, "FR>> The Lighthouse Log");
  assert.equal(meta.subtitle, "FR>> A keeper's year");
  assert.equal(meta.authorBio, "FR>> A writer of the coast.");
  assert.equal(meta.closingNotes, "");
  assert.equal(await translateBookMetaFields(book, "fr", failingBrain), null);
});

// ---------------------------------------------------------------------------
// The translated copy: a new book, the original untouched
// ---------------------------------------------------------------------------

test("the translated copy is a new book with translated fields and the original's cover and settings", () => {
  const chapters = [chapterFixture("b1", 1, PARA_ONE), chapterFixture("b2", 2, PARA_TWO)];
  const original = bookFixture("orig-book", chapters, { coverImageUrl: "/cover-art/test.png", genre: "Memoir", color: "gold" } as Partial<Book>);
  const snapshot = JSON.stringify(original);
  const copy = buildTranslatedBookCopy(original, "fr", {
    title: "Le journal du phare",
    subtitle: "Une année de gardien",
    authorBio: "Un écrivain de la côte.",
    chapters: {
      b1: { title: "Chapitre un", summary: "Résumé un", content: "FR>> " + PARA_ONE },
      b2: { title: "Chapitre deux", summary: "Résumé deux", content: "FR>> " + PARA_TWO },
    },
  }, "book-copy-1", "2026-12-30T00:00:00.000Z");
  assert.equal(JSON.stringify(original), snapshot, "the original book object is never mutated");
  assert.equal(copy.id, "book-copy-1");
  assert.equal(copy.sourceProjectId, "orig-book");
  assert.equal(copy.language, "fr");
  assert.equal(copy.title, "Le journal du phare (French)");
  assert.equal(copy.subtitle, "Une année de gardien");
  assert.equal(copy.authorBio, "Un écrivain de la côte.");
  assert.equal(copy.coverImageUrl, "/cover-art/test.png", "the copy carries the same cover");
  assert.equal(copy.chapters.length, 2);
  assert.equal(copy.chapters[0].id, "book-copy-1-chapter-1");
  assert.equal(copy.chapters[0].bookId, "book-copy-1");
  assert.equal(copy.chapters[0].content, "FR>> " + PARA_ONE);
  assert.equal(copy.actualWords, countBookWords(copy));
  assert.equal(copy.status, "drafting");
  assert.deepEqual(copy.exportHistory, []);
});

test("word counting covers chapter prose only and the limit is 60,000", () => {
  const chapters = [chapterFixture("w1", 1, PARA_ONE), chapterFixture("w2", 2, PARA_TWO)];
  const book = bookFixture("word-book", chapters);
  assert.equal(countBookWords(book), 31);
  assert.equal(TRANSLATION_WORD_LIMIT, 60_000);
});

// ---------------------------------------------------------------------------
// The chapter route with the brain mocked at the fetch layer: the word
// limit refusal happens before any brain work.
// ---------------------------------------------------------------------------

function chapterRequest(book: Book, chapter: Chapter, code?: string): Request {
  return new Request("http://localhost/api/translation/chapter", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(code ? { "x-translation-code": code } : {}) },
    body: JSON.stringify({ book, chapter, targetLanguage: "fr" }),
  });
}

test("the chapter route refuses a book over 60,000 words before any brain call", async () => {
  resetTranslationCodeThrottle();
  resetTranslationCodeAuditLog();
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  let brainCalls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => { brainCalls += 1; throw new Error("must not be called"); }) as typeof fetch;
  try {
    const bigContent = Array.from({ length: 61_000 }, () => "word").join(" ");
    const bigChapter = chapterFixture("big1", 1, bigContent);
    const bigBook = bookFixture("big-book", [bigChapter]);
    const response = await chapterPOST(chapterRequest(bigBook, bigChapter, dev.code));
    assert.equal(response.status, 400);
    const body = await response.json() as { error: string };
    assert.match(body.error, /60,000 words/);
    assert.match(body.error, /61,000/);
    assert.equal(brainCalls, 0, "an over-limit book never reaches the brain");
  } finally {
    globalThis.fetch = original;
    delete process.env.CLARITY_TRANSLATION_CODES_JSON;
  }
});

test("the chapter route refuses a book already in the target language", async () => {
  resetTranslationCodeThrottle();
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  try {
    const chapter = chapterFixture("s1", 1, PARA_ONE);
    const frenchBook = bookFixture("fr-book", [chapter], { language: "fr" });
    const response = await chapterPOST(chapterRequest(frenchBook, chapter, dev.code));
    assert.equal(response.status, 400);
    const body = await response.json() as { error: string };
    assert.match(body.error, /already in that language/);
  } finally {
    delete process.env.CLARITY_TRANSLATION_CODES_JSON;
  }
});

test("the studio panel carries the code entry, the price, the picker and the resume wording", async () => {
  const { readFile } = await import("node:fs/promises");
  const panel = await readFile(new URL("../components/TranslationStudio.tsx", import.meta.url), "utf8");
  assert.match(panel, /Have a translation code\?/);
  assert.match(panel, /Unlock translation/);
  assert.match(panel, /\$99 per book, one language, up to 60,000 words/);
  assert.match(panel, /https:\/\/buy\.stripe\.com\/5kQ3cx9RLc9G8P5g473gk03/);
  assert.match(panel, /Resume translation/);
  assert.match(panel, /Your developer code is active/);
  assert.match(panel, /\/api\/translation\/verify/);
  assert.match(panel, /\/api\/translation\/chapter/);
  assert.match(panel, /buildTranslatedBookCopy/);
  assert.ok(!panel.includes("—") && !panel.includes("–"), "panel copy carries no em or en dashes");
  const script = await readFile(new URL("../scripts/generate-translation-code.mjs", import.meta.url), "utf8");
  assert.match(script, /CLARITY_TRANSLATION_CODES_JSON/);
  assert.ok(!/TR-[A-Z2-9]{4}-[A-Z2-9]{4}/.test(script.replace(/TR-XXXX-XXXX/g, "")), "the generator carries no real issued code, only the format placeholder");
});

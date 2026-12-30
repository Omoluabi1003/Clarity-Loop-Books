import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AI_ACTIONS, aiCardPatch, aiCardPreview, aiSourceLabel, buildAiCard, buildBoardCards, buildChapterPreview, buildOutlineRows, buildPaletteActions, explainQualityFlag, filterPaletteActions, groupChaptersByPart, type ChapterApiResult } from "../lib/studio-v2";
import type { Book, Chapter } from "../lib/types";

const studio = readFileSync(new URL("../components/ChapterStudio.tsx", import.meta.url), "utf8");
const palette = readFileSync(new URL("../components/CommandPalette.tsx", import.meta.url), "utf8");
const splash = readFileSync(new URL("../components/Splash.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function chapter(patch: Partial<Chapter>): Chapter {
  return {
    id: patch.id || `ch-${patch.chapterNumber || 1}`,
    chapterNumber: 1,
    title: "Chapter",
    summary: "Summary.",
    outline: ["Point one"],
    openingStyle: "observation",
    content: "",
    targetWordCount: 2000,
    actualWordCount: 0,
    estimatedPages: 7,
    qualityFlags: [],
    status: "pending",
    locked: false,
    ...patch,
  };
}

function book(chapters: Chapter[]): Book {
  return {
    id: "book-1",
    title: "Test Book",
    chapters,
    bookDna: { tone: "Warm", audience: "Readers", voice: "Plain" },
    wordsPerPage: 275,
  } as unknown as Book;
}

test("the AI action registry covers every chapter API action with plain labels", () => {
  assert.deepEqual(AI_ACTIONS.map((item) => item.action), ["write", "rewrite", "expand", "expand_cases", "regenerate_clean", "shorten", "remove_repetition"]);
  for (const item of AI_ACTIONS) {
    assert.ok(item.label.length > 2 && !item.label.includes("_"), item.label);
    assert.ok(item.description.endsWith("."), item.description);
  }
  assert.equal(AI_ACTIONS.find((item) => item.action === "write")?.needsContent, false);
  assert.equal(AI_ACTIONS.find((item) => item.action === "shorten")?.needsContent, true);
});

test("an AI card keeps provenance, quality and word movement from the API result", () => {
  const draft = chapter({ id: "c1", content: "Old text here." });
  const result: ChapterApiResult = {
    manuscriptContent: "New chapter text that is longer and better.",
    content: "New chapter text that is longer and better.",
    actualWordCount: 8,
    estimatedPages: 1,
    qualityFlags: ["underdeveloped"],
    qualityScore: 88,
    qualityStatus: "underdeveloped",
    status: "underdeveloped",
    source: "gemini",
    model: "gemini-3.5-flash-lite",
    brainRevised: true,
  };
  const card = buildAiCard(draft, "write", result, "card-1", "2026-12-29T00:00:00.000Z");
  assert.equal(card.actionLabel, "Write chapter");
  assert.equal(card.wordsBefore, 3);
  assert.equal(card.wordsAfter, 8);
  assert.equal(card.revised, true);
  assert.equal(aiSourceLabel(card), "Gemini · gemini-3.5-flash-lite");
  const patch = aiCardPatch(card);
  assert.equal(patch.content, result.manuscriptContent);
  assert.equal(patch.qualityScore, 88);
  assert.deepEqual(patch.qualityFlags, ["underdeveloped"]);
});

test("a studio sample card is labelled honestly, never as Gemini", () => {
  const draft = chapter({ id: "c1" });
  const result: ChapterApiResult = { manuscriptContent: "Sample text.", content: "Sample text.", actualWordCount: 2, estimatedPages: 1, qualityFlags: [], qualityScore: 100, status: "drafted", source: "studio-sample" };
  const card = buildAiCard(draft, "write", result, "card-2");
  assert.equal(aiSourceLabel(card), "Studio sample");
  assert.equal(card.model, undefined);
  assert.ok(aiCardPreview(`# Heading\n\n${"word ".repeat(120)}`).length <= 303);
});

test("quality flags are explained in plain sentences without snake case", () => {
  for (const flag of ["prompt_leakage", "duplicate_paragraph", "underdeveloped", "orphan_heading", "empty_section"]) {
    const explanation = explainQualityFlag(flag);
    assert.ok(explanation.endsWith("."), flag);
    assert.ok(!explanation.includes("_"), flag);
    assert.ok(!explanation.includes(flag), flag);
  }
  assert.match(explainQualityFlag("some_new_flag"), /some new flag/);
});

test("chapters group by part in order, with ungrouped chapters first class", () => {
  const groups = groupChaptersByPart([
    chapter({ id: "c3", chapterNumber: 3, partTitle: "Part II: The Shift" }),
    chapter({ id: "c1", chapterNumber: 1, partTitle: "Part I: The Start" }),
    chapter({ id: "c2", chapterNumber: 2, partTitle: "Part I: The Start" }),
    chapter({ id: "c4", chapterNumber: 4 }),
  ]);
  assert.deepEqual(groups.map((group) => group.partTitle), ["Part I: The Start", "Part II: The Shift", null]);
  assert.deepEqual(groups[0].chapters.map((item) => item.chapterNumber), [1, 2]);
});

test("board and outline lenses map the same chapter data", () => {
  const chapters = [
    chapter({ id: "c1", chapterNumber: 1, title: "Begin", chapterPromise: "A clear start.", thesis: "Start small.", readerTakeaway: "Take one step.", content: "one two three", qualityScore: 91, status: "drafted" }),
    chapter({ id: "c2", chapterNumber: 2, title: "Continue", content: "", status: "pending" }),
  ];
  const cards = buildBoardCards(chapters);
  assert.equal(cards[0].words, 3);
  assert.equal(cards[0].promise, "A clear start.");
  assert.equal(cards[0].qualityScore, 91);
  assert.equal(cards[1].qualityScore, null);
  const rows = buildOutlineRows(chapters);
  assert.equal(rows[0].thesis, "Start small.");
  assert.equal(rows[0].readerTakeaway, "Take one step.");
  assert.equal(rows[0].statusLabel, "Drafted");
});

test("the chapter preview is the real manuscript, cleaned by the canonical assembly", () => {
  const target = book([
    chapter({ id: "c1", chapterNumber: 1, title: "Begin", content: "# Begin\n\nFirst real paragraph of the book.\n\nSecond paragraph follows here." }),
    chapter({ id: "c2", chapterNumber: 2, title: "Empty", content: "" }),
  ]);
  const filled = buildChapterPreview(target, target.chapters[0]);
  assert.equal(filled.isEmpty, false);
  assert.ok(filled.paragraphs.some((paragraph) => paragraph.includes("First real paragraph")));
  assert.ok(!filled.paragraphs.some((paragraph) => paragraph.startsWith("#")));
  const empty = buildChapterPreview(target, target.chapters[1]);
  assert.equal(empty.isEmpty, true);
  assert.deepEqual(empty.paragraphs, []);
});

test("the palette registry includes navigation, chapters, AI actions and exports", () => {
  const target = book([chapter({ id: "c1", chapterNumber: 1, title: "Begin" }), chapter({ id: "c2", chapterNumber: 2, title: "Continue" })]);
  const actions = buildPaletteActions(target);
  assert.ok(actions.some((item) => item.kind === "navigate" && item.target === "workspace"));
  assert.ok(actions.some((item) => item.kind === "navigate" && item.target === "market"));
  assert.ok(actions.some((item) => item.kind === "export" && item.format === "pdf"));
  assert.ok(actions.some((item) => item.kind === "export" && item.format === "docx"));
  assert.ok(actions.some((item) => item.kind === "focus"));
  assert.equal(actions.filter((item) => item.kind === "ai").length, AI_ACTIONS.length);
  assert.equal(actions.filter((item) => item.kind === "chapter").length, 2);
});

test("the palette filter matches words and fuzzy typing", () => {
  const target = book([chapter({ id: "c1", chapterNumber: 1, title: "Begin" })]);
  const actions = buildPaletteActions(target);
  assert.equal(filterPaletteActions(actions, "export pdf")[0]?.id, "export-pdf");
  assert.ok(filterPaletteActions(actions, "begin").some((item) => item.kind === "chapter"));
  assert.ok(filterPaletteActions(actions, "fcus").some((item) => item.kind === "focus"));
  assert.deepEqual(filterPaletteActions(actions, "zzzzqq"), []);
  assert.equal(filterPaletteActions(actions, "").length, actions.length);
});

test("the studio renders three panes, lenses, panel tabs and the checks summary", () => {
  for (const marker of ["studio2-tree", "studio2-center", "studio2-panel", "studio2-checks-card", "studio2-board", "studio2-outline", "studio2-sheet", "studio2-mobile-panes"]) {
    assert.match(studio, new RegExp(marker), marker);
    assert.match(css, new RegExp(`\\.${marker}`), marker);
  }
  for (const tab of ["AI", "Preview", "Checks", "Guide"]) assert.match(studio, new RegExp(`>${tab}`), tab);
  assert.match(studio, /Insert/);
  assert.match(studio, /Discard/);
  assert.match(studio, /Nothing replaces your text until you press Insert/);
});

test("the editor typography is fixed by the product, with no font picker", () => {
  assert.match(css, /\.studio2-editor-column\{max-width:68ch/);
  assert.match(css, /\.studio2-editor-column>textarea\{[^}]*font:17px\/1\.85 Georgia/);
  assert.doesNotMatch(studio, /font picker|Font family|fontFamily/);
});

test("Cmd+K opens the palette and Esc leaves focus mode", () => {
  assert.match(studio, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(studio, /event\.key === "Escape" && focusMode/);
  assert.match(palette, /ArrowDown/);
  assert.match(palette, /Enter/);
  assert.match(css, /\.palette\{width:min\(600px,100%\)/);
});

test("the splash plays the approved films as real files and only marks seen after a full showing", () => {
  assert.match(page, /<Splash \/>/);
  assert.match(splash, /clarity-loop-splash-landscape\.mp4/);
  assert.match(splash, /clarity-loop-splash\.mp4/);
  assert.match(splash, /HARD_TIMEOUT_MS = 11_000/);
  assert.match(splash, /onEnded=\{\(\) => dismiss\(true\)\}/);
  assert.match(splash, /localStorage\.setItem\(SEEN_KEY/);
  assert.match(splash, /className="splash-video"/);
  /* The film fills the viewport: cover fit on a dynamic-viewport overlay,
     orientation chosen by orientation alone and re-chosen on rotation. */
  assert.match(splash, /matchMedia\("\(orientation: landscape\)"\)/);
  assert.doesNotMatch(splash, /min-width: 768px\) and \(orientation/);
  assert.match(splash, /addEventListener\("change", onChange\)/);
  assert.match(splash, /className="splash-fill"/);
  assert.match(css, /\.splash-video\{[^}]*object-fit:cover/);
  assert.match(css, /\.splash-overlay\{[^}]*height:100vh;height:100svh;height:100dvh/);
  assert.match(css, /\.splash-overlay\{[^}]*background:#0b162e/);
  /* Extreme aspects keep the whole lockup: contained film over the
     blurred poster fill, never a cropped title or credit. */
  assert.match(css, /@media\(orientation:portrait\) and \(max-aspect-ratio:51\/100\)\{\.splash-fill\{display:block\}\.splash-video\{object-fit:contain\}\}/);
  assert.match(css, /@media\(orientation:landscape\) and \(min-aspect-ratio:7\/3\)\{\.splash-fill\{display:block\}\.splash-video\{object-fit:contain\}\}/);
  assert.doesNotMatch(splash, /atob|base64|TextDecoder/);
});

test("the studio header is a slim Paycore-style bar: essentials only, extras in the More menu", () => {
  const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
  const provider = readFileSync(new URL("../components/i18n/I18nProvider.tsx", import.meta.url), "utf8");
  // Focus, Blueprint and Language live behind one More menu in the studio.
  assert.match(studio, /aria-haspopup="menu"/);
  assert.match(studio, /className="studio2-menu" role="menu"/);
  assert.match(studio, /<LanguageSelector inline id="studio-language" \/>/);
  // The book title is the only shrinking element; the export stays the one primary action.
  assert.match(css, /\.studio2-book-title\{[^}]*flex:1 1 120px/);
  assert.match(css, /\.studio2-topbar\{[^}]*padding:8px 16px/);
  assert.doesNotMatch(css, /196px|216px/);
  // At phone widths the lens switch wraps to its own row and text labels drop to icons.
  assert.match(css, /@media\(max-width:820px\)\{[\s\S]*?\.studio2-lens-switch\{order:5;flex:1 1 100%/);
  // Language moved out of the floating pill: the provider renders no pill,
  // and the workspace sidebar footer carries the selector instead.
  assert.doesNotMatch(provider, /<LanguageSelector \/>\n/);
  assert.match(bookStudio, /<LanguageSelector inline id="sidebar-language" \/>/);
});

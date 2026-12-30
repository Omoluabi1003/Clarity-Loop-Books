import assert from "node:assert/strict";
import test from "node:test";
import { buildBlueprint } from "../lib/ai";
import { buildBrainBlueprint, generateBrainChapter, generateText, parseBrainBlueprint, type BrainGenerateFn } from "../lib/brain";
import { buildBookDna } from "../lib/book-dna";
import { calculateBookBudget } from "../lib/book-budget";
import { analyzeChapterQuality } from "../lib/quality";
import type { Book, BookForm, Chapter } from "../lib/types";

const form: BookForm = {
  title: "The Clarity Loop", subtitle: "", authorName: "Paul A.K. Iyogun", authorBio: "", authorEmail: "", authorWebsite: "", publisherCredit: "ETL GIS Consulting LLC",
  idea: "Modernization is the adoption of new ways of creating clarity.", genre: "Business", targetAudience: "Leaders modernizing professional workflows",
  tone: "Professional and insightful", writingStyle: "Framework-driven and practical", chapterCount: 3, targetPageCount: 30, wordsPerPage: 275,
  chapterSizePreference: "auto", customChapterWords: 0, aiAssistanceLevel: "full", coverDirection: "",
};

type FetchCall = { url: string; init?: RequestInit };

function geminiResponse(text: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
  } as Response;
}

test("generateText parses a Gemini reply and sends the key in the header", async () => {
  const calls: FetchCall[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return geminiResponse("Brain says hello.");
  }) as typeof fetch;
  const result = await generateText("Say hello", { apiKey: "test-key", fetchFn });
  assert.equal(result?.text, "Brain says hello.");
  assert.equal(result?.model, "gemini-3.5-flash");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /gemini-3\.5-flash:generateContent/);
  assert.equal((calls[0].init?.headers as Record<string, string>)["x-goog-api-key"], "test-key");
});

test("generateText falls back to the next model on a 503", async () => {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return urls.length === 1 ? geminiResponse("", 503) : geminiResponse("Second model answered.");
  }) as typeof fetch;
  const result = await generateText("Say hello", { apiKey: "test-key", fetchFn });
  assert.equal(result?.text, "Second model answered.");
  assert.equal(result?.model, "gemini-3.5-flash-lite");
  assert.equal(urls.length, 2);
});

test("generateText returns null with no key and when every model fails", async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    assert.equal(await generateText("Say hello"), null);
  } finally {
    if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
  }
  const failingFetch = (async () => geminiResponse("", 500)) as typeof fetch;
  assert.equal(await generateText("Say hello", { apiKey: "test-key", fetchFn: failingFetch }), null);
  const throwingFetch = (async () => { throw new Error("network down"); }) as typeof fetch;
  assert.equal(await generateText("Say hello", { apiKey: "test-key", fetchFn: throwingFetch }), null);
});

const validBlueprintJson = JSON.stringify({
  chapters: [1, 2, 3].map((n) => ({
    title: `A Real Chapter Title ${n}`,
    thesis: `Thesis for chapter ${n} about creating clarity through action.`,
    summary: `Summary for chapter ${n}. It covers a distinct movement in the reader journey.`,
    outline: ["Opening movement", "Central development", "Closing insight"],
    readerTakeaway: `Takeaway for chapter ${n}.`,
  })),
});

test("parseBrainBlueprint accepts valid JSON and rejects garbage", () => {
  const plans = parseBrainBlueprint(`\`\`\`json\n${validBlueprintJson}\n\`\`\``, 3);
  assert.equal(plans?.length, 3);
  assert.equal(plans?.[0].title, "A Real Chapter Title 1");
  assert.equal(parseBrainBlueprint("not json at all", 3), null);
  assert.equal(parseBrainBlueprint(JSON.stringify({ chapters: [{ title: "Only one" }] }), 3), null);
  assert.equal(parseBrainBlueprint(JSON.stringify({ chapters: [1, 2, 3].map(() => ({ title: "", thesis: "x", summary: "y", outline: ["a", "b"] })) }), 3), null);
  assert.equal(parseBrainBlueprint(validBlueprintJson, 4), null);
});

test("buildBrainBlueprint merges brain plans into the chapter shape with budget targets", async () => {
  const generate: BrainGenerateFn = async () => ({ text: validBlueprintJson, model: "gemini-3.5-flash" });
  const dna = buildBookDna(form);
  const result = await buildBrainBlueprint(form, dna, generate);
  assert.ok(result);
  assert.equal(result.model, "gemini-3.5-flash");
  assert.equal(result.chapters.length, 3);
  const budget = calculateBookBudget(form);
  result.chapters.forEach((chapter, index) => {
    assert.equal(chapter.title, `A Real Chapter Title ${index + 1}`);
    assert.equal(chapter.selectedTitle, chapter.title);
    assert.equal(chapter.targetWordCount, budget.chapterBudgets[index]);
    assert.ok(chapter.outline.length >= 3);
    assert.ok(chapter.readerTakeaway?.includes("Takeaway"));
    assert.equal(chapter.titleContext?.title, chapter.title);
  });
});

test("buildBrainBlueprint returns null on garbage so the route can fall back", async () => {
  const garbage: BrainGenerateFn = async () => ({ text: "I cannot help with that.", model: "gemini-3.5-flash" });
  assert.equal(await buildBrainBlueprint(form, buildBookDna(form), garbage), null);
  const failing: BrainGenerateFn = async () => null;
  assert.equal(await buildBrainBlueprint(form, buildBookDna(form), failing), null);
  // The deterministic fallback the route uses in that case still works.
  assert.equal(buildBlueprint(form).length, 3);
});

function brainBook(chapter: Chapter): Book {
  const now = new Date().toISOString();
  return {
    id: "brain-book", title: form.title, subtitle: "", authorName: form.authorName, authorBio: "", publisherCredit: form.publisherCredit, idea: form.idea,
    genre: form.genre, targetAudience: form.targetAudience, tone: form.tone, writingStyle: form.writingStyle, chapterCount: 1, targetPageCount: 1,
    wordsPerPage: 275, targetWords: chapter.targetWordCount, averageWordsPerChapter: chapter.targetWordCount, actualWords: 0, actualEstimatedPages: 0,
    chapterSizePreference: "auto", aiAssistanceLevel: "full",
    bookDna: { thesis: form.idea, promise: "Create clarity through action.", tone: form.tone, audience: form.targetAudience, readingLevel: "Professional", voice: form.writingStyle, themes: ["clarity", "action"], styleRules: ["Use original examples"] },
    coverPrompt: "", qualityScore: 100, status: "blueprint", progress: 0, updatedAt: now, createdAt: now, color: "midnight", chapters: [chapter],
  };
}

const cleanProse = [
  "The morning the migration stalled, the team stopped arguing about the plan and started writing down what they actually knew.",
  "That single habit changed the room. Facts went on the left side of the page, guesses on the right, and the next step had to come from the facts.",
  "Within a week the work moved again, not because certainty had arrived, but because everyone could finally see the same problem at the same time.",
  "Clarity, it turned out, was not the reward for finishing the work. It was the method that made the work finishable.",
].join("\n\n");

test("generateBrainChapter returns a clean first draft without a revision pass", async () => {
  const chapter = buildBlueprint(form)[0];
  chapter.targetWordCount = 60;
  const book = brainBook(chapter);
  let calls = 0;
  const generate: BrainGenerateFn = async () => { calls += 1; return { text: cleanProse, model: "gemini-3.5-flash" }; };
  const result = await generateBrainChapter(book, chapter, { generate });
  assert.ok(result);
  assert.equal(result.revised, false);
  assert.equal(calls, 1);
  assert.match(result.content, /migration stalled/);
});

test("the loop sends a leaked draft back for one revision with the quality flags", async () => {
  const chapter = buildBlueprint(form)[0];
  chapter.targetWordCount = 60;
  const book = brainBook(chapter);
  const prompts: string[] = [];
  const generate: BrainGenerateFn = async (prompt) => {
    prompts.push(prompt);
    return prompts.length === 1
      ? { text: `Book DNA says to guide a professional through this idea.\n\n${cleanProse}`, model: "gemini-3.5-flash" }
      : { text: cleanProse, model: "gemini-3.5-flash" };
  };
  const result = await generateBrainChapter(book, chapter, { generate });
  assert.ok(result);
  assert.equal(result.revised, true);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /REVISION REQUIRED/);
  assert.match(prompts[1], /prompt_leakage/);
  assert.equal(analyzeChapterQuality({ ...chapter, content: result.content }, [{ ...chapter, content: result.content }]).flags.includes("prompt_leakage"), false);
});

test("the loop expands an underdeveloped draft in the same revision pass", async () => {
  const chapter = buildBlueprint(form)[0];
  chapter.targetWordCount = 200;
  const book = brainBook(chapter);
  const longProse = Array.from({ length: 8 }, (_, i) => `Lesson ${i + 1} from the work: the team named one unknown, chose one small test, wrote down the result, and let that result, and only that result, decide the next commitment they made together.`).join("\n\n");
  const prompts: string[] = [];
  const generate: BrainGenerateFn = async (prompt) => {
    prompts.push(prompt);
    return prompts.length === 1 ? { text: "A short opening thought.", model: "gemini-3.5-flash" } : { text: longProse, model: "gemini-3.5-flash-lite" };
  };
  const result = await generateBrainChapter(book, chapter, { generate });
  assert.ok(result);
  assert.equal(result.revised, true);
  assert.match(prompts[1], /underdeveloped/);
  assert.ok(result.content.split(/\s+/).length >= 170);
});

test("generateBrainChapter returns null when the brain fails so the route can fall back", async () => {
  const chapter = buildBlueprint(form)[0];
  const book = brainBook(chapter);
  const generate: BrainGenerateFn = async () => null;
  assert.equal(await generateBrainChapter(book, chapter, { generate }), null);
});

test("generateBrainChapter reports its real stages, in order, as it works", async () => {
  const chapter = buildBlueprint(form)[0];
  chapter.targetWordCount = 60;
  const book = brainBook(chapter);
  const stages: string[] = [];
  const generate: BrainGenerateFn = async () => ({ text: cleanProse, model: "gemini-3.5-flash" });
  const result = await generateBrainChapter(book, chapter, { generate, onStage: (stage) => stages.push(stage) });
  assert.ok(result);
  assert.equal(result.revised, false);
  assert.deepEqual(stages, ["drafting", "checking"]);
});

test("the revision stage is only reported when the checks actually ask for one", async () => {
  const chapter = buildBlueprint(form)[0];
  chapter.targetWordCount = 60;
  const book = brainBook(chapter);
  const stages: string[] = [];
  const prompts: string[] = [];
  const generate: BrainGenerateFn = async (prompt) => {
    prompts.push(prompt);
    return prompts.length === 1
      ? { text: `Book DNA says to guide a professional through this idea.\n\n${cleanProse}`, model: "gemini-3.5-flash" }
      : { text: cleanProse, model: "gemini-3.5-flash" };
  };
  const result = await generateBrainChapter(book, chapter, { generate, onStage: (stage) => stages.push(stage) });
  assert.ok(result);
  assert.equal(result.revised, true);
  assert.deepEqual(stages, ["drafting", "checking", "revising", "checking"]);
});

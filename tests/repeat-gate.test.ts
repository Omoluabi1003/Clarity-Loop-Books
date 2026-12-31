import assert from "node:assert/strict";
import test from "node:test";
import { buildBlueprint } from "../lib/ai";
import { generateBrainChapter, type BrainGenerateFn } from "../lib/brain";
import { REPEAT_GATE_MAX_REPAIRS, scanDraftForRepeats, stripRepeatedParagraphs } from "../lib/repeat-gate";
import type { Book, BookForm, Chapter } from "../lib/types";

const form: BookForm = {
  title: "The Clarity Loop", subtitle: "", authorName: "Paul A.K. Iyogun", authorBio: "", authorEmail: "", authorWebsite: "", publisherCredit: "ETL GIS Consulting LLC",
  idea: "Modernization is the adoption of new ways of creating clarity.", genre: "Business", targetAudience: "Leaders modernizing professional workflows",
  tone: "Professional and insightful", writingStyle: "Framework-driven and practical", chapterCount: 3, targetPageCount: 30, wordsPerPage: 275,
  chapterSizePreference: "auto", customChapterWords: 0, aiAssistanceLevel: "full", coverDirection: "",
};

const REPEATED_SENTENCE = "The river survey crew marked every bend before the county would fund the bridge.";
const FERRY_PARAGRAPH = "When the ferry stopped running in October, the market women crossed at dawn in rented canoes, balancing baskets of peppers and cloth, while the ferryman watched from the bank and counted the season he had lost to the rising water.";
const COMMITTEE_SENTENCE = "The committee agreed that the river survey would guide every later decision about the bridge.";

const EXISTING_CHAPTER_CONTENT = [REPEATED_SENTENCE, FERRY_PARAGRAPH, COMMITTEE_SENTENCE].join("\n\n");

const CLEAN_PROSE = [
  "The morning the migration stalled, the team stopped arguing about the plan and started writing down what they actually knew.",
  "That single habit changed the room. Facts went on the left side of the page, guesses on the right, and the next step had to come from the facts.",
  "Within a week the work moved again, not because certainty had arrived, but because everyone could finally see the same problem at the same time.",
  "Clarity, it turned out, was not the reward for finishing the work. It was the method that made the work finishable.",
].join("\n\n");

function seededChapters(): { existing: Chapter; draft: Chapter } {
  const chapters = buildBlueprint(form);
  const existing = { ...chapters[0], chapterNumber: 1, content: EXISTING_CHAPTER_CONTENT };
  const draft = { ...chapters[1], chapterNumber: 2, content: "" };
  return { existing, draft };
}

function bookWith(chapters: Chapter[]): Book {
  const now = new Date().toISOString();
  return {
    id: "repeat-gate-book", title: form.title, subtitle: "", authorName: form.authorName, authorBio: "", publisherCredit: form.publisherCredit, idea: form.idea,
    genre: form.genre, targetAudience: form.targetAudience, tone: form.tone, writingStyle: form.writingStyle, chapterCount: chapters.length, targetPageCount: 1,
    wordsPerPage: 275, targetWords: 120, averageWordsPerChapter: 60, actualWords: 0, actualEstimatedPages: 0,
    chapterSizePreference: "auto", aiAssistanceLevel: "full",
    bookDna: { thesis: form.idea, promise: "Create clarity through action.", tone: form.tone, audience: form.targetAudience, readingLevel: "Professional", voice: form.writingStyle, themes: ["clarity", "action"], styleRules: ["Use original examples"] },
    coverPrompt: "", qualityScore: 100, status: "blueprint", progress: 0, updatedAt: now, createdAt: now, color: "midnight", chapters,
  };
}

test("the gate catches an exact sentence repeated from an earlier chapter", () => {
  const { existing } = seededChapters();
  const draft = `${CLEAN_PROSE}\n\n${REPEATED_SENTENCE}`;
  const findings = scanDraftForRepeats(draft, [existing]);
  const sentenceFinding = findings.find((finding) => finding.kind === "repeated_sentence");
  assert.ok(sentenceFinding, `expected a repeated_sentence finding, got ${JSON.stringify(findings)}`);
  assert.equal(sentenceFinding.sourceChapterNumber, 1);
  assert.match(sentenceFinding.detail, /chapter 1/);
});

test("the gate catches a repeated ten-word phrase inside a different sentence", () => {
  const { existing } = seededChapters();
  const draft = "Nobody in the room expected that the river survey would guide every later decision about the bridge so completely, yet that is exactly what happened over the following year of arguments, site visits, revised drawings, and hard compromises.";
  const findings = scanDraftForRepeats(draft, [existing]);
  const phraseFinding = findings.find((finding) => finding.kind === "repeated_phrase");
  assert.ok(phraseFinding, `expected a repeated_phrase finding, got ${JSON.stringify(findings)}`);
  assert.equal(phraseFinding.sourceChapterNumber, 1);
});

test("the gate catches a near-duplicate paragraph from an earlier chapter", () => {
  const { existing } = seededChapters();
  const nearDuplicate = FERRY_PARAGRAPH.replace("rented canoes", "hired canoes").replace("from the bank", "from the shore");
  const findings = scanDraftForRepeats(nearDuplicate, [existing]);
  const paragraphFinding = findings.find((finding) => finding.kind === "near_duplicate_paragraph");
  assert.ok(paragraphFinding, `expected a near_duplicate_paragraph finding, got ${JSON.stringify(findings)}`);
  assert.equal(paragraphFinding.sourceChapterNumber, 1);
});

test("the gate catches a paragraph the draft repeats inside itself", () => {
  const draft = [FERRY_PARAGRAPH, CLEAN_PROSE.split("\n\n")[0], FERRY_PARAGRAPH].join("\n\n");
  const findings = scanDraftForRepeats(draft, []);
  assert.ok(
    findings.some((finding) => finding.kind === "repeated_within_chapter"),
    `expected a repeated_within_chapter finding, got ${JSON.stringify(findings)}`,
  );
});

test("a draft that repeats nothing passes the gate clean", () => {
  const { existing } = seededChapters();
  assert.deepEqual(scanDraftForRepeats(CLEAN_PROSE, [existing]), []);
});

test("the deterministic strip removes a copied paragraph and keeps the original text", () => {
  const { existing } = seededChapters();
  const unique = "A new paragraph about the county archive, where the survey maps were kept in a tin box above the flood line.";
  const stripped = stripRepeatedParagraphs(`${unique}\n\n${FERRY_PARAGRAPH}`, [existing]);
  assert.match(stripped, /county archive/);
  assert.doesNotMatch(stripped, /market women crossed/);
});

test("the brain repair loop rewrites a repeating draft and returns it clean", async () => {
  const { existing, draft } = seededChapters();
  draft.targetWordCount = 60;
  const book = bookWith([existing, draft]);
  const prompts: string[] = [];
  const generate: BrainGenerateFn = async (prompt) => {
    prompts.push(prompt);
    return prompt.includes("REPEAT GATE REVISION")
      ? { text: CLEAN_PROSE, model: "gemini-3.5-flash" }
      : { text: `${CLEAN_PROSE}\n\n${REPEATED_SENTENCE}`, model: "gemini-3.5-flash" };
  };
  const result = await generateBrainChapter(book, draft, { generate });
  assert.ok(result);
  assert.equal(result.repeatGate, "clean");
  assert.deepEqual(result.repeatFindings, []);
  assert.ok(result.repeatRepairs >= 1, "expected at least one repeat repair attempt");
  const repairPrompt = prompts.find((prompt) => prompt.includes("REPEAT GATE REVISION"));
  assert.ok(repairPrompt, "expected a repeat gate repair prompt");
  assert.match(repairPrompt, /repeated from chapter 1/);
  assert.match(repairPrompt, /river survey crew marked every bend/);
  assert.doesNotMatch(result.content, /river survey crew marked/);
});

test("a draft that still repeats after the bounded repairs comes back flagged, never clean", async () => {
  const { existing, draft } = seededChapters();
  draft.targetWordCount = 60;
  const book = bookWith([existing, draft]);
  const generate: BrainGenerateFn = async () => ({ text: `${CLEAN_PROSE}\n\n${REPEATED_SENTENCE}`, model: "gemini-3.5-flash" });
  const result = await generateBrainChapter(book, draft, { generate });
  assert.ok(result);
  assert.equal(result.repeatGate, "flagged");
  assert.equal(result.repeatRepairs, REPEAT_GATE_MAX_REPAIRS);
  assert.ok(result.repeatFindings.length > 0, "expected the remaining repeats to be reported");
  assert.ok(result.repeatFindings.some((finding) => finding.sourceChapterNumber === 1));
});

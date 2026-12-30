import assert from "node:assert/strict";
import test from "node:test";
import { buildChapterPrompt, writeSampleChapter } from "../lib/ai";
import { buildBrainBlueprintPrompt } from "../lib/brain";
import { buildBookDna } from "../lib/book-dna";
import { analyzeBookOriginality, analyzeChapterOriginality, countTemplateFingerprints, detectCopyrightRewriteRequest } from "../lib/originality";
import { processSalesUpload, sampleSalesRows } from "../lib/market-intelligence";
import { aiSourceLabel } from "../lib/studio-v2";
import { isNonEmptyString, isNumberInRange, isRecord, isStringArray } from "../lib/validate";
import { sampleBooks } from "../lib/templates";
import type { Book, BookForm, Chapter } from "../lib/types";
import { POST as exportPOST } from "../app/api/export/route";
import { POST as feedbackPOST } from "../app/api/feedback/route";
import { layoutCoverTitle } from "../lib/cover-layout";
import { getFeedbackLog } from "../lib/feedback-log";

function chapterWith(book: Book, number: number, content: string, targetWordCount = 100): Chapter {
  const base = structuredClone(book.chapters[0]);
  return { ...base, id: `strike-chapter-${number}`, chapterNumber: number, title: `Chapter ${number} title`, selectedTitle: `Chapter ${number} title`, summary: `Summary for chapter ${number}.`, content, targetWordCount, status: "drafted" };
}

function bookWithChapters(contents: string[]): Book {
  const base = structuredClone(sampleBooks[0]);
  const chapters = contents.map((content, index) => chapterWith(base, index + 1, content));
  return { ...base, id: "strike-book", title: "An Original Book", subtitle: "A subtitle", authorName: "A. Writer", authorBio: "A short bio.", chapterCount: chapters.length, targetWords: contents.join(" ").split(/\s+/).length, targetPageCount: 10, chapters, useDesignedCover: true };
}

const UNIQUE_ONE = "Mara kept the lighthouse log in a hand nobody else could read. Each entry named the wind, the tide, and one small kindness she had witnessed on the harbour steps that morning before the boats went out. She wrote about the cooper's son learning to splice rope, and about the widow who traded plum jam for lamp oil when the nights drew in early. None of this was grand, but all of it was hers to record.";
const UNIQUE_TWO = "The cooper's workshop smelled of oak shavings and brine. Tomas planed each stave until it sang under his thumb, then bound the barrel with iron hoops his grandfather had hammered in the same yard. People brought him broken casks from three villages because his repairs held through winter storms, and because he never once charged a neighbour who had lost a boat. His ledger, unlike Mara's, was mostly numbers and owed favours.";

test("originality: a passage planted in two chapters flags both chapters", () => {
  const shared = "the harbour bell rang over the water while the fishermen mended their nets together at dawn";
  const book = bookWithChapters([
    `${UNIQUE_ONE}\n\nOn the last morning of the season, ${shared}, and Mara wrote the sound down twice so she would not forget it.`,
    `${UNIQUE_TWO}\n\nTomas heard it too: ${shared}, clear across the yard, and he marked the hour in his ledger beside a debt forgiven.`,
  ]);
  const report = analyzeBookOriginality(book);
  assert.equal(report.clean, false);
  assert.deepEqual(report.flaggedChapterNumbers, [1, 2]);
  for (const chapter of report.chapters) {
    assert.ok(chapter.findings.some((finding) => finding.kind === "repeated_passage"), `chapter ${chapter.chapterNumber} should carry a repeated passage finding`);
  }
});

test("originality: a clean, original manuscript passes", () => {
  const book = bookWithChapters([UNIQUE_ONE, UNIQUE_TWO]);
  const report = analyzeBookOriginality(book);
  assert.equal(report.clean, true, JSON.stringify(report.chapters.flatMap((chapter) => chapter.findings)));
});

test("originality: the studio template writer trips the template density flag", () => {
  const base = structuredClone(sampleBooks[0]);
  const chapter = { ...structuredClone(base.chapters[0]), targetWordCount: 700, content: "" };
  const content = writeSampleChapter(base, chapter);
  const fingerprints = countTemplateFingerprints(content);
  assert.ok(fingerprints.hits >= 3, `expected at least 3 template fingerprints, found ${fingerprints.hits}`);
  const result = analyzeChapterOriginality({ ...chapter, content }, [{ ...chapter, content }]);
  assert.equal(result.status, "flagged");
  assert.ok(result.findings.some((finding) => finding.kind === "template_phrase"));
});

test("originality: a paragraph repeated inside one chapter is flagged", () => {
  const paragraph = "The night ferry crossed without lights because the captain trusted the channel more than the chart, and every passenger held their breath until the far shore showed its lamps.";
  const book = bookWithChapters([`${paragraph}\n\n${UNIQUE_ONE}\n\n${paragraph}`]);
  const result = analyzeChapterOriginality(book.chapters[0], book.chapters);
  assert.equal(result.status, "flagged");
  assert.ok(result.findings.some((finding) => finding.kind === "repeated_within_chapter"));
});

test("refusal: rewriting a named published work is refused, ordinary author language is not", () => {
  assert.equal(detectCopyrightRewriteRequest(["Please rewrite this chapter from \"Pride and Prejudice\" in modern English."]).refused, true);
  assert.equal(detectCopyrightRewriteRequest(["Paraphrase the following passage so it sounds like mine."]).refused, true);
  assert.equal(detectCopyrightRewriteRequest(["A memoir about how my grandmother rewrote the rules of our family business."]).refused, false);
  assert.equal(detectCopyrightRewriteRequest(["How a small team can rewrite its habits and reproduce good results every week."]).refused, false);
  assert.equal(detectCopyrightRewriteRequest([undefined, ""]).refused, false);
});

test("language: a French book produces French brain prompts, an English book is unchanged", () => {
  const base = structuredClone(sampleBooks[0]);
  const frenchBook: Book = { ...base, language: "fr" };
  const frenchPrompt = buildChapterPrompt(frenchBook, frenchBook.chapters[0]);
  assert.match(frenchPrompt, /The book's language is French/);
  assert.match(frenchPrompt, /Originality is a hard rule/);
  const englishPrompt = buildChapterPrompt(base, base.chapters[0]);
  assert.ok(!englishPrompt.includes("The book's language is"), "English prompts must not gain a language instruction");
  const form: BookForm = { title: "Un Livre", subtitle: "", authorName: "A. Writer", authorBio: "", authorEmail: "", authorWebsite: "", publisherCredit: "", idea: "Une idee originale", genre: "Memoir", targetAudience: "lecteurs", tone: "Calme", writingStyle: "Clair", chapterCount: 3, targetPageCount: 90, wordsPerPage: 275, chapterSizePreference: "auto", customChapterWords: 2500, aiAssistanceLevel: "guided", coverDirection: "", language: "fr" };
  const blueprintPrompt = buildBrainBlueprintPrompt(form, buildBookDna(form));
  assert.match(blueprintPrompt, /The book's language is French/);
  assert.match(blueprintPrompt, /Originality is a hard rule/);
});

test("source label: the fallback is labelled as English in a non-English book", () => {
  assert.equal(aiSourceLabel({ source: "studio-sample" }, "fr"), "Studio sample, in English");
  assert.equal(aiSourceLabel({ source: "studio-sample" }, "en"), "Studio sample");
  assert.equal(aiSourceLabel({ source: "studio-sample" }), "Studio sample");
});

test("validation helpers reject wrong shapes", () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isNonEmptyString(" x "), true);
  assert.equal(isNonEmptyString("  "), false);
  assert.equal(isNonEmptyString(4), false);
  assert.equal(isNumberInRange(3, 1, 5), true);
  assert.equal(isNumberInRange(Number.NaN, 1, 5), false);
  assert.equal(isStringArray(["a"]), true);
  assert.equal(isStringArray(["a", 2]), false);
});

test("market intelligence: sample rows are marked as sample data", () => {
  assert.ok(sampleSalesRows.length > 0);
  assert.ok(sampleSalesRows.every((row) => row.isSample === true));
});

test("market intelligence: XLSX uploads are refused honestly instead of accepted empty", async () => {
  const file = new File(["not a real workbook"], "report.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  await assert.rejects(processSalesUpload(file), /CSV/);
});

test("feedback route: feedback is stored in the team log even without a webhook", async () => {
  delete process.env.FEEDBACK_WEBHOOK_URL;
  const request = new Request("http://localhost/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "bug", severity: "low", message: "The export button did nothing on my phone.", bookTitle: "Test Book" }) });
  const response = await feedbackPOST(request);
  assert.equal(response.status, 200);
  const body = await response.json() as { delivered: boolean; channel?: string };
  assert.equal(body.delivered, true);
  assert.equal(body.channel, "team_log");
  assert.ok(getFeedbackLog().some((entry) => entry.message.includes("export button did nothing")));
});

test("cover layout: the sample title is never crushed into one word per line", () => {
  const layout = layoutCoverTitle("The Clear Way Forward");
  assert.ok(layout.lines.length <= 3, `expected at most 3 lines, got ${JSON.stringify(layout.lines)}`);
  assert.ok(layout.lines.every((line) => line.trim().split(/\s+/).length >= 2), `no line may hold a single word: ${JSON.stringify(layout.lines)}`);
  assert.equal(layout.lines.join(" "), "The Clear Way Forward");
});

test("cover layout: a long title wraps into balanced lines and a smaller size", () => {
  const long = layoutCoverTitle("When the River Learned to Sing Over the Mountains of Home");
  const short = layoutCoverTitle("Home");
  assert.ok(long.lines.length >= 2 && long.lines.length <= 4);
  const lengths = long.lines.map((line) => line.length);
  assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 12, `lines should be balanced: ${JSON.stringify(long.lines)}`);
  assert.ok(long.fontSizeCqw < short.fontSizeCqw, "a longer title must set smaller than a short one");
  assert.deepEqual(short.lines, ["Home"]);
});

test("export route: originality flags block the publish-ready file but never the draft", async () => {
  const shared = "the harbour bell rang over the water while the fishermen mended their nets together at dawn";
  const book = bookWithChapters([
    `${UNIQUE_ONE}\n\nOn the last morning of the season, ${shared}, and Mara wrote the sound down twice so she would not forget it.`,
    `${UNIQUE_TWO}\n\nTomas heard it too: ${shared}, clear across the yard, and he marked the hour in his ledger beside a debt forgiven.`,
  ]);
  const publishRequest = new Request("http://localhost/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ book, format: "pdf" }) });
  const publishResponse = await exportPOST(publishRequest);
  assert.equal(publishResponse.status, 409);
  const publishBody = await publishResponse.json() as { error: string };
  assert.match(publishBody.error, /originality/i);
  const draftRequest = new Request("http://localhost/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ book, format: "pdf", draft: true }) });
  const draftResponse = await exportPOST(draftRequest);
  assert.equal(draftResponse.status, 200);
  assert.match(draftResponse.headers.get("Content-Type") || "", /application\/pdf/);
});

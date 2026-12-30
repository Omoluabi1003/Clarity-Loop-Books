import assert from "node:assert/strict";
import test from "node:test";
import {
  GENERATION_JOBS_STORAGE_KEY,
  __resetGenerationJobs,
  __setGenerationStorageForTests,
  consumeGenerationJob,
  generationJobKey,
  getGenerationJob,
  jobsToResume,
  loadPersistedJobs,
  parsePersistedJobs,
  progressSteps,
  resumePendingGenerations,
  startChapterGeneration,
  type GenerationResult,
  type PersistedGenerationJob,
} from "../lib/generation-jobs";
import type { Book, Chapter } from "../lib/types";

/* Paul, 2026-12-30: tapping Write My Chapter and then leaving the app
   killed the writing. These tests pin the store that now owns the run:
   it lives outside the studio component, persists a record per book
   and chapter, restarts cut off runs on load, and keeps finished drafts
   waiting until the studio shows them. */

class FakeStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

const chapter = { id: "ch-1", chapterNumber: 1, title: "One", content: "", targetWordCount: 500 } as unknown as Chapter;
const book = { id: "book-1", title: "Test Book", wordsPerPage: 275, chapters: [chapter] } as unknown as Book;

const result: GenerationResult = {
  manuscriptContent: "Draft text.",
  content: "Draft text.",
  actualWordCount: 2,
  estimatedPages: 1,
  qualityFlags: [],
  qualityScore: 90,
  qualityStatus: "strong",
  leakageDetected: false,
  duplicateDetected: false,
  status: "drafted",
  source: "studio-sample",
} as unknown as GenerationResult;

function ndjsonResponse(events: Record<string, unknown>[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
}

function setup(): FakeStorage {
  __resetGenerationJobs();
  const storage = new FakeStorage();
  __setGenerationStorageForTests(storage);
  return storage;
}

test("parsePersistedJobs keeps honest records and drops broken ones", () => {
  const good: PersistedGenerationJob = { bookId: "book-1", chapterId: "ch-1", action: "write", startedAt: 123, status: "running", book, chapter };
  const doneNoResult = { ...good, status: "done" };
  const mismatched = { ...good, chapterId: "ch-2" };
  const raw = JSON.stringify([good, doneNoResult, mismatched, { nope: true }, "junk"]);
  const parsed = parsePersistedJobs(raw);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].chapterId, "ch-1");
  assert.deepEqual(parsePersistedJobs("not json"), []);
  assert.deepEqual(parsePersistedJobs(null), []);
});

test("jobsToResume restarts cut off runs and restores waiting drafts, skipping live ones", () => {
  const running: PersistedGenerationJob = { bookId: "book-1", chapterId: "ch-1", action: "write", startedAt: 1, status: "running", book, chapter };
  const done: PersistedGenerationJob = { bookId: "book-1", chapterId: "ch-2", action: "write", startedAt: 2, status: "done", book, chapter: { ...chapter, id: "ch-2" } as Chapter, result };
  const { restart, restore } = jobsToResume([running, done], new Set());
  assert.deepEqual(restart, [running]);
  assert.deepEqual(restore, [done]);
  const skipped = jobsToResume([running, done], new Set([generationJobKey("book-1", "ch-1"), generationJobKey("book-1", "ch-2")]));
  assert.deepEqual(skipped, { restart: [], restore: [] });
});

test("progressSteps are driven by the stages the server reported", () => {
  const steps = progressSteps({ status: "running", stage: "drafting", stagesSeen: ["reading", "drafting"] });
  assert.deepEqual(steps.map((step) => step.state), ["done", "active", "waiting", "waiting", "waiting"]);
  const finishing = progressSteps({ status: "running", stage: "finishing", stagesSeen: ["reading", "drafting", "checking", "finishing"] });
  assert.equal(finishing.find((step) => step.stage === "revising")?.state, "not-needed");
  const done = progressSteps({ status: "done", stage: "finishing", stagesSeen: ["reading", "drafting", "checking", "finishing"] });
  assert.equal(done.find((step) => step.stage === "revising")?.state, "not-needed");
  assert.equal(done.find((step) => step.stage === "drafting")?.state, "done");
  const revised = progressSteps({ status: "done", stage: "finishing", stagesSeen: ["reading", "drafting", "checking", "revising", "checking", "finishing"] });
  assert.equal(revised.find((step) => step.stage === "revising")?.state, "done");
});

test("a run streams its stages, finishes, and persists the waiting draft", async () => {
  const storage = setup();
  const fetchFn = (async () => ndjsonResponse([
    { type: "stage", stage: "drafting" },
    { type: "stage", stage: "checking" },
    { type: "stage", stage: "finishing" },
    { type: "result", result },
  ])) as typeof fetch;
  const job = startChapterGeneration(book, chapter, "write", { fetchFn });
  assert.equal(job.status, "running");
  await job.settled;
  assert.equal(job.status, "done");
  assert.deepEqual(job.stagesSeen, ["reading", "drafting", "checking", "finishing"]);
  assert.equal(job.result?.content, "Draft text.");
  const persisted = loadPersistedJobs(storage);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].status, "done");
  assert.equal(persisted[0].result?.content, "Draft text.");
  consumeGenerationJob("book-1", "ch-1");
  assert.equal(getGenerationJob("book-1", "ch-1"), undefined);
  assert.deepEqual(loadPersistedJobs(storage), []);
});

test("a second start for the same chapter never starts a second run", async () => {
  setup();
  let calls = 0;
  const fetchFn = (async () => { calls += 1; return ndjsonResponse([{ type: "result", result }]); }) as typeof fetch;
  const first = startChapterGeneration(book, chapter, "write", { fetchFn });
  const second = startChapterGeneration(book, chapter, "write", { fetchFn });
  assert.equal(first, second);
  await first.settled;
  assert.equal(calls, 1);
});

test("a failed run says so and clears its record so it is not resumed", async () => {
  const storage = setup();
  const fetchFn = (async () => ndjsonResponse([{ type: "error", error: "Chapter generation failed. Your draft is unchanged." }])) as typeof fetch;
  const job = startChapterGeneration(book, chapter, "write", { fetchFn });
  await job.settled;
  assert.equal(job.status, "failed");
  assert.match(job.error ?? "", /Your draft is unchanged/);
  assert.deepEqual(loadPersistedJobs(storage), []);
});

test("a network failure with no answer keeps the record so the next load can resume it", async () => {
  const storage = setup();
  const fetchFn = (async () => { throw new Error("network down"); }) as typeof fetch;
  const job = startChapterGeneration(book, chapter, "write", { fetchFn });
  await job.settled;
  assert.equal(job.status, "failed");
  const persisted = loadPersistedJobs(storage);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].status, "running");
});

test("a page closing mid run (abort) is not a failure: the job and its record stay for the next load", async () => {
  const storage = setup();
  const abortingFetch = (async () => { throw new DOMException("The operation was aborted.", "AbortError"); }) as typeof fetch;
  const job = startChapterGeneration(book, chapter, "write", { fetchFn: abortingFetch });
  await job.settled;
  assert.equal(job.status, "running");
  assert.equal(loadPersistedJobs(storage).length, 1);
  // The next load sees the record, replaces the dead in-memory job, and
  // the writing restarts on its own.
  const workingFetch = (async () => ndjsonResponse([{ type: "result", result }])) as typeof fetch;
  const { restarted } = resumePendingGenerations({ fetchFn: workingFetch });
  assert.equal(restarted.length, 1);
  const resumed = getGenerationJob("book-1", "ch-1");
  assert.notEqual(resumed, job);
  assert.equal(resumed?.resumed, true);
  await resumed?.settled;
  assert.equal(resumed?.status, "done");
});

test("resume restarts a cut off run on its own and restores a waiting draft", async () => {
  const storage = setup();
  const cutOff: PersistedGenerationJob = { bookId: "book-1", chapterId: "ch-1", action: "write", startedAt: 5, status: "running", book, chapter };
  const waitingChapter = { ...chapter, id: "ch-2" } as Chapter;
  const waitingBook = { ...book, chapters: [chapter, waitingChapter] } as unknown as Book;
  const waiting: PersistedGenerationJob = { bookId: "book-1", chapterId: "ch-2", action: "write", startedAt: 6, status: "done", book: waitingBook, chapter: waitingChapter, result };
  storage.setItem(GENERATION_JOBS_STORAGE_KEY, JSON.stringify([cutOff, waiting]));
  let calls = 0;
  const fetchFn = (async () => { calls += 1; return ndjsonResponse([{ type: "result", result }]); }) as typeof fetch;
  const { restarted, restored } = resumePendingGenerations({ fetchFn });
  assert.equal(restarted.length, 1);
  assert.equal(restored.length, 1);
  const restoredJob = getGenerationJob("book-1", "ch-2");
  assert.equal(restoredJob?.status, "done");
  assert.equal(restoredJob?.result?.content, "Draft text.");
  const restartedJob = getGenerationJob("book-1", "ch-1");
  assert.equal(restartedJob?.resumed, true);
  await restartedJob?.settled;
  assert.equal(restartedJob?.status, "done");
  assert.equal(calls, 1);
});

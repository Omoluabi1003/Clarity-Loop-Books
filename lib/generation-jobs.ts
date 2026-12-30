import type { Book, Chapter } from "./types";
import type { AiActionId, ChapterApiResult } from "./studio-v2";

/* Chapter generation runs here, in a module level store, not inside the
   Chapter Studio component. Leaving the studio, switching chapters, or
   putting the app in the background does not cancel a run, because no
   component owns it. A record of every run is kept in local storage:
   while a run is live the record says so, and when a run finishes the
   finished draft stays in the record until the studio has shown it as a
   suggestion card. If the whole page is closed mid run, the fetch dies
   with the page (there is no server job store), but the record survives,
   and resumePendingGenerations restarts the run on the next load without
   the author tapping Write My Chapter again. The record is only cleared
   when the studio has shown the outcome, or when the server itself gave
   a final answer (an error response or an error event). A cut off fetch
   is never a final answer: the dying page's abort, and any network
   failure with no answer at all, both leave the record in place. */

export type GenerationStage = "reading" | "drafting" | "checking" | "revising" | "finishing";
export type GenerationJobStatus = "running" | "done" | "failed";
export type GenerationResult = ChapterApiResult & { error?: string };

export interface GenerationJob {
  key: string;
  bookId: string;
  chapterId: string;
  action: AiActionId;
  status: GenerationJobStatus;
  stage: GenerationStage;
  stagesSeen: GenerationStage[];
  startedAt: number;
  resumed: boolean;
  result?: GenerationResult;
  error?: string;
  /** Resolves when the live run settles. Runtime only, never persisted. */
  settled?: Promise<void>;
}

export interface PersistedGenerationJob {
  bookId: string;
  chapterId: string;
  action: AiActionId;
  startedAt: number;
  status: "running" | "done";
  book: Book;
  chapter: Chapter;
  result?: GenerationResult;
}

export const GENERATION_JOBS_STORAGE_KEY = "clarity-loop-generation-jobs-v1";

export const GENERATION_STAGE_ORDER: GenerationStage[] = ["reading", "drafting", "checking", "revising", "finishing"];

export const GENERATION_STAGE_LABELS: Record<GenerationStage, string> = {
  reading: "Reading your book and earlier chapters",
  drafting: "Writing the chapter draft",
  checking: "Checking the draft",
  revising: "Revising the draft, if the checks ask for it",
  finishing: "Finishing up",
};

export function generationJobKey(bookId: string, chapterId: string): string {
  return `${bookId}::${chapterId}`;
}

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

let storageOverride: StorageLike | null | undefined;

function defaultStorage(): StorageLike | null {
  if (storageOverride !== undefined) return storageOverride;
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch { /* storage can throw in private modes */ }
  return null;
}

const ACTIONS: readonly string[] = ["write", "rewrite", "expand", "shorten", "remove_repetition", "expand_cases", "regenerate_clean"];
const STAGES: readonly string[] = GENERATION_STAGE_ORDER;

export function parsePersistedJobs(raw: string | null): PersistedGenerationJob[] {
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const jobs: PersistedGenerationJob[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const book = record.book as Book | undefined;
    const chapter = record.chapter as Chapter | undefined;
    if (typeof record.bookId !== "string" || typeof record.chapterId !== "string") continue;
    if (typeof record.startedAt !== "number" || !Number.isFinite(record.startedAt)) continue;
    if (record.status !== "running" && record.status !== "done") continue;
    if (typeof record.action !== "string" || !ACTIONS.includes(record.action)) continue;
    if (!book || typeof book !== "object" || !Array.isArray(book.chapters)) continue;
    if (!chapter || typeof chapter !== "object" || typeof chapter.id !== "string" || chapter.id !== record.chapterId) continue;
    if (record.status === "done" && (!record.result || typeof record.result !== "object")) continue;
    jobs.push(record as unknown as PersistedGenerationJob);
  }
  return jobs;
}

export function loadPersistedJobs(storage: StorageLike | null = defaultStorage()): PersistedGenerationJob[] {
  if (!storage) return [];
  try { return parsePersistedJobs(storage.getItem(GENERATION_JOBS_STORAGE_KEY)); } catch { return []; }
}

export function savePersistedJobs(jobs: PersistedGenerationJob[], storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    if (jobs.length === 0) storage.removeItem(GENERATION_JOBS_STORAGE_KEY);
    else storage.setItem(GENERATION_JOBS_STORAGE_KEY, JSON.stringify(jobs));
  } catch { /* a full device must never break the writing itself */ }
}

/** Which records need work on load: running records with no live run are
    restarted, done records are restored so the draft is waiting. */
export function jobsToResume(records: PersistedGenerationJob[], liveKeys: ReadonlySet<string>): { restart: PersistedGenerationJob[]; restore: PersistedGenerationJob[] } {
  const restart: PersistedGenerationJob[] = [];
  const restore: PersistedGenerationJob[] = [];
  for (const record of records) {
    if (liveKeys.has(generationJobKey(record.bookId, record.chapterId))) continue;
    if (record.status === "running") restart.push(record);
    else restore.push(record);
  }
  return { restart, restore };
}

export type ProgressStepState = "done" | "active" | "waiting" | "not-needed";

export interface ProgressStep { stage: GenerationStage; label: string; state: ProgressStepState }

/** Step states for the progress view, driven only by the stages the
    server actually reported. The revising step is honest about being
    conditional: it reads "not-needed" when the run finished its checks
    without ever asking for a revision. */
export function progressSteps(job: Pick<GenerationJob, "status" | "stage" | "stagesSeen">): ProgressStep[] {
  const seen = new Set(job.stagesSeen);
  return GENERATION_STAGE_ORDER.map((stage) => {
    let state: ProgressStepState;
    if (stage === "revising" && !seen.has("revising") && (job.status === "done" || seen.has("finishing"))) {
      state = "not-needed";
    } else if (job.status !== "running") {
      state = seen.has(stage) ? "done" : "waiting";
    } else if (stage === job.stage) {
      state = "active";
    } else if (seen.has(stage)) {
      state = "done";
    } else {
      state = "waiting";
    }
    return { stage, label: GENERATION_STAGE_LABELS[stage], state };
  });
}

/* ------------------------------------------------------------------ */
/* The live store.                                                     */
/* ------------------------------------------------------------------ */

const jobs = new Map<string, GenerationJob>();
const liveRuns = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeGenerationJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getGenerationJob(bookId: string, chapterId: string): GenerationJob | undefined {
  return jobs.get(generationJobKey(bookId, chapterId));
}

export function listGenerationJobs(): GenerationJob[] {
  return [...jobs.values()];
}

function persist(job: GenerationJob, book: Book, chapter: Chapter): void {
  const records = loadPersistedJobs().filter((record) => generationJobKey(record.bookId, record.chapterId) !== job.key);
  if (job.status === "running" || job.status === "done") {
    records.push({ bookId: job.bookId, chapterId: job.chapterId, action: job.action, startedAt: job.startedAt, status: job.status, book, chapter, ...(job.result ? { result: job.result } : {}) });
  }
  savePersistedJobs(records);
}

function unpersist(key: string): void {
  savePersistedJobs(loadPersistedJobs().filter((record) => generationJobKey(record.bookId, record.chapterId) !== key));
}

export interface StartGenerationOptions {
  fetchFn?: typeof fetch;
  resumed?: boolean;
}

export function startChapterGeneration(book: Book, chapter: Chapter, action: AiActionId, options: StartGenerationOptions = {}): GenerationJob {
  const key = generationJobKey(book.id, chapter.id);
  const existing = jobs.get(key);
  if (existing && (existing.status === "running" || existing.status === "done")) return existing;
  const job: GenerationJob = {
    key,
    bookId: book.id,
    chapterId: chapter.id,
    action,
    status: "running",
    stage: "reading",
    stagesSeen: ["reading"],
    startedAt: Date.now(),
    resumed: Boolean(options.resumed),
  };
  jobs.set(key, job);
  persist(job, book, chapter);
  notify();
  job.settled = executeJob(job, book, chapter, action, options.fetchFn ?? fetch);
  return job;
}

async function executeJob(job: GenerationJob, book: Book, chapter: Chapter, action: AiActionId, fetchFn: typeof fetch): Promise<void> {
  liveRuns.add(job.key);
  // A definitive failure means the server answered and refused or
  // reported the run over: the record goes, nothing is resumed. Any
  // other failure leaves the record in place so the next load can pick
  // the writing back up.
  const fail = (message: string, definitive = true) => {
    job.status = "failed";
    job.error = message;
    liveRuns.delete(job.key);
    if (definitive) unpersist(job.key);
    notify();
  };
  const complete = (result: GenerationResult) => {
    job.status = "done";
    job.result = result;
    if (!job.stagesSeen.includes("finishing")) job.stagesSeen = [...job.stagesSeen, "finishing"];
    job.stage = "finishing";
    liveRuns.delete(job.key);
    persist(job, book, chapter);
    notify();
  };
  try {
    const response = await fetchFn("/api/chapter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ book, chapter, action, stream: true }) });
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      fail(data?.error || "Chapter generation failed. Your draft is unchanged.");
      return;
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("ndjson") || !response.body) {
      const data = (await response.json()) as GenerationResult;
      if (data.error) { fail(data.error); return; }
      complete(data);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawResult = false;
    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let event: { type?: string; stage?: string; result?: GenerationResult; error?: string };
      try { event = JSON.parse(trimmed) as typeof event; } catch { return; }
      if (event.type === "stage" && typeof event.stage === "string" && STAGES.includes(event.stage)) {
        job.stage = event.stage as GenerationStage;
        if (!job.stagesSeen.includes(job.stage)) job.stagesSeen = [...job.stagesSeen, job.stage];
        notify();
      } else if (event.type === "result" && event.result) {
        sawResult = true;
        complete(event.result);
      } else if (event.type === "error") {
        sawResult = true;
        fail(event.error || "Chapter generation failed. Your draft is unchanged.");
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    }
    if (buffer.trim()) handleLine(buffer);
    if (!sawResult && job.status === "running") {
      fail("The writing stopped before it finished. Your draft is unchanged. You can try again.", false);
    }
  } catch (reason) {
    if (job.status !== "running") return;
    if (reason instanceof DOMException && reason.name === "AbortError") {
      // The page is being closed or reloaded and the browser cut the
      // fetch on the way out. That is not a refusal: leave the job and
      // its record exactly as they are, so the next load resumes it.
      liveRuns.delete(job.key);
      return;
    }
    fail("The writing could not finish. Your draft is unchanged. You can try again.", false);
  }
}

/** The studio calls this once it has shown a finished draft as a card,
    or when the author dismisses a failure, so nothing is offered twice. */
export function consumeGenerationJob(bookId: string, chapterId: string): void {
  const key = generationJobKey(bookId, chapterId);
  if (jobs.delete(key)) notify();
  unpersist(key);
}

/** On app load: restart runs that were cut off (their page closed mid
    run) and restore finished drafts that are still waiting to be shown.
    Returns the records it acted on, for tests and logging. */
export function resumePendingGenerations(options: StartGenerationOptions = {}): { restarted: PersistedGenerationJob[]; restored: PersistedGenerationJob[] } {
  const records = loadPersistedJobs();
  const { restart, restore } = jobsToResume(records, liveRuns);
  for (const record of restore) {
    const key = generationJobKey(record.bookId, record.chapterId);
    if (!jobs.has(key)) {
      jobs.set(key, {
        key,
        bookId: record.bookId,
        chapterId: record.chapterId,
        action: record.action,
        status: "done",
        stage: "finishing",
        stagesSeen: [...GENERATION_STAGE_ORDER],
        startedAt: record.startedAt,
        resumed: true,
        result: record.result,
      });
    }
  }
  if (restore.length) notify();
  for (const record of restart) {
    // A leftover in-memory job whose fetch already died (its page was
    // reloaded in place, for example) must not block the fresh run.
    const key = generationJobKey(record.bookId, record.chapterId);
    if (jobs.has(key) && !liveRuns.has(key)) jobs.delete(key);
    startChapterGeneration(record.book, record.chapter, record.action, { ...options, resumed: true });
  }
  return { restarted: restart, restored: restore };
}

/** Test support: clear the in-memory store between cases. */
export function __resetGenerationJobs(): void {
  jobs.clear();
  liveRuns.clear();
  notify();
}

/** Test support: point persistence at a fake storage. */
export function __setGenerationStorageForTests(storage: StorageLike | null): void {
  storageOverride = storage;
}

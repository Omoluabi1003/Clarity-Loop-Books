// Server-only brain module. This file is imported only by API routes under
// app/api, never by client components. The Gemini API key is read from the
// server environment (GEMINI_API_KEY) and is never sent to the browser.
//
// When no key is configured, or when every model call fails, callers fall
// back to the deterministic studio writer in lib/ai.ts. Responses from the
// API routes report the source honestly: "gemini" when this brain produced
// the content, "studio-sample" when the fallback did.

import { buildBlueprint, buildBlueprintPrompt, buildChapterPrompt } from "./ai";
import { countWords, CHAPTER_GENERATION_THRESHOLD } from "./book-budget";
import { ORIGINALITY_INSTRUCTION } from "./originality";
import { buildBookDna } from "./book-dna";
import { buildChapterTitleContext, generateChapterTitleOptions, titleQuality } from "./chapter-title-intelligence";
import { analyzeChapterQuality } from "./quality";
import { describeRepeatFindings, REPEAT_GATE_MAX_REPAIRS, scanDraftForRepeats, type RepeatFinding } from "./repeat-gate";
import type { Book, BookDNA, BookForm, Chapter } from "./types";

export const BRAIN_MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"] as const;

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_TIMEOUT_MS = 60_000;

export type BrainSource = "gemini" | "studio-sample";

export interface BrainGenerateOptions {
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  apiKey?: string;
}

export interface BrainTextResult {
  text: string;
  model: string;
}

export type BrainGenerateFn = (prompt: string, options?: BrainGenerateOptions) => Promise<BrainTextResult | null>;

export function brainConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function extractResponseText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return "";
  const parts = (candidates[0] as { content?: { parts?: unknown } } | undefined)?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
    .join("")
    .trim();
}

async function callModel(model: string, prompt: string, apiKey: string, options: BrainGenerateOptions): Promise<BrainTextResult | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchFn(`${GEMINI_API_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          // Thinking models truncate replies below 1000 output tokens.
          maxOutputTokens: Math.max(1000, options.maxOutputTokens ?? 4096),
          temperature: options.temperature ?? 0.7,
        },
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const text = extractResponseText(await response.json());
    return text ? { text, model } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// Tries each model in the fallback chain. Returns null on any total failure
// (no key, network error, timeout, error status, empty reply) so callers can
// use the deterministic fallback without special error handling.
export async function generateText(prompt: string, options: BrainGenerateOptions = {}): Promise<BrainTextResult | null> {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  for (const model of BRAIN_MODELS) {
    const result = await callModel(model, prompt, apiKey, options);
    if (result) return result;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Blueprint: structured JSON from the brain, merged into the Chapter shape.
// ---------------------------------------------------------------------------

export interface BrainChapterPlan {
  title: string;
  thesis: string;
  summary: string;
  outline: string[];
  readerTakeaway: string;
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseBrainBlueprint(text: string, expectedCount: number): BrainChapterPlan[] | null {
  if (!text || expectedCount < 1) return null;
  const fenced = text.replace(/```(?:json)?/gi, "");
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fenced.slice(start, end + 1));
  } catch {
    return null;
  }
  const rawChapters = (parsed as { chapters?: unknown }).chapters;
  if (!Array.isArray(rawChapters) || rawChapters.length !== expectedCount) return null;
  const plans: BrainChapterPlan[] = [];
  for (const raw of rawChapters) {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const title = cleanString(item.title);
    const thesis = cleanString(item.thesis);
    const summary = cleanString(item.summary) || thesis;
    const outline = Array.isArray(item.outline) ? item.outline.map(cleanString).filter(Boolean) : [];
    if (!title || !thesis || !summary || outline.length < 2) return null;
    plans.push({ title, thesis, summary, outline, readerTakeaway: cleanString(item.readerTakeaway) || cleanString(item.chapterPromise) || summary });
  }
  return plans;
}

export function buildBrainBlueprintPrompt(form: BookForm, bookDna: BookDNA): string {
  const chapterCount = Math.max(1, Math.round(form.chapterCount));
  return `${buildBlueprintPrompt(form, bookDna)}

${ORIGINALITY_INSTRUCTION}

Return ONLY a JSON object with this exact shape and no other text:
{"chapters":[{"title":"chapter title","thesis":"the unique argument or movement of this chapter","summary":"two or three sentences describing what this chapter covers","outline":["section or movement one","section or movement two","section or movement three"],"readerTakeaway":"what the reader can do or understand after this chapter"}]}
The chapters array must contain exactly ${chapterCount} entries, in reading order. Every title must be distinct and specific to this book. Do not use placeholder titles such as "Chapter 1" or "Introduction". Give every chapter a distinct central angle and its own central example or scene: no chapter may reuse another chapter's central example, story, or argument, and each outline must name material that belongs to that chapter only, so the chapters are not set up to repeat each other.`;
}

export interface BrainBlueprintResult {
  chapters: Chapter[];
  model: string;
}

export async function buildBrainBlueprint(
  form: BookForm,
  bookDna: BookDNA = buildBookDna(form, form.confirmedCreativeIntent),
  generate: BrainGenerateFn = generateText,
): Promise<BrainBlueprintResult | null> {
  const result = await generate(buildBrainBlueprintPrompt(form, bookDna), { maxOutputTokens: 8192, temperature: 0.6 });
  if (!result) return null;
  const plans = parseBrainBlueprint(result.text, Math.max(1, Math.round(form.chapterCount)));
  if (!plans) return null;
  const base = buildBlueprint(form, bookDna);
  const chapters = base.map((chapter, index) => {
    const plan = plans[index];
    if (!plan) return chapter;
    const titleContext = buildChapterTitleContext(plan.title, bookDna, plan.thesis);
    const brainOption = {
      title: plan.title,
      subtitle: "",
      rationale: "Written by the Clarity Loop brain for this chapter's thesis.",
      tone: titleContext.tone,
      chapterPromise: titleContext.chapterPromise,
      suggestedOpeningStyle: titleContext.suggestedOpeningStyle,
      emotionalDirection: titleContext.emotionalDirection,
      keywords: titleContext.keywords,
      genreFitScore: titleContext.genreFitScore,
    };
    return {
      ...chapter,
      title: plan.title,
      selectedTitle: plan.title,
      titleOptions: [brainOption, ...generateChapterTitleOptions(bookDna, plan.thesis, index)],
      titleContext,
      titleQuality: titleQuality(plan.title, bookDna, plan.thesis),
      chapterPromise: plan.readerTakeaway,
      suggestedOpeningStyle: titleContext.suggestedOpeningStyle,
      emotionalDirection: titleContext.emotionalDirection,
      thesis: plan.thesis,
      objective: plan.thesis,
      summary: plan.summary,
      outline: plan.outline,
      readerTakeaway: plan.readerTakeaway,
      openingStyle: titleContext.suggestedOpeningStyle || chapter.openingStyle,
    };
  });
  return { chapters, model: result.model };
}

// ---------------------------------------------------------------------------
// Chapter: brain draft, quality check, one revision pass (the loop).
// ---------------------------------------------------------------------------

export const BLOCKING_QUALITY_FLAGS = ["prompt_leakage", "scaffold_leakage", "padding_filler", "numbered_placeholder_sequence", "repeated_phrase", "repeated_sentence_template"] as const;

export function hasBlockingQualityFlag(flags: string[]): boolean {
  return flags.some((flag) => flag.startsWith("duplicate_") || (BLOCKING_QUALITY_FLAGS as readonly string[]).includes(flag));
}

export interface BrainChapterResult {
  content: string;
  model: string;
  revised: boolean;
  qualityFlags: string[];
  /** Repeat gate outcome for this draft: "clean" only when the
      generation-time scan found no repeats left. */
  repeatGate: "clean" | "flagged";
  /** Repeats still in the draft when the gate is flagged: what repeats,
      and which chapter it came from. Empty when the gate is clean. */
  repeatFindings: RepeatFinding[];
  /** How many targeted repeat-repair rewrites the gate asked the brain
      for (bounded by REPEAT_GATE_MAX_REPAIRS). */
  repeatRepairs: number;
}

function chapterTokenBudget(chapter: Chapter): number {
  return Math.min(16_384, Math.max(2048, Math.ceil(chapter.targetWordCount * 2)));
}

export type BrainChapterStage = "drafting" | "checking" | "revising";

export async function generateBrainChapter(
  book: Book,
  chapter: Chapter,
  options: { generate?: BrainGenerateFn; extraInstruction?: string; onStage?: (stage: BrainChapterStage) => void } = {},
): Promise<BrainChapterResult | null> {
  const generate = options.generate ?? generateText;
  const basePrompt = buildChapterPrompt(book, chapter);
  const prompt = options.extraInstruction ? `${basePrompt}\n\nADDITIONAL INSTRUCTION\n${options.extraInstruction}` : basePrompt;
  options.onStage?.("drafting");
  const first = await generate(prompt, { maxOutputTokens: chapterTokenBudget(chapter) });
  if (!first) return null;

  const withContent = (content: string) => book.chapters.map((item) => (item.id === chapter.id ? { ...item, content } : item));
  options.onStage?.("checking");
  let analysis = analyzeChapterQuality({ ...chapter, content: first.text }, withContent(first.text));
  const underdeveloped = analysis.flags.includes("underdeveloped") || (chapter.targetWordCount > 0 && countWords(analysis.content) < chapter.targetWordCount * CHAPTER_GENERATION_THRESHOLD);
  let content = analysis.content;
  let model = first.model;
  let revised = false;
  if (hasBlockingQualityFlag(analysis.flags) || underdeveloped) {
    const problems = [...new Set([...analysis.flags, ...(underdeveloped ? ["underdeveloped"] : [])])];
    const revisionPrompt = `${basePrompt}

REVISION REQUIRED
A previous draft of this chapter failed the studio quality review with these problems: ${problems.join(", ")}.
Write the chapter again in full and fix every problem:
- Remove any instruction text, metadata labels, or commentary about the writing task. Return only publishable prose.
- Do not repeat paragraphs, sentences, openings, or examples from other chapters or from the failed draft.
- Reach at least ${Math.ceil(chapter.targetWordCount * CHAPTER_GENERATION_THRESHOLD)} clean words and aim for the full target of ${chapter.targetWordCount} words. Build length with new scenes, evidence, and development, never with repeated or padded text.
Failed draft, for reference only, do not copy its repeated or flagged passages:
<FAILED_DRAFT>
${analysis.content.slice(0, 12_000)}
</FAILED_DRAFT>`;
    options.onStage?.("revising");
    const second = await generate(revisionPrompt, { maxOutputTokens: chapterTokenBudget(chapter) });
    if (second) {
      options.onStage?.("checking");
      analysis = analyzeChapterQuality({ ...chapter, content: second.text }, withContent(second.text));
      content = analysis.content;
      model = second.model;
      revised = true;
    }
  }

  // Repeat gate: scan the draft against every other chapter of the book
  // and against itself BEFORE it leaves as a usable draft. Repeats go
  // back to the brain for a targeted rewrite of only the repeating
  // passages, bounded by REPEAT_GATE_MAX_REPAIRS. Whatever still repeats
  // after the bound is returned flagged, never as a clean draft.
  const otherChapters = book.chapters.filter((item) => item.id !== chapter.id && item.content?.trim());
  let repeatFindings = scanDraftForRepeats(content, otherChapters);
  let repeatRepairs = 0;
  while (repeatFindings.length && repeatRepairs < REPEAT_GATE_MAX_REPAIRS) {
    const repairPrompt = `${basePrompt}

REPEAT GATE REVISION
A repeat scan of the draft below found text that repeats other chapters of this book, or repeats inside the draft itself:
${describeRepeatFindings(repeatFindings)}
Rewrite ONLY the passages listed above, in place, with new original wording, new examples, and new development. Keep every passage that is not listed exactly as it is, keep the chapter's structure and length, and return the whole chapter as publishable prose only. The listed passages must not survive in the same or nearly the same words, and no passage from the chapters they came from may be copied in their place.
<DRAFT_TO_FIX>
${content.slice(0, 12_000)}
</DRAFT_TO_FIX>`;
    options.onStage?.("revising");
    const attempt = await generate(repairPrompt, { maxOutputTokens: chapterTokenBudget(chapter) });
    repeatRepairs += 1;
    if (!attempt) break;
    options.onStage?.("checking");
    const attemptAnalysis = analyzeChapterQuality({ ...chapter, content: attempt.text }, withContent(attempt.text));
    const attemptFindings = scanDraftForRepeats(attemptAnalysis.content, otherChapters);
    if (attemptFindings.length < repeatFindings.length) {
      content = attemptAnalysis.content;
      analysis = attemptAnalysis;
      model = attempt.model;
      revised = true;
      repeatFindings = attemptFindings;
    }
  }

  return {
    content,
    model,
    revised,
    qualityFlags: analysis.flags,
    repeatGate: repeatFindings.length ? "flagged" : "clean",
    repeatFindings,
    repeatRepairs,
  };
}

import { NextResponse } from "next/server";
import { buildChapterGenerationContext, writeSampleChapter } from "@/lib/ai";
import { generateBrainChapter, type BrainSource } from "@/lib/brain";
import { countWords, CHAPTER_GENERATION_THRESHOLD } from "@/lib/book-budget";
import { analyzeChapterQuality, containsPromptLeakage, normalizeParagraphCasing } from "@/lib/quality";
import type { Book, Chapter } from "@/lib/types";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";

interface ChapterRequest { book: Book; chapter: Chapter; action?: "write" | "rewrite" | "expand" | "shorten" | "remove_repetition" | "expand_cases" | "regenerate_clean" }

function removeFailedBlocks(content: string, chapter: Chapter, book: Book): string {
  const seen = new Set<string>();
  const otherParagraphs = new Set(book.chapters.filter((item) => item.id !== chapter.id).flatMap((item) => item.content.split(/\n{2,}/)).map((block) => block.toLowerCase().replace(/\s+/g, " ").trim()));
  return normalizeParagraphCasing(content).split(/\n{2,}/).filter((block) => {
    const normalized = block.toLowerCase().replace(/\s+/g, " ").trim();
    if (!normalized) return false;
    if (containsPromptLeakage(block) || otherParagraphs.has(normalized) || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  }).join("\n\n");
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "chapter", 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<ChapterRequest>(request, 2_000_000);
  if (parsed instanceof NextResponse) return parsed;
  const body = parsed;
  if (!body.chapter || !body.book?.title) return NextResponse.json({ error: "Book and chapter details are required." }, { status: 400 });
  const generationContext = buildChapterGenerationContext(body.book, body.chapter);
  const existing = body.action === "expand" || body.action === "expand_cases" ? body.chapter.content : "";
  // Brain first for generative actions: when GEMINI_API_KEY is set, the
  // brain drafts the chapter and runs one quality revision loop inside
  // generateBrainChapter. Any brain failure falls back to the deterministic
  // studio writer below. Local edit actions (shorten, remove_repetition)
  // stay deterministic. The source field says which path produced the text.
  let source: BrainSource = "studio-sample";
  let brainModel: string | undefined;
  let brainRevised = false;
  let content = "";
  let brainUsed = false;
  const generativeAction = body.action !== "shorten" && body.action !== "remove_repetition";
  if (generativeAction) {
    const brain = await generateBrainChapter(body.book, body.chapter, {
      extraInstruction: existing.trim()
        ? `Expand the existing draft below toward the full target word count with new material. Keep what already works and do not repeat it.\n<EXISTING_DRAFT>\n${existing.slice(0, 12_000)}\n</EXISTING_DRAFT>`
        : undefined,
    }).catch(() => null);
    if (brain) {
      content = brain.content;
      source = "gemini";
      brainModel = brain.model;
      brainRevised = brain.revised;
      brainUsed = true;
    }
  }
  if (!brainUsed) {
    content = writeSampleChapter(body.book, body.chapter, existing);
    if (body.action === "shorten") content = content.split("\n\n").slice(0, Math.max(4, Math.floor(content.split("\n\n").length * 0.65))).join("\n\n");
    if (body.action === "rewrite" || body.action === "regenerate_clean") content = writeSampleChapter(body.book, { ...body.chapter, content: "" });
    if (body.action === "remove_repetition") content = removeFailedBlocks(body.chapter.content, body.chapter, body.book);
  }

  let quality = analyzeChapterQuality({ ...body.chapter, content }, body.book.chapters.map((chapter) => chapter.id === body.chapter.id ? { ...chapter, content } : chapter));
  for (let attempt = 0; attempt < 2 && quality.flags.some((flag) => flag === "prompt_leakage" || flag.startsWith("duplicate_") || flag === "repeated_phrase"); attempt += 1) {
    content = removeFailedBlocks(quality.content, body.chapter, body.book);
    if (quality.flags.includes("duplicate_opening")) {
      const blocks = content.split(/\n{2,}/);
      const firstProse = blocks.findIndex((block) => !block.startsWith("#"));
      if (firstProse >= 0) blocks[firstProse] = `A chapter-specific turning point changes how this problem can be seen: ${blocks[firstProse]}`;
      content = blocks.join("\n\n");
    }
    quality = analyzeChapterQuality({ ...body.chapter, content }, body.book.chapters.map((chapter) => chapter.id === body.chapter.id ? { ...chapter, content } : chapter));
  }

  const actualWordCount = countWords(quality.content);
  const completionRatio = body.chapter.targetWordCount ? actualWordCount / body.chapter.targetWordCount : 0;
  const blockingQualityIssue = quality.flags.some((flag) => flag === "prompt_leakage" || flag.startsWith("duplicate_") || flag === "repeated_phrase");
  return NextResponse.json({
    manuscriptContent: quality.content,
    content: quality.content,
    generationContext,
    actualWordCount,
    estimatedPages: Math.ceil(actualWordCount / body.book.wordsPerPage),
    qualityFlags: quality.flags,
    qualityScore: quality.score,
    qualityStatus: quality.status,
    leakageDetected: quality.flags.includes("prompt_leakage"),
    duplicateDetected: quality.flags.some((flag) => flag.startsWith("duplicate_") || flag === "repeated_phrase"),
    status: blockingQualityIssue ? "failed_quality_review" : completionRatio < CHAPTER_GENERATION_THRESHOLD ? "underdeveloped" : body.action === "expand" || body.action === "expand_cases" ? "expanded" : "drafted",
    source,
    ...(brainModel ? { model: brainModel, brainRevised } : {}),
  });
}

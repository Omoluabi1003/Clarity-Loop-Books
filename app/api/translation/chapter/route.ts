import { NextResponse } from "next/server";
import { countBookWords, TRANSLATION_WORD_LIMIT } from "@/lib/book-content-translation";
import { normalizeBookLanguage } from "@/lib/book-language";
import { translateChapterFields } from "@/lib/translation";
import { gateTranslationRequest } from "@/lib/translation-request-gate";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import type { Book, Chapter } from "@/lib/types";
import { isFiniteNumber, isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// One chapter of a book translation. The studio calls this once per
// chapter, in order, so the author sees real progress (chapter x of
// y), finished chapters are kept when a later chapter fails, and the
// run can resume where it stopped. The code gate runs before any
// brain work, and the 60,000 word limit is counted from the book the
// caller sends, the same book the chapter is taken from. The chapter
// is translated as it sits in the book, so the studio and the server
// always work on the same text. Codes are never logged.
interface ChapterTranslationRequest { book: Book; chapter: Chapter; targetLanguage: string; translationCode?: string }

function validChapterRequest(body: unknown): body is ChapterTranslationRequest {
  if (!isRecord(body) || !isRecord(body.book) || !isRecord(body.chapter)) return false;
  if (!isNonEmptyString(body.book.title) || !Array.isArray(body.book.chapters)) return false;
  if (body.book.id !== undefined && typeof body.book.id !== "string") return false;
  if (!isNonEmptyString(body.chapter.id) || !isNonEmptyString(body.chapter.title)) return false;
  if (typeof body.chapter.content !== "string") return false;
  if (!isFiniteNumber(body.chapter.chapterNumber)) return false;
  if (!isNonEmptyString(body.targetLanguage)) return false;
  if (body.translationCode !== undefined && typeof body.translationCode !== "string") return false;
  return true;
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "translation-chapter", 240);
  if (limited) return limited;
  try {
    const parsed = await readJsonCapped<unknown>(request, 2_000_000);
    if (parsed instanceof NextResponse) return parsed;
    if (!validChapterRequest(parsed)) {
      return NextResponse.json({ error: "A book, one chapter, and a target language are required.", source: "unavailable" }, { status: 400 });
    }
    const { book } = parsed;
    const targetLanguage = normalizeBookLanguage(parsed.targetLanguage);
    if (targetLanguage === normalizeBookLanguage(book.language)) {
      return NextResponse.json({ error: "This book is already in that language. Pick a different language to translate into.", source: "unavailable" }, { status: 400 });
    }
    const presentedCode = request.headers.get("x-translation-code")?.trim() || parsed.translationCode?.trim() || null;
    const gate = await gateTranslationRequest({ request, presentedCode, bookId: book.id ?? null, targetLanguage });
    if (!gate.allowed) return gate.response;
    const totalWords = countBookWords(book);
    if (totalWords > TRANSLATION_WORD_LIMIT) {
      return NextResponse.json({
        error: `This book has ${totalWords.toLocaleString()} words, and translation covers up to ${TRANSLATION_WORD_LIMIT.toLocaleString()} words per book. Your book is untouched. Split the book or write to ETL GIS Consulting about a longer book.`,
        source: "unavailable",
      }, { status: 400 });
    }
    // Translate the chapter as it sits in the book, so the originality
    // of the text and the studio view always match.
    const chapter = book.chapters.find((item) => item && item.id === parsed.chapter.id) ?? parsed.chapter;
    const translated = await translateChapterFields(chapter, targetLanguage);
    if (!translated) {
      return NextResponse.json({
        error: "Translation is not available right now. The translation service did not answer, so this chapter was not translated. Chapters already finished are kept. Please try again later.",
        source: "unavailable",
      }, { status: 503 });
    }
    return NextResponse.json({
      chapter: { id: chapter.id, title: translated.title, summary: translated.summary, content: translated.content },
      targetLanguage,
      source: "gemini",
      model: translated.model,
      tier: gate.record.tier,
    }, { headers: { "X-Translation-Code-Tier": gate.record.tier } });
  } catch (error) {
    console.error("Chapter translation failed", error);
    return NextResponse.json({ error: "This chapter could not be translated. Your book is safe; please retry.", source: "unavailable" }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { normalizeBookLanguage } from "@/lib/book-language";
import { translateBookMetaFields } from "@/lib/translation";
import { gateTranslationRequest } from "@/lib/translation-request-gate";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import type { Book } from "@/lib/types";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// The front-of-book fields of a translation: the title, subtitle,
// author bio and closing notes, translated once before the chapters
// start, so the translated copy on the shelf reads as one book. The
// same code gate as the chapter route runs first. Codes are never
// logged.
interface MetaTranslationRequest { book: Book; targetLanguage: string; translationCode?: string }

function validMetaRequest(body: unknown): body is MetaTranslationRequest {
  if (!isRecord(body) || !isRecord(body.book)) return false;
  if (!isNonEmptyString(body.book.title)) return false;
  if (body.book.id !== undefined && typeof body.book.id !== "string") return false;
  if (!isNonEmptyString(body.targetLanguage)) return false;
  if (body.translationCode !== undefined && typeof body.translationCode !== "string") return false;
  return true;
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "translation-meta", 60);
  if (limited) return limited;
  try {
    const parsed = await readJsonCapped<unknown>(request, 64_000);
    if (parsed instanceof NextResponse) return parsed;
    if (!validMetaRequest(parsed)) {
      return NextResponse.json({ error: "A book and a target language are required.", source: "unavailable" }, { status: 400 });
    }
    const { book } = parsed;
    const targetLanguage = normalizeBookLanguage(parsed.targetLanguage);
    if (targetLanguage === normalizeBookLanguage(book.language)) {
      return NextResponse.json({ error: "This book is already in that language. Pick a different language to translate into.", source: "unavailable" }, { status: 400 });
    }
    const presentedCode = request.headers.get("x-translation-code")?.trim() || parsed.translationCode?.trim() || null;
    const gate = await gateTranslationRequest({ request, presentedCode, bookId: book.id ?? null, targetLanguage });
    if (!gate.allowed) return gate.response;
    const meta = await translateBookMetaFields(book, targetLanguage);
    if (!meta) {
      return NextResponse.json({
        error: "Translation is not available right now. The translation service did not answer. Your book is untouched. Please try again later.",
        source: "unavailable",
      }, { status: 503 });
    }
    return NextResponse.json({
      title: meta.title,
      subtitle: meta.subtitle,
      authorBio: meta.authorBio,
      closingNotes: meta.closingNotes,
      targetLanguage,
      source: "gemini",
      model: meta.model,
      tier: gate.record.tier,
    }, { headers: { "X-Translation-Code-Tier": gate.record.tier } });
  } catch (error) {
    console.error("Book meta translation failed", error);
    return NextResponse.json({ error: "The book details could not be translated. Your book is safe; please retry.", source: "unavailable" }, { status: 500 });
  }
}

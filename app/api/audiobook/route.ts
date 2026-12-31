import { NextResponse } from "next/server";
import { audiobookFilename, getAudiobookVoice, narrateChapterAudio } from "@/lib/audiobook";
import { logAudiobookCodeAttempt } from "@/lib/audiobook-code-audit";
import { audiobookTokenFromRequest, checkAudiobookAccess } from "@/lib/audiobook-code-auth";
import { audiobookCodeLocked, recordAudiobookCodeFailure, recordAudiobookCodeSuccess } from "@/lib/audiobook-code-throttle";
import { analyzeChapterOriginality } from "@/lib/originality";
import { sessionFromRequest } from "@/lib/code-auth";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import type { Book, Chapter } from "@/lib/types";
import { isFiniteNumber, isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Narration is a paid add-on, so this route checks an audiobook code
// on the server before any voice work happens. A script or the studio
// can present the code three ways, in this order: the
// x-audiobook-code header, an audiobookCode field in the JSON body,
// or the unlock cookie set by POST /api/audiobook/verify. Missing and
// wrong codes share one generic answer. Codes are never logged.
const CODE_GENERIC_ERROR = "That audiobook code does not match our records. Enter your audiobook code in the Audiobook Studio, check it, and try again.";

interface AudiobookRequest { book: Book; chapter: Chapter; voice?: string; audiobookCode?: string }

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

function validAudiobookRequest(body: unknown): body is AudiobookRequest {
  if (!isRecord(body) || !isRecord(body.book) || !isRecord(body.chapter)) return false;
  if (!isNonEmptyString(body.book.title) || !Array.isArray(body.book.chapters)) return false;
  if (body.book.id !== undefined && typeof body.book.id !== "string") return false;
  if (!isNonEmptyString(body.chapter.id) || !isNonEmptyString(body.chapter.title)) return false;
  if (typeof body.chapter.content !== "string") return false;
  if (!isFiniteNumber(body.chapter.chapterNumber)) return false;
  if (body.voice !== undefined && typeof body.voice !== "string") return false;
  if (body.audiobookCode !== undefined && typeof body.audiobookCode !== "string") return false;
  return true;
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "audiobook", 8);
  if (limited) return limited;
  try {
    const parsed = await readJsonCapped<unknown>(request, 2_000_000);
    if (parsed instanceof NextResponse) return parsed;
    if (!validAudiobookRequest(parsed)) {
      return NextResponse.json({ error: "A book, one chapter, and a voice choice are required.", source: "unavailable" }, { status: 400 });
    }
    const { book, voice } = parsed;
    // The code gate runs before the originality check and before any
    // narration, so an unpaid call costs no voice work at all.
    const ip = clientIp(request);
    const presentedCode = request.headers.get("x-audiobook-code")?.trim() || parsed.audiobookCode?.trim() || null;
    if (presentedCode && audiobookCodeLocked(ip, presentedCode)) {
      logAudiobookCodeAttempt("throttled", ip, book.id ?? null);
      return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again.", source: "unavailable" }, { status: 429 });
    }
    const access = await checkAudiobookAccess({
      code: presentedCode,
      token: presentedCode ? null : audiobookTokenFromRequest(request),
      bookId: book.id ?? null,
      session: sessionFromRequest(request),
    });
    if (!access.allowed) {
      if (presentedCode) recordAudiobookCodeFailure(ip, presentedCode);
      if (access.reason === "book-mismatch") {
        logAudiobookCodeAttempt("book-mismatch", ip, book.id ?? null);
        return NextResponse.json({
          error: "This audiobook code was bought for a different book, so it cannot narrate this one. Each standard audiobook code covers one book. Your book is untouched.",
          source: "unavailable",
        }, { status: 403 });
      }
      logAudiobookCodeAttempt(access.reason === "no-code" ? "failure" : access.reason, ip, book.id ?? null);
      return NextResponse.json({ error: CODE_GENERIC_ERROR, source: "unavailable" }, { status: 401 });
    }
    if (presentedCode) recordAudiobookCodeSuccess(presentedCode);
    logAudiobookCodeAttempt(access.firstUse ? "first-use" : "success", ip, book.id ?? null);
    // Narrate the chapter as it sits in the book, so the originality
    // check below sees the same text the author sees in the studio.
    const chapter = book.chapters.find((item) => item && item.id === parsed.chapter.id) ?? parsed.chapter;
    if (!chapter.content.trim()) {
      return NextResponse.json({ error: "This chapter has no words yet. Write the chapter first, then narrate it.", source: "unavailable" }, { status: 400 });
    }
    // The originality shield gates audiobooks the same way it gates
    // publish-ready exports: a flagged chapter cannot be turned into a
    // finished audiobook until the flagged passages are fixed.
    const originality = analyzeChapterOriginality(chapter, book.chapters);
    if (originality.status === "flagged") {
      const detail = originality.findings[0]?.detail ?? "The originality report flags this chapter.";
      return NextResponse.json({
        error: `This chapter cannot be narrated yet. ${detail} Fix the flagged passages, then try again.`,
        source: "unavailable",
        originality,
      }, { status: 409 });
    }
    const spokenText = `${chapter.title}. ${chapter.content.trim()}`;
    const result = await narrateChapterAudio(spokenText, { voiceId: voice });
    if (!result) {
      return NextResponse.json({
        error: "Audiobook narration is not available right now. The voice service did not answer, so no audio was made. Your book is safe. Please try again later.",
        source: "unavailable",
      }, { status: 503 });
    }
    const filename = audiobookFilename(book.title, chapter.chapterNumber, chapter.title);
    return new NextResponse(new Uint8Array(result.wav), {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(result.wav.length),
        "Cache-Control": "no-store",
        "X-Audiobook-Source": result.source,
        "X-Audiobook-Model": result.model,
        "X-Audiobook-Voice": getAudiobookVoice(voice).label,
        "X-Audiobook-Seconds": String(result.seconds),
        "X-Audiobook-Code-Tier": access.record.tier,
      },
    });
  } catch (error) {
    console.error("Audiobook narration failed", error);
    return NextResponse.json({ error: "The audiobook could not be made. Your project is safe; please retry.", source: "unavailable" }, { status: 500 });
  }
}

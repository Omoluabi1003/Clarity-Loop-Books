// Server-only gate shared by the translation work routes (chapter and
// meta). Translation is a paid add-on, so both routes check a
// translation code on the server before any brain work happens. A
// script or the studio can present the code three ways, in this
// order: the x-translation-code header, a translationCode field in
// the JSON body, or the unlock cookie set by
// POST /api/translation/verify. Missing and wrong codes share one
// generic answer. Codes are never logged.

import { NextResponse } from "next/server";
import { bookLanguagePromptName } from "./book-language";
import { sessionFromRequest } from "./code-auth";
import { logTranslationCodeAttempt } from "./translation-code-audit";
import { checkTranslationAccess, translationTokenFromRequest, type TranslationCodeRecord } from "./translation-code-auth";
import { recordTranslationCodeFailure, recordTranslationCodeSuccess, translationCodeLocked } from "./translation-code-throttle";

export const TRANSLATION_CODE_GENERIC_ERROR = "That translation code does not match our records. Enter your translation code in the Translation Studio, check it, and try again.";

export function translationClientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export type TranslationGate =
  | { allowed: true; record: TranslationCodeRecord }
  | { allowed: false; response: NextResponse };

export async function gateTranslationRequest(input: {
  request: Request;
  presentedCode: string | null;
  bookId: string | null;
  targetLanguage: string;
}): Promise<TranslationGate> {
  const ip = translationClientIp(input.request);
  const { presentedCode, bookId, targetLanguage } = input;
  if (presentedCode && translationCodeLocked(ip, presentedCode)) {
    logTranslationCodeAttempt("throttled", ip, bookId, targetLanguage);
    return { allowed: false, response: NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again.", source: "unavailable" }, { status: 429 }) };
  }
  const access = await checkTranslationAccess({
    code: presentedCode,
    token: presentedCode ? null : translationTokenFromRequest(input.request),
    bookId,
    targetLanguage,
    session: sessionFromRequest(input.request),
  });
  if (!access.allowed) {
    if (presentedCode) recordTranslationCodeFailure(ip, presentedCode);
    if (access.reason === "book-mismatch") {
      logTranslationCodeAttempt("book-mismatch", ip, bookId, targetLanguage);
      return {
        allowed: false,
        response: NextResponse.json({
          error: "This translation code was bought for a different book, so it cannot translate this one. Each standard translation code covers one book in one language. Your book is untouched.",
          source: "unavailable",
        }, { status: 403 }),
      };
    }
    if (access.reason === "language-mismatch") {
      logTranslationCodeAttempt("language-mismatch", ip, bookId, targetLanguage);
      return {
        allowed: false,
        response: NextResponse.json({
          error: `This translation code was bought for a different language, so it cannot translate this book into ${bookLanguagePromptName(targetLanguage)}. Each standard translation code covers one book in one language. Your book is untouched.`,
          source: "unavailable",
        }, { status: 403 }),
      };
    }
    logTranslationCodeAttempt(access.reason === "no-code" ? "failure" : access.reason, ip, bookId, targetLanguage);
    return { allowed: false, response: NextResponse.json({ error: TRANSLATION_CODE_GENERIC_ERROR, source: "unavailable" }, { status: 401 }) };
  }
  if (presentedCode) recordTranslationCodeSuccess(presentedCode);
  logTranslationCodeAttempt(access.firstUse ? "first-use" : "success", ip, bookId, targetLanguage);
  return { allowed: true, record: access.record };
}

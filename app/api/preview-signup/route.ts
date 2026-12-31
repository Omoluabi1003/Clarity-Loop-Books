import { NextResponse } from "next/server";
import { logPreviewSignup } from "@/lib/preview-signups";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Reader preview signup capture. The public preview page used to keep
// a reader's email only in that reader's own browser storage, where
// the author could never see it (audit item M9). This route records
// the signup in the server preview signup log (lib/preview-signups.ts)
// for the operator to read and pass to the author. It sends no mail,
// and the response only claims the capture that actually happened.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  const limited = rateLimited(request, "preview-signup", 10);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 16_000);
  if (parsed instanceof NextResponse) return parsed;
  if (!isRecord(parsed) || !isNonEmptyString(parsed.email) || parsed.email.length > 320 || !EMAIL_PATTERN.test(parsed.email.trim())) {
    return NextResponse.json({ error: "A valid email address is required." }, { status: 400 });
  }
  const bookId = typeof parsed.bookId === "string" ? parsed.bookId.slice(0, 200) : "";
  const bookTitle = typeof parsed.bookTitle === "string" ? parsed.bookTitle.slice(0, 200) : "";
  logPreviewSignup({ bookId, bookTitle, email: parsed.email.trim() });
  return NextResponse.json({ captured: true });
}

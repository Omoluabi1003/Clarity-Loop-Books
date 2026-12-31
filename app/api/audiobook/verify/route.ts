import { NextResponse } from "next/server";
import { logAudiobookCodeAttempt } from "@/lib/audiobook-code-audit";
import {
  AUDIOBOOK_COOKIE,
  audiobookTokenExpiry,
  audiobookTokenFromRequest,
  getAudiobookCodeStore,
  signAudiobookToken,
  verifyAudiobookCode,
} from "@/lib/audiobook-code-auth";
import { audiobookCodeLocked, recordAudiobookCodeFailure, recordAudiobookCodeSuccess } from "@/lib/audiobook-code-throttle";
import { fullAccessSession } from "@/lib/dev-token";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Audiobook code check. An audiobook code is an add-on, not the
// account, so the code alone is enough here: no name is asked for.
// Every mismatch, unknown code or malformed body answers with ONE
// generic message, so the route can never be used to learn whether a
// code exists. Expiry and rescind are revealed only after a fully
// valid match. On success the route sets a signed httpOnly cookie
// carrying only the code fingerprint, so the device remembers the
// unlock the way it remembers the author code sign-in, and the code
// itself is never stored on the device. Codes travel in the POST
// body only, never in a URL, and are never logged.
const GENERIC_ERROR = "That audiobook code does not match our records. Check the code and try again.";

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "audiobook-verify", 30);
  if (limited) return limited;
  const session = fullAccessSession(request);
  if (session) {
    // A developer or complimentary sign-in already carries full
    // access: no audiobook code is asked of it, ever.
    logAudiobookCodeAttempt("success", clientIp(request));
    return NextResponse.json({
      holder: session.name,
      tier: "developer",
      status: "active",
      boundBookId: null,
      boundBookTitle: null,
    });
  }
  const parsed = await readJsonCapped<unknown>(request, 8_000);
  if (parsed instanceof NextResponse) return parsed;
  const ip = clientIp(request);
  if (!isRecord(parsed) || !isNonEmptyString(parsed.code)) {
    logAudiobookCodeAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  if (audiobookCodeLocked(ip, parsed.code)) {
    logAudiobookCodeAttempt("throttled", ip);
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
  }
  const result = await verifyAudiobookCode(parsed.code, getAudiobookCodeStore());
  if (!result.ok) {
    recordAudiobookCodeFailure(ip, parsed.code);
    logAudiobookCodeAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  if (result.match !== "active") {
    logAudiobookCodeAttempt(result.match, ip);
    const message = result.match === "expired"
      ? "This audiobook code has expired, so narration is still locked. Your book is untouched. Buy the audiobook to unlock narration for this book."
      : "This audiobook code has been withdrawn, so narration is still locked. Your book is untouched. If you believe this is a mistake, write to ETL GIS Consulting.";
    return NextResponse.json({ error: message, status: result.match }, { status: 403 });
  }
  recordAudiobookCodeSuccess(parsed.code);
  logAudiobookCodeAttempt("success", ip);
  const now = new Date();
  const expMs = audiobookTokenExpiry(result.record.expiresAt, now);
  const token = signAudiobookToken({
    holder: result.record.holder,
    tier: result.record.tier,
    fp: result.record.lookup,
    exp: Math.floor(expMs / 1000),
  });
  const response = NextResponse.json({
    holder: result.record.holder,
    tier: result.record.tier,
    status: "active",
    boundBookId: result.record.boundBookId,
    boundBookTitle: result.record.boundBookTitle,
  });
  response.cookies.set(AUDIOBOOK_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.max(0, Math.floor((expMs - now.getTime()) / 1000)),
  });
  return response;
}

// The current unlock on this device, re-read against the store so a
// rescinded, expired or newly bound code shows its true state.
export async function GET(request: Request) {
  const token = audiobookTokenFromRequest(request);
  if (!token) {
    const session = fullAccessSession(request);
    if (session) {
      return NextResponse.json({
        unlock: { holder: session.name, tier: "developer", boundBookId: null, boundBookTitle: null },
      });
    }
    return NextResponse.json({ unlock: null });
  }
  const record = await getAudiobookCodeStore().findByLookup(token.fp);
  if (!record || record.holder !== token.holder || record.tier !== token.tier) return NextResponse.json({ unlock: null });
  if (record.status === "rescinded") return NextResponse.json({ unlock: null, status: "rescinded" });
  if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) return NextResponse.json({ unlock: null, status: "expired" });
  return NextResponse.json({
    unlock: {
      holder: record.holder,
      tier: record.tier,
      boundBookId: record.boundBookId,
      boundBookTitle: record.boundBookTitle,
    },
  });
}

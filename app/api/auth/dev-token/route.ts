import { NextResponse } from "next/server";
import { logAuthAttempt } from "@/lib/auth-audit";
import { SESSION_COOKIE, sessionExpiry, signSession } from "@/lib/code-auth";
import { recordSignInFailure, recordSignInSuccess, signInLocked } from "@/lib/code-throttle";
import { matchTokenCode, tokenCodeFromTyped, tokenTierDisplayName } from "@/lib/dev-token";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Token sign-in. The token app shows a code in the studio's own shape
// — CL-XXXX-XXXX, 8 alphanumeric characters that change every 30
// seconds; this route matches it against the developer secret, then
// the complimentary secret, and mints the ordinary code session at the
// tier the code belongs to — the same sealed cookie /api/auth/verify
// sets, so every studio surface and paid gate downstream sees a normal
// signed-in session. A code can only ever mint its own tier.
//
// Every failure — wrong code, stale code, malformed body, token not
// configured — answers with ONE generic message, and the same throttle
// as code sign-in locks the door after repeated failures. Codes travel
// in the POST body only and are never logged.
const GENERIC_ERROR = "That token code does not match. Check the code on the token and try again.";
const THROTTLE_KEY = "token-app";

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "auth-dev-token", 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 8_000);
  if (parsed instanceof NextResponse) return parsed;
  const ip = clientIp(request);
  if (!isRecord(parsed) || !isNonEmptyString(parsed.code) || !tokenCodeFromTyped(parsed.code)) {
    logAuthAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  if (signInLocked(ip, THROTTLE_KEY)) {
    logAuthAttempt("throttled", ip);
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
  }
  const tier = matchTokenCode(parsed.code);
  if (!tier) {
    recordSignInFailure(ip, THROTTLE_KEY);
    logAuthAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  recordSignInSuccess(THROTTLE_KEY);
  logAuthAttempt("success", ip);
  const now = new Date();
  const expMs = sessionExpiry(null, now);
  const name = tokenTierDisplayName(tier);
  const token = signSession({ name, tier, exp: Math.floor(expMs / 1000) });
  const response = NextResponse.json({ name, tier, status: "active" });
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.max(0, Math.floor((expMs - now.getTime()) / 1000)),
  });
  return response;
}

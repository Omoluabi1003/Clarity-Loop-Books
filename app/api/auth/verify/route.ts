import { NextResponse } from "next/server";
import { logAuthAttempt } from "@/lib/auth-audit";
import { SESSION_COOKIE, getCodeStore, normalizeAuthorName, sessionExpiry, signSession, verifyAuthorCode } from "@/lib/code-auth";
import { recordSignInFailure, recordSignInSuccess, signInLocked } from "@/lib/code-throttle";
import { matchTokenCodeForName, tokenTierDisplayName } from "@/lib/dev-token";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Code sign-in. The code is the account: name plus code, checked on the
// server against salted hashes. Every mismatch, unknown name, wrong
// code or malformed body, answers with ONE generic message, so the
// route can never be used to learn whether a name or a code exists.
// Expiry and rescind are revealed only after a fully valid match, and
// both still sign the author in on the free tier: a code problem never
// locks an author out of their own books. Codes travel in the POST body
// only, never in a URL, and are never logged.
const GENERIC_ERROR = "That name and code do not match our records. Check both and try again.";

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "auth-verify", 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 8_000);
  if (parsed instanceof NextResponse) return parsed;
  const ip = clientIp(request);
  if (!isRecord(parsed) || !isNonEmptyString(parsed.name) || !isNonEmptyString(parsed.code)) {
    logAuthAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  const nameKey = normalizeAuthorName(parsed.name);
  if (signInLocked(ip, nameKey)) {
    logAuthAttempt("throttled", ip);
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
  }
  const result = await verifyAuthorCode(parsed.name, parsed.code, getCodeStore());
  if (!result.ok) {
    // The token's code at the same door. A token holder who types the
    // code from the token app (CL-XXXX-XXXX, the same shape as an
    // issued code) into the ordinary name-and-code box is signed in
    // at the token's own tier, bound to the name on that tier's
    // roster record (see matchTokenCodeForName). Static verification
    // ran first and is unchanged, so an issued code is always taken
    // as the static code it is; only a value no static record matches
    // can fall through to here.
    const tokenTier = matchTokenCodeForName(parsed.name, parsed.code);
    if (tokenTier) {
      recordSignInSuccess(nameKey);
      logAuthAttempt("success", ip);
      const now = new Date();
      const expMs = sessionExpiry(null, now);
      const name = tokenTierDisplayName(tokenTier);
      const token = signSession({ name, tier: tokenTier, exp: Math.floor(expMs / 1000) });
      const response = NextResponse.json({ name, tier: tokenTier, status: "active" });
      response.cookies.set(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: Math.max(0, Math.floor((expMs - now.getTime()) / 1000)),
      });
      return response;
    }
    recordSignInFailure(ip, nameKey);
    logAuthAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  recordSignInSuccess(nameKey);
  logAuthAttempt(result.match === "active" ? "success" : result.match, ip);
  const now = new Date();
  const expMs = result.match === "active" ? sessionExpiry(result.expiresAt, now) : sessionExpiry(null, now);
  const token = signSession({ name: result.displayName, tier: result.tier, exp: Math.floor(expMs / 1000) });
  const message = result.match === "expired"
    ? `Your code expired on ${new Date(result.expiresAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}. You are on the free studio now. Renew your code to unlock the full studio again. Your books are untouched.`
    : result.match === "rescinded"
      ? "This code has been withdrawn, so the full studio is off for now. Your books are untouched. If you believe this is a mistake, write to ETL GIS Consulting."
      : undefined;
  const response = NextResponse.json({ name: result.displayName, tier: result.tier, status: result.match, ...(message ? { message } : {}) });
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.max(0, Math.floor((expMs - now.getTime()) / 1000)),
  });
  return response;
}

import { NextResponse } from "next/server";
import { logAuthAttempt } from "@/lib/auth-audit";
import { getCodeStore, normalizeAuthorName, verifyAuthorCode } from "@/lib/code-auth";
import { recordSignInFailure, recordSignInSuccess, signInLocked } from "@/lib/code-throttle";
import { tokenSecrets } from "@/lib/dev-token";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// One-time token app setup. The token app starts locked; Paul enters
// his name and his existing developer code once, and only a fully valid
// DEVELOPER match is answered with the token secrets (his own and
// Carine Sanadina's complimentary secret, which his token app also
// holds so he can generate her code for her). No other tier — not a
// paying customer, not the complimentary code itself — can draw the
// secrets out: every refusal is the same generic message as code
// sign-in, behind the same throttle and lockout. The response is never
// cached. The secrets travel in the POST response body only, over
// HTTPS, and are never logged.
const GENERIC_ERROR = "That name and code do not match our records. Check both and try again.";

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "dev-token-secret", 30);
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
  if (!result.ok || result.match !== "active" || result.tier !== "developer") {
    recordSignInFailure(ip, nameKey);
    logAuthAttempt("failure", ip);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }
  recordSignInSuccess(nameKey);
  const secrets = tokenSecrets();
  if (!secrets.developer && !secrets.complimentary) {
    logAuthAttempt("failure", ip);
    return NextResponse.json({ error: "The token is not set up on the server yet." }, { status: 503 });
  }
  logAuthAttempt("success", ip);
  return NextResponse.json(
    { developer: secrets.developer, complimentary: secrets.complimentary },
    { headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" } },
  );
}

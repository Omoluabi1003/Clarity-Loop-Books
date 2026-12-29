import { NextResponse } from "next/server";

// These APIs are unauthenticated (accounts are local-only), so bound the
// work any anonymous caller can ask the server to do: capped bodies and
// per-IP rate limits on compute-heavy endpoints.
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimited(request: Request, scope: string, limit: number): NextResponse | null {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return null;
  }
  bucket.count += 1;
  return bucket.count > limit
    ? NextResponse.json({ error: "Too many requests. Please wait a few minutes and try again." }, { status: 429 })
    : null;
}

export async function readJsonCapped<T>(request: Request, maxBytes: number): Promise<T | NextResponse> {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
}

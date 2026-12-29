import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionFromRequest } from "@/lib/code-auth";

export const runtime = "nodejs";

// The client asks who is signed in; the answer comes only from the
// signed httpOnly cookie, never from anything the browser stored.
export async function GET(request: Request) {
  const session = sessionFromRequest(request);
  if (!session) return NextResponse.json({ session: null });
  return NextResponse.json({ session: { name: session.name, tier: session.tier } });
}

// Sign out clears the cookie. POST only, so a stray link or image can
// never sign an author out.
export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}

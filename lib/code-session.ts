// Client-side view of a code sign-in session. The session itself lives
// in a signed httpOnly cookie the browser cannot read; this module only
// asks the server who is signed in and whether their tier is a paid one.

export type SessionTier = "free" | "paid" | "developer" | "complimentary";

export interface CodeSession {
  name: string;
  tier: SessionTier;
}

export function isPaidTierSession(session: CodeSession | null): boolean {
  return session?.tier === "paid" || session?.tier === "developer" || session?.tier === "complimentary";
}

export async function fetchCodeSession(): Promise<CodeSession | null> {
  try {
    const response = await fetch("/api/auth/session", { credentials: "same-origin" });
    if (!response.ok) return null;
    const data = (await response.json()) as { session: CodeSession | null };
    return data.session;
  } catch {
    return null;
  }
}

export async function signOutOfCodeSession(): Promise<void> {
  try {
    await fetch("/api/auth/session", { method: "POST", credentials: "same-origin" });
  } catch {
    // The cookie is short-lived either way; the workspace still clears locally.
  }
}

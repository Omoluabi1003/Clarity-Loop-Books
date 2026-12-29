// Server-only code sign-in. Paul's ruling for Clarity Loop: the code is
// the account (the LexPath way). There are no passwords and no email
// accounts. An author types the name their code was issued to and the
// code itself; this module checks the pair against a server-held store
// of salted scrypt hashes and, on a match, issues a signed session.
//
// THE VAULT SEAM: every check goes through verifyAuthorCode(name, code,
// store). The store is an interface. Today the only implementation
// reads the CLARITY_CODES_JSON environment variable; when the Author's
// Vault database lands on the Oracle box, a Vault store implements the
// same interface and nothing else in the sign-in path changes.
//
// Codes are never stored or logged in plaintext here. Records hold a
// per-code random salt and a scrypt hash; comparisons are timing-safe.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export type PaidTier = "paid" | "developer" | "complimentary";
export type SessionTier = PaidTier | "free";

export interface CodeRecord {
  /** Normalized name key (see normalizeAuthorName). */
  name: string;
  /** The name as it should greet the author. */
  displayName: string;
  salt: string;
  hash: string;
  tier: PaidTier;
  /** ISO date the code stops working; null means it never expires. */
  expiresAt: string | null;
  status: "active" | "rescinded";
}

export interface CodeStore {
  findByName(normalizedName: string): Promise<CodeRecord | null>;
}

export type VerifyResult =
  | { ok: false }
  | { ok: true; match: "active"; displayName: string; tier: PaidTier; expiresAt: string | null }
  | { ok: true; match: "expired"; displayName: string; tier: "free"; expiresAt: string }
  | { ok: true; match: "rescinded"; displayName: string; tier: "free"; expiresAt: string | null };

export function normalizeAuthorName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Forgiving code entry: case, spaces and dashes do not matter. */
export function normalizeCode(code: string): string {
  const compact = code.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^CL/, "");
  return compact.length === 8 ? `CL-${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
}

export function hashCode(normalizedCode: string, salt: string): string {
  return scryptSync(normalizedCode, salt, 64).toString("hex");
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L to misread

export function generateAuthorCode(): string {
  const pick = () => CODE_ALPHABET[randomBytes(1)[0] % CODE_ALPHABET.length];
  const group = () => Array.from({ length: 4 }, pick).join("");
  return `CL-${group()}-${group()}`;
}

/** Mint a code and its store record. The plaintext is returned once, for the roster, and never stored. */
export function generateCodeRecord(input: { name: string; tier: PaidTier; expiresAt?: string | null }): { code: string; record: CodeRecord } {
  const code = generateAuthorCode();
  const salt = randomBytes(16).toString("hex");
  return {
    code,
    record: {
      name: normalizeAuthorName(input.name),
      displayName: input.name.trim().replace(/\s+/g, " "),
      salt,
      hash: hashCode(code, salt),
      tier: input.tier,
      expiresAt: input.expiresAt ?? null,
      status: "active",
    },
  };
}

// ---------------------------------------------------------------------------
// The store. Env implementation today; the Vault implements CodeStore later.
// ---------------------------------------------------------------------------

export const envCodeStore: CodeStore = {
  async findByName(normalizedName: string) {
    const raw = process.env.CLARITY_CODES_JSON?.trim();
    if (!raw) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(parsed)) return null;
    const record = parsed.find((item): item is CodeRecord => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Partial<CodeRecord>;
      return candidate.name === normalizedName
        && typeof candidate.displayName === "string"
        && typeof candidate.salt === "string"
        && typeof candidate.hash === "string"
        && (candidate.tier === "paid" || candidate.tier === "developer" || candidate.tier === "complimentary")
        && (candidate.expiresAt === null || typeof candidate.expiresAt === "string")
        && (candidate.status === "active" || candidate.status === "rescinded");
    });
    return record ?? null;
  },
};

export function getCodeStore(): CodeStore {
  return envCodeStore;
}

// ---------------------------------------------------------------------------
// Verification. One generic failure for every mismatch: the caller can
// never learn whether the name or the code was wrong. Expiry and rescind
// are only revealed after a fully valid name and code match, and both
// still sign the author in on the free tier: a code problem never locks
// an author out of their own books.
// ---------------------------------------------------------------------------

export async function verifyAuthorCode(name: string, code: string, store: CodeStore, now: Date = new Date()): Promise<VerifyResult> {
  const record = await store.findByName(normalizeAuthorName(name));
  if (!record) return { ok: false };
  const candidate = Buffer.from(hashCode(normalizeCode(code), record.salt), "hex");
  const expected = Buffer.from(record.hash, "hex");
  if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) return { ok: false };
  if (record.status === "rescinded") {
    return { ok: true, match: "rescinded", displayName: record.displayName, tier: "free", expiresAt: record.expiresAt };
  }
  if (record.expiresAt && new Date(record.expiresAt).getTime() <= now.getTime()) {
    return { ok: true, match: "expired", displayName: record.displayName, tier: "free", expiresAt: record.expiresAt };
  }
  return { ok: true, match: "active", displayName: record.displayName, tier: record.tier, expiresAt: record.expiresAt };
}

// ---------------------------------------------------------------------------
// Sessions: a small HMAC-signed token in an httpOnly cookie. The secret
// comes from CLARITY_SESSION_SECRET. When it is not set, a random
// per-process secret is generated so the pattern still works in local
// development; sessions then die with the process, which is the honest
// behaviour until the real secret is set in Vercel.
// ---------------------------------------------------------------------------

export const SESSION_COOKIE = "clarity-loop-session";
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface SessionPayload {
  name: string;
  tier: SessionTier;
  /** Unix seconds. */
  exp: number;
}

const ephemeralSecret = randomBytes(32).toString("hex");

export function sessionSecret(): string {
  return process.env.CLARITY_SESSION_SECRET?.trim() || ephemeralSecret;
}

export function signSession(payload: SessionPayload, secret: string = sessionSecret()): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readSession(token: string | undefined | null, secret: string = sessionSecret(), now: Date = new Date()): SessionPayload | null {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  let payload: SessionPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
  } catch {
    return null;
  }
  if (typeof payload.name !== "string" || typeof payload.exp !== "number") return null;
  if (!["free", "paid", "developer", "complimentary"].includes(payload.tier)) return null;
  if (payload.exp * 1000 <= now.getTime()) return null;
  return payload;
}

/** The session expiry: 30 days, or the code's own expiry when it comes first. */
export function sessionExpiry(codeExpiresAt: string | null, now: Date = new Date()): number {
  const ceiling = now.getTime() + SESSION_LIFETIME_MS;
  if (!codeExpiresAt) return ceiling;
  return Math.min(ceiling, new Date(codeExpiresAt).getTime());
}

export function sessionFromRequest(request: Request): SessionPayload | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === SESSION_COOKIE) return readSession(decodeURIComponent(rest.join("=")));
  }
  return null;
}

export function isPaidTier(tier: SessionTier | undefined | null): boolean {
  return tier === "paid" || tier === "developer" || tier === "complimentary";
}

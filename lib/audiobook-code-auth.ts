// Server-only audiobook code checks. Audiobooks are a separate per-book
// add-on ($299 per book), not the account, so an audiobook code is its
// own thing: it does not sign the author in, it unlocks narration.
//
// The habits mirror the Clarity Loop code sign-in in lib/code-auth.ts:
//   - codes are never stored or logged in plaintext; a record holds a
//     per-code random salt, a scrypt hash, and a SHA-256 lookup
//     fingerprint of the normalized code so a presented code can be
//     matched to its record without a plaintext compare;
//   - comparisons are timing-safe;
//   - every failure answers with one generic message, so the routes
//     can never be used to learn whether a code exists;
//   - expiry and rescind are revealed only after a fully valid match.
//
// THE STORE: records live in the CLARITY_AUDIOBOOK_CODES_JSON
// environment variable, the same env record shape road the author codes
// took. When the Author's Vault lands, this store is the seam that
// changes and nothing else in the narration path does.
//
// STANDARD TIER BINDING, stated plainly: a standard code pays for ONE
// book. The record carries boundBookId. When it is set, the server
// refuses narration for any other book, and that check is real. When
// it is null (a code sold before the book existed in the app), the
// server cannot write the binding back into an environment variable,
// so the first narration is written to the audit log with the book id,
// and the operator binds the code by updating the record in the env
// var and redeploying. Until that binding is set, the binding rests on
// the audit trail and on the studio remembering the code per book on
// the device, not on a server lock. Developer codes never bind.

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { SessionPayload } from "./code-auth";
import { audiobookRecordForSession, isFullAccessTier } from "./dev-token";

export type AudiobookCodeTier = "developer" | "standard";

export interface AudiobookCodeRecord {
  /** The name the code was issued to, as it should be shown back. */
  holder: string;
  tier: AudiobookCodeTier;
  salt: string;
  hash: string;
  /** SHA-256 hex of the normalized code. A lookup key, never the code. */
  lookup: string;
  /** ISO date the code stops working; null means it never expires. */
  expiresAt: string | null;
  status: "active" | "rescinded";
  /** Standard tier only: the one book this code pays for. Null until bound. */
  boundBookId: string | null;
  boundBookTitle: string | null;
}

export interface AudiobookCodeStore {
  findByLookup(lookup: string): Promise<AudiobookCodeRecord | null>;
}

export type AudiobookVerifyResult =
  | { ok: false }
  | { ok: true; match: "active"; record: AudiobookCodeRecord }
  | { ok: true; match: "expired"; record: AudiobookCodeRecord }
  | { ok: true; match: "rescinded"; record: AudiobookCodeRecord };

/** Forgiving code entry: case, spaces and dashes do not matter. */
export function normalizeAudiobookCode(code: string): string {
  const compact = code.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^AB/, "");
  return compact.length === 8 ? `AB-${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
}

export function audiobookCodeLookup(normalizedCode: string): string {
  return createHash("sha256").update(normalizedCode).digest("hex");
}

export function hashAudiobookCode(normalizedCode: string, salt: string): string {
  return scryptSync(normalizedCode, salt, 64).toString("hex");
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L to misread

export function generateAudiobookCode(): string {
  const pick = () => CODE_ALPHABET[randomBytes(1)[0] % CODE_ALPHABET.length];
  const group = () => Array.from({ length: 4 }, pick).join("");
  return `AB-${group()}-${group()}`;
}

/** Mint a code and its store record. The plaintext is returned once, for the roster, and never stored. */
export function generateAudiobookCodeRecord(input: {
  holder: string;
  tier: AudiobookCodeTier;
  expiresAt?: string | null;
  boundBookId?: string | null;
  boundBookTitle?: string | null;
  /** Supply an already issued code to build its record (switch-on for a code Paul has already handed out). */
  code?: string;
}): { code: string; record: AudiobookCodeRecord } {
  const code = input.code ? normalizeAudiobookCode(input.code) : generateAudiobookCode();
  const salt = randomBytes(16).toString("hex");
  return {
    code,
    record: {
      holder: input.holder.trim().replace(/\s+/g, " "),
      tier: input.tier,
      salt,
      hash: hashAudiobookCode(code, salt),
      lookup: audiobookCodeLookup(code),
      expiresAt: input.expiresAt ?? null,
      status: "active",
      boundBookId: input.boundBookId ?? null,
      boundBookTitle: input.boundBookTitle ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// The store. Env implementation today; the Vault implements it later.
// ---------------------------------------------------------------------------

function isAudiobookCodeRecord(item: unknown): item is AudiobookCodeRecord {
  if (!item || typeof item !== "object") return false;
  const candidate = item as Partial<AudiobookCodeRecord>;
  return typeof candidate.holder === "string"
    && (candidate.tier === "developer" || candidate.tier === "standard")
    && typeof candidate.salt === "string"
    && typeof candidate.hash === "string"
    && typeof candidate.lookup === "string"
    && (candidate.expiresAt === null || typeof candidate.expiresAt === "string")
    && (candidate.status === "active" || candidate.status === "rescinded")
    && (candidate.boundBookId === null || typeof candidate.boundBookId === "string")
    && (candidate.boundBookTitle === null || typeof candidate.boundBookTitle === "string");
}

export function parseAudiobookCodeStore(raw: string | undefined): AudiobookCodeRecord[] {
  if (!raw?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isAudiobookCodeRecord);
  } catch {
    return [];
  }
}

export const envAudiobookCodeStore: AudiobookCodeStore = {
  async findByLookup(lookup: string) {
    const records = parseAudiobookCodeStore(process.env.CLARITY_AUDIOBOOK_CODES_JSON);
    return records.find((record) => record.lookup === lookup) ?? null;
  },
};

export function getAudiobookCodeStore(): AudiobookCodeStore {
  return envAudiobookCodeStore;
}

// ---------------------------------------------------------------------------
// Verification. One generic failure for every mismatch.
// ---------------------------------------------------------------------------

export async function verifyAudiobookCode(code: string, store: AudiobookCodeStore, now: Date = new Date()): Promise<AudiobookVerifyResult> {
  const normalized = normalizeAudiobookCode(code);
  if (!/^AB-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalized)) return { ok: false };
  const record = await store.findByLookup(audiobookCodeLookup(normalized));
  if (!record) return { ok: false };
  const candidate = Buffer.from(hashAudiobookCode(normalized, record.salt), "hex");
  const expected = Buffer.from(record.hash, "hex");
  if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) return { ok: false };
  if (record.status === "rescinded") return { ok: true, match: "rescinded", record };
  if (record.expiresAt && new Date(record.expiresAt).getTime() <= now.getTime()) return { ok: true, match: "expired", record };
  return { ok: true, match: "active", record };
}

/** A standard code bound to a book refuses every other book. Developer codes and unbound codes pass. */
export function audiobookCodeBookAllowed(record: AudiobookCodeRecord, bookId: string | null | undefined): boolean {
  if (record.tier === "developer") return true;
  if (!record.boundBookId) return true;
  return Boolean(bookId) && record.boundBookId === bookId;
}

// ---------------------------------------------------------------------------
// Unlock token: a small HMAC-signed cookie, the same pattern as the
// author code session in lib/code-auth.ts, so the studio can remember
// the unlock on the device without ever storing the code itself. The
// token carries only the code's lookup fingerprint; the narration route
// re-reads the record on every call, so a rescinded or newly bound
// code takes effect even while a token is still alive.
// ---------------------------------------------------------------------------

export const AUDIOBOOK_COOKIE = "clarity-loop-audiobook";
export const AUDIOBOOK_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface AudiobookTokenPayload {
  holder: string;
  tier: AudiobookCodeTier;
  /** SHA-256 lookup fingerprint of the code, never the code. */
  fp: string;
  /** Unix seconds. */
  exp: number;
}

const ephemeralSecret = randomBytes(32).toString("hex");

function tokenSecret(): string {
  return process.env.CLARITY_SESSION_SECRET?.trim() || ephemeralSecret;
}

export function signAudiobookToken(payload: AudiobookTokenPayload, secret: string = tokenSecret()): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readAudiobookToken(token: string | undefined | null, secret: string = tokenSecret(), now: Date = new Date()): AudiobookTokenPayload | null {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  let payload: AudiobookTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AudiobookTokenPayload;
  } catch {
    return null;
  }
  if (typeof payload.holder !== "string" || typeof payload.fp !== "string" || typeof payload.exp !== "number") return null;
  if (payload.tier !== "developer" && payload.tier !== "standard") return null;
  if (payload.exp * 1000 <= now.getTime()) return null;
  return payload;
}

export function audiobookTokenFromRequest(request: Request): AudiobookTokenPayload | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === AUDIOBOOK_COOKIE) return readAudiobookToken(decodeURIComponent(rest.join("=")));
  }
  return null;
}

/** The token expiry: 30 days, or the code's own expiry when it comes first. */
export function audiobookTokenExpiry(codeExpiresAt: string | null, now: Date = new Date()): number {
  const ceiling = now.getTime() + AUDIOBOOK_TOKEN_LIFETIME_MS;
  if (!codeExpiresAt) return ceiling;
  return Math.min(ceiling, new Date(codeExpiresAt).getTime());
}

// ---------------------------------------------------------------------------
// The one narration gate both routes use. A presented code (header or
// body) wins; otherwise the unlock cookie speaks. The record is always
// re-read from the store, so status, expiry and binding are current.
// ---------------------------------------------------------------------------

export type AudiobookAccess =
  | { allowed: true; record: AudiobookCodeRecord; firstUse: boolean }
  | { allowed: false; reason: "no-code" | "expired" | "rescinded" | "book-mismatch" };

export async function checkAudiobookAccess(input: {
  code?: string | null;
  token?: AudiobookTokenPayload | null;
  bookId?: string | null;
  store?: AudiobookCodeStore;
  now?: Date;
  /** A signed-in session, when the caller has one. Only the two free-forever tiers (developer, complimentary) open this gate; a paying customer's paid session does not. */
  session?: SessionPayload | null;
}): Promise<AudiobookAccess> {
  const store = input.store ?? getAudiobookCodeStore();
  const now = input.now ?? new Date();
  if (input.session && isFullAccessTier(input.session.tier)) {
    return { allowed: true, record: audiobookRecordForSession(input.session), firstUse: false };
  }
  let record: AudiobookCodeRecord | null = null;
  if (input.code) {
    const result = await verifyAudiobookCode(input.code, store, now);
    if (!result.ok) return { allowed: false, reason: "no-code" };
    if (result.match === "expired") return { allowed: false, reason: "expired" };
    if (result.match === "rescinded") return { allowed: false, reason: "rescinded" };
    record = result.record;
  } else if (input.token) {
    const found = await store.findByLookup(input.token.fp);
    if (!found || found.holder !== input.token.holder || found.tier !== input.token.tier) return { allowed: false, reason: "no-code" };
    if (found.status === "rescinded") return { allowed: false, reason: "rescinded" };
    if (found.expiresAt && new Date(found.expiresAt).getTime() <= now.getTime()) return { allowed: false, reason: "expired" };
    record = found;
  }
  if (!record) return { allowed: false, reason: "no-code" };
  if (!audiobookCodeBookAllowed(record, input.bookId)) return { allowed: false, reason: "book-mismatch" };
  const firstUse = record.tier === "standard" && !record.boundBookId;
  return { allowed: true, record, firstUse };
}

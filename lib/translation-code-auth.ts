// Server-only translation code checks. Book translation is a paid
// add-on ($99 per book, per language, up to 60,000 words), not the
// account, so a translation code is its own thing: it does not sign
// the author in, it unlocks translation for one book in one language.
//
// The habits mirror the audiobook code system in
// lib/audiobook-code-auth.ts, which mirrors the Clarity Loop code
// sign-in in lib/code-auth.ts:
//   - codes are never stored or logged in plaintext; a record holds a
//     per-code random salt, a scrypt hash, and a SHA-256 lookup
//     fingerprint of the normalized code so a presented code can be
//     matched to its record without a plaintext compare;
//   - comparisons are timing-safe;
//   - every failure answers with one generic message, so the routes
//     can never be used to learn whether a code exists;
//   - expiry and rescind are revealed only after a fully valid match.
//
// THE STORE: records live in the CLARITY_TRANSLATION_CODES_JSON
// environment variable, the same env record shape road the author
// codes and the audiobook codes took. When the Author's Vault lands,
// this store is the seam that changes and nothing else in the
// translation path does.
//
// STANDARD TIER BINDING, stated plainly: a standard code pays for ONE
// book in ONE language. The record carries boundBookId and
// boundLanguage. When they are set, the server refuses translation of
// any other book, or into any other language, and that check is real.
// When they are null (a code sold before the book existed in the app),
// the server cannot write the binding back into an environment
// variable, so the first translation is written to the audit log with
// the book id and the language, and the operator binds the code by
// updating the record in the env var and redeploying. Until that
// binding is set, the binding rests on the audit trail and on the
// studio remembering the code per book on the device, not on a server
// lock. Developer codes never bind.

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { SessionPayload } from "./code-auth";
import { isFullAccessTier, translationRecordForSession } from "./dev-token";

export type TranslationCodeTier = "developer" | "standard";

export interface TranslationCodeRecord {
  /** The name the code was issued to, as it should be shown back. */
  holder: string;
  tier: TranslationCodeTier;
  salt: string;
  hash: string;
  /** SHA-256 hex of the normalized code. A lookup key, never the code. */
  lookup: string;
  /** ISO date the code stops working; null means it never expires. */
  expiresAt: string | null;
  status: "active" | "rescinded";
  /** Standard tier only: the one book this code pays to translate. Null until bound. */
  boundBookId: string | null;
  boundBookTitle: string | null;
  /** Standard tier only: the one language this code pays to translate into. Null until bound. */
  boundLanguage: string | null;
  boundLanguageName: string | null;
}

export interface TranslationCodeStore {
  findByLookup(lookup: string): Promise<TranslationCodeRecord | null>;
}

export type TranslationVerifyResult =
  | { ok: false }
  | { ok: true; match: "active"; record: TranslationCodeRecord }
  | { ok: true; match: "expired"; record: TranslationCodeRecord }
  | { ok: true; match: "rescinded"; record: TranslationCodeRecord };

/** Forgiving code entry: case, spaces and dashes do not matter. */
export function normalizeTranslationCode(code: string): string {
  const compact = code.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^TR/, "");
  return compact.length === 8 ? `TR-${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
}

export function translationCodeLookup(normalizedCode: string): string {
  return createHash("sha256").update(normalizedCode).digest("hex");
}

export function hashTranslationCode(normalizedCode: string, salt: string): string {
  return scryptSync(normalizedCode, salt, 64).toString("hex");
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L to misread

export function generateTranslationCode(): string {
  const pick = () => CODE_ALPHABET[randomBytes(1)[0] % CODE_ALPHABET.length];
  const group = () => Array.from({ length: 4 }, pick).join("");
  return `TR-${group()}-${group()}`;
}

/** Mint a code and its store record. The plaintext is returned once, for the roster, and never stored. */
export function generateTranslationCodeRecord(input: {
  holder: string;
  tier: TranslationCodeTier;
  expiresAt?: string | null;
  boundBookId?: string | null;
  boundBookTitle?: string | null;
  boundLanguage?: string | null;
  boundLanguageName?: string | null;
  /** Supply an already issued code to build its record (switch-on for a code Paul has already handed out). */
  code?: string;
}): { code: string; record: TranslationCodeRecord } {
  const code = input.code ? normalizeTranslationCode(input.code) : generateTranslationCode();
  const salt = randomBytes(16).toString("hex");
  return {
    code,
    record: {
      holder: input.holder.trim().replace(/\s+/g, " "),
      tier: input.tier,
      salt,
      hash: hashTranslationCode(code, salt),
      lookup: translationCodeLookup(code),
      expiresAt: input.expiresAt ?? null,
      status: "active",
      boundBookId: input.boundBookId ?? null,
      boundBookTitle: input.boundBookTitle ?? null,
      boundLanguage: input.boundLanguage ?? null,
      boundLanguageName: input.boundLanguageName ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// The store. Env implementation today; the Vault implements it later.
// ---------------------------------------------------------------------------

function isTranslationCodeRecord(item: unknown): item is TranslationCodeRecord {
  if (!item || typeof item !== "object") return false;
  const candidate = item as Partial<TranslationCodeRecord>;
  return typeof candidate.holder === "string"
    && (candidate.tier === "developer" || candidate.tier === "standard")
    && typeof candidate.salt === "string"
    && typeof candidate.hash === "string"
    && typeof candidate.lookup === "string"
    && (candidate.expiresAt === null || typeof candidate.expiresAt === "string")
    && (candidate.status === "active" || candidate.status === "rescinded")
    && (candidate.boundBookId === null || typeof candidate.boundBookId === "string")
    && (candidate.boundBookTitle === null || typeof candidate.boundBookTitle === "string")
    && (candidate.boundLanguage === null || typeof candidate.boundLanguage === "string")
    && (candidate.boundLanguageName === null || typeof candidate.boundLanguageName === "string");
}

export function parseTranslationCodeStore(raw: string | undefined): TranslationCodeRecord[] {
  if (!raw?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isTranslationCodeRecord);
  } catch {
    return [];
  }
}

export const envTranslationCodeStore: TranslationCodeStore = {
  async findByLookup(lookup: string) {
    const records = parseTranslationCodeStore(process.env.CLARITY_TRANSLATION_CODES_JSON);
    return records.find((record) => record.lookup === lookup) ?? null;
  },
};

export function getTranslationCodeStore(): TranslationCodeStore {
  return envTranslationCodeStore;
}

// ---------------------------------------------------------------------------
// Verification. One generic failure for every mismatch.
// ---------------------------------------------------------------------------

export async function verifyTranslationCode(code: string, store: TranslationCodeStore, now: Date = new Date()): Promise<TranslationVerifyResult> {
  const normalized = normalizeTranslationCode(code);
  if (!/^TR-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalized)) return { ok: false };
  const record = await store.findByLookup(translationCodeLookup(normalized));
  if (!record) return { ok: false };
  const candidate = Buffer.from(hashTranslationCode(normalized, record.salt), "hex");
  const expected = Buffer.from(record.hash, "hex");
  if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) return { ok: false };
  if (record.status === "rescinded") return { ok: true, match: "rescinded", record };
  if (record.expiresAt && new Date(record.expiresAt).getTime() <= now.getTime()) return { ok: true, match: "expired", record };
  return { ok: true, match: "active", record };
}

/** A standard code bound to a book and a language refuses every other book and every other language. Developer codes and unbound codes pass. */
export function translationCodeScopeAllowed(record: TranslationCodeRecord, bookId: string | null | undefined, targetLanguage: string | null | undefined): boolean {
  if (record.tier === "developer") return true;
  if (record.boundBookId && (!bookId || record.boundBookId !== bookId)) return false;
  if (record.boundLanguage && (!targetLanguage || record.boundLanguage !== targetLanguage)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Unlock token: a small HMAC-signed cookie, the same pattern as the
// audiobook unlock in lib/audiobook-code-auth.ts, so the studio can
// remember the unlock on the device without ever storing the code
// itself. The token carries only the code's lookup fingerprint; the
// translation routes re-read the record on every call, so a rescinded
// or newly bound code takes effect even while a token is still alive.
// ---------------------------------------------------------------------------

export const TRANSLATION_COOKIE = "clarity-loop-translation";
export const TRANSLATION_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface TranslationTokenPayload {
  holder: string;
  tier: TranslationCodeTier;
  /** SHA-256 lookup fingerprint of the code, never the code. */
  fp: string;
  /** Unix seconds. */
  exp: number;
}

const ephemeralSecret = randomBytes(32).toString("hex");

function tokenSecret(): string {
  return process.env.CLARITY_SESSION_SECRET?.trim() || ephemeralSecret;
}

export function signTranslationToken(payload: TranslationTokenPayload, secret: string = tokenSecret()): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readTranslationToken(token: string | undefined | null, secret: string = tokenSecret(), now: Date = new Date()): TranslationTokenPayload | null {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  let payload: TranslationTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TranslationTokenPayload;
  } catch {
    return null;
  }
  if (typeof payload.holder !== "string" || typeof payload.fp !== "string" || typeof payload.exp !== "number") return null;
  if (payload.tier !== "developer" && payload.tier !== "standard") return null;
  if (payload.exp * 1000 <= now.getTime()) return null;
  return payload;
}

export function translationTokenFromRequest(request: Request): TranslationTokenPayload | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === TRANSLATION_COOKIE) return readTranslationToken(decodeURIComponent(rest.join("=")));
  }
  return null;
}

/** The token expiry: 30 days, or the code's own expiry when it comes first. */
export function translationTokenExpiry(codeExpiresAt: string | null, now: Date = new Date()): number {
  const ceiling = now.getTime() + TRANSLATION_TOKEN_LIFETIME_MS;
  if (!codeExpiresAt) return ceiling;
  return Math.min(ceiling, new Date(codeExpiresAt).getTime());
}

// ---------------------------------------------------------------------------
// The one translation gate both routes use. A presented code (header
// or body) wins; otherwise the unlock cookie speaks. The record is
// always re-read from the store, so status, expiry and binding are
// current.
// ---------------------------------------------------------------------------

export type TranslationAccess =
  | { allowed: true; record: TranslationCodeRecord; firstUse: boolean }
  | { allowed: false; reason: "no-code" | "expired" | "rescinded" | "book-mismatch" | "language-mismatch" };

export async function checkTranslationAccess(input: {
  code?: string | null;
  token?: TranslationTokenPayload | null;
  bookId?: string | null;
  targetLanguage?: string | null;
  store?: TranslationCodeStore;
  now?: Date;
  /** A signed-in session, when the caller has one. Only the two free-forever tiers (developer, complimentary) open this gate; a paying customer's paid session does not. */
  session?: SessionPayload | null;
}): Promise<TranslationAccess> {
  const store = input.store ?? getTranslationCodeStore();
  const now = input.now ?? new Date();
  if (input.session && isFullAccessTier(input.session.tier)) {
    return { allowed: true, record: translationRecordForSession(input.session), firstUse: false };
  }
  let record: TranslationCodeRecord | null = null;
  if (input.code) {
    const result = await verifyTranslationCode(input.code, store, now);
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
  if (!translationCodeScopeAllowed(record, input.bookId, input.targetLanguage)) {
    const bookOff = Boolean(record.boundBookId && input.bookId !== record.boundBookId);
    return { allowed: false, reason: bookOff ? "book-mismatch" : "language-mismatch" };
  }
  const firstUse = record.tier === "standard" && !record.boundBookId;
  return { allowed: true, record, firstUse };
}

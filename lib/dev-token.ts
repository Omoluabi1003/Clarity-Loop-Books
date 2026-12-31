// Server-only developer token: the Clarity Loop token app (/token) is a
// bank e-token for two people only. Paul holds the developer secret,
// Carine Sanadina holds the complimentary secret; everyone else pays
// through Stripe and receives an issued code exactly as before. There
// is no self-serve enrollment of any kind.
//
// Each secret is a TOTP secret (RFC 6238) held in its own environment
// variable — CLARITY_DEV_TOTP_SECRET for the developer token,
// CLARITY_CARINE_TOTP_SECRET for the complimentary token. The token
// app fetches both secrets once, after Paul proves the developer code
// at /api/dev-token/secret, and afterwards computes codes on the
// device. A code presented at /api/auth/dev-token is matched against
// each secret separately and mints a session at THAT secret's tier: a
// developer code can never mint a complimentary session, and a
// complimentary code can never mint a developer one.
//
// Revocation is rotation: change an environment variable and every
// token app and mirror holding the old secret dies at once; setup is
// simply run again.

import type { AudiobookCodeRecord } from "./audiobook-code-auth";
import { normalizeAuthorName, sessionFromRequest, type SessionPayload, type SessionTier } from "./code-auth";
import { TOTP_DIGITS, verifyTotp } from "./totp";
import type { TranslationCodeRecord } from "./translation-code-auth";

export type TokenTier = "developer" | "complimentary";

export function developerTotpSecret(): string {
  return process.env.CLARITY_DEV_TOTP_SECRET?.trim().toUpperCase() || "";
}

export function complimentaryTotpSecret(): string {
  return process.env.CLARITY_CARINE_TOTP_SECRET?.trim().toUpperCase() || "";
}

/** Which token a presented code belongs to, or null when it matches neither. */
export function matchTokenCode(code: string, now: Date = new Date()): TokenTier | null {
  const developer = developerTotpSecret();
  if (developer && verifyTotp(developer, code, now)) return "developer";
  const complimentary = complimentaryTotpSecret();
  if (complimentary && verifyTotp(complimentary, code, now)) return "complimentary";
  return null;
}

/** The secrets themselves, for the one authorized release at setup. Null when a token is not configured. */
export function tokenSecrets(): Record<TokenTier, string | null> {
  return {
    developer: developerTotpSecret() || null,
    complimentary: complimentaryTotpSecret() || null,
  };
}

/**
 * The name a token session should carry: the display name on the
 * matching record in the author code store, so the studio greets the
 * same person the static code greets. Falls back to a plain label when
 * the store cannot be read.
 */
export function tokenTierDisplayName(tier: TokenTier): string {
  try {
    const raw = process.env.CLARITY_CODES_JSON?.trim();
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const record = parsed.find((item) => {
          if (!item || typeof item !== "object") return false;
          const candidate = item as { tier?: unknown; status?: unknown; displayName?: unknown };
          return candidate.tier === tier && candidate.status === "active" && typeof candidate.displayName === "string";
        }) as { displayName: string } | undefined;
        if (record) return record.displayName;
      }
    }
  } catch {
    // A broken store must never break token sign-in; the label below serves.
  }
  return tier === "developer" ? "Developer" : "Complimentary";
}

/**
 * The natural door takes a token code too. When the code presented with
 * a name is exactly the token's 6 digits — digits only, no letters; a
 * static CL code body is always 8 characters, so the two shapes can
 * never be confused — it is matched as a token code, and it must belong
 * to the tier whose roster record carries the presented name: Paul's
 * token code under Carine's name fails, and hers under his. The code
 * alone never speaks for a name it does not belong to. When the code
 * store cannot be read, the display name falls back to a plain tier
 * label and there is no roster name to bind to; the secret match alone
 * then decides, exactly as it does at /api/auth/dev-token.
 */
export function matchTokenCodeForName(name: string, code: string, now: Date = new Date()): TokenTier | null {
  if (/[A-Za-z]/.test(code)) return null;
  const digits = code.replace(/\D/g, "");
  if (digits.length !== TOTP_DIGITS) return null;
  const tier = matchTokenCode(digits, now);
  if (!tier) return null;
  const displayName = tokenTierDisplayName(tier);
  if (displayName !== "Developer" && displayName !== "Complimentary") {
    if (normalizeAuthorName(name) !== normalizeAuthorName(displayName)) return null;
  }
  return tier;
}

/**
 * The two free-forever tiers are the only sessions that open the paid
 * add-on gates without an add-on code. A paying customer's "paid"
 * session gains nothing here: audiobooks and translations stay
 * per-book purchases for them, exactly as before.
 */
export function fullAccessSession(request: Request): SessionPayload | null {
  const session = sessionFromRequest(request);
  if (!session) return null;
  return session.tier === "developer" || session.tier === "complimentary" ? session : null;
}

export function isFullAccessTier(tier: SessionTier | undefined | null): boolean {
  return tier === "developer" || tier === "complimentary";
}

/**
 * The add-on code systems speak of a "developer" record when a code
 * never binds to one book. A full-access session stands in as exactly
 * that record in both systems, under the session holder's own name.
 */
export function audiobookRecordForSession(session: SessionPayload): AudiobookCodeRecord {
  return {
    holder: session.name,
    tier: "developer",
    salt: "",
    hash: "",
    lookup: "",
    expiresAt: null,
    status: "active",
    boundBookId: null,
    boundBookTitle: null,
  };
}

export function translationRecordForSession(session: SessionPayload): TranslationCodeRecord {
  return {
    holder: session.name,
    tier: "developer",
    salt: "",
    hash: "",
    lookup: "",
    expiresAt: null,
    status: "active",
    boundBookId: null,
    boundBookTitle: null,
    boundLanguage: null,
    boundLanguageName: null,
  };
}

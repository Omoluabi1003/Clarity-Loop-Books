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
 * The typed shapes of a token code. A bank token shows bare digits,
 * but the studio's sign-in box is labeled with the CL prefix, so a
 * holder may type the digits with that prefix in front — "CL-123456",
 * "CL123456", "CL 123456" — and Paul ruled (2026-12-31) that the token
 * must be aware of the preceding CL. One optional leading CL, spaces
 * and dashes are set aside; what remains must be exactly the token's
 * digits and nothing else. A static CL code can never collide with
 * this: the verify route checks static codes first, and a static body
 * is 8 characters, never 6 digits.
 */
export function tokenDigitsFromTyped(code: string): string | null {
  const compact = code.trim().toUpperCase().replace(/[\s-]+/g, "");
  const body = compact.startsWith("CL") ? compact.slice(2) : compact;
  return new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(body) ? body : null;
}

interface TokenTierRoster {
  displayName: string;
  acceptedNames: ReadonlySet<string>;
}

/**
 * The names a tier's token answers to, from the author code store:
 * for every active record of the tier, the record's display name and
 * the name on the record itself (the two can differ), each in full
 * and by first name alone — all compared through normalizeAuthorName,
 * so case and spacing never matter. Null when the store cannot be
 * read or holds no active record for the tier; the secret match
 * alone then decides, exactly as it does at /api/auth/dev-token.
 */
function tokenTierRoster(tier: TokenTier): TokenTierRoster | null {
  try {
    const raw = process.env.CLARITY_CODES_JSON?.trim();
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const records = parsed.filter((item) => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as { tier?: unknown; status?: unknown; displayName?: unknown };
      return candidate.tier === tier && candidate.status === "active" && typeof candidate.displayName === "string";
    }) as { displayName: string; name?: unknown }[];
    if (records.length === 0) return null;
    const acceptedNames = new Set<string>();
    for (const record of records) {
      const forms = [record.displayName, typeof record.name === "string" ? record.name : ""];
      for (const form of forms) {
        const normalized = normalizeAuthorName(form);
        if (!normalized) continue;
        acceptedNames.add(normalized);
        acceptedNames.add(normalized.split(" ")[0]);
      }
    }
    return { displayName: records[0].displayName, acceptedNames };
  } catch {
    return null;
  }
}

/**
 * The natural door takes a token code too, in any shape the holder
 * types it (see tokenDigitsFromTyped). The digits are matched as a
 * token code and bound to their own tier's roster: the presented name
 * must be one of that tier's names — the full name or the first name
 * alone (see tokenTierRoster). Paul's token code under Carine's name
 * fails, and hers under his; a code can only ever mint its own tier.
 * When the code store cannot be read there is no roster to bind to,
 * and the secret match alone decides, as at /api/auth/dev-token.
 */
export function matchTokenCodeForName(name: string, code: string, now: Date = new Date()): TokenTier | null {
  const digits = tokenDigitsFromTyped(code);
  if (!digits) return null;
  const tier = matchTokenCode(digits, now);
  if (!tier) return null;
  const roster = tokenTierRoster(tier);
  if (roster && !roster.acceptedNames.has(normalizeAuthorName(name))) return null;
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

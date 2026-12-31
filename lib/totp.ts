// Server-only TOTP (RFC 6238): HMAC-SHA-1, 30-second step, 6 digits.
// This is the math inside a bank token: a shared secret plus the clock,
// computed independently on both sides, never transmitted. Implemented
// on Node crypto; lib/totp-client.ts mirrors it on WebCrypto for the
// token app, and the shared pieces live in lib/totp-core.ts.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { base32Decode, base32Encode, counterBytes, truncateHotp, TOTP_DIGITS, totpStep } from "./totp-core";

export { TOTP_DIGITS, TOTP_STEP_SECONDS } from "./totp-core";

export function hotp(secretBase32: string, counter: number, digits: number = TOTP_DIGITS): string {
  const key = base32Decode(secretBase32);
  const digest = createHmac("sha1", Buffer.from(key)).update(Buffer.from(counterBytes(counter))).digest();
  return truncateHotp(new Uint8Array(digest), digits);
}

export function totp(secretBase32: string, date: Date = new Date(), digits: number = TOTP_DIGITS): string {
  return hotp(secretBase32, totpStep(date), digits);
}

/**
 * Accept the current step plus a small window either side (the default
 * is one step, so a code up to 30 seconds early or late still works —
 * the same tolerance a bank allows for clock drift). Comparisons are
 * timing-safe and the code is never logged.
 */
export function verifyTotp(secretBase32: string, code: string, date: Date = new Date(), window = 1): boolean {
  const presented = code.replace(/\D/g, "");
  if (presented.length !== TOTP_DIGITS) return false;
  const step = totpStep(date);
  let matched = false;
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = hotp(secretBase32, step + offset);
    const given = Buffer.from(presented);
    const wanted = Buffer.from(expected);
    if (given.length === wanted.length && timingSafeEqual(given, wanted)) matched = true;
  }
  return matched;
}

/** A fresh 160-bit secret as base32 — the size RFC 6238 recommends for SHA-1. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

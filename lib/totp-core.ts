// Shared TOTP building blocks (RFC 4226 / RFC 6238) with no crypto in
// them, so the server implementation (lib/totp.ts, Node crypto) and the
// token app's on-device implementation (lib/totp-client.ts, WebCrypto)
// build on exactly the same base32, counter and truncation code. A test
// vector suite proves the two agree digit for digit.

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32, uppercase, no padding — the otpauth secret shape. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

/** Forgiving decode: case, spaces, dashes and padding do not matter. */
export function base32Decode(secret: string): Uint8Array {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

/** The moving factor: an 8-byte big-endian counter, per RFC 4226. */
export function counterBytes(counter: number): Uint8Array {
  const bytes = new Uint8Array(8);
  let remaining = counter;
  for (let index = 7; index >= 0; index -= 1) {
    bytes[index] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
  return bytes;
}

/** RFC 4226 dynamic truncation of an HMAC-SHA-1 digest to a digit string. */
export function truncateHotp(digest: Uint8Array, digits: number): string {
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff);
  const modulus = 10 ** digits;
  return String(binary % modulus).padStart(digits, "0");
}

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function totpStep(date: Date): number {
  return Math.floor(date.getTime() / 1000 / TOTP_STEP_SECONDS);
}

// ---------------------------------------------------------------------------
// The alphanumeric token code (Paul, 2026-12-31: "I need it to be
// alphanumerical directly from the token"). The token no longer shows
// 6 digits; it shows a code in the studio's own native shape — 8
// characters from the same alphabet as an issued CL code, presented as
// CL-XXXX-XXXX. The derivation is HMAC-SHA-1 over the same 30-second
// step counter, mapped byte-by-character through the shared code
// below, so the server (lib/totp.ts) and the token app
// (lib/totp-client.ts) agree exactly, the way the numeric pair did.
// ---------------------------------------------------------------------------

/**
 * The token code alphabet: the issued-code alphabet from
 * lib/code-auth.ts (CODE_ALPHABET), mirrored exactly — same letters,
 * same digits, same exclusions (no 0/O/1/I/L to misread). A test pins
 * the two strings together so they can never drift apart.
 */
export const TOKEN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Characters in a token code body (the part after the CL- prefix). */
export const TOKEN_CODE_LENGTH = 8;

/**
 * Unbiased byte-to-character mapping. The alphabet has 31 characters,
 * which does not divide 256, so a plain byte % 31 would favour the
 * first few characters. Bytes at or above 248 (the largest multiple
 * of 31 that fits in a byte: 8 × 31) are rejected instead; every
 * accepted byte then maps to exactly 8 byte values per character.
 */
export const TOKEN_CODE_REJECT_LIMIT = 248;

/**
 * How many steps either side of the current one a token code is
 * accepted for. A bank's one-step tolerance (~90 seconds at best) is
 * too tight for a person reading a code in one app, switching apps
 * and typing it into another: at ±3 a code stays usable for roughly
 * three and a half minutes from the moment it first appears.
 */
export const TOKEN_CODE_WINDOW = 3;

/**
 * The HMAC message for one block of token-code bytes: the step
 * counter, exactly as HOTP signs it, with a single block-index byte
 * appended for expansion blocks after the first. One HMAC-SHA-1
 * digest yields 20 bytes and the rejection mapping keeps about 19 of
 * them, so block 0 alone practically always carries a full code; the
 * extra blocks exist so the derivation is defined for every case.
 */
export function tokenCodeMessage(step: number, block: number): Uint8Array {
  const counter = counterBytes(step);
  if (block === 0) return counter;
  const message = new Uint8Array(counter.length + 1);
  message.set(counter);
  message[message.length - 1] = block & 0xff;
  return message;
}

/**
 * Map a byte stream to token-code characters, skipping rejected
 * bytes. Returns as many characters as the stream carries (at most
 * TOKEN_CODE_LENGTH); callers keep adding HMAC blocks until the code
 * is full, so both platforms build the identical stream and read the
 * identical code off it.
 */
export function tokenCodeFromBytes(bytes: Uint8Array): string {
  let output = "";
  for (const byte of bytes) {
    if (output.length >= TOKEN_CODE_LENGTH) break;
    if (byte >= TOKEN_CODE_REJECT_LIMIT) continue;
    output += TOKEN_CODE_ALPHABET[byte % TOKEN_CODE_ALPHABET.length];
  }
  return output;
}

/** The presented shape of a token code body: CL-XXXX-XXXX. */
export function formatTokenCode(body: string): string {
  return `CL-${body.slice(0, 4)}-${body.slice(4)}`;
}

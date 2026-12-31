// On-device TOTP for the token app (/token). Mirrors lib/totp.ts on
// WebCrypto so the phone computes the same codes the server checks,
// entirely offline: the secret never leaves the device after setup and
// no network call is involved in making a code. The shared base32,
// counter and truncation code lives in lib/totp-core.ts, and a test
// vector suite proves this implementation and the server's agree.

import { base32Decode, counterBytes, truncateHotp, TOTP_DIGITS, totpStep } from "./totp-core";

export { TOTP_DIGITS, TOTP_STEP_SECONDS } from "./totp-core";

export async function hotpOnDevice(secretBase32: string, counter: number, digits: number = TOTP_DIGITS): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    base32Decode(secretBase32) as BufferSource,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, counterBytes(counter) as BufferSource);
  return truncateHotp(new Uint8Array(signature), digits);
}

export async function totpOnDevice(secretBase32: string, date: Date = new Date()): Promise<string> {
  return hotpOnDevice(secretBase32, totpStep(date));
}

/** Seconds left in the current step, for the countdown bar. */
export function totpSecondsRemaining(date: Date = new Date()): number {
  return 30 - (Math.floor(date.getTime() / 1000) % 30);
}

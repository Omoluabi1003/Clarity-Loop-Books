// Server-only attempt throttle for translation codes, beside the
// per-IP rate limit in lib/request-guard.ts and mirroring
// lib/audiobook-code-throttle.ts:
//   - per code: 5 failed attempts lock that code fingerprint for 15
//     minutes, so one code cannot be worked through a wordlist;
//   - per IP address: 20 failed attempts lock the address for 15
//     minutes, so one address cannot spray codes.
// Keys are SHA-256 fingerprints of the normalized code, never the code
// itself. State is in-memory per server instance, the same property
// the other guards have.

import { createHash } from "node:crypto";
import { normalizeTranslationCode } from "./translation-code-auth";

const CODE_FAILURE_LIMIT = 5;
const IP_FAILURE_LIMIT = 20;
const LOCK_MS = 15 * 60 * 1000;

interface Bucket { failures: number; lockedUntil: number }

const byCode = new Map<string, Bucket>();
const byIp = new Map<string, Bucket>();

function bucket(map: Map<string, Bucket>, key: string): Bucket {
  let entry = map.get(key);
  if (!entry) {
    entry = { failures: 0, lockedUntil: 0 };
    map.set(key, entry);
  }
  return entry;
}

export function translationCodeFingerprint(code: string): string {
  return createHash("sha256").update(normalizeTranslationCode(code)).digest("hex").slice(0, 16);
}

export function translationCodeLocked(ip: string, code: string, now: Date = new Date()): boolean {
  const at = now.getTime();
  return bucket(byIp, ip).lockedUntil > at || bucket(byCode, translationCodeFingerprint(code)).lockedUntil > at;
}

export function recordTranslationCodeFailure(ip: string, code: string, now: Date = new Date()): void {
  const at = now.getTime();
  const ipBucket = bucket(byIp, ip);
  ipBucket.failures += 1;
  if (ipBucket.failures >= IP_FAILURE_LIMIT) {
    ipBucket.lockedUntil = at + LOCK_MS;
    ipBucket.failures = 0;
  }
  const codeBucket = bucket(byCode, translationCodeFingerprint(code));
  codeBucket.failures += 1;
  if (codeBucket.failures >= CODE_FAILURE_LIMIT) {
    codeBucket.lockedUntil = at + LOCK_MS;
    codeBucket.failures = 0;
  }
}

export function recordTranslationCodeSuccess(code: string): void {
  byCode.delete(translationCodeFingerprint(code));
}

/** Test hook: the maps are module state, so tests reset them between cases. */
export function resetTranslationCodeThrottle(): void {
  byCode.clear();
  byIp.clear();
}

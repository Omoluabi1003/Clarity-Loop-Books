// Server-only attempt throttle for code sign-in, beside the per-IP rate
// limit in lib/request-guard.ts. Two independent locks:
//   - per name: 5 failed attempts lock that name for 15 minutes, so a
//     guessed-at author cannot be worked through a wordlist of codes;
//   - per IP address: 20 failed attempts lock the address for 15
//     minutes, so one address cannot spray names.
// A successful sign-in clears the name's failure count. State is
// in-memory per server instance, the same property the request guard
// has; the counts are attempt shapes only, never codes or names in
// plaintext beyond the normalized name key held in memory.

const NAME_FAILURE_LIMIT = 5;
const IP_FAILURE_LIMIT = 20;
const LOCK_MS = 15 * 60 * 1000;

interface Bucket { failures: number; lockedUntil: number }

const byName = new Map<string, Bucket>();
const byIp = new Map<string, Bucket>();

function bucket(map: Map<string, Bucket>, key: string): Bucket {
  let entry = map.get(key);
  if (!entry) {
    entry = { failures: 0, lockedUntil: 0 };
    map.set(key, entry);
  }
  return entry;
}

export function signInLocked(ip: string, normalizedName: string, now: Date = new Date()): boolean {
  const at = now.getTime();
  return bucket(byIp, ip).lockedUntil > at || bucket(byName, normalizedName).lockedUntil > at;
}

export function recordSignInFailure(ip: string, normalizedName: string, now: Date = new Date()): void {
  const at = now.getTime();
  const ipBucket = bucket(byIp, ip);
  ipBucket.failures += 1;
  if (ipBucket.failures >= IP_FAILURE_LIMIT) {
    ipBucket.lockedUntil = at + LOCK_MS;
    ipBucket.failures = 0;
  }
  const nameBucket = bucket(byName, normalizedName);
  nameBucket.failures += 1;
  if (nameBucket.failures >= NAME_FAILURE_LIMIT) {
    nameBucket.lockedUntil = at + LOCK_MS;
    nameBucket.failures = 0;
  }
}

export function recordSignInSuccess(normalizedName: string): void {
  byName.delete(normalizedName);
}

/** Test hook: the maps are module state, so tests reset them between cases. */
export function resetSignInThrottle(): void {
  byName.clear();
  byIp.clear();
}

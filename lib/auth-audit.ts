// Server-only audit log for code sign-in attempts. Every attempt is
// recorded with a timestamp and an outcome, and nothing else that could
// help an attacker: no plaintext codes, no names, and IP addresses only
// as a short SHA-256 fingerprint. Kept in memory (the last 500 entries)
// and mirrored to the server console, which is where Vercel keeps its
// server logs. When the Author's Vault lands, this is the table it
// becomes.

import { createHash } from "node:crypto";

export type AuthOutcome = "success" | "failure" | "expired" | "rescinded" | "throttled";

export interface AuthAuditEntry {
  at: string;
  outcome: AuthOutcome;
  ipFingerprint: string;
}

const entries: AuthAuditEntry[] = [];
const MAX_ENTRIES = 500;

export function fingerprintIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 12);
}

export function logAuthAttempt(outcome: AuthOutcome, ip: string, now: Date = new Date()): AuthAuditEntry {
  const entry: AuthAuditEntry = { at: now.toISOString(), outcome, ipFingerprint: fingerprintIp(ip) };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  console.info(`[clarity-loop auth] ${entry.at} ${entry.outcome} ip:${entry.ipFingerprint}`);
  return entry;
}

export function getAuthAuditLog(): readonly AuthAuditEntry[] {
  return entries;
}

export function resetAuthAuditLog(): void {
  entries.length = 0;
}

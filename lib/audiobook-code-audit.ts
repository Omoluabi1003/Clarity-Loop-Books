// Server-only audit log for audiobook code use, mirroring
// lib/auth-audit.ts. Every check is recorded with a timestamp, an
// outcome and a book id, and nothing that could help an attacker: no
// plaintext codes, no holder names, and IP addresses only as a short
// SHA-256 fingerprint. The book id is recorded on purpose: for an
// unbound standard code, the first-use entry is how the operator
// learns which book the code was first used on, so the record in
// CLARITY_AUDIOBOOK_CODES_JSON can be bound to that book. Kept in
// memory (the last 500 entries) and mirrored to the server console,
// which is where Vercel keeps its server logs.

import { fingerprintIp } from "./auth-audit";

export type AudiobookCodeOutcome = "success" | "failure" | "expired" | "rescinded" | "throttled" | "book-mismatch" | "first-use";

export interface AudiobookCodeAuditEntry {
  at: string;
  outcome: AudiobookCodeOutcome;
  ipFingerprint: string;
  bookId: string | null;
}

const entries: AudiobookCodeAuditEntry[] = [];
const MAX_ENTRIES = 500;

export function logAudiobookCodeAttempt(outcome: AudiobookCodeOutcome, ip: string, bookId: string | null = null, now: Date = new Date()): AudiobookCodeAuditEntry {
  const entry: AudiobookCodeAuditEntry = { at: now.toISOString(), outcome, ipFingerprint: fingerprintIp(ip), bookId };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  console.info(`[clarity-loop audiobook-code] ${entry.at} ${entry.outcome} ip:${entry.ipFingerprint}${bookId ? ` book:${bookId}` : ""}`);
  return entry;
}

export function getAudiobookCodeAuditLog(): readonly AudiobookCodeAuditEntry[] {
  return entries;
}

export function resetAudiobookCodeAuditLog(): void {
  entries.length = 0;
}

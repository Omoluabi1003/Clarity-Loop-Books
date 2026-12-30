// Server-only audit log for translation code use, mirroring
// lib/audiobook-code-audit.ts. Every check is recorded with a
// timestamp, an outcome, a book id and a target language, and nothing
// that could help an attacker: no plaintext codes, no holder names,
// and IP addresses only as a short SHA-256 fingerprint. The book id
// and language are recorded on purpose: for an unbound standard code,
// the first-use entry is how the operator learns which book and
// language the code was first used on, so the record in
// CLARITY_TRANSLATION_CODES_JSON can be bound to that book and
// language. Kept in memory (the last 500 entries) and mirrored to the
// server console, which is where Vercel keeps its server logs.

import { fingerprintIp } from "./auth-audit";

export type TranslationCodeOutcome = "success" | "failure" | "expired" | "rescinded" | "throttled" | "book-mismatch" | "language-mismatch" | "first-use";

export interface TranslationCodeAuditEntry {
  at: string;
  outcome: TranslationCodeOutcome;
  ipFingerprint: string;
  bookId: string | null;
  targetLanguage: string | null;
}

const entries: TranslationCodeAuditEntry[] = [];
const MAX_ENTRIES = 500;

export function logTranslationCodeAttempt(outcome: TranslationCodeOutcome, ip: string, bookId: string | null = null, targetLanguage: string | null = null, now: Date = new Date()): TranslationCodeAuditEntry {
  const entry: TranslationCodeAuditEntry = { at: now.toISOString(), outcome, ipFingerprint: fingerprintIp(ip), bookId, targetLanguage };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  console.info(`[clarity-loop translation-code] ${entry.at} ${entry.outcome} ip:${entry.ipFingerprint}${bookId ? ` book:${bookId}` : ""}${targetLanguage ? ` lang:${targetLanguage}` : ""}`);
  return entry;
}

export function getTranslationCodeAuditLog(): readonly TranslationCodeAuditEntry[] {
  return entries;
}

export function resetTranslationCodeAuditLog(): void {
  entries.length = 0;
}

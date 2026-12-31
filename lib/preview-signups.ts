// Server-only record of reader preview signups, mirroring
// lib/feedback-log.ts and the audit logs. When a reader registers
// interest on a public book preview page, the signup is kept here in
// memory (the last 500) and mirrored to the server console, which is
// where Vercel keeps its server logs, so the operator can read the
// list and pass it to the author. Before this existed, the email was
// stored only in the reader's own browser storage, where the author
// could never see it (audit item M9). No mail is sent from here; the
// record is the capture, and the preview page says exactly that.

export interface PreviewSignupEntry {
  at: string;
  bookId: string;
  bookTitle: string;
  email: string;
}

const entries: PreviewSignupEntry[] = [];
const MAX_ENTRIES = 500;

export function logPreviewSignup(
  input: { bookId: string; bookTitle: string; email: string },
  now: Date = new Date(),
): PreviewSignupEntry {
  const entry: PreviewSignupEntry = {
    at: now.toISOString(),
    bookId: input.bookId.slice(0, 200),
    bookTitle: input.bookTitle.slice(0, 200),
    email: input.email.slice(0, 320),
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  console.info(`[clarity-loop preview-signup] ${entry.at} book:"${entry.bookTitle}" (${entry.bookId}) email:${entry.email}`);
  return entry;
}

export function getPreviewSignups(): readonly PreviewSignupEntry[] {
  return entries;
}

export function resetPreviewSignups(): void {
  entries.length = 0;
}

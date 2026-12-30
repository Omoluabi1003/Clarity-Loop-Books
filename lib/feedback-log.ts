// Server-only record of beta feedback, mirroring lib/auth-audit.ts and
// lib/audiobook-code-audit.ts. Every note the feedback route accepts is
// kept here in memory (the last 500) and mirrored to the server
// console, which is where Vercel keeps its server logs, so the
// operator can read what authors sent. Before this existed, feedback
// was forwarded only when a webhook happened to be configured, and
// otherwise reached nobody at all (audit item M8).

export interface FeedbackLogEntry {
  at: string;
  type: string;
  severity: string;
  bookTitle: string;
  message: string;
}

const entries: FeedbackLogEntry[] = [];
const MAX_ENTRIES = 500;

export function logFeedback(
  input: { type: string; severity: string; bookTitle: string; message: string },
  now: Date = new Date(),
): FeedbackLogEntry {
  const entry: FeedbackLogEntry = {
    at: now.toISOString(),
    type: input.type,
    severity: input.severity,
    bookTitle: input.bookTitle.slice(0, 200),
    message: input.message.slice(0, 4_000),
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  console.info(`[clarity-loop feedback] ${entry.at} ${entry.severity}/${entry.type}${entry.bookTitle ? ` book:"${entry.bookTitle}"` : ""} ${entry.message}`);
  return entry;
}

export function getFeedbackLog(): readonly FeedbackLogEntry[] {
  return entries;
}

export function resetFeedbackLog(): void {
  entries.length = 0;
}

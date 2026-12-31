import { NextResponse } from "next/server";
import { logFeedback } from "@/lib/feedback-log";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Beta feedback delivery. Every accepted note is recorded in the
// server feedback log (lib/feedback-log.ts), which the operator reads
// in the server logs; that record is the delivery this route promises.
// When FEEDBACK_WEBHOOK_URL is also set, the note is forwarded there as
// well. The response names the channel that carried the note, and the
// panel tells the author the truth about where their note went. It
// never reports a delivery that did not happen (audit item M8).

const FEEDBACK_TYPES = ["bug", "export_issue", "content_quality", "feature_request", "general"] as const;
const FEEDBACK_SEVERITIES = ["low", "medium", "high", "critical"] as const;

export async function POST(request: Request) {
  const limited = rateLimited(request, "feedback", 10);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 64_000);
  if (parsed instanceof NextResponse) return parsed;
  if (!isRecord(parsed) || !isNonEmptyString(parsed.message) || parsed.message.length > 4_000) {
    return NextResponse.json({ error: "Feedback needs a message of reasonable length." }, { status: 400 });
  }
  const type = ((FEEDBACK_TYPES as readonly string[]).includes(parsed.type as string) ? parsed.type : "general") as string;
  const severity = ((FEEDBACK_SEVERITIES as readonly string[]).includes(parsed.severity as string) ? parsed.severity : "medium") as string;
  const bookTitle = typeof parsed.bookTitle === "string" ? parsed.bookTitle.slice(0, 200) : "";
  logFeedback({ type, severity, bookTitle, message: parsed.message });
  const webhook = process.env.FEEDBACK_WEBHOOK_URL?.trim();
  if (!webhook) {
    return NextResponse.json({ delivered: true, channel: "team_log" });
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "clarity-loop-beta-feedback", type, severity, bookTitle, message: parsed.message, receivedAt: new Date().toISOString() }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    // The team log already holds the note either way; the channel says
    // whether the webhook carried it too.
    return NextResponse.json(response.ok ? { delivered: true, channel: "webhook" } : { delivered: true, channel: "team_log", webhook: "forward_failed" });
  } catch {
    return NextResponse.json({ delivered: true, channel: "team_log", webhook: "forward_failed" });
  }
}

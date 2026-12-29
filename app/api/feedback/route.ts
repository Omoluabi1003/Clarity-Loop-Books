import { NextResponse } from "next/server";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Beta feedback delivery. There is no mail service configured for this
// app, so this route forwards to a webhook only when FEEDBACK_WEBHOOK_URL
// is set in the server environment. When it is not set, or the forward
// fails, the route says so plainly ({ delivered: false }) and the panel
// tells the author the note was saved on this device only. It never
// reports a delivery that did not happen.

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
  const type = (FEEDBACK_TYPES as readonly string[]).includes(parsed.type as string) ? parsed.type : "general";
  const severity = (FEEDBACK_SEVERITIES as readonly string[]).includes(parsed.severity as string) ? parsed.severity : "medium";
  const bookTitle = typeof parsed.bookTitle === "string" ? parsed.bookTitle.slice(0, 200) : "";
  const webhook = process.env.FEEDBACK_WEBHOOK_URL?.trim();
  if (!webhook) {
    return NextResponse.json({ delivered: false, reason: "not_configured" });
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
    return NextResponse.json({ delivered: response.ok, ...(response.ok ? {} : { reason: "forward_failed" }) });
  } catch {
    return NextResponse.json({ delivered: false, reason: "forward_failed" });
  }
}

import { NextResponse } from "next/server";
import { generateClarityLaunchPlan } from "@/lib/clarity-launch-engine";
import type { Book } from "@/lib/types";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export async function POST(request: Request) {
  const limited = rateLimited(request, "cle", 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 2_000_000);
  if (parsed instanceof NextResponse) return parsed;
  if (!isRecord(parsed) || !isNonEmptyString(parsed.title) || !isNonEmptyString(parsed.idea) || (parsed.chapters !== undefined && !Array.isArray(parsed.chapters))) {
    return NextResponse.json({ error: "Book title and idea are required, in the shape the studio sends." }, { status: 400 });
  }
  const book = parsed as unknown as Book;

  return NextResponse.json({ result: generateClarityLaunchPlan(book) });
}

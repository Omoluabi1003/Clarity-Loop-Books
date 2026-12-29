import { NextResponse } from "next/server";
import { generateClarityLaunchPlan } from "@/lib/clarity-launch-engine";
import type { Book } from "@/lib/types";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";

export async function POST(request: Request) {
  const limited = rateLimited(request, "cle", 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<Book>(request, 2_000_000);
  if (parsed instanceof NextResponse) return parsed;
  const book = parsed;

  if (!book?.title?.trim() || !book?.idea?.trim()) {
    return NextResponse.json({ error: "Book title and idea are required." }, { status: 400 });
  }

  return NextResponse.json({ result: generateClarityLaunchPlan(book) });
}

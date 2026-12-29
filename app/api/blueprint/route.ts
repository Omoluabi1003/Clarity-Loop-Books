import { NextResponse } from "next/server";
import { buildBlueprint, buildBlueprintPrompt, validateBlueprintGenreAlignment } from "@/lib/ai";
import { buildBrainBlueprint, type BrainSource } from "@/lib/brain";
import { buildBookDna } from "@/lib/book-dna";
import { generateBookIdentityReport } from "@/lib/creative-intent-diagnostic";
import { calculateBookBudget } from "@/lib/book-budget";
import type { BookForm } from "@/lib/types";
import { isPaidTier, sessionFromRequest } from "@/lib/code-auth";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { detectCopyrightRewriteRequest, REWRITE_REFUSAL_MESSAGE } from "@/lib/originality";
import { isNonEmptyString, isNumberInRange, isOptionalString, isRecord } from "@/lib/validate";

export async function POST(request: Request) {
  const limited = rateLimited(request, "blueprint", isPaidTier(sessionFromRequest(request)?.tier) ? 120 : 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 256_000);
  if (parsed instanceof NextResponse) return parsed;
  if (!isRecord(parsed)) {
    return NextResponse.json({ error: "Book details are required." }, { status: 400 });
  }
  const form = parsed as unknown as BookForm;
  if (!isNonEmptyString(form.title) || !isNonEmptyString(form.authorName) || !isNonEmptyString(form.idea) || !isNonEmptyString(form.targetAudience)) {
    return NextResponse.json({ error: "Please add a title, author name, book idea, and audience first." }, { status: 400 });
  }
  if ((form.chapterCount !== undefined && !isNumberInRange(form.chapterCount, 1, 200)) || (form.targetPageCount !== undefined && !isNumberInRange(form.targetPageCount, 1, 5000)) || !isOptionalString(form.subtitle) || !isOptionalString(form.genre) || !isOptionalString(form.tone) || !isOptionalString(form.writingStyle) || !isOptionalString(form.language)) {
    return NextResponse.json({ error: "Some book details are in the wrong shape. Check the numbers and text fields and try again." }, { status: 400 });
  }
  const rewrite = detectCopyrightRewriteRequest([form.idea, form.title]);
  if (rewrite.refused) {
    return NextResponse.json({ error: REWRITE_REFUSAL_MESSAGE, code: "originality_refusal" }, { status: 422 });
  }
  const budget = calculateBookBudget(form);
  const bookDna = buildBookDna(form, form.confirmedCreativeIntent);
  // Brain first: when GEMINI_API_KEY is set and the brain returns a valid
  // structured blueprint, use it. Any failure falls back to the
  // deterministic studio blueprint, and the source field says which ran.
  const brain = await buildBrainBlueprint(form, bookDna);
  const chapters = brain?.chapters ?? buildBlueprint(form, bookDna);
  const source: BrainSource = brain ? "gemini" : "studio-sample";
  const alignment = validateBlueprintGenreAlignment(chapters, bookDna);
  const creativeIntentReport = generateBookIdentityReport(form, bookDna);
  return NextResponse.json({ chapters, budget, bookDna, creativeIntentReport, genreAlignmentScore: alignment.score, genreWarnings: alignment.warnings, generationPrompt: buildBlueprintPrompt(form, bookDna), source, ...(brain ? { model: brain.model } : {}) });
}

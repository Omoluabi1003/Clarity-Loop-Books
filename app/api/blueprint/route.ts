import { NextResponse } from "next/server";
import { buildBlueprint, buildBlueprintPrompt, validateBlueprintGenreAlignment } from "@/lib/ai";
import { buildBrainBlueprint, type BrainSource } from "@/lib/brain";
import { buildBookDna } from "@/lib/book-dna";
import { generateBookIdentityReport } from "@/lib/creative-intent-diagnostic";
import { calculateBookBudget } from "@/lib/book-budget";
import type { BookForm } from "@/lib/types";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";

export async function POST(request: Request) {
  const limited = rateLimited(request, "blueprint", 30);
  if (limited) return limited;
  const parsed = await readJsonCapped<BookForm>(request, 256_000);
  if (parsed instanceof NextResponse) return parsed;
  const form = parsed;
  if (!form.title?.trim() || !form.authorName?.trim() || !form.idea?.trim() || !form.targetAudience?.trim()) {
    return NextResponse.json({ error: "Please add a title, author name, book idea, and audience first." }, { status: 400 });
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

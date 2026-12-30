import { NextResponse } from "next/server";
import { generateCoverArt } from "@/lib/cover-art";
import { buildCoverArtPrompt } from "@/lib/cover-prompt";
import { getCoverStyle } from "@/lib/cover-styles";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isOptionalString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// Cover art generation. The author picks a style from the gallery and
// describes their scene in one sentence; this route builds the prompt
// with the studio's cover discipline (one subject, photograph feel, no
// text in the image) and asks the cover art service: the free Cloudflare
// Workers AI picture pool first when it is set up, then the Gemini image
// models on the same key the writing brain uses. When no image service
// can answer, the
// route says so plainly with a 503 and the studio offers the upload
// path instead. It never invents artwork.
export async function POST(request: Request) {
  const limited = rateLimited(request, "cover-art", 10);
  if (limited) return limited;
  const parsed = await readJsonCapped<unknown>(request, 64_000);
  if (parsed instanceof NextResponse) return parsed;
  if (!isRecord(parsed) || !isNonEmptyString(parsed.styleId) || !isOptionalString(parsed.scene)) {
    return NextResponse.json({ error: "Pick a cover style first, then describe your scene in one sentence." }, { status: 400 });
  }
  const style = getCoverStyle(parsed.styleId);
  if (!style) {
    return NextResponse.json({ error: "That cover style is not in the gallery. Pick one of the styles shown and try again." }, { status: 400 });
  }
  const scene = typeof parsed.scene === "string" ? parsed.scene.slice(0, 300) : "";
  const prompt = buildCoverArtPrompt(style, scene);
  const result = await generateCoverArt(prompt);
  if (!result) {
    return NextResponse.json(
      {
        error: "Cover art generation is not available yet. The free daily picture pool may be used up for today, or picture making is not set up on this studio yet. Your book is safe: you can pick one of the gallery pictures above, or upload your own artwork below, and the studio will still set your title and name on it.",
        code: "cover_art_unavailable",
      },
      { status: 503 },
    );
  }
  return NextResponse.json({ candidates: result.images, model: result.model, source: "gemini" });
}

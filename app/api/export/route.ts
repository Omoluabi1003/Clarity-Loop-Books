import { NextResponse } from "next/server";
import { getPublishingReadiness } from "@/lib/book-budget";
import { MIME, renderDocx, renderPdf, safeFilename } from "@/lib/export-renderers";
import { analyzeBookOriginality } from "@/lib/originality";
import type { Book } from "@/lib/types";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { isNonEmptyString, isRecord } from "@/lib/validate";

export const runtime = "nodejs";

interface ExportRequest { book: Book; format: "pdf" | "docx"; draft?: boolean }

function validExportRequest(body: unknown): body is ExportRequest {
  if (!isRecord(body) || !isRecord(body.book)) return false;
  if (!isNonEmptyString(body.book.id) || !isNonEmptyString(body.book.title)) return false;
  if (!Array.isArray(body.book.chapters)) return false;
  if (body.format !== "pdf" && body.format !== "docx") return false;
  if (body.draft !== undefined && typeof body.draft !== "boolean") return false;
  return true;
}

export async function POST(request: Request) {
  const limited = rateLimited(request, "export", 10);
  if (limited) return limited;
  try {
    // The cap is larger than the other routes because the book payload
    // now carries the author's cover image inside it (a composed Cover
    // Studio cover is a full ebook-resolution picture). The rate limit
    // above still bounds how often anyone can ask.
    const parsed = await readJsonCapped<unknown>(request, 6_000_000);
    if (parsed instanceof NextResponse) return parsed;
    if (!validExportRequest(parsed)) return NextResponse.json({ error: "A valid book and export format are required." }, { status: 400 });
    const { book, format, draft } = parsed;
    // Publish-ready exports are gated twice: the publishing readiness
    // checks and the originality shield. A draft export is always
    // available and is stamped as a draft on its cover page, so an
    // author can share work in progress without the file ever passing
    // itself off as the finished book.
    if (!draft) {
      const originality = analyzeBookOriginality(book);
      if (!originality.clean) {
        return NextResponse.json({ error: `Publish-ready export is paused: the originality report flags chapter ${originality.flaggedChapterNumbers.join(", ")}. Fix the flagged passages, or export a stamped draft instead.`, originality }, { status: 409 });
      }
      const readiness = getPublishingReadiness(book);
      if (readiness.exportReadinessStatus === "blocked") return NextResponse.json({ error: "Export blocked until manuscript readiness issues are resolved.", readiness }, { status: 409 });
    }
    const file = format === "pdf" ? await renderPdf(book, { draft }) : await renderDocx(book, { draft });
    return new NextResponse(new Uint8Array(file), { headers: { "Content-Type": MIME[format], "Content-Disposition": `attachment; filename="${safeFilename(book.title, format)}"`, "Content-Length": String(file.length), "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Export failed", error);
    return NextResponse.json({ error: "The export could not be generated. Your project is safe; please retry." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { processSalesUpload } from "@/lib/market-intelligence";
import { rateLimited } from "@/lib/request-guard";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = rateLimited(request, "upload-sales", 10);
  if (limited) return limited;
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Upload a csv or xlsx file in the file field." }, { status: 400 });
    if (file.size > 5_000_000) return NextResponse.json({ error: "Upload exceeds the 5MB limit." }, { status: 413 });
    return NextResponse.json(await processSalesUpload(file));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Sales upload failed." }, { status: 400 });
  }
}

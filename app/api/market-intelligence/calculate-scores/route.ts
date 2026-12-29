import { NextResponse } from "next/server";
import { buildLeaderboardScores, sampleSalesRows } from "@/lib/market-intelligence";
import type { LeaderboardFilters, SalesReportRow } from "@/lib/types";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";

export async function POST(request: Request) {
  const limited = rateLimited(request, "calculate-scores", 60);
  if (limited) return limited;
  const parsed = await readJsonCapped<{ rows?: SalesReportRow[]; filters?: Partial<LeaderboardFilters> }>(request, 1_000_000);
  if (parsed instanceof NextResponse) return parsed;
  const body = parsed;
  return NextResponse.json({ scores: buildLeaderboardScores(body.rows?.length ? body.rows : sampleSalesRows, body.filters ?? {}) });
}

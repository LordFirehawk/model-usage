import { NextResponse } from "next/server";
import { z } from "zod";
import { getHistory, getZenFreeModelHistory } from "@/lib/db/repository";
import { ProviderIdSchema } from "@/lib/types";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  provider: ProviderIdSchema.or(z.literal("all")).default("all"),
  range: z.enum(["24h", "7d", "30d"]).default("7d"),
});

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const parsed = QuerySchema.safeParse({
    provider: url.searchParams.get("provider") ?? "all",
    range: url.searchParams.get("range") ?? "7d",
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query" }, { status: 400 });
  }

  const now = Date.now();
  const ms =
    parsed.data.range === "24h"
      ? 24 * 60 * 60_000
      : parsed.data.range === "7d"
        ? 7 * 24 * 60 * 60_000
        : 30 * 24 * 60 * 60_000;
  const sinceIso = new Date(now - ms).toISOString();
  const rows = getHistory(parsed.data.provider, sinceIso);
  const zenFreeModels = getZenFreeModelHistory(sinceIso);
  return NextResponse.json({
    range: parsed.data.range,
    sinceIso,
    rows,
    zenFreeModels,
  });
}

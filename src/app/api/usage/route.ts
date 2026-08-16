import { NextResponse } from "next/server";
import { getAllLatestUsage } from "@/lib/db/repository";
import { buildDashboardPayload, refreshAllProviders } from "@/lib/providers";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const live = url.searchParams.get("live") === "1";

  if (live) {
    const usages = await refreshAllProviders({ force: true });
    return NextResponse.json(buildDashboardPayload(usages));
  }

  // Cached snapshot only — live refresh is a separate parallel request per provider.
  return NextResponse.json(buildDashboardPayload(getAllLatestUsage()));
}

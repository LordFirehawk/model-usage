import { NextResponse } from "next/server";
import { detectAllProviders } from "@/lib/providers";
import { getAllLatestUsage, listProviders } from "@/lib/db/repository";
import { getDbPath } from "@/lib/db/client";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const [detection, usages, providers] = await Promise.all([
    detectAllProviders(),
    Promise.resolve(getAllLatestUsage()),
    Promise.resolve(listProviders()),
  ]);

  return NextResponse.json({
    dbPath: getDbPath(),
    detection,
    providers,
    usages,
    // Raw responses intentionally omitted when they may contain credentials.
    notes: [
      "Codex uses app-server account/rateLimits/read",
      "Claude uses status-line ingest only",
      "Antigravity uses CLI Keychain OAuth retrieveUserQuotaSummary; email/name are never stored in snapshots",
      "Cursor uses live DashboardService Spending when signed in (manual fallback)",
      "Qwen estimates credits from local Qwen Code logs",
      "Muse uses local CLI `muse usage --json` allowance",
    ],
  });
}

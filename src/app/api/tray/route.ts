import { NextResponse } from "next/server";
import { getAllLatestUsage } from "@/lib/db/repository";
import { buildDashboardPayload, refreshAllProviders } from "@/lib/providers";
import { buildTrayPayload } from "@/lib/tray/payload";
import {
  readTrayPreferences,
  resolveTrayProvider,
  writeTrayPreferences,
} from "@/lib/tray/preferences";
import { TrayPreferencesSchema } from "@/lib/tray/types";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const live = url.searchParams.get("live") === "1";
  const usages = live
    ? await refreshAllProviders({
        force: true,
        refreshZen: url.searchParams.get("refreshZen") === "1",
      })
    : getAllLatestUsage();
  const dashboard = buildDashboardPayload(usages);
  const preferences = readTrayPreferences();
  const selectedProvider = resolveTrayProvider(preferences, {
    override: url.searchParams.get("provider"),
  });

  return NextResponse.json({ ...buildTrayPayload(dashboard, selectedProvider), menuBarPins: preferences.menuBarPins });
}

export async function PUT(request: Request): Promise<NextResponse> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON request body." }, { status: 400 });
  }

  const parsed = TrayPreferencesSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid tray preferences.", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const preferences = writeTrayPreferences({ ...readTrayPreferences(), ...parsed.data });
  return NextResponse.json({
    preferences,
    selectedProvider: resolveTrayProvider(preferences),
  });
}

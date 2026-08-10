import { NextResponse } from "next/server";
import { collectCursorTeamSnapshot } from "@/lib/cursor-team/collect";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const force = url.searchParams.get("force") === "1";

  try {
    const snapshot = await collectCursorTeamSnapshot({ force });
    return NextResponse.json(snapshot);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load Cursor team data";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

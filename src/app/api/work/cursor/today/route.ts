import { NextResponse } from "next/server";
import { collectCursorViewerToday } from "@/lib/cursor-team/collect";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const force = new URL(request.url).searchParams.get("force") === "1";
  try {
    const snapshot = await collectCursorViewerToday({ force });
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "private, max-age=30" },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load today's Cursor usage";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { collectCopilotWorkSnapshot } from "@/lib/copilot/collect";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const force = new URL(request.url).searchParams.get("force") === "1";
  try {
    const snapshot = await collectCopilotWorkSnapshot({ force });
    return NextResponse.json(snapshot, {
      headers: {
        "Cache-Control": "private, max-age=60, stale-while-revalidate=300",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load Copilot usage";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

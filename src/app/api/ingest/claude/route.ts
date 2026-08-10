import { NextResponse } from "next/server";
import { claudeProvider } from "@/lib/providers/claude";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const payload: unknown = await request.json();
    const usage = await claudeProvider.ingestRaw(payload);
    return NextResponse.json({ ok: true, usage });
  } catch (error: unknown) {
    console.error("[ingest/claude]", error);
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Ingest failed",
      },
      { status: 400 },
    );
  }
}

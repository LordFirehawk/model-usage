import { NextResponse } from "next/server";
import { antigravityProvider } from "@/lib/providers/antigravity";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const payload: unknown = await request.json();
    const usage = await antigravityProvider.ingestRaw(payload);
    return NextResponse.json({ ok: true, usage });
  } catch (error: unknown) {
    console.error("[ingest/antigravity]", error);
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Ingest failed",
      },
      { status: 400 },
    );
  }
}

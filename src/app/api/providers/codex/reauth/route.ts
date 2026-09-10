import { NextResponse } from "next/server";
import { startCodexReauth } from "@/lib/providers/codex";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  const result = await startCodexReauth();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

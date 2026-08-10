import { NextResponse } from "next/server";
import { startClaudeReauth } from "@/lib/providers/claude";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  const result = await startClaudeReauth();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

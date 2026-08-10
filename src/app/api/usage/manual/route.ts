import { NextResponse } from "next/server";
import { z } from "zod";
import { cursorProvider } from "@/lib/providers/cursor";
import { getManualCursor } from "@/lib/db/repository";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  plan: z.string().optional(),
  resetDate: z.string().min(1),
  cursorModelsUsedPercent: z.number().min(0).max(100),
  otherModelsUsedPercent: z.number().min(0).max(100),
  otherModelsAllowanceUsd: z.number().positive(),
  onDemandUsedUsd: z.number().min(0),
  onDemandLimitUsd: z.number().positive(),
  notes: z.string().optional(),
});

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ manual: getManualCursor() ?? null });
}

export async function POST(request: Request): Promise<NextResponse> {
  const json: unknown = await request.json();
  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Cursor Spending payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const usage = cursorProvider.setManual(parsed.data);
  return NextResponse.json({ ok: true, usage, manual: getManualCursor() });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { collectAllModelStats } from "@/lib/model-stats";
import { ProviderIdSchema } from "@/lib/types";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  force: z.coerce.boolean().optional(),
  provider: ProviderIdSchema.optional(),
});

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const parsed = QuerySchema.safeParse({
    force: url.searchParams.get("force") ?? undefined,
    provider: url.searchParams.get("provider") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query" }, { status: 400 });
  }

  try {
    const providers = await collectAllModelStats({
      force: parsed.data.force,
      providers: parsed.data.provider ? [parsed.data.provider] : undefined,
    });
    return NextResponse.json({
      providers,
      refreshedAt: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Model stats failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

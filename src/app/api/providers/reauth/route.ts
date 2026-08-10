import { NextResponse } from "next/server";
import { z } from "zod";
import { ProviderIdSchema } from "@/lib/types";
import { startProviderReauth } from "@/lib/providers/reauth";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  provider: ProviderIdSchema,
});

export async function POST(request: Request): Promise<NextResponse> {
  const json: unknown = await request.json().catch(() => null);
  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Expected { provider }" },
      { status: 400 },
    );
  }
  const result = await startProviderReauth(parsed.data.provider);
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

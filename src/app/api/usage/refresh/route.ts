import { NextResponse } from "next/server";
import { z } from "zod";
import { getAllLatestUsage } from "@/lib/db/repository";
import { refreshZenFreeModels } from "@/lib/opencode-zen";
import {
  buildDashboardPayload,
  refreshAllProviders,
  refreshProvider,
} from "@/lib/providers";
import { ProviderIdSchema } from "@/lib/types";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  provider: ProviderIdSchema.optional(),
  force: z.boolean().optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  let body: z.infer<typeof BodySchema> = {};
  try {
    const json: unknown = await request.json();
    const parsed = BodySchema.safeParse(json);
    if (parsed.success) {
      body = parsed.data;
    }
  } catch {
    body = {};
  }

  const options = { force: body.force === true };

  if (body.provider) {
    const [usage] = await Promise.all([
      refreshProvider(body.provider, options),
      refreshZenFreeModels(options).catch(() => undefined),
    ]);
    // Always return the full dashboard snapshot so every card stays current.
    const payload = buildDashboardPayload(getAllLatestUsage());
    return NextResponse.json({ usage, ...payload });
  }

  const usages = await refreshAllProviders(options);
  return NextResponse.json(buildDashboardPayload(usages));
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { listProviders, setProviderEnabled } from "@/lib/db/repository";
import { detectAllProviders } from "@/lib/providers";
import { ProviderIdSchema } from "@/lib/types";
import {
  antigravityStatuslineSnippet,
  configureAntigravityStatusline,
} from "@/lib/providers/antigravity";
import {
  claudeStatuslineSnippet,
  configureClaudeStatusline,
} from "@/lib/providers/claude";
import "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const [rows, detection] = await Promise.all([
    Promise.resolve(listProviders()),
    detectAllProviders(),
  ]);

  return NextResponse.json({
    providers: rows,
    detection,
    snippets: {
      claude: claudeStatuslineSnippet(),
      antigravity: antigravityStatuslineSnippet(),
    },
  });
}

const PatchSchema = z.object({
  provider: ProviderIdSchema,
  enabled: z.boolean().optional(),
  configureCollector: z.enum(["claude", "antigravity"]).optional(),
});

export async function PATCH(request: Request): Promise<NextResponse> {
  const json: unknown = await request.json();
  const parsed = PatchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  if (typeof parsed.data.enabled === "boolean") {
    setProviderEnabled(parsed.data.provider, parsed.data.enabled);
  }

  let configureResult:
    | Awaited<ReturnType<typeof configureClaudeStatusline>>
    | undefined;
  if (parsed.data.configureCollector === "claude") {
    configureResult = await configureClaudeStatusline();
  }
  if (parsed.data.configureCollector === "antigravity") {
    configureResult = await configureAntigravityStatusline();
  }

  return NextResponse.json({
    ok: true,
    configureResult,
    providers: listProviders(),
    detection: await detectAllProviders(),
  });
}

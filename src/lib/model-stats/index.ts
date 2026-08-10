import { isoNow, type ProviderModelStats } from "@/lib/model-stats/types";
import { resolveBillingPeriod } from "@/lib/model-stats/billing-period";
import { collectClaudeModelStats } from "@/lib/model-stats/claude";
import { collectCodexModelStats } from "@/lib/model-stats/codex";
import { collectCursorModelStats } from "@/lib/model-stats/cursor";
import type { ProviderId } from "@/lib/types";

function antigravityUnavailable(): ProviderModelStats {
  const period = resolveBillingPeriod("antigravity");
  return {
    provider: "antigravity",
    models: [],
    source: "local history",
    scannedAt: isoNow(),
    available: false,
    periodStart: new Date(period.startMs).toISOString(),
    periodEnd: new Date(period.endMs).toISOString(),
    periodLabel: period.label,
    note: "Antigravity does not expose local per-model token history yet (only live remaining quotas).",
  };
}

export async function collectAllModelStats(options?: {
  force?: boolean;
  providers?: ProviderId[];
}): Promise<ProviderModelStats[]> {
  const wanted = new Set(
    options?.providers ?? (["codex", "claude", "antigravity", "cursor"] as ProviderId[]),
  );

  const tasks: Array<Promise<ProviderModelStats>> = [];
  if (wanted.has("codex")) {
    tasks.push(collectCodexModelStats());
  }
  if (wanted.has("claude")) {
    tasks.push(collectClaudeModelStats());
  }
  if (wanted.has("antigravity")) {
    tasks.push(Promise.resolve(antigravityUnavailable()));
  }
  if (wanted.has("cursor")) {
    tasks.push(collectCursorModelStats({ force: options?.force }));
  }

  const results = await Promise.all(tasks);
  const order: ProviderId[] = ["codex", "claude", "antigravity", "cursor"];
  return order
    .map((id) => results.find((item) => item.provider === id))
    .filter((item): item is ProviderModelStats => Boolean(item));
}

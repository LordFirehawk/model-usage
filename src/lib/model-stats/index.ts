import { isoNow, type ModelStatsProviderId, type ProviderModelStats } from "@/lib/model-stats/types";
import { resolveBillingPeriod } from "@/lib/model-stats/billing-period";
import { collectClaudeModelStats } from "@/lib/model-stats/claude";
import { collectCodexModelStats } from "@/lib/model-stats/codex";
import { collectCursorModelStats } from "@/lib/model-stats/cursor";
import type { ProviderId } from "@/lib/types";

function unavailableStats(
  provider: ModelStatsProviderId,
  note: string,
): ProviderModelStats {
  const period = resolveBillingPeriod(provider);
  return {
    provider,
    models: [],
    source: "local history",
    scannedAt: isoNow(),
    available: false,
    periodStart: new Date(period.startMs).toISOString(),
    periodEnd: new Date(period.endMs).toISOString(),
    periodLabel: period.label,
    note,
  };
}

function antigravityUnavailable(): ProviderModelStats {
  return unavailableStats(
    "antigravity",
    "Antigravity does not expose local per-model token history yet (only live remaining quotas).",
  );
}

async function collectSafely(
  provider: ModelStatsProviderId,
  task: () => Promise<ProviderModelStats>,
): Promise<ProviderModelStats> {
  try {
    return await task();
  } catch (error: unknown) {
    return unavailableStats(
      provider,
      error instanceof Error ? error.message : "Model stats failed.",
    );
  }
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
    tasks.push(collectSafely("codex", () => collectCodexModelStats()));
  }
  if (wanted.has("claude")) {
    tasks.push(collectSafely("claude", () => collectClaudeModelStats()));
  }
  if (wanted.has("antigravity")) {
    tasks.push(Promise.resolve(antigravityUnavailable()));
  }
  if (wanted.has("cursor")) {
    tasks.push(
      collectSafely("cursor", () =>
        collectCursorModelStats({ force: options?.force }),
      ),
    );
  }

  const settled = await Promise.allSettled(tasks);
  const results: ProviderModelStats[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") {
      results.push(result.value);
    }
  }
  const order: ProviderId[] = ["codex", "claude", "antigravity", "cursor"];
  return order
    .map((id) => results.find((item) => item.provider === id))
    .filter((item): item is ProviderModelStats => Boolean(item));
}

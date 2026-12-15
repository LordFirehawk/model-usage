import { z } from "zod";
import type { ProviderId } from "@/lib/types";

export const ModelUsageRowSchema = z.object({
  modelId: z.string(),
  displayName: z.string(),
  calls: z.number().int().nonnegative(),
  inputTokens: z.number().nonnegative(),
  outputTokens: z.number().nonnegative(),
  cacheReadTokens: z.number().nonnegative().optional(),
  cacheCreationTokens: z.number().nonnegative().optional(),
  totalTokens: z.number().nonnegative(),
  /** Cursor-local usage units (not always tokens). */
  usageUnits: z.number().nonnegative().optional(),
  costCents: z.number().nonnegative().optional(),
  estimatedCostCents: z.number().nonnegative().optional(),
  unpriced: z.boolean().optional(),
});

export type ModelUsageRow = z.infer<typeof ModelUsageRowSchema>;

export const ProviderModelStatsSchema = z.object({
  provider: z.enum(["codex", "claude", "antigravity", "cursor"]),
  models: z.array(ModelUsageRowSchema),
  source: z.string(),
  scannedAt: z.string(),
  note: z.string().optional(),
  available: z.boolean(),
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  periodLabel: z.string().optional(),
});

export type ProviderModelStats = z.infer<typeof ProviderModelStatsSchema>;

export type MutableModelAgg = {
  modelId: string;
  displayName: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  usageUnits: number;
  costCents: number;
  estimatedCostCents: number;
  unpriced: boolean;
};

export function emptyAgg(modelId: string, displayName = modelId): MutableModelAgg {
  return {
    modelId,
    displayName,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    usageUnits: 0,
    costCents: 0,
    estimatedCostCents: 0,
    unpriced: false,
  };
}

export function finalizeAggs(
  map: Map<string, MutableModelAgg>,
): ModelUsageRow[] {
  return [...map.values()]
    .map((row): ModelUsageRow => {
      const totalTokens =
        row.inputTokens +
        row.outputTokens +
        row.cacheCreationTokens;
      return {
        modelId: row.modelId,
        displayName: prettyModelName(row.displayName),
        calls: row.calls,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens:
          row.cacheReadTokens > 0 ? row.cacheReadTokens : undefined,
        cacheCreationTokens:
          row.cacheCreationTokens > 0 ? row.cacheCreationTokens : undefined,
        totalTokens,
        usageUnits: row.usageUnits > 0 ? row.usageUnits : undefined,
        costCents: row.costCents > 0 ? row.costCents : undefined,
        estimatedCostCents: !row.unpriced && row.estimatedCostCents > 0 ? row.estimatedCostCents : undefined,
        unpriced: row.unpriced || undefined,
      };
    })
    .filter((row) => {
      // Only models with real activity in the selected period.
      return (
        row.calls > 0 ||
        row.totalTokens > 0 ||
        (row.usageUnits ?? 0) > 0
      );
    })
    .sort((a, b) => {
      if (b.totalTokens !== a.totalTokens) {
        return b.totalTokens - a.totalTokens;
      }
      if ((b.usageUnits ?? 0) !== (a.usageUnits ?? 0)) {
        return (b.usageUnits ?? 0) - (a.usageUnits ?? 0);
      }
      return b.calls - a.calls;
    });
}

export function prettyModelName(id: string): string {
  // Keep canonical model ids readable but stable.
  return id;
}

export function ensureAgg(
  map: Map<string, MutableModelAgg>,
  modelId: string,
): MutableModelAgg {
  const existing = map.get(modelId);
  if (existing) {
    return existing;
  }
  const created = emptyAgg(modelId);
  map.set(modelId, created);
  return created;
}

export function isoNow(): string {
  return new Date().toISOString();
}

export type ModelStatsProviderId = Extract<
  ProviderId,
  "codex" | "claude" | "antigravity" | "cursor"
>;

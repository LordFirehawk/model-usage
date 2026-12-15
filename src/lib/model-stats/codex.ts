import { currentPrices, estimateCost, type PriceCatalog } from "@/lib/model-stats/pricing";
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import {
  isTimestampInPeriod,
  resolveBillingPeriod,
  type BillingPeriod,
} from "@/lib/model-stats/billing-period";
import {
  ensureAgg,
  finalizeAggs,
  isoNow,
  type MutableModelAgg,
  type ProviderModelStats,
} from "@/lib/model-stats/types";

function sessionsRoot(): string {
  return path.join(homedir(), ".codex", "sessions");
}

async function listJsonlFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        out.push(full);
      }
    }
  }
  await walk(root);
  return out;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

type PendingUsage = {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  at?: string | number;
};

function readUsage(
  last: Record<string, unknown>,
  at?: string | number,
): PendingUsage {
  return {
    inputTokens: asNumber(last.input_tokens),
    outputTokens:
      asNumber(last.output_tokens),
    cachedInputTokens: asNumber(last.cached_input_tokens),
    at,
  };
}

function commitPending(
  map: Map<string, MutableModelAgg>,
  model: string | undefined,
  pending: PendingUsage | undefined,
  period: BillingPeriod,
  prices: PriceCatalog,
): void {
  if (!model || !pending) {
    return;
  }
  if (!isTimestampInPeriod(pending.at, period)) {
    return;
  }
  const agg = ensureAgg(map, model);
  agg.calls += 1;
  agg.inputTokens += pending.inputTokens;
  agg.outputTokens += pending.outputTokens;
  agg.cacheReadTokens += pending.cachedInputTokens;
  const estimate = estimateCost(model, {
    input: Math.max(0, pending.inputTokens - pending.cachedInputTokens),
    output: pending.outputTokens, cacheRead: pending.cachedInputTokens, cacheWrite: 0,
  }, prices);
  if (estimate.kind === "estimated") agg.estimatedCostCents += estimate.cents;
  else agg.unpriced = true;
}

/**
 * Aggregate Codex session rollouts for the current weekly billing window.
 */
export async function collectCodexModelStats(): Promise<ProviderModelStats> {
  const period = resolveBillingPeriod("codex");
  const files = await listJsonlFiles(sessionsRoot());
  const map = new Map<string, MutableModelAgg>();
  const prices = currentPrices();

  for (const file of files) {
    let currentModel: string | undefined;
    let pending: PendingUsage | undefined;
    let turnAt: string | number | undefined;
    const stream = createReadStream(file, { encoding: "utf8" });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const row = asRecord(parsed);
      if (!row) {
        continue;
      }

      if (row.type === "turn_context") {
        commitPending(map, currentModel, pending, period, prices);
        pending = undefined;
        turnAt = row.timestamp as string | number | undefined;
        const payload = asRecord(row.payload);
        const model =
          typeof payload?.model === "string"
            ? payload.model
            : asRecord(asRecord(payload?.collaboration_mode)?.settings)?.model;
        currentModel =
          typeof model === "string" && model.length > 0 ? model : undefined;
        continue;
      }

      if (row.type !== "event_msg") {
        continue;
      }
      const payload = asRecord(row.payload);
      if (!payload || payload.type !== "token_count") {
        continue;
      }
      const info = asRecord(payload.info);
      const last = asRecord(info?.last_token_usage);
      if (!last) {
        continue;
      }
      pending = readUsage(
        last,
        (row.timestamp as string | number | undefined) ?? turnAt,
      );
    }
    commitPending(map, currentModel, pending, period, prices);
  }

  const models = finalizeAggs(map);
  return {
    provider: "codex",
    models,
    source: "~/.codex/sessions/**/*.jsonl (turn_context + final token_count)",
    scannedAt: isoNow(),
    available: models.length > 0,
    periodStart: new Date(period.startMs).toISOString(),
    periodEnd: new Date(period.endMs).toISOString(),
    periodLabel: period.label,
    note:
      models.length === 0
        ? `No Codex model usage in billing period (${period.label}).`
        : `Billing period ${period.label} (${period.source}). Unused models hidden.`,
  };
}

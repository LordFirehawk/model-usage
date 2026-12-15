import { currentPrices, estimateCost } from "@/lib/model-stats/pricing";
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import {
  isTimestampInPeriod,
  resolveBillingPeriod,
} from "@/lib/model-stats/billing-period";
import {
  ensureAgg,
  finalizeAggs,
  isoNow,
  type MutableModelAgg,
  type ProviderModelStats,
} from "@/lib/model-stats/types";

function projectsRoot(): string {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude"), "projects");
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
      if (
        entry.isFile() &&
        entry.name.endsWith(".jsonl") &&
        !entry.name.includes("skill-injection")
      ) {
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

/**
 * Aggregate Claude Code assistant messages from local project transcripts.
 * Limited to the current weekly billing/quota window.
 */
export async function collectClaudeModelStats(): Promise<ProviderModelStats> {
  const period = resolveBillingPeriod("claude");
  const root = projectsRoot();
  const files = await listJsonlFiles(root);
  const map = new Map<string, MutableModelAgg>();
  const prices = currentPrices();

  for (const file of files) {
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
      if (!row || row.type !== "assistant") {
        continue;
      }
      if (!isTimestampInPeriod(row.timestamp as string | number | undefined, period)) {
        continue;
      }
      const message = asRecord(row.message);
      if (!message) {
        continue;
      }
      const model =
        typeof message.model === "string"
          ? message.model
          : typeof row.model === "string"
            ? row.model
            : undefined;
      if (!model || model === "<synthetic>") {
        continue;
      }
      const usage = asRecord(message.usage);
      const agg = ensureAgg(map, model);
      agg.calls += 1;
      if (usage) {
        agg.inputTokens += asNumber(usage.input_tokens) + asNumber(usage.cache_read_input_tokens);
        agg.outputTokens += asNumber(usage.output_tokens);
        agg.cacheReadTokens += asNumber(usage.cache_read_input_tokens);
        agg.cacheCreationTokens += asNumber(usage.cache_creation_input_tokens);
        const cacheCreation = asRecord(usage.cache_creation);
        const estimate = estimateCost(model, {
          input: asNumber(usage.input_tokens), output: asNumber(usage.output_tokens),
          cacheRead: asNumber(usage.cache_read_input_tokens), cacheWrite: asNumber(usage.cache_creation_input_tokens),
          cacheWrite1h: asNumber(cacheCreation?.ephemeral_1h_input_tokens),
        }, prices);
        if (estimate.kind === "estimated") agg.estimatedCostCents += estimate.cents;
        else agg.unpriced = true;
      }
    }
  }

  const models = finalizeAggs(map);
  return {
    provider: "claude",
    models,
    source: "~/.claude/projects/**/*.jsonl (assistant message.usage)",
    scannedAt: isoNow(),
    available: models.length > 0,
    periodStart: new Date(period.startMs).toISOString(),
    periodEnd: new Date(period.endMs).toISOString(),
    periodLabel: period.label,
    note:
      models.length === 0
        ? `No Claude model usage in billing period (${period.label}).`
        : `Billing period ${period.label} (${period.source}). Unused models hidden.`,
  };
}

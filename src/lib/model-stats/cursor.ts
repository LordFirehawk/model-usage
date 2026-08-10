import Database from "better-sqlite3";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";
import { resolveCursorCliAuth } from "@/lib/cursor-cli-auth";
import {
  resolveBillingPeriod,
  type BillingPeriod,
} from "@/lib/model-stats/billing-period";
import {
  emptyAgg,
  finalizeAggs,
  isoNow,
  prettyModelName,
  type ModelUsageRow,
  type MutableModelAgg,
  type ProviderModelStats,
} from "@/lib/model-stats/types";

const CACHE_TTL_MS = 30 * 60_000;
const CURSOR_FILTERED_USAGE_URL =
  "https://api2.cursor.sh/aiserver.v1.DashboardService/GetFilteredUsageEvents";
const CURSOR_PERIOD_USAGE_URL =
  "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";
const CURSOR_ME_URL =
  "https://api2.cursor.sh/aiserver.v1.DashboardService/GetMe";
const CACHE_SCOPE = "personal-subscription";

const PERSONAL_PRODUCT_IDS = new Set([
  "pro",
  "pro-legacy",
  "plus",
  "ultra",
  "ultra-legacy",
  "hobby",
  "free",
  "credit-grant",
]);

const PERSONAL_KIND_MARKERS = [
  "INCLUDED_IN_PRO",
  "INCLUDED_IN_ULTRA",
  "INCLUDED_IN_PLUS",
];

type CursorCachePayload = {
  savedAt: string;
  periodLabel: string;
  scope: string;
  stats: ProviderModelStats;
};

type CursorAggregation = {
  modelIntent: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalCents: number;
  calls: number;
};

function cachePath(): string {
  return path.join(process.cwd(), "data", "cursor-model-stats-cache.json");
}


function aiTrackingDbPath(): string {
  return path.join(homedir(), ".cursor", "ai-tracking", "ai-code-tracking.db");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function asFiniteNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function formatShort(ms: number): string {
  const d = new Date(ms);
  const month = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function getAgg(map: Map<string, MutableModelAgg>, modelId: string): MutableModelAgg {
  const existing = map.get(modelId);
  if (existing) {
    return existing;
  }
  const created = emptyAgg(modelId);
  map.set(modelId, created);
  return created;
}

async function readCache(): Promise<CursorCachePayload | undefined> {
  try {
    const raw = await readFile(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as CursorCachePayload;
    if (!parsed?.savedAt || !parsed.stats) {
      return undefined;
    }
    if (parsed.scope !== CACHE_SCOPE) {
      return undefined;
    }
    const age = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(age) || age > CACHE_TTL_MS) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

async function writeCache(
  stats: ProviderModelStats,
  periodLabel: string,
): Promise<void> {
  await mkdir(path.dirname(cachePath()), { recursive: true });
  const payload: CursorCachePayload = {
    savedAt: isoNow(),
    periodLabel,
    scope: CACHE_SCOPE,
    stats,
  };
  await writeFile(cachePath(), `${JSON.stringify(payload)}\n`, "utf8");
}


async function postCursorJson(
  url: string,
  token: string,
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: "https://cursor.com",
        "User-Agent": "AI-Capacity-Local/1.0",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!response.ok) {
      return undefined;
    }
    const json: unknown = await response.json();
    return asRecord(json);
  } catch {
    return undefined;
  }
}

async function resolveCursorUserId(token: string): Promise<number | undefined> {
  const me = await postCursorJson(CURSOR_ME_URL, token);
  const userId = asFiniteNumber(me?.userId);
  return userId > 0 ? userId : undefined;
}

function periodFromCursorApi(
  payload: Record<string, unknown> | undefined,
): BillingPeriod | undefined {
  if (!payload) {
    return undefined;
  }
  const startMs = asFiniteNumber(payload.billingCycleStart);
  const endMs = asFiniteNumber(payload.billingCycleEnd);
  if (startMs <= 0 || endMs <= 0 || endMs <= startMs) {
    return undefined;
  }
  return {
    startMs,
    endMs,
    label: `${formatShort(startMs)} → ${formatShort(endMs)}`,
    source: "Cursor Usage API billing cycle",
  };
}

function hasOwningTeam(event: Record<string, unknown>): boolean {
  const team = event.owningTeam;
  if (team === undefined || team === null) {
    return false;
  }
  if (typeof team === "string") {
    const trimmed = team.trim().toLowerCase();
    return trimmed !== "" && trimmed !== "null" && trimmed !== "0";
  }
  if (typeof team === "number") {
    return team > 0;
  }
  return false;
}

/**
 * Keep only personal-subscription events (Pro/Ultra/etc.).
 * Exclude work-team / Business / enterprise team pool usage.
 */
function isPersonalSubscriptionEvent(event: Record<string, unknown>): boolean {
  const product =
    typeof event.subscriptionProductId === "string"
      ? event.subscriptionProductId.trim().toLowerCase()
      : "";
  const kind = typeof event.kind === "string" ? event.kind.toUpperCase() : "";

  if (
    product === "enterprise-legacy" ||
    product.includes("enterprise") ||
    product.includes("business") ||
    product.includes("team") ||
    kind.includes("INCLUDED_IN_BUSINESS") ||
    kind.includes("INCLUDED_IN_TEAM") ||
    kind.includes("INCLUDED_IN_ENTERPRISE")
  ) {
    return false;
  }

  if (PERSONAL_PRODUCT_IDS.has(product)) {
    return true;
  }
  if (PERSONAL_KIND_MARKERS.some((marker) => kind.includes(marker))) {
    return true;
  }

  // Personal on-demand / legacy rows often have no owning team and no enterprise product.
  if (!hasOwningTeam(event) && product === "") {
    return kind.includes("USAGE_BASED") || kind.includes("FREE_CREDIT");
  }
  if (!hasOwningTeam(event) && !product.includes("enterprise")) {
    return true;
  }
  return false;
}

function aggregationToRow(agg: CursorAggregation): ModelUsageRow {
  const totalTokens =
    agg.inputTokens + agg.outputTokens + agg.cacheWriteTokens;
  return {
    modelId: agg.modelIntent,
    displayName: prettyModelName(agg.modelIntent),
    calls: agg.calls,
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    cacheReadTokens:
      agg.cacheReadTokens > 0 ? agg.cacheReadTokens : undefined,
    cacheCreationTokens:
      agg.cacheWriteTokens > 0 ? agg.cacheWriteTokens : undefined,
    totalTokens,
    costCents: agg.totalCents > 0 ? Math.round(agg.totalCents) : undefined,
  };
}

/**
 * Aggregate personal-subscription usage events for the billing window.
 * Newest events first — stop once pages fall fully before period start.
 */
async function collectPersonalSubscriptionAggregations(
  token: string,
  userId: number,
  period: BillingPeriod,
): Promise<CursorAggregation[]> {
  const byModel = new Map<string, CursorAggregation>();
  const pageSize = 200;
  let page = 1;

  while (page <= 80) {
    const payload = await postCursorJson(CURSOR_FILTERED_USAGE_URL, token, {
      userId,
      page,
      pageSize,
    });
    if (!payload) {
      break;
    }
    const rawEvents = payload.usageEventsDisplay;
    if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
      break;
    }

    let oldestOnPage = Number.POSITIVE_INFINITY;
    for (const item of rawEvents) {
      const event = asRecord(item);
      if (!event) {
        continue;
      }
      const owningUser = asFiniteNumber(event.owningUser);
      if (owningUser > 0 && owningUser !== userId) {
        continue;
      }
      const ts = asFiniteNumber(event.timestamp);
      if (ts > 0 && ts < oldestOnPage) {
        oldestOnPage = ts;
      }
      if (ts > 0 && (ts < period.startMs || ts > period.endMs)) {
        continue;
      }
      if (!isPersonalSubscriptionEvent(event)) {
        continue;
      }

      const model =
        typeof event.model === "string" && event.model.trim().length > 0
          ? event.model.trim()
          : undefined;
      if (!model) {
        continue;
      }
      const usage = asRecord(event.tokenUsage) ?? {};
      const inputTokens = asFiniteNumber(usage.inputTokens);
      const outputTokens = asFiniteNumber(usage.outputTokens);
      const cacheReadTokens = asFiniteNumber(usage.cacheReadTokens);
      const cacheWriteTokens = asFiniteNumber(usage.cacheWriteTokens);
      const totalCents = asFiniteNumber(usage.totalCents);
      const existing = byModel.get(model) ?? {
        modelIntent: model,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalCents: 0,
        calls: 0,
      };
      existing.inputTokens += inputTokens;
      existing.outputTokens += outputTokens;
      existing.cacheReadTokens += cacheReadTokens;
      existing.cacheWriteTokens += cacheWriteTokens;
      existing.totalCents += totalCents;
      existing.calls += 1;
      byModel.set(model, existing);
    }

    const totalCount = asFiniteNumber(payload.totalUsageEventsCount);
    if (page * pageSize >= totalCount && totalCount > 0) {
      break;
    }
    // Events are newest-first; older than period start means we are done.
    if (Number.isFinite(oldestOnPage) && oldestOnPage < period.startMs) {
      break;
    }
    page += 1;
  }

  return [...byModel.values()].filter(
    (row) =>
      row.calls > 0 ||
      row.inputTokens > 0 ||
      row.outputTokens > 0 ||
      row.cacheReadTokens > 0 ||
      row.cacheWriteTokens > 0 ||
      row.totalCents > 0,
  );
}

/**
 * Count distinct Cursor AI request IDs per model in the billing window.
 * Fallback when the Usage API is unavailable.
 */
function collectAiRequestCounts(period: BillingPeriod): Map<string, number> {
  const counts = new Map<string, number>();
  let db: Database.Database | undefined;
  try {
    db = new Database(aiTrackingDbPath(), { readonly: true, fileMustExist: true });
    const rows = db
      .prepare(
        `SELECT model as model,
                COUNT(DISTINCT requestId) as c
         FROM ai_code_hashes
         WHERE model IS NOT NULL AND TRIM(model) != ''
           AND requestId IS NOT NULL AND TRIM(requestId) != ''
           AND source IS NOT NULL AND source != 'human'
           AND createdAt >= ? AND createdAt <= ?
         GROUP BY model`,
      )
      .all(period.startMs, period.endMs) as Array<{ model: string; c: number }>;
    for (const row of rows) {
      const count = Number(row.c) || 0;
      if (count > 0) {
        counts.set(row.model, count);
      }
    }
  } catch {
    // Optional.
  } finally {
    db?.close();
  }
  return counts;
}

function collectComposerUsage(
  period: BillingPeriod,
  stateDbPath: string,
): {
  composerCounts: Map<string, number>;
  usageUnits: Map<string, number>;
  costCents: Map<string, number>;
} {
  const composerCounts = new Map<string, number>();
  const usageUnits = new Map<string, number>();
  const costCents = new Map<string, number>();
  let db: Database.Database | undefined;
  try {
    db = new Database(stateDbPath, { readonly: true, fileMustExist: true });
    const stmt = db.prepare(
      `SELECT value FROM cursorDiskKV WHERE key LIKE 'composerData:%'`,
    );
    for (const row of stmt.iterate() as Iterable<{ value: string | null }>) {
      if (!row.value) {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.value);
      } catch {
        continue;
      }
      const composer = asRecord(parsed);
      if (!composer) {
        continue;
      }

      const updatedRaw = composer.lastUpdatedAt ?? composer.createdAt;
      const updatedMs =
        typeof updatedRaw === "number"
          ? updatedRaw
          : typeof updatedRaw === "string"
            ? Date.parse(updatedRaw)
            : Number.NaN;
      if (
        !Number.isFinite(updatedMs) ||
        updatedMs < period.startMs ||
        updatedMs > period.endMs
      ) {
        continue;
      }

      const modelConfig = asRecord(composer.modelConfig);
      const currentModel =
        typeof modelConfig?.modelName === "string"
          ? modelConfig.modelName
          : undefined;
      if (currentModel) {
        composerCounts.set(
          currentModel,
          (composerCounts.get(currentModel) ?? 0) + 1,
        );
      }

      const usageData = asRecord(composer.usageData);
      if (!usageData) {
        continue;
      }
      for (const [modelId, raw] of Object.entries(usageData)) {
        const entry = asRecord(raw);
        if (!entry) {
          continue;
        }
        const amount =
          typeof entry.amount === "number" && Number.isFinite(entry.amount)
            ? entry.amount
            : 0;
        const cost =
          typeof entry.costInCents === "number" &&
          Number.isFinite(entry.costInCents)
            ? entry.costInCents
            : 0;
        if (amount <= 0 && cost <= 0) {
          continue;
        }
        usageUnits.set(modelId, (usageUnits.get(modelId) ?? 0) + amount);
        costCents.set(modelId, (costCents.get(modelId) ?? 0) + cost);
      }
    }
  } catch {
    // Ignore missing/locked Cursor DB.
  } finally {
    db?.close();
  }
  return { composerCounts, usageUnits, costCents };
}

function collectLocalFallback(
  period: BillingPeriod,
  personalStateDbPath?: string,
): ProviderModelStats {
  const requestCounts = collectAiRequestCounts(period);
  const useRequests = [...requestCounts.values()].some((n) => n > 0);
  const composer = personalStateDbPath
    ? collectComposerUsage(period, personalStateDbPath)
    : {
        composerCounts: new Map<string, number>(),
        usageUnits: new Map<string, number>(),
        costCents: new Map<string, number>(),
      };
  const callCounts = useRequests ? requestCounts : composer.composerCounts;
  const merged = new Map<string, MutableModelAgg>();
  const ids = new Set<string>([
    ...callCounts.keys(),
    ...composer.usageUnits.keys(),
    ...composer.costCents.keys(),
  ]);

  for (const id of ids) {
    const calls = callCounts.get(id) ?? 0;
    const units = composer.usageUnits.get(id) ?? 0;
    const cost = composer.costCents.get(id) ?? 0;
    if (calls <= 0 && units <= 0 && cost <= 0) {
      continue;
    }
    const agg = getAgg(merged, id);
    agg.calls = calls;
    agg.usageUnits = units;
    agg.costCents = cost;
  }

  const models = finalizeAggs(merged);
  return {
    provider: "cursor",
    models,
    source: useRequests
      ? "~/.cursor/ai-tracking (distinct requestId) — API tokens unavailable"
      : "Local Cursor tracking fallback — CLI tokens unavailable",
    scannedAt: isoNow(),
    available: models.length > 0,
    periodStart: new Date(period.startMs).toISOString(),
    periodEnd: new Date(period.endMs).toISOString(),
    periodLabel: period.label,
    note:
      models.length === 0
        ? `No Cursor model usage in billing period (${period.label}).`
        : `Billing period ${period.label}. Could not load Cursor Usage API tokens — showing local request counts only (no In/Out).`,
  };
}

/**
 * Cursor model usage for the current billing cycle.
 * Personal Pro/Ultra subscription only — team/Business pool usage is excluded.
 */
export async function collectCursorModelStats(options?: {
  force?: boolean;
}): Promise<ProviderModelStats> {
  if (!options?.force) {
    const cached = await readCache();
    if (cached) {
      return {
        ...cached.stats,
        note:
          cached.stats.note ??
          `Billing period ${cached.periodLabel}. Served from cache.`,
      };
    }
  }

  const authResult = await resolveCursorCliAuth();
  if (authResult.ok) {
    const token = authResult.auth.accessToken;
    const userId = await resolveCursorUserId(token);
    const periodPayload = await postCursorJson(
      CURSOR_PERIOD_USAGE_URL,
      token,
    );
    const period =
      periodFromCursorApi(periodPayload) ?? resolveBillingPeriod("cursor");

    if (userId) {
      const aggregations = await collectPersonalSubscriptionAggregations(
        token,
        userId,
        period,
      );
      const models = aggregations
        .map(aggregationToRow)
        .sort((a, b) => {
          if (b.totalTokens !== a.totalTokens) {
            return b.totalTokens - a.totalTokens;
          }
          return (b.costCents ?? 0) - (a.costCents ?? 0);
        });
      const stats: ProviderModelStats = {
        provider: "cursor",
        models,
        source:
          "Cursor CLI Usage API GetFilteredUsageEvents (personal personal account)",
        scannedAt: isoNow(),
        available: models.length > 0,
        periodStart: new Date(period.startMs).toISOString(),
        periodEnd: new Date(period.endMs).toISOString(),
        periodLabel: period.label,
        note:
          models.length === 0
            ? `No personal Cursor CLI usage in ${period.label} for ${authResult.auth.email}.`
            : `Billing period ${period.label}. Personal CLI ${authResult.auth.email} only — team/IDE usage excluded.`,
      };
      await writeCache(stats, period.label);
      return stats;
    }
  }

  const period = resolveBillingPeriod("cursor");
  const stats = collectLocalFallback(period, undefined);
  await writeCache(stats, period.label);
  return stats;
}

import { and, desc, eq, gte } from "drizzle-orm";
import { resolveRemainingPercent, resolveUsedPercent } from "@/lib/capacity/score";
import { getDb, getSqlite } from "@/lib/db/client";
import {
  ingestEvents,
  manualCursor,
  providerLatest,
  providers,
  usageSnapshots,
  zenFreeModelLatest,
  zenFreeModelSnapshots,
} from "@/lib/db/schema";
import {
  ZenFreeModelSnapshotSchema,
  type ZenFreeModelSnapshot,
} from "@/lib/opencode-zen/types";
import { isoNow } from "@/lib/process";
import type { ProviderId, ProviderUsage, UsageLimit } from "@/lib/types";
import { ProviderUsageSchema } from "@/lib/types";

const SNAPSHOT_DEDUP_EPSILON = 0.5;

export function listProviders(): Array<typeof providers.$inferSelect> {
  return getDb().select().from(providers).all();
}

export function getProviderRow(id: ProviderId): typeof providers.$inferSelect | undefined {
  return getDb().select().from(providers).where(eq(providers.id, id)).get();
}

export function setProviderEnabled(id: ProviderId, enabled: boolean): void {
  getDb()
    .update(providers)
    .set({ enabled })
    .where(eq(providers.id, id))
    .run();
}

export function updateProviderMeta(
  id: ProviderId,
  patch: Partial<{
    lastSuccessfulUpdate: string | null;
    lastError: string | null;
    executablePath: string | null;
    detectedVersion: string | null;
    adapterMethod: string | null;
    metaJson: string | null;
  }>,
): void {
  getDb().update(providers).set(patch).where(eq(providers.id, id)).run();
}

export function saveLatestUsage(usage: ProviderUsage): void {
  const now = isoNow();
  getDb()
    .insert(providerLatest)
    .values({
      provider: usage.provider,
      payloadJson: JSON.stringify(usage),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: providerLatest.provider,
      set: {
        payloadJson: JSON.stringify(usage),
        updatedAt: now,
      },
    })
    .run();

  if (usage.available && !usage.error) {
    updateProviderMeta(usage.provider, {
      lastSuccessfulUpdate: usage.lastUpdated,
      lastError: null,
      detectedVersion: usage.detectedVersion ?? null,
      adapterMethod: usage.adapterMethod ?? null,
    });
    maybeInsertSnapshots(usage);
  } else if (usage.error) {
    updateProviderMeta(usage.provider, {
      lastError: usage.error,
      detectedVersion: usage.detectedVersion ?? null,
      adapterMethod: usage.adapterMethod ?? null,
    });
  }
}

export function getLatestUsage(provider: ProviderId): ProviderUsage | undefined {
  const row = getDb()
    .select()
    .from(providerLatest)
    .where(eq(providerLatest.provider, provider))
    .get();
  if (!row) {
    return undefined;
  }
  const parsed = ProviderUsageSchema.safeParse(JSON.parse(row.payloadJson));
  return parsed.success ? normalizeLatestUsage(parsed.data) : undefined;
}

export function getAllLatestUsage(): ProviderUsage[] {
  const rows = getDb().select().from(providerLatest).all();
  const results: ProviderUsage[] = [];
  for (const row of rows) {
    const parsed = ProviderUsageSchema.safeParse(JSON.parse(row.payloadJson));
    if (parsed.success) {
      results.push(normalizeLatestUsage(parsed.data));
    }
  }
  return results;
}

function normalizeLatestUsage(usage: ProviderUsage): ProviderUsage {
  if (usage.provider !== "cursor") return usage;

  // Older cached Cursor snapshots can still contain the retired aggregate bar.
  return {
    ...usage,
    limits: usage.limits.filter((limit) => limit.id !== "included-total"),
  };
}

function maybeInsertSnapshots(usage: ProviderUsage): void {
  // Use wall-clock insert time, not provider lastUpdated. Manual providers
  // (Cursor) reuse a stable updatedAt, which would collide with the unique key.
  const recordedAt = isoNow();

  for (const limit of usage.limits) {
    if (!shouldInsertSnapshot(usage.provider, limit)) {
      continue;
    }
    getDb()
      .insert(usageSnapshots)
      .values({
        provider: usage.provider,
        limitId: limit.id,
        limitName: limit.name,
        usedPercent: resolveUsedPercent(limit) ?? limit.usedPercent ?? null,
        remainingPercent:
          resolveRemainingPercent(limit) ?? limit.remainingPercent ?? null,
        usedAmount: limit.usedAmount ?? null,
        remainingAmount: limit.remainingAmount ?? null,
        limitAmount: limit.limitAmount ?? null,
        unit: limit.unit ?? null,
        resetsAt: limit.resetsAt ?? null,
        recordedAt,
        source: usage.source,
      })
      .onConflictDoNothing()
      .run();
  }
}

function shouldInsertSnapshot(provider: ProviderId, limit: UsageLimit): boolean {
  const previous = getDb()
    .select()
    .from(usageSnapshots)
    .where(
      and(
        eq(usageSnapshots.provider, provider),
        eq(usageSnapshots.limitId, limit.id),
      ),
    )
    .orderBy(desc(usageSnapshots.recordedAt))
    .limit(1)
    .get();

  if (!previous) {
    return true;
  }

  const nextUsed = resolveUsedPercent(limit);
  const nextRemaining = resolveRemainingPercent(limit);
  const usedChanged =
    typeof nextUsed === "number" &&
    typeof previous.usedPercent === "number" &&
    Math.abs(nextUsed - previous.usedPercent) >= SNAPSHOT_DEDUP_EPSILON;
  const remainingChanged =
    typeof nextRemaining === "number" &&
    typeof previous.remainingPercent === "number" &&
    Math.abs(nextRemaining - previous.remainingPercent) >= SNAPSHOT_DEDUP_EPSILON;
  const amountChanged =
    (typeof limit.usedAmount === "number" &&
      previous.usedAmount !== null &&
      Math.abs(limit.usedAmount - previous.usedAmount) >= 0.01) ||
    (typeof limit.remainingAmount === "number" &&
      previous.remainingAmount !== null &&
      Math.abs(limit.remainingAmount - previous.remainingAmount) >= 0.01);
  const resetChanged = (limit.resetsAt ?? null) !== (previous.resetsAt ?? null);

  // Also insert if last snapshot is older than 30 minutes even if unchanged
  const ageMs = Date.now() - new Date(previous.recordedAt).getTime();
  const stale = Number.isFinite(ageMs) && ageMs > 30 * 60_000;

  return usedChanged || remainingChanged || amountChanged || resetChanged || stale;
}

export function getHistory(
  provider: ProviderId | "all",
  sinceIso: string,
): Array<typeof usageSnapshots.$inferSelect> {
  if (provider === "all") {
    return getDb()
      .select()
      .from(usageSnapshots)
      .where(gte(usageSnapshots.recordedAt, sinceIso))
      .orderBy(usageSnapshots.recordedAt)
      .all();
  }
  return getDb()
    .select()
    .from(usageSnapshots)
    .where(
      and(
        eq(usageSnapshots.provider, provider),
        gte(usageSnapshots.recordedAt, sinceIso),
      ),
    )
    .orderBy(usageSnapshots.recordedAt)
    .all();
}

export type ManualCursorInput = {
  plan?: string;
  resetDate: string;
  cursorModelsUsedPercent: number;
  otherModelsUsedPercent: number;
  otherModelsAllowanceUsd: number;
  onDemandUsedUsd: number;
  onDemandLimitUsd: number;
  notes?: string;
};

export function saveManualCursor(input: ManualCursorInput): void {
  const updatedAt = isoNow();
  getSqlite()
    .prepare(
      `INSERT INTO manual_cursor (
         id, plan, reset_date,
         cursor_models_used_percent, other_models_used_percent, other_models_allowance_usd,
         on_demand_used_usd, on_demand_limit_usd,
         notes, updated_at
       ) VALUES (
         1, @plan, @resetDate,
         @cursorModelsUsedPercent, @otherModelsUsedPercent, @otherModelsAllowanceUsd,
         @onDemandUsedUsd, @onDemandLimitUsd,
         @notes, @updatedAt
       )
       ON CONFLICT(id) DO UPDATE SET
         plan = excluded.plan,
         reset_date = excluded.reset_date,
         cursor_models_used_percent = excluded.cursor_models_used_percent,
         other_models_used_percent = excluded.other_models_used_percent,
         other_models_allowance_usd = excluded.other_models_allowance_usd,
         on_demand_used_usd = excluded.on_demand_used_usd,
         on_demand_limit_usd = excluded.on_demand_limit_usd,
         notes = excluded.notes,
         updated_at = excluded.updated_at`,
    )
    .run({
      plan: input.plan ?? "Pro",
      resetDate: input.resetDate,
      cursorModelsUsedPercent: input.cursorModelsUsedPercent,
      otherModelsUsedPercent: input.otherModelsUsedPercent,
      otherModelsAllowanceUsd: input.otherModelsAllowanceUsd,
      onDemandUsedUsd: input.onDemandUsedUsd,
      onDemandLimitUsd: input.onDemandLimitUsd,
      notes: input.notes ?? null,
      updatedAt,
    });
}

export function getManualCursor(): typeof manualCursor.$inferSelect | undefined {
  return getDb().select().from(manualCursor).where(eq(manualCursor.id, 1)).get();
}

export function saveIngestEvent(provider: ProviderId, payload: unknown): void {
  getDb()
    .insert(ingestEvents)
    .values({
      provider,
      receivedAt: isoNow(),
      payloadJson: JSON.stringify(payload),
    })
    .run();
}

export function clearIngestEvents(provider: ProviderId): void {
  getDb().delete(ingestEvents).where(eq(ingestEvents.provider, provider)).run();
}

export function getLatestIngest(provider: ProviderId): unknown | undefined {
  return getLatestIngestMeta(provider)?.payload;
}

export function saveZenFreeModelSnapshot(snapshot: ZenFreeModelSnapshot): void {
  const sqlite = getSqlite();
  const payloadJson = JSON.stringify(snapshot);
  const save = sqlite.transaction(() => {
    sqlite
      .prepare(`
        INSERT INTO zen_free_model_snapshots (
          recorded_at, recorded_at_utc, time_zone, available, payload_json
        ) VALUES (?, ?, ?, ?, ?)
      `)
      .run(
        snapshot.recordedAt,
        snapshot.recordedAtUtc,
        snapshot.timeZone,
        snapshot.available ? 1 : 0,
        payloadJson,
      );

    sqlite
      .prepare(`
        INSERT INTO zen_free_model_latest (
          id, payload_json, updated_at, recorded_at_utc
        ) VALUES (1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at,
          recorded_at_utc = excluded.recorded_at_utc
        WHERE excluded.recorded_at_utc >= zen_free_model_latest.recorded_at_utc
      `)
      .run(payloadJson, snapshot.recordedAt, snapshot.recordedAtUtc);
  });
  save.immediate();
}

export function getLatestZenFreeModels(): ZenFreeModelSnapshot | undefined {
  const row = getDb()
    .select()
    .from(zenFreeModelLatest)
    .where(eq(zenFreeModelLatest.id, 1))
    .get();
  if (!row) {
    return undefined;
  }
  return parseZenSnapshot(row.payloadJson);
}

export function getZenFreeModelHistory(sinceIso: string): ZenFreeModelSnapshot[] {
  const rows = getDb()
    .select()
    .from(zenFreeModelSnapshots)
    .where(gte(zenFreeModelSnapshots.recordedAtUtc, sinceIso))
    .orderBy(desc(zenFreeModelSnapshots.recordedAtUtc))
    .all();

  const snapshots: ZenFreeModelSnapshot[] = [];
  for (const row of rows) {
    const snapshot = parseZenSnapshot(row.payloadJson);
    if (snapshot) {
      snapshots.push(snapshot);
    }
  }
  return snapshots;
}

function parseZenSnapshot(payloadJson: string): ZenFreeModelSnapshot | undefined {
  try {
    const parsed = ZenFreeModelSnapshotSchema.safeParse(JSON.parse(payloadJson));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function getLatestIngestMeta(
  provider: ProviderId,
): { payload: unknown; receivedAt: string } | undefined {
  const row = getDb()
    .select()
    .from(ingestEvents)
    .where(eq(ingestEvents.provider, provider))
    .orderBy(desc(ingestEvents.receivedAt))
    .limit(1)
    .get();
  if (!row) {
    return undefined;
  }
  try {
    return {
      payload: JSON.parse(row.payloadJson) as unknown,
      receivedAt: row.receivedAt,
    };
  } catch {
    return undefined;
  }
}

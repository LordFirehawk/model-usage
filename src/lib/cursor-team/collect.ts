import Database from "better-sqlite3";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveCursorAuth } from "@/lib/cursor-auth";
import type {
  CursorTeamDailyMetric,
  CursorTeamMember,
  CursorTeamModelUsage,
  CursorTeamSnapshot,
  CursorTeamUserUsage,
} from "@/lib/cursor-team/types";

const CACHE_TTL_MS = 20 * 60_000;
const CURSOR_API = "https://api2.cursor.sh/aiserver.v1.DashboardService";

function cachePath(): string {
  return path.join(process.cwd(), "data", "cursor-team-cache.json");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function formatShort(ms: number): string {
  const d = new Date(ms);
  const month = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function isoNow(): string {
  return new Date().toISOString();
}

function readCachedTeam(stateDbPath: string): { teamId: number; name: string } | undefined {
  let db: Database.Database | undefined;
  try {
    db = new Database(stateDbPath, { readonly: true, fileMustExist: true });
    const row = db
      .prepare(`SELECT value FROM ItemTable WHERE key = ?`)
      .get("cursorAuth/cachedTeam") as { value: string | null } | undefined;
    if (!row?.value) {
      return undefined;
    }
    const parsed = JSON.parse(row.value) as { teamId?: number; name?: string };
    if (typeof parsed.teamId !== "number") {
      return undefined;
    }
    return {
      teamId: parsed.teamId,
      name: typeof parsed.name === "string" ? parsed.name : "Team",
    };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

async function postDashboard(
  token: string,
  method: string,
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(`${CURSOR_API}/${method}`, {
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

async function readCache(): Promise<CursorTeamSnapshot | undefined> {
  try {
    const raw = await readFile(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as {
      savedAt?: string;
      snapshot?: CursorTeamSnapshot;
    };
    if (!parsed.savedAt || !parsed.snapshot) {
      return undefined;
    }
    const age = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(age) || age > CACHE_TTL_MS) {
      return undefined;
    }
    return parsed.snapshot;
  } catch {
    return undefined;
  }
}

async function writeCache(snapshot: CursorTeamSnapshot): Promise<void> {
  await mkdir(path.dirname(cachePath()), { recursive: true });
  await writeFile(
    cachePath(),
    `${JSON.stringify({ savedAt: isoNow(), snapshot })}\n`,
    "utf8",
  );
}

function parseMembers(payload: Record<string, unknown> | undefined): CursorTeamMember[] {
  const raw = payload?.teamMembers;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: CursorTeamMember[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    if (!row) {
      continue;
    }
    const id = asNumber(row.id);
    if (id <= 0) {
      continue;
    }
    out.push({
      id,
      name: asString(row.name) || `User ${id}`,
      email: asString(row.email),
      role: asString(row.role).replace(/^TEAM_ROLE_/, ""),
      billingTier: asString(row.billingTier).replace(
        /^TEAM_MEMBER_BILLING_TIER_/,
        "",
      ),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function parseModels(
  payload: Record<string, unknown> | undefined,
): CursorTeamModelUsage[] {
  const raw = payload?.aggregations;
  if (!Array.isArray(raw)) {
    return [];
  }
  const byId = new Map<string, CursorTeamModelUsage>();
  for (const item of raw) {
    const row = asRecord(item);
    if (!row) {
      continue;
    }
    const modelId = asString(row.modelIntent).trim();
    if (!modelId) {
      continue;
    }
    const inputTokens = asNumber(row.inputTokens);
    const outputTokens = asNumber(row.outputTokens);
    const cacheReadTokens = asNumber(row.cacheReadTokens);
    const cacheWriteTokens = asNumber(row.cacheWriteTokens);
    const apiCostCents = asNumber(row.totalCents);
    const tier = asNumber(row.tier) || undefined;
    const existing = byId.get(modelId);
    if (existing) {
      existing.inputTokens += inputTokens;
      existing.outputTokens += outputTokens;
      existing.cacheReadTokens += cacheReadTokens;
      existing.cacheWriteTokens += cacheWriteTokens;
      existing.totalTokens += inputTokens + outputTokens + cacheWriteTokens;
      existing.apiCostCents += apiCostCents;
      // Keep a tier only when all merged rows share the same one.
      if (existing.tier !== tier) {
        existing.tier = undefined;
      }
      continue;
    }
    byId.set(modelId, {
      modelId,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      totalTokens: inputTokens + outputTokens + cacheWriteTokens,
      apiCostCents,
      tier,
    });
  }
  return [...byId.values()].sort((a, b) => b.apiCostCents - a.apiCostCents);
}

function parseDailyMetrics(
  payload: Record<string, unknown> | undefined,
): CursorTeamDailyMetric[] {
  const raw = payload?.dailyMetrics;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: CursorTeamDailyMetric[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    if (!row) {
      continue;
    }
    const dateMs = asNumber(row.date);
    const modelsRaw = Array.isArray(row.modelUsage) ? row.modelUsage : [];
    const topModels = modelsRaw
      .map((entry) => {
        const m = asRecord(entry);
        if (!m) {
          return undefined;
        }
        return {
          name: asString(m.name),
          count: asNumber(m.count),
        };
      })
      .filter((m): m is { name: string; count: number } => Boolean(m?.name))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    out.push({
      date: dateMs > 0 ? new Date(dateMs).toISOString() : "",
      activeUsers: asNumber(row.activeUsers),
      linesAdded: asNumber(row.linesAdded),
      linesDeleted: asNumber(row.linesDeleted),
      acceptedLinesAdded: asNumber(row.acceptedLinesAdded),
      agentRequests: asNumber(row.agentRequests),
      totalTabsAccepted: asNumber(row.totalTabsAccepted),
      topModels,
    });
  }
  return out
    .filter((row) => row.date.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

type MutableUserAgg = {
  userId: number;
  events: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  apiCostCents: number;
  onDemandCostCents: number;
  includedCalls: number;
};

async function fetchPagesConcurrently(
  token: string,
  teamId: number,
  startPage: number,
  endPage: number,
  pageSize: number,
  concurrency = 6,
): Promise<Map<number, Record<string, unknown> | undefined>> {
  const results = new Map<number, Record<string, unknown> | undefined>();
  const pages: number[] = [];
  for (let p = startPage; p <= endPage; p++) {
    pages.push(p);
  }

  let index = 0;
  async function worker() {
    while (index < pages.length) {
      const pageNum = pages[index++];
      const res = await postDashboard(token, "GetFilteredUsageEvents", {
        teamId,
        page: pageNum,
        pageSize,
      });
      results.set(pageNum, res);
    }
  }

  const workerCount = Math.min(concurrency, pages.length);
  const workers = Array.from({ length: workerCount }, () => worker());
  await Promise.all(workers);
  return results;
}

function processUsageEvents(
  events: unknown[],
  startMs: number,
  endMs: number,
  users: Map<number, MutableUserAgg>,
): { eventsScanned: number; oldest: number } {
  let eventsScanned = 0;
  let oldest = Number.POSITIVE_INFINITY;

  for (const item of events) {
    const event = asRecord(item);
    if (!event) {
      continue;
    }
    const ts = asNumber(event.timestamp);
    if (ts > 0 && ts < oldest) {
      oldest = ts;
    }
    if (ts > 0 && (ts < startMs || ts > endMs)) {
      continue;
    }
    const userId = asNumber(event.owningUser);
    if (userId <= 0) {
      continue;
    }
    const usage = asRecord(event.tokenUsage) ?? {};
    const kind = typeof event?.kind === "string" ? event.kind.toUpperCase() : "";
    const isUsageBased =
      kind.includes("USAGE_BASED") ||
      kind.includes("ON_DEMAND") ||
      Boolean(event?.isUsageBased) ||
      Boolean(event?.isPaid);
    const isIncluded =
      kind.includes("INCLUDED") ||
      kind.includes("BUSINESS") ||
      kind.includes("PRO") ||
      kind.includes("ULTRA");

    const totalCents = asNumber(usage.totalCents);
    const chargedCents = asNumber(event?.chargedCents);
    const onDemandCents = isUsageBased
      ? chargedCents > 0
        ? chargedCents
        : totalCents
      : 0;

    const existing = users.get(userId) ?? {
      userId,
      events: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      apiCostCents: 0,
      onDemandCostCents: 0,
      includedCalls: 0,
    };
    existing.events += 1;
    existing.inputTokens += asNumber(usage.inputTokens);
    existing.outputTokens += asNumber(usage.outputTokens);
    existing.cacheReadTokens += asNumber(usage.cacheReadTokens);
    existing.cacheWriteTokens += asNumber(usage.cacheWriteTokens);
    existing.apiCostCents += totalCents;
    existing.onDemandCostCents += onDemandCents;
    if (isIncluded) {
      existing.includedCalls += 1;
    }
    users.set(userId, existing);
    eventsScanned += 1;
  }

  return { eventsScanned, oldest };
}

async function collectPerUserUsage(
  token: string,
  teamId: number,
  startMs: number,
  endMs: number,
): Promise<{ users: Map<number, MutableUserAgg>; eventsScanned: number; complete: boolean }> {
  const users = new Map<number, MutableUserAgg>();
  let eventsScanned = 0;
  const pageSize = 200;
  let complete = false;

  const payload1 = await postDashboard(token, "GetFilteredUsageEvents", {
    teamId,
    page: 1,
    pageSize,
  });
  const events1 = payload1?.usageEventsDisplay;
  if (!Array.isArray(events1) || events1.length === 0) {
    return { users, eventsScanned: 0, complete: true };
  }

  const { eventsScanned: scanned1, oldest: oldest1 } = processUsageEvents(
    events1,
    startMs,
    endMs,
    users,
  );
  eventsScanned += scanned1;

  const total = asNumber(payload1?.totalUsageEventsCount);
  if (total > 0 && 1 * pageSize >= total) {
    return { users, eventsScanned, complete: true };
  }
  if (Number.isFinite(oldest1) && oldest1 < startMs) {
    return { users, eventsScanned, complete: true };
  }

  if (total > 0) {
    const totalPages = Math.ceil(total / pageSize);
    const maxPages = Math.min(100, totalPages);
    if (maxPages > 1) {
      const pageResults = await fetchPagesConcurrently(
        token,
        teamId,
        2,
        maxPages,
        pageSize,
        6,
      );

      for (let page = 2; page <= maxPages; page++) {
        const payload = pageResults.get(page);
        const events = payload?.usageEventsDisplay;
        if (!Array.isArray(events) || events.length === 0) {
          complete = true;
          break;
        }

        const { eventsScanned: scanned, oldest } = processUsageEvents(
          events,
          startMs,
          endMs,
          users,
        );
        eventsScanned += scanned;

        const pageTotal = asNumber(payload?.totalUsageEventsCount);
        const effectiveTotal = pageTotal > 0 ? pageTotal : total;
        if (effectiveTotal > 0 && page * pageSize >= effectiveTotal) {
          complete = true;
          break;
        }
        if (Number.isFinite(oldest) && oldest < startMs) {
          complete = true;
          break;
        }
      }
    } else {
      complete = true;
    }
  } else {
    let page = 2;
    while (page <= 100) {
      const payload = await postDashboard(token, "GetFilteredUsageEvents", {
        teamId,
        page,
        pageSize,
      });
      const events = payload?.usageEventsDisplay;
      if (!Array.isArray(events) || events.length === 0) {
        complete = true;
        break;
      }

      const { eventsScanned: scanned, oldest } = processUsageEvents(
        events,
        startMs,
        endMs,
        users,
      );
      eventsScanned += scanned;

      const pageTotal = asNumber(payload?.totalUsageEventsCount);
      if (pageTotal > 0 && page * pageSize >= pageTotal) {
        complete = true;
        break;
      }
      if (Number.isFinite(oldest) && oldest < startMs) {
        complete = true;
        break;
      }
      page += 1;
    }
  }

  return { users, eventsScanned, complete };
}

function parseTeamMemberSpend(
  payload: Record<string, unknown> | undefined,
): Map<number, { autoPercentUsed: number; apiPercentUsed: number; spendCents: number }> {
  const map = new Map<number, { autoPercentUsed: number; apiPercentUsed: number; spendCents: number }>();
  const raw = payload?.teamMemberSpend;
  if (!Array.isArray(raw)) {
    return map;
  }
  for (const item of raw) {
    const row = asRecord(item);
    if (!row) continue;
    const userId = asNumber(row.userId);
    if (userId <= 0) continue;
    map.set(userId, {
      autoPercentUsed: asNumber(row.autoPercentUsed),
      apiPercentUsed: asNumber(row.apiPercentUsed),
      spendCents: asNumber(row.spendCents),
    });
  }
  return map;
}

/**
 * Collect work-team (or current Cursor team) usage snapshot via the logged-in
 * Cursor session. Official Admin API key is optional for a later enhancement.
 */
export async function collectCursorTeamSnapshot(options?: {
  force?: boolean;
}): Promise<CursorTeamSnapshot> {
  if (!options?.force) {
    const cached = await readCache();
    if (cached) {
      return {
        ...cached,
        note: `${cached.note} Served from cache.`,
      };
    }
  }

  const auth = await resolveCursorAuth("work");
  if (!auth) {
    throw new Error(
      "Cursor work session not found. Open Cursor (work-team / work-team-account), then retry.",
    );
  }
  const token = auth.accessToken;

  const cachedTeam = readCachedTeam(auth.stateDbPath);
  // resolveCursorAuth already fetched GetMe to validate the token; reuse that body.
  const me = auth.me ?? (await postDashboard(token, "GetMe", {}));
  const teamId = asNumber(me?.teamId) || cachedTeam?.teamId || 0;
  if (teamId <= 0) {
    throw new Error(
      `No Cursor team linked to ${auth.email ?? "this login"} (${auth.profileDirName}).`,
    );
  }

  const teamName =
    asString(me?.teamName) || cachedTeam?.name || `Team ${teamId}`;

  const [
    periodPayload,
    membersPayload,
    modelsPayload,
    analyticsPayload,
    hardLimitPayload,
    policyPayload,
    teamSpendPayload,
  ] = await Promise.all([
    postDashboard(token, "GetCurrentPeriodUsage", {}),
    postDashboard(token, "GetTeamMembers", { teamId }),
    postDashboard(token, "GetAggregatedUsageEvents", { teamId }),
    postDashboard(token, "GetUserAnalytics", {}),
    postDashboard(token, "GetHardLimit", {}),
    postDashboard(token, "GetUsageLimitPolicyStatus", {}),
    postDashboard(token, "GetTeamSpend", { teamId }),
  ]);

  const startMs = asNumber(periodPayload?.billingCycleStart);
  const endMs = asNumber(periodPayload?.billingCycleEnd);
  if (startMs <= 0 || endMs <= 0) {
    throw new Error("Could not resolve Cursor team billing period.");
  }

  const plan = asRecord(periodPayload?.planUsage) ?? {};
  const spend = asRecord(periodPayload?.spendLimitUsage) ?? {};
  const members = parseMembers(membersPayload);
  const models = parseModels(modelsPayload);
  const daily = parseDailyMetrics(analyticsPayload);
  const analyticsPeriod = asRecord(analyticsPayload?.period);
  const teamSpendMap = parseTeamMemberSpend(teamSpendPayload);

  const perUser = await collectPerUserUsage(token, teamId, startMs, endMs);
  const memberById = new Map(members.map((m) => [m.id, m]));
  const users: CursorTeamUserUsage[] = [...perUser.users.values()]
    .map((row): CursorTeamUserUsage => {
      const member = memberById.get(row.userId);
      const spendInfo = teamSpendMap.get(row.userId);
      const includedLimit = (member?.billingTier || "").includes("2000") ? 2000 : 1000;
      const includedCalls = row.includedCalls;
      const autoPercentUsed = spendInfo?.autoPercentUsed ?? 0;
      const apiPercentUsed = spendInfo?.apiPercentUsed ?? 0;
      const onDemandCostCents = spendInfo?.spendCents || row.onDemandCostCents || 0;

      const includedRemainingPercent = Math.max(
        0,
        Math.round(100 - autoPercentUsed),
      );
      const apiRemainingPercent = Math.max(
        0,
        Math.round(100 - apiPercentUsed),
      );

      return {
        userId: row.userId,
        name: member?.name ?? `User ${row.userId}`,
        email: member?.email ?? "",
        role: member?.role ?? "",
        billingTier: member?.billingTier ?? "",
        events: row.events,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
        cacheWriteTokens: row.cacheWriteTokens,
        apiCostCents: row.apiCostCents,
        onDemandCostCents,
        includedCalls,
        includedLimit,
        autoPercentUsed,
        apiPercentUsed,
        includedRemainingPercent,
        apiRemainingPercent,
      };
    })
    .sort((a, b) => b.apiCostCents - a.apiCostCents);

  // Include members with zero usage so the roster is complete.
  for (const member of members) {
    if (!users.some((u) => u.userId === member.id)) {
      const includedLimit = (member.billingTier || "").includes("2000") ? 2000 : 1000;
      const spendInfo = teamSpendMap.get(member.id);
      const autoPercentUsed = spendInfo?.autoPercentUsed ?? 0;
      const apiPercentUsed = spendInfo?.apiPercentUsed ?? 0;
      const onDemandCostCents = spendInfo?.spendCents || 0;

      users.push({
        userId: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        billingTier: member.billingTier,
        events: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        apiCostCents: 0,
        onDemandCostCents,
        includedCalls: 0,
        includedLimit,
        autoPercentUsed,
        apiPercentUsed,
        includedRemainingPercent: Math.max(0, Math.round(100 - autoPercentUsed)),
        apiRemainingPercent: Math.max(0, Math.round(100 - apiPercentUsed)),
      });
    }
  }

  const totals = {
    eventsScanned: perUser.eventsScanned,
    apiCostCents: models.reduce((sum, row) => sum + row.apiCostCents, 0),
    inputTokens: asNumber(modelsPayload?.totalInputTokens),
    outputTokens: asNumber(modelsPayload?.totalOutputTokens),
    cacheReadTokens: asNumber(modelsPayload?.totalCacheReadTokens),
    cacheWriteTokens: asNumber(modelsPayload?.totalCacheWriteTokens),
  };

  const snapshot: CursorTeamSnapshot = {
    scannedAt: isoNow(),
    teamId,
    teamName,
    viewer: {
      userId: asNumber(me?.userId),
      email: asString(me?.email),
      name: [asString(me?.firstName), asString(me?.lastName)]
        .filter(Boolean)
        .join(" "),
      isTeamAdmin: Boolean(me?.isTeamAdmin),
    },
    period: {
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      label: `${formatShort(startMs)} → ${formatShort(endMs)}`,
    },
    planUsage: {
      totalSpendCents: asNumber(plan.totalSpend),
      includedSpendCents: asNumber(plan.includedSpend),
      bonusSpendCents: asNumber(plan.bonusSpend),
      limitCents: asNumber(plan.limit),
      autoPercentUsed: asNumber(plan.autoPercentUsed),
      apiPercentUsed: asNumber(plan.apiPercentUsed),
      totalPercentUsed: asNumber(plan.totalPercentUsed),
      displayMessage: asString(periodPayload?.displayMessage) || undefined,
    },
    spendLimit: {
      totalSpendCents: asNumber(spend.totalSpend),
      pooledLimitCents: asNumber(spend.pooledLimit),
      pooledUsedCents: asNumber(spend.pooledUsed),
      pooledRemainingCents: asNumber(spend.pooledRemaining),
      individualUsedCents: asNumber(spend.individualUsed),
      limitType: asString(spend.limitType) || asString(policyPayload?.limitType),
    },
    hardLimitUsd:
      asNumber(hardLimitPayload?.hardLimit) > 0
        ? asNumber(hardLimitPayload?.hardLimit)
        : null,
    models,
    users,
    analytics: {
      periodStart:
        asNumber(analyticsPeriod?.startDate) > 0
          ? new Date(asNumber(analyticsPeriod?.startDate)).toISOString()
          : undefined,
      periodEnd:
        asNumber(analyticsPeriod?.endDate) > 0
          ? new Date(asNumber(analyticsPeriod?.endDate)).toISOString()
          : undefined,
      totalApplyLines: asNumber(analyticsPayload?.totalApplyLines),
      teamAverageApplyLines: asNumber(analyticsPayload?.teamAverageApplyLines),
      totalTabsAccepted: asNumber(analyticsPayload?.totalTabsAccepted),
      teamAverageTabsAccepted: asNumber(
        analyticsPayload?.teamAverageTabsAccepted,
      ),
      viewerApplyLinesRank:
        typeof analyticsPayload?.applyLinesRank === "number"
          ? analyticsPayload.applyLinesRank
          : null,
      viewerTabsAcceptedRank:
        typeof analyticsPayload?.tabsAcceptedRank === "number"
          ? analyticsPayload.tabsAcceptedRank
          : null,
      daily,
    },
    totals,
    source:
      "Cursor session → DashboardService (GetTeamMembers, GetCurrentPeriodUsage, GetAggregatedUsageEvents, GetFilteredUsageEvents, GetUserAnalytics)",
    note: `Team ${teamName}. API $ is token list valuation (totalCents÷100), not always cash billed. Official Admin API key can unlock /teams/spend later.`,
    eventsComplete: perUser.complete,
  };

  await writeCache(snapshot);
  return snapshot;
}

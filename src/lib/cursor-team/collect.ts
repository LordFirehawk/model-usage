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
  CursorViewerDailyUsage,
  CursorViewerModelUsage,
  CursorViewerTodaySnapshot,
} from "@/lib/cursor-team/types";

const CACHE_TTL_MS = 20 * 60_000;
// Past the TTL a snapshot is still served (and refreshed in the background) for this long.
const CACHE_STALE_MAX_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const VIEWER_TODAY_CACHE_TTL_MS = 60_000;
const CURSOR_API = "https://api2.cursor.sh/aiserver.v1.DashboardService";

function cachePath(): string {
  return path.join(process.cwd(), "data", "cursor-team-cache.json");
}

function viewerTodayCachePath(): string {
  return path.join(process.cwd(), "data", "cursor-viewer-today-cache.json");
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
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

async function readCache(): Promise<
  { snapshot: CursorTeamSnapshot; ageMs: number } | undefined
> {
  try {
    const raw = await readFile(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as {
      savedAt?: string;
      snapshot?: CursorTeamSnapshot;
    };
    if (!parsed.savedAt || !parsed.snapshot) {
      return undefined;
    }
    const ageMs = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs > CACHE_STALE_MAX_MS) {
      return undefined;
    }
    return { snapshot: parsed.snapshot, ageMs };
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

async function readViewerTodayCache(): Promise<CursorViewerTodaySnapshot | undefined> {
  try {
    const raw = await readFile(viewerTodayCachePath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    const record = asRecord(parsed);
    const snapshot = asRecord(record?.snapshot);
    const savedAt = asString(record?.savedAt);
    if (!snapshot || !savedAt) return undefined;
    const age = Date.now() - new Date(savedAt).getTime();
    if (!Number.isFinite(age) || age > VIEWER_TODAY_CACHE_TTL_MS) return undefined;
    const scannedAt = asString(snapshot.scannedAt);
    const date = asString(snapshot.date);
    const teamName = asString(snapshot.teamName);
    const userId = asNumber(snapshot.userId);
    const events = asNumber(snapshot.events);
    const apiCostCents = asNumber(snapshot.apiCostCents);
    if (!scannedAt || !date || !teamName || userId <= 0) return undefined;
    return { scannedAt, date, teamName, userId, events, apiCostCents };
  } catch {
    return undefined;
  }
}

async function writeViewerTodayCache(snapshot: CursorViewerTodaySnapshot): Promise<void> {
  await mkdir(path.dirname(viewerTodayCachePath()), { recursive: true });
  await writeFile(
    viewerTodayCachePath(),
    `${JSON.stringify({ savedAt: isoNow(), snapshot })}\n`,
    "utf8",
  );
}

export async function collectCursorViewerToday(options?: {
  force?: boolean;
}): Promise<CursorViewerTodaySnapshot> {
  if (!options?.force) {
    const cached = await readViewerTodayCache();
    if (cached) return cached;
  }

  const auth = await resolveCursorAuth("work");
  if (!auth) {
    throw new Error(
      "Cursor work session not found. Open Cursor with the configured work/team account, then retry.",
    );
  }
  const me = auth.me ?? (await postDashboard(auth.accessToken, "GetMe", {}));
  const userId = asNumber(me?.userId);
  const teamId = asNumber(me?.teamId) || readCachedTeam(auth.stateDbPath)?.teamId || 0;
  if (userId <= 0 || teamId <= 0) {
    throw new Error("Could not resolve the signed-in Cursor work member.");
  }

  const now = Date.now();
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const pageSize = 1000;
  let page = 1;
  let events = 0;
  let apiCostCents = 0;

  while (page <= 100) {
    const payload = await postDashboard(auth.accessToken, "GetFilteredUsageEvents", {
      teamId,
      userId,
      startDate: String(dayStart.getTime()),
      endDate: String(now),
      page,
      pageSize,
    });
    if (!payload) throw new Error("Could not load Cursor work usage events.");
    const rows = payload.usageEventsDisplay;
    if (!Array.isArray(rows) || rows.length === 0) break;

    let oldest = Number.POSITIVE_INFINITY;
    for (const item of rows) {
      const event = asRecord(item);
      if (!event) continue;
      const timestamp = asNumber(event.timestamp);
      if (timestamp > 0 && timestamp < oldest) oldest = timestamp;
      if (asNumber(event.owningUser) !== userId) continue;
      if (timestamp < dayStart.getTime() || timestamp > now) continue;
      const usage = asRecord(event.tokenUsage);
      apiCostCents += asNumber(usage?.totalCents);
      events += 1;
    }

    const total = asNumber(payload.totalUsageEventsCount);
    if ((total > 0 && page * pageSize >= total) || oldest < dayStart.getTime()) break;
    page += 1;
  }

  const cachedTeam = readCachedTeam(auth.stateDbPath);
  const snapshot: CursorViewerTodaySnapshot = {
    scannedAt: isoNow(),
    date: dayStart.toISOString().slice(0, 10),
    teamName: asString(me?.teamName) || cachedTeam?.name || `Team ${teamId}`,
    userId,
    events,
    apiCostCents,
  };
  await writeViewerTodayCache(snapshot);
  return snapshot;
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

type MutableViewerDailyUsage = Omit<CursorViewerDailyUsage, "date">;
type MutableViewerModelUsage = Omit<CursorViewerModelUsage, "modelId">;

async function mapConcurrently<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

function processUsageEvents(
  events: unknown[],
  startMs: number,
  endMs: number,
  users: Map<number, MutableUserAgg>,
  viewerUserId: number,
  viewerDaily: Map<string, MutableViewerDailyUsage>,
  viewerModels: Map<string, MutableViewerModelUsage>,
): number {
  let eventsScanned = 0;

  for (const item of events) {
    const event = asRecord(item);
    if (!event) {
      continue;
    }
    const ts = asNumber(event.timestamp);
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

    if (userId === viewerUserId && ts > 0) {
      const day = new Date(ts).toISOString().slice(0, 10);
      const daily = viewerDaily.get(day) ?? {
        events: 0,
        apiCostCents: 0,
        onDemandCostCents: 0,
      };
      daily.events += 1;
      daily.apiCostCents += totalCents;
      daily.onDemandCostCents += onDemandCents;
      viewerDaily.set(day, daily);

      const modelId =
        asString(event.modelIntent).trim() ||
        asString(event.modelName).trim() ||
        asString(event.model).trim() ||
        asString(usage.modelIntent).trim() ||
        "Unknown model";
      const model = viewerModels.get(modelId) ?? {
        events: 0,
        apiCostCents: 0,
      };
      model.events += 1;
      model.apiCostCents += totalCents;
      viewerModels.set(modelId, model);
    }
    eventsScanned += 1;
  }

  return eventsScanned;
}

// Cursor caps pageSize at 1000. Filtering by the billing period server-side means every page we fetch
// is in range, so the page count is known after page 1 and the rest can be fetched in parallel.
const EVENTS_PAGE_SIZE = 1000;
const EVENTS_MAX_PAGES = 100;
const EVENTS_CONCURRENCY = 8;

async function collectPerUserUsage(
  token: string,
  teamId: number,
  startMs: number,
  endMs: number,
  viewerUserId: number,
): Promise<{
  users: Map<number, MutableUserAgg>;
  viewerDaily: Map<string, MutableViewerDailyUsage>;
  viewerModels: Map<string, MutableViewerModelUsage>;
  eventsScanned: number;
  complete: boolean;
}> {
  const users = new Map<number, MutableUserAgg>();
  const viewerDaily = new Map<string, MutableViewerDailyUsage>();
  const viewerModels = new Map<string, MutableViewerModelUsage>();
  const fetchPage = (page: number) =>
    postDashboard(token, "GetFilteredUsageEvents", {
      teamId,
      startDate: String(startMs),
      endDate: String(endMs),
      page,
      pageSize: EVENTS_PAGE_SIZE,
    });

  const first = await fetchPage(1);
  const firstEvents = first?.usageEventsDisplay;
  if (!Array.isArray(firstEvents)) {
    return { users, viewerDaily, viewerModels, eventsScanned: 0, complete: false };
  }

  const total = asNumber(first?.totalUsageEventsCount);
  const totalPages = Math.ceil(total / EVENTS_PAGE_SIZE);
  const pages = Array.from(
    { length: Math.max(0, Math.min(EVENTS_MAX_PAGES, totalPages) - 1) },
    (_, i) => i + 2,
  );
  const rest = await mapConcurrently(pages, EVENTS_CONCURRENCY, fetchPage);

  let eventsScanned = 0;
  let complete = totalPages <= EVENTS_MAX_PAGES;
  for (const payload of [first, ...rest]) {
    const events = payload?.usageEventsDisplay;
    if (!Array.isArray(events)) {
      complete = false;
      continue;
    }
    eventsScanned += processUsageEvents(
      events,
      startMs,
      endMs,
      users,
      viewerUserId,
      viewerDaily,
      viewerModels,
    );
  }

  return { users, viewerDaily, viewerModels, eventsScanned, complete };
}

function viewerDailyUsage(
  startMs: number,
  endMs: number,
  values: Map<string, MutableViewerDailyUsage>,
): CursorViewerDailyUsage[] {
  const rows: CursorViewerDailyUsage[] = [];
  const cursor = new Date(startMs);
  cursor.setUTCHours(0, 0, 0, 0);
  const lastDay = Math.min(endMs, Date.now());
  while (cursor.getTime() <= lastDay) {
    const date = cursor.toISOString().slice(0, 10);
    const value = values.get(date) ?? {
      events: 0,
      apiCostCents: 0,
      onDemandCostCents: 0,
    };
    rows.push({ date, ...value });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return rows;
}

function viewerModelUsage(
  values: Map<string, MutableViewerModelUsage>,
): CursorViewerModelUsage[] {
  return [...values.entries()]
    .map(([modelId, value]) => ({ modelId, ...value }))
    .sort((a, b) => b.events - a.events || b.apiCostCents - a.apiCostCents)
    .slice(0, 10);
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

let inFlightScan: Promise<CursorTeamSnapshot> | undefined;

/** One scan at a time: overlapping callers (popover peek, refresh, background revalidate) share it. */
function scanCursorTeam(): Promise<CursorTeamSnapshot> {
  inFlightScan ??= scanCursorTeamUncached().finally(() => {
    inFlightScan = undefined;
  });
  return inFlightScan;
}

/**
 * Collect the configured Cursor team usage snapshot via the logged-in
 * Cursor session. Official Admin API key is optional for a later enhancement.
 * Without `force`, an expired cache is still returned immediately while a rescan runs behind it.
 */
export async function collectCursorTeamSnapshot(options?: {
  force?: boolean;
}): Promise<CursorTeamSnapshot> {
  if (!options?.force) {
    const cached = await readCache();
    if (cached) {
      const expired = cached.ageMs > CACHE_TTL_MS;
      if (expired) {
        scanCursorTeam().catch(() => undefined);
      }
      return {
        ...cached.snapshot,
        note: `${cached.snapshot.note} Served from cache${expired ? "; refreshing in the background" : ""}.`,
      };
    }
  }
  return scanCursorTeam();
}

async function scanCursorTeamUncached(): Promise<CursorTeamSnapshot> {
  const auth = await resolveCursorAuth("work");
  if (!auth) {
    throw new Error(
      "Cursor work session not found. Open Cursor with the configured work/team account, then retry.",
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

  // Only the event scan depends on the billing period, so start it as soon as the period arrives
  // and let the remaining dashboard calls run alongside it.
  const periodPayload = await postDashboard(token, "GetCurrentPeriodUsage", {});
  const startMs = asNumber(periodPayload?.billingCycleStart);
  const endMs = asNumber(periodPayload?.billingCycleEnd);
  if (startMs <= 0 || endMs <= 0) {
    throw new Error("Could not resolve Cursor team billing period.");
  }

  const viewerUserId = asNumber(me?.userId);
  const [
    [
      membersPayload,
      modelsPayload,
      analyticsPayload,
      hardLimitPayload,
      policyPayload,
      teamSpendPayload,
    ],
    perUser,
  ] = await Promise.all([
    Promise.all([
      postDashboard(token, "GetTeamMembers", { teamId }),
      postDashboard(token, "GetAggregatedUsageEvents", { teamId }),
      postDashboard(token, "GetUserAnalytics", {}),
      postDashboard(token, "GetHardLimit", {}),
      postDashboard(token, "GetUsageLimitPolicyStatus", {}),
      postDashboard(token, "GetTeamSpend", { teamId }),
    ]),
    collectPerUserUsage(token, teamId, startMs, endMs, viewerUserId),
  ]);

  const plan = asRecord(periodPayload?.planUsage) ?? {};
  const spend = asRecord(periodPayload?.spendLimitUsage) ?? {};
  const members = parseMembers(membersPayload);
  const models = parseModels(modelsPayload);
  const daily = parseDailyMetrics(analyticsPayload);
  const analyticsPeriod = asRecord(analyticsPayload?.period);
  const teamSpendMap = parseTeamMemberSpend(teamSpendPayload);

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
      userId: viewerUserId,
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
    viewerAnalytics: {
      daily: viewerDailyUsage(startMs, endMs, perUser.viewerDaily),
      models: viewerModelUsage(perUser.viewerModels),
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

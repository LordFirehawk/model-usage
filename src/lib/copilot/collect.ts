import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathExists, runCommand, which } from "@/lib/process";
import type {
  CopilotCreditSource,
  CopilotDailyCredits,
  CopilotMonthTotal,
  CopilotSkuUsage,
  CopilotWorkSnapshot,
} from "@/lib/copilot/types";

const CACHE_TTL_MS = 10 * 60_000;
// Past the TTL a snapshot is still served (and refreshed in the background) for this long.
const CACHE_STALE_MAX_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const GITHUB_API = "https://api.github.com";
const HISTORY_MONTHS = 3;

function cachePath(): string {
  return path.join(process.cwd(), "data", "copilot-work-cache.json");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function monthLabel(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** AI credits (current billing) and legacy premium requests are both usage SKUs; seats are `user-months`. */
function isSeatUnit(unitType: string): boolean {
  return unitType.toLowerCase().replace(/[^a-z]/g, "") === "usermonths";
}

function isCreditUnit(unitType: string): boolean {
  const unit = unitType.toLowerCase().replace(/[^a-z]/g, "");
  return unit === "aiunits" || unit === "aicredits";
}

export function parseSkuUsage(summary: unknown): CopilotSkuUsage[] {
  return asArray(asRecord(summary)?.usageItems)
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .filter((item) => asString(item.product).toLowerCase() === "copilot")
    .map((item) => ({
      sku: asString(item.sku),
      unitType: asString(item.unitType),
      pricePerUnit: asNumber(item.pricePerUnit),
      grossQuantity: asNumber(item.grossQuantity),
      discountQuantity: asNumber(item.discountQuantity),
      netQuantity: asNumber(item.netQuantity),
      grossAmountUsd: asNumber(item.grossAmount),
      discountAmountUsd: asNumber(item.discountAmount),
      netAmountUsd: asNumber(item.netAmount),
    }));
}

type UsageRow = {
  date: string;
  repository: string;
  quantity: number;
  grossUsd: number;
  netUsd: number;
};

function parseCreditRows(usage: unknown): UsageRow[] {
  return asArray(asRecord(usage)?.usageItems)
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .filter(
      (item) =>
        asString(item.product).toLowerCase() === "copilot" &&
        isCreditUnit(asString(item.unitType)),
    )
    .map((item) => ({
      date: asString(item.date).slice(0, 10),
      repository: asString(item.repositoryName),
      quantity: asNumber(item.quantity),
      grossUsd: asNumber(item.grossAmount),
      netUsd: asNumber(item.netAmount),
    }))
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date));
}

/**
 * Month-end estimate at the current pace. Seats and credit value scale with elapsed time. The included
 * credit pool is a fixed allowance, so once it is used up every extra credit is billed; while it is not,
 * no overage is assumed because GitHub does not report the pool size.
 */
export function projectMonthNet(input: {
  elapsedFraction: number;
  seatsUsd: number;
  otherNetUsd: number;
  creditsUsed: number;
  creditsIncluded: number;
  creditsBilled: number;
  pricePerCreditUsd: number;
}): number {
  const fraction = Math.min(1, Math.max(input.elapsedFraction, 1 / 31));
  const projectedCredits = input.creditsUsed / fraction;
  const projectedBilledCredits =
    input.creditsBilled > 0
      ? Math.max(0, projectedCredits - input.creditsIncluded)
      : 0;
  return (
    input.seatsUsd / fraction +
    input.otherNetUsd / fraction +
    projectedBilledCredits * input.pricePerCreditUsd
  );
}

export type CopilotSnapshotInput = {
  now: Date;
  org: string;
  viewerLogin: string;
  viewerSeat: unknown;
  billing: unknown;
  summary: unknown;
  usage: unknown;
  history: Array<{ year: number; month: number; summary: unknown }>;
};

export function buildCopilotSnapshot(input: CopilotSnapshotInput): CopilotWorkSnapshot {
  const year = input.now.getUTCFullYear();
  const month = input.now.getUTCMonth() + 1;
  const start = Date.UTC(year, month - 1, 1);
  const end = Date.UTC(year, month, 1);
  const daysInMonth = Math.round((end - start) / 86_400_000);
  const elapsedFraction = (input.now.getTime() - start) / (end - start);

  const skus = parseSkuUsage(input.summary);
  const creditSkus = skus.filter((sku) => isCreditUnit(sku.unitType));
  const seatSkus = skus.filter((sku) => isSeatUnit(sku.unitType));
  const sum = (rows: CopilotSkuUsage[], key: keyof CopilotSkuUsage): number =>
    rows.reduce((total, row) => total + asNumber(row[key]), 0);

  const creditsUsed = sum(creditSkus, "grossQuantity");
  const creditsIncluded = sum(creditSkus, "discountQuantity");
  const creditsBilled = sum(creditSkus, "netQuantity");
  const pricePerCreditUsd = creditSkus[0]?.pricePerUnit || 0.01;
  const seatsUsd = sum(seatSkus, "netAmountUsd");
  const creditsBilledUsd = sum(creditSkus, "netAmountUsd");
  const grossUsd = sum(skus, "grossAmountUsd");
  const discountUsd = sum(skus, "discountAmountUsd");
  const netUsd = sum(skus, "netAmountUsd");

  const dailyMap = new Map<string, CopilotDailyCredits>();
  const sourceMap = new Map<string, CopilotCreditSource>();
  for (const row of parseCreditRows(input.usage)) {
    const day = dailyMap.get(row.date) ?? { date: row.date, credits: 0, grossUsd: 0, netUsd: 0 };
    day.credits += row.quantity;
    day.grossUsd += row.grossUsd;
    day.netUsd += row.netUsd;
    dailyMap.set(row.date, day);

    const source = sourceMap.get(row.repository) ?? {
      repository: row.repository,
      credits: 0,
      grossUsd: 0,
    };
    source.credits += row.quantity;
    source.grossUsd += row.grossUsd;
    sourceMap.set(row.repository, source);
  }

  const billing = asRecord(input.billing);
  const breakdown = asRecord(billing?.seat_breakdown);
  const seat = asRecord(input.viewerSeat);

  const history: CopilotMonthTotal[] = input.history.map((entry) => {
    const rows = parseSkuUsage(entry.summary);
    return {
      month: monthKey(entry.year, entry.month),
      label: monthLabel(entry.year, entry.month),
      credits: rows
        .filter((row) => isCreditUnit(row.unitType))
        .reduce((total, row) => total + row.grossQuantity, 0),
      netUsd: rows.reduce((total, row) => total + row.netAmountUsd, 0),
    };
  });

  return {
    scannedAt: input.now.toISOString(),
    org: input.org,
    viewer: {
      login: input.viewerLogin,
      seat: seat
        ? {
            planType: asString(seat.plan_type) || asString(billing?.plan_type),
            assignedAt: asString(seat.created_at),
            lastActivityAt: asString(seat.last_activity_at) || null,
            lastActivityEditor: asString(seat.last_activity_editor) || null,
          }
        : null,
    },
    period: {
      month: monthKey(year, month),
      label: monthLabel(year, month),
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      daysElapsed: Math.min(daysInMonth, input.now.getUTCDate()),
      daysInMonth,
    },
    seats: {
      planType: asString(billing?.plan_type),
      total: asNumber(breakdown?.total),
      activeThisCycle: asNumber(breakdown?.active_this_cycle),
      inactiveThisCycle: asNumber(breakdown?.inactive_this_cycle),
      pendingCancellation: asNumber(breakdown?.pending_cancellation),
    },
    credits: {
      used: creditsUsed,
      included: creditsIncluded,
      billed: creditsBilled,
      pricePerCreditUsd,
    },
    spend: {
      seatsUsd,
      creditsValueUsd: sum(creditSkus, "grossAmountUsd"),
      creditsBilledUsd,
      grossUsd,
      discountUsd,
      netUsd,
      projectedNetUsd: projectMonthNet({
        elapsedFraction,
        seatsUsd,
        otherNetUsd: netUsd - seatsUsd - creditsBilledUsd,
        creditsUsed,
        creditsIncluded,
        creditsBilled,
        pricePerCreditUsd,
      }),
    },
    skus,
    daily: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    sources: [...sourceMap.values()].sort((a, b) => b.credits - a.credits),
    history,
    source: `GitHub billing usage API for ${input.org} (gh login ${input.viewerLogin}).`,
    note:
      "Credits are organisation-wide; GitHub does not report per-member credit usage. " +
      "Usage without a repository is IDE, CLI and chat. The projection assumes the current pace holds.",
  };
}

async function resolveGh(): Promise<string> {
  const found = await which("gh");
  if (found) return found;
  for (const candidate of ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]) {
    if (await pathExists(candidate)) return candidate;
  }
  throw new Error("GitHub CLI (gh) not found. Install it and run `gh auth login`.");
}

async function resolveGithubToken(): Promise<string> {
  const gh = await resolveGh();
  const result = await runCommand(gh, ["auth", "token"], { timeoutMs: 10_000 });
  const token = result.stdout.trim();
  if (result.code !== 0 || !token) {
    throw new Error("GitHub CLI is not signed in. Run `gh auth login`, then retry.");
  }
  return token;
}

class GithubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function githubGet(token: string, pathname: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${GITHUB_API}${pathname}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message = asString(asRecord(json)?.message) || response.statusText;
      throw new GithubError(response.status, `GitHub ${pathname}: ${message}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/** `AI_USAGE_COPILOT_ORG`, else the first org this login administers that pays for Copilot seats. */
async function resolveOrg(token: string): Promise<{ org: string; billing: unknown }> {
  const configured = process.env.AI_USAGE_COPILOT_ORG?.trim();
  if (configured) {
    return { org: configured, billing: await githubGet(token, `/orgs/${configured}/copilot/billing`) };
  }
  const memberships = asArray(
    await githubGet(token, "/user/memberships/orgs?state=active&per_page=100"),
  )
    .map(asRecord)
    .filter((row) => asString(row?.role) === "admin")
    .map((row) => asString(asRecord(row?.organization)?.login))
    .filter(Boolean);
  for (const org of memberships) {
    try {
      const billing = await githubGet(token, `/orgs/${org}/copilot/billing`);
      if (asNumber(asRecord(asRecord(billing)?.seat_breakdown)?.total) > 0) {
        return { org, billing };
      }
    } catch {
      // Not a Copilot org, or no billing access; try the next one.
    }
  }
  throw new Error(
    "No GitHub organisation with Copilot seats found for this gh login. Set AI_USAGE_COPILOT_ORG.",
  );
}

function previousMonths(now: Date, count: number): Array<{ year: number; month: number }> {
  const months: Array<{ year: number; month: number }> = [];
  for (let offset = count; offset >= 1; offset -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    months.push({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 });
  }
  return months;
}

async function scanCopilotUncached(): Promise<CopilotWorkSnapshot> {
  const token = await resolveGithubToken();
  const viewerLogin = asString(asRecord(await githubGet(token, "/user"))?.login);
  const { org, billing } = await resolveOrg(token);
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const billingPath = `/organizations/${org}/settings/billing`;

  const [summary, usage, viewerSeat, history] = await Promise.all([
    githubGet(token, `${billingPath}/usage/summary?year=${year}&month=${month}&product=copilot`),
    githubGet(token, `${billingPath}/usage?year=${year}&month=${month}`),
    githubGet(token, `/orgs/${org}/members/${viewerLogin}/copilot`).catch((error: unknown) => {
      if (error instanceof GithubError && (error.status === 404 || error.status === 422)) {
        return null;
      }
      throw error;
    }),
    Promise.all(
      previousMonths(now, HISTORY_MONTHS - 1).map(async (entry) => ({
        ...entry,
        summary: await githubGet(
          token,
          `${billingPath}/usage/summary?year=${entry.year}&month=${entry.month}&product=copilot`,
        ).catch(() => undefined),
      })),
    ),
  ]);

  const snapshot = buildCopilotSnapshot({
    now,
    org,
    viewerLogin,
    viewerSeat,
    billing,
    summary,
    usage,
    history: [...history, { year, month, summary }],
  });
  await writeCache(snapshot);
  return snapshot;
}

let inflight: Promise<CopilotWorkSnapshot> | undefined;

function scanCopilot(): Promise<CopilotWorkSnapshot> {
  inflight ??= scanCopilotUncached().finally(() => {
    inflight = undefined;
  });
  return inflight;
}

async function readCache(): Promise<{ snapshot: CopilotWorkSnapshot; ageMs: number } | undefined> {
  try {
    const parsed = JSON.parse(await readFile(cachePath(), "utf8")) as {
      savedAt?: string;
      snapshot?: CopilotWorkSnapshot;
    };
    if (!parsed.savedAt || !parsed.snapshot) return undefined;
    const ageMs = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs > CACHE_STALE_MAX_MS) return undefined;
    // A cached snapshot from last month is the wrong billing period.
    if (parsed.snapshot.period.month !== new Date().toISOString().slice(0, 7)) return undefined;
    return { snapshot: parsed.snapshot, ageMs };
  } catch {
    return undefined;
  }
}

async function writeCache(snapshot: CopilotWorkSnapshot): Promise<void> {
  await mkdir(path.dirname(cachePath()), { recursive: true });
  await writeFile(
    cachePath(),
    `${JSON.stringify({ savedAt: new Date().toISOString(), snapshot })}\n`,
    "utf8",
  );
}

/**
 * This month's Copilot credits and spend for the work organisation, through the local `gh` login.
 * Without `force`, an expired cache is still returned immediately while a rescan runs behind it.
 */
export async function collectCopilotWorkSnapshot(options?: {
  force?: boolean;
}): Promise<CopilotWorkSnapshot> {
  if (!options?.force) {
    const cached = await readCache();
    if (cached) {
      const expired = cached.ageMs > CACHE_TTL_MS;
      if (expired) {
        scanCopilot().catch(() => undefined);
      }
      return {
        ...cached.snapshot,
        note: `${cached.snapshot.note} Served from cache${expired ? "; refreshing in the background" : ""}.`,
      };
    }
  }
  return scanCopilot();
}

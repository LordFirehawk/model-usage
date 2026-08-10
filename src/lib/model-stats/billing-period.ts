import { getLatestUsage, getManualCursor } from "@/lib/db/repository";
import type { ProviderId, ProviderUsage } from "@/lib/types";

export type BillingPeriod = {
  startMs: number;
  endMs: number;
  label: string;
  source: string;
};

const WEEK_MS = 7 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

function parseIsoMs(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

function weeklyPeriodFromReset(resetsAtIso: string): BillingPeriod {
  const endMs = Date.parse(resetsAtIso);
  const startMs = endMs - WEEK_MS;
  return {
    startMs,
    endMs,
    label: `${formatShort(startMs)} → ${formatShort(endMs)}`,
    source: "weekly reset window",
  };
}

function formatShort(ms: number): string {
  const d = new Date(ms);
  const month = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function findLimit(
  usage: ProviderUsage | undefined,
  predicate: (limit: ProviderUsage["limits"][number]) => boolean,
): ProviderUsage["limits"][number] | undefined {
  return usage?.limits.find(predicate);
}

/**
 * Resolve the current billing/quota window for model-history filtering.
 * Prefers live provider usage snapshots already stored in SQLite.
 */
export function resolveBillingPeriod(provider: ProviderId): BillingPeriod {
  const now = Date.now();
  const usage = getLatestUsage(provider);

  if (provider === "claude") {
    const week = findLimit(
      usage,
      (limit) => limit.id === "seven_day" || /week/i.test(limit.name),
    );
    if (week?.resetsAt) {
      return {
        ...weeklyPeriodFromReset(week.resetsAt),
        source: "Claude weekly limit",
      };
    }
    return {
      startMs: now - WEEK_MS,
      endMs: now + DAY_MS,
      label: `${formatShort(now - WEEK_MS)} → ${formatShort(now)}`,
      source: "fallback last 7 days",
    };
  }

  if (provider === "codex") {
    const weekly = findLimit(
      usage,
      (limit) =>
        limit.id === "secondary" ||
        /week/i.test(limit.name) ||
        limit.id === "primary",
    );
    // Prefer the longer/weekly window when both exist.
    const weekish =
      findLimit(usage, (limit) => /week/i.test(limit.name)) ??
      findLimit(usage, (limit) => limit.id === "secondary") ??
      weekly;
    if (weekish?.resetsAt) {
      // Codex weekly is 10080 minutes; 5h window is shorter.
      const isWeekly = /week/i.test(weekish.name) || weekish.id === "secondary";
      if (isWeekly) {
        return {
          ...weeklyPeriodFromReset(weekish.resetsAt),
          source: "Codex weekly limit",
        };
      }
      const endMs = Date.parse(weekish.resetsAt);
      const startMs = endMs - 5 * 60 * 60_000;
      return {
        startMs,
        endMs,
        label: `${formatShort(startMs)} → ${formatShort(endMs)}`,
        source: "Codex 5-hour window",
      };
    }
    return {
      startMs: now - WEEK_MS,
      endMs: now + DAY_MS,
      label: `${formatShort(now - WEEK_MS)} → ${formatShort(now)}`,
      source: "fallback last 7 days",
    };
  }

  if (provider === "cursor") {
    const manual = getManualCursor();
    const resetIso =
      usage?.limits[0]?.resetsAt ??
      (manual?.resetDate ? new Date(manual.resetDate).toISOString() : undefined);
    const resetMs = parseIsoMs(resetIso);
    if (resetMs) {
      // Cursor Spending reset date is the end of the monthly cycle.
      const end = new Date(resetMs);
      const start = new Date(resetMs);
      start.setMonth(start.getMonth() - 1);
      return {
        startMs: start.getTime(),
        endMs: end.getTime(),
        label: `${formatShort(start.getTime())} → ${formatShort(end.getTime())}`,
        source: "Cursor Spending reset date",
      };
    }
    // Fallback: calendar month to date.
    const start = new Date(now);
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    return {
      startMs: start.getTime(),
      endMs: now + DAY_MS,
      label: `${formatShort(start.getTime())} → ${formatShort(now)}`,
      source: "fallback calendar month",
    };
  }

  // Antigravity / unknown
  return {
    startMs: now - WEEK_MS,
    endMs: now + DAY_MS,
    label: `${formatShort(now - WEEK_MS)} → ${formatShort(now)}`,
    source: "fallback last 7 days",
  };
}

export function isTimestampInPeriod(
  timestamp: string | number | undefined,
  period: BillingPeriod,
): boolean {
  if (timestamp === undefined || timestamp === null) {
    return false;
  }
  const ms =
    typeof timestamp === "number"
      ? timestamp > 1e12
        ? timestamp
        : timestamp * 1000
      : Date.parse(timestamp);
  if (!Number.isFinite(ms)) {
    return false;
  }
  return ms >= period.startMs && ms <= period.endMs;
}

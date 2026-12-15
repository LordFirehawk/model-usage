import { resolveRemainingPercent } from "@/lib/capacity/score";
import type { UsageLimit } from "@/lib/types";

export type UsageMetric =
  | { kind: "quota"; remaining: number; used: number }
  | { kind: "balance"; amount: number; unit: UsageLimit["unit"] }
  | { kind: "unknown" };

export function usageMetric(limit: UsageLimit): UsageMetric {
  const remaining = resolveRemainingPercent(limit);
  if (remaining !== undefined) return { kind: "quota", remaining, used: 100 - remaining };
  if (limit.remainingAmount !== undefined) return { kind: "balance", amount: limit.remainingAmount, unit: limit.unit };
  return { kind: "unknown" };
}

export type Pace =
  | { kind: "unknown" }
  | { kind: "not-started" }
  | { kind: "exhausted" }
  | { kind: "ahead"; runsOutAt: string }
  | { kind: "on-track"; sparePercent: number };

export function quotaPace(limit: UsageLimit, measuredAt: string): Pace {
  const metric = usageMetric(limit);
  if (metric.kind !== "quota") return { kind: "unknown" };
  if (metric.remaining <= 0) return { kind: "exhausted" };
  const duration = limit.periodDurationMs;
  if (!duration || !limit.resetsAt) return { kind: "unknown" };
  if (metric.used === 0) return { kind: "not-started" };
  const measured = Date.parse(measuredAt);
  const reset = Date.parse(limit.resetsAt);
  const elapsed = duration - (reset - measured);
  // A projection needs a meaningful sample and a window that is still active.
  if (!Number.isFinite(elapsed) || elapsed < Math.max(60_000, duration * 0.05) || elapsed >= duration) return { kind: "unknown" };
  const projected = metric.used * duration / elapsed;
  if (projected >= 100) return { kind: "ahead", runsOutAt: new Date(measured + metric.remaining * elapsed / metric.used).toISOString() };
  return { kind: "on-track", sparePercent: Math.floor(100 - projected) };
}

export function countdown(reset: string, nowMs: number): string | undefined {
  const date = Date.parse(reset);
  if (!Number.isFinite(date)) return undefined;
  const minutes = Math.max(0, Math.ceil((date - nowMs) / 60_000));
  if (!minutes) return "due";
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d ${Math.floor(minutes % 1440 / 60)}h`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

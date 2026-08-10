import type { ProviderUsage, UsageLimit } from "@/lib/types";

/**
 * Capacity score = lowest remaining relevant quota for a provider.
 * This is intentionally a bottleneck heuristic, not a quality comparison.
 *
 * Prefer percentage-based rate/model windows. Absolute credit balances are
 * shown on cards but excluded from ranking unless they are the only signal.
 */
export function capacityScore(usage: ProviderUsage): {
  score: number;
  bottleneck?: UsageLimit;
} {
  if (!usage.available || usage.limits.length === 0) {
    return { score: -1 };
  }

  const percentageLimits = usage.limits.filter((limit) => {
    return (
      typeof limit.remainingPercent === "number" ||
      typeof limit.usedPercent === "number" ||
      limit.unit === "percentage"
    );
  });
  const candidates =
    percentageLimits.length > 0
      ? percentageLimits.filter((limit) => limit.unit !== "credits")
      : usage.limits;
  const effective = candidates.length > 0 ? candidates : usage.limits;

  let bottleneck: UsageLimit | undefined;
  let lowest = Number.POSITIVE_INFINITY;

  for (const limit of effective) {
    const remaining = resolveRemainingPercent(limit);
    if (remaining === undefined) {
      continue;
    }
    if (remaining < lowest) {
      lowest = remaining;
      bottleneck = limit;
    }
  }

  if (!Number.isFinite(lowest)) {
    return { score: -1 };
  }

  return { score: lowest, bottleneck };
}

export function resolveRemainingPercent(limit: UsageLimit): number | undefined {
  if (typeof limit.remainingPercent === "number") {
    return clampPercent(limit.remainingPercent);
  }
  if (typeof limit.usedPercent === "number") {
    return clampPercent(100 - limit.usedPercent);
  }
  if (
    typeof limit.remainingAmount === "number" &&
    typeof limit.limitAmount === "number" &&
    limit.limitAmount > 0
  ) {
    return clampPercent((limit.remainingAmount / limit.limitAmount) * 100);
  }
  if (
    typeof limit.usedAmount === "number" &&
    typeof limit.limitAmount === "number" &&
    limit.limitAmount > 0
  ) {
    return clampPercent(100 - (limit.usedAmount / limit.limitAmount) * 100);
  }
  return undefined;
}

export function resolveUsedPercent(limit: UsageLimit): number | undefined {
  const remaining = resolveRemainingPercent(limit);
  if (remaining === undefined) {
    return undefined;
  }
  return clampPercent(100 - remaining);
}

export function rankProviders(usages: ProviderUsage[]): Array<{
  provider: ProviderUsage["provider"];
  displayName: string;
  score: number;
  bottleneckLimitId?: string;
  bottleneckLimitName?: string;
  available: boolean;
}> {
  return usages
    .map((usage) => {
      const { score, bottleneck } = capacityScore(usage);
      return {
        provider: usage.provider,
        displayName: usage.displayName,
        score,
        bottleneckLimitId: bottleneck?.id,
        bottleneckLimitName: bottleneck?.name,
        available: usage.available && score >= 0,
      };
    })
    .sort((a, b) => {
      if (a.available !== b.available) {
        return a.available ? -1 : 1;
      }
      return b.score - a.score;
    });
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}

export const CAPACITY_TOOLTIP =
  "Capacity compares remaining quota only. It does not compare model intelligence, price, context window, or task suitability.";

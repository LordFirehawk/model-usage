import type { ProviderId, ProviderUsage } from "@/lib/types";

/** Match the dashboard auto-refresh interval; community reports ~5 req/token. */
export const LIVE_REFRESH_TTL_MS = 3 * 60 * 1000;

/** 429 Retry-After is often 0; wait until Claude Code mints a new access token. */
export const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;

const rateLimitedUntil = new Map<ProviderId, number>();

export function isFreshEnough(
  usage: ProviderUsage | undefined,
  nowMs = Date.now(),
): boolean {
  if (usage === undefined || usage.available !== true) {
    return false;
  }
  if (usage.error) return false;
  const updated = Date.parse(usage.lastUpdated);
  if (!Number.isFinite(updated)) {
    return false;
  }
  const age = nowMs - updated;
  return age >= 0 && age < LIVE_REFRESH_TTL_MS;
}

/**
 * Decide whether a provider refresh should run. Rate-limit cooldowns take
 * precedence over force so automated polling cannot hammer a throttled API.
 */
export function shouldRefreshProvider(
  id: ProviderId,
  usage: ProviderUsage | undefined,
  force = false,
  nowMs = Date.now(),
): boolean {
  if (usage !== undefined && isProviderRateLimited(id, nowMs)) {
    return false;
  }
  if (!force && usage?.error && usage.lastAttemptAt) {
    const age = nowMs - Date.parse(usage.lastAttemptAt);
    if (age >= 0 && age < 60_000) return false;
  }
  return force || !isFreshEnough(usage, nowMs);
}

export function parseRetryAfterMs(header: string | null): number | undefined {
  if (header === null || header.length === 0) {
    return undefined;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds)) {
    return seconds > 0 ? seconds * 1000 : undefined;
  }
  const date = Date.parse(header);
  if (!Number.isFinite(date)) {
    return undefined;
  }
  const delta = date - Date.now();
  return delta > 0 ? delta : undefined;
}

export function markProviderRateLimited(
  id: ProviderId,
  retryAfterMs?: number,
  nowMs = Date.now(),
): void {
  const wait =
    retryAfterMs !== undefined && retryAfterMs > 0
      ? retryAfterMs
      : RATE_LIMIT_COOLDOWN_MS;
  rateLimitedUntil.set(id, nowMs + wait);
}

export function isProviderRateLimited(
  id: ProviderId,
  nowMs = Date.now(),
): boolean {
  const until = rateLimitedUntil.get(id);
  return until !== undefined && nowMs < until;
}

export function clearProviderRateLimit(id: ProviderId): void {
  rateLimitedUntil.delete(id);
}

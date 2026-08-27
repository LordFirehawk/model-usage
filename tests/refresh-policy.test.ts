import { describe, expect, it } from "vitest";
import {
  LIVE_REFRESH_TTL_MS,
  RATE_LIMIT_COOLDOWN_MS,
  clearProviderRateLimit,
  isFreshEnough,
  isProviderRateLimited,
  markProviderRateLimited,
  parseRetryAfterMs,
  shouldRefreshProvider,
} from "../src/lib/dashboard/refresh-policy";
import type { ProviderUsage } from "../src/lib/types";

function snapshot(lastUpdated: string, available = true): ProviderUsage {
  return {
    provider: "claude",
    displayName: "Claude Code",
    limits: [],
    available,
    lastUpdated,
    source: "official-api",
  };
}

describe("isFreshEnough", () => {
  const now = Date.parse("2026-08-13T12:00:00.000Z");

  it("skips a live hit when the snapshot is under the TTL", () => {
    expect(
      isFreshEnough(snapshot("2026-08-13T11:58:00.000Z"), now),
    ).toBe(true);
  });

  it("refetches when the snapshot is older than the TTL", () => {
    expect(
      isFreshEnough(snapshot("2026-08-13T11:56:59.000Z"), now),
    ).toBe(false);
  });

  it("refetches unavailable snapshots", () => {
    expect(
      isFreshEnough(snapshot("2026-08-13T11:59:00.000Z", false), now),
    ).toBe(false);
  });
});

describe("parseRetryAfterMs", () => {
  it("treats retry-after 0 as missing so we use the long cooldown", () => {
    expect(parseRetryAfterMs("0")).toBeUndefined();
  });

  it("parses positive seconds", () => {
    expect(parseRetryAfterMs("30")).toBe(30_000);
  });
});

describe("rate-limit cooldown", () => {
  it("blocks retries until the cooldown elapses", () => {
    clearProviderRateLimit("claude");
    const now = Date.parse("2026-08-13T12:00:00.000Z");
    markProviderRateLimited("claude", undefined, now);
    expect(isProviderRateLimited("claude", now + 1_000)).toBe(true);
    expect(
      isProviderRateLimited("claude", now + RATE_LIMIT_COOLDOWN_MS),
    ).toBe(false);
    expect(LIVE_REFRESH_TTL_MS).toBe(3 * 60 * 1000);
    clearProviderRateLimit("claude");
  });

  it("keeps cooldowns in force even for forced tray refreshes", () => {
    clearProviderRateLimit("claude");
    const now = Date.parse("2026-08-13T12:00:00.000Z");
    markProviderRateLimited("claude", undefined, now);
    expect(
      shouldRefreshProvider("claude", snapshot("2026-08-13T11:00:00.000Z"), true, now + 1_000),
    ).toBe(false);
    clearProviderRateLimit("claude");
  });
});

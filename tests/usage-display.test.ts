import { describe, expect, it } from "vitest";
import { countdown, quotaPace, usageMetric } from "@/lib/capacity/pace";
import { settleRefresh } from "@/lib/providers/stamp";
import { MenuBarPinsSchema } from "@/lib/tray/types";
import type { ProviderUsage } from "@/lib/types";

describe("quota interpretation", () => {
  const measuredAt = "2026-10-31T12:00:00Z";
  const window = { id: "primary", name: "Session", resetsAt: "2026-10-31T15:00:00Z", periodDurationMs: 5 * 3_600_000 };
  it("distinguishes a balance from a capped quota", () => {
    expect(usageMetric({ id: "credits", name: "Credits", remainingAmount: 12, unit: "credits" })).toEqual({ kind: "balance", amount: 12, unit: "credits" });
    expect(usageMetric({ id: "empty", name: "Unknown" })).toEqual({ kind: "unknown" });
  });
  it("warns when the current rate would exhaust quota before reset", () => {
    expect(quotaPace({ ...window, usedPercent: 60 }, measuredAt)).toEqual({ kind: "ahead", runsOutAt: "2026-10-31T13:20:00.000Z" });
    expect(quotaPace({ ...window, usedPercent: 20 }, measuredAt)).toEqual({ kind: "on-track", sparePercent: 50 });
  });
  it("does not invent a pace for unknown, expired, or very young windows", () => {
    expect(quotaPace({ ...window, usedPercent: 20, periodDurationMs: undefined }, measuredAt).kind).toBe("unknown");
    expect(quotaPace({ ...window, usedPercent: 20 }, "2026-10-31T10:00:10Z").kind).toBe("unknown");
    expect(quotaPace({ ...window, usedPercent: 20 }, "2026-10-31T16:00:00Z").kind).toBe("unknown");
    expect(quotaPace({ ...window, usedPercent: 0 }, measuredAt).kind).toBe("not-started");
    expect(quotaPace({ ...window, usedPercent: 100 }, measuredAt).kind).toBe("exhausted");
  });
  it("ticks countdowns and marks elapsed reset times as due", () => {
    expect(countdown(window.resetsAt, Date.parse(measuredAt))).toBe("3h 0m");
    expect(countdown(window.resetsAt, Date.parse("2026-10-31T16:00:00Z"))).toBe("due");
  });
});

describe("last successful usage", () => {
  it("preserves successful values and timestamps across repeated failures", () => {
    const previous: ProviderUsage = { provider: "claude", displayName: "Claude", available: true, limits: [{ id: "five_hour", name: "Session", remainingPercent: 60 }], lastUpdated: "2026-10-31T12:00:00Z", source: "official-api" };
    const failure = { ...previous, limits: [], available: false, lastUpdated: "2026-10-31T13:00:00Z", error: "Timed out" };
    const result = settleRefresh(failure, previous, "2026-10-31T13:00:00Z");
    expect(result.lastUpdated).toBe(previous.lastUpdated);
    expect(result.limits).toEqual(previous.limits);
    expect(result.available).toBe(false);
    expect(result.lastAttemptAt).toBe("2026-10-31T13:00:00Z");
    expect(settleRefresh(failure, result).lastUpdated).toBe(previous.lastUpdated);
    expect(settleRefresh(previous, result).error).toBeUndefined();
  });
});

describe("menu bar choices", () => {
  it("allows personal and work Cursor together, but rejects duplicates and more than four", () => {
    expect(MenuBarPinsSchema.safeParse(["personal:cursor", "work:cursor"]).success).toBe(true);
    expect(MenuBarPinsSchema.safeParse(["personal:claude", "personal:claude"]).success).toBe(false);
    expect(MenuBarPinsSchema.safeParse(["personal:claude", "personal:codex", "work:cursor", "personal:qwen", "personal:muse"]).success).toBe(false);
    expect(MenuBarPinsSchema.safeParse([]).success).toBe(false);
  });
});

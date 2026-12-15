import { describe, expect, it } from "vitest";
import {
  normalizeMuseUsage,
  parseMuseUsageJson,
} from "../src/lib/providers/muse";
import { rankProviders } from "../src/lib/capacity/score";
import { AUTH_REAUTH_MESSAGE } from "../src/lib/providers/auth-prompt";

describe("muse provider", () => {
  it("maps allowance windows to Codex-shaped limits", () => {
    const usage = normalizeMuseUsage(
      {
        schemaVersion: 1,
        allowance: {
          tier: "Muse Code High Usage",
          window: { usedPercent: 23, resetsAtMs: 1794308280000 },
          weekly: { usedPercent: 7, resetsAtMs: 1794787200000 },
          asOfMs: 1794290796492,
          source: "mint",
        },
        reason: null,
        hint: null,
      },
      { lastUpdated: "2026-10-31T12:00:00.000Z" },
    );
    expect(usage.available).toBe(true);
    expect(usage.provider).toBe("muse");
    expect(usage.displayName).toBe("Muse");
    expect(usage.plan).toBe("Muse Code High Usage");
    expect(usage.source).toBe("local-cli");
    expect(usage.limits.map((limit) => limit.id)).toEqual(["five_hour", "weekly"]);
    expect(usage.limits[0]).toMatchObject({
      name: "5 hour",
      usedPercent: 23,
      remainingPercent: 77,
      unit: "percentage",
      periodDurationMs: 5 * 3_600_000,
      resetsAt: new Date(1794308280000).toISOString(),
    });
    expect(usage.limits[1]).toMatchObject({
      name: "Weekly",
      usedPercent: 7,
      remainingPercent: 93,
      unit: "percentage",
      periodDurationMs: 7 * 24 * 3_600_000,
      resetsAt: new Date(1794787200000).toISOString(),
    });
    expect(typeof usage.limits[0]?.resetDescription).toBe("string");
  });

  it("parses the JSON string form of muse usage output", () => {
    const parsed = parseMuseUsageJson(
      '{"schemaVersion":1,"allowance":{"tier":"Muse Code High Usage","window":{"usedPercent":31,"resetsAtMs":1794308280000},"weekly":{"usedPercent":10,"resetsAtMs":1794787200000},"asOfMs":1794291024054,"source":"mint"},"reason":null,"hint":null}',
    );
    expect(parsed.success).toBe(true);
  });

  it("reports reauth when allowance is null with a reason", () => {
    const usage = normalizeMuseUsage({
      schemaVersion: 1,
      allowance: null,
      reason: "Not logged in. Run muse login and try again.",
      hint: null,
    });
    expect(usage.available).toBe(false);
    expect(usage.limits).toEqual([]);
    expect(usage.needsReauth).toBe(true);
    expect(usage.error).toBe(AUTH_REAUTH_MESSAGE);
  });

  it("handles malformed output without claiming reauth", () => {
    const fromString = normalizeMuseUsage("not json at all");
    expect(fromString.available).toBe(false);
    expect(fromString.limits).toEqual([]);
    expect(fromString.needsReauth).toBeUndefined();
    expect(fromString.error).toMatch(/unexpected shape/);

    const missingWindow = normalizeMuseUsage({ schemaVersion: 1, allowance: { tier: "x" } });
    expect(missingWindow.available).toBe(false);
    expect(missingWindow.limits).toEqual([]);
    expect(missingWindow.needsReauth).toBeUndefined();
  });

  it("ranks Muse through capacity scoring", () => {
    const usage = normalizeMuseUsage(
      {
        schemaVersion: 1,
        allowance: {
          tier: "Muse Code High Usage",
          window: { usedPercent: 80, resetsAtMs: 1794308280000 },
          weekly: { usedPercent: 10, resetsAtMs: 1794787200000 },
        },
        reason: null,
        hint: null,
      },
      { lastUpdated: "2026-10-31T12:00:00.000Z" },
    );
    const ranking = rankProviders([usage]);
    expect(ranking[0]?.provider).toBe("muse");
    expect(ranking[0]?.available).toBe(true);
    // Bottleneck is the tighter five-hour window.
    expect(ranking[0]?.score).toBe(20);
  });
});

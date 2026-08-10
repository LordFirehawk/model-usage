import { describe, expect, it } from "vitest";
import { capacityScore, rankProviders } from "../src/lib/capacity/score";
import type { ProviderUsage } from "../src/lib/types";

function usage(
  provider: ProviderUsage["provider"],
  limits: ProviderUsage["limits"],
  available = true,
): ProviderUsage {
  return {
    provider,
    displayName: provider,
    limits,
    available,
    lastUpdated: new Date().toISOString(),
    source: "manual",
  };
}

describe("capacityScore", () => {
  it("uses the lowest remaining quota as the bottleneck", () => {
    const result = capacityScore(
      usage("claude", [
        { id: "five", name: "5 hour", remainingPercent: 80 },
        { id: "week", name: "Weekly", remainingPercent: 40 },
      ]),
    );
    expect(result.score).toBe(40);
    expect(result.bottleneck?.id).toBe("week");
  });

  it("derives remaining from usedPercent", () => {
    const result = capacityScore(
      usage("codex", [{ id: "primary", name: "Weekly", usedPercent: 25 }]),
    );
    expect(result.score).toBe(75);
  });

  it("returns -1 when unavailable", () => {
    const result = capacityScore(usage("cursor", [], false));
    expect(result.score).toBe(-1);
  });
});

describe("rankProviders", () => {
  it("ranks higher remaining capacity first", () => {
    const ranking = rankProviders([
      usage("claude", [{ id: "a", name: "A", remainingPercent: 20 }]),
      usage("codex", [{ id: "a", name: "A", remainingPercent: 90 }]),
      usage("antigravity", [{ id: "a", name: "A", remainingPercent: 55 }]),
    ]);
    expect(ranking.map((item) => item.provider)).toEqual([
      "codex",
      "antigravity",
      "claude",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { mergeProviderUsage } from "../src/lib/dashboard/merge-usage";
import type { ProviderUsage } from "../src/lib/types";

function usage(
  provider: ProviderUsage["provider"],
  remainingPercent: number,
): ProviderUsage {
  return {
    provider,
    displayName: provider,
    limits: [{ id: "a", name: "A", remainingPercent }],
    available: true,
    lastUpdated: "2026-08-13T12:00:00.000Z",
    source: "official-api",
  };
}

describe("mergeProviderUsage", () => {
  it("updates one provider without clobbering siblings", () => {
    const first = mergeProviderUsage(null, usage("claude", 40));
    const next = mergeProviderUsage(first, usage("codex", 90));

    expect(next.usages.find((item) => item.provider === "claude")?.limits[0]?.remainingPercent).toBe(40);
    expect(next.usages.find((item) => item.provider === "codex")?.limits[0]?.remainingPercent).toBe(90);
    expect(next.usages.find((item) => item.provider === "antigravity")?.available).toBe(false);
  });
});

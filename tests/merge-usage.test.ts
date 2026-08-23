import { describe, expect, it } from "vitest";
import { mergeProviderUsage } from "../src/lib/dashboard/merge-usage";
import type { ZenFreeModelSnapshot } from "../src/lib/opencode-zen/types";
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

  it("keeps the Zen free-model snapshot when merging one provider", () => {
    const zen: ZenFreeModelSnapshot = {
      recordedAt: "2026-08-23T15:32:00+02:00",
      recordedAtUtc: "2026-08-23T13:32:00.000Z",
      timeZone: "Africa/Johannesburg",
      available: true,
      models: [
        {
          id: "big-pickle",
          displayName: "Big Pickle",
          fromStatus: "unpublished",
          toStatus: "unpublished",
          note: "limited time",
        },
      ],
      sources: {
        docsUrl: "https://opencode.ai/docs/zen/",
        modelsUrl: "https://opencode.ai/zen/v1/models",
      },
    };
    const first = mergeProviderUsage(null, usage("claude", 40), {
      zenFreeModels: zen,
    });
    const next = mergeProviderUsage(first, usage("codex", 90));
    expect(next.zenFreeModels?.recordedAt).toBe("2026-08-23T15:32:00+02:00");
    expect(next.zenFreeModels?.models[0]?.id).toBe("big-pickle");
  });
});

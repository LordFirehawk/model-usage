import { describe, expect, it } from "vitest";
import { estimateCost, type PriceCatalog } from "@/lib/model-stats/pricing";

const catalog: PriceCatalog = {
  example: {
    input_cost_per_token: 0.000002,
    output_cost_per_token: 0.00001,
    cache_read_input_token_cost: 0.0000002,
    cache_creation_input_token_cost: 0.0000025,
    cache_creation_input_token_cost_above_1hr: 0.000004,
    input_cost_per_token_above_200k_tokens: 0.000004,
  },
};

describe("API value estimates", () => {
  it("prices distinct input, output, and cache buckets", () => {
    const cost = estimateCost("example", { input: 1000, output: 100, cacheRead: 2000, cacheWrite: 1000, cacheWrite1h: 500 }, catalog);
    expect(cost.kind).toBe("estimated");
    if (cost.kind === "estimated") expect(cost.cents).toBeCloseTo(0.665);
  });
  it("applies long-context rates to the whole request", () => {
    const cost = estimateCost("example", { input: 200001, output: 0, cacheRead: 0, cacheWrite: 0 }, catalog);
    if (cost.kind !== "estimated") throw new Error("Missing estimate");
    expect(cost.cents).toBeCloseTo(80.0004);
  });
  it("leaves unknown and fast variants unpriced instead of guessing", () => {
    for (const model of ["unknown", "example-fast", "__proto__", "constructor"]) {
      expect(estimateCost(model, { input: 100, output: 0, cacheRead: 0, cacheWrite: 0 }, catalog)).toEqual({ kind: "unpriced" });
    }
  });
  it("does not silently price a missing cache rate as zero", () => {
    expect(estimateCost("plain", { input: 100, output: 0, cacheRead: 10, cacheWrite: 0 }, {
      plain: { input_cost_per_token: 0.000002, output_cost_per_token: 0.00001 },
    }).kind).toBe("unpriced");
  });
});

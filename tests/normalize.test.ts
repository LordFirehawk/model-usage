import { describe, expect, it } from "vitest";
import {
  normalizeClaudeOAuthUsage,
  normalizeClaudePayload,
} from "../src/lib/providers/claude";
import {
  normalizeAntigravityStatusline,
  normalizeGetUserStatus,
  normalizeRetrieveUserQuotaSummary,
} from "../src/lib/providers/antigravity";
import claudeFixture from "../src/fixtures/claude-statusline.json";
import antigravityFixture from "../src/fixtures/antigravity-statusline.json";
import antigravityUserStatus from "../src/fixtures/antigravity-userstatus.json";
import antigravityQuotaSummary from "../src/fixtures/antigravity-quota-summary.json";
import codexFixture from "../src/fixtures/codex-ratelimits.json";

describe("normalizeClaudePayload", () => {
  it("maps five_hour and seven_day windows", () => {
    const usage = normalizeClaudePayload(claudeFixture);
    expect(usage.available).toBe(true);
    expect(usage.limits.map((l) => l.id)).toEqual(["five_hour", "seven_day"]);
    expect(usage.limits[0]?.name).toBe("Current session");
    expect(usage.limits[0]?.remainingPercent).toBe(76.5);
  });
});

describe("normalizeClaudeOAuthUsage", () => {
  it("maps utilization buckets like Claude Plan usage", () => {
    const usage = normalizeClaudeOAuthUsage(
      {
        five_hour: { utilization: 0, resets_at: "2026-08-09T18:00:00Z" },
        seven_day: { utilization: 1, resets_at: "2026-08-12T20:59:00Z" },
      },
      "pro",
    );
    expect(usage.available).toBe(true);
    expect(usage.plan).toBe("Pro");
    expect(usage.source).toBe("official-api");
    expect(usage.limits[0]?.usedPercent).toBe(0);
    expect(usage.limits[0]?.remainingPercent).toBe(100);
    expect(usage.limits[1]?.usedPercent).toBe(1);
    expect(usage.limits[1]?.remainingPercent).toBe(99);
  });
});

describe("normalizeAntigravityStatusline", () => {
  it("keeps multiple quota buckets", () => {
    const usage = normalizeAntigravityStatusline(antigravityFixture);
    expect(usage.available).toBe(true);
    expect(usage.limits.length).toBeGreaterThanOrEqual(2);
    expect(usage.limits.some((l) => l.id === "gemini-5h")).toBe(true);
  });
});

describe("normalizeGetUserStatus", () => {
  it("maps model quotas and credits, consolidating Gemini models into one bar", () => {
    const usage = normalizeGetUserStatus(antigravityUserStatus);
    expect(usage.available).toBe(true);
    expect(usage.plan).toBe("Pro");
    expect(usage.limits.some((l) => l.id === "model:gemini")).toBe(true);
    expect(usage.limits.some((l) => l.id === "prompt-credits")).toBe(true);
  });
});

describe("normalizeRetrieveUserQuotaSummary", () => {
  it("keeps Argon's weekly quota separate from the shared Gemini limits", () => {
    const usage = normalizeRetrieveUserQuotaSummary({
      groups: [
        ...antigravityQuotaSummary.groups,
        {
          displayName: "Gemini 4 Argon",
          buckets: [{
            bucketId: "gemini-argon-wtu-weekly",
            window: "weekly",
            remainingFraction: 0.55684304,
            resetTime: "2026-10-24T12:38:55Z",
          }],
        },
      ],
    });

    expect(usage.limits.find((limit) => limit.id === "gemini-argon-wtu-weekly"))
      .toMatchObject({
        name: "Gemini 4 Argon weekly",
        remainingPercent: 55.7,
        resetsAt: "2026-10-24T12:38:55.000Z",
      });
    expect(usage.limits.find((limit) => limit.id === "gemini-weekly")?.remainingPercent)
      .toBe(83);
    expect(usage.limits).toHaveLength(5);
  });

  it("maps Gemini and Claude+GPT weekly/5h buckets from Cloud Code", () => {
    const usage = normalizeRetrieveUserQuotaSummary(
      antigravityQuotaSummary,
      "Google AI Pro",
    );
    expect(usage.available).toBe(true);
    expect(usage.plan).toBe("Google AI Pro");
    expect(usage.source).toBe("official-api");
    expect(usage.limits.map((limit) => limit.id)).toEqual([
      "gemini-5h",
      "gemini-weekly",
      "3p-5h",
      "3p-weekly",
    ]);
    expect(usage.limits.find((limit) => limit.id === "3p-weekly")?.name).toBe(
      "Claude + GPT weekly",
    );
    expect(
      usage.limits.find((limit) => limit.id === "gemini-weekly")?.remainingPercent,
    ).toBe(83);
  });
});

describe("codex fixture shape", () => {
  it("contains primary window percent", () => {
    expect(codexFixture.rateLimits.primary.usedPercent).toBeTypeOf("number");
  });
});

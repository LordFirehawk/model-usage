import { describe, expect, it } from "vitest";
import { buildCopilotSnapshot, projectMonthNet } from "@/lib/copilot/collect";

const summary = {
  usageItems: [
    {
      product: "Copilot",
      sku: "copilot_ai_unit",
      unitType: "ai-units",
      pricePerUnit: 0.01,
      grossQuantity: 30_000,
      discountQuantity: 19_000,
      netQuantity: 11_000,
      grossAmount: 300,
      discountAmount: 190,
      netAmount: 110,
    },
    {
      product: "Copilot",
      sku: "copilot_for_business",
      unitType: "user-months",
      pricePerUnit: 19,
      grossQuantity: 5,
      discountQuantity: 0,
      netQuantity: 5,
      grossAmount: 95,
      discountAmount: 0,
      netAmount: 95,
    },
  ],
};

const usage = {
  usageItems: [
    { date: "2026-10-01T04:00:00Z", product: "copilot", sku: "Copilot AI Credits", unitType: "AICredits", quantity: 1000, grossAmount: 10, netAmount: 0, repositoryName: "coeditor" },
    { date: "2026-10-01T09:00:00Z", product: "copilot", sku: "Copilot AI Credits", unitType: "AICredits", quantity: 500, grossAmount: 5, netAmount: 0, repositoryName: "" },
    { date: "2026-10-02T09:00:00Z", product: "copilot", sku: "Copilot AI Credits", unitType: "AICredits", quantity: 2000, grossAmount: 20, netAmount: 20, repositoryName: "coeditor" },
    { date: "2026-10-02T09:00:00Z", product: "copilot", sku: "Copilot Business", unitType: "UserMonths", quantity: 0.2, grossAmount: 3.8, netAmount: 3.8, repositoryName: "" },
    { date: "2026-10-02T09:00:00Z", product: "actions", sku: "Actions storage", unitType: "GigabyteHours", quantity: 9, grossAmount: 1, netAmount: 0, repositoryName: "coeditor" },
  ],
};

describe("buildCopilotSnapshot", () => {
  const snapshot = buildCopilotSnapshot({
    now: new Date("2026-10-16T12:00:00Z"),
    org: "Acme",
    viewerLogin: "me",
    viewerSeat: { created_at: "2026-01-01T00:00:00Z", last_activity_at: null, last_activity_editor: "copilot-cli" },
    billing: { plan_type: "business", seat_breakdown: { total: 5, active_this_cycle: 4, inactive_this_cycle: 1 } },
    summary,
    usage,
    history: [{ year: 2026, month: 10, summary }],
  });

  it("splits credits from seats and converts them to dollars", () => {
    expect(snapshot.credits).toEqual({ used: 30_000, included: 19_000, billed: 11_000, pricePerCreditUsd: 0.01 });
    expect(snapshot.spend.seatsUsd).toBe(95);
    expect(snapshot.spend.creditsValueUsd).toBe(300);
    expect(snapshot.spend.creditsBilledUsd).toBe(110);
    expect(snapshot.spend.netUsd).toBe(205);
  });

  it("groups daily credits and sources, ignoring seats and other products", () => {
    expect(snapshot.daily.map((day) => [day.date, day.credits])).toEqual([
      ["2026-10-01", 1500],
      ["2026-10-02", 2000],
    ]);
    expect(snapshot.sources.map((source) => [source.repository, source.credits])).toEqual([
      ["coeditor", 3000],
      ["", 500],
    ]);
  });

  it("reports the UTC billing month and the viewer seat", () => {
    expect(snapshot.period).toMatchObject({ month: "2026-10", daysElapsed: 16, daysInMonth: 31 });
    expect(snapshot.seats).toMatchObject({ planType: "business", total: 5, activeThisCycle: 4 });
    expect(snapshot.viewer.seat).toMatchObject({ planType: "business", lastActivityEditor: "copilot-cli", lastActivityAt: null });
    expect(snapshot.history).toEqual([{ month: "2026-10", label: "Oct 2026", credits: 30_000, netUsd: 205 }]);
  });
});

describe("projectMonthNet", () => {
  const base = { seatsUsd: 50, otherNetUsd: 0, creditsUsed: 20_000, creditsIncluded: 10_000, pricePerCreditUsd: 0.01 };

  it("bills every projected credit past the included pool once it is used up", () => {
    // Half way: seats double to $100; credits reach 40k, 30k past the 10k pool → $300.
    expect(projectMonthNet({ ...base, elapsedFraction: 0.5, creditsBilled: 10_000 })).toBeCloseTo(400);
  });

  it("assumes no overage while the included pool still covers usage", () => {
    expect(projectMonthNet({ ...base, elapsedFraction: 0.5, creditsIncluded: 20_000, creditsBilled: 0 })).toBeCloseTo(100);
  });
});

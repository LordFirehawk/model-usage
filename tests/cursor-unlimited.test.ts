import { describe, expect, it } from "vitest";
import {
  buildCursorOnDemandLimit,
  CURSOR_UNLIMITED_LIMIT_CENTS,
  isCursorOnDemandUnlimited,
} from "../src/lib/providers/cursor";

describe("cursor unlimited sentinel", () => {
  it("detects the INT32_MAX sentinel and above as unlimited", () => {
    expect(isCursorOnDemandUnlimited(CURSOR_UNLIMITED_LIMIT_CENTS)).toBe(true);
    expect(isCursorOnDemandUnlimited(2147483647)).toBe(true);
    expect(isCursorOnDemandUnlimited(3000000000)).toBe(true);
    expect(isCursorOnDemandUnlimited(2147483646)).toBe(false);
    expect(isCursorOnDemandUnlimited(1000)).toBe(false);
    expect(CURSOR_UNLIMITED_LIMIT_CENTS).toBe(2147483647);
  });

  it("keeps spend and drops caps for unlimited on-demand", () => {
    const limit = buildCursorOnDemandLimit({
      usedCents: 1234,
      limitCents: CURSOR_UNLIMITED_LIMIT_CENTS,
      remainingCents: CURSOR_UNLIMITED_LIMIT_CENTS - 1234,
      resetsAt: "2026-09-01T00:00:00.000Z",
      resetDescription: "2026-09-01",
    });
    expect(limit).toMatchObject({
      id: "on-demand",
      name: "On-demand",
      usedPercent: 0,
      usedAmount: 12.34,
      unit: "usd",
      resetsAt: "2026-09-01T00:00:00.000Z",
      resetDescription: "2026-09-01",
    });
    expect(limit?.limitAmount).toBeUndefined();
    expect(limit?.remainingAmount).toBeUndefined();
  });

  it("keeps capped amounts for a normal on-demand limit", () => {
    const limit = buildCursorOnDemandLimit({
      usedCents: 500,
      limitCents: 1000,
      remainingCents: 500,
    });
    expect(limit).toMatchObject({
      id: "on-demand",
      name: "On-demand",
      usedAmount: 5,
      remainingAmount: 5,
      limitAmount: 10,
      unit: "usd",
    });
    expect(limit?.usedPercent).toBe(50);
  });

  it("omits on-demand when the live limit is zero", () => {
    expect(
      buildCursorOnDemandLimit({ usedCents: 0, limitCents: 0, remainingCents: 0 }),
    ).toBeUndefined();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const runCommand = vi.fn();
vi.mock("@/lib/process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/process")>();
  return {
    ...actual,
    runCommand: (...args: unknown[]) => runCommand(...args),
    which: async () => "/mock/bin/agy",
  };
});

import {
  fetchAntigravityCliUsage,
  isPlaceholderQuotaSummary,
  normalizeAntigravityCliUsage,
  parseAntigravityCliOutput,
} from "../src/lib/providers/antigravity";

const cliJson = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.7615817189216614, reset_time: "2026-11-21T14:09:16Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 1, reset_time: "2026-11-16T10:44:57Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            { id: "3p-weekly", remaining_fraction: 1, reset_time: "2026-11-23T05:44:57Z" },
            { id: "3p-5h", remaining_fraction: 1, reset_time: "2026-11-16T10:44:57Z" },
          ],
        },
        {
          name: "Gemini 4 Argon",
          buckets: [
            { id: "gemini-argon-wtu-weekly", remaining_fraction: 0.9845914840698242, reset_time: "2026-11-22T19:30:01Z" },
            { name: "no id", remaining_fraction: 0.5 },
          ],
        },
      ],
    },
  },
};

describe("Antigravity CLI /usage parsing", () => {
  it("maps buckets to the same limit ids and names as the Cloud Code path", () => {
    const usage = normalizeAntigravityCliUsage(cliJson, "Google AI Pro");
    expect(usage.available).toBe(true);
    expect(usage.source).toBe("local-cli");
    expect(usage.plan).toBe("Google AI Pro");
    const byId = new Map(usage.limits.map((l) => [l.id, l]));
    expect([...byId.keys()].sort()).toEqual(
      ["3p-5h", "3p-weekly", "gemini-5h", "gemini-argon-wtu-weekly", "gemini-weekly"],
    );
    expect(byId.get("gemini-weekly")?.name).toBe("Gemini weekly");
    expect(byId.get("gemini-weekly")?.remainingPercent).toBe(76.2);
    expect(byId.get("gemini-weekly")?.resetsAt).toBe("2026-11-21T14:09:16.000Z");
    expect(byId.get("3p-5h")?.periodDurationMs).toBe(5 * 3_600_000);
    expect(byId.get("gemini-argon-wtu-weekly")?.name).toBe("Gemini 4 Argon weekly");
  });

  it("is unavailable for output without buckets", () => {
    expect(normalizeAntigravityCliUsage({ command: { data: { groups: [] } } }).available).toBe(false);
    expect(parseAntigravityCliOutput("not json").available).toBe(false);
  });

  it("tolerates leading noise before the JSON", () => {
    expect(parseAntigravityCliOutput(`warn\n${JSON.stringify(cliJson)}`).available).toBe(true);
  });
});

describe("fetchAntigravityCliUsage (subprocess mocked)", () => {
  beforeEach(() => runCommand.mockReset());

  it("runs agy with execFile-style args and parses stdout", async () => {
    runCommand.mockResolvedValue({ stdout: JSON.stringify(cliJson), stderr: "", code: 0 });
    const usage = await fetchAntigravityCliUsage();
    expect(usage.available).toBe(true);
    const [exe, args, opts] = runCommand.mock.calls[0] ?? [];
    expect(String(exe)).toMatch(/agy$/);
    expect(args).toEqual(["-p", "/usage", "--output-format", "json", "--print-timeout", "45s"]);
    expect(opts.timeoutMs).toBeGreaterThan(45_000);
  });

  it("reports failure when the command fails", async () => {
    runCommand.mockResolvedValue({ stdout: "", stderr: "boom", code: 1 });
    const usage = await fetchAntigravityCliUsage();
    expect(usage.available).toBe(false);
    expect(usage.error).toContain("boom");
  });
});

describe("isPlaceholderQuotaSummary", () => {
  const now = Date.parse("2026-11-16T10:00:00Z");
  const bucket = (bucketId: string, window: string, ms: number, fraction = 1, offset = 0) => ({
    bucketId,
    window,
    remainingFraction: fraction,
    resetTime: new Date(now + ms + offset).toISOString(),
  });
  const H5 = 5 * 3_600_000;
  const W = 7 * 86_400_000;

  it("flags all-100% buckets whose resets are now + window", () => {
    expect(
      isPlaceholderQuotaSummary(
        { groups: [{ buckets: [bucket("gemini-5h", "5h", H5, 1, 30_000), bucket("gemini-weekly", "weekly", W, 1, -60_000)] }] },
        now,
      ),
    ).toBe(true);
  });

  it("does not flag genuine all-100% with real reset times", () => {
    expect(
      isPlaceholderQuotaSummary(
        { groups: [{ buckets: [bucket("gemini-5h", "5h", 2 * 3_600_000), bucket("gemini-weekly", "weekly", W)] }] },
        now,
      ),
    ).toBe(false);
  });

  it("does not flag when any bucket is below 100%", () => {
    expect(
      isPlaceholderQuotaSummary(
        { groups: [{ buckets: [bucket("gemini-5h", "5h", H5), bucket("gemini-weekly", "weekly", W, 0.76)] }] },
        now,
      ),
    ).toBe(false);
  });

  it("does not flag when a reset is outside the tolerance or the summary is empty", () => {
    expect(
      isPlaceholderQuotaSummary({ groups: [{ buckets: [bucket("gemini-5h", "5h", H5, 1, 10 * 60_000)] }] }, now),
    ).toBe(false);
    expect(isPlaceholderQuotaSummary({ groups: [] }, now)).toBe(false);
  });
});

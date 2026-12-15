import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { estimateQwen, findQwenExhaustion, mergeQwenRecords, parseQwenLogs, parseQwenSessionLog, QwenPlanSchema, QwenProvider, qwenWindow, readQwenRecords, writeQwenPlan } from "@/lib/providers/qwen";
import { buildTrayPayload } from "@/lib/tray/payload";

const dirs: string[] = [];
function temp() { const dir = mkdtempSync(join(tmpdir(), "qwen-test-")); dirs.push(dir); return dir; }
function line(id: string, timestamp: string, inputTokens = 1_000_000, cachedTokens = 200_000, outputTokens = 100_000) {
  return JSON.stringify({ id, timestamp, model: "unknown", inputTokens, cachedTokens, outputTokens, thoughtsTokens: 50000, source: "helper" });
}
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("Qwen token plan", () => {
  it("parses files, skips malformed records and deduplicates IDs", () => {
    const dir = temp();
    const record = line("a", "2026-10-20T12:00:00Z");
    writeFileSync(join(dir, "token-usage-2026-10.jsonl"), `${record}\nnot-json\n{}\n`);
    writeFileSync(join(dir, "token-usage-2026-11.jsonl"), `${record}\n${line("b", "2026-11-10T12:00:00Z")}\n`);
    const records = readQwenRecords(dir);
    expect(records).toHaveLength(2);
    const result = estimateQwen(QwenPlanSchema.parse({ renewalDay: 16 }), records, new Date(2026, 10, 15, 15));
    expect(result.rawCredits).toBeCloseTo(622);
  });
  it("clamps cached input to input, never double-counting thoughts", () => {
    const records = parseQwenLogs([line("a", "2026-11-17T12:00:00Z", 1_000_000, 2_000_000, 100_000)]);
    expect(estimateQwen(QwenPlanSchema.parse({ renewalDay: 16 }), records, new Date(2026, 10, 18)).rawCredits).toBeCloseTo(275);
  });
  it("uses local renewal boundaries, clamps day 31 and falls back to earliest record", () => {
    const cross = qwenWindow(new Date(2026, 10, 15, 12), 16);
    expect([cross.start.getMonth(), cross.start.getDate(), cross.end.getMonth(), cross.end.getDate()]).toEqual([9, 16, 10, 16]);
    const clamped = qwenWindow(new Date(2026, 10, 30, 12), 31);
    expect([clamped.start.getMonth(), clamped.start.getDate(), clamped.end.getMonth(), clamped.end.getDate()]).toEqual([10, 30, 11, 31]);
    const records = parseQwenLogs([line("a", "2026-10-16T12:00:00Z")]);
    expect(estimateQwen(QwenPlanSchema.parse({}), records, new Date(2026, 10, 15)).renewalDay).toBe(16);
    expect(estimateQwen(QwenPlanSchema.parse({}), [], new Date(2026, 10, 15)).renewalDay).toBe(1);
  });
  it("scales estimates only in the calibration window", () => {
    const records = parseQwenLogs([line("a", "2026-11-17T12:00:00Z"), line("b", "2026-12-17T12:00:00Z")]);
    const plan = QwenPlanSchema.parse({ renewalDay: 16, calibration: { consoleUsedCredits: 622, estimatedCreditsAtCalibration: 311, at: "2026-11-18T12:00:00Z" } });
    expect(estimateQwen(plan, records, new Date(2026, 10, 20)).estimatedCredits).toBeCloseTo(622);
    expect(estimateQwen(plan, records, new Date(2026, 11, 20)).estimatedCredits).toBeCloseTo(311);
  });
  it("pairs session totals with their run by time, never by ID, and never double-counts", () => {
    const home = temp(), dir = join(home, "usage");
    mkdirSync(dir);
    const req = (id: string, sessionId: string, timestamp: string) => JSON.stringify({ id, sessionId, timestamp, model: "m", inputTokens: 1_000_000, cachedTokens: 0, outputTokens: 0 });
    writeFileSync(join(dir, "token-usage-2026-11.jsonl"), [req("a", "s1", "2026-11-17T12:00:00Z"), req("b", "s1", "2026-11-17T12:05:00Z"), req("c", "s2", "2026-11-17T14:00:00Z")].join("\n"));
    const total = (sessionId: string, start: string, end: string, requests: number, inputTokens: number) => JSON.stringify({ version: 1, sessionId, startTime: Date.parse(start), timestamp: Date.parse(end), models: { m: { requests, inputTokens, outputTokens: 0, cachedTokens: 0 } } });
    writeFileSync(join(home, "usage_record.jsonl"), [
      total("x1", "2026-11-17T11:59:50Z", "2026-11-17T12:10:00Z", 3, 3_000_000), // pairs with s1 and saw more: replaces it
      total("x2", "2026-11-17T13:59:50Z", "2026-11-17T14:05:00Z", 1, 500_000), // pairs with s2 but saw less: s2 kept
      total("x3", "2026-11-17T16:00:00Z", "2026-11-17T16:30:00Z", 4, 4_000_000), // no per-request lines in its span: added
      total("x4", "2026-11-17T12:03:00Z", "2026-11-17T12:08:00Z", 2, 2_000_000), // overlaps s1 (T3-style turn total): ignored
      "not-json",
    ].join("\n"));
    const records = readQwenRecords(dir);
    expect(records.reduce((sum, r) => sum + r.inputTokens, 0)).toBe(8_000_000);
  });
  it("leaves an ambiguous run unpaired, keeps the largest repeated line, and keeps records without a session", () => {
    const at = (minutes: number) => Date.parse("2026-11-17T12:00:00Z") + minutes * 60_000;
    const total = (sessionId: string, start: number, inputTokens: number) => JSON.stringify({ sessionId, startTime: start, timestamp: at(30), models: { m: { requests: 1, inputTokens, outputTokens: 0 } } });
    const sessions = parseQwenSessionLog([total("x", at(0), 1), total("x", at(0), 9), total("x", at(0), 5), total("y", at(0.5), 7)].join("\n"));
    expect(sessions.map((session) => session.records[0]?.inputTokens)).toEqual([9, 7]);
    const run = parseQwenLogs([JSON.stringify({ id: "r", sessionId: "s", timestamp: new Date(at(1)).toISOString(), model: "m", inputTokens: 3, outputTokens: 0 })]);
    const merged = mergeQwenRecords([...run, ...parseQwenLogs([line("loose", "2026-11-17T12:01:00Z")])], sessions);
    expect(merged.map((record) => record.id).sort()).toEqual(["loose", "r"]);
  });
  it("uses a UTC reset time when one is configured", () => {
    const before = qwenWindow(new Date("2026-11-16T15:59:00Z"), 16, "16:00");
    expect([before.start.toISOString(), before.end.toISOString()]).toEqual(["2026-10-16T16:00:00.000Z", "2026-11-16T16:00:00.000Z"]);
    const after = qwenWindow(new Date("2026-11-19T06:20:00Z"), 16, "16:00");
    expect([after.start.toISOString(), after.end.toISOString()]).toEqual(["2026-11-16T16:00:00.000Z", "2026-12-16T16:00:00.000Z"]);
  });
  it("reports 100% used when Qwen's API said the quota is exhausted", async () => {
    const dir = temp(), data = temp();
    mkdirSync(join(dir, "usage")); mkdirSync(join(dir, "debug"));
    vi.stubEnv("QWEN_HOME", dir); vi.stubEnv("MODEL_USAGE_DATA_DIR", data);
    const message = "[ERROR] [OPENAI_ERROR] OpenAI API Error: 429 Your token-plan 1-month quota has been exhausted. The quota will reset at 12-16 16:00:00 UTC. {";
    writeFileSync(join(dir, "debug", "session.txt"), `${message}\n`);
    expect(findQwenExhaustion(join(dir, "debug"), new Date("2026-11-19T07:00:00Z"))).toEqual({ resetsAt: "2026-12-16T16:00:00.000Z" });
    expect(findQwenExhaustion(join(dir, "debug"), new Date("2026-12-16T16:01:00Z"))).toBeUndefined();
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-19T07:00:00Z"));
    writeQwenPlan({ renewalDay: 16, renewalTimeUtc: "16:00" });
    writeFileSync(join(dir, "usage", "token-usage-2026-11.jsonl"), line("a", "2026-11-17T12:00:00Z"));
    const usage = await new QwenProvider().refresh();
    expect(usage.limits[0]).toMatchObject({ usedPercent: 100, remainingPercent: 0, remainingAmount: 0, resetsAt: "2026-12-16T16:00:00.000Z" });
  });
  it("returns the monthly limit and formats the tray label", async () => {
    const dir = temp(), data = temp();
    mkdirSync(join(dir, "usage"));
    vi.stubEnv("QWEN_HOME", dir); vi.stubEnv("MODEL_USAGE_DATA_DIR", data);
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 20, 12));
    writeQwenPlan({ renewalDay: 16 });
    writeFileSync(join(dir, "usage", "token-usage-2026-11.jsonl"), line("a", "2026-11-17T12:00:00Z", 69_750_000, 0, 0));
    const usage = await new QwenProvider().refresh();
    expect(usage.available).toBe(true);
    expect(usage.limits).toHaveLength(1);
    expect(usage.limits[0]).toMatchObject({ id: "monthly", name: "Monthly credits", unit: "credits", usedAmount: 13950, remainingAmount: 31050, limitAmount: 45000, usedPercent: 31, remainingPercent: 69 });
    expect(usage.limits[0]?.resetsAt).toBe(new Date(2026, 11, 16).toISOString());
    expect(usage.limits[0]?.periodDurationMs).toBe(new Date(2026, 11, 16).getTime() - new Date(2026, 10, 16).getTime());
    expect(usage.limits[0]?.resetDescription).toBeTruthy();
    const tray = buildTrayPayload({ usages: [usage], ranking: [], refreshedAt: usage.lastUpdated }, "qwen");
    expect(tray.providers[0]?.limits[0]?.valueLabel).toBe("31% used · 13,950 / 45,000 credits (est.)");
    expect(tray.selectedWindow?.remainingPercent).toBe(69);
  });
});

it("validates and calibrates same-origin plan updates", async () => {
  const dir = temp(), data = temp();
  mkdirSync(join(dir, "usage"));
  vi.stubEnv("QWEN_HOME", dir); vi.stubEnv("MODEL_USAGE_DATA_DIR", data);
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 20, 12));
  writeQwenPlan({ tier: "Custom", monthlyCredits: 50000, renewalDay: 16 });
  writeFileSync(join(dir, "usage", "token-usage-2026-11.jsonl"), line("a", "2026-11-17T12:00:00Z"));
  const { PUT, GET } = await import("@/app/api/qwen-plan/route");
  const denied = await PUT(new Request("http://localhost/api/qwen-plan", { method: "PUT", headers: { origin: "https://example.com" }, body: "{}" }));
  expect(denied.status).toBe(403);
  const response = await PUT(new Request("http://localhost/api/qwen-plan", { method: "PUT", headers: { origin: "http://localhost" }, body: JSON.stringify({ consoleUsedCredits: 568 }) }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.config).toMatchObject({ tier: "Custom", monthlyCredits: 50000, renewalDay: 16, calibration: { consoleUsedCredits: 568 } });
  expect(body.config.calibration.estimatedCreditsAtCalibration).toBeCloseTo(311);
  expect(body.estimate.estimatedCredits).toBeCloseTo(568);
  expect((await (await GET()).json()).config).toEqual(body.config);
});

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import rates from "@/fixtures/qwen-token-plan-rates.json";
import { formatCountdown, isoNow, parseVersionLine, runCommand, which } from "@/lib/process";
import type { DetectionStatus, ProviderUsage, UsageProvider } from "@/lib/types";

const ADAPTER_METHOD = "Estimated from local Qwen Code token usage logs";
const CalibrationSchema = z.object({
  consoleUsedCredits: z.number().finite().nonnegative(),
  estimatedCreditsAtCalibration: z.number().finite().positive(),
  at: z.iso.datetime({ offset: true }),
});
export const QwenPlanSchema = z.object({
  tier: z.string().trim().min(1).default("Essential"),
  monthlyCredits: z.number().finite().positive().default(45000),
  renewalDay: z.number().int().min(1).max(31).optional(),
  /** Reset time of day in UTC ("HH:MM"), as printed by Qwen's quota-exhausted error. When set, the window is computed in UTC. */
  renewalTimeUtc: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  calibration: CalibrationSchema.optional(),
});
export type QwenPlan = z.infer<typeof QwenPlanSchema>;
const RecordSchema = z.object({
  id: z.string().min(1), timestamp: z.iso.datetime({ offset: true }),
  model: z.string(), inputTokens: z.number().finite().nonnegative(),
  cachedTokens: z.number().finite().nonnegative().default(0),
  outputTokens: z.number().finite().nonnegative(),
  sessionId: z.string().optional(),
  requests: z.number().int().nonnegative().default(1),
});
type UsageRecord = z.infer<typeof RecordSchema>;
const SessionModelSchema = z.object({
  requests: z.number().int().nonnegative(),
  inputTokens: z.number().finite().nonnegative(),
  cachedTokens: z.number().finite().nonnegative().default(0),
  outputTokens: z.number().finite().nonnegative(),
});
/**
 * One line of ~/.qwen/usage_record.jsonl: a session's totals, written when it ends (or after each T3 Code turn).
 * The ID it is written under usually differs from the ID in the per-request log for the same run.
 */
const SessionRecordSchema = z.object({
  sessionId: z.string().min(1),
  startTime: z.number().finite(),
  timestamp: z.number().finite(),
  models: z.record(z.string(), SessionModelSchema),
});

export function qwenPlanPath(): string {
  return join(process.env.MODEL_USAGE_DATA_DIR?.trim() || join(process.cwd(), "data"), "qwen-plan.json");
}
export function readQwenPlan(path = qwenPlanPath()): QwenPlan {
  try { return QwenPlanSchema.parse(JSON.parse(readFileSync(path, "utf8"))); }
  catch { return QwenPlanSchema.parse({}); }
}
export function writeQwenPlan(input: unknown, path = qwenPlanPath()): QwenPlan {
  const plan = QwenPlanSchema.parse(input);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  try { renameSync(temporary, path); }
  catch (error) {
    if (process.platform !== "win32" || !existsSync(path)) { rmSync(temporary, { force: true }); throw error; }
    rmSync(path, { force: true });
    renameSync(temporary, path);
  }
  return plan;
}
export function qwenUsageDir(): string {
  return join(process.env.QWEN_HOME?.trim() || join(homedir(), ".qwen"), "usage");
}
export function parseQwenLogs(contents: string[]): UsageRecord[] {
  const records = new Map<string, UsageRecord>();
  for (const content of contents) for (const line of content.split(/\r?\n/)) {
    try {
      const parsed = RecordSchema.safeParse(JSON.parse(line));
      if (parsed.success && !records.has(parsed.data.id)) records.set(parsed.data.id, parsed.data);
    } catch { /* Skip incomplete or malformed log lines. */ }
  }
  return [...records.values()];
}
export interface QwenSessionTotal { sessionId: string; start: number; end: number; records: UsageRecord[] }
const tokens = (records: UsageRecord[]) => records.reduce((sum, record) => sum + record.inputTokens + record.outputTokens, 0);
/** Session totals, one record per model, timestamped at session end. A repeated session ID keeps its largest line. */
export function parseQwenSessionLog(content: string): QwenSessionTotal[] {
  const sessions = new Map<string, QwenSessionTotal>();
  for (const line of content.split(/\r?\n/)) {
    let parsed;
    try { parsed = SessionRecordSchema.safeParse(JSON.parse(line)); } catch { continue; }
    if (!parsed.success) continue;
    const { sessionId, startTime, timestamp: end } = parsed.data;
    const records = Object.entries(parsed.data.models).map(([model, totals]) => ({ id: `session:${sessionId}:${model}`, timestamp: new Date(end).toISOString(), model, sessionId, ...totals }));
    const previous = sessions.get(sessionId);
    if (!previous || tokens(records) > tokens(previous.records)) sessions.set(sessionId, { sessionId, start: startTime, end, records });
  }
  return [...sessions.values()];
}
const PAIR_SLACK_MS = 60_000;
/**
 * The per-request log is primary: it has one line per API call with a stable ID. Qwen Code skips some of those lines,
 * so a session total replaces a run's lines when it pairs with exactly that run (it starts just before the run's first
 * request and ends after its last) and holds more tokens. A session total with no per-request lines anywhere in its
 * time span is added on its own. Other totals are ignored: under T3 Code, one Qwen process serves several threads and
 * writes overlapping totals per turn, so counting them would double-count.
 */
export function mergeQwenRecords(perRequest: UsageRecord[], sessions: QwenSessionTotal[]): UsageRecord[] {
  const bySession = new Map<string, UsageRecord[]>();
  const loose: UsageRecord[] = [];
  for (const record of perRequest) {
    if (!record.sessionId) { loose.push(record); continue; }
    const group = bySession.get(record.sessionId);
    if (group) group.push(record); else bySession.set(record.sessionId, [record]);
  }
  const used = new Set<QwenSessionTotal>();
  const merged = [...loose];
  for (const [sessionId, lines] of bySession) {
    const times = lines.map((line) => Date.parse(line.timestamp));
    const first = Math.min(...times), last = Math.max(...times);
    const candidates = sessions.filter((session) => !used.has(session) && (session.sessionId === sessionId
      || (session.start - PAIR_SLACK_MS <= first && first <= session.start + 1.5 * PAIR_SLACK_MS && session.end + PAIR_SLACK_MS >= last)));
    const pair = candidates.length === 1 ? candidates[0] : undefined;
    if (pair) used.add(pair);
    merged.push(...(pair && tokens(pair.records) > tokens(lines) ? pair.records : lines));
  }
  const times = perRequest.map((record) => Date.parse(record.timestamp));
  for (const session of sessions) {
    if (used.has(session)) continue;
    if (times.some((time) => time >= session.start - PAIR_SLACK_MS && time <= session.end + PAIR_SLACK_MS)) continue;
    merged.push(...session.records);
  }
  return merged;
}
function renewalDate(year: number, month: number, day: number): Date {
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(day, last));
}
function renewalDateUtc(year: number, month: number, day: number, time: string): Date {
  const [hours, minutes] = time.split(":").map(Number);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last), hours, minutes));
}
export function qwenWindow(now: Date, renewalDay: number, renewalTimeUtc?: string): { start: Date; end: Date } {
  if (renewalTimeUtc) {
    const year = now.getUTCFullYear(), month = now.getUTCMonth();
    const current = renewalDateUtc(year, month, renewalDay, renewalTimeUtc);
    return now >= current
      ? { start: current, end: renewalDateUtc(year, month + 1, renewalDay, renewalTimeUtc) }
      : { start: renewalDateUtc(year, month - 1, renewalDay, renewalTimeUtc), end: current };
  }
  const year = now.getFullYear(), month = now.getMonth();
  const current = renewalDate(year, month, renewalDay);
  return now >= current
    ? { start: current, end: renewalDate(year, month + 1, renewalDay) }
    : { start: renewalDate(year, month - 1, renewalDay), end: current };
}
export function estimateQwen(plan: QwenPlan, records: UsageRecord[], now = new Date()) {
  const earliest = records.reduce<number | undefined>((min, record) => {
    const time = Date.parse(record.timestamp);
    return min === undefined || time < min ? time : min;
  }, undefined);
  const day = plan.renewalDay ?? (earliest === undefined ? 1 : new Date(earliest).getDate());
  const { start, end } = qwenWindow(now, day, plan.renewalTimeUtc);
  const table: Record<string, typeof rates.default> = rates.models;
  const rawCredits = records.reduce((sum, record) => {
    const time = Date.parse(record.timestamp);
    if (time < start.getTime() || time >= end.getTime() || time > now.getTime()) return sum;
    const rate = table[record.model] ?? rates.default;
    const cached = Math.min(record.inputTokens, record.cachedTokens);
    return sum + ((record.inputTokens - cached) * rate.input + cached * rate.cached + record.outputTokens * rate.output) / 1_000_000;
  }, 0);
  const calibration = plan.calibration;
  const at = calibration ? Date.parse(calibration.at) : NaN;
  const scale = calibration && at >= start.getTime() && at < end.getTime() && at <= now.getTime()
    ? calibration.consoleUsedCredits / calibration.estimatedCreditsAtCalibration : 1;
  return { rawCredits, estimatedCredits: rawCredits * scale, windowStart: start.toISOString(), windowEnd: end.toISOString(), renewalDay: day };
}
export function readQwenRecords(dir = qwenUsageDir(), sessionLog = join(dirname(dir), "usage_record.jsonl")): UsageRecord[] {
  const files = readdirSync(dir).filter((name) => /^token-usage-\d{4}-\d{2}\.jsonl$/.test(name)).sort();
  const perRequest = parseQwenLogs(files.map((name) => readFileSync(join(dir, name), "utf8")));
  let sessions: QwenSessionTotal[] = [];
  try { sessions = parseQwenSessionLog(readFileSync(sessionLog, "utf8")); } catch { /* No session log yet. */ }
  return mergeQwenRecords(perRequest, sessions);
}
export function getQwenEstimate(plan = readQwenPlan(), dir = qwenUsageDir(), now = new Date()) {
  return estimateQwen(plan, readQwenRecords(dir), now);
}
const EXHAUSTED = /token-plan [^"'\n]*quota has been exhausted\. The quota will reset at (\d{2})-(\d{2}) (\d{2}):(\d{2})(?::\d{2})? UTC/g;
/**
 * Qwen's API is the only ground truth: when the plan runs out it answers 429 insufficient_quota with the reset time,
 * and Qwen Code writes that to ~/.qwen/debug/*.txt. Returns the latest reset that is still in the future.
 */
export function findQwenExhaustion(debugDir = join(dirname(qwenUsageDir()), "debug"), now = new Date()): { resetsAt: string } | undefined {
  let files: string[];
  try { files = readdirSync(debugDir).filter((name) => name.endsWith(".txt")); } catch { return undefined; }
  let latest: Date | undefined;
  for (const name of files) {
    const path = join(debugDir, name);
    try { if (now.getTime() - statSync(path).mtimeMs > 31 * 86_400_000) continue; } catch { continue; }
    let content: string;
    try { content = readFileSync(path, "utf8"); } catch { continue; }
    for (const match of content.matchAll(EXHAUSTED)) {
      const [month, day, hours, minutes] = match.slice(1, 5).map(Number);
      let reset = new Date(Date.UTC(now.getUTCFullYear(), month - 1, day, hours, minutes));
      if (reset.getTime() < now.getTime() - 31 * 86_400_000) reset = new Date(Date.UTC(now.getUTCFullYear() + 1, month - 1, day, hours, minutes));
      if (reset > now && (!latest || reset > latest)) latest = reset;
    }
  }
  return latest ? { resetsAt: latest.toISOString() } : undefined;
}
function usageDirExists(dir: string): boolean {
  try { return statSync(dir).isDirectory(); } catch { return false; }
}
export class QwenProvider implements UsageProvider {
  id = "qwen" as const;
  name = "Qwen";
  async isAvailable() { return usageDirExists(qwenUsageDir()); }
  async detect(): Promise<DetectionStatus> {
    const executablePath = await which("qwen");
    const available = await this.isAvailable();
    const version = executablePath ? parseVersionLine((await runCommand(executablePath, ["--version"], { timeoutMs: 5000 })).stdout) : undefined;
    return { provider: this.id, installed: Boolean(executablePath) || available, executablePath, version, usageAvailable: available, adapterMethod: ADAPTER_METHOD, notes: available ? ["Local Qwen Code usage directory found"] : ["Qwen Code usage directory not found"] };
  }
  async getUsage() { return this.refresh(); }
  async refresh(): Promise<ProviderUsage> {
    const plan = readQwenPlan();
    const base = { provider: this.id, displayName: this.name, plan: plan.tier, lastUpdated: isoNow(), source: "estimated" as const, adapterMethod: ADAPTER_METHOD };
    if (!await this.isAvailable()) return { ...base, available: false, limits: [], error: "Qwen Code usage directory not found." };
    try {
      const estimate = getQwenEstimate(plan);
      const exhausted = findQwenExhaustion();
      if (exhausted) {
        const resetsAt = exhausted.resetsAt;
        return { ...base, adapterMethod: "Qwen API reported the token-plan quota exhausted (429 insufficient_quota)", available: true, limits: [{ id: "monthly", name: "Monthly credits", unit: "credits", usedAmount: plan.monthlyCredits, remainingAmount: 0, limitAmount: plan.monthlyCredits, usedPercent: 100, remainingPercent: 0, resetsAt, periodDurationMs: Date.parse(estimate.windowEnd) - Date.parse(estimate.windowStart), resetDescription: formatCountdown(resetsAt) }] };
      }
      const usedAmount = Math.round(estimate.estimatedCredits);
      const usedPercent = Math.max(0, Math.min(100, estimate.estimatedCredits / plan.monthlyCredits * 100));
      return { ...base, available: true, limits: [{ id: "monthly", name: "Monthly credits", unit: "credits", usedAmount, remainingAmount: Math.max(0, Math.round(plan.monthlyCredits - estimate.estimatedCredits)), limitAmount: plan.monthlyCredits, usedPercent, remainingPercent: 100 - usedPercent, resetsAt: estimate.windowEnd, periodDurationMs: Date.parse(estimate.windowEnd) - Date.parse(estimate.windowStart), resetDescription: formatCountdown(estimate.windowEnd) }] };
    } catch (error) { return { ...base, available: false, limits: [], error: error instanceof Error ? error.message : "Unable to read Qwen usage logs." }; }
  }
}
export const qwenProvider = new QwenProvider();

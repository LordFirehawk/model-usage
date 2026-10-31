import { z } from "zod";
import { homedir } from "node:os";
import path from "node:path";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import {
  getLatestIngest,
  getLatestUsage,
  saveIngestEvent,
  saveLatestUsage,
} from "@/lib/db/repository";
import {
  formatCountdown,
  isoNow,
  parseVersionLine,
  pathExists,
  runCommand,
  which,
} from "@/lib/process";
import type { DetectionStatus, ProviderUsage, UsageLimit, UsageProvider } from "@/lib/types";
import {
  isLikelyAuthFailure,
  withAuthReauthNeeded,
} from "@/lib/providers/auth-prompt";
import {
  loadLiveAntigravityUsage,
  readAntigravityCredentials,
} from "@/lib/providers/antigravity-oauth";
import {
  PERSONAL_ACCOUNT_LABEL,
  isPersonalEmail,
} from "@/lib/personal-account";

const OfficialQuotaBucketSchema = z.object({
  remaining_fraction: z.number().optional(),
  remainingFraction: z.number().optional(),
  reset_time: z.string().optional(),
  resetTime: z.string().optional(),
  reset_in_seconds: z.number().optional(),
  resetInSeconds: z.number().optional(),
});

const StatuslineSchema = z.object({
  plan_tier: z.string().optional(),
  planTier: z.string().optional(),
  quota: z.record(z.string(), OfficialQuotaBucketSchema).optional(),
  model: z
    .object({
      display_name: z.string().optional(),
      id: z.string().optional(),
    })
    .optional(),
});

const ModelConfigSchema = z.object({
  label: z.string().optional(),
  quotaInfo: z
    .object({
      remainingFraction: z.number().optional(),
      resetTime: z.string().optional(),
    })
    .optional(),
});

const QuotaSummaryBucketSchema = z.object({
  bucketId: z.string().optional(),
  displayName: z.string().optional(),
  window: z.string().optional(),
  resetTime: z.string().optional(),
  description: z.string().optional(),
  remainingFraction: z.number().optional(),
  remaining: z
    .object({
      remainingFraction: z.number().optional(),
    })
    .optional(),
});

const RetrieveUserQuotaSummarySchema = z.object({
  groups: z
    .array(
      z.object({
        displayName: z.string().optional(),
        description: z.string().optional(),
        buckets: z.array(QuotaSummaryBucketSchema).optional(),
      }),
    )
    .optional(),
});

const GetUserStatusSchema = z.object({
  userStatus: z
    .object({
      planStatus: z
        .object({
          planInfo: z
            .object({
              planName: z.string().optional(),
              monthlyPromptCredits: z.number().optional(),
              monthlyFlowCredits: z.number().optional(),
            })
            .optional(),
          availablePromptCredits: z.number().optional(),
          availableFlowCredits: z.number().optional(),
        })
        .optional(),
      cascadeModelConfigData: z
        .object({
          clientModelConfigs: z.union([
            z.array(ModelConfigSchema),
            z.record(z.string(), ModelConfigSchema),
          ]).optional(),
        })
        .optional(),
    })
    .optional(),
});

const ADAPTER_METHOD =
  "Antigravity CLI Keychain OAuth retrieveUserQuotaSummary (IDE not required)";

function settingsPath(): string {
  return path.join(homedir(), ".gemini", "antigravity-cli", "settings.json");
}

function collectorScriptPath(): string {
  return path.join(process.cwd(), "scripts", "antigravity-statusline.sh");
}

export class AntigravityProvider implements UsageProvider {
  id = "antigravity" as const;
  name = "Antigravity";

  async isAvailable(): Promise<boolean> {
    if (await which("agy")) {
      return true;
    }
    const auth = await readAntigravityCredentials();
    return auth.ok;
  }

  async detect(): Promise<DetectionStatus> {
    const executablePath = await which("agy");
    const versionResult = executablePath
      ? await runCommand(executablePath, ["--version"], { timeoutMs: 5_000 })
      : undefined;
    const version = versionResult
      ? parseVersionLine(versionResult.stdout || versionResult.stderr)
      : undefined;
    const configured = await isCollectorConfigured();
    const auth = await readAntigravityCredentials();
    const latest = getLatestUsage("antigravity");
    const personalAuth =
      auth.ok &&
      (auth.credentials.email ? isPersonalEmail(auth.credentials.email) : true);

    return {
      provider: "antigravity",
      installed: Boolean(executablePath) || auth.ok,
      executablePath,
      version,
      authenticated: personalAuth,
      collectorConfigured: configured,
      usageAvailable: Boolean(latest?.available) || personalAuth,
      adapterMethod: ADAPTER_METHOD,
      notes: [
        personalAuth
          ? "Antigravity CLI Keychain tokens found — Refresh uses Cloud Code quota APIs without the IDE"
          : `Sign in with \`agy\` as ${PERSONAL_ACCOUNT_LABEL}. The Antigravity IDE does not need to stay open.`,
        configured
          ? "Status-line collector configured (optional backup)"
          : "Optional status-line collector can be configured from Settings",
      ],
      lastError: latest?.error ?? (auth.ok ? undefined : auth.error),
    };
  }

  async getUsage(): Promise<ProviderUsage> {
    const cached = getLatestUsage("antigravity");
    if (cached?.available && cached.source === "official-api") {
      return cached;
    }

    const live = await this.fromOAuth();
    if (live.available) {
      saveLatestUsage(live);
      return live;
    }

    const local = await this.tryLiveUserStatus();
    if (local?.available) {
      saveLatestUsage(local);
      return local;
    }

    const fromIngest = this.fromIngest();
    if (fromIngest?.available) {
      return fromIngest;
    }

    if (cached?.available) {
      return cached;
    }

    return live.available
      ? live
      : unavailable(
          live.error ??
            `Antigravity usage unavailable. Run \`agy\` once as ${PERSONAL_ACCOUNT_LABEL} — the IDE does not need to stay open.`,
        );
  }

  async refresh(): Promise<ProviderUsage> {
    const executable = await which("agy");
    const live = await this.fromOAuth();
    if (live.available) {
      saveLatestUsage(live);
      return live;
    }

    const local = await this.tryLiveUserStatus();
    if (local?.available) {
      saveLatestUsage(local);
      return local;
    }

    const fromIngest = this.fromIngest();
    if (fromIngest?.available) {
      saveLatestUsage(fromIngest);
      if (executable && live.needsReauth === true) {
        return withAuthReauthNeeded(fromIngest);
      }
      return {
        ...fromIngest,
        lastUpdated: isoNow(),
        error:
          fromIngest.error ??
          `${live.error ?? "Live Antigravity OAuth unavailable."} Showing status-line ingest instead.`,
      };
    }

    let unavailableUsage: ProviderUsage;
    if (
      !executable &&
      (live.needsReauth === true || isLikelyAuthFailure(live.error))
    ) {
      unavailableUsage = unavailable(
        "Antigravity is not configured on this machine. This card can remain unavailable, or install agy and sign in to enable it.",
      );
    } else if (live.needsReauth === true) {
      unavailableUsage = live;
    } else if (isLikelyAuthFailure(live.error)) {
      unavailableUsage = withAuthReauthNeeded(
        unavailable(
          live.error ??
            `Antigravity CLI login required (${PERSONAL_ACCOUNT_LABEL}). The IDE does not need to stay open.`,
        ),
      );
    } else {
      unavailableUsage = unavailable(
        live.error ??
          `Could not read Antigravity quota. Run \`agy\` once as ${PERSONAL_ACCOUNT_LABEL}.`,
      );
    }
    saveLatestUsage(unavailableUsage);
    return unavailableUsage;
  }

  async ingestRaw(raw: unknown): Promise<ProviderUsage> {
    saveIngestEvent("antigravity", raw);
    const usage = normalizeAntigravityStatusline(raw);
    // Prefer merging with live model quotas when possible
    const live = await this.tryLiveUserStatus();
    const merged = mergeUsages(live, usage);
    saveLatestUsage(merged);
    return merged;
  }

  private async fromOAuth(): Promise<ProviderUsage> {
    const result = await loadLiveAntigravityUsage();
    if (!result.ok) {
      const usage = unavailable(result.error);
      return result.unauthorized === true
        ? withAuthReauthNeeded(usage)
        : usage;
    }
    return normalizeRetrieveUserQuotaSummary(result.summary, result.plan);
  }

  private fromIngest(): ProviderUsage | undefined {
    const payload = getLatestIngest("antigravity");
    if (!payload) {
      return undefined;
    }
    return normalizeAntigravityStatusline(payload);
  }

  private async tryLiveUserStatus(): Promise<ProviderUsage | undefined> {
    try {
      const raw = await fetchLocalUserStatus();
      if (!raw) {
        return undefined;
      }
      return normalizeGetUserStatus(raw);
    } catch (error: unknown) {
      return unavailable(
        error instanceof Error
          ? error.message
          : "Failed to query Antigravity GetUserStatus.",
      );
    }
  }
}

export function sortAntigravityLimits(limits: UsageLimit[]): UsageLimit[] {
  return [...limits].sort((a, b) => {
    const getGroupOrder = (limit: UsageLimit): number => {
      const name = limit.name.toLowerCase();
      if (name === "gemini" || name.includes("gemini")) return 1;
      if (name.includes("claude")) return 2;
      if (name.includes("gpt")) return 3;
      if (name.includes("prompt")) return 4;
      if (name.includes("flow")) return 5;
      return 6;
    };
    const orderA = getGroupOrder(a);
    const orderB = getGroupOrder(b);
    if (orderA !== orderB) {
      return orderA - orderB;
    }
    return a.name.localeCompare(b.name);
  });
}

export function normalizeAntigravityStatusline(raw: unknown): ProviderUsage {
  const parsed = StatuslineSchema.safeParse(raw);
  const base = {
    provider: "antigravity" as const,
    displayName: "Antigravity",
    lastUpdated: isoNow(),
    source: "statusline" as const,
    adapterMethod: ADAPTER_METHOD,
  };

  if (!parsed.success) {
    return {
      ...base,
      limits: [],
      available: false,
      error: "Antigravity status payload failed validation.",
    };
  }

  const limits: UsageLimit[] = [];
  const quota = parsed.data.quota ?? {};
  for (const [key, bucket] of Object.entries(quota)) {
    limits.push(officialBucketToLimit(key, bucket));
  }

  if (limits.length === 0) {
    return {
      ...base,
      plan: parsed.data.plan_tier ?? parsed.data.planTier,
      limits: [],
      available: false,
      error: "Status payload received without quota buckets.",
    };
  }

  return {
    ...base,
    plan: parsed.data.plan_tier ?? parsed.data.planTier,
    limits: sortAntigravityLimits(limits),
    available: true,
  };
}

export function normalizeRetrieveUserQuotaSummary(
  raw: unknown,
  plan?: string,
): ProviderUsage {
  const parsed = RetrieveUserQuotaSummarySchema.safeParse(raw);
  const base = {
    provider: "antigravity" as const,
    displayName: "Antigravity",
    lastUpdated: isoNow(),
    source: "official-api" as const,
    adapterMethod: ADAPTER_METHOD,
    plan,
  };

  if (!parsed.success || !parsed.data.groups || parsed.data.groups.length === 0) {
    return {
      ...base,
      limits: [],
      available: false,
      error: "Antigravity quota summary failed validation.",
    };
  }

  const limits: UsageLimit[] = [];
  for (const group of parsed.data.groups) {
    for (const bucket of group.buckets ?? []) {
      const id = bucket.bucketId;
      const remainingFraction =
        bucket.remainingFraction ?? bucket.remaining?.remainingFraction;
      if (!id || typeof remainingFraction !== "number") {
        continue;
      }
      limits.push(
        officialBucketToLimit(id, {
          remainingFraction,
          resetTime: bucket.resetTime,
        }),
      );
    }
  }

  if (limits.length === 0) {
    return {
      ...base,
      limits: [],
      available: false,
      error: "Antigravity quota summary had no remaining-fraction buckets.",
    };
  }

  return {
    ...base,
    limits: sortAntigravityLimits(limits),
    available: true,
  };
}

export function normalizeGetUserStatus(raw: unknown): ProviderUsage {
  const parsed = GetUserStatusSchema.safeParse(raw);
  const base = {
    provider: "antigravity" as const,
    displayName: "Antigravity",
    lastUpdated: isoNow(),
    source: "official-api" as const,
    adapterMethod: ADAPTER_METHOD,
  };

  if (!parsed.success || !parsed.data.userStatus) {
    return {
      ...base,
      limits: [],
      available: false,
      error: "GetUserStatus response failed validation.",
    };
  }

  const planStatus = parsed.data.userStatus.planStatus;
  const planName = planStatus?.planInfo?.planName;
  const limits: UsageLimit[] = [];

  const configs = planStatus
    ? parsed.data.userStatus.cascadeModelConfigData?.clientModelConfigs
    : undefined;

  const list = Array.isArray(configs)
    ? configs
    : configs
      ? Object.values(configs)
      : [];

  for (const model of list) {
    if (!model.label || !model.quotaInfo) {
      continue;
    }
    const remainingFraction = model.quotaInfo.remainingFraction;
    if (typeof remainingFraction !== "number") {
      continue;
    }
    const remainingPercent = roundPercent(remainingFraction * 100);
    const usedPercent = roundPercent(100 - remainingPercent);
    const resetsAt = model.quotaInfo.resetTime
      ? new Date(model.quotaInfo.resetTime).toISOString()
      : undefined;
    const family = modelFamilyName(model.label);
    const id = `model:${slug(family)}`;
    const existing = limits.find((limit) => limit.id === id);
    if (existing) {
      // Keep the tighter bottleneck across effort variants of the same model.
      if (
        typeof existing.remainingPercent === "number" &&
        remainingPercent < existing.remainingPercent
      ) {
        existing.remainingPercent = remainingPercent;
        existing.usedPercent = usedPercent;
        existing.resetsAt = resetsAt;
        existing.resetDescription = formatCountdown(resetsAt);
      }
      continue;
    }
    limits.push({
      id,
      name: family,
      usedPercent,
      remainingPercent,
      unit: "percentage",
      resetsAt,
      resetDescription: formatCountdown(resetsAt),
    });
  }

  const monthlyPrompt = planStatus?.planInfo?.monthlyPromptCredits;
  const availablePrompt = planStatus?.availablePromptCredits;
  if (typeof monthlyPrompt === "number" && typeof availablePrompt === "number") {
    limits.push({
      id: "prompt-credits",
      name: "Prompt credits",
      usedAmount: Math.max(0, monthlyPrompt - availablePrompt),
      remainingAmount: availablePrompt,
      limitAmount: monthlyPrompt,
      unit: "credits",
      remainingPercent: monthlyPrompt > 0 ? (availablePrompt / monthlyPrompt) * 100 : undefined,
      usedPercent:
        monthlyPrompt > 0
          ? ((monthlyPrompt - availablePrompt) / monthlyPrompt) * 100
          : undefined,
    });
  }

  const monthlyFlow = planStatus?.planInfo?.monthlyFlowCredits;
  const availableFlow = planStatus?.availableFlowCredits;
  if (typeof monthlyFlow === "number" && typeof availableFlow === "number") {
    limits.push({
      id: "flow-credits",
      name: "Flow credits",
      usedAmount: Math.max(0, monthlyFlow - availableFlow),
      remainingAmount: availableFlow,
      limitAmount: monthlyFlow,
      unit: "credits",
      remainingPercent: monthlyFlow > 0 ? (availableFlow / monthlyFlow) * 100 : undefined,
      usedPercent:
        monthlyFlow > 0
          ? ((monthlyFlow - availableFlow) / monthlyFlow) * 100
          : undefined,
    });
  }

  if (limits.length === 0) {
    return {
      ...base,
      plan: planName,
      limits: [],
      available: false,
      error:
        "GetUserStatus succeeded but no model quotas or credits were present.",
    };
  }

  return {
    ...base,
    plan: planName,
    limits: sortAntigravityLimits(limits),
    available: true,
  };
}

function officialBucketToLimit(
  key: string,
  bucket: z.infer<typeof OfficialQuotaBucketSchema>,
): UsageLimit {
  const remainingFraction =
    bucket.remaining_fraction ?? bucket.remainingFraction ?? 0;
  const remainingPercent = roundPercent(remainingFraction * 100);
  const usedPercent = roundPercent(100 - remainingPercent);
  const resetTime = bucket.reset_time ?? bucket.resetTime;
  const resetInSeconds = bucket.reset_in_seconds ?? bucket.resetInSeconds;
  const resetsAt = resetTime ? new Date(resetTime).toISOString() : undefined;
  const resetDescription =
    typeof resetInSeconds === "number" && resetInSeconds > 0
      ? formatSeconds(resetInSeconds)
      : formatCountdown(resetsAt);

  return {
    id: key,
    name: prettyQuotaKey(key),
    usedPercent,
    remainingPercent,
    unit: "percentage",
    resetsAt,
    resetDescription,
  };
}

function prettyQuotaKey(key: string): string {
  const map: Record<string, string> = {
    "gemini-5h": "Gemini 5 hour",
    "gemini-weekly": "Gemini weekly",
    "gemini-argon-wtu-weekly": "Gemini 4 Argon weekly",
    "3p-5h": "Claude + GPT 5 hour",
    "3p-weekly": "Claude + GPT weekly",
  };
  return map[key] ?? key;
}

function formatSeconds(seconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(seconds / 60));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function modelFamilyName(label: string): string {
  const clean = label.replace(/\s*\((?:High|Medium|Low|Thinking)\)\s*$/i, "").trim();
  if (/^gemini/i.test(clean)) {
    return "Gemini";
  }
  return clean;
}

function roundPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function mergeUsages(
  live: ProviderUsage | undefined,
  statusline: ProviderUsage,
): ProviderUsage {
  if (!live?.available) {
    return statusline;
  }
  if (!statusline.available) {
    return live;
  }
  const byId = new Map<string, UsageLimit>();
  for (const limit of live.limits) {
    byId.set(limit.id, limit);
  }
  for (const limit of statusline.limits) {
    byId.set(limit.id, limit);
  }
  return {
    ...live,
    plan: statusline.plan ?? live.plan,
    limits: sortAntigravityLimits([...byId.values()]),
    lastUpdated: isoNow(),
    source: "official-api",
  };
}

function unavailable(error: string): ProviderUsage {
  return {
    provider: "antigravity",
    displayName: "Antigravity",
    limits: [],
    available: false,
    lastUpdated: isoNow(),
    source: "official-api",
    adapterMethod: ADAPTER_METHOD,
    error,
  };
}

async function fetchLocalUserStatus(): Promise<unknown | undefined> {
  const { execFileSync } = await import("node:child_process");
  const ps = execFileSync("ps", ["-axww", "-o", "pid=,args="], {
    encoding: "utf8",
    maxBuffer: 5 * 1024 * 1024,
  });

  const candidates: Array<{ pid: string; csrf: string }> = [];
  for (const line of ps.split("\n")) {
    if (!line.includes("language_server") || !line.includes("csrf_token")) {
      continue;
    }
    const pid = line.trim().split(/\s+/)[0];
    const tokenIdx = line.indexOf("--csrf_token");
    if (!pid || tokenIdx < 0) {
      continue;
    }
    const after = line.slice(tokenIdx + "--csrf_token".length).trim();
    const csrf = after.split(/\s+/)[0];
    if (pid && csrf) {
      candidates.push({ pid, csrf });
    }
  }

  for (const candidate of candidates) {
    let lsof = "";
    try {
      lsof = execFileSync(
        "lsof",
        ["-nP", "-p", candidate.pid, "-a", "-iTCP", "-sTCP:LISTEN"],
        { encoding: "utf8" },
      );
    } catch {
      continue;
    }
    const ports = [...lsof.matchAll(/(?:127\.0\.0\.1|localhost):(\d+)\s+\(LISTEN\)/g)].map(
      (m) => Number(m[1]),
    );
    for (const port of ports) {
      const result = await postGetUserStatus(port, candidate.csrf);
      if (result) {
        return result;
      }
    }
  }
  return undefined;
}

async function postGetUserStatus(
  port: number,
  csrf: string,
): Promise<unknown | undefined> {
  const https = await import("node:https");
  return new Promise((resolve) => {
    const req = https.request(
      {
        protocol: "https:",
        hostname: "127.0.0.1",
        port,
        path: "/exa.language_server_pb.LanguageServerService/GetUserStatus",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "X-Codeium-Csrf-Token": csrf,
        },
        rejectUnauthorized: false,
        timeout: 5_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            resolve(undefined);
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
          } catch {
            resolve(undefined);
          }
        });
      },
    );
    req.on("error", () => resolve(undefined));
    req.on("timeout", () => {
      req.destroy();
      resolve(undefined);
    });
    req.write("{}");
    req.end();
  });
}

async function isCollectorConfigured(): Promise<boolean> {
  try {
    const raw = await readFile(settingsPath(), "utf8");
    const settings = JSON.parse(raw) as { statusLine?: { command?: string } };
    const command = settings.statusLine?.command ?? "";
    return (
      command.includes("antigravity-statusline") || command.includes("ai-usage")
    );
  } catch {
    return false;
  }
}

export function antigravityStatuslineSnippet(): string {
  const script = collectorScriptPath();
  return JSON.stringify(
    {
      statusLine: {
        type: "command",
        command: script,
      },
    },
    null,
    2,
  );
}

export async function configureAntigravityStatusline(): Promise<{
  changed: boolean;
  backupPath?: string;
  message: string;
}> {
  const settings = settingsPath();
  const script = collectorScriptPath();
  await mkdir(path.dirname(settings), { recursive: true });

  let existing: Record<string, unknown> = {};
  let hadFile = false;
  if (await pathExists(settings)) {
    hadFile = true;
    existing = JSON.parse(await readFile(settings, "utf8")) as Record<string, unknown>;
  }

  const current = existing.statusLine as { command?: string } | undefined;
  if (current?.command === script) {
    return {
      changed: false,
      message: "Antigravity status-line collector already configured.",
    };
  }

  let backupPath: string | undefined;
  if (hadFile) {
    backupPath = `${settings}.bak.${Date.now()}`;
    await copyFile(settings, backupPath);
  }

  const next = {
    ...existing,
    statusLine: {
      type: "command",
      command: script,
    },
  };
  await writeFile(settings, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return {
    changed: true,
    backupPath,
    message: `Updated ${settings}${backupPath ? ` (backup: ${backupPath})` : ""}`,
  };
}

export const antigravityProvider = new AntigravityProvider();

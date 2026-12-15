import { z } from "zod";
import {
  clearIngestEvents,
  getLatestIngestMeta,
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
  unixSecondsToIso,
  which,
} from "@/lib/process";
import type { DetectionStatus, ProviderUsage, UsageLimit, UsageProvider } from "@/lib/types";
import {
  isLikelyAuthFailure,
  withAuthReauthNeeded,
} from "@/lib/providers/auth-prompt";
import { homedir } from "node:os";
import path from "node:path";
import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import {
  loadLiveClaudeUsage,
  readClaudeCredentials,
  resetsAtFromOAuthBlock,
  usedPercentFromOAuthBlock,
  type ClaudeOAuthUsage,
} from "@/lib/providers/claude-oauth";

const RateWindowSchema = z.object({
  used_percentage: z.number().optional(),
  usedPercentage: z.number().optional(),
  utilization: z.number().optional(),
  resets_at: z.union([z.number(), z.string()]).optional(),
  resetsAt: z.union([z.number(), z.string()]).optional(),
});

const ClaudeStatuslineSchema = z.object({
  rate_limits: z
    .object({
      five_hour: RateWindowSchema.optional(),
      seven_day: RateWindowSchema.optional(),
      fiveHour: RateWindowSchema.optional(),
      sevenDay: RateWindowSchema.optional(),
    })
    .optional(),
  rateLimits: z
    .object({
      five_hour: RateWindowSchema.optional(),
      seven_day: RateWindowSchema.optional(),
    })
    .optional(),
  model: z
    .object({
      display_name: z.string().optional(),
      id: z.string().optional(),
    })
    .optional(),
  account: z
    .object({
      plan: z.string().optional(),
      email: z.string().optional(),
    })
    .optional(),
});

import {
  PERSONAL_ACCOUNT_LABEL,
  PERSONAL_EMAIL,
  isPersonalEmail,
} from "@/lib/personal-account";

async function readClaudeCliAuthEmail(
  executable: string,
): Promise<string | undefined> {
  const result = await runCommand(executable, ["auth", "status"], {
    timeoutMs: 8_000,
  });
  const raw = `${result.stdout}\n${result.stderr}`.trim();
  if (!raw) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as { email?: unknown; loggedIn?: unknown };
    if (typeof parsed.email === "string" && parsed.email.trim()) {
      return parsed.email.trim().toLowerCase();
    }
  } catch {
    // Fall through to regex for non-JSON status output.
  }
  const match = /"email"\s*:\s*"([^"]+)"/i.exec(raw) ?? /email:\s*(\S+)/i.exec(raw);
  return match?.[1]?.trim().toLowerCase();
}

function isPersonalClaudeEmail(email: string | undefined): boolean {
  return isPersonalEmail(email);
}

const ADAPTER_METHOD =
  "Personal Claude CLI OAuth /api/oauth/usage (live) with status-line ingest fallback";

/** Known test fixture values — never treat these as live usage. */
function isFixturePayload(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }
  const payload = raw as {
    account?: { plan?: string };
    rate_limits?: {
      five_hour?: { used_percentage?: number };
      seven_day?: { used_percentage?: number };
    };
  };
  const five = payload.rate_limits?.five_hour?.used_percentage;
  const week = payload.rate_limits?.seven_day?.used_percentage;
  const plan = payload.account?.plan;
  return plan === "Max" && five === 23.5 && week === 41.2;
}

function settingsPath(): string {
  return path.join(homedir(), ".claude", "settings.json");
}

function collectorScriptPath(): string {
  return path.join(process.cwd(), "scripts", "claude-statusline.sh");
}

export class ClaudeProvider implements UsageProvider {
  id = "claude" as const;
  name = "Claude Code";

  async isAvailable(): Promise<boolean> {
    return Boolean(await which("claude"));
  }

  async detect(): Promise<DetectionStatus> {
    const executablePath = await which("claude");
    const versionResult = executablePath
      ? await runCommand(executablePath, ["--version"], { timeoutMs: 5_000 })
      : undefined;
    const version = versionResult
      ? parseVersionLine(versionResult.stdout || versionResult.stderr)
      : undefined;

    const configured = await isCollectorConfigured();
    const auth = await readClaudeCredentials();
    const cliEmail = executablePath
      ? await readClaudeCliAuthEmail(executablePath)
      : undefined;
    const personalCli = isPersonalClaudeEmail(cliEmail);
    const latest = getLatestUsage("claude");

    return {
      provider: "claude",
      installed: Boolean(executablePath),
      executablePath,
      version,
      authenticated: auth.ok && (cliEmail ? personalCli : true),
      collectorConfigured: configured,
      usageAvailable: Boolean(latest?.available) || auth.ok,
      adapterMethod: ADAPTER_METHOD,
      notes: [
        cliEmail
          ? personalCli
            ? `Personal Claude CLI signed in as ${cliEmail}`
            : `Claude CLI is signed in as ${cliEmail} (work) — reauthenticate with ${PERSONAL_ACCOUNT_LABEL}`
          : auth.ok
            ? "Claude Code OAuth credentials found — Refresh uses the live usage API"
            : `Personal Claude CLI login required (${PERSONAL_ACCOUNT_LABEL})`,
        "Claude desktop app on this machine is work-only — dashboard uses CLI credentials",
        configured
          ? "Status-line collector is configured in ~/.claude/settings.json"
          : "Optional: configure the status-line collector from Settings as a backup",
      ],
      lastError: latest?.error ?? (auth.ok ? undefined : auth.error),
    };
  }

  async getUsage(): Promise<ProviderUsage> {
    const cached = getLatestUsage("claude");
    if (cached?.available && cached.source === "official-api") {
      return cached;
    }

    const live = await this.fromOAuth();
    if (live.available) {
      saveLatestUsage(live);
      return live;
    }

    const fromIngest = this.fromIngestOnly();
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
            "No Claude usage yet. Run `claude auth login`, then refresh.",
        );
  }

  async refresh(): Promise<ProviderUsage> {
    const executable = await which("claude");
    if (executable) {
      const cliEmail = await readClaudeCliAuthEmail(executable);
      if (cliEmail && !isPersonalClaudeEmail(cliEmail)) {
        const usage = withAuthReauthNeeded(
          unavailable(
            `Claude CLI is signed in as ${cliEmail}; personal dashboard needs ${PERSONAL_ACCOUNT_LABEL}.`,
          ),
        );
        saveLatestUsage(usage);
        return usage;
      }
    }

    const live = await this.fromOAuth();
    if (live.available) {
      // Drop stale/fixture ingest so it cannot override live numbers later.
      clearIngestEvents("claude");
      saveLatestUsage(live);
      return live;
    }

    const fromIngest = this.fromIngestOnly();
    if (fromIngest?.available) {
      saveLatestUsage(fromIngest);
      if (executable && isLikelyAuthFailure(live.error)) {
        return withAuthReauthNeeded(fromIngest);
      }
      return {
        ...fromIngest,
        error:
          fromIngest.error ??
          `${live.error ?? "Live OAuth unavailable."} Showing status-line ingest instead.`,
      };
    }

    let unavailableUsage: ProviderUsage;
    if (!executable && isLikelyAuthFailure(live.error)) {
      unavailableUsage = unavailable(
        "Claude Code is not configured on this machine. This card can remain unavailable, or install Claude Code and sign in to enable it.",
      );
    } else if (isLikelyAuthFailure(live.error)) {
      unavailableUsage = withAuthReauthNeeded(
        unavailable(live.error ?? "Claude auth required."),
      );
    } else {
      unavailableUsage = unavailable(
        live.error ??
          "Claude Code is installed, but usage is unavailable. Run `claude auth login`, then refresh.",
      );
    }
    saveLatestUsage(unavailableUsage);
    return unavailableUsage;
  }

  async ingestRaw(raw: unknown): Promise<ProviderUsage> {
    if (isFixturePayload(raw)) {
      return unavailable(
        "Ignored Claude fixture payload. Use live OAuth refresh or a real status-line ingest.",
      );
    }
    saveIngestEvent("claude", raw);
    const usage = normalizeClaudePayload(raw);
    saveLatestUsage(usage);
    return usage;
  }

  private async fromOAuth(): Promise<ProviderUsage> {
    const result = await loadLiveClaudeUsage();
    if (!result.ok) {
      if (result.rateLimited === true) {
        const cached = getLatestUsage("claude");
        if (cached?.available === true) {
          return { ...cached, error: result.error };
        }
      }
      const usage = unavailable(result.error);
      return isLikelyAuthFailure(result.error)
        ? withAuthReauthNeeded(usage)
        : usage;
    }
    return normalizeClaudeOAuthUsage(result.data, result.plan);
  }

  private fromIngestOnly(): ProviderUsage | undefined {
    const meta = getLatestIngestMeta("claude");
    if (!meta) {
      return undefined;
    }
    if (isFixturePayload(meta.payload)) {
      clearIngestEvents("claude");
      return undefined;
    }

    const usage = normalizeClaudePayload(meta.payload);
    const ageMs = Date.now() - new Date(meta.receivedAt).getTime();
    const ageMinutes = Number.isFinite(ageMs) ? Math.floor(ageMs / 60_000) : undefined;

    if (usage.available && typeof ageMinutes === "number" && ageMinutes >= 30) {
      return {
        ...usage,
        lastUpdated: isoNow(),
        error: `Showing last Claude statusline ingest from ${ageMinutes}m ago. Keep Claude Code open with the collector configured for live updates.`,
      };
    }

    return {
      ...usage,
      lastUpdated: isoNow(),
    };
  }
}

export function normalizeClaudeOAuthUsage(
  data: ClaudeOAuthUsage,
  plan?: string,
): ProviderUsage {
  const base = {
    provider: "claude" as const,
    displayName: "Claude Code",
    lastUpdated: isoNow(),
    source: "official-api" as const,
    adapterMethod: ADAPTER_METHOD,
    plan: plan ? capitalizePlan(plan) : undefined,
  };

  const limits: UsageLimit[] = [];
  if (data.five_hour) {
    const used = usedPercentFromOAuthBlock(data.five_hour);
    if (typeof used === "number") {
      limits.push(
        percentLimit(
          "five_hour",
          "Current session",
          used,
          resetsAtFromOAuthBlock(data.five_hour),
        ),
      );
    }
  }
  if (data.seven_day) {
    const used = usedPercentFromOAuthBlock(data.seven_day);
    if (typeof used === "number") {
      limits.push(
        percentLimit(
          "seven_day",
          "Weekly",
          used,
          resetsAtFromOAuthBlock(data.seven_day),
        ),
      );
    }
  }
  if (data.seven_day_opus) {
    const used = usedPercentFromOAuthBlock(data.seven_day_opus);
    if (typeof used === "number") {
      limits.push(
        percentLimit(
          "seven_day_opus",
          "Weekly Opus",
          used,
          resetsAtFromOAuthBlock(data.seven_day_opus),
        ),
      );
    }
  }
  if (data.seven_day_sonnet) {
    const used = usedPercentFromOAuthBlock(data.seven_day_sonnet);
    if (typeof used === "number") {
      limits.push(
        percentLimit(
          "seven_day_sonnet",
          "Weekly Sonnet",
          used,
          resetsAtFromOAuthBlock(data.seven_day_sonnet),
        ),
      );
    }
  }
  if (data.extra_usage?.is_enabled) {
    const monthly = data.extra_usage.monthly_limit;
    const usedCredits = data.extra_usage.used_credits;
    if (typeof monthly === "number" && monthly > 0 && typeof usedCredits === "number") {
      const usedPercent = Math.max(0, Math.min(100, (usedCredits / monthly) * 100));
      limits.push({
        id: "extra_usage",
        name: "Extra usage",
        usedPercent,
        remainingPercent: Math.max(0, 100 - usedPercent),
        usedAmount: usedCredits,
        remainingAmount: Math.max(0, monthly - usedCredits),
        limitAmount: monthly,
        unit: "credits",
      });
    }
  }

  if (limits.length === 0) {
    return {
      ...base,
      limits: [],
      available: false,
      error: "Claude usage API returned no rate-limit windows for this account.",
    };
  }

  return {
    ...base,
    limits,
    available: true,
  };
}

export function normalizeClaudePayload(raw: unknown): ProviderUsage {
  const parsed = ClaudeStatuslineSchema.safeParse(raw);
  const base = {
    provider: "claude" as const,
    displayName: "Claude Code",
    lastUpdated: isoNow(),
    source: "statusline" as const,
    adapterMethod: ADAPTER_METHOD,
  };

  if (!parsed.success) {
    return {
      ...base,
      limits: [],
      available: false,
      error: "Claude status payload failed validation.",
    };
  }

  const rateLimits = parsed.data.rate_limits;
  const rateLimitsAlt = parsed.data.rateLimits;
  const five =
    rateLimits?.five_hour ??
    rateLimits?.fiveHour ??
    rateLimitsAlt?.five_hour;
  const week =
    rateLimits?.seven_day ??
    rateLimits?.sevenDay ??
    rateLimitsAlt?.seven_day;
  const limits: UsageLimit[] = [];

  if (five) {
    limits.push(windowToLimit("five_hour", "Current session", five));
  }
  if (week) {
    limits.push(windowToLimit("seven_day", "Weekly", week));
  }

  if (limits.length === 0) {
    return {
      ...base,
      plan: parsed.data.account?.plan,
      limits: [],
      available: false,
      error:
        "Status payload received, but rate_limits were missing. They appear for Claude.ai subscribers after the first API response.",
    };
  }

  return {
    ...base,
    plan: parsed.data.account?.plan,
    limits,
    available: true,
  };
}

function percentLimit(
  id: string,
  name: string,
  usedPercentRaw: number,
  resetsAt?: string,
): UsageLimit {
  const usedPercent = Math.max(0, Math.min(100, usedPercentRaw));
  const remainingPercent = Math.max(0, Math.min(100, 100 - usedPercent));
  return {
    id,
    name,
    usedPercent,
    remainingPercent,
    unit: "percentage",
    resetsAt,
    periodDurationMs: id === "five_hour" ? 5 * 3_600_000 : id.startsWith("seven_day") ? 7 * 86_400_000 : undefined,
    resetDescription: formatCountdown(resetsAt),
  };
}

function windowToLimit(
  id: string,
  name: string,
  window: z.infer<typeof RateWindowSchema>,
): UsageLimit {
  const used =
    window.used_percentage ?? window.usedPercentage ?? window.utilization ?? 0;
  const resetsRaw = window.resets_at ?? window.resetsAt;
  let resetsAt: string | undefined;
  if (typeof resetsRaw === "number") {
    resetsAt = unixSecondsToIso(resetsRaw);
  } else if (typeof resetsRaw === "string") {
    const asNumber = Number(resetsRaw);
    resetsAt = Number.isFinite(asNumber)
      ? unixSecondsToIso(asNumber)
      : new Date(resetsRaw).toISOString();
  }

  return percentLimit(id, name, used, resetsAt);
}

function capitalizePlan(plan: string): string {
  if (!plan) {
    return plan;
  }
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

function unavailable(error: string): ProviderUsage {
  return {
    provider: "claude",
    displayName: "Claude Code",
    limits: [],
    available: false,
    lastUpdated: isoNow(),
    source: "official-api",
    adapterMethod: ADAPTER_METHOD,
    error,
  };
}

async function isCollectorConfigured(): Promise<boolean> {
  try {
    const raw = await readFile(settingsPath(), "utf8");
    const settings = JSON.parse(raw) as { statusLine?: { command?: string } };
    const command = settings.statusLine?.command ?? "";
    return command.includes("claude-statusline") || command.includes("ai-usage");
  } catch {
    return false;
  }
}

export function claudeStatuslineSnippet(): string {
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

export async function configureClaudeStatusline(): Promise<{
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
    return { changed: false, message: "Claude status-line collector already configured." };
  }

  let backupPath: string | undefined;
  if (hadFile) {
    backupPath = `${settings}.bak.${Date.now()}`;
    await copyFile(settings, backupPath);
  }

  const next = {
    ...existing,
    statusLine: {
      ...(typeof current === "object" && current ? current : {}),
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

/**
 * Opens an interactive Claude Code CLI login for the configured personal account.
 * Never targets the Claude desktop IDE when it is configured as a work account.
 */
export async function startClaudeReauth(): Promise<{
  ok: boolean;
  message: string;
}> {
  const executable = await which("claude");
  if (!executable) {
    return {
      ok: false,
      message: "claude CLI not found on PATH. Install Claude Code CLI, then try again.",
    };
  }

  const personalEmail = PERSONAL_EMAIL;
  const loginArgs = [
    "auth",
    "login",
    "--claudeai",
    ...(personalEmail ? ["--email", personalEmail] : []),
  ];

  if (process.platform === "darwin") {
    // Keep Terminal open for the localhost OAuth callback.
    // Force the system browser via `open` — do not continue in Claude.app (work).
    const shellCommand = [
      "clear",
      'echo "AI Capacity — personal Claude CLI login"',
      `echo "Sign in as ${PERSONAL_ACCOUNT_LABEL}."`,
      'echo "Finish in the browser tab. Do NOT continue in the Claude desktop app (if it is a work account)."',
      "echo",
      "export BROWSER=/usr/bin/open",
      `${JSON.stringify(executable)} ${loginArgs.map((a) => JSON.stringify(a)).join(" ")}`,
      "echo",
      'echo "Done. Return to AI Capacity and hit Refresh."',
    ].join("; ");
    const appleScriptString = shellCommand
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');
    const result = await runCommand(
      "/usr/bin/osascript",
      [
        "-e",
        `tell application "Terminal" to do script "${appleScriptString}"`,
        "-e",
        'tell application "Terminal" to activate',
      ],
      { timeoutMs: 10_000 },
    );
    if (result.code !== 0) {
      return {
        ok: false,
        message:
          result.stderr.trim() ||
          `Could not open Terminal. Run: claude auth login --claudeai${personalEmail ? ` --email ${personalEmail}` : ""}`,
      };
    }
    return {
      ok: true,
      message:
        `Opened Terminal for personal Claude CLI login (${PERSONAL_ACCOUNT_LABEL}). Finish in the browser — do not use the Claude desktop app — then refresh.`,
    };
  }

  const { spawn } = await import("node:child_process");
  const child = spawn(executable, loginArgs, {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, BROWSER: process.env.BROWSER ?? "xdg-open" },
  });
  child.unref();
  return {
    ok: true,
    message:
      `Started personal Claude CLI login (${PERSONAL_ACCOUNT_LABEL}). Finish in the browser, then refresh this card.`,
  };
}

export const claudeProvider = new ClaudeProvider();

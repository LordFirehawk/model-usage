import { z } from "zod";
import type { ProviderUsage, UsageLimit } from "@/lib/types";
import {
  isLikelyAuthFailure,
  withAuthReauthNeeded,
} from "@/lib/providers/auth-prompt";
import { PERSONAL_ACCOUNT_LABEL } from "@/lib/personal-account";
import {
  formatCountdown,
  isoNow,
  parseVersionLine,
  runCommand,
  unixSecondsToIso,
  which,
  windowLabelFromMinutes,
} from "@/lib/process";
import type { DetectionStatus, UsageProvider } from "@/lib/types";

const RateLimitWindowSchema = z.object({
  usedPercent: z.number(),
  windowDurationMins: z.number().nullable().optional(),
  resetsAt: z.number().nullable().optional(),
});

const RateLimitSnapshotSchema = z.object({
  limitId: z.string().nullable().optional(),
  limitName: z.string().nullable().optional(),
  planType: z.string().nullable().optional(),
  primary: RateLimitWindowSchema.nullable().optional(),
  secondary: RateLimitWindowSchema.nullable().optional(),
  credits: z
    .object({
      hasCredits: z.boolean(),
      unlimited: z.boolean(),
      balance: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const ResetSummarySchema = z.object({
  availableCount: z.number().int().positive(),
  credits: z.array(z.object({
    status: z.string(),
    expiresAt: z.number().int().nonnegative().max(253402300799).nullable(),
  })).nullish().catch(null),
});

export function codexManualResets(raw: unknown, now = Date.now()): ProviderUsage["manualResets"] {
  const result = ResetSummarySchema.safeParse(raw);
  if (!result.success) return undefined;
  const { availableCount, credits } = result.data;
  const available = credits?.filter((credit) => credit.status === "available");
  if (available?.length !== availableCount) return { count: availableCount, expiries: [] };
  const active = available.filter(({ expiresAt }) => expiresAt === null || expiresAt * 1000 > now);
  if (active.length === 0) return undefined;
  const expiries = active.flatMap(({ expiresAt }) => expiresAt === null ? [] : [new Date(expiresAt * 1000).toISOString()]);
  return { count: active.length, expiries: expiries.sort() };
}

const RateLimitsResponseSchema = z.object({
  rateLimits: RateLimitSnapshotSchema,
  rateLimitResetCredits: z.unknown().optional(),
  rateLimitsByLimitId: z.record(z.string(), RateLimitSnapshotSchema).nullable().optional(),
});

const ADAPTER_METHOD =
  "Local Codex app-server JSON-RPC: account/rateLimits/read (detected via generate-json-schema)";

export class CodexProvider implements UsageProvider {
  id = "codex" as const;
  name = "Codex";

  async isAvailable(): Promise<boolean> {
    const detection = await this.detect();
    return detection.installed;
  }

  async detect(): Promise<DetectionStatus> {
    const executablePath = await which("codex");
    if (!executablePath) {
      return {
        provider: "codex",
        installed: false,
        usageAvailable: false,
        adapterMethod: ADAPTER_METHOD,
        notes: ["codex not found on PATH"],
      };
    }

    const versionResult = await runCommand(executablePath, ["--version"], {
      timeoutMs: 5_000,
    });
    const version = parseVersionLine(versionResult.stdout || versionResult.stderr);

    const login = await runCommand(executablePath, ["login", "status"], {
      timeoutMs: 8_000,
    });
    const authenticated =
      login.code === 0 && /logged in/i.test(`${login.stdout}\n${login.stderr}`);

    return {
      provider: "codex",
      installed: true,
      executablePath,
      version,
      authenticated,
      usageAvailable: authenticated,
      adapterMethod: ADAPTER_METHOD,
      notes: authenticated
        ? ["ChatGPT/Codex authentication detected"]
        : ["Codex is installed but not authenticated (`codex login`)"],
    };
  }

  async getUsage(): Promise<ProviderUsage> {
    return this.refresh();
  }

  async refresh(): Promise<ProviderUsage> {
    const detection = await this.detect();
    const base = {
      provider: "codex" as const,
      displayName: "Codex",
      lastUpdated: isoNow(),
      source: "local-cli" as const,
      adapterMethod: ADAPTER_METHOD,
      detectedVersion: detection.version,
    };

    if (!detection.installed || !detection.executablePath) {
      return {
        ...base,
        limits: [],
        available: false,
        error: "Codex CLI is not installed or not on PATH.",
      };
    }

    if (detection.authenticated === false) {
      return withAuthReauthNeeded({
        ...base,
        limits: [],
        available: false,
      });
    }

    try {
      const raw = await readCodexRateLimits(detection.executablePath);
      const parsed = RateLimitsResponseSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          ...base,
          limits: [],
          available: false,
          error:
            "Codex returned rate-limit data in an unexpected shape. Check /debug for details.",
        };
      }

      const snapshot =
        parsed.data.rateLimitsByLimitId?.codex ?? parsed.data.rateLimits;
      const limits = snapshotToLimits(snapshot);

      return {
        ...base,
        plan: snapshot.planType ?? undefined,
        manualResets: codexManualResets(parsed.data.rateLimitResetCredits),
        limits,
        available: limits.length > 0,
        error:
          limits.length === 0
            ? "Codex authenticated, but no rate-limit windows were returned."
            : undefined,
      };
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Failed to query Codex rate limits.";
      const usage: ProviderUsage = {
        ...base,
        limits: [],
        available: false,
        error: message,
      };
      return isLikelyAuthFailure(message)
        ? withAuthReauthNeeded(usage)
        : usage;
    }
  }
}

async function readCodexRateLimits(executable: string): Promise<unknown> {
  const { spawn } = await import("node:child_process");

  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["app-server", "--listen", "stdio://"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    let settled = false;
    let buffer = "";
    const timeout = setTimeout(() => {
      cleanup(new Error("Timed out waiting for Codex app-server rate limits."));
    }, 12_000);

    const cleanup = (error?: Error, value?: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      child.kill("SIGTERM");
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    };

    const send = (message: Record<string, unknown>): void => {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!line) {
          continue;
        }
        let message: unknown;
        try {
          message = JSON.parse(line) as unknown;
        } catch {
          continue;
        }
        if (
          typeof message === "object" &&
          message !== null &&
          "id" in message &&
          (message as { id?: number }).id === 1 &&
          "result" in message
        ) {
          send({
            jsonrpc: "2.0",
            id: 2,
            method: "account/rateLimits/read",
            params: {},
          });
          continue;
        }
        if (
          typeof message === "object" &&
          message !== null &&
          "id" in message &&
          (message as { id?: number }).id === 2
        ) {
          const msg = message as { result?: unknown; error?: { message?: string } };
          if (msg.error) {
            cleanup(
              new Error(msg.error.message ?? "Codex account/rateLimits/read failed."),
            );
            return;
          }
          cleanup(undefined, msg.result);
        }
      }
    });

    child.on("error", (error) => cleanup(error));
    child.on("exit", (code) => {
      if (!settled) {
        cleanup(new Error(`Codex app-server exited early (code ${code ?? "?"}).`));
      }
    });

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "ai-usage-dashboard", version: "0.1.0" },
        capabilities: {},
      },
    });
  });
}

function snapshotToLimits(
  snapshot: z.infer<typeof RateLimitSnapshotSchema>,
): UsageLimit[] {
  const limits: UsageLimit[] = [];

  if (snapshot.primary) {
    limits.push(windowToLimit("primary", snapshot.primary));
  }
  if (snapshot.secondary) {
    limits.push(windowToLimit("secondary", snapshot.secondary));
  }

  if (snapshot.credits?.hasCredits && !snapshot.credits.unlimited) {
    const balance = Number.parseFloat(snapshot.credits.balance ?? "");
    if (Number.isFinite(balance)) {
      limits.push({
        id: "credits",
        name: "Credits balance",
        remainingAmount: balance,
        unit: "credits",
        resetDescription: "Account credit balance",
      });
    }
  }

  return limits;
}

function windowToLimit(
  id: string,
  window: z.infer<typeof RateLimitWindowSchema>,
): UsageLimit {
  const usedPercent = Math.max(0, Math.min(100, window.usedPercent));
  const remainingPercent = Math.max(0, Math.min(100, 100 - usedPercent));
  const resetsAt = unixSecondsToIso(window.resetsAt ?? undefined);
  return {
    id,
    name: windowLabelFromMinutes(window.windowDurationMins ?? undefined),
    periodDurationMs: window.windowDurationMins ? window.windowDurationMins * 60_000 : undefined,
    usedPercent,
    remainingPercent,
    unit: "percentage",
    resetsAt,
    resetDescription: formatCountdown(resetsAt),
  };
}

/**
 * Opens an interactive Codex CLI ChatGPT login for the configured personal account.
 * Expired ChatGPT sessions still report `codex login status` as logged in, so this
 * logs out first, then starts a fresh browser login.
 */
export async function startCodexReauth(): Promise<{
  ok: boolean;
  message: string;
}> {
  const executable = await which("codex");
  if (!executable) {
    return {
      ok: false,
      message: "codex CLI not found on PATH. Install Codex, then try again.",
    };
  }

  const quoted = JSON.stringify(executable);
  const loginCommand = `${quoted} logout; ${quoted} login`;

  if (process.platform === "darwin") {
    const shellCommand = [
      "clear",
      'echo "AI Capacity — personal Codex CLI login"',
      `echo "Sign in as ${PERSONAL_ACCOUNT_LABEL}."`,
      'echo "Finish in the browser tab. Use your personal ChatGPT account."',
      "echo",
      "export BROWSER=/usr/bin/open",
      loginCommand,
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
          "Could not open Terminal. Run: codex logout && codex login",
      };
    }
    return {
      ok: true,
      message: `Opened Terminal for personal Codex CLI login (${PERSONAL_ACCOUNT_LABEL}). Finish in the browser, then refresh.`,
    };
  }

  const { spawn } = await import("node:child_process");
  const child = spawn("/bin/sh", ["-c", loginCommand], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, BROWSER: process.env.BROWSER ?? "xdg-open" },
  });
  child.unref();
  return {
    ok: true,
    message: `Started personal Codex CLI login (${PERSONAL_ACCOUNT_LABEL}). Finish in the browser, then refresh this card.`,
  };
}

export const codexProvider = new CodexProvider();

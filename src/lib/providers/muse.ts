import { z } from "zod";
import type { ProviderUsage, UsageLimit, UsageProvider } from "@/lib/types";
import {
  isLikelyAuthFailure,
  withAuthReauthNeeded,
} from "@/lib/providers/auth-prompt";
import {
  formatCountdown,
  isoNow,
  parseVersionLine,
  runCommand,
  which,
} from "@/lib/process";
import type { DetectionStatus } from "@/lib/types";

const MuseWindowSchema = z.object({
  usedPercent: z.number(),
  resetsAtMs: z.number(),
});

const MuseAllowanceSchema = z.object({
  tier: z.string(),
  window: MuseWindowSchema,
  weekly: MuseWindowSchema,
  asOfMs: z.number().optional(),
  source: z.string().optional(),
});

const MuseUsageResponseSchema = z.object({
  schemaVersion: z.number().optional(),
  allowance: MuseAllowanceSchema.nullable(),
  reason: z.string().nullable().optional(),
  hint: z.string().nullable().optional(),
});

const ADAPTER_METHOD =
  "Local Muse CLI `muse usage --json` allowance";

export class MuseProvider implements UsageProvider {
  id = "muse" as const;
  name = "Muse";

  async isAvailable(): Promise<boolean> {
    const detection = await this.detect();
    return detection.installed;
  }

  async detect(): Promise<DetectionStatus> {
    const executablePath = await which("muse");
    if (!executablePath) {
      return {
        provider: "muse",
        installed: false,
        usageAvailable: false,
        adapterMethod: ADAPTER_METHOD,
        notes: ["muse not found on PATH"],
      };
    }

    const versionResult = await runCommand(executablePath, ["--version"], {
      timeoutMs: 5_000,
    });
    const version = parseVersionLine(versionResult.stdout || versionResult.stderr);

    const probe = await runCommand(executablePath, ["usage", "--json"], {
      timeoutMs: 8_000,
    });
    const parsed = parseMuseJson(probe.stdout);
    if (parsed.success && parsed.allowance) {
      return {
        provider: "muse",
        installed: true,
        executablePath,
        version,
        authenticated: true,
        usageAvailable: true,
        adapterMethod: ADAPTER_METHOD,
        notes: ["Muse subscription allowance detected"],
      };
    }
    if (parsed.success && !parsed.allowance) {
      const explainer = parsed.hint ?? parsed.reason;
      const needsReauth = isMuseAuthFailure(parsed.reason, parsed.hint);
      return {
        provider: "muse",
        installed: true,
        executablePath,
        version,
        authenticated: needsReauth ? false : undefined,
        usageAvailable: false,
        adapterMethod: ADAPTER_METHOD,
        notes: [
          explainer
            ? `Muse allowance unavailable: ${explainer}`
            : "Muse did not report allowance data.",
        ],
      };
    }
    return {
      provider: "muse",
      installed: true,
      executablePath,
      version,
      authenticated: undefined,
      usageAvailable: false,
      adapterMethod: ADAPTER_METHOD,
      notes: ["Muse usage probe did not return parseable JSON."],
    };
  }

  async getUsage(): Promise<ProviderUsage> {
    return this.refresh();
  }

  async refresh(): Promise<ProviderUsage> {
    const detection = await this.detect();
    const base = {
      provider: "muse" as const,
      displayName: "Muse",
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
        error: "Muse CLI is not installed or not on PATH.",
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
      const result = await runCommand(detection.executablePath, ["usage", "--json"], {
        timeoutMs: 8_000,
      });
      return normalizeMuseUsage(result.stdout, base);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Failed to query Muse usage.";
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

/**
 * Parse `muse usage --json` stdout. Accepts the raw string or the already
 * parsed object so tests can pass either.
 */
export function parseMuseUsageJson(
  raw: unknown,
): { success: true; data: z.infer<typeof MuseUsageResponseSchema> } | { success: false } {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return { success: false };
    }
  }
  const parsed = MuseUsageResponseSchema.safeParse(value);
  if (!parsed.success) {
    return { success: false };
  }
  return { success: true, data: parsed.data };
}

function parseMuseJson(raw: string): { success: boolean; allowance: boolean; reason?: string; hint?: string } {
  const parsed = parseMuseUsageJson(raw);
  if (!parsed.success) {
    return { success: false, allowance: false };
  }
  return {
    success: true,
    allowance: parsed.data.allowance !== null,
    reason: parsed.data.reason ?? undefined,
    hint: parsed.data.hint ?? undefined,
  };
}

export function normalizeMuseUsage(
  raw: unknown,
  base?: { lastUpdated?: string; detectedVersion?: string },
): ProviderUsage {
  const resolvedBase = {
    provider: "muse" as const,
    displayName: "Muse",
    lastUpdated: base?.lastUpdated ?? isoNow(),
    source: "local-cli" as const,
    adapterMethod: ADAPTER_METHOD,
    detectedVersion: base?.detectedVersion,
  };
  const parsed = parseMuseUsageJson(raw);
  if (!parsed.success) {
    return {
      ...resolvedBase,
      limits: [],
      available: false,
      error: "Muse returned usage data in an unexpected shape.",
    };
  }
  const { allowance, reason, hint } = parsed.data;
  if (!allowance) {
    const explainer = hint ?? reason;
    const usage: ProviderUsage = {
      ...resolvedBase,
      limits: [],
      available: false,
      error: explainer ?? "Muse did not report allowance data.",
    };
    return isMuseAuthFailure(reason, hint)
      ? withAuthReauthNeeded(usage)
      : usage;
  }
  const limits = [
    windowToLimit("five_hour", "5 hour", allowance.window, 5 * 3_600_000),
    windowToLimit("weekly", "Weekly", allowance.weekly, 7 * 24 * 3_600_000),
  ];
  return {
    ...resolvedBase,
    plan: allowance.tier,
    limits,
    available: limits.length > 0,
    error: limits.length === 0 ? "Muse returned no allowance windows." : undefined,
  };
}

function isMuseAuthFailure(
  reason: string | null | undefined,
  hint: string | null | undefined,
): boolean {
  return [reason, hint].some(
    (value) =>
      typeof value === "string" &&
      isLikelyAuthFailure(value.replace(/[_-]+/g, " ")),
  );
}

function windowToLimit(
  id: string,
  name: string,
  window: z.infer<typeof MuseWindowSchema>,
  periodDurationMs: number,
): UsageLimit {
  const usedPercent = Math.max(0, Math.min(100, window.usedPercent));
  const remainingPercent = Math.max(0, Math.min(100, 100 - usedPercent));
  const resetsAt = Number.isFinite(window.resetsAtMs)
    ? new Date(window.resetsAtMs).toISOString()
    : undefined;
  return {
    id,
    name,
    periodDurationMs,
    usedPercent,
    remainingPercent,
    unit: "percentage",
    resetsAt,
    resetDescription: formatCountdown(resetsAt),
  };
}

/**
 * Opens an interactive Muse CLI login for the configured personal account.
 */
export async function startMuseReauth(): Promise<{
  ok: boolean;
  message: string;
}> {
  const executable = await which("muse");
  if (!executable) {
    return {
      ok: false,
      message: "muse CLI not found on PATH. Install Muse, then try again.",
    };
  }

  const quoted = JSON.stringify(executable);
  const loginCommand = `${quoted} login`;

  if (process.platform === "darwin") {
    const shellCommand = [
      "clear",
      'echo "AI Capacity — Muse CLI login"',
      'echo "Finish in the browser tab."',
      "echo",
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
          "Could not open Terminal. Run: muse login",
      };
    }
    return {
      ok: true,
      message: `Opened Terminal for Muse CLI login. Finish in the browser, then refresh.`,
    };
  }

  const { spawn } = await import("node:child_process");
  const child = spawn("/bin/sh", ["-c", loginCommand], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  });
  child.unref();
  return {
    ok: true,
    message: `Started Muse CLI login. Finish in the browser, then refresh this card.`,
  };
}

export const museProvider = new MuseProvider();

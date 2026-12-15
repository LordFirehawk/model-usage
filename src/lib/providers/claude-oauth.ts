import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { which } from "@/lib/process";
import {
  markProviderRateLimited,
  parseRetryAfterMs,
} from "@/lib/dashboard/refresh-policy";
import { PERSONAL_ACCOUNT_LABEL } from "@/lib/personal-account";

const execFileAsync = promisify(execFile);

const KEYCHAIN_SERVICE = "Claude Code-credentials";
const USAGE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage";
const OAUTH_BETA = "oauth-2025-04-20";

const LimitBlockSchema = z
  .object({
    utilization: z.number().nullable().optional(),
    used_percentage: z.number().nullable().optional(),
    usedPercentage: z.number().nullable().optional(),
    resets_at: z.union([z.string(), z.number()]).nullable().optional(),
    resetsAt: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .nullable()
  .optional();

export const ClaudeOAuthUsageSchema = z.object({
  five_hour: LimitBlockSchema,
  seven_day: LimitBlockSchema,
  seven_day_opus: LimitBlockSchema,
  seven_day_sonnet: LimitBlockSchema,
  extra_usage: z
    .object({
      is_enabled: z.boolean().optional(),
      monthly_limit: z.number().nullable().optional(),
      used_credits: z.number().nullable().optional(),
      utilization: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
});

export type ClaudeOAuthUsage = z.infer<typeof ClaudeOAuthUsageSchema>;

export type ClaudeCredentials = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  subscriptionType?: string;
};

export type ClaudeAuthResult =
  | { ok: true; credentials: ClaudeCredentials }
  | { ok: false; error: string };

export type ClaudeUsageFetchResult =
  | { ok: true; data: ClaudeOAuthUsage; plan?: string }
  | { ok: false; error: string; unauthorized?: boolean; rateLimited?: boolean };

function credentialsFilePath(): string {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude"), ".credentials.json");
}

function normalizeExpiresAt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  // Claude Code writes epoch ms; older tooling sometimes wrote seconds.
  return value >= 1e11 ? value : value * 1000;
}

function parseCredentialsJson(raw: string): ClaudeAuthResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      error: "Claude credentials are not valid JSON. Run `claude auth login`.",
    };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return {
      ok: false,
      error: "Claude credentials payload is empty. Run `claude auth login`.",
    };
  }

  const root = parsed as {
    claudeAiOauth?: Record<string, unknown>;
    accessToken?: unknown;
  };
  const oauth: Record<string, unknown> = root.claudeAiOauth ?? {
    accessToken: root.accessToken,
  };
  const accessToken =
    typeof oauth.accessToken === "string"
      ? oauth.accessToken
      : typeof oauth.access_token === "string"
        ? oauth.access_token
        : undefined;

  if (!accessToken || accessToken.length === 0) {
    return {
      ok: false,
      error: "No Claude Code OAuth access token found. Run `claude auth login`.",
    };
  }

  const refreshToken =
    typeof oauth.refreshToken === "string"
      ? oauth.refreshToken
      : typeof oauth.refresh_token === "string"
        ? oauth.refresh_token
        : undefined;
  const subscriptionType =
    typeof oauth.subscriptionType === "string"
      ? oauth.subscriptionType
      : typeof oauth.subscription_type === "string"
        ? oauth.subscription_type
        : undefined;

  return {
    ok: true,
    credentials: {
      accessToken,
      refreshToken,
      expiresAt: normalizeExpiresAt(oauth.expiresAt ?? oauth.expires_at),
      subscriptionType,
    },
  };
}

async function readKeychainCredentials(): Promise<ClaudeAuthResult> {
  if (process.platform !== "darwin") {
    return {
      ok: false,
      error: "Live Claude OAuth usage requires macOS Keychain credentials.",
    };
  }

  const account = process.env.USER ?? "";
  const attempts: string[][] = [
    // Prefer the default (often newer) entry without forcing account.
    ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
  ];
  if (account) {
    attempts.push([
      "find-generic-password",
      "-a",
      account,
      "-s",
      KEYCHAIN_SERVICE,
      "-w",
    ]);
  }
  // Claude Code has historically also written under account "root".
  attempts.push([
    "find-generic-password",
    "-a",
    "root",
    "-s",
    KEYCHAIN_SERVICE,
    "-w",
  ]);

  const candidates: ClaudeCredentials[] = [];
  const errors: string[] = [];

  for (const args of attempts) {
    try {
      const { stdout } = await execFileAsync("/usr/bin/security", args, {
        encoding: "utf8",
        timeout: 8_000,
      });
      const raw = stdout.trim();
      if (!raw) {
        continue;
      }
      const parsed = parseCredentialsJson(raw);
      if (parsed.ok) {
        candidates.push(parsed.credentials);
      } else {
        errors.push(parsed.error);
      }
    } catch {
      // Try next account/service variant.
    }
  }

  const withToken = candidates.filter((c) => c.accessToken.length > 0);
  if (withToken.length === 0) {
    return {
      ok: false,
      error:
        errors[0] ??
        "Claude Code is not logged in. Run `claude auth login`, then refresh.",
    };
  }

  const now = Date.now();
  const fresh = withToken.find(
    (c) => typeof c.expiresAt !== "number" || c.expiresAt > now + 30_000,
  );
  return { ok: true, credentials: fresh ?? withToken[0]! };
}

async function readFileCredentials(): Promise<ClaudeAuthResult> {
  try {
    const raw = await readFile(credentialsFilePath(), "utf8");
    return parseCredentialsJson(raw);
  } catch {
    return {
      ok: false,
      error: "No Claude credentials file found. Run `claude auth login`.",
    };
  }
}

export async function readClaudeCredentials(): Promise<ClaudeAuthResult> {
  const fromKeychain = await readKeychainCredentials();
  const fromFile = await readFileCredentials();
  const fresh = (auth: ClaudeAuthResult): boolean => auth.ok &&
    (auth.credentials.expiresAt === undefined || auth.credentials.expiresAt > Date.now() + 30_000);
  if (fresh(fromKeychain)) return fromKeychain;
  if (fresh(fromFile)) return fromFile;
  if (fromKeychain.ok) return fromKeychain;
  if (fromFile.ok) return fromFile;
  return fromKeychain;
}

async function resolveUserAgent(): Promise<string> {
  const executable = await which("claude");
  if (!executable) {
    return "claude-code/unknown";
  }
  try {
    const { stdout, stderr } = await execFileAsync(executable, ["--version"], {
      encoding: "utf8",
      timeout: 5_000,
    });
    const line = `${stdout}\n${stderr}`.trim().split("\n")[0] ?? "";
    const match = line.match(/(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/);
    return match?.[1] ? `claude-code/${match[1]}` : "claude-code/unknown";
  } catch {
    return "claude-code/unknown";
  }
}

export async function fetchClaudeOAuthUsage(
  accessToken: string,
): Promise<ClaudeUsageFetchResult> {
  try {
    const response = await fetch(USAGE_ENDPOINT, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "anthropic-beta": OAUTH_BETA,
        "User-Agent": await resolveUserAgent(),
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        unauthorized: true,
        error:
          `Claude OAuth token rejected. Sign in to the personal CLI account (${PERSONAL_ACCOUNT_LABEL}) with \`claude auth login --claudeai\`, then refresh.`,
      };
    }

    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(
        response.headers.get("retry-after"),
      );
      markProviderRateLimited("claude", retryAfterMs);
      return {
        ok: false,
        rateLimited: true,
        error:
          "Claude usage API rate-limited (HTTP 429). Showing the last snapshot. Wait a few minutes before refreshing again.",
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        error: `Claude usage API returned ${response.status} ${response.statusText}`,
      };
    }

    const json: unknown = await response.json();
    const parsed = ClaudeOAuthUsageSchema.safeParse(json);
    if (!parsed.success) {
      return {
        ok: false,
        error: "Claude usage API returned an unexpected payload shape.",
      };
    }

    return { ok: true, data: parsed.data };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Claude usage API request failed: ${message}` };
  }
}

export async function loadLiveClaudeUsage(): Promise<ClaudeUsageFetchResult> {
  const auth = await readClaudeCredentials();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  const expired =
    typeof auth.credentials.expiresAt === "number" &&
    auth.credentials.expiresAt <= Date.now() + 30_000;

  // Never refresh tokens ourselves — Claude Code's refresh tokens are single-use
  // and refreshing here would invalidate the CLI/desktop session.
  if (expired) {
    return {
      ok: false,
      unauthorized: true,
      error:
        `Claude Code OAuth token expired. Sign in to the personal CLI account (${PERSONAL_ACCOUNT_LABEL}) with \`claude auth login --claudeai\`, then refresh.`,
    };
  }

  const usage = await fetchClaudeOAuthUsage(auth.credentials.accessToken);
  if (usage.ok) {
    return { ...usage, plan: auth.credentials.subscriptionType };
  }
  if (usage.unauthorized) {
    const alternative = await readFileCredentials();
    if (alternative.ok && alternative.credentials.accessToken !== auth.credentials.accessToken &&
        (alternative.credentials.expiresAt === undefined || alternative.credentials.expiresAt > Date.now() + 30_000)) {
      const fallback = await fetchClaudeOAuthUsage(alternative.credentials.accessToken);
      if (fallback.ok) return { ...fallback, plan: alternative.credentials.subscriptionType };
      return fallback;
    }
  }
  return usage;
}

export function usedPercentFromOAuthBlock(
  block: NonNullable<z.infer<typeof LimitBlockSchema>>,
): number | undefined {
  const value =
    block.utilization ?? block.used_percentage ?? block.usedPercentage ?? undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.max(0, Math.min(100, value));
}

export function resetsAtFromOAuthBlock(
  block: NonNullable<z.infer<typeof LimitBlockSchema>>,
): string | undefined {
  const raw = block.resets_at ?? block.resetsAt;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw >= 1e11 ? raw : raw * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string" && raw.length > 0) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && /^\d+(\.\d+)?$/.test(raw.trim())) {
      const ms = asNumber >= 1e11 ? asNumber : asNumber * 1000;
      return new Date(ms).toISOString();
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return undefined;
}

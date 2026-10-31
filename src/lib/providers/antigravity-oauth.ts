import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  PERSONAL_ACCOUNT_LABEL,
  isPersonalEmail,
  normalizeEmail,
} from "@/lib/personal-account";

const execFileAsync = promisify(execFile);

const KEYCHAIN_SERVICE = "gemini";
const KEYCHAIN_ACCOUNT = "antigravity";
const GO_KEYRING_PREFIX = "go-keyring-base64:";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CLOUD_CODE_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";

/**
 * Antigravity installed-app OAuth client, embedded in the Antigravity CLI/app.
 * Installed-app client secrets are not confidential:
 * https://developers.google.com/identity/protocols/oauth2#installed
 */
const OAUTH_CLIENT_ID =
  "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
// Keep the client secret out of the repository. Installed-app credentials are
// not user tokens, but deployments may still choose to provide this locally.
const OAUTH_CLIENT_SECRET = process.env.AI_USAGE_ANTIGRAVITY_OAUTH_CLIENT_SECRET;

const KeyringTokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  token_type: z.string().optional(),
  expiry: z.union([z.string(), z.number()]).optional(),
  expiry_date: z.number().optional(),
  id_token: z.string().optional(),
});

const KeyringPayloadSchema = z.object({
  auth_method: z.string().optional(),
  token: KeyringTokenSchema,
});

const LoadCodeAssistSchema = z.object({
  currentTier: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
    })
    .optional(),
  paidTier: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
    })
    .optional(),
  cloudaicompanionProject: z.string().optional(),
});

const UserInfoSchema = z.object({
  email: z.string().optional(),
});

export type AntigravityCredentials = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  email?: string;
};

export type AntigravityAuthResult =
  | { ok: true; credentials: AntigravityCredentials }
  | { ok: false; error: string };

export type AntigravityOAuthUsageResult =
  | { ok: true; summary: unknown; plan?: string; email?: string }
  | { ok: false; error: string; unauthorized?: boolean };

function googleAccountsPath(): string {
  return path.join(homedir(), ".gemini", "google_accounts.json");
}

function parseExpiry(value: string | number | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value >= 1e11 ? value : value * 1000;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function emailFromJwt(token: string | undefined): string | undefined {
  if (!token) {
    return undefined;
  }
  const payload = token.split(".")[1];
  if (!payload) {
    return undefined;
  }
  try {
    const json = JSON.parse(
      Buffer.from(
        payload.replace(/-/g, "+").replace(/_/g, "/"),
        "base64",
      ).toString("utf8"),
    ) as { email?: unknown };
    return normalizeEmail(typeof json.email === "string" ? json.email : undefined);
  } catch {
    return undefined;
  }
}

function decodeKeyringSecret(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith(GO_KEYRING_PREFIX)) {
    const encoded = trimmed.slice(GO_KEYRING_PREFIX.length);
    const json = Buffer.from(encoded, "base64").toString("utf8");
    return JSON.parse(json) as unknown;
  }
  return JSON.parse(trimmed) as unknown;
}

function credentialsFromPayload(payload: unknown): AntigravityAuthResult {
  const wrapped = KeyringPayloadSchema.safeParse(payload);
  const direct = KeyringTokenSchema.safeParse(payload);
  const creds = wrapped.success
    ? wrapped.data.token
    : direct.success
      ? direct.data
      : undefined;
  if (!creds) {
    return {
      ok: false,
      error:
        "Antigravity Keychain credentials are not valid JSON. Run `agy` once and sign in.",
    };
  }
  return {
    ok: true,
    credentials: {
      accessToken: creds.access_token,
      refreshToken: creds.refresh_token,
      expiresAt: parseExpiry(creds.expiry) ?? parseExpiry(creds.expiry_date),
      email: emailFromJwt(creds.id_token),
    },
  };
}

async function readMacKeychainSecret(args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("/usr/bin/security", args, {
      encoding: "utf8",
      timeout: 8_000,
    });
    const raw = stdout.trim();
    return raw.length > 0 ? raw : undefined;
  } catch {
    return undefined;
  }
}

async function readLinuxSecret(service: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      "/usr/bin/secret-tool",
      ["lookup", "service", service],
      { encoding: "utf8", timeout: 8_000 },
    );
    const raw = stdout.trim();
    return raw.length > 0 ? raw : undefined;
  } catch {
    return undefined;
  }
}

function decodeCredentialsSecret(raw: string): AntigravityAuthResult {
  try {
    return credentialsFromPayload(decodeKeyringSecret(raw));
  } catch {
    return {
      ok: false,
      error: "Antigravity Secret Service credentials could not be decoded.",
    };
  }
}

async function readKeychainCredentials(): Promise<AntigravityAuthResult> {
  if (process.platform === "linux") {
    const raw = await readLinuxSecret(KEYCHAIN_SERVICE);
    if (raw) {
      return decodeCredentialsSecret(raw);
    }
    return {
      ok: false,
      error:
        `Antigravity CLI is not signed in. Run \`agy\` once as ${PERSONAL_ACCOUNT_LABEL} — the IDE does not need to stay open.`,
    };
  }

  if (process.platform !== "darwin") {
    return {
      ok: false,
      error: "Antigravity credential storage is unsupported on this platform.",
    };
  }

  const attempts = [
    ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
    ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
  ];

  const errors: string[] = [];
  for (const args of attempts) {
    const raw = await readMacKeychainSecret(args);
    if (!raw) {
      continue;
    }
    const parsed = decodeCredentialsSecret(raw);
    if (parsed.ok) {
      return parsed;
    }
    errors.push(parsed.error);
  }

  return {
    ok: false,
    error:
      errors[0] ??
      `Antigravity CLI is not signed in. Run \`agy\` once as ${PERSONAL_ACCOUNT_LABEL} — the IDE does not need to stay open.`
  };
}

async function readGoogleAccountsEmail(): Promise<string | undefined> {
  try {
    const raw = await readFile(googleAccountsPath(), "utf8");
    const parsed = JSON.parse(raw) as { active?: unknown };
    return normalizeEmail(typeof parsed.active === "string" ? parsed.active : undefined);
  } catch {
    return undefined;
  }
}

export async function readAntigravityCredentials(): Promise<AntigravityAuthResult> {
  const fromKeychain = await readKeychainCredentials();
  if (!fromKeychain.ok) {
    return fromKeychain;
  }
  const email =
    fromKeychain.credentials.email ?? (await readGoogleAccountsEmail());
  return {
    ok: true,
    credentials: {
      ...fromKeychain.credentials,
      email,
    },
  };
}

function isExpired(expiresAt: number | undefined): boolean {
  return typeof expiresAt === "number" && expiresAt <= Date.now() + 30_000;
}

async function refreshAccessToken(
  refreshToken: string,
): Promise<AntigravityAuthResult> {
  try {
    const body = new URLSearchParams({
      client_id: OAUTH_CLIENT_ID,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    if (OAUTH_CLIENT_SECRET) {
      body.set("client_secret", OAUTH_CLIENT_SECRET);
    }
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      return {
        ok: false,
        error:
          "Antigravity OAuth refresh failed. Run `agy` once and sign in, then refresh.",
      };
    }
    const parsed = KeyringTokenSchema.safeParse(json);
    if (!parsed.success) {
      return {
        ok: false,
        error: "Antigravity OAuth refresh returned an unexpected payload.",
      };
    }
    const expiresInValue =
      typeof json === "object" && json !== null
        ? (json as Record<string, unknown>).expires_in
        : undefined;
    const expiresIn = typeof expiresInValue === "number" ? expiresInValue : undefined;
    return {
      ok: true,
      credentials: {
        accessToken: parsed.data.access_token,
        refreshToken: parsed.data.refresh_token ?? refreshToken,
        expiresAt:
          typeof expiresIn === "number"
            ? Date.now() + expiresIn * 1000
            : parseExpiry(parsed.data.expiry),
        email: emailFromJwt(parsed.data.id_token),
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Antigravity OAuth refresh failed: ${message}` };
  }
}

async function fetchUserInfoEmail(accessToken: string): Promise<string | undefined> {
  try {
    const response = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return undefined;
    }
    const json: unknown = await response.json();
    const parsed = UserInfoSchema.safeParse(json);
    return normalizeEmail(parsed.success ? parsed.data.email : undefined);
  } catch {
    return undefined;
  }
}

function codeAssistPlatform(): string {
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? "DARWIN_ARM64" : "DARWIN_AMD64";
  }
  if (process.platform === "linux") {
    return process.arch === "arm64" ? "LINUX_ARM64" : "LINUX_AMD64";
  }
  return "WINDOWS_AMD64";
}

async function postCloudCode(
  method: string,
  accessToken: string,
  body: Record<string, unknown>,
): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${CLOUD_CODE_ENDPOINT}:${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      // Cloud Code requires a versioned CLI product token for the full quota catalog.
      "User-Agent": "antigravity/cli/1.2.14",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json: unknown = await response.json().catch(() => undefined);
  return { status: response.status, json };
}

async function resolveAccessToken(
  credentials: AntigravityCredentials,
): Promise<AntigravityAuthResult> {
  if (!isExpired(credentials.expiresAt)) {
    return { ok: true, credentials };
  }
  if (!credentials.refreshToken) {
    return {
      ok: false,
      error:
        "Antigravity OAuth token expired. Run `agy` once and sign in, then refresh.",
    };
  }
  const refreshed = await refreshAccessToken(credentials.refreshToken);
  if (!refreshed.ok) {
    return refreshed;
  }
  return {
    ok: true,
    credentials: {
      ...refreshed.credentials,
      email: refreshed.credentials.email ?? credentials.email,
    },
  };
}

export async function loadLiveAntigravityUsage(): Promise<AntigravityOAuthUsageResult> {
  const auth = await readAntigravityCredentials();
  if (!auth.ok) {
    return { ok: false, unauthorized: true, error: auth.error };
  }

  const resolved = await resolveAccessToken(auth.credentials);
  if (!resolved.ok) {
    return { ok: false, unauthorized: true, error: resolved.error };
  }

  const email =
    resolved.credentials.email ??
    (await fetchUserInfoEmail(resolved.credentials.accessToken)) ??
    auth.credentials.email;

  if (email && !isPersonalEmail(email)) {
    return {
      ok: false,
      unauthorized: true,
      error: `Antigravity CLI is signed in as ${email}; personal dashboard needs ${PERSONAL_ACCOUNT_LABEL}.`
    };
  }

  try {
    const [summaryResult, assistResult] = await Promise.all([
      postCloudCode("retrieveUserQuotaSummary", resolved.credentials.accessToken, {}),
      postCloudCode("loadCodeAssist", resolved.credentials.accessToken, {
        metadata: {
          ideType: "GEMINI_CLI",
          pluginType: "GEMINI",
          platform: codeAssistPlatform(),
        },
      }),
    ]);

    if (summaryResult.status === 401 || summaryResult.status === 403) {
      return {
        ok: false,
        unauthorized: true,
        error:
          "Antigravity OAuth token rejected. Run `agy` once and sign in, then refresh.",
      };
    }
    if (summaryResult.status < 200 || summaryResult.status >= 300) {
      return {
        ok: false,
        error: `Antigravity quota API returned ${summaryResult.status}.`,
      };
    }

    const assist = LoadCodeAssistSchema.safeParse(assistResult.json);
    const plan =
      assist.success
        ? assist.data.paidTier?.name ?? assist.data.currentTier?.name
        : undefined;

    return {
      ok: true,
      summary: summaryResult.json,
      plan,
      email,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Antigravity quota API request failed: ${message}` };
  }
}

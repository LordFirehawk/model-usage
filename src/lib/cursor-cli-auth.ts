import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  PERSONAL_EMAIL,
  isPersonalEmail,
  normalizeEmail,
} from "@/lib/personal-account";

const execFileAsync = promisify(execFile);
const OAUTH_TOKEN_URL = "https://api2.cursor.sh/oauth/token";
const CURSOR_OAUTH_CLIENT_ID = "KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB";
const CURSOR_API = "https://api2.cursor.sh/aiserver.v1.DashboardService";

export type CursorCliAuth = {
  accessToken: string;
  email: string;
  source: "cursor-cli-keychain";
};

async function readKeychainSecret(service: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      "security",
      ["find-generic-password", "-s", service, "-a", "cursor-user", "-w"],
      { timeout: 5_000 },
    );
    const value = stdout.trim();
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

async function readCliConfigEmail(): Promise<string | undefined> {
  try {
    const raw = await readFile(
      path.join(homedir(), ".cursor", "cli-config.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as {
      authInfo?: { email?: unknown };
    };
    return normalizeEmail(
      typeof parsed.authInfo?.email === "string"
        ? parsed.authInfo.email
        : undefined,
    );
  } catch {
    return undefined;
  }
}

function jwtLooksExpired(token: string, skewSeconds = 60): boolean {
  try {
    const payload = token.split(".")[1];
    if (!payload) {
      return false;
    }
    const json = JSON.parse(
      Buffer.from(
        payload.replace(/-/g, "+").replace(/_/g, "/"),
        "base64",
      ).toString("utf8"),
    ) as { exp?: unknown };
    if (typeof json.exp !== "number") {
      return false;
    }
    return json.exp <= Math.floor(Date.now() / 1000) + skewSeconds;
  } catch {
    return false;
  }
}

async function tryRefreshAccessToken(
  refreshToken: string,
): Promise<string | undefined> {
  try {
    const response = await fetch(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: CURSOR_OAUTH_CLIENT_ID,
        refresh_token: refreshToken,
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      return undefined;
    }
    const json: unknown = await response.json();
    if (typeof json !== "object" || json === null) {
      return undefined;
    }
    const record = json as Record<string, unknown>;
    if (record.shouldLogout === true) {
      return undefined;
    }
    const access =
      typeof record.access_token === "string" ? record.access_token.trim() : "";
    return access.length > 0 ? access : undefined;
  } catch {
    return undefined;
  }
}

export async function postCursorDashboardWithToken(
  token: string,
  method: string,
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(`${CURSOR_API}/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: "https://cursor.com",
        "User-Agent": "AI-Capacity-Local/1.0",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!response.ok) {
      return undefined;
    }
    const json: unknown = await response.json();
    return typeof json === "object" && json !== null
      ? (json as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Personal Cursor CLI session (personal-account).
 * Tokens come from macOS Keychain services written by `cursor-agent login`.
 */
export async function resolveCursorCliAuth(): Promise<
  | { ok: true; auth: CursorCliAuth }
  | { ok: false; reason: string }
> {
  const configEmail = await readCliConfigEmail();
  let accessToken = await readKeychainSecret("cursor-access-token");
  const refreshToken = await readKeychainSecret("cursor-refresh-token");

  if (!accessToken && !refreshToken) {
    return {
      ok: false,
      reason: `Cursor CLI is not signed in. Reauthenticate as ${PERSONAL_EMAIL}.`,
    };
  }

  if ((!accessToken || jwtLooksExpired(accessToken)) && refreshToken) {
    const refreshed = await tryRefreshAccessToken(refreshToken);
    if (refreshed) {
      accessToken = refreshed;
    }
  }

  if (!accessToken) {
    return {
      ok: false,
      reason: `Cursor CLI session expired. Reauthenticate as ${PERSONAL_EMAIL}.`,
    };
  }

  const me = await postCursorDashboardWithToken(accessToken, "GetMe");
  const apiEmail = normalizeEmail(
    typeof me?.email === "string" ? me.email : undefined,
  );
  const email = apiEmail ?? configEmail;

  if (!email) {
    return {
      ok: false,
      reason: `Cursor CLI token is invalid. Reauthenticate as ${PERSONAL_EMAIL}.`,
    };
  }

  if (!isPersonalEmail(email) || email !== PERSONAL_EMAIL.toLowerCase()) {
    return {
      ok: false,
      reason: `Cursor CLI is signed in as ${email}; personal dashboard needs ${PERSONAL_EMAIL}.`,
    };
  }

  // Refuse team-linked sessions for the personal card.
  const teamId =
    typeof me?.teamId === "number"
      ? me.teamId
      : typeof me?.teamId === "string"
        ? Number(me.teamId)
        : 0;
  if (Number.isFinite(teamId) && teamId > 0) {
    return {
      ok: false,
      reason:
        "Cursor CLI session is linked to a team. Personal card requires a personal Pro CLI login.",
    };
  }

  return {
    ok: true,
    auth: {
      accessToken,
      email,
      source: "cursor-cli-keychain",
    },
  };
}

export async function readCursorCliAuthEmail(): Promise<string | undefined> {
  const resolved = await resolveCursorCliAuth();
  if (resolved.ok) {
    return resolved.auth.email;
  }
  return readCliConfigEmail();
}

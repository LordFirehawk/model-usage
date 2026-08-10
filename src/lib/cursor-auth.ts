import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";

const OAUTH_TOKEN_URL = "https://api2.cursor.sh/oauth/token";
/** Public Cursor IDE OAuth client id used by community tools / Cursor itself. */
const CURSOR_OAUTH_CLIENT_ID = "KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB";

export type CursorProfileKind = "personal" | "work";

export type CursorAuthSnapshot = {
  profileKind: CursorProfileKind;
  profileDirName: string;
  stateDbPath: string;
  email?: string;
  membershipType?: string;
  accessToken: string;
};

function supportRoot(): string {
  return path.join(homedir(), "Library/Application Support");
}

function stateDbForProfile(profileDirName: string): string {
  return path.join(
    supportRoot(),
    profileDirName,
    "User/globalStorage/state.vscdb",
  );
}

/** Work (Cursor) tab: Cursor IDE sessions for work-team team. */
const WORK_PROFILE_CANDIDATES = ["Cursor", "Cursor-Work"] as const;

function readItem(dbPath: string, key: string): string | undefined {
  let db: Database.Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const row = db
      .prepare(`SELECT value FROM ItemTable WHERE key = ?`)
      .get(key) as { value: string | null } | undefined;
    const value = row?.value?.trim();
    return value && value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

function jwtExpSeconds(token: string): number | undefined {
  try {
    const payload = token.split(".")[1];
    if (!payload) {
      return undefined;
    }
    const json = JSON.parse(
      Buffer.from(
        payload.replace(/-/g, "+").replace(/_/g, "/"),
        "base64",
      ).toString("utf8"),
    ) as { exp?: unknown };
    return typeof json.exp === "number" ? json.exp : undefined;
  } catch {
    return undefined;
  }
}

function tokenLooksExpired(token: string, skewSeconds = 60): boolean {
  const exp = jwtExpSeconds(token);
  if (exp === undefined) {
    return false;
  }
  return exp <= Math.floor(Date.now() / 1000) + skewSeconds;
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

async function tokenWorks(accessToken: string): Promise<boolean> {
  try {
    const response = await fetch(
      "https://api2.cursor.sh/aiserver.v1.DashboardService/GetMe",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
          Origin: "https://cursor.com",
          "User-Agent": "AI-Capacity-Local/1.0",
        },
        body: "{}",
        cache: "no-store",
      },
    );
    if (!response.ok) {
      return false;
    }
    const json: unknown = await response.json();
    if (typeof json !== "object" || json === null) {
      return false;
    }
    const record = json as Record<string, unknown>;
    return typeof record.email === "string" || typeof record.userId === "number";
  } catch {
    return false;
  }
}

function readAuthFromProfile(
  profileKind: CursorProfileKind,
  profileDirName: string,
):
  | (Omit<CursorAuthSnapshot, "accessToken"> & {
      accessToken?: string;
      refreshToken?: string;
    })
  | undefined {
  const stateDbPath = stateDbForProfile(profileDirName);
  if (!existsSync(stateDbPath)) {
    return undefined;
  }
  const accessToken = readItem(stateDbPath, "cursorAuth/accessToken");
  if (!accessToken) {
    return undefined;
  }
  return {
    profileKind,
    profileDirName,
    stateDbPath,
    email: readItem(stateDbPath, "cursorAuth/cachedEmail"),
    membershipType: readItem(stateDbPath, "cursorAuth/stripeMembershipType"),
    accessToken,
    refreshToken: readItem(stateDbPath, "cursorAuth/refreshToken"),
  };
}

/**
 * Resolve a Cursor IDE auth session for work/team usage.
 * Personal dashboard Cursor usage uses Cursor CLI keychain instead
 * (`resolveCursorCliAuth`) — never this path.
 */
export async function resolveCursorAuth(
  kind: CursorProfileKind,
): Promise<CursorAuthSnapshot | undefined> {
  if (kind !== "work") {
    return undefined;
  }
  const candidates = WORK_PROFILE_CANDIDATES;

  for (const profileDirName of candidates) {
    const raw = readAuthFromProfile(kind, profileDirName);
    if (!raw?.accessToken) {
      continue;
    }

    let accessToken = raw.accessToken;
    if (tokenLooksExpired(accessToken) && raw.refreshToken) {
      const refreshed = await tryRefreshAccessToken(raw.refreshToken);
      if (refreshed) {
        accessToken = refreshed;
      }
    }

    // Prefer live GetMe validation over JWT exp — some sessions still work past exp claims.
    if (!(await tokenWorks(accessToken))) {
      continue;
    }

    return {
      profileKind: raw.profileKind,
      profileDirName: raw.profileDirName,
      stateDbPath: raw.stateDbPath,
      email: raw.email,
      membershipType: raw.membershipType,
      accessToken,
    };
  }

  return undefined;
}

export function describeWorkAuthHint(): string {
  return (
    "Open the Cursor IDE signed into work-team (work-team-account), " +
    "then refresh Work (Cursor)."
  );
}

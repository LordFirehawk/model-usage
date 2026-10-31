import Database from "better-sqlite3";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const environment = vi.hoisted(() => ({ home: "", platform: "darwin" }));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => environment.home,
  platform: () => environment.platform,
}));

vi.mock("@/lib/process", () => ({ runCommand: vi.fn() }));

import { resolveCursorAuth } from "@/lib/cursor-auth";
import { runCommand } from "@/lib/process";

const accessToken = "header.eyJleHAiOjQxMDI0NDQ4MDB9.signature";
const refreshToken = "test-refresh-token";
// OpenSSL AES-128-CBC fixtures, derived with Chromium's macOS Safe Storage parameters.
const encryptedAccess =
  "cursor-safe-storage:v1:djEwNOkOOt2ilnMR03S1g6aGij5I807CbY8HmPxr72HyG91E3VnFLMlN/yl9JZsS2A6T";
const encryptedExpiredAccess =
  "cursor-safe-storage:v1:djEwNOkOOt2ilnMR03S1g6aGipbUYZ1aL9BvI8qQNiDWBVo=";
const encryptedRefresh =
  "cursor-safe-storage:v1:djEwHuTHCKQ2/qiuUPr6Ts1sA98YnCNah+c2kjT/iqz9sfo=";

async function writeProfile(access: string, refresh = refreshToken): Promise<void> {
  const directory = path.join(
    environment.home,
    "Library/Application Support/Cursor/User/globalStorage",
  );
  await mkdir(directory, { recursive: true });
  const db = new Database(path.join(directory, "state.vscdb"));
  try {
    db.exec("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)");
    const insert = db.prepare("INSERT INTO ItemTable (key, value) VALUES (?, ?)");
    insert.run("cursorAuth/accessToken", access);
    insert.run("cursorAuth/refreshToken", refresh);
    insert.run("cursorAuth/cachedEmail", "work@example.test");
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  vi.resetAllMocks();
  environment.home = await mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "cursor-auth-"));
  environment.platform = "darwin";
  vi.mocked(runCommand).mockResolvedValue({
    stdout: "test-cursor-safe-storage-password\n",
    stderr: "",
    code: 0,
  });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
    new Headers(init?.headers).get("Authorization") === `Bearer ${accessToken}`
      ? Response.json({ userId: 123, teamId: 456, email: "work@example.test" })
      : Response.json({ code: "unauthenticated" }, { status: 401 }),
  ));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(environment.home, { recursive: true, force: true });
});

describe("Cursor IDE work authentication", () => {
  it("uses the signed-in session when Cursor encrypts its database tokens", async () => {
    await writeProfile(encryptedAccess, encryptedRefresh);

    const auth = await resolveCursorAuth("work");

    expect(auth?.profileDirName).toBe("Cursor");
    expect(auth?.accessToken).toBe(accessToken);
    expect(auth?.me?.teamId).toBe(456);
    expect(runCommand).toHaveBeenCalledOnce();
    expect(runCommand).toHaveBeenCalledWith(
      "/usr/bin/security",
      ["find-generic-password", "-s", "Cursor Safe Storage", "-w"],
      expect.objectContaining({ timeoutMs: expect.any(Number) }),
    );
  });

  it("continues to read older plaintext sessions without accessing Keychain", async () => {
    await writeProfile(accessToken);

    expect((await resolveCursorAuth("work"))?.accessToken).toBe(accessToken);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it("decrypts the refresh token before renewing an expired access token", async () => {
    await writeProfile(encryptedExpiredAccess, encryptedRefresh);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/oauth/token")) {
        expect(JSON.parse(String(init?.body)).refresh_token).toBe(refreshToken);
        return Response.json({ access_token: accessToken });
      }
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${accessToken}`);
      return Response.json({ userId: 123, teamId: 456 });
    });
    vi.stubGlobal("fetch", fetchMock);

    expect((await resolveCursorAuth("work"))?.accessToken).toBe(accessToken);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports Keychain access failure instead of sending ciphertext to Cursor", async () => {
    await writeProfile(encryptedAccess, encryptedRefresh);
    vi.mocked(runCommand).mockResolvedValue({ stdout: "", stderr: "denied", code: 1 });

    await expect(resolveCursorAuth("work")).rejects.toThrow("Cursor Safe Storage");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects an unsupported encrypted format without sending it to Cursor", async () => {
    await writeProfile(encryptedAccess.replace(":v1:", ":v2:"));

    await expect(resolveCursorAuth("work")).rejects.toThrow("encrypted token format");
    expect(fetch).not.toHaveBeenCalled();
  });
});

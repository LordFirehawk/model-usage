import { afterEach, describe, expect, it, vi } from "vitest";
import quotaSummary from "../src/fixtures/antigravity-quota-summary.json";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const { promisify } = await import("node:util");
  return {
    ...actual,
    execFile: Object.assign(vi.fn(), {
      [promisify.custom]: async () => ({
        stdout: JSON.stringify({
          access_token: "test-access-token",
          expiry: "2099-01-01T00:00:00Z",
          id_token: `test.${Buffer.from(JSON.stringify({ email: "quota@example.test" })).toString("base64url")}.test`,
        }),
        stderr: "",
      }),
    }),
  };
});

vi.mock("@/lib/personal-account", () => ({
  PERSONAL_ACCOUNT_LABEL: "test account",
  isPersonalEmail: (email: string) => email === "quota@example.test",
  normalizeEmail: (email: string | undefined) => email?.trim().toLowerCase(),
}));

import { loadLiveAntigravityUsage } from "../src/lib/providers/antigravity-oauth";

afterEach(() => vi.unstubAllGlobals());

describe("Antigravity OAuth quota requests", () => {
  it("receives Gemini quotas from Google's versioned CLI client catalog", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith(":loadCodeAssist")) {
        return Response.json({ paidTier: { name: "Google AI Pro" } });
      }
      const userAgent = new Headers(init?.headers).get("User-Agent") ?? "";
      const isVersionedCli = /^antigravity\/cli\/\d+\.\d+\.\d+(?:\s|$)/.test(userAgent);
      return Response.json({
        groups: isVersionedCli
          ? quotaSummary.groups
          : quotaSummary.groups.filter((group) => group.displayName !== "Gemini Models"),
      });
    }));

    const result = await loadLiveAntigravityUsage();

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.plan).toBe("Google AI Pro");
    expect(result.summary).toEqual(quotaSummary);
  });
});

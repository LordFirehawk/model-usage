import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({}));
vi.mock("@/lib/db/repository", () => ({ getAllLatestUsage: vi.fn(() => []) }));
vi.mock("@/lib/providers", () => ({
  refreshAllProviders: vi.fn(async () => []),
  buildDashboardPayload: vi.fn(() => ({})),
}));
vi.mock("@/lib/tray/payload", () => ({ buildTrayPayload: vi.fn(() => ({})) }));
vi.mock("@/lib/tray/preferences", () => ({
  readTrayPreferences: vi.fn(() => ({})),
  resolveTrayProvider: vi.fn(() => "codex"),
  writeTrayPreferences: vi.fn(),
}));

import { GET, PUT } from "@/app/api/tray/route";
import { refreshAllProviders } from "@/lib/providers";
import { TrayPreferencesSchema, type TrayPreferences } from "@/lib/tray/types";
import { readTrayPreferences, writeTrayPreferences } from "@/lib/tray/preferences";

describe("tray live refresh", () => {
  beforeEach(() => vi.clearAllMocks());

  it("refreshes OpenCode when the Free tab requests it", async () => {
    await GET(new Request("http://localhost/api/tray?live=1&refreshZen=1"));
    expect(refreshAllProviders).toHaveBeenCalledWith({
      force: true,
      refreshZen: true,
    });
  });

  it("skips OpenCode during background provider sync", async () => {
    await GET(new Request("http://localhost/api/tray?live=1"));
    expect(refreshAllProviders).toHaveBeenCalledWith({
      force: true,
      refreshZen: false,
    });
  });
});

it("preserves configured pins when an older client changes its provider", async () => {
  const existing: TrayPreferences = { mode: "fixed", provider: "codex", quotaWindow: "five-hour", menuBarPins: ["personal:codex", "work:cursor"] };
  vi.mocked(readTrayPreferences).mockReturnValueOnce(existing);
  vi.mocked(writeTrayPreferences).mockImplementationOnce((input) => TrayPreferencesSchema.parse(input));
  const response = await PUT(new Request("http://localhost/api/tray", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "fixed", provider: "claude", quotaWindow: "five-hour" }),
  }));
  expect(response.status).toBe(200);
  expect(writeTrayPreferences).toHaveBeenCalledWith({ ...existing, provider: "claude" });
});

it("accepts separate weekly and API pools", () => {
  for (const pin of ["personal:codex-weekly", "personal:claude-weekly", "personal:antigravity-weekly", "personal:antigravity-gpt-weekly", "personal:cursor-weekly", "personal:antigravity-gpt", "personal:cursor-api"]) {
    expect(TrayPreferencesSchema.parse({ menuBarPins: [pin] }).menuBarPins).toEqual([pin]);
  }
});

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

import { GET } from "@/app/api/tray/route";
import { refreshAllProviders } from "@/lib/providers";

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

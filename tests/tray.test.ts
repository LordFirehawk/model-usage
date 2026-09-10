import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildTrayPayload, selectTrayLimit } from "@/lib/tray/payload";
import {
  agentToProvider,
  readTrayPreferences,
  resolveTrayProvider,
  writeTrayPreferences,
} from "@/lib/tray/preferences";
import { TrayPayloadSchema } from "@/lib/tray/types";
import type { ProviderUsage, UsageLimit } from "@/lib/types";

function usage(
  provider: ProviderUsage["provider"],
  limits: UsageLimit[],
): ProviderUsage {
  return {
    provider,
    displayName: provider === "claude" ? "Claude Code" : "Codex",
    limits,
    available: true,
    lastUpdated: "2026-08-26T10:00:00.000Z",
    source: "local-cli",
  };
}

describe("tray payload", () => {
  it("uses Codex primary rather than the lower weekly quota", () => {
    const codex = usage("codex", [
      {
        id: "primary",
        name: "5 hour",
        remainingPercent: 89,
        resetDescription: "4h 44m",
      },
      { id: "secondary", name: "Weekly", remainingPercent: 21 },
    ]);
    const payload = buildTrayPayload(
      {
        usages: [codex],
        ranking: [
          {
            provider: "codex",
            displayName: "Codex",
            score: 21,
            available: true,
          },
        ],
        refreshedAt: "2026-08-26T10:00:00.000Z",
      },
      "codex",
    );

    expect(payload.selectedWindow?.remainingPercent).toBe(89);
    expect(payload.selectedWindow?.resetDescription).toBe("4h 44m");
    expect(payload.quotaWindow).toBe("five-hour");
    expect(TrayPayloadSchema.parse(payload)).toEqual(payload);
  });

  it("uses Claude five_hour rather than seven_day", () => {
    const limits: UsageLimit[] = [
      { id: "five_hour", name: "Current session", usedPercent: 27 },
      { id: "seven_day", name: "Weekly", usedPercent: 91 },
    ];
    expect(selectTrayLimit("claude", limits)?.id).toBe("five_hour");

    const payload = buildTrayPayload(
      {
        usages: [usage("claude", limits)],
        ranking: [],
        refreshedAt: "2026-08-26T10:00:00.000Z",
      },
      "claude",
    );
    expect(payload.selectedWindow?.remainingPercent).toBe(73);
  });

  it("uses Cursor included total when no five-hour limit exists", () => {
    const limits: UsageLimit[] = [
      { id: "included-total", name: "Included total", remainingPercent: 38 },
      { id: "api-models", name: "API models", remainingPercent: 50 },
      { id: "on-demand", name: "On-demand", remainingPercent: 100 },
    ];

    expect(selectTrayLimit("cursor", limits)?.id).toBe("included-total");

    const payload = buildTrayPayload(
      {
        usages: [usage("cursor", limits)],
        ranking: [],
        refreshedAt: "2026-08-26T10:00:00.000Z",
      },
      "cursor",
    );
    expect(payload.selectedWindow?.remainingPercent).toBe(38);
    expect(payload.selectedWindow?.name).toBe("Included total");
  });

  it("ships the same ten-stop rainbow contract as the dashboard", () => {
    const payload = buildTrayPayload(
      { usages: [], ranking: [], refreshedAt: "2026-08-26T10:00:00.000Z" },
      "codex",
    );
    expect(payload.rainbowStops).toHaveLength(10);
    expect(payload.rainbowStops[0]?.color).toBe("#ef4444");
    expect(payload.rainbowStops.at(-1)?.color).toBe("#3b82f6");
  });
});

describe("tray preferences", () => {
  it("follows an Omarchy system default in system mode", () => {
    const dir = mkdtempSync(join(tmpdir(), "model-usage-tray-"));
    const agentPath = join(dir, "agent");
    writeFileSync(agentPath, "claude\n", "utf8");

    expect(
      resolveTrayProvider(
        { mode: "system", provider: "codex", quotaWindow: "five-hour" },
        { omarchyAgentPath: agentPath, envProvider: null },
      ),
    ).toBe("claude");
    expect(agentToProvider("gemini")).toBe("antigravity");
  });

  it("persists a fixed per-machine provider atomically", () => {
    const dir = mkdtempSync(join(tmpdir(), "model-usage-tray-"));
    const path = join(dir, "preferences.json");
    const saved = writeTrayPreferences(
      { mode: "fixed", provider: "cursor", quotaWindow: "five-hour" },
      path,
    );

    expect(saved.provider).toBe("cursor");
    expect(readTrayPreferences(path)).toEqual(saved);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(saved);
    expect(resolveTrayProvider(saved, { envProvider: "claude" })).toBe("cursor");
  });
});

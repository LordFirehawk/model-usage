import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codexManualResets } from "@/lib/providers/codex";
import { buildTrayPayload, selectTrayLimit } from "@/lib/tray/payload";
import {
  agentToProvider,
  readTrayPreferences,
  resolveTrayProvider,
  writeTrayPreferences,
} from "@/lib/tray/preferences";
import {
  MenuBarPinSchema,
  MENU_BAR_PIN_LABELS,
  TrayPayloadSchema,
  MenuBarPinsSchema,
} from "@/lib/tray/types";
import type { ProviderUsage, UsageLimit } from "@/lib/types";

const DISPLAY_NAMES: Record<ProviderUsage["provider"], string> = {
  codex: "Codex",
  claude: "Claude Code",
  antigravity: "Antigravity",
  cursor: "Cursor",
  muse: "Muse",
  qwen: "Qwen",
};

function usage(
  provider: ProviderUsage["provider"],
  limits: UsageLimit[],
): ProviderUsage {
  return {
    provider,
    displayName: DISPLAY_NAMES[provider],
    limits,
    available: true,
    lastUpdated: "2026-08-26T10:00:00.000Z",
    source: "local-cli",
  };
}

describe("tray payload", () => {
  it("keeps only active manual resets and sorted expiries, without redemption IDs", () => {
    const credits = [300, 100, null, 200].map((expiresAt) => ({ expiresAt, status: "available", id: "private" }));
    const codex = usage("codex", []);
    codex.manualResets = codexManualResets({ availableCount: 4, credits }, 100_000);
    const payload = buildTrayPayload({ usages: [codex], ranking: [], refreshedAt: codex.lastUpdated }, "codex");
    expect(TrayPayloadSchema.parse(payload).providers[0]?.manualResets).toEqual({
      count: 3, expiries: [new Date(200_000).toISOString(), new Date(300_000).toISOString()],
    });
    expect(codexManualResets({ availableCount: 5, credits }, 0)).toEqual({ count: 5, expiries: [] });
    expect(codexManualResets({ availableCount: 0 })).toBeUndefined();
    expect(codexManualResets(null)).toBeUndefined();
  });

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

  it("uses Cursor models when no five-hour limit exists", () => {
    const limits: UsageLimit[] = [
      { id: "cursor-models", name: "Cursor models", remainingPercent: 97 },
      { id: "api-models", name: "API models", remainingPercent: 12 },
      { id: "on-demand", name: "On-demand", remainingPercent: 100 },
    ];

    expect(selectTrayLimit("cursor", limits)?.id).toBe("cursor-models");

    const payload = buildTrayPayload(
      {
        usages: [usage("cursor", limits)],
        ranking: [],
        refreshedAt: "2026-08-26T10:00:00.000Z",
      },
      "cursor",
    );
    expect(payload.selectedWindow?.remainingPercent).toBe(97);
    expect(payload.selectedWindow?.name).toBe("Cursor models");
  });

  it("uses Muse five_hour rather than weekly for personal:muse", () => {
    const limits: UsageLimit[] = [
      { id: "five_hour", name: "5 hour", remainingPercent: 77, resetDescription: "5h 0m" },
      { id: "weekly", name: "Weekly", remainingPercent: 30 },
    ];
    expect(selectTrayLimit("muse", limits)?.id).toBe("five_hour");

    const payload = buildTrayPayload(
      {
        usages: [usage("muse", limits)],
        ranking: [],
        refreshedAt: "2026-08-26T10:00:00.000Z",
      },
      "muse",
    );
    expect(payload.selectedProvider).toBe("muse");
    expect(payload.selectedProviderName).toBe("Muse");
    expect(payload.selectedWindow?.remainingPercent).toBe(77);
    expect(payload.selectedWindow?.id).toBe("five_hour");
    expect(TrayPayloadSchema.parse(payload)).toEqual(payload);
  });

  it("retires Muse, Qwen and Argon indicators", () => {
    for (const pin of ["personal:muse", "personal:qwen", "personal:antigravity-argon"]) {
      expect(MenuBarPinSchema.safeParse(pin).success).toBe(false);
    }
    expect(MENU_BAR_PIN_LABELS["personal:cursor"]).toBe("Personal · Grok · weekly");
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

  it("keeps valid indicators in order when reading retired pins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "model-usage-tray-")), "preferences.json");
    writeFileSync(path, JSON.stringify({
      mode: "fixed", provider: "claude",
      menuBarPins: ["personal:cursor", "personal:muse", "personal:qwen", "personal:claude"],
    }));
    expect(readTrayPreferences(path)).toMatchObject({
      provider: "claude", menuBarPins: ["personal:cursor", "personal:claude"],
    });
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


it("accepts up to four distinct menu bar pins", () => {
  const pins = ["personal:codex", "personal:claude", "personal:codex-weekly", "work:cursor"];
  expect(MenuBarPinsSchema.safeParse(pins).success).toBe(true);
  expect(MenuBarPinsSchema.safeParse([...pins, "personal:cursor"]).success).toBe(false);
  expect(MenuBarPinsSchema.safeParse(["personal:cursor", "personal:cursor"]).success).toBe(false);
});

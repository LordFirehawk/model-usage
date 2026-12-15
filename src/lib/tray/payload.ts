import { resolveRemainingPercent } from "@/lib/capacity/score";
import type { ZenFreeModelSnapshot } from "@/lib/opencode-zen/types";
import type { ProviderId, ProviderUsage, UsageLimit } from "@/lib/types";
import type { TrayPayload } from "@/lib/tray/types";

export const RAINBOW_STOPS = [
  { position: 0, color: "#ef4444" },
  { position: 0.18, color: "#ef4444" },
  { position: 0.22, color: "#f97316" },
  { position: 0.38, color: "#f97316" },
  { position: 0.42, color: "#eab308" },
  { position: 0.58, color: "#eab308" },
  { position: 0.62, color: "#10b981" },
  { position: 0.78, color: "#10b981" },
  { position: 0.82, color: "#3b82f6" },
  { position: 1, color: "#3b82f6" },
] as const;

export type DashboardPayloadInput = {
  usages: ProviderUsage[];
  ranking: TrayPayload["ranking"];
  refreshedAt: string;
  zenFreeModels?: ZenFreeModelSnapshot;
};

export function buildTrayPayload(
  dashboard: DashboardPayloadInput,
  selectedProvider: ProviderId,
): TrayPayload {
  const usage = dashboard.usages.find(
    (candidate) => candidate.provider === selectedProvider,
  );
  const selectedLimit = usage
    ? selectTrayLimit(usage.provider, usage.limits)
    : undefined;
  const remaining = selectedLimit
    ? resolveRemainingPercent(selectedLimit)
    : undefined;

  return {
    schemaVersion: 1,
    selectedProvider,
    selectedProviderName: usage?.displayName ?? providerName(selectedProvider),
    quotaWindow: "five-hour",
    available: usage?.available === true && remaining !== undefined,
    selectedWindow:
      selectedLimit && remaining !== undefined
        ? {
            id: selectedLimit.id,
            name: selectedLimit.name,
            remainingPercent: Math.round(remaining),
            resetDescription: selectedLimit.resetDescription,
            resetsAt: selectedLimit.resetsAt,
          }
        : null,
    error: usage?.error,
    refreshedAt: dashboard.refreshedAt,
    providers: dashboard.usages.map((provider) => ({
      id: provider.provider,
      displayName: provider.displayName,
      plan: provider.plan,
      manualResets: provider.manualResets,
      available: provider.available,
      source: provider.source,
      error: provider.error,
      needsReauth: provider.needsReauth,
      lastUpdated: provider.lastUpdated,
      limits: provider.limits.map((limit) => {
        const limitRemaining = resolveRemainingPercent(limit);
        return {
          id: limit.id,
          name: limit.name,
          remainingPercent:
            limitRemaining === undefined ? null : Math.round(limitRemaining),
          valueLabel: provider.provider === "qwen" && limit.id === "monthly" && limit.usedAmount !== undefined && limit.limitAmount !== undefined
            ? `${Math.round(limit.usedPercent ?? 0)}% used · ${new Intl.NumberFormat("en-US").format(limit.usedAmount)} / ${new Intl.NumberFormat("en-US").format(limit.limitAmount)} credits (est.)`
            : formatLimitValue(limit, limitRemaining),
          resetDescription: limit.resetDescription,
          resetsAt: limit.resetsAt,
        };
      }),
    })),
    ranking: dashboard.ranking,
    freeModels:
      dashboard.zenFreeModels?.available === true
        ? dashboard.zenFreeModels.models.map((model) => ({
            id: model.id,
            displayName: model.displayName,
            note: model.note,
          }))
        : [],
    rainbowStops: RAINBOW_STOPS.map((stop) => ({ ...stop })),
  };
}

export function selectTrayLimit(
  provider: ProviderId,
  limits: UsageLimit[],
): UsageLimit | undefined {
  const preferredIds: Partial<Record<ProviderId, string[]>> = {
    codex: ["primary"],
    claude: ["five_hour"],
    antigravity: ["gemini-5h", "3p-5h"],
    cursor: ["cursor-models"],
    muse: ["five_hour"],
    qwen: ["monthly"],
  };
  for (const id of preferredIds[provider] ?? []) {
    const exact = limits.find((limit) => limit.id === id);
    if (exact) return exact;
  }

  return limits.find((limit) => {
    const name = limit.name.toLowerCase();
    return (
      name.includes("5 hour") ||
      name.includes("5-hour") ||
      name === "current session" ||
      name === "session"
    );
  });
}

function formatLimitValue(
  limit: UsageLimit,
  remaining: number | undefined,
): string {
  if (remaining !== undefined) return `${Math.round(remaining)}% remaining`;
  if (typeof limit.remainingAmount === "number") {
    const amount = new Intl.NumberFormat("en-US", {
      maximumFractionDigits: 2,
    }).format(limit.remainingAmount);
    if (limit.unit === "usd") return `$${amount} remaining`;
    if (limit.unit === "credits") return `${amount} credits`;
    return `${amount} remaining`;
  }
  return "—";
}

function providerName(provider: ProviderId): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "claude":
      return "Claude Code";
    case "antigravity":
      return "Antigravity";
    case "cursor":
      return "Cursor";
    case "muse":
      return "Muse";
    case "qwen":
      return "Qwen";
  }
}

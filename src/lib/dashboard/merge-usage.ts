import { rankProviders } from "@/lib/capacity/score";
import type { ZenFreeModelSnapshot } from "@/lib/opencode-zen/types";
import type { CapacityRanking, ProviderId, ProviderUsage } from "@/lib/types";

export const DASHBOARD_PROVIDER_ORDER: ProviderId[] = [
  "codex",
  "claude",
  "antigravity",
  "cursor",
  "muse",
  "qwen",
];

const DISPLAY_NAMES: Record<ProviderId, string> = {
  codex: "Codex",
  claude: "Claude Code",
  antigravity: "Antigravity",
  cursor: "Cursor",
  muse: "Muse",
  qwen: "Qwen",
};

export type DashboardSnapshot = {
  usages: ProviderUsage[];
  ranking: CapacityRanking[];
  refreshedAt: string;
  zenFreeModels?: ZenFreeModelSnapshot;
};

export function placeholderUsage(id: ProviderId): ProviderUsage {
  return {
    provider: id,
    displayName: DISPLAY_NAMES[id],
    limits: [],
    available: false,
    lastUpdated: new Date().toISOString(),
    source: "manual",
    error: "Waiting for first refresh…",
  };
}

/** Merge one provider result into the dashboard without clobbering siblings. */
export function mergeProviderUsage(
  prev: DashboardSnapshot | null,
  usage: ProviderUsage,
  extras?: { zenFreeModels?: ZenFreeModelSnapshot },
): DashboardSnapshot {
  const usages = DASHBOARD_PROVIDER_ORDER.map(
    (id) =>
      (id === usage.provider ? usage : undefined) ??
      prev?.usages.find((item) => item.provider === id) ??
      placeholderUsage(id),
  );
  return {
    usages,
    ranking: rankProviders(usages),
    refreshedAt: usage.lastUpdated,
    zenFreeModels: extras?.zenFreeModels ?? prev?.zenFreeModels,
  };
}

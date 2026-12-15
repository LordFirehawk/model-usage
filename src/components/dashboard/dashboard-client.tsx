"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  CapacityRankingCard,
  ProviderCard,
} from "@/components/dashboard/provider-card";
import { ZenFreeModelsSection } from "@/components/dashboard/zen-free-models-section";
import {
  DASHBOARD_PROVIDER_ORDER,
  mergeProviderUsage,
  placeholderUsage,
} from "@/lib/dashboard/merge-usage";
import type { ProviderModelStats } from "@/lib/model-stats/types";
import type { ZenFreeModelSnapshot } from "@/lib/opencode-zen/types";
import type { CapacityRanking, ProviderId, ProviderUsage } from "@/lib/types";
import { RefreshCw } from "lucide-react";

interface DashboardPayload {
  usages: ProviderUsage[];
  ranking: CapacityRanking[];
  refreshedAt: string;
  zenFreeModels?: ZenFreeModelSnapshot;
}

/** Layout-only order: two columns at md+ (Codex|Claude, Cursor|Muse, Antigravity full-width). */
const DASHBOARD_LAYOUT_ORDER: ProviderId[] = [
  "codex",
  "claude",
  "cursor",
  "muse",
  "antigravity",
];

export function DashboardClient(): React.JSX.Element {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<ReadonlySet<ProviderId>>(
    () => new Set(),
  );
  const [reauthing, setReauthing] = useState<ProviderId | null>(null);
  const [reauthMessage, setReauthMessage] = useState<string | null>(null);
  const [modelStats, setModelStats] = useState<ProviderModelStats[]>([]);
  const [modelStatsLoading, setModelStatsLoading] = useState(false);

  const applyPayload = useCallback((json: DashboardPayload): void => {
    setData(json);
    setError(null);
  }, []);

  const markRefreshing = useCallback((id: ProviderId, on: boolean): void => {
    setRefreshing((prev) => {
      const next = new Set(prev);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);

  const refreshModelStats = useCallback(
    async (options?: { force?: boolean; provider?: ProviderId }): Promise<void> => {
      setModelStatsLoading(true);
      try {
        const params = new URLSearchParams();
        if (options?.force) {
          params.set("force", "1");
        }
        if (options?.provider) {
          params.set("provider", options.provider);
        }
        const qs = params.toString();
        const response = await fetch(
          `/api/model-stats${qs ? `?${qs}` : ""}`,
        );
        if (!response.ok) {
          return;
        }
        const json = (await response.json()) as {
          providers: ProviderModelStats[];
        };
        if (options?.provider) {
          setModelStats((prev) => {
            const next = prev.filter((item) => item.provider !== options.provider);
            return [...next, ...json.providers];
          });
        } else {
          setModelStats(json.providers);
        }
      } catch {
        // Keep quota cards usable; model-stats failure is per-provider.
      } finally {
        setModelStatsLoading(false);
      }
    },
    [],
  );

  const refreshOne = useCallback(
    async (
      provider: ProviderId,
      options?: { force?: boolean },
    ): Promise<void> => {
      markRefreshing(provider, true);
      try {
        const response = await fetch("/api/usage/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider,
            force: options?.force === true,
          }),
        });
        if (!response.ok) {
          return;
        }
        const json = (await response.json()) as DashboardPayload & {
          usage?: ProviderUsage;
        };
        const usage = json.usage;
        if (usage !== undefined) {
          setData((prev) =>
            mergeProviderUsage(prev, usage, {
              zenFreeModels: json.zenFreeModels,
            }),
          );
          setError(null);
          return;
        }
        applyPayload({
          usages: json.usages,
          ranking: json.ranking,
          refreshedAt: json.refreshedAt,
          zenFreeModels: json.zenFreeModels,
        });
      } catch {
        // Leave cached card data in place so one network failure cannot blank siblings.
      } finally {
        markRefreshing(provider, false);
      }
    },
    [applyPayload, markRefreshing],
  );

  const refreshAll = useCallback(
    async (options?: { force?: boolean }): Promise<void> => {
      await Promise.allSettled(
        DASHBOARD_PROVIDER_ORDER.map((id) => refreshOne(id, options)),
      );
    },
    [refreshOne],
  );

  const reauth = useCallback(async (provider: ProviderId): Promise<void> => {
    setReauthing(provider);
    setReauthMessage(null);
    try {
      const response = await fetch("/api/providers/reauth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const json = (await response.json()) as { ok?: boolean; message?: string };
      if (!response.ok || !json.ok) {
        throw new Error(json.message ?? `Re-auth failed (${response.status})`);
      }
      setReauthMessage(json.message ?? "Finish sign-in, then refresh.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Re-auth failed");
    } finally {
      setReauthing(null);
    }
  }, []);

  const onAutoRefresh = useEffectEvent(() => {
    void refreshAll();
  });

  useEffect(() => {
    let cancelled = false;

    async function bootstrap(): Promise<void> {
      try {
        const cached = await fetch("/api/usage");
        if (cached.ok && !cancelled) {
          const json = (await cached.json()) as DashboardPayload;
          applyPayload(json);
        }
      } catch {
        // Live refreshes below still run.
      }
      if (cancelled) {
        return;
      }
      void refreshAll();
      void refreshModelStats();
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [applyPayload, refreshAll, refreshModelStats]);

  useEffect(() => {
    const id = window.setInterval(() => {
      onAutoRefresh();
    }, 3 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const usagesById = new Map(
    DASHBOARD_PROVIDER_ORDER.map(
      (id) =>
        [
          id,
          data?.usages.find((item) => item.provider === id) ?? placeholderUsage(id),
        ] as const,
    ),
  );
  const displayUsages = DASHBOARD_LAYOUT_ORDER.map(
    (id) => usagesById.get(id) ?? placeholderUsage(id),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            Last refreshed:{" "}
            {data?.refreshedAt ? formatClock(data.refreshedAt) : "—"}
          </p>
          {error ? <p className="mt-1 text-sm text-amber-300">{error}</p> : null}
          {reauthMessage ? (
            <p className="mt-1 text-sm text-emerald-300">{reauthMessage}</p>
          ) : null}
        </div>
        <Button
          onClick={() => {
            void refreshAll({ force: true });
            void refreshModelStats({ force: true });
          }}
          disabled={
            refreshing.size === DASHBOARD_PROVIDER_ORDER.length ||
            reauthing !== null
          }
          variant="secondary"
        >
          <RefreshCw
            className={
              refreshing.size > 0 || modelStatsLoading ? "animate-spin" : ""
            }
          />
          Refresh all
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {displayUsages.map((usage) => (
          <ProviderCard
            key={usage.provider}
            usage={usage}
            refreshing={refreshing.has(usage.provider)}
            onRefresh={() => void refreshOne(usage.provider, { force: true })}
            reauthing={reauthing === usage.provider}
            onReauth={() => void reauth(usage.provider)}
            modelStats={modelStats.find((item) => item.provider === usage.provider)}
            modelStatsLoading={modelStatsLoading}
            onRefreshModelStats={() =>
              void refreshModelStats({ force: true, provider: usage.provider })
            }
            className={usage.provider === "antigravity" ? "md:col-span-2" : undefined}
          />
        ))}
      </div>

      <ZenFreeModelsSection snapshot={data?.zenFreeModels} />

      <CapacityRankingCard ranking={data?.ranking ?? []} />
    </div>
  );
}

function formatClock(iso: string): string {
  const date = new Date(iso);
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  const seconds = date.getSeconds().toString().padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

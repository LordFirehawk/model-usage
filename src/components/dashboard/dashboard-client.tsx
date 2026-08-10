"use client";

import { useCallback, useEffect, useState, useEffectEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  CapacityRankingCard,
  ProviderCard,
} from "@/components/dashboard/provider-card";
import type { CapacityRanking, ProviderId, ProviderUsage } from "@/lib/types";
import type { ProviderModelStats } from "@/lib/model-stats/types";
import { RefreshCw } from "lucide-react";

interface DashboardPayload {
  usages: ProviderUsage[];
  ranking: CapacityRanking[];
  refreshedAt: string;
}

const ORDER: ProviderId[] = ["codex", "claude", "antigravity", "cursor"];

export function DashboardClient(): React.JSX.Element {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [reauthing, setReauthing] = useState<ProviderId | null>(null);
  const [reauthMessage, setReauthMessage] = useState<string | null>(null);
  const [modelStats, setModelStats] = useState<ProviderModelStats[]>([]);
  const [modelStatsLoading, setModelStatsLoading] = useState(false);

  const applyPayload = useCallback((json: DashboardPayload): void => {
    setData(json);
    setError(null);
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
          throw new Error(`Model stats failed (${response.status})`);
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
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Model stats failed");
      } finally {
        setModelStatsLoading(false);
      }
    },
    [],
  );

  const refresh = useCallback(
    async (provider?: ProviderId): Promise<void> => {
      setRefreshing(provider ?? "all");
      try {
        const response = await fetch("/api/usage/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(provider ? { provider } : {}),
        });
        if (!response.ok) {
          throw new Error(`Refresh failed (${response.status})`);
        }
        const json = (await response.json()) as DashboardPayload & {
          usage?: ProviderUsage;
        };
        applyPayload({
          usages: json.usages,
          ranking: json.ranking,
          refreshedAt: json.refreshedAt,
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Refresh failed");
      } finally {
        setRefreshing(null);
      }
    },
    [applyPayload],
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
    void refresh();
  });

  useEffect(() => {
    void refresh();
    void refreshModelStats();
  }, [refresh, refreshModelStats]);

  useEffect(() => {
    const id = window.setInterval(() => {
      onAutoRefresh();
    }, 3 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  const usages = ORDER.map(
    (id) =>
      data?.usages.find((item) => item.provider === id) ??
      ({
        provider: id,
        displayName:
          id === "codex"
            ? "Codex"
            : id === "claude"
              ? "Claude Code"
              : id === "antigravity"
                ? "Antigravity"
                : "Cursor",
        limits: [],
        available: false,
        lastUpdated: new Date().toISOString(),
        source: "manual" as const,
        error: "Waiting for first refresh…",
      } satisfies ProviderUsage),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            Last refreshed:{" "}
            {data?.refreshedAt
              ? formatClock(data.refreshedAt)
              : "—"}
          </p>
          {error ? <p className="mt-1 text-sm text-amber-300">{error}</p> : null}
          {reauthMessage ? (
            <p className="mt-1 text-sm text-emerald-300">{reauthMessage}</p>
          ) : null}
        </div>
        <Button
          onClick={() => {
            void refresh();
            void refreshModelStats({ force: true });
          }}
          disabled={refreshing !== null || reauthing !== null || modelStatsLoading}
          variant="secondary"
        >
          <RefreshCw
            className={
              refreshing === "all" || modelStatsLoading ? "animate-spin" : ""
            }
          />
          Refresh all
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {usages.map((usage) => (
          <ProviderCard
            key={usage.provider}
            usage={usage}
            refreshing={refreshing === usage.provider || refreshing === "all"}
            onRefresh={() => void refresh(usage.provider)}
            reauthing={reauthing === usage.provider}
            onReauth={() => void reauth(usage.provider)}
            modelStats={modelStats.find((item) => item.provider === usage.provider)}
            modelStatsLoading={modelStatsLoading}
            onRefreshModelStats={() =>
              void refreshModelStats({ force: true, provider: usage.provider })
            }
          />
        ))}
      </div>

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

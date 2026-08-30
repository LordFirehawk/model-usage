"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, RefreshCw, User, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import type { CursorTeamSnapshot, CursorTeamUserUsage } from "@/lib/cursor-team/types";

const STORAGE_KEY = "cursor_work_expanded_users";

/**
 * Restore the persisted expand/collapse map. Runs as a lazy initializer rather
 * than a mount effect so the first render already has the saved state; returns
 * empty on the server, where the user table has not rendered yet anyway.
 */
function readExpandedUsers(): Record<number, boolean> {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? (JSON.parse(saved) as Record<number, boolean>) : {};
  } catch {
    return {};
  }
}

function formatUsdFromCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function formatInt(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(
    value,
  );
}

function formatTokens(value: number): string {
  if (value <= 0) {
    return "—";
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 10_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return formatInt(value);
}

function getCapacitySubtextClass(percent: number): string {
  if (percent >= 80) return "text-sky-400 font-medium";
  if (percent >= 60) return "text-emerald-400 font-medium";
  if (percent >= 40) return "text-yellow-400 font-medium";
  if (percent >= 20) return "text-orange-400 font-medium";
  return "text-rose-400 font-medium";
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}): React.JSX.Element {
  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader className="p-3.5 pb-1">
        <CardDescription className="text-xs">{label}</CardDescription>
        <CardTitle className="font-heading text-xl tabular-nums">
          {value}
        </CardTitle>
      </CardHeader>
      {hint ? (
        <CardContent className="p-3.5 pt-1">
          <p className="text-[11px] text-muted-foreground">{hint}</p>
        </CardContent>
      ) : null}
    </Card>
  );
}

const UserRow = memo(function UserRow({
  user,
  planUsage,
  isExpanded,
  onToggle,
}: {
  user: CursorTeamUserUsage;
  planUsage: CursorTeamSnapshot["planUsage"];
  isExpanded: boolean;
  onToggle: (userId: number) => void;
}): React.JSX.Element {
  const handleToggle = useCallback(() => {
    onToggle(user.userId);
  }, [onToggle, user.userId]);

  const remainingIncludedPercent =
    typeof user.includedRemainingPercent === "number"
      ? user.includedRemainingPercent
      : Math.max(0, Math.round(100 - (planUsage.totalPercentUsed || 0)));

  const remainingApiPercent =
    typeof user.apiRemainingPercent === "number"
      ? user.apiRemainingPercent
      : 100;

  return (
    <Collapsible open={isExpanded} onOpenChange={handleToggle}>
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left outline-none transition-colors hover:bg-muted/40">
        {/* User Info */}
        <div className="flex items-center gap-2.5 min-w-[170px] w-1/5 shrink-0">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground text-xs">
            <User className="size-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-foreground">
                {user.name}
              </span>
              {user.role ? (
                <Badge variant="outline" className="h-3.5 text-[9px] px-1 py-0">
                  {user.role}
                </Badge>
              ) : null}
            </div>
            <p className="truncate text-[11px] text-muted-foreground">
              {user.email || `ID: ${user.userId}`}
            </p>
          </div>
        </div>

        {/* 1. Included Remaining Track */}
        <div className="hidden sm:flex flex-col justify-center w-1/5 max-w-[150px] space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-muted-foreground">Included</span>
            <span className={getCapacitySubtextClass(remainingIncludedPercent)}>
              {remainingIncludedPercent}%
            </span>
          </div>
          <Progress value={remainingIncludedPercent} className="h-1.5" />
        </div>

        {/* 2. API / External Remaining Track */}
        <div className="hidden md:flex flex-col justify-center w-1/5 max-w-[150px] space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-muted-foreground">API / External</span>
            <span className={getCapacitySubtextClass(remainingApiPercent)}>
              {remainingApiPercent}%
            </span>
          </div>
          <Progress value={remainingApiPercent} className="h-1.5" />
        </div>

        {/* 3. Actual On-Demand Spend */}
        <div className="hidden lg:flex flex-col justify-center text-right w-1/6 shrink-0">
          <span className="text-[10px] text-muted-foreground">On-demand spend</span>
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {formatUsdFromCents(user.onDemandCostCents || 0)}
          </span>
        </div>

        {/* 4. Potential / Real-World Valuation */}
        <div className="flex items-center justify-end gap-2.5 text-right shrink-0">
          <div className="text-right">
            <p className="text-xs font-semibold tabular-nums text-foreground">
              {formatUsdFromCents(user.apiCostCents)}
            </p>
            <p className="text-[10px] text-emerald-400/90 font-medium">
              Real-world valuation
            </p>
          </div>
          <ChevronDown
            className={`size-4 text-muted-foreground transition-transform duration-200 ${
              isExpanded ? "rotate-180" : ""
            }`}
          />
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="border-t border-border/40 bg-muted/30 px-4 py-2.5 text-xs space-y-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div>
              <p className="text-[10px] text-muted-foreground font-medium">Role / Tier</p>
              <p className="text-xs font-medium text-foreground">
                {user.role || "—"} · {user.billingTier || "—"}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground font-medium">Usage Events</p>
              <p className="text-xs font-semibold tabular-nums text-foreground">
                {formatInt(user.events)}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground font-medium">Actual On-Demand</p>
              <p className="text-xs font-semibold tabular-nums text-foreground">
                {formatUsdFromCents(user.onDemandCostCents || 0)}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground font-medium">Input Tokens</p>
              <p className="text-xs font-semibold tabular-nums text-foreground">
                {formatTokens(user.inputTokens)}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground font-medium">Output Tokens</p>
              <p className="text-xs font-semibold tabular-nums text-foreground">
                {formatTokens(user.outputTokens)}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground font-medium">Cache Read Tokens</p>
              <p className="text-xs font-semibold tabular-nums text-foreground">
                {formatTokens(user.cacheReadTokens)}
              </p>
            </div>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
});

export default function WorkCursorPage(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<CursorTeamSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedUsers, setExpandedUsers] =
    useState<Record<number, boolean>>(readExpandedUsers);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(expandedUsers));
    } catch {
      // ignore
    }
  }, [expandedUsers]);

  const toggleUser = useCallback((userId: number): void => {
    setExpandedUsers((prev) => ({
      ...prev,
      [userId]: !prev[userId],
    }));
  }, []);

  const setAllExpanded = useCallback(
    (expanded: boolean): void => {
      if (!snapshot) return;
      const next: Record<number, boolean> = {};
      for (const u of snapshot.users) {
        next[u.userId] = expanded;
      }
      setExpandedUsers(next);
    },
    [snapshot],
  );

  const load = useCallback(async (force = false): Promise<void> => {
    try {
      const response = await fetch(
        `/api/work/cursor${force ? "?force=1" : ""}`,
        { cache: "no-store" },
      );
      const json: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof json === "object" &&
          json !== null &&
          "error" in json &&
          typeof (json as { error: unknown }).error === "string"
            ? (json as { error: string }).error
            : "Failed to load team data";
        throw new Error(message);
      }
      setSnapshot(json as CursorTeamSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team data");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await load(false);
    })();
  }, [load]);

  const allExpanded = useMemo(() => {
    if (!snapshot || snapshot.users.length === 0) return false;
    return snapshot.users.every((u) => Boolean(expandedUsers[u.userId]));
  }, [snapshot, expandedUsers]);

  const dailyAnalytics = snapshot?.analytics.daily;
  const reversedDaily = useMemo(() => {
    if (!dailyAnalytics) return [];
    return [...dailyAnalytics].reverse();
  }, [dailyAnalytics]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-2xl font-semibold tracking-tight">
            Cursor
          </h2>
          <p className="text-xs text-muted-foreground">
            Team usage from your Cursor login — members, spend, models,
            and activity.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setRefreshing(true);
            setError(null);
            void load(true);
          }}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={`mr-2 size-3.5 ${loading || refreshing ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </div>

      {error ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Couldn’t load team data</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {loading && !snapshot ? (
        <p className="text-sm text-muted-foreground">
          Loading Cursor team snapshot…
        </p>
      ) : null}

      {snapshot ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="font-heading text-base font-semibold">
                {snapshot.teamName}
              </p>
              <p className="text-xs text-muted-foreground">
                Period {snapshot.period.label} · scanned{" "}
                {new Date(snapshot.scannedAt).toLocaleString()}
                {snapshot.eventsComplete ? "" : " · event scan partial"}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Viewing as {snapshot.viewer.name || snapshot.viewer.email}
              {snapshot.viewer.isTeamAdmin ? " · admin" : ""}
            </p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Plan usage (API $)"
              value={formatUsdFromCents(snapshot.planUsage.totalSpendCents)}
              hint={`${snapshot.planUsage.totalPercentUsed.toFixed(0)}% of included+bonus · limit ${formatUsdFromCents(snapshot.planUsage.limitCents)}`}
            />
            <StatCard
              label="Pooled spend used"
              value={formatUsdFromCents(snapshot.spendLimit.pooledUsedCents)}
              hint={`${formatUsdFromCents(snapshot.spendLimit.pooledRemainingCents)} remaining of ${formatUsdFromCents(snapshot.spendLimit.pooledLimitCents)}`}
            />
            <StatCard
              label="Your individual used"
              value={formatUsdFromCents(
                snapshot.spendLimit.individualUsedCents,
              )}
              hint={
                snapshot.hardLimitUsd
                  ? `Hard limit $${snapshot.hardLimitUsd}`
                  : snapshot.spendLimit.limitType
              }
            />
            <StatCard
              label="Team API $ (models)"
              value={formatUsdFromCents(snapshot.totals.apiCostCents)}
              hint={`${formatTokens(snapshot.totals.inputTokens)} in · ${formatTokens(snapshot.totals.outputTokens)} out`}
            />
          </div>

          {snapshot.planUsage.displayMessage ? (
            <p className="text-xs text-muted-foreground">
              {snapshot.planUsage.displayMessage}
            </p>
          ) : null}

          {/* Compact Collapsible Members List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="size-4 text-muted-foreground" />
                <h3 className="font-heading text-sm font-semibold">
                  Members & usage
                </h3>
                <span className="text-xs text-muted-foreground">
                  ({snapshot.users.length} members)
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => setAllExpanded(!allExpanded)}
              >
                {allExpanded ? "Collapse all" : "Expand all"}
              </Button>
            </div>

            <Card className="overflow-hidden border-border/70 bg-card/80 divide-y divide-border/50">
              {snapshot.users.map((user) => (
                <UserRow
                  key={user.userId}
                  user={user}
                  planUsage={snapshot.planUsage}
                  isExpanded={Boolean(expandedUsers[user.userId])}
                  onToggle={toggleUser}
                />
              ))}
            </Card>
          </div>

          {/* Models */}
          <Card className="border-border/70 bg-card/80">
            <CardHeader className="p-3.5 pb-2">
              <CardTitle className="text-sm">Models (team)</CardTitle>
              <CardDescription className="text-xs">
                Aggregated model usage for the whole team this cycle.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3.5 pt-0 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="border-b border-border/60 text-muted-foreground">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Model</th>
                    <th className="py-1.5 pr-3 font-medium tabular-nums">In</th>
                    <th className="py-1.5 pr-3 font-medium tabular-nums">Out</th>
                    <th className="py-1.5 pr-3 font-medium tabular-nums">Cache</th>
                    <th className="py-1.5 font-medium tabular-nums">API $</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.models.map((model) => (
                    <tr
                      key={model.modelId}
                      className="border-b border-border/40 last:border-0"
                    >
                      <td className="py-1.5 pr-3 font-medium">{model.modelId}</td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {formatTokens(model.inputTokens)}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {formatTokens(model.outputTokens)}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {formatTokens(model.cacheReadTokens)}
                      </td>
                      <td className="py-1.5 tabular-nums">
                        {formatUsdFromCents(model.apiCostCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Activity */}
          <Card className="border-border/70 bg-card/80">
            <CardHeader className="p-3.5 pb-2">
              <CardTitle className="text-sm">Team activity</CardTitle>
              <CardDescription className="text-xs">
                Daily active users and agent requests
                {snapshot.analytics.viewerApplyLinesRank
                  ? ` · your apply-lines rank #${snapshot.analytics.viewerApplyLinesRank}`
                  : ""}
                {snapshot.analytics.viewerTabsAcceptedRank
                  ? ` · tabs rank #${snapshot.analytics.viewerTabsAcceptedRank}`
                  : ""}
                .
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3.5 pt-0 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="border-b border-border/60 text-muted-foreground">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Day</th>
                    <th className="py-1.5 pr-3 font-medium tabular-nums">
                      Active users
                    </th>
                    <th className="py-1.5 pr-3 font-medium tabular-nums">
                      Agent reqs
                    </th>
                    <th className="py-1.5 pr-3 font-medium tabular-nums">
                      Lines +
                    </th>
                    <th className="py-1.5 font-medium">Top models</th>
                  </tr>
                </thead>
                <tbody>
                  {reversedDaily.map((day) => (
                    <tr
                      key={day.date}
                      className="border-b border-border/40 last:border-0"
                    >
                      <td className="py-1.5 pr-3 tabular-nums">
                        {new Date(day.date).toLocaleDateString()}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {formatInt(day.activeUsers)}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {formatInt(day.agentRequests)}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {formatInt(day.acceptedLinesAdded)}
                      </td>
                      <td className="py-1.5 text-xs text-muted-foreground">
                        {day.topModels
                          .slice(0, 3)
                          .map((m) => `${m.name} (${m.count})`)
                          .join(" · ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground">{snapshot.note}</p>
          <p className="text-xs text-muted-foreground">{snapshot.source}</p>
        </>
      ) : null}
    </div>
  );
}

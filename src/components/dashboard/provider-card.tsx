"use client";

import { useEffect, useState } from "react";
import { countdown, quotaPace, usageMetric } from "@/lib/capacity/pace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CAPACITY_TOOLTIP } from "@/lib/capacity/score";
import type { CapacityRanking, ProviderUsage, UsageLimit } from "@/lib/types";
import type { ProviderModelStats } from "@/lib/model-stats/types";
import { ModelStatsSection } from "@/components/dashboard/model-stats-section";
import { AUTH_REAUTH_MESSAGE } from "@/lib/providers/auth-prompt";
import { KeyRound, RefreshCw } from "lucide-react";

function sourceLabel(source: ProviderUsage["source"]): string {
  switch (source) {
    case "manual":
      return "Manual";
    case "estimated":
      return "Estimated";
    case "statusline":
      return "Statusline";
    case "local-cli":
      return "Local CLI";
    case "official-api":
      return "Official API";
    case "local-file":
      return "Local file";
    default:
      return source;
  }
}

function isUnlimitedUsdLimit(limit: UsageLimit): boolean {
  return (
    limit.unit === "usd" &&
    typeof limit.usedAmount === "number" &&
    typeof limit.limitAmount !== "number"
  );
}

function formatAmount(limit: UsageLimit): string | undefined {
  if (isUnlimitedUsdLimit(limit)) {
    return `$${(limit.usedAmount ?? 0).toFixed(2)} spent · unlimited`;
  }
  if (
    typeof limit.usedAmount === "number" &&
    typeof limit.limitAmount === "number"
  ) {
    if (limit.unit === "usd") {
      return `$${limit.usedAmount.toFixed(2)} / $${limit.limitAmount.toFixed(2)}`;
    }
    return `${formatNumber(limit.usedAmount)} / ${formatNumber(limit.limitAmount)}`;
  }
  if (typeof limit.remainingAmount === "number" && limit.unit === "credits") {
    if (typeof limit.limitAmount === "number") {
      return `${formatNumber(limit.remainingAmount)} / ${formatNumber(limit.limitAmount)} remaining`;
    }
    return `${formatNumber(limit.remainingAmount)} remaining`;
  }
  return undefined;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
    value,
  );
}

function formatTime(iso: string): string {
  try {
    const date = new Date(iso);
    const hours = date.getHours().toString().padStart(2, "0");
    const minutes = date.getMinutes().toString().padStart(2, "0");
    return `${hours}:${minutes}`;
  } catch {
    return iso;
  }
}

export function ProviderCard({
  usage,
  refreshing,
  onRefresh,
  reauthing,
  onReauth,
  modelStats,
  modelStatsLoading,
  onRefreshModelStats,
  className,
}: {
  usage: ProviderUsage;
  refreshing?: boolean;
  onRefresh?: () => void;
  reauthing?: boolean;
  onReauth?: () => void;
  modelStats?: ProviderModelStats;
  modelStatsLoading?: boolean;
  onRefreshModelStats?: () => void;
  className?: string;
}): React.JSX.Element {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const initial = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, []);
  const outdated = usage.limits.length > 0 && (!usage.available || (now !== null && now - Date.parse(usage.lastUpdated) > 600_000));
  const bannerText = usage.needsReauth
    ? AUTH_REAUTH_MESSAGE
    : usage.error;

  return (
    <Card className={`border-border/70 bg-card/80 [--card-spacing:0.75rem]${className ? ` ${className}` : ""}`}>
      <CardHeader className="gap-1">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="font-heading text-lg tracking-tight">
              {usage.displayName}
            </CardTitle>
            <CardDescription className="mt-1 flex flex-wrap gap-2">
              <Badge variant={usage.available ? "secondary" : "outline"}>
                {usage.available ? "Connected" : "Unavailable"}
              </Badge>
              <Badge variant="outline">{sourceLabel(usage.source)}</Badge>
              {outdated ? <Badge variant="outline" title={`Last successful data: ${usage.lastUpdated}`}>Outdated</Badge> : null}
              {usage.plan ? <Badge variant="outline">{usage.plan}</Badge> : null}
            </CardDescription>
          </div>
          <div className="flex items-center gap-1">
            {onReauth && usage.needsReauth ? (
              <Button
                size="sm"
                variant={usage.needsReauth ? "secondary" : "outline"}
                onClick={onReauth}
                disabled={reauthing || refreshing}
                aria-label={`Reauthenticate ${usage.displayName}`}
              >
                <KeyRound className={reauthing ? "animate-pulse" : ""} />
                Reauthenticate
              </Button>
            ) : null}
            {onRefresh ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={onRefresh}
                disabled={refreshing || reauthing}
                aria-label={`Refresh ${usage.displayName}`}
              >
                <RefreshCw className={refreshing ? "animate-spin" : ""} />
              </Button>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {bannerText ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-sm text-amber-100">
            {bannerText}
          </p>
        ) : null}

        {usage.limits.length === 0 && !bannerText ? (
          <p className="text-sm text-muted-foreground">No limits reported yet.</p>
        ) : null}

        <div className={usage.provider === "antigravity" ? "grid gap-x-4 gap-y-2 md:grid-cols-2" : "space-y-2"}>
          {usage.limits.map((limit) => {
            // Round remaining first, then derive used so labels always sum to 100.
            const unlimited = isUnlimitedUsdLimit(limit);
            const metric = usageMetric(limit);
            const pace = unlimited ? ({ kind: "unknown" } as const) : quotaPace(limit, usage.lastUpdated);
            const remainingRaw = metric.kind === "quota" && !unlimited ? metric.remaining : undefined;
            const remaining =
              remainingRaw !== undefined ? Math.round(remainingRaw) : undefined;
            const used = remaining !== undefined ? 100 - remaining : undefined;
            const amount = formatAmount(limit);
            return (
              <div key={limit.id} className="space-y-1">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">{limit.name}</span>
                  <span
                    className={`tabular-nums ${unlimited ? "text-muted-foreground" : getCapacityColorClass(remaining)}`}
                  >
                    {amount
                      ? amount
                      : remaining !== undefined
                        ? `${remaining}% remaining`
                        : "—"}
                  </span>
                </div>
                {remaining !== undefined && !unlimited ? (
                  <Progress value={remaining} className="h-1.5" />
                ) : null}
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {unlimited ? (
                      <span>Unlimited</span>
                    ) : remaining !== undefined && used !== undefined ? (
                      <>
                        <span className={getCapacitySubtextClass(remaining)}>
                          {remaining}% remaining
                        </span>
                        {" · "}
                        <span>{used}% used</span>
                      </>
                    ) : remaining !== undefined ? (
                      <span className={getCapacitySubtextClass(remaining)}>
                        {remaining}% remaining
                      </span>
                    ) : used !== undefined ? (
                      `${used}% used`
                    ) : (
                      ""
                    )}
                  </span>
                  <span>
                    {pace.kind === "not-started"
                      ? "Not started"
                      : limit.resetsAt && now !== null && countdown(limit.resetsAt, now)
                        ? `Reset ${countdown(limit.resetsAt, now)}`
                        : limit.resetDescription
                      ? `Reset ${limit.resetDescription}`
                      : limit.resetsAt
                        ? `Reset ${formatTime(limit.resetsAt)}`
                        : ""}
                  </span>
                </div>
                {pace.kind === "ahead" ? <p className="text-xs text-amber-300">At this pace, limit {now !== null ? `in ${countdown(pace.runsOutAt, now)}` : `at ${formatTime(pace.runsOutAt)}`} · estimate</p>
                  : pace.kind === "on-track" ? <p className="text-xs text-muted-foreground">At this pace, ~{pace.sparePercent}% left at reset</p>
                  : pace.kind === "exhausted" ? <p className="text-xs text-rose-300">Limit reached</p> : null}
              </div>
            );
          })}
        </div>

        <p className="text-xs text-muted-foreground">
          Updated {formatTime(usage.lastUpdated)}
          {usage.adapterMethod ? ` · ${usage.adapterMethod}` : ""}
        </p>

        <ModelStatsSection
          stats={modelStats}
          loading={modelStatsLoading}
          onRefresh={onRefreshModelStats}
        />
      </CardContent>
    </Card>
  );
}

function getCapacityColorClass(percent: number | undefined): string {
  if (percent === undefined) return "text-muted-foreground";
  if (percent >= 80) return "text-sky-400 font-medium";
  if (percent >= 60) return "text-emerald-400 font-medium";
  if (percent >= 40) return "text-yellow-400 font-medium";
  if (percent >= 20) return "text-orange-400 font-medium";
  return "text-rose-400 font-medium";
}

function getCapacitySubtextClass(percent: number): string {
  if (percent >= 80) return "text-sky-400/90";
  if (percent >= 60) return "text-emerald-400/90";
  if (percent >= 40) return "text-yellow-400/90";
  if (percent >= 20) return "text-orange-400/90";
  return "text-rose-400/90";
}

export function CapacityRankingCard({
  ranking,
}: {
  ranking: CapacityRanking[];
}): React.JSX.Element {
  const medals = ["1", "2", "3", "4"];
  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader>
        <CardTitle className="font-heading text-lg">
          Best capacity right now
        </CardTitle>
        <CardDescription>
          <Tooltip>
            <TooltipTrigger className="underline decoration-dotted underline-offset-4">
              Bottleneck remaining quota
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{CAPACITY_TOOLTIP}</TooltipContent>
          </Tooltip>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {ranking.length === 0 ? (
          <p className="text-sm text-muted-foreground">No ranking yet.</p>
        ) : (
          ranking.map((item, index) => (
            <div
              key={item.provider}
              className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2 text-sm"
            >
              <div className="flex items-center gap-3">
                <span className="w-5 text-muted-foreground">{medals[index] ?? index + 1}</span>
                <span className="font-medium">{item.displayName}</span>
                {item.bottleneckLimitName ? (
                  <span className="text-xs text-muted-foreground">
                    via {item.bottleneckLimitName}
                  </span>
                ) : null}
              </div>
              <span
                className={`tabular-nums ${
                  item.available
                    ? getCapacityColorClass(item.score)
                    : "text-muted-foreground"
                }`}
              >
                {item.available ? `${item.score.toFixed(0)}%` : "n/a"}
              </span>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

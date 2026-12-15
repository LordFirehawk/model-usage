"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import type { ModelUsageRow, ProviderModelStats } from "@/lib/model-stats/types";
import { ChevronDown, RefreshCw } from "lucide-react";
import { useState } from "react";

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

function ModelRow({
  row,
  callNoun,
}: {
  row: ModelUsageRow;
  callNoun: "call" | "request";
}): React.JSX.Element {
  const hasTokens =
    row.totalTokens > 0 ||
    row.inputTokens > 0 ||
    row.outputTokens > 0 ||
    (row.cacheReadTokens ?? 0) > 0;
  const hasUsageUnits = (row.usageUnits ?? 0) > 0;
  const hasCost = typeof row.costCents === "number" && row.costCents > 0;
  const showCalls = row.calls > 0;
  const noun =
    row.calls === 1
      ? callNoun
      : callNoun === "request"
        ? "requests"
        : "calls";
  const fourth =
    row.cacheReadTokens
      ? `Cache ${formatTokens(row.cacheReadTokens)}`
      : hasUsageUnits
        ? `Units ${formatTokens(row.usageUnits ?? 0)}`
        : hasCost && !showCalls
          ? ""
          : hasCost
            ? `API $${((row.costCents ?? 0) / 100).toFixed(2)}`
            : null;

  return (
    <div className="rounded-md border border-border/50 px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-sm font-medium">{row.displayName}</p>
        {showCalls ? (
          <p className="shrink-0 tabular-nums text-xs text-muted-foreground">
            {formatInt(row.calls)} {noun}
          </p>
        ) : hasCost ? (
          <p className="shrink-0 tabular-nums text-xs text-muted-foreground">
            API ${((row.costCents ?? 0) / 100).toFixed(2)}
          </p>
        ) : null}
      </div>
      {row.estimatedCostCents !== undefined ? <p className="mt-1 text-xs tabular-nums text-muted-foreground">Estimated API value ${(row.estimatedCostCents / 100).toFixed(2)} · not subscription billing</p> : null}
      {row.unpriced ? <p className="mt-1 text-xs text-amber-300">Price unavailable for some usage; token totals are still measured.</p> : null}
      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-4">
        <span className="tabular-nums">
          In {hasTokens ? formatTokens(row.inputTokens) : "—"}
        </span>
        <span className="tabular-nums">
          Out {hasTokens ? formatTokens(row.outputTokens) : "—"}
        </span>
        <span className="tabular-nums">
          Total {hasTokens ? formatTokens(row.totalTokens) : "—"}
        </span>
        <span className="tabular-nums">
          {fourth ??
            (row.cacheReadTokens
              ? `Cache ${formatTokens(row.cacheReadTokens)}`
              : "")}
        </span>
      </div>
    </div>
  );
}

export function ModelStatsSection({
  stats,
  loading,
  onRefresh,
}: {
  stats?: ProviderModelStats;
  loading?: boolean;
  onRefresh?: () => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const count = stats?.models.length ?? 0;
  const callNoun: "call" | "request" =
    stats?.provider === "cursor" ? "request" : "call";

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
        <CollapsibleTrigger className="flex flex-1 items-center gap-2 text-left text-sm font-medium hover:text-foreground">
          <ChevronDown
            className={`size-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          />
          Models used
          <span className="text-xs font-normal text-muted-foreground">
            {loading
              ? "scanning…"
              : count > 0
                ? `${count} in period`
                : "none in period"}
          </span>
        </CollapsibleTrigger>
        {onRefresh ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh model stats"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        ) : null}
      </div>

      <CollapsibleContent className="pt-2">
        {stats?.periodLabel ? (
          <p className="mb-1 text-xs text-muted-foreground">
            Period {stats.periodLabel}
          </p>
        ) : null}
        {stats?.note ? (
          <p className="mb-2 text-xs text-muted-foreground">{stats.note}</p>
        ) : null}
        {loading && !stats ? (
          <p className="text-xs text-muted-foreground">Loading model history…</p>
        ) : null}
        {!loading && (!stats || stats.models.length === 0) ? (
          <p className="text-xs text-muted-foreground">
            No models used in this billing period.
          </p>
        ) : null}
        {stats && stats.models.length > 0 ? (
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {stats.models.map((row) => (
              <ModelRow key={row.modelId} row={row} callNoun={callNoun} />
            ))}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { StatCard } from "@/components/work/stat-card";
import type { CopilotWorkSnapshot } from "@/lib/copilot/types";

function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCredits(value: number): string {
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

function sourceLabel(repository: string): string {
  return repository || "No repo · IDE, CLI & chat";
}

export function CopilotSection(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<CopilotWorkSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (force = false): Promise<void> => {
    try {
      const response = await fetch(
        `/api/work/copilot${force ? "?force=1" : ""}`,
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
            : "Failed to load Copilot usage";
        throw new Error(message);
      }
      setSnapshot(json as CopilotWorkSnapshot);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Copilot usage");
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

  const includedShare =
    snapshot && snapshot.credits.used > 0
      ? Math.round((snapshot.credits.included / snapshot.credits.used) * 100)
      : 0;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-heading text-xl font-semibold tracking-tight">
            GitHub Copilot
          </h3>
          <p className="text-xs text-muted-foreground">
            {snapshot
              ? `${snapshot.org} · ${snapshot.period.label} (day ${snapshot.period.daysElapsed} of ${snapshot.period.daysInMonth}) · scanned ${new Date(snapshot.scannedAt).toLocaleString()}`
              : "AI credits and spend for your work organisation, via your gh login."}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setRefreshing(true);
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
            <CardTitle className="text-base">Couldn’t load Copilot usage</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {loading && !snapshot ? (
        <p className="text-sm text-muted-foreground">Loading Copilot billing…</p>
      ) : null}

      {snapshot ? (
        <>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="AI credits used"
              value={formatCredits(snapshot.credits.used)}
              hint={`${formatUsd(snapshot.spend.creditsValueUsd)} at ${formatUsd(snapshot.credits.pricePerCreditUsd)} per credit`}
            />
            <StatCard
              label="Credits billed"
              value={formatUsd(snapshot.spend.creditsBilledUsd)}
              hint={`${formatCredits(snapshot.credits.billed)} credits past the ${formatCredits(snapshot.credits.included)} included`}
            />
            <StatCard
              label="Month total so far"
              value={formatUsd(snapshot.spend.netUsd)}
              hint={`${formatUsd(snapshot.spend.seatsUsd)} seats + ${formatUsd(snapshot.spend.creditsBilledUsd)} credits`}
            />
            <StatCard
              label="Projected month end"
              value={formatUsd(snapshot.spend.projectedNetUsd)}
              hint="At the current daily pace"
            />
          </div>

          <Card className="border-border/70 bg-card/80">
            <CardContent className="space-y-1.5 p-3.5">
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">
                  Included credits cover {includedShare}% of usage
                </span>
                <span className="tabular-nums">
                  {formatCredits(snapshot.credits.included)} /{" "}
                  {formatCredits(snapshot.credits.used)}
                </span>
              </div>
              <Progress value={includedShare} className="h-1.5" />
              <p className="text-[11px] text-muted-foreground">
                {snapshot.seats.total} {snapshot.seats.planType || "Copilot"} seats ·{" "}
                {snapshot.seats.activeThisCycle} active this cycle
                {snapshot.viewer.seat
                  ? ` · your seat last used ${
                      snapshot.viewer.seat.lastActivityAt
                        ? new Date(snapshot.viewer.seat.lastActivityAt).toLocaleString()
                        : "never"
                    }${snapshot.viewer.seat.lastActivityEditor ? ` in ${snapshot.viewer.seat.lastActivityEditor}` : ""}`
                  : ` · ${snapshot.viewer.login} has no Copilot seat here`}
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-2.5 lg:grid-cols-2">
            <Card className="border-border/70 bg-card/80">
              <CardHeader className="p-3.5 pb-2">
                <CardTitle className="text-sm">Daily credits</CardTitle>
                <CardDescription className="text-xs">
                  Organisation-wide AI credits per UTC day.
                </CardDescription>
              </CardHeader>
              <CardContent className="h-48 p-3.5 pt-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={snapshot.daily}>
                    <XAxis
                      dataKey="date"
                      tickFormatter={(date: string) => date.slice(8)}
                      tick={{ fontSize: 10 }}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tickFormatter={(value: number) => formatCredits(value)}
                      tick={{ fontSize: 10 }}
                      width={40}
                    />
                    <Tooltip
                      formatter={(value) => [
                        `${formatCredits(Number(value))} credits (${formatUsd(Number(value) * snapshot.credits.pricePerCreditUsd)})`,
                        "Used",
                      ]}
                    />
                    <Bar dataKey="credits" fill="var(--color-primary)" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="border-border/70 bg-card/80">
              <CardHeader className="p-3.5 pb-2">
                <CardTitle className="text-sm">Where credits go</CardTitle>
                <CardDescription className="text-xs">
                  Repository usage is mostly Copilot code review and agents.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-3.5 pt-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border/60 text-muted-foreground">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">Source</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Credits</th>
                      <th className="py-1.5 pr-3 text-right font-medium">Share</th>
                      <th className="py-1.5 text-right font-medium">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.sources.slice(0, 8).map((source) => (
                      <tr
                        key={source.repository || "unattributed"}
                        className="border-b border-border/40 last:border-0"
                      >
                        <td className="py-1.5 pr-3 font-medium">
                          {sourceLabel(source.repository)}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {formatCredits(source.credits)}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {snapshot.credits.used > 0
                            ? `${Math.round((source.credits / snapshot.credits.used) * 100)}%`
                            : "—"}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatUsd(source.grossUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>

          {snapshot.history.length > 1 ? (
            <Card className="border-border/70 bg-card/80">
              <CardHeader className="p-3.5 pb-2">
                <CardTitle className="text-sm">Recent months</CardTitle>
              </CardHeader>
              <CardContent className="p-3.5 pt-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border/60 text-muted-foreground">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">Month</th>
                      <th className="py-1.5 pr-3 text-right font-medium">AI credits</th>
                      <th className="py-1.5 text-right font-medium">Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.history.map((month) => (
                      <tr
                        key={month.month}
                        className="border-b border-border/40 last:border-0"
                      >
                        <td className="py-1.5 pr-3">
                          {month.label}
                          {month.month === snapshot.period.month ? " (so far)" : ""}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {formatCredits(month.credits)}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatUsd(month.netUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ) : null}

          <p className="text-xs text-muted-foreground">{snapshot.note}</p>
          <p className="text-xs text-muted-foreground">{snapshot.source}</p>
        </>
      ) : null}
    </section>
  );
}

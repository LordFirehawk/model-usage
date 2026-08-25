"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatZenStamp } from "@/lib/opencode-zen/stamp";
import type { ZenFreeModelSnapshot } from "@/lib/opencode-zen/types";
import {
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

interface HistoryRow {
  provider: string;
  limitId: string;
  limitName: string;
  remainingPercent: number | null;
  usedPercent: number | null;
  recordedAt: string;
}

export default function HistoryPage(): React.JSX.Element {
  const [range, setRange] = useState<"24h" | "7d" | "30d">("7d");
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [zenSnapshots, setZenSnapshots] = useState<ZenFreeModelSnapshot[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/history?range=${range}&provider=all`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          return;
        }
        const json = (await response.json()) as {
          rows: HistoryRow[];
          zenFreeModels?: ZenFreeModelSnapshot[];
        };
        setRows(json.rows ?? []);
        setZenSnapshots(json.zenFreeModels ?? []);
      } catch {
        // Keep the last successful range visible. Aborts are expected when the
        // user changes ranges quickly; other failures can be retried by changing it.
      }
    })();
    return () => controller.abort();
  }, [range]);

  const chartData = useMemo(() => {
    const byTime = new Map<string, Record<string, number | string>>();
    for (const row of rows) {
      if (row.remainingPercent === null) {
        continue;
      }
      const key = row.recordedAt;
      const current = byTime.get(key) ?? { time: new Date(row.recordedAt).toLocaleString() };
      current[`${row.provider}:${row.limitName}`] = row.remainingPercent;
      byTime.set(key, current);
    }
    return [...byTime.values()];
  }, [rows]);

  const series = useMemo(() => {
    const names = new Set<string>();
    for (const row of rows) {
      names.add(`${row.provider}:${row.limitName}`);
    }
    return [...names];
  }, [rows]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-heading text-2xl font-semibold tracking-tight">
            History
          </h2>
          <p className="text-sm text-muted-foreground">
            Remaining quota and OpenCode Zen free-model snapshots stored locally in SQLite.
          </p>
        </div>
        <Tabs value={range} onValueChange={(value) => setRange(value as typeof range)}>
          <TabsList>
            <TabsTrigger value="24h">24h</TabsTrigger>
            <TabsTrigger value="7d">7d</TabsTrigger>
            <TabsTrigger value="30d">30d</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <Card className="border-border/70 bg-card/80">
        <CardHeader>
          <CardTitle>Remaining % over time</CardTitle>
          <CardDescription>
            {rows.length} snapshots in selected range
          </CardDescription>
        </CardHeader>
        <CardContent className="h-[360px]">
          {chartData.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No history yet. Refresh providers on the dashboard to start collecting snapshots.
            </p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <XAxis dataKey="time" hide />
                <YAxis domain={[0, 100]} width={36} />
                <Tooltip />
                <Legend />
                {series.map((name, index) => (
                  <Line
                    key={name}
                    type="monotone"
                    dataKey={name}
                    stroke={`hsl(${(index * 67) % 360} 70% 65%)`}
                    dot={false}
                    strokeWidth={2}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/70 bg-card/80">
        <CardHeader>
          <CardTitle>OpenCode Zen free models</CardTitle>
          <CardDescription>
            What was free at each refresh ({zenSnapshots.length} snapshots in
            selected range)
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {zenSnapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Zen catalog snapshots yet. Refresh the dashboard to store the
              current free set.
            </p>
          ) : (
            zenSnapshots.map((snapshot) => (
              <div
                key={`${snapshot.recordedAtUtc}-${snapshot.recordedAt}`}
                className="rounded-md border border-border/60 px-3 py-2"
              >
                <p className="text-sm font-medium">
                  {formatZenStamp(snapshot.recordedAt, snapshot.timeZone)}
                </p>
                {snapshot.error ? (
                  <p className="mt-1 text-xs text-amber-200">{snapshot.error}</p>
                ) : null}
                {snapshot.models.length === 0 && !snapshot.error ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    No free models in this snapshot.
                  </p>
                ) : snapshot.models.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                    {snapshot.models.map((model) => (
                      <li key={`${model.id}-${model.displayName}`}>
                        <span className="text-foreground">{model.displayName}</span>
                        {" "}
                        <span className="font-mono text-xs">{model.id}</span>
                        {model.idStatus === "guessed" ? " · id unverified" : ""}
                        {model.fromStatus === "published" && model.from
                          ? ` · from ${model.from}`
                          : ""}
                        {model.toStatus === "published" && model.to
                          ? ` · to ${model.to}`
                          : ""}
                        {model.note ? ` · ${model.note}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

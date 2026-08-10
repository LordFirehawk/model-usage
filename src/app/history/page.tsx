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
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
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

  useEffect(() => {
    void (async () => {
      const response = await fetch(`/api/history?range=${range}&provider=all`, {
        cache: "no-store",
      });
      const json = (await response.json()) as { rows: HistoryRow[] };
      setRows(json.rows ?? []);
    })();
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
            Remaining quota snapshots stored locally in SQLite.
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
    </div>
  );
}

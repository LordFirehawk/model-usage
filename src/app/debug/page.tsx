"use client";

import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface DebugPayload {
  dbPath: string;
  detection: unknown;
  providers: unknown;
  usages: unknown;
  notes: string[];
}

export default function DebugPage(): React.JSX.Element {
  const [data, setData] = useState<DebugPayload | null>(null);

  useEffect(() => {
    void (async () => {
      const response = await fetch("/api/detect", { cache: "no-store" });
      setData((await response.json()) as DebugPayload);
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-heading text-2xl font-semibold tracking-tight">Debug</h2>
        <p className="text-sm text-muted-foreground">
          Local diagnostics for provider adapters. Credentials are never shown.
        </p>
      </div>

      <Card className="border-border/70 bg-card/80">
        <CardHeader>
          <CardTitle>Environment</CardTitle>
          <CardDescription>{data?.dbPath ?? "Loading…"}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          {(data?.notes ?? []).map((note) => (
            <p key={note}>• {note}</p>
          ))}
        </CardContent>
      </Card>

      <Card className="border-border/70 bg-card/80">
        <CardHeader>
          <CardTitle>Detection</CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="overflow-x-auto rounded bg-black/40 p-3 text-xs">
            {JSON.stringify(data?.detection ?? null, null, 2)}
          </pre>
        </CardContent>
      </Card>

      <Card className="border-border/70 bg-card/80">
        <CardHeader>
          <CardTitle>Normalized usage</CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="overflow-x-auto rounded bg-black/40 p-3 text-xs">
            {JSON.stringify(data?.usages ?? null, null, 2)}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}

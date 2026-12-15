"use client";

import { useCallback, useEffect, useState } from "react";
import { MenuBarSettings } from "@/components/dashboard/menu-bar-settings";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { DetectionStatus, ProviderId } from "@/lib/types";

interface ProvidersResponse {
  providers: Array<{
    id: ProviderId;
    name: string;
    enabled: boolean;
    integrationType: string;
    lastSuccessfulUpdate: string | null;
    lastError: string | null;
  }>;
  detection: DetectionStatus[];
  snippets: {
    claude: string;
    antigravity: string;
  };
}

export default function SettingsPage(): React.JSX.Element {
  const [data, setData] = useState<ProvidersResponse | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [manual, setManual] = useState({
    plan: "Pro",
    resetDate: "2026-08-20",
    cursorModelsUsedPercent: "19",
    otherModelsUsedPercent: "20",
    otherModelsAllowanceUsd: "20",
    onDemandUsedUsd: "0",
    onDemandLimitUsd: "10",
    notes: "",
  });

  const load = useCallback(async (): Promise<void> => {
    const [providersRes, manualRes] = await Promise.all([
      fetch("/api/providers", { cache: "no-store" }),
      fetch("/api/usage/manual", { cache: "no-store" }),
    ]);
    const providersJson = (await providersRes.json()) as ProvidersResponse;
    const manualJson = (await manualRes.json()) as {
      manual: {
        plan: string | null;
        resetDate: string;
        cursorModelsUsedPercent: number;
        otherModelsUsedPercent: number;
        otherModelsAllowanceUsd: number;
        onDemandUsedUsd: number;
        onDemandLimitUsd: number;
        notes: string | null;
      } | null;
    };
    setData(providersJson);
    if (manualJson.manual) {
      setManual({
        plan: manualJson.manual.plan ?? "Pro",
        resetDate: manualJson.manual.resetDate,
        cursorModelsUsedPercent: String(manualJson.manual.cursorModelsUsedPercent ?? 0),
        otherModelsUsedPercent: String(manualJson.manual.otherModelsUsedPercent ?? 0),
        otherModelsAllowanceUsd: String(manualJson.manual.otherModelsAllowanceUsd ?? 20),
        onDemandUsedUsd: String(manualJson.manual.onDemandUsedUsd ?? 0),
        onDemandLimitUsd: String(manualJson.manual.onDemandLimitUsd ?? 10),
        notes: manualJson.manual.notes ?? "",
      });
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  async function toggleProvider(provider: ProviderId, enabled: boolean): Promise<void> {
    await fetch("/api/providers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, enabled }),
    });
    await load();
  }

  async function configure(collector: "claude" | "antigravity"): Promise<void> {
    const response = await fetch("/api/providers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: collector === "claude" ? "claude" : "antigravity",
        configureCollector: collector,
      }),
    });
    const json = (await response.json()) as {
      configureResult?: { message: string };
    };
    setMessage(json.configureResult?.message ?? "Updated");
    await load();
  }

  async function copyText(text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
    setMessage("Copied to clipboard");
  }

  async function saveManual(): Promise<void> {
    const response = await fetch("/api/usage/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan: manual.plan,
        resetDate: manual.resetDate,
        cursorModelsUsedPercent: Number(manual.cursorModelsUsedPercent),
        otherModelsUsedPercent: Number(manual.otherModelsUsedPercent),
        otherModelsAllowanceUsd: Number(manual.otherModelsAllowanceUsd),
        onDemandUsedUsd: Number(manual.onDemandUsedUsd),
        onDemandLimitUsd: Number(manual.onDemandLimitUsd),
        notes: manual.notes || undefined,
      }),
    });
    if (!response.ok) {
      setMessage("Failed to save Cursor Spending values");
      return;
    }
    setMessage("Saved Cursor Spending values");
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-heading text-2xl font-semibold tracking-tight">Settings</h2>
        <p className="text-sm text-muted-foreground">
          Provider detection, collectors, and manual Cursor tracking.
        </p>
        {message ? <p className="mt-2 text-sm text-emerald-300">{message}</p> : null}
      </div>

      <MenuBarSettings />

      <div className="grid gap-4">
        {(data?.providers ?? []).map((provider) => {
          const detection = data?.detection.find((d) => d.provider === provider.id);
          return (
            <Card key={provider.id} className="border-border/70 bg-card/80">
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div>
                  <CardTitle>{provider.name}</CardTitle>
                  <CardDescription>{detection?.adapterMethod}</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor={`enabled-${provider.id}`}>Enabled</Label>
                  <Switch
                    id={`enabled-${provider.id}`}
                    checked={provider.enabled}
                    onCheckedChange={(checked) =>
                      void toggleProvider(provider.id, checked)
                    }
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <ul className="space-y-1 text-muted-foreground">
                  <li>{detection?.installed ? "✓ Installed" : "✗ Not installed"}</li>
                  {detection?.authenticated !== undefined ? (
                    <li>
                      {detection.authenticated
                        ? "✓ Authenticated"
                        : "⚠ Not authenticated"}
                    </li>
                  ) : null}
                  <li>
                    {detection?.usageAvailable
                      ? "✓ Usage available"
                      : "⚠ Usage unavailable"}
                  </li>
                  {detection?.collectorConfigured !== undefined ? (
                    <li>
                      {detection.collectorConfigured
                        ? "✓ Status collector configured"
                        : "⚠ Collector not configured"}
                    </li>
                  ) : null}
                  {detection?.executablePath ? (
                    <li className="font-mono text-xs">{detection.executablePath}</li>
                  ) : null}
                  {detection?.version ? <li>Version {detection.version}</li> : null}
                  {detection?.notes?.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>

                {provider.id === "claude" ? (
                  <div className="space-y-2 rounded-md border border-border/60 p-3">
                    <p className="font-medium">Claude status-line snippet</p>
                    <pre className="overflow-x-auto rounded bg-black/40 p-3 text-xs">
                      {data?.snippets.claude}
                    </pre>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void copyText(data?.snippets.claude ?? "")
                        }
                      >
                        Copy
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => void configure("claude")}
                      >
                        Configure automatically
                      </Button>
                    </div>
                  </div>
                ) : null}

                {provider.id === "antigravity" ? (
                  <div className="space-y-2 rounded-md border border-border/60 p-3">
                    <p className="font-medium">Antigravity status-line snippet</p>
                    <pre className="overflow-x-auto rounded bg-black/40 p-3 text-xs">
                      {data?.snippets.antigravity}
                    </pre>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void copyText(data?.snippets.antigravity ?? "")
                        }
                      >
                        Copy
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => void configure("antigravity")}
                      >
                        Configure automatically
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Live quota uses Antigravity CLI Keychain tokens against
                      Google Cloud Code. The IDE does not need to stay open.
                      The status-line collector is optional backup.
                    </p>
                  </div>
                ) : null}

                {provider.id === "cursor" ? (
                  <div className="space-y-3 rounded-md border border-border/60 p-3">
                    <p className="text-sm text-muted-foreground">
                      Personal Cursor uses the Cursor CLI account configured for this machine.
                      Work (Cursor) uses the IDE team session. Manual fields are
                      fallback only.
                    </p>
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="plan">Plan</Label>
                        <Input
                          id="plan"
                          value={manual.plan}
                          onChange={(e) =>
                            setManual((prev) => ({ ...prev, plan: e.target.value }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="reset">Reset date</Label>
                        <Input
                          id="reset"
                          placeholder="2026-08-20"
                          value={manual.resetDate}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              resetDate: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="cursor-models">Cursor Models used %</Label>
                        <Input
                          id="cursor-models"
                          value={manual.cursorModelsUsedPercent}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              cursorModelsUsedPercent: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="other-models">Other Models used %</Label>
                        <Input
                          id="other-models"
                          value={manual.otherModelsUsedPercent}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              otherModelsUsedPercent: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="other-allowance">
                          Other Models included ($)
                        </Label>
                        <Input
                          id="other-allowance"
                          value={manual.otherModelsAllowanceUsd}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              otherModelsAllowanceUsd: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="on-demand-used">On-Demand used ($)</Label>
                        <Input
                          id="on-demand-used"
                          value={manual.onDemandUsedUsd}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              onDemandUsedUsd: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="on-demand-limit">On-Demand limit ($)</Label>
                        <Input
                          id="on-demand-limit"
                          value={manual.onDemandLimitUsd}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              onDemandLimitUsd: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="notes">Notes</Label>
                        <Input
                          id="notes"
                          value={manual.notes}
                          onChange={(e) =>
                            setManual((prev) => ({
                              ...prev,
                              notes: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>
                    <Button onClick={() => void saveManual()}>
                      Save Cursor Spending values
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { MENU_BAR_PIN_LABELS, MenuBarPinSchema, TrayPayloadSchema, type MenuBarPin } from "@/lib/tray/types";

/** The Mac menu bar shows 1–4 indicators; 3–4 add a second column. */
const SLOT_COUNT = 4;

/** Slot 0 is required. Turning a later slot Off removes it so the picks after it move up; a slot only opens
 * once the one before it is set, so pins stay contiguous. */
function withSlot(pins: MenuBarPin[], index: number, pin: MenuBarPin | null): MenuBarPin[] {
  if (pin === null) return index === 0 ? pins : pins.filter((_, slot) => slot !== index);
  if (index < pins.length) return pins.map((selected, slot) => (slot === index ? pin : selected));
  if (index === pins.length) return [...pins, pin].slice(0, SLOT_COUNT);
  return pins;
}

export function MenuBarSettings(): React.JSX.Element {
  const [pins, setPins] = useState<MenuBarPin[]>([]);
  const [provider, setProvider] = useState("codex");
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/tray", { cache: "no-store" });
        if (!response.ok) throw new Error();
        const payload = TrayPayloadSchema.parse(await response.json());
        if (!active) return;
        setProvider(payload.selectedProvider);
        const fallback = MenuBarPinSchema.safeParse(`personal:${payload.selectedProvider}`);
        setPins(payload.menuBarPins ?? [fallback.success ? fallback.data : "personal:codex"]);
        setReady(true);
      } catch {
        if (active) setMessage("Could not load menu bar settings. Reload to try again.");
      }
    })();
    return () => { active = false; };
  }, []);

  async function save(): Promise<void> {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/tray", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "fixed", provider, menuBarPins: pins }),
      });
      if (!response.ok) throw new Error();
      setMessage("Saved. The Mac menu bar updates on its next sync (within 30 seconds).");
    } catch {
      setMessage("Could not save. Your previous indicators are still selected.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader>
        <CardTitle>Menu bar indicators</CardTitle>
        <CardDescription>Show one to four compact values in the Mac menu bar. Quotas keep their reset countdown. Work quota uses your signed-in Cursor member.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {Array.from({ length: SLOT_COUNT }, (_, index) => (
          <div key={index} className="grid items-center gap-2 sm:grid-cols-[8rem_1fr]">
            <Label htmlFor={`menu-pin-${index}`}>Indicator {index + 1}</Label>
            <select id={`menu-pin-${index}`} disabled={!ready || saving || index > pins.length}
              className="h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
              value={pins[index] ?? ""}
              onChange={(event) => {
                const parsed = MenuBarPinSchema.safeParse(event.target.value);
                const pin = parsed.success ? parsed.data : null;
                setPins((previous) => withSlot(previous, index, pin));
                setMessage("");
              }}>
              {index > 0 ? <option value="">Off</option> : null}
              {MenuBarPinSchema.options.map((pin) => (
                <option key={pin} value={pin} disabled={pins.some((selected, slot) => slot !== index && selected === pin)}>{MENU_BAR_PIN_LABELS[pin]}</option>
              ))}
            </select>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Cursor Weekly and Grok Weekly share the same personal pool. Grok API shows the separate Cursor API allowance. Work Cursor uses a separate login.</p>
        <Button onClick={() => void save()} disabled={!ready || saving}>{saving ? "Saving…" : "Save indicators"}</Button>
        <p role="status" className="text-sm text-muted-foreground">{message}</p>
      </CardContent>
    </Card>
  );
}

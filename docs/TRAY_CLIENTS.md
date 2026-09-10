# Native menu-bar and tray clients

Model Usage keeps collection, quota-window selection, rounding, and machine preferences in the local Next.js process. Platform clients are deliberately thin renderers of a versioned loopback API.

## Contract

```http
GET http://127.0.0.1:3999/api/tray
GET http://127.0.0.1:3999/api/tray?live=1
```

The cached request is inexpensive and suitable for opening a panel. `live=1` refreshes providers and can take up to 90 seconds. Every platform client runs this live sync on startup and every 30 seconds; clients allow only one sync at a time, so a slow refresh skips overlapping timer ticks. Provider rate-limit cooldowns still take precedence over forced syncs, and tray syncs do not refetch the OpenCode Zen catalog on every tick.

Headline fields:

```json
{
  "schemaVersion": 1,
  "selectedProvider": "codex",
  "selectedProviderName": "Codex",
  "quotaWindow": "five-hour",
  "available": true,
  "selectedWindow": {
    "id": "primary",
    "name": "5 hour",
    "remainingPercent": 89,
    "resetDescription": "4h 44m"
  }
}
```

The payload also contains normalized `providers`, `ranking`, `freeModels`, and the ten canonical `rainbowStops`. Clients must reject unknown schema versions rather than guessing.

For Codex, the headline selects `primary`; for Claude it selects `five_hour`; for Antigravity it selects `gemini-5h`; and for Cursor it selects `included-total`, because Cursor does not report a five-hour limit. Other limits remain available in provider details but do not drive the menu-bar percentage.

## Provider preference

Preferences are local to each machine and stored in ignored `data/tray-preferences.json`:

```json
{
  "mode": "system",
  "provider": "codex",
  "quotaWindow": "five-hour"
}
```

Update them through the API:

```bash
curl -X PUT http://127.0.0.1:3999/api/tray \
  -H 'Content-Type: application/json' \
  -d '{"mode":"fixed","provider":"claude","quotaWindow":"five-hour"}'
```

Use `mode: system` to follow platform defaults. Resolution order is:

1. Explicit `?provider=` preview override
2. Fixed preference
3. `MODEL_USAGE_DEFAULT_PROVIDER`
4. Omarchy's `~/.config/omarchy/defaults/agent`
5. Stored fallback provider (Codex by default)

Windows and macOS do not expose a universal system-wide coding-agent preference, so use a fixed preference or `MODEL_USAGE_DEFAULT_PROVIDER` there.

## Clients

| Client | Native integration | Source |
|---|---|---|
| Omarchy | Quickshell bar widget + `KeyboardPanel` | [`platforms/omarchy`](../platforms/omarchy) |
| Ubuntu GNOME | GNOME Shell status-area extension | [`platforms/ubuntu-gnome`](../platforms/ubuntu-gnome) |
| Windows | WPF + Win32 `NotifyIcon` | [`platforms/windows`](../platforms/windows) |
| macOS | AppKit `NSStatusItem` + `NSPopover`, SwiftUI content | [`platforms/macos`](../platforms/macos) |
| Electron | Cross-platform `Tray` + sandboxed `BrowserWindow` fallback | [`platforms/electron`](../platforms/electron) |

All clients:

- Show the selected provider's five-hour percentage and reset countdown at a glance
- Live-sync providers on startup and every 30 seconds without overlapping requests
- Offer an explicit live refresh
- Render the rainbow against a fixed 0–100 scale (red → orange → yellow → green → blue)
- Keep credentials and provider collection in the loopback service

## Signing

Local source builds do not require paid signing programs. Public prebuilt distribution is different:

- macOS: Developer ID signing and notarization avoid Gatekeeper warnings
- Windows: Authenticode signing avoids SmartScreen warnings
- Ubuntu/Omarchy: package/repository signatures are optional but recommended for public distribution

Electron does not bypass operating-system signing requirements.

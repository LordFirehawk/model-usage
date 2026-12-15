# Native menu-bar and tray clients

Model Usage keeps collection, quota-window selection, rounding, and machine preferences in the local Next.js process. Platform clients are deliberately thin renderers of a versioned loopback API.

## Contract

```http
GET http://127.0.0.1:3999/api/tray
GET http://127.0.0.1:3999/api/tray?live=1
GET http://127.0.0.1:3999/api/tray?live=1&refreshZen=1
```

The cached request is inexpensive and suitable for opening a panel. `live=1` refreshes providers and can take up to 90 seconds. `refreshZen=1` also refreshes the OpenCode Zen catalog when combined with `live=1`; the Mac Free tab uses this for manual refresh. Every platform client runs provider sync on startup and every 30 seconds. Provider rate-limit cooldowns still take precedence over forced syncs, and background tray syncs do not refetch the OpenCode Zen catalog on every tick.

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

The Mac popover adds a Work tab by calling `GET /api/work/cursor` (refresh uses `?force=1`). That is a second endpoint. Do not bump tray `schemaVersion` to carry team spend. Work itself splits Me (the signed-in Cursor member only) from Team (plan, pool, top spenders).

For Codex, the headline selects `primary`; for Claude it selects `five_hour`; for Antigravity it selects `gemini-5h`; and for Cursor it selects `cursor-models`, because Cursor does not report a five-hour limit. Other limits remain available in provider details but do not drive the menu-bar percentage.

## Provider preference

Preferences are local to each machine and stored in ignored `data/tray-preferences.json`:

```json
{
  "mode": "system",
  "provider": "codex",
  "quotaWindow": "five-hour"
}
```

The macOS client has one menu-bar item showing one to four compact readings
beside one app icon; clicking anywhere on it opens the same tray:

```
1 selected      2 selected       3 selected        4 selected
[ Model A ]     [ Model A ]      [ A ] [ C ]       [ A ] [ C ]
                [ Model B ]      [ B ]             [ B ] [ D ]
```

One or two readings stack in a single column with the full text
(`Gemini 82% · 3h 12m`). A third or fourth adds a second column to the right
(8 pt gap, each column as wide as its widest row) and, to save menu-bar width
next to the notch, every row switches to a compact label: no ` · ` separator and
the countdown cut to its largest unit (`Gemini 82% 3h`, `Qwen 69% 12d`). The
stale `!` marker stays. The tooltip lists every selected indicator.

Choose them directly in the tray using **Menu bar → Indicator 1–4**. Selections
save automatically and update the menu bar immediately. Indicator 1 is required;
choose **Off** for a later slot to remove it (the slots after it move up), and a
slot only opens once the one before it is set. The same selectors are in the tray
Settings.
The web Settings page remains available too; browser changes appear within 30 seconds. Each quota keeps its reset countdown; reset timestamps
travel alongside display descriptions so countdowns tick without a provider fetch.
The panel is 440 × 640 points and uses an `NSPopover` anchored to whichever
combined menu-bar item.

The optional `menuBarPins` preference is an ordered array of one to four distinct
values: `personal:codex`, `personal:claude`, `personal:antigravity`,
`personal:antigravity-argon`, `personal:antigravity-gpt`, `personal:cursor`,
`personal:cursor-api`, `personal:muse`, `personal:qwen`, `work:cursor`, or
`work:cursor-daily`. The Mac client ignores a pin it does not know yet instead of
rejecting the payload. Work Cursor quota uses the
signed-in member's tighter included/API allowance and the billing-cycle reset;
it never substitutes the team's quota. Daily work value is an API valuation in
dollars, not a quota, so it has no quota-reset countdown. Missing data shows `—`.
An exclamation mark flags cached quota data after a failure or ten minutes of age.

These fields are additive to tray schema 1. Existing clients keep their selected
provider behavior, and old preference writes preserve configured pins. Until pins
are saved, the Mac's existing Personal/Work value preference remains in effect.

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
| macOS | AppKit `NSStatusItem` + `NSPopover`, SwiftUI content. Personal/Work, then Me/Team. Work uses `GET /api/work/cursor`, not tray schema 2. Menu-bar percent is tinted by remaining. | [`platforms/macos`](../platforms/macos) |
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

Personal menu bar indicators select a specific quota pool: Codex and Claude use
only their five-hour windows; Google offers Gemini five-hour, Argon weekly, and
GPT/Codex five-hour indicators. Personal Cursor offers separate monthly Cursor
models (Grok/Composer) and API models indicators. The live Cursor models gauge
uses `autoPercentUsed`.
Qwen (`personal:qwen`) shows its monthly Credits quota; it has no five-hour or
weekly window. Like every indicator it shows the remaining percentage
(`Qwen 69% · 12d 3h`); the tooltip also gives the share used.
Both web settings and native settings allow up to four indicators. Existing work
quota and daily API value indicators retain their behavior.

## Qwen in the Mac tray

The tray provider `qwen` (`source: "estimated"`) carries one limit, `monthly`
("Monthly credits"). Its numbers are estimated from local logs, not read from
Qwen. The Usage tab shows it as a full-width card directly under the Google card.
The card's single bar runs 0 → 100 for the month and fills by the share **used**
(`100 − remainingPercent`) in one calm colour, not the remaining-capacity
rainbow. Beside it are the server's `valueLabel`
(`31% used · 13,950 / 45,000 credits (est.)`) and a countdown from `resetsAt`
(`Resets in 12d`). A small **ESTIMATE** tag in the card header marks the source.

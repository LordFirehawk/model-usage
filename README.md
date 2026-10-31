# Local AI Usage Dashboard

One local dashboard for monitoring AI coding subscription capacity across:

- OpenAI Codex
- Anthropic Claude Code
- Google Antigravity
- Cursor

It also snapshots which [OpenCode Zen](https://opencode.ai/docs/zen/) models are free at each refresh. That catalog is not a usage provider and does not need an API key.

All usage data stays on this machine. The app binds to `127.0.0.1` and is not intended for cloud deployment.

## Running

Use Node.js 22 or newer. If you use `nvm`, the repository includes an
`.nvmrc`:

```bash
nvm install
nvm use
```

```bash
pnpm install
pnpm dev
```

`pnpm dev` listens on [http://127.0.0.1:3998](http://127.0.0.1:3998) so it does not collide with the production/login server on port **3999**.

Production-style local API (also what the macOS LaunchAgent runs after `platforms/macos/install-service.sh`):

```bash
pnpm build
pnpm start
```

Open [http://127.0.0.1:3999](http://127.0.0.1:3999) for the login/production server.

Provider integrations are optional per machine. The dashboard still starts
when Codex, Claude Code, Antigravity, Cursor, `pi`, their credentials, or their
local history files are absent. Missing providers are shown as unavailable and
do not prevent installed providers from refreshing. Install and sign in only to
the providers you want to track on that machine.

The Cursor team page is also optional. On a machine without the matching
Cursor IDE work profile it shows an unavailable message and does not affect the
main dashboard.

The Work page also has a GitHub Copilot section. It reads the organisation's
Copilot billing (AI credits used, what they are worth at $0.01 each, seats, the
month total so far and a month-end projection) through your `gh` login, so it
needs `gh auth login` with an org admin account. Set `AI_USAGE_COPILOT_ORG` to
pick the organisation; otherwise the first org you administer with Copilot
seats is used. Credits are org-wide: GitHub does not report them per member.

Each machine creates its own `data/usage.sqlite`. Copy that file separately
only if you also want to transfer existing history; otherwise the new machine
starts with an empty local history.

## Privacy

> All usage information stays on this machine.

The app stores snapshots in local SQLite (`data/usage.sqlite`). It does not upload usage, use cloud databases, or send provider credentials to the browser. The public OpenCode Zen catalog is read without a user API key.

Account matching is configurable and contains no built-in personal identity. Copy
`.env.example` to `.env.local` if you want strict matching for one account or
want to mark work/team email domains. Keep `.env.local` private and uncommitted.

## Providers

### Codex

**Method:** Local Codex app-server JSON-RPC  
**Endpoint:** `account/rateLimits/read`  
**Detected version on this machine during build:** `0.144.6`

Codex is queried through a short-lived local `codex app-server --listen stdio://` process. This reads ChatGPT/Codex subscription rate limits, not API-token billing.

### Claude Code

**Primary method:** Live OAuth `GET /api/oauth/usage` using Claude Code Keychain credentials  
**Fields:** `five_hour`, `seven_day` (shown as Current session / Weekly)

Requires an active Claude Code login (`claude auth login`). Tokens are read only — this app does not refresh them.

**Fallback:** Claude Code status-line JSON (`rate_limits.five_hour`, `rate_limits.seven_day`)

Claude can also pipe status-line JSON into `scripts/claude-statusline.sh`, which posts to:

```text
POST http://127.0.0.1:3999/api/ingest/claude
```

Configure from **Settings**, or add:

```json
{
  "statusLine": {
    "type": "command",
    "command": "/absolute/path/to/model-usage/scripts/claude-statusline.sh"
  }
}
```

to `~/.claude/settings.json`.

Collector CLI:

```bash
pnpm collector -- ingest claude < payload.json
```

### Antigravity

**Method:** Antigravity CLI Keychain OAuth → Cloud Code `retrieveUserQuotaSummary`
**Detected version on this machine during build:** `1.1.12`

Live quota does **not** require the Antigravity IDE. After a one-time `agy` sign-in, tokens live in the macOS Keychain (`service=gemini`, `account=antigravity`). Refresh uses:

```text
POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary
```

and maps the same buckets as the Antigravity UI:

- Gemini weekly / Gemini 5 hour
- Claude + GPT weekly / Claude + GPT 5 hour

If Keychain tokens are missing, a running local `language_server` or status-line ingest is used as fallback.

Optional status-line backup: `scripts/antigravity-statusline.sh` → `/api/ingest/antigravity`.

```bash
pnpm collector -- ingest antigravity < payload.json
pnpm collector -- refresh antigravity
```

### Cursor

**Method:** Manual tracking in v1

No reliable official personal subscription endpoint was wired for the first version. Enter monthly allowance / used / reset date in Settings. Values are marked **Manual**.

### OpenCode Zen free models

This is a catalog snapshot, not token usage. On each dashboard refresh the app reads the public sources and stores which models were free at that exact time (stamped in `Africa/Johannesburg`):

- Pricing / “The free models” notes: [https://opencode.ai/docs/zen/](https://opencode.ai/docs/zen/)
- Model ids: `GET https://opencode.ai/zen/v1/models` (`id`, `object`, `created`, `owned_by` only — no pricing)

A leftover API id is not treated as free if the docs/pricing table no longer list that promo (for example `deepseek-v4-flash-free` after it ended). From/to dates are stored only when the docs publish them. “Limited time” is stored as an unpublished / unknown end — the app does not invent dates.

History (`/history`) keeps each refresh snapshot so you can see what was free when you last refreshed.

## Collector

```bash
pnpm collector -- refresh codex
pnpm collector -- refresh claude
pnpm collector -- refresh antigravity
pnpm collector -- refresh cursor
pnpm collector -- refresh zen
pnpm collector -- ingest claude < fixtures/claude.json
```

## Troubleshooting

```bash
codex --version
codex login status
claude --version
agy --version
cursor --version
```

Useful pages:

- `/` dashboard
- `/settings` detection + collector setup
- `/history` SQLite snapshots (quota remaining + Zen free-model catalogs)
- `/debug` adapter diagnostics

If Claude shows unavailable: open Claude Code after configuring the status-line collector so rate limits are emitted after the first API response.

If Antigravity shows unavailable: run `agy` once and complete Google sign-in. The IDE does not need to stay open.

## Native menu-bar and tray clients

The repository includes native clients backed by the versioned `GET /api/tray` loopback contract:

| Platform | Client |
|---|---|
| Omarchy | [Quickshell bar panel](platforms/omarchy/README.md) |
| Ubuntu GNOME | [GNOME top-bar extension](platforms/ubuntu-gnome/README.md) |
| Windows | [WPF/Win32 system-tray client](platforms/windows/README.md) |
| macOS | [SwiftUI/AppKit menu-bar client](platforms/macos/README.md) |
| Cross-platform | [Electron fallback](platforms/electron/README.md) |

Each client shows the selected machine provider's **five-hour** capacity. Codex uses its `primary` window and Claude uses `five_hour`; weekly values remain panel details and do not drive the bar/tray percentage. Capacity bars use the same fixed red → orange → yellow → green → blue scale on every platform.

See [Native menu-bar and tray clients](docs/TRAY_CLIENTS.md) for the API contract, preference resolution, installation model, and signing notes.

## Development

```bash
pnpm test
pnpm lint
```

Platform clients are built independently in CI on Ubuntu, Windows, and macOS. The Electron fallback lives in the pnpm workspace under `platforms/electron`.

## Architecture notes

```text
Next.js (127.0.0.1)
  └── provider adapters
        ├── Codex app-server
        ├── Claude statusline ingest
        ├── Antigravity Cloud Code quota / statusline
        └── Cursor manual
  └── OpenCode Zen free-model catalog (docs + public models list)
  └── SQLite snapshots
  └── Dashboard / History / Settings / Debug
  └── Versioned /api/tray contract
        ├── Omarchy QML
        ├── Ubuntu GNOME Shell
        ├── Windows WPF/Win32
        ├── macOS SwiftUI/AppKit
        └── Electron fallback
```

Integration decisions are recorded in each adapter’s `adapterMethod` string and shown on the Debug page.

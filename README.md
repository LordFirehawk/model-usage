# Local AI Usage Dashboard

One local dashboard for monitoring AI coding subscription capacity across:

- OpenAI Codex
- Anthropic Claude Code
- Google Antigravity
- Cursor

All usage data stays on this machine. The app binds to `127.0.0.1` and is not intended for cloud deployment.

## Running

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3999](http://127.0.0.1:3999).

Production-style local start:

```bash
npm run build
npm run start
```

## Privacy

> All usage information stays on this machine.

The app stores snapshots in local SQLite (`data/usage.sqlite`). It does not upload usage, use cloud databases, or send provider credentials to the browser.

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
npm run collector -- ingest claude < payload.json
```

### Antigravity

**Method:** Local `language_server` `GetUserStatus` + optional status-line quota JSON  
**Detected version on this machine during build:** `1.1.11`

When Antigravity is running, the adapter discovers the local loopback `language_server`, calls:

```text
/exa.language_server_pb.LanguageServerService/GetUserStatus
```

and maps:

- per-model `quotaInfo.remainingFraction` / `resetTime`
- prompt/flow credit balances

It does **not** flatten multiple quotas into one number.

Optional status-line backup: `scripts/antigravity-statusline.sh` → `/api/ingest/antigravity`.

```bash
npm run collector -- ingest antigravity < payload.json
npm run collector -- refresh antigravity
```

### Cursor

**Method:** Manual tracking in v1

No reliable official personal subscription endpoint was wired for the first version. Enter monthly allowance / used / reset date in Settings. Values are marked **Manual**.

## Collector

```bash
npm run collector -- refresh codex
npm run collector -- refresh claude
npm run collector -- refresh antigravity
npm run collector -- refresh cursor
npm run collector -- ingest claude < fixtures/claude.json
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
- `/history` SQLite snapshots
- `/debug` adapter diagnostics

If Claude shows unavailable: open Claude Code after configuring the status-line collector so rate limits are emitted after the first API response.

If Antigravity shows unavailable: open the Antigravity app/CLI so `language_server` is listening on localhost.

## Development

```bash
npm test
npm run lint
```

## Architecture notes

```text
Next.js (127.0.0.1)
  └── provider adapters
        ├── Codex app-server
        ├── Claude statusline ingest
        ├── Antigravity GetUserStatus / statusline
        └── Cursor manual
  └── SQLite snapshots
  └── Dashboard / History / Settings / Debug
```

Integration decisions are recorded in each adapter’s `adapterMethod` string and shown on the Debug page.

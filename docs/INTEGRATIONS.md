# Provider integration methods

Recorded against the CLIs available on this machine while building the MVP.

## Codex

- **Detected version:** `codex-cli 0.144.6`
- **Method:** Local Codex app-server JSON-RPC over stdio
- **Call:** `initialize` → `account/rateLimits/read`
- **Auth:** ChatGPT login via `codex login status`
- **Not used:** OpenAI API token billing

## Claude Code

- **Detected version:** `2.1.226`
- **Primary method:** Live OAuth `GET https://api.anthropic.com/api/oauth/usage`
  - Auth: Claude Code macOS Keychain entry `Claude Code-credentials` (or `~/.claude/.credentials.json`)
  - Headers: `Authorization: Bearer …`, `anthropic-beta: oauth-2025-04-20`, `User-Agent: claude-code/<version>`
  - Maps `five_hour` / `seven_day` utilization → Current session / Weekly
  - Does **not** refresh OAuth tokens (single-use refresh would break Claude Code) — run `claude auth login` when expired
- **Fallback:** Status-line JSON ingest (`rate_limits.five_hour` / `seven_day`)
- **Ingress:** `scripts/claude-statusline.sh` → `POST /api/ingest/claude`
- **CLI helper:** `npm run collector -- ingest claude`

## Antigravity

- **Detected version:** `agy 1.1.11`
- **Primary method:** Local `language_server` ConnectRPC
  - `POST /exa.language_server_pb.LanguageServerService/GetUserStatus`
  - CSRF token + loopback port discovered from the running process
- **Secondary method:** Status-line `quota` object ingest
- **Normalization:** Effort variants collapsed to model families; multiple quotas kept separate

## Cursor

- **Detected:** `cursor` on PATH
- **Method (v1):** Manual monthly allowance tracking
- **Reason:** No reliable official personal subscription usage endpoint wired for MVP
- **Marked as:** `Manual`

# Provider integration methods

## Snapshot freshness and pace

Failed provider refreshes retain the previous limits, source, and successful
`lastUpdated` timestamp. `lastAttemptAt` records the attempt separately. Failed
data remains unavailable for capacity ranking; the dashboard labels retained
values as outdated. Automatic failed probes back off for one minute, while 429
cooldowns still take precedence over manual refresh.

Codex's reported window duration and known Claude/Antigravity quota windows feed
linear pace estimates. Projections use the snapshot's measurement time, require
at least 5% of the window (and one minute) to have elapsed, and are omitted for
unknown or expired windows. They are estimates, not predictions of future activity.

## Estimated model value

Claude and Codex model history now carries estimated API value separately from
provider-reported cost. Pricing is applied per usage event, including cache reads,
cache writes, Claude's explicit one-hour cache writes, and catalog-provided
long-context tiers. Codex output already contains reasoning tokens, so reasoning
is not added a second time. Measured token totals remain visible for unpriced models.

Bundled prices in `src/fixtures/model-pricing.json` are a 2026-10-31 subset of
[LiteLLM's catalog](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json).
The server refreshes that public catalog in the background at most hourly using
ETag revalidation, with disk cache in `data/model-pricing-cache.json`. Usage and
credentials are not included in pricing requests. Optional
`data/model-pricing-overrides.json` uses the same per-token rate fields and wins
over the public catalog. Exact names and dated aliases resolve; unknown and fast
variants without explicit rates stay unpriced. If any event for a model lacks a
required rate, that model's dollar estimate is omitted and the UI explains why.
These estimates are API-rate value, not subscription billing.

Claude credentials and log history respect `CLAUDE_CONFIG_DIR`. A fresh file
credential can replace an expired Keychain candidate; rejected Keychain tokens
can fall back to a different fresh file credential. Shared Claude refresh tokens
remain owned by Claude Code.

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
- **CLI helper:** `pnpm collector -- ingest claude`

## Antigravity

- **Detected version:** `agy 1.1.12`
- **Primary method:** Antigravity CLI Keychain OAuth (macOS `gemini` / `antigravity`)
  - Refresh via Google OAuth installed-app client
  - `POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`
  - Plan from `loadCodeAssist` `paidTier` / `currentTier`
  - IDE does not need to be running
- **Fallback:** Local `language_server` ConnectRPC `GetUserStatus` when already running
- **Secondary method:** Status-line `quota` object ingest
- **Normalization:** Gemini and Claude+GPT weekly / 5-hour buckets kept separate

## Cursor

- **Detected:** `cursor` on PATH
- **Method (v1):** Manual monthly allowance tracking
- **Reason:** No reliable official personal subscription usage endpoint wired for MVP
- **Marked as:** `Manual`

## OpenCode Zen free models

- **Not a usage provider.** Catalog snapshot only; no user API key.
- **Sources:** [Zen docs pricing / free-model notes](https://opencode.ai/docs/zen/) and `GET https://opencode.ai/zen/v1/models`
- **Filter:** a model is free only when the pricing table Input column is `Free`. Leftover API ids (for example `deepseek-v4-flash-free` after the promo ended) are excluded.
- **Dates:** stored only when published. “Limited time” is unpublished / unknown end.
- **Stamp:** timezone-aware `Africa/Johannesburg` on each refresh. Persisted in SQLite for `/history`.

### Qwen Token Plan Individual

Qwen estimates monthly credits from both of Qwen Code's local logs under `QWEN_HOME` (or `~/.qwen`): the per-request `usage/token-usage-YYYY-MM.jsonl` files and the per-session `usage_record.jsonl`. The per-request log is primary. Qwen Code writes the session totals under a different ID from the per-request lines for the same run, and under T3 Code it writes overlapping totals per turn, so a session total only replaces a run's lines when it pairs with exactly that run by time and holds more tokens, and is added on its own only when no per-request lines fall in its time span. Only requests made by Qwen Code on this Mac are counted. Qwen has not published credit rates, so the bundled rates are estimates; the cached-input rate (155 per 1M) was refit to the real quota-exhaustion point on 2026-11-19. When Qwen's API answers `429 insufficient_quota`, Qwen Code logs it in `~/.qwen/debug/*.txt`; the provider reads that and reports 100% used until the reset time the error gives. Set the renewal day and UTC reset time with `PUT /api/qwen-plan` (`{ "renewalDay": 16, "renewalTimeUtc": "16:00" }`), and calibrate the current window against the console with `{ "consoleUsedCredits": 1234 }`. Calibration expires at the next renewal, and changing the renewal day or time clears it.

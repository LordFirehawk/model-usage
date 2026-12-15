# Usage tracking findings for the repository overhaul

Reviewed: 2026-11-14.

This document captures the review of model-usage against the ccusage and T3 Code research. It is an input to the planned overhaul of the entire repository and codebase, not an implementation specification or authorization to begin that overhaul. Usage collection, attribution and history will be a substantial part of that work.

## Review scope and evidence

The review covered the working tree, including pre-existing uncommitted Muse and pricing changes. It did not establish which changes were deployed to the service on port 3999. No implementation changes were made during the review. T3 database findings below come from the supplied research; the database and secrets were not opened during this review.

Research sources, outside this repository:

- [Brief](../firehawks-grimoire/research/2026-11-14-agent-squad-repos/model-usage-brief.md)
- [T3 usage findings](../firehawks-grimoire/research/2026-11-14-agent-squad-repos/t3-usage-findings.md)
- [ccusage trial — followup.md, section 1](../firehawks-grimoire/research/2026-11-14-agent-squad-repos/followup.md)
- [Original ccusage review — README.md, section 8](../firehawks-grimoire/research/2026-11-14-agent-squad-repos/README.md)

These findings are dated evidence. Revalidate them against the code and installed tool versions before implementation.

## Main conclusion

The largest gaps are project/thread attribution, subagent usage, additional provider coverage and durable token history. Some collection proposed by the research already exists: model-usage scans Claude/Codex logs and calls Cursor's usage-events endpoint. Extend or replace those collectors based on reconciliation results rather than adding overlapping collection blindly.

Keep model-usage's live quota integrations authoritative for remaining capacity and resets. Use ccusage initially as an independent reconciliation reference. Treat T3 as optional enrichment for attribution and otherwise unavailable usage.

## What model-usage tracks today

| Provider | Sources and current coverage | Missing coverage |
| --- | --- | --- |
| Codex | Local `codex app-server` supplies subscription windows, resets and credits. Scanner reads `~/.codex/sessions/**/*.jsonl` and groups input, output, cached input, calls and estimated API value by model for the current quota window. | Session/project breakdowns, separate reasoning totals, compressed `.jsonl.zst` support and durable token history. |
| Claude Code | OAuth usage API supplies five-hour, weekly, model-specific weekly limits and extra usage where returned. Status-line ingest is fallback. Local project transcripts supply per-model input, output, cache reads/writes, calls and estimated API value for the current weekly window. | Session/project reporting, speed attribution, durable token history and explicit event deduplication. |
| Antigravity | Cloud Code quota API through CLI OAuth; local language-server and status-line fallbacks. Tracks remaining quota buckets and resets, with credit fields where available. | Model/token/cost history. Model stats explicitly report this unavailable. |
| Cursor personal | Live CLI-authenticated DashboardService calls supply spending, allowance percentages, resets and on-demand usage. `GetFilteredUsageEvents` supplies current-period model tokens, cache tokens, event counts and reported cost. Local request/Composer records supply fallback counts or units. | Durable event history, daily personal reporting, thread/project attribution, explicit fast-mode and Grok Bot views. Personal-subscription filtering needs validation against account-wide research coverage. |
| Muse | Working-tree provider runs `muse usage --json` for five-hour and weekly allowance, tier and resets. | Token/model/session/cost collection. Muse is absent from the model-stats provider schema and collector. |
| Copilot work organisation | GitHub billing APIs through `gh` authentication supply credits, gross/net dollar values, seats, daily usage, source breakdown and projections. | Local CLI token/model/session attribution. Organisation billing has a different scope from personal CLI activity. |
| Cursor work/team | Separate IDE-authenticated reader supplies team spending, per-user and model tokens/cost, daily analytics and viewer usage. | T3 thread attribution and a durable event ledger. |
| Pi / OpenCode Zen | Pi supplies model discovery. Zen supplies dated free-model catalog snapshots. | Neither constitutes token-usage tracking. OpenCode usage itself is not collected. |

The README still describes Cursor as manual, while the current code supports live collection with manual fallback. Documentation and implementation must be reconciled during the overhaul.

Code references:

- [Provider registration](src/lib/providers/index.ts)
- [Model-stat collectors](src/lib/model-stats/index.ts)
- [Claude scanner](src/lib/model-stats/claude.ts)
- [Codex scanner](src/lib/model-stats/codex.ts)
- [Cursor personal events](src/lib/model-stats/cursor.ts)
- [Muse allowance](src/lib/providers/muse.ts)
- [Copilot billing](src/lib/copilot/collect.ts)
- [Cursor team collection](src/lib/cursor-team/collect.ts)

## Refresh and persistence today

- The open dashboard requests refreshes every three minutes. Provider refresh policy uses a three-minute freshness window and rate-limit cooldowns.
- Claude/Codex model scans run when requested, including dashboard bootstrap. This is not a durable background token-ingestion pipeline.
- Cursor personal model stats have a 30-minute disk cache.
- Work Copilot and Cursor team caches use ten and twenty minutes respectively, with bounded stale responses.
- SQLite stores latest provider payloads, quota snapshots, ingest payloads, manual Cursor settings and Zen snapshots.
- Quota snapshots are deduplicated; unchanged values become eligible for another snapshot after thirty minutes.
- There is no dedicated token-event, session, project or daily model-history storage. Current model totals are recomputed or cached aggregates.

References: [storage schema](src/lib/db/schema.ts), [snapshot handling](src/lib/db/repository.ts), [refresh policy](src/lib/dashboard/refresh-policy.ts), [dashboard](src/components/dashboard/dashboard-client.tsx), [pricing](src/lib/model-stats/pricing.ts).

## Gap list and potential sources

| Capability | Current status | What the research can supply |
| --- | --- | --- |
| Claude/Codex model totals and API estimates | Partly covered | ccusage provides an independent reconciliation reference before deciding whether to replace either scanner. |
| Daily/weekly/monthly and session reports | Partial: current-window model totals | ccusage JSON or retained normalized log records can supply these dimensions. |
| Compressed Codex logs and richer token categories | Missing | T3's scanner supports `.jsonl.zst` and reasoning fields. Evaluate its parsing approach or the pinned ccusage release's capabilities. |
| Muse and Pi tokens | Missing | T3 scan cache, or direct readers for their session logs. |
| Copilot CLI tokens | Missing | ccusage; T3 turns can supplement activity run inside T3. Keep separate from organisation billing. |
| Antigravity tokens | Missing | T3 turn usage covers recorded T3 activity only. Outside-T3 usage remains open. |
| Project/thread names | Missing | Join provider session IDs to T3 provider-thread mappings, then threads/projects. ccusage also provides session/project-path information. |
| Parent/subagent attribution | Missing | T3 subagent relationships plus attributed usage. Relationships alone do not establish additive cost. |
| Speed/fast-mode reports | Missing | T3 scan records carry speed; Cursor event model names can expose fast variants. |
| Grok/Composer/Grok Bot account activity | Partial: existing Cursor events reader | Extend and validate the existing reader. T3's cache is a comparison/backfill candidate, not a necessary new authentication dependency. |
| Cross-source model normalization | Missing | Requires an explicit alias map. ccusage also leaves this unresolved; the research identifies the problem rather than solving it. |
| Durable token history | Missing | Persist normalized records locally. CLI logs and T3 caches do not guarantee retention. |
| Cross-machine attribution | Missing | T3 host fingerprints help for scanned logs. Cursor account events are already account-wide and require different deduplication rules. |
| Burn-rate projections | Partial: quota pacing exists | ccusage blocks can supplement token-burn estimates. Live provider resets remain authoritative. |

## Research details worth preserving

- The ccusage trial used version `20.0.51`; pin a reviewed version rather than executing `@latest` in production collection.
- Candidate commands from the trial are `ccusage daily --by-agent --json` and `ccusage claude session --json`. Validate exact syntax and output contracts before integration.
- ccusage found local data for Claude Code, Codex and Copilot CLI. Detection of another source did not imply usable usage rows. No Cursor or Muse source was available.
- ccusage five-hour blocks are estimates: the trial's predicted reset differed from the live quota service. Never substitute them for authoritative resets.
- Project names may be encoded paths, with old project names remaining in logs.
- T3's scan cache covers Claude, Codex, Muse and Pi. Its records include timestamps, model, session ID, token categories, dedupe key, optional reported cost and speed.
- T3's Cursor account cache contains account-wide events, including Grok Bot and activity on other machines.
- T3 provider-turn records supply partial Antigravity, Copilot and Muse coverage, among other providers, but no Cursor per-turn token usage was found.
- The research matched all 19 tested Claude sessions to T3 threads through provider-native session IDs. This does not establish join reliability for every provider or retention period.
- T3's scan cache is not a retention guarantee: the research found pruning and did not resolve the exact retention rules.

## Risks and open questions

### Counting and overlapping sources

Claude currently sums assistant records without an explicit dedupe key. Codex retains final `last_token_usage` between turn contexts. Verify whether these approaches accurately capture activity without duplication or omissions. These are review concerns, not confirmed discrepancies.

CLI logs, ccusage output and T3 turns may describe the same activity. Parent totals may overlap child usage. Account-wide Cursor events must not be imported once per machine. Decide source precedence and stable dedupe identities before combining totals.

### Cost semantics and model identities

Keep estimated API value, Cursor-reported cost and GitHub billed spend distinct. None should silently become subscription spend. Current pricing already uses LiteLLM, bundled fallback rates and local overrides. Historical estimates can change when repriced; decide whether to preserve price provenance and original estimates.

Normalize aliases explicitly while retaining raw model names and speed variants. Do not merge away evidence needed to distinguish standard and fast runs.

### Cursor completeness and the reserve

The personal reader filters subscription events, caps pagination and assumes newest-first ordering. Confirm inclusion of Grok Bot, on-demand activity and other-machine events. The current UI is not evidence of complete account coverage.

The supplied reserve rule refers to a seven-day Cursor models pool; current personal code derives percentages and reset dates from billing-period usage. Confirm that these represent the required pool before building reserve automation around them. The rule to preserve the last 15% for Grok Bot remains in force; this uncertainty is not permission to bypass it.

### Attribution and missing coverage

T3 joins must remain optional enrichment. A missing match can mean unavailable or retained-away mapping data, not necessarily activity outside T3. Label unmatched sessions conservatively.

Antigravity outside T3 remains uncovered. Some T3 provider turns have no recorded usage. Cursor has no per-thread token source in the research. No source guarantees that deleted logs can be reconstructed. Other-machine behaviour remains untested.

### Source stability, privacy and operational cost

T3 cache versions and internal table names can change without a compatibility promise. Cursor's DashboardService API is undocumented. Prefer existing model-usage credentials over adding dependencies on T3 credentials or secrets.

Any future T3 reader must:

- Never write under `~/.t3/`.
- Open `~/.t3/userdata/statev2.sqlite` read-only with `mode=ro`.
- Never open `~/.t3/userdata/secrets` or print/store API credentials.
- Query narrowly: the live database was approximately 2.9 GB at research time.
- Degrade gracefully when T3 is absent, schemas change, or caches are unavailable.

Avoid retaining transcript text when identifiers, timestamps and usage fields suffice. Measure scan overhead and use incremental collection where warranted. ccusage's trial timing is evidence from one machine, not a production performance guarantee.

## Recommended order for the usage workstream

1. **Establish correctness and scope.** Reconcile existing Claude/Codex totals against pinned ccusage for identical dates. Validate Cursor event coverage and reserve-window semantics. Separate working-tree capability from deployed behaviour.
2. **Define records and persistence.** Agree on source IDs, account/host scope, token categories, model aliases and cost meanings. Add durable storage and idempotent imports with explicit source precedence.
3. **Expose attribution.** Add daily/session reporting and optional T3 thread/project/subagent enrichment. Prove parent/child aggregation avoids double counting.
4. **Expand provider coverage.** Add Muse/Pi and Copilot CLI usage, then clearly labelled partial Antigravity coverage.
5. **Add operational views.** Build fast-mode, Grok Bot and reserve views after counting, coverage and attribution are trustworthy.

This sequence belongs within the broader repository overhaul. It does not prescribe the final framework, module boundaries, UI or migration strategy.

## Checklist for later

- [ ] Revalidate this inventory against the overhaul starting point and deployed service.
- [ ] Reconcile Claude/Codex counts and token-category semantics.
- [ ] Decide whether to retain direct scanners, adopt ccusage, or use it only for verification.
- [ ] Validate Cursor account coverage, pagination and reserve-window semantics.
- [ ] Define normalized records, aliases, dedupe keys and source precedence.
- [ ] Define retention, historical pricing provenance and migration/backfill rules.
- [ ] Store durable usage history independently of external caches.
- [ ] Add conservative T3 session/thread/project enrichment.
- [ ] Validate subagent aggregation and unmatched-session labels.
- [ ] Add Muse/Pi, Copilot CLI and partial Antigravity usage.
- [ ] Verify cross-machine deduplication and account separation.
- [ ] Add daily/session/project, speed and Grok Bot views.
- [ ] Update documentation to match the resulting implementation.

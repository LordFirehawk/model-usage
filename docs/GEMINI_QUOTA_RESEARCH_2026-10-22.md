# Gemini quota and Argon availability research

Researched 2026-10-22. Sources are Google's live documentation and announcements, plus Google's own GitHub repositories. GitHub user reports are identified separately. Search snippets were used for discovery, not as evidence. Live pages can change without preserving their original publication text.

## Finding

**Local controlled probes identify the cause of the missing dashboard bars: Google's response depends on the User-Agent product token.** With the same OAuth access token, endpoint, and request body, the dashboard's bare `antigravity` header returns only Claude/GPT buckets. Versioned `antigravity/cli/1.2.14` and `antigravity/acp/1.3.0` headers return Gemini, Claude/GPT, and Argon. This is request-context filtering upstream of this application's parser. Its deployment date and Google's reason for changing the behavior remain unpublished in the reviewed sources.

Google still documents Gemini baseline quota. Argon is officially available to paid, non-trial Google AI Pro users in the Antigravity App and CLI; an Ultra-only explanation is outdated for those products. [Plans](https://antigravity.google/docs/plans), [model availability](https://antigravity.google/docs/models/).

## Controlled local findings, October 22

The parent independently ran these read-only probes around 10:17–10:20 UTC. No OAuth tokens, account identifiers, or project identifiers are included here.

- T3's saved Google identity matches the standalone CLI identity and the configured personal account. Google's `loadCodeAssist` recognizes `paidTier.id = g1-pro-tier`, named Google AI Pro. An account mismatch is ruled out for these probes.
- At `https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`, a constant access token and `{project: <existing-project>}` body produce different groups when only User-Agent changes. Bare `antigravity` returns `3p-weekly` and `3p-5h`. Both versioned CLI and ACP product tokens additionally return `gemini-weekly`, `gemini-5h`, and `gemini-argon-wtu-weekly`.
- The full response reports Gemini weekly `remainingFraction = 0.9999384`, Gemini five-hour `1`, and Argon weekly `0.55684304`. Rounded displays are 100%, 100%, and 56%. Argon resets at `2026-10-24T12:38:55Z`. These are measurements at probe time, not promises about later balances.
- The same User-Agent comparison on `fetchAvailableModels` yields 23 models and no Argon IDs for bare `antigravity`, versus 29 models with all three Argon effort variants for either versioned CLI or ACP product token.
- The official command `agy -p '/usage' --output-format text --print-timeout 30s` independently reports the Gemini and Argon buckets, including 56% Argon weekly remaining. It succeeds on the user's installed CLI 1.2.14.

The dashboard originally sent bare `antigravity` in `src/lib/providers/antigravity-oauth.ts`, in `postCloudCode`. Its normalizer already iterated all returned groups, but its human-readable bucket-name map lacked the new `gemini-argon-wtu-weekly` label.

The subsequent authorized fix changes the request header to `antigravity/cli/1.2.14`, matching the installed CLI version, and adds the label `Gemini 4 Argon weekly`. A versionless `antigravity/cli` product token was also tested and still returned the incomplete catalog, so the version is necessary in the tested request format. Live application requests now return all five buckets. Regression tests cover the upstream client-context behavior and the separate Argon weekly label, percentage, and reset timestamp.

Verification after the fix: all 59 tests pass, ESLint passes for the changed source/tests, and the production build passes. The local dashboard LaunchAgent was restarted with the new build. Its actual `/api/usage/refresh` response returns all five buckets, and the rendered dashboard visibly shows Gemini five-hour and weekly at 100%, plus Gemini 4 Argon weekly at 56%.

## T3 nightly Argon diagnosis

- Installed app: `0.1.2-nightly.20261022.3512`. Managed Google ACP runtime: `1.3.0`.
- Before the fix, T3's app-owned live catalog and saved provider snapshot contained only Gemini 3.8 Flash High/Medium/Low. The user confirmed Argon was missing from the Antigravity picker.
- A new session using that exact managed runtime and a temporary, private copy of the existing T3 profile successfully authenticates and advertises `gemini-4-argon-medium`, `gemini-4-argon-high`, and `gemini-4-argon-low` in both `availableModels` and the model configuration options. No generation request was made. The temporary profile was removed afterward.
- The installed T3 code constructs its model list from ACP session options and does not discard unknown model IDs in `applyModelCatalog`. Its background provider-status checks preserve saved model metadata; the explicit model refresh starts a disposable session and republishes its options. The saved catalog is therefore stale relative to what a fresh session now receives.
- T3's documentation identifies **Refresh provider status** as the action that checks access and reloads models, but the user could not find this control in the installed nightly. [T3 provider documentation](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-antigravity.md).
- After the user authorized fixing both problems, the app-owned `server.refreshProviders` operation was invoked with `{instanceId: "antigravity", refreshModels: true}` through its local WebSocket API. A temporary, three-minute CLI bearer session with only `providers:manage` and `orchestration:read` scopes was used and revoked in `finally` immediately after the operation. No persistent browser pairing or Google credentials were changed.
- The operation returned provider status `ready` and six model entries, including Argon Medium/High/Low. An independent subsequent `orchestrator_capabilities` query confirmed all three Argon variants in Antigravity's live composer catalog. The stale provider catalog is fixed without replacing the runtime or modifying T3's installed application.

There are related reports about Argon, stale ACP pins, and Google filtering by client context, but they do not override this machine's fresh successful catalog probe. Older claims that runtime 1.3.0 cannot advertise Argon, or that Google excludes every ACP client, are contradicted by the observed current session. [T3 issue #19150 and discussion](https://github.com/pingdotgg/t3code/issues/19150).

## Local evidence supplied by the parent

- On October 22, the live Cloud Code `v1internal:retrieveUserQuotaSummary` response contains only Claude/GPT `3p-weekly` and `3p-5h`, each with `remainingFraction=1`.
- The last Gemini snapshots were at `2026-10-21T15:33:20Z`, showing 100% remaining. The parent found no parser change.

These were the initial supplied observations. The controlled probes above subsequently reproduced the omission and obtained current quota readings through the same account with versioned client identification. Historical 100% readings remain historical.

## Confirmed quota policy and limits of the evidence

- **May 19, 2026:** Google announced one shared pool for Gemini Flash and Pro, with consumption weighted by API pricing. Non-Gemini models retain a separate rate limit. Google also increased baseline Gemini entitlements while making AI credits an overage mechanism. This is a documented quota change, months before the present omission. It does not explain an October 22 disappearance. [Changes to Antigravity plans](https://antigravity.google/blog/changes-to-antigravity-plans/).
- **Current policy, read October 22:** Pro quota refreshes every five hours until the weekly limit is reached. Google says limits depend on capacity and may change. The page gives no October 21–22 change date or explanation for missing groups. [Plans](https://antigravity.google/docs/plans).
- The current model documentation still illustrates separate Gemini and Claude/GPT weekly and five-hour counters. Those illustrative 100% values are not live account readings. No published contract for interpreting an omitted `retrieveUserQuotaSummary` group was found. [Choose a model](https://antigravity.google/docs/models/).
- The reviewed changelog through CLI **1.4.4, October 21**, contains no notice retiring Gemini quota groups. An older **1.0.8, June 12** entry says disabled buckets display as `Disabled`; it does not say a wholly omitted group means disabled or exhausted. [Official changelog](https://antigravity.google/docs/changelog).

## Argon availability and rollout dates

- **October 13:** Google's broad model launch and developer announcement name Ultra access in Antigravity, while distinguishing Pro access in the Gemini app. These announcements alone do not establish Antigravity Pro access. [Model launch](https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-argon/), [developer announcement](https://blog.google/innovation-and-ai/technology/developers-tools/build-with-gemini-4-argon/).
- The Antigravity-specific blog, currently dated **October 13**, explicitly announces rollout to **Pro and Ultra** in its desktop App and CLI. Its current wording differs from the broader launch posts. Without revision history, do not assume all these pages had today's wording on October 13. [Antigravity announcement](https://antigravity.google/blog/gemini-4-argon-in-google-antigravity).
- **October 16, 17:16:48 UTC:** A repository **collaborator** stated that Argon was now available to Pro users. This is direct project-team evidence of Pro availability by that date, not proof that every eligible account received it simultaneously. [Issue #1228 collaborator comment](https://github.com/google-antigravity/antigravity-cli/issues/1228#issuecomment-6220839378).
- **Current eligibility:** Argon supports paid, non-trial Pro, Ultra, and Enterprise. It is available in the Antigravity **App, CLI, and IDE extensions**, but **not the separate Antigravity IDE**. Product names matter when comparing clients. [Model availability and footnotes](https://antigravity.google/docs/models/).
- **October 20, CLI 1.4.3:** Official release notes confirm a fix for Argon missing from `/model` and `--model` under `GEMINI_API_KEY` authentication. This is an API-key catalog bug, not evidence of a quota-summary or subscription-auth fix. [Release 1.4.3](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.4.3).

## Which CLI?

Antigravity CLI is `agy`. Google's older Gemini CLI is `gemini`. Google's deprecation notice says consumer Login with Google access for free, Pro, and Ultra users ended in Gemini CLI on **June 18, 2026**, with migration to Antigravity. The Gemini CLI repository also explicitly says it is not optimized for Argon and directs users to Antigravity. API-key or Vertex access is separate from Pro subscription entitlement. [Consumer deprecation notice](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals), [Gemini CLI README](https://github.com/google-gemini/gemini-cli).

## Related reports, not explanations of this response

- **October 14–15:** Users reported Argon disabled for Pro accounts. These reports support an uneven early experience, but predate the October 16 collaborator confirmation and cannot establish current Ultra-only policy. [Issue #1243](https://github.com/google-antigravity/antigravity-cli/issues/1243), [issue #1253](https://github.com/google-antigravity/antigravity-cli/issues/1253).
- **October 21:** A user reported stale quota after switching accounts in CLI 1.4.4. A collaborator could not reproduce it and found no 1.4.4 change to quota fetching after sign-in. This concerns client account-switch caching, not a demonstrated Gemini-only omission from a fresh server response. The collaborator identifies `agy -p "/usage" --output-format text` as a fresh-process live fetch. [Report and collaborator response](https://github.com/google-antigravity/antigravity-cli/issues/1311#issuecomment-6327491499).

## Remaining uncertainty

The local comparison selects request-context filtering as the immediate cause of the dashboard omission. Public evidence does not establish when Google deployed that filter or whether it was intentional. A numerical quota reduction on October 21–22 is unconfirmed. Argon's separate weekly bucket is observed directly; no evidence establishes that its rollout caused the filtering change.

Google's docs confirm `/usage` refreshes model configuration and quota from the backend; this comparison was completed above. For any support report, preserve timestamps, client versions, account tier/trial status, and request context without credentials. [Official `/usage` documentation](https://antigravity.google/docs/cli/commands/usage/).

Search coverage included Google's Antigravity blog, model/plan/usage docs and changelog, Google launch posts, consumer deprecation docs, and GitHub issue searches in `google-antigravity/antigravity-cli` for the endpoint, Gemini group identifiers, missing/disappeared quota, and quota reports created since October 13. A negative search result is not proof that no backend change occurred.

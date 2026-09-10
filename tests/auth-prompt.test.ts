import { describe, expect, it } from "vitest";
import {
  AUTH_REAUTH_MESSAGE,
  isLikelyAuthFailure,
  withAuthReauthNeeded,
} from "../src/lib/providers/auth-prompt";
import type { ProviderUsage } from "../src/lib/types";

const CODEX_EXPIRED_TOKEN_ERROR =
  'failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; content-type=text/plain; body={ "error": { "message": "Provided authentication token is expired. Please try signing in again.", "type": null, "code": "token_expired", "param": null }, "status": 401, "detail": { "code": "token_expired", "message": "Provided authentication token is expired. Please try signing in again." } }';

function unusedUsage(error: string): ProviderUsage {
  return {
    provider: "codex",
    displayName: "Codex",
    lastUpdated: "2026-09-08T06:37:00.000Z",
    source: "local-cli",
    adapterMethod: "test",
    limits: [],
    available: false,
    error,
  };
}

describe("isLikelyAuthFailure", () => {
  it("treats Codex ChatGPT token_expired 401s as auth failures", () => {
    expect(isLikelyAuthFailure(CODEX_EXPIRED_TOKEN_ERROR)).toBe(true);
  });

  it("does not treat a timeout as an auth failure", () => {
    expect(
      isLikelyAuthFailure("Timed out waiting for Codex app-server rate limits."),
    ).toBe(false);
  });
});

describe("withAuthReauthNeeded", () => {
  it("replaces the raw error with the reauth prompt", () => {
    const usage = withAuthReauthNeeded(unusedUsage(CODEX_EXPIRED_TOKEN_ERROR));
    expect(usage.needsReauth).toBe(true);
    expect(usage.error).toBe(AUTH_REAUTH_MESSAGE);
  });
});

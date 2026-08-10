import type { ProviderUsage } from "@/lib/types";

/** Shown on personal provider cards when live auth fails. */
export const AUTH_REAUTH_MESSAGE = "Get cool, please reauthenticate.";

export function isLikelyAuthFailure(message: string | undefined): boolean {
  if (!message) {
    return false;
  }
  return /auth|login|sign[ -]?in|credential|token|unauthor|session expired|not authenticated|not logged|reauthenticate/i.test(
    message,
  );
}

export function withAuthReauthNeeded(usage: ProviderUsage): ProviderUsage {
  return {
    ...usage,
    needsReauth: true,
    error: AUTH_REAUTH_MESSAGE,
  };
}

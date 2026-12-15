import type { ProviderUsage } from "@/lib/types";
import { isoNow } from "@/lib/process";

/** Mark a usage payload as refreshed at this moment. */
export function stampRefreshed(usage: ProviderUsage, at = isoNow()): ProviderUsage {
  return {
    ...usage,
    lastUpdated: at,
  };
}

export function settleRefresh(result: ProviderUsage, previous: ProviderUsage | undefined, at = isoNow()): ProviderUsage {
  // Muse can return a successful CLI response with no allowance data. In that
  // case the prior window values may already have reset, so don't show them as
  // the current quota while reporting that the latest refresh is unavailable.
  if (result.provider === "muse" && !result.available && !result.needsReauth) {
    return { ...result, lastAttemptAt: at };
  }

  if (!result.available && previous?.limits.length) {
    return {
      ...previous,
      available: false,
      error: result.error,
      needsReauth: result.needsReauth,
      lastAttemptAt: at,
    };
  }
  return { ...result, lastAttemptAt: at };
}

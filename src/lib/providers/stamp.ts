import type { ProviderUsage } from "@/lib/types";
import { isoNow } from "@/lib/process";

/** Mark a usage payload as refreshed at this moment. */
export function stampRefreshed(usage: ProviderUsage, at = isoNow()): ProviderUsage {
  return {
    ...usage,
    lastUpdated: at,
  };
}

import { rankProviders } from "@/lib/capacity/score";
import {
  isProviderRateLimited,
  shouldRefreshProvider,
} from "@/lib/dashboard/refresh-policy";
import {
  getAllLatestUsage,
  getLatestUsage,
  getLatestZenFreeModels,
  getProviderRow,
  saveLatestUsage,
} from "@/lib/db/repository";
import { refreshZenFreeModels } from "@/lib/opencode-zen";
import type { ZenFreeModelSnapshot } from "@/lib/opencode-zen/types";
import { antigravityProvider } from "@/lib/providers/antigravity";
import { claudeProvider } from "@/lib/providers/claude";
import { codexProvider } from "@/lib/providers/codex";
import { cursorProvider } from "@/lib/providers/cursor";
import { qwenProvider } from "@/lib/providers/qwen";
import { museProvider } from "@/lib/providers/muse";
import { settleRefresh, stampRefreshed } from "@/lib/providers/stamp";
import { isoNow } from "@/lib/process";
import type { ProviderId, ProviderUsage, UsageProvider } from "@/lib/types";

export type RefreshOptions = {
  force?: boolean;
  refreshZen?: boolean;
};

const providers: Record<ProviderId, UsageProvider> = {
  codex: codexProvider,
  claude: claudeProvider,
  antigravity: antigravityProvider,
  cursor: cursorProvider,
  muse: museProvider,
  qwen: qwenProvider,
};

const PROVIDER_REFRESH_TIMEOUT_MS = 20_000;
// Antigravity shells out to `agy -p /usage`, which takes 10-40s.
const PROVIDER_REFRESH_TIMEOUT_OVERRIDES_MS: Partial<Record<ProviderId, number>> = {
  antigravity: 70_000,
};
function refreshTimeoutMs(id: ProviderId): number {
  return PROVIDER_REFRESH_TIMEOUT_OVERRIDES_MS[id] ?? PROVIDER_REFRESH_TIMEOUT_MS;
}
const ORDERED_IDS: ProviderId[] = ["codex", "claude", "antigravity", "cursor", "muse", "qwen"];

export function getProvider(id: ProviderId): UsageProvider {
  return providers[id];
}

export function getAllProviders(): UsageProvider[] {
  return Object.values(providers);
}

function failedUsage(id: ProviderId, error: unknown): ProviderUsage {
  return stampRefreshed({
    provider: id,
    displayName: getProvider(id).name,
    limits: getLatestUsageLimits(id),
    available: false,
    lastUpdated: isoNow(),
    source: "manual",
    error:
      error instanceof Error
        ? error.message
        : "Unexpected provider refresh failure.",
  });
}

const inflightRefresh = new Map<ProviderId, Promise<ProviderUsage>>();

export async function refreshProvider(
  id: ProviderId,
  options?: RefreshOptions,
): Promise<ProviderUsage> {
  const force = options?.force === true;

  const latest = getLatestUsage(id);
  if (latest !== undefined && !shouldRefreshProvider(id, latest, force)) {
    return latest;
  }

  const existing = inflightRefresh.get(id);
  if (existing !== undefined) {
    return existing;
  }

  const pending = runProviderRefresh(id);
  inflightRefresh.set(id, pending);
  try {
    return await pending;
  } finally {
    if (inflightRefresh.get(id) === pending) {
      inflightRefresh.delete(id);
    }
  }
}

async function runProviderRefresh(id: ProviderId): Promise<ProviderUsage> {
  const previous = getLatestUsage(id);
  try {
    const row = getProviderRow(id);
    if (row && !row.enabled) {
      const usage = stampRefreshed({
        provider: id,
        displayName: row.name,
        limits: [],
        available: false,
        lastUpdated: isoNow(),
        source: "manual",
        error: "Provider is disabled in settings.",
        adapterMethod: row.adapterMethod ?? undefined,
      });
      saveLatestUsage(usage);
      return usage;
    }

    const raw = await withTimeout(
      getProvider(id).refresh(),
      refreshTimeoutMs(id),
      () =>
        stampRefreshed({
          provider: id,
          displayName: getProvider(id).name,
          limits: getLatestUsageLimits(id),
          available: false,
          lastUpdated: isoNow(),
          source: "manual",
          error: `Timed out refreshing ${id} after ${refreshTimeoutMs(id) / 1000}s.`,
        }),
    );
    // Keep the snapshot's original lastUpdated when serving a 429 cache.
    const stamped = isProviderRateLimited(id) ? raw : stampRefreshed(raw);
    const usage = settleRefresh(stamped, previous);
    saveLatestUsage(usage);
    return usage;
  } catch (error: unknown) {
    const usage = settleRefresh(failedUsage(id, error), previous);
    try {
      saveLatestUsage(usage);
    } catch {
      // Keep returning the isolated failure even if SQLite write fails.
    }
    return usage;
  }
}

export async function refreshAllProviders(
  options?: RefreshOptions,
): Promise<ProviderUsage[]> {
  const zenRefresh =
    options?.refreshZen === false
      ? Promise.resolve()
      : refreshZenFreeModels(options).catch(() => undefined);
  const [settled] = await Promise.all([
    Promise.allSettled(ORDERED_IDS.map((id) => refreshProvider(id, options))),
    zenRefresh,
  ]);

  const byId = new Map<ProviderId, ProviderUsage>();
  for (const [index, result] of settled.entries()) {
    const id = ORDERED_IDS[index];
    if (!id) {
      continue;
    }
    byId.set(
      id,
      result.status === "fulfilled" ? result.value : failedUsage(id, result.reason),
    );
  }

  return ORDERED_IDS.map((id) => byId.get(id)).filter(
    (item): item is ProviderUsage => Boolean(item),
  );
}

function getLatestUsageLimits(id: ProviderId): ProviderUsage["limits"] {
  return getAllLatestUsage().find((item) => item.provider === id)?.limits ?? [];
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback()), ms);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function detectAllProviders(): Promise<
  Awaited<ReturnType<UsageProvider["detect"]>>[]
> {
  const all = getAllProviders();
  const settled = await Promise.allSettled(
    all.map((provider) => provider.detect()),
  );
  return settled.flatMap((result, index) => {
    if (result.status === "fulfilled") {
      return [result.value];
    }
    const provider = all[index];
    if (!provider) {
      return [];
    }
    return [
      {
        provider: provider.id,
        installed: false,
        usageAvailable: false,
        adapterMethod: provider.name,
        notes: [],
        lastError:
          result.reason instanceof Error
            ? result.reason.message
            : "Provider detection failed.",
      },
    ];
  });
}

export function buildDashboardPayload(usages: ProviderUsage[]): {
  usages: ProviderUsage[];
  ranking: ReturnType<typeof rankProviders>;
  refreshedAt: string;
  zenFreeModels?: ZenFreeModelSnapshot;
} {
  const ordered = ORDERED_IDS.map((id) =>
    usages.find((item) => item.provider === id),
  ).filter((item): item is ProviderUsage => Boolean(item));

  return {
    usages: ordered.length > 0 ? ordered : usages,
    ranking: rankProviders(ordered.length > 0 ? ordered : usages),
    refreshedAt: isoNow(),
    zenFreeModels: getLatestZenFreeModels(),
  };
}

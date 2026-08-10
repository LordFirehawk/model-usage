import { antigravityProvider } from "@/lib/providers/antigravity";
import { claudeProvider } from "@/lib/providers/claude";
import { codexProvider } from "@/lib/providers/codex";
import { cursorProvider } from "@/lib/providers/cursor";
import type { ProviderId, ProviderUsage, UsageProvider } from "@/lib/types";
import {
  getAllLatestUsage,
  getProviderRow,
  listProviders,
  saveLatestUsage,
} from "@/lib/db/repository";
import { rankProviders } from "@/lib/capacity/score";
import { stampRefreshed } from "@/lib/providers/stamp";
import { isoNow } from "@/lib/process";

const providers: Record<ProviderId, UsageProvider> = {
  codex: codexProvider,
  claude: claudeProvider,
  antigravity: antigravityProvider,
  cursor: cursorProvider,
};

const PROVIDER_REFRESH_TIMEOUT_MS = 20_000;
const ORDERED_IDS: ProviderId[] = ["codex", "claude", "antigravity", "cursor"];

export function getProvider(id: ProviderId): UsageProvider {
  return providers[id];
}

export function getAllProviders(): UsageProvider[] {
  return Object.values(providers);
}

export async function refreshProvider(id: ProviderId): Promise<ProviderUsage> {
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

  const usage = stampRefreshed(
    await withTimeout(
      getProvider(id).refresh(),
      PROVIDER_REFRESH_TIMEOUT_MS,
      () =>
        stampRefreshed({
          provider: id,
          displayName: getProvider(id).name,
          limits: getLatestUsageLimits(id),
          available: false,
          lastUpdated: isoNow(),
          source: "manual",
          error: `Timed out refreshing ${id} after ${PROVIDER_REFRESH_TIMEOUT_MS / 1000}s.`,
        }),
    ),
  );
  saveLatestUsage(usage);
  return usage;
}

export async function refreshAllProviders(): Promise<ProviderUsage[]> {
  const enabled = new Set(
    listProviders().filter((p) => p.enabled).map((p) => p.id as ProviderId),
  );

  await Promise.all(
    getAllProviders().map(async (provider) => {
      if (!enabled.has(provider.id)) {
        const usage = stampRefreshed({
          provider: provider.id,
          displayName: provider.name,
          limits: [],
          available: false,
          lastUpdated: isoNow(),
          source: "manual",
          error: "Provider is disabled in settings.",
        });
        saveLatestUsage(usage);
        return;
      }
      try {
        const usage = stampRefreshed(
          await withTimeout(
            provider.refresh(),
            PROVIDER_REFRESH_TIMEOUT_MS,
            () =>
              stampRefreshed({
                provider: provider.id,
                displayName: provider.name,
                limits: getLatestUsageLimits(provider.id),
                available: false,
                lastUpdated: isoNow(),
                source: "manual",
                error: `Timed out refreshing ${provider.id} after ${PROVIDER_REFRESH_TIMEOUT_MS / 1000}s.`,
              }),
          ),
        );
        saveLatestUsage(usage);
      } catch (error: unknown) {
        const usage = stampRefreshed({
          provider: provider.id,
          displayName: provider.name,
          limits: getLatestUsageLimits(provider.id),
          available: false,
          lastUpdated: isoNow(),
          source: "manual",
          error:
            error instanceof Error
              ? error.message
              : "Unexpected provider refresh failure.",
        });
        saveLatestUsage(usage);
      }
    }),
  );

  // Return complete ordered snapshot after every provider has been refreshed.
  const latest = getAllLatestUsage();
  return ORDERED_IDS.map((id) => latest.find((item) => item.provider === id)).filter(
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
  return Promise.all(getAllProviders().map((provider) => provider.detect()));
}

export function buildDashboardPayload(usages: ProviderUsage[]): {
  usages: ProviderUsage[];
  ranking: ReturnType<typeof rankProviders>;
  refreshedAt: string;
} {
  const ordered = ORDERED_IDS.map((id) =>
    usages.find((item) => item.provider === id),
  ).filter((item): item is ProviderUsage => Boolean(item));

  return {
    usages: ordered.length > 0 ? ordered : usages,
    ranking: rankProviders(ordered.length > 0 ? ordered : usages),
    refreshedAt: isoNow(),
  };
}

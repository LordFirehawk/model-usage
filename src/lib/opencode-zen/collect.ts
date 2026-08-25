import { LIVE_REFRESH_TTL_MS } from "@/lib/dashboard/refresh-policy";
import {
  getLatestZenFreeModels,
  saveZenFreeModelSnapshot,
} from "@/lib/db/repository";
import { parseZenDocs, resolveZenFreeModels } from "@/lib/opencode-zen/parse";
import { stampInTimeZone } from "@/lib/opencode-zen/stamp";
import {
  ZEN_DOCS_URL,
  ZEN_MODELS_URL,
  ZEN_SNAPSHOT_TIME_ZONE,
  ZenModelsApiSchema,
  type ZenFreeModelSnapshot,
} from "@/lib/opencode-zen/types";

export type ZenFetchers = {
  fetchDocs: () => Promise<string>;
  fetchModels: () => Promise<unknown>;
};

const FETCH_TIMEOUT_MS = 15_000;

let inflight: Promise<ZenFreeModelSnapshot> | undefined;

export function buildZenFreeModelSnapshot(input: {
  docs: string;
  modelsJson: unknown;
  at?: Date;
  timeZone?: string;
  error?: string;
}): ZenFreeModelSnapshot {
  const at = input.at ?? new Date();
  const timeZone = input.timeZone ?? ZEN_SNAPSHOT_TIME_ZONE;
  const recordedAt = stampInTimeZone(at, timeZone);
  const sourceError = input.error ?? validateZenSources(input.docs, input.modelsJson);
  const models = sourceError ? [] : resolveZenFreeModels(input);
  return {
    recordedAt,
    recordedAtUtc: at.toISOString(),
    timeZone,
    available: sourceError === undefined,
    models,
    sources: {
      docsUrl: ZEN_DOCS_URL,
      modelsUrl: ZEN_MODELS_URL,
    },
    ...(sourceError ? { error: sourceError } : {}),
  };
}

function validateZenSources(docs: string, modelsJson: unknown): string | undefined {
  if (!ZenModelsApiSchema.safeParse(modelsJson).success) {
    return "OpenCode Zen returned an invalid model catalog.";
  }
  if (parseZenDocs(docs).pricing.length === 0) {
    return "OpenCode Zen pricing data could not be recognized.";
  }
  return undefined;
}

export async function collectZenFreeModels(
  fetchers: ZenFetchers = defaultZenFetchers(),
  at: Date = new Date(),
): Promise<ZenFreeModelSnapshot> {
  try {
    const [docs, modelsJson] = await Promise.all([
      fetchers.fetchDocs(),
      fetchers.fetchModels(),
    ]);
    return buildZenFreeModelSnapshot({ docs, modelsJson, at });
  } catch (error: unknown) {
    return buildZenFreeModelSnapshot({
      docs: "",
      modelsJson: { object: "list", data: [] },
      at,
      error:
        error instanceof Error
          ? error.message
          : "Failed to refresh OpenCode Zen free models.",
    });
  }
}

export async function refreshZenFreeModels(options?: {
  force?: boolean;
}): Promise<ZenFreeModelSnapshot> {
  const force = options?.force === true;
  if (!force) {
    const latest = getLatestZenFreeModels();
    if (isZenFreshEnough(latest)) {
      return latest;
    }
  }

  if (inflight !== undefined) {
    return inflight;
  }

  const pending = collectZenFreeModels().then((snapshot) => {
    saveZenFreeModelSnapshot(snapshot);
    return snapshot;
  });
  inflight = pending;
  try {
    return await pending;
  } finally {
    if (inflight === pending) {
      inflight = undefined;
    }
  }
}

export function isZenFreshEnough(
  snapshot: ZenFreeModelSnapshot | undefined,
  nowMs = Date.now(),
): snapshot is ZenFreeModelSnapshot {
  if (snapshot === undefined || snapshot.available !== true) {
    return false;
  }
  const updated = Date.parse(snapshot.recordedAtUtc);
  if (!Number.isFinite(updated)) {
    return false;
  }
  const age = nowMs - updated;
  return age >= 0 && age < LIVE_REFRESH_TTL_MS;
}

export function defaultZenFetchers(): ZenFetchers {
  return {
    fetchDocs: async (): Promise<string> => fetchZenText(ZEN_DOCS_URL),
    fetchModels: async (): Promise<unknown> => {
      const text = await fetchZenText(ZEN_MODELS_URL);
      return JSON.parse(text) as unknown;
    },
  };
}

async function fetchZenText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      Accept: "text/html, text/markdown, application/json;q=0.9, */*;q=0.8",
      "User-Agent": "model-usage-local-dashboard/0.1",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`OpenCode Zen fetch failed (${response.status}) for ${url}`);
  }
  return response.text();
}

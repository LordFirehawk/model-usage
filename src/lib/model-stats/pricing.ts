import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import bundled from "@/fixtures/model-pricing.json";

const rate = z.number().finite().nonnegative();
const PriceSchema = z.object({
  input_cost_per_token: rate,
  output_cost_per_token: rate,
  cache_read_input_token_cost: rate.optional(),
  cache_creation_input_token_cost: rate.optional(),
  cache_creation_input_token_cost_above_1hr: rate.optional(),
  input_cost_per_token_above_200k_tokens: rate.optional(),
  output_cost_per_token_above_200k_tokens: rate.optional(),
  cache_read_input_token_cost_above_200k_tokens: rate.optional(),
  cache_creation_input_token_cost_above_200k_tokens: rate.optional(),
});
const CatalogSchema = z.record(z.string(), PriceSchema);
export type PriceCatalog = z.infer<typeof CatalogSchema>;
const EnvelopeSchema = z.object({ etag: z.string().optional(), prices: CatalogSchema });
let prices: PriceCatalog = CatalogSchema.parse(bundled);
let overrides: PriceCatalog = {};
let nextRefresh = 0;
let refreshing: Promise<void> | undefined;
let etag: string | undefined;
let loaded = false;
const dataDir = () => process.env.MODEL_USAGE_DATA_DIR?.trim() || join(process.cwd(), "data");

function parseCatalog(input: unknown): PriceCatalog {
  const entries = z.record(z.string(), z.unknown()).parse(input);
  const result: PriceCatalog = {};
  for (const [name, value] of Object.entries(entries)) {
    const parsed = PriceSchema.safeParse(value);
    if (parsed.success && name !== "__proto__" && name !== "constructor" && name !== "prototype") result[name] = parsed.data;
  }
  return result;
}

async function refresh(): Promise<void> {
  const dir = dataDir();
  if (!loaded) {
    loaded = true;
    try {
      const cached = EnvelopeSchema.parse(JSON.parse(await readFile(join(dir, "model-pricing-cache.json"), "utf8")));
      prices = { ...prices, ...cached.prices };
      etag = cached.etag;
    } catch { /* Bundled prices remain available offline. */ }
  }
  try {
    overrides = CatalogSchema.parse(JSON.parse(await readFile(join(dir, "model-pricing-overrides.json"), "utf8")));
  } catch { /* Missing or invalid overrides never erase the public catalog. */ }
  try {
    const response = await fetch("https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json", {
      headers: etag ? { "If-None-Match": etag } : {}, signal: AbortSignal.timeout(8000),
    });
    if (response.status === 304) return;
    if (!response.ok) return;
    const updated = parseCatalog(await response.json());
    if (Object.keys(updated).length === 0) return;
    prices = { ...prices, ...updated };
    etag = response.headers.get("etag") ?? undefined;
    await mkdir(dir, { recursive: true });
    const path = join(dir, "model-pricing-cache.json");
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ prices, etag }));
    await rename(temporary, path);
  } catch { /* Pricing downloads never make local usage unavailable. */ }
}

export function currentPrices(): PriceCatalog {
  if (!refreshing && Date.now() >= nextRefresh) {
    nextRefresh = Date.now() + 3_600_000;
    refreshing = refresh().finally(() => { refreshing = undefined; });
  }
  return { ...prices, ...overrides };
}

export type PricedTokens = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h?: number };
export type CostEstimate = { kind: "estimated"; cents: number } | { kind: "unpriced" };

export function estimateCost(model: string, tokens: PricedTokens, catalog: PriceCatalog): CostEstimate {
  const bare = model.replace(/^(anthropic|openai)\//, "");
  // Only an exact name or an explicit dated alias; never guess fast-model multipliers.
  const keys = [model, bare, bare.replace(/-\d{8}$/, "")];
  const key = keys.find((candidate) => Object.hasOwn(catalog, candidate));
  const price = key === undefined ? undefined : catalog[key];
  if (!price) return { kind: "unpriced" };
  const long = tokens.input + tokens.cacheRead + tokens.cacheWrite > 200_000;
  const input = long ? price.input_cost_per_token_above_200k_tokens ?? price.input_cost_per_token : price.input_cost_per_token;
  const output = long ? price.output_cost_per_token_above_200k_tokens ?? price.output_cost_per_token : price.output_cost_per_token;
  const read = long ? price.cache_read_input_token_cost_above_200k_tokens ?? price.cache_read_input_token_cost : price.cache_read_input_token_cost;
  const write = long ? price.cache_creation_input_token_cost_above_200k_tokens ?? price.cache_creation_input_token_cost : price.cache_creation_input_token_cost;
  const hour = tokens.cacheWrite1h ?? 0;
  if ((tokens.cacheRead > 0 && read === undefined) || (tokens.cacheWrite > hour && write === undefined) || (hour > 0 && price.cache_creation_input_token_cost_above_1hr === undefined)) return { kind: "unpriced" };
  return { kind: "estimated", cents: 100 * (tokens.input * input + tokens.output * output + tokens.cacheRead * (read ?? 0) + (tokens.cacheWrite - hour) * (write ?? 0) + hour * (price.cache_creation_input_token_cost_above_1hr ?? 0)) };
}

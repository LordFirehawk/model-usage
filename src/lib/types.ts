import { z } from "zod";

export const ProviderIdSchema = z.enum([
  "codex",
  "claude",
  "antigravity",
  "cursor",
  "muse",
  "qwen",
]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const UsageUnitSchema = z.enum([
  "tokens",
  "requests",
  "credits",
  "usd",
  "percentage",
]);
export type UsageUnit = z.infer<typeof UsageUnitSchema>;

export const UsageSourceSchema = z.enum([
  "official-api",
  "local-cli",
  "statusline",
  "local-file",
  "manual",
  "estimated",
]);
export type UsageSource = z.infer<typeof UsageSourceSchema>;

export const UsageLimitSchema = z.object({
  id: z.string(),
  name: z.string(),
  usedPercent: z.number().min(0).max(100).optional(),
  remainingPercent: z.number().min(0).max(100).optional(),
  usedAmount: z.number().optional(),
  remainingAmount: z.number().optional(),
  limitAmount: z.number().optional(),
  unit: UsageUnitSchema.optional(),
  resetsAt: z.string().optional(),
  periodDurationMs: z.number().positive().optional(),
  resetDescription: z.string().optional(),
});
export type UsageLimit = z.infer<typeof UsageLimitSchema>;

export const ManualResetsSchema = z.object({
  count: z.number().int().positive(),
  expiries: z.array(z.string().datetime()),
});

export const ProviderUsageSchema = z.object({
  provider: ProviderIdSchema,
  displayName: z.string(),
  plan: z.string().optional(),
  limits: z.array(UsageLimitSchema),
  manualResets: ManualResetsSchema.optional(),
  available: z.boolean(),
  lastUpdated: z.string(),
  lastAttemptAt: z.string().optional(),
  source: UsageSourceSchema,
  error: z.string().optional(),
  /** When true, UI shows reauthenticate CTA with AUTH_REAUTH_MESSAGE. */
  needsReauth: z.boolean().optional(),
  adapterMethod: z.string().optional(),
  detectedVersion: z.string().optional(),
});
export type ProviderUsage = z.infer<typeof ProviderUsageSchema>;

export const DetectionStatusSchema = z.object({
  provider: ProviderIdSchema,
  installed: z.boolean(),
  executablePath: z.string().optional(),
  version: z.string().optional(),
  authenticated: z.boolean().optional(),
  usageAvailable: z.boolean(),
  collectorConfigured: z.boolean().optional(),
  adapterMethod: z.string(),
  notes: z.array(z.string()).default([]),
  lastError: z.string().optional(),
});
export type DetectionStatus = z.infer<typeof DetectionStatusSchema>;

export const CapacityRankingSchema = z.object({
  provider: ProviderIdSchema,
  displayName: z.string(),
  score: z.number(),
  bottleneckLimitId: z.string().optional(),
  bottleneckLimitName: z.string().optional(),
  available: z.boolean(),
});
export type CapacityRanking = z.infer<typeof CapacityRankingSchema>;

export interface UsageProvider {
  id: ProviderId;
  name: string;
  isAvailable(): Promise<boolean>;
  detect(): Promise<DetectionStatus>;
  getUsage(): Promise<ProviderUsage>;
  refresh(): Promise<ProviderUsage>;
}

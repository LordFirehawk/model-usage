import { z } from "zod";
import { ProviderIdSchema, UsageSourceSchema } from "@/lib/types";

export const TrayPreferenceModeSchema = z.enum(["system", "fixed"]);

export const TrayPreferencesSchema = z.object({
  mode: TrayPreferenceModeSchema.default("system"),
  provider: ProviderIdSchema.default("codex"),
  quotaWindow: z.literal("five-hour").default("five-hour"),
});

export type TrayPreferences = z.infer<typeof TrayPreferencesSchema>;

export const TrayLimitSchema = z.object({
  id: z.string(),
  name: z.string(),
  remainingPercent: z.number().min(0).max(100).nullable(),
  valueLabel: z.string(),
  resetDescription: z.string().optional(),
});

export const TrayProviderSchema = z.object({
  id: ProviderIdSchema,
  displayName: z.string(),
  plan: z.string().optional(),
  available: z.boolean(),
  source: UsageSourceSchema,
  error: z.string().optional(),
  needsReauth: z.boolean().optional(),
  lastUpdated: z.string(),
  limits: z.array(TrayLimitSchema),
});

export const TrayWindowSchema = z.object({
  id: z.string(),
  name: z.string(),
  remainingPercent: z.number().min(0).max(100),
  resetDescription: z.string().optional(),
});

export const TrayPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  selectedProvider: ProviderIdSchema,
  selectedProviderName: z.string(),
  quotaWindow: z.literal("five-hour"),
  available: z.boolean(),
  selectedWindow: TrayWindowSchema.nullable(),
  error: z.string().optional(),
  refreshedAt: z.string(),
  providers: z.array(TrayProviderSchema),
  ranking: z.array(
    z.object({
      provider: ProviderIdSchema,
      displayName: z.string(),
      score: z.number(),
      bottleneckLimitId: z.string().optional(),
      bottleneckLimitName: z.string().optional(),
      available: z.boolean(),
    }),
  ),
  freeModels: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      note: z.string().optional(),
    }),
  ),
  rainbowStops: z.array(
    z.object({ position: z.number().min(0).max(1), color: z.string() }),
  ),
});

export type TrayPayload = z.infer<typeof TrayPayloadSchema>;

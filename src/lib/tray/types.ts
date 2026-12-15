import { z } from "zod";
import { ManualResetsSchema, ProviderIdSchema, UsageSourceSchema } from "@/lib/types";

export const TrayPreferenceModeSchema = z.enum(["system", "fixed"]);

export const MenuBarPinSchema = z.enum([
  "personal:codex",
  "personal:codex-weekly",
  "personal:claude",
  "personal:claude-weekly",
  "personal:antigravity",
  "personal:antigravity-weekly",
  "personal:antigravity-gpt",
  "personal:antigravity-gpt-weekly",
  "personal:cursor-weekly",
  "personal:cursor",
  "personal:cursor-api",
  "work:cursor", "work:cursor-daily",
]);
export type MenuBarPin = z.infer<typeof MenuBarPinSchema>;
export const MENU_BAR_PIN_LABELS: Record<MenuBarPin, string> = {
  "personal:codex": "Personal · Codex · 5 hour",
  "personal:codex-weekly": "Personal · Codex · weekly",
  "personal:claude": "Personal · Claude · 5 hour",
  "personal:claude-weekly": "Personal · Claude · weekly",
  "personal:antigravity": "Personal · Gemini · 5 hour",
  "personal:antigravity-weekly": "Personal · Gemini · weekly",
  "personal:antigravity-gpt": "Personal · Google GPT / Claude · 5 hour",
  "personal:antigravity-gpt-weekly": "Personal · Google GPT / Claude · weekly",
  "personal:cursor-weekly": "Personal · Cursor · weekly",
  "personal:cursor": "Personal · Grok · weekly",
  "personal:cursor-api": "Personal · Grok API · monthly",
  "work:cursor": "Work · Cursor quota (Me)",
  "work:cursor-daily": "Work · Cursor today's API value",
};
export const MenuBarPinsSchema = z.array(MenuBarPinSchema).min(1).max(4)
  .refine((pins) => new Set(pins).size === pins.length, "Choose different indicators.");

export const TrayPreferencesSchema = z.object({
  mode: TrayPreferenceModeSchema.default("system"),
  menuBarPins: MenuBarPinsSchema.optional(),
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
  resetsAt: z.string().optional(),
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
  manualResets: ManualResetsSchema.optional(),
});

export const TrayWindowSchema = z.object({
  id: z.string(),
  name: z.string(),
  remainingPercent: z.number().min(0).max(100),
  resetDescription: z.string().optional(),
  resetsAt: z.string().optional(),
});

export const TrayPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  menuBarPins: MenuBarPinsSchema.optional(),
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

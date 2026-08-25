import { z } from "zod";

export const ZEN_DOCS_URL = "https://opencode.ai/docs/zen/";
export const ZEN_MODELS_URL = "https://opencode.ai/zen/v1/models";
export const ZEN_SNAPSHOT_TIME_ZONE = "Africa/Johannesburg";

export const DatePublishStatusSchema = z.enum(["published", "unpublished"]);
export type DatePublishStatus = z.infer<typeof DatePublishStatusSchema>;

export const ModelIdStatusSchema = z.enum(["verified", "guessed"]);
export type ModelIdStatus = z.infer<typeof ModelIdStatusSchema>;

export const ZenFreeModelSchema = z.object({
  id: z.string(),
  /** "guessed" when neither the docs catalog nor the API list confirmed the id. */
  idStatus: ModelIdStatusSchema.optional(),
  displayName: z.string(),
  /** Calendar date (YYYY-MM-DD) only when the docs published a start. */
  from: z.string().optional(),
  /** Calendar date (YYYY-MM-DD) only when the docs published an end. */
  to: z.string().optional(),
  fromStatus: DatePublishStatusSchema,
  toStatus: DatePublishStatusSchema,
  /** Doc wording such as "limited time" — not a substitute for a date. */
  note: z.string().optional(),
});
export type ZenFreeModel = z.infer<typeof ZenFreeModelSchema>;

export const ZenFreeModelSnapshotSchema = z.object({
  recordedAt: z.string(),
  recordedAtUtc: z.string(),
  timeZone: z.string(),
  available: z.boolean(),
  models: z.array(ZenFreeModelSchema),
  sources: z.object({
    docsUrl: z.string(),
    modelsUrl: z.string(),
  }),
  error: z.string().optional(),
});
export type ZenFreeModelSnapshot = z.infer<typeof ZenFreeModelSnapshotSchema>;

export const ZenModelsApiItemSchema = z.object({
  id: z.string(),
  object: z.string().optional(),
  created: z.number().optional(),
  owned_by: z.string().optional(),
});

export const ZenModelsApiSchema = z.object({
  object: z.string().optional(),
  data: z.array(ZenModelsApiItemSchema),
});

export type ZenCatalogEntry = {
  displayName: string;
  id: string;
};

export type ZenPricingRow = {
  displayName: string;
  input: string;
  isFree: boolean;
};

export type ZenFreeNote = {
  displayName: string;
  text: string;
  from?: string;
  to?: string;
  limitedTime: boolean;
};

export type ZenDocsParse = {
  catalog: ZenCatalogEntry[];
  pricing: ZenPricingRow[];
  notes: ZenFreeNote[];
};

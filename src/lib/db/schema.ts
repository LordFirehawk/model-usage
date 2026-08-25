import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  integrationType: text("integration_type").notNull(),
  lastSuccessfulUpdate: text("last_successful_update"),
  lastError: text("last_error"),
  executablePath: text("executable_path"),
  detectedVersion: text("detected_version"),
  adapterMethod: text("adapter_method"),
  metaJson: text("meta_json"),
});

export const usageSnapshots = sqliteTable("usage_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  provider: text("provider").notNull(),
  limitId: text("limit_id").notNull(),
  limitName: text("limit_name").notNull(),
  usedPercent: real("used_percent"),
  remainingPercent: real("remaining_percent"),
  usedAmount: real("used_amount"),
  remainingAmount: real("remaining_amount"),
  limitAmount: real("limit_amount"),
  unit: text("unit"),
  resetsAt: text("resets_at"),
  recordedAt: text("recorded_at").notNull(),
  source: text("source").notNull(),
});

export const providerLatest = sqliteTable("provider_latest", {
  provider: text("provider").primaryKey(),
  payloadJson: text("payload_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** Manual Cursor Spending entry matching Cursor Settings → Spending. */
export const manualCursor = sqliteTable("manual_cursor", {
  id: integer("id").primaryKey().default(1),
  plan: text("plan"),
  resetDate: text("reset_date").notNull(),
  cursorModelsUsedPercent: real("cursor_models_used_percent").notNull(),
  otherModelsUsedPercent: real("other_models_used_percent").notNull(),
  otherModelsAllowanceUsd: real("other_models_allowance_usd").notNull().default(20),
  onDemandUsedUsd: real("on_demand_used_usd").notNull().default(0),
  onDemandLimitUsd: real("on_demand_limit_usd").notNull().default(10),
  notes: text("notes"),
  updatedAt: text("updated_at").notNull(),
});

export const ingestEvents = sqliteTable("ingest_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  provider: text("provider").notNull(),
  receivedAt: text("received_at").notNull(),
  payloadJson: text("payload_json").notNull(),
});

/** Dated catalog of OpenCode Zen models that were free at a refresh. */
export const zenFreeModelSnapshots = sqliteTable("zen_free_model_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recordedAt: text("recorded_at").notNull(),
  recordedAtUtc: text("recorded_at_utc").notNull(),
  timeZone: text("time_zone").notNull(),
  available: integer("available", { mode: "boolean" }).notNull(),
  payloadJson: text("payload_json").notNull(),
});

export const zenFreeModelLatest = sqliteTable("zen_free_model_latest", {
  id: integer("id").primaryKey().default(1),
  payloadJson: text("payload_json").notNull(),
  updatedAt: text("updated_at").notNull(),
  recordedAtUtc: text("recorded_at_utc").notNull(),
});

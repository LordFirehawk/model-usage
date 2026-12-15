import path from "node:path";
import { mkdirSync } from "node:fs";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "@/lib/db/schema";

const globalForDb = globalThis as unknown as {
  __aiUsageSqlite?: Database.Database;
  __aiUsageDb?: ReturnType<typeof drizzle<typeof schema>>;
};

function resolveDbPath(): string {
  if (process.env.AI_USAGE_DB_PATH) {
    return process.env.AI_USAGE_DB_PATH;
  }
  return path.join(process.cwd(), "data", "usage.sqlite");
}

function createSqlite(): Database.Database {
  const dbPath = resolveDbPath();
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  migrate(sqlite);
  return sqlite;
}

function migrate(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      integration_type TEXT NOT NULL,
      last_successful_update TEXT,
      last_error TEXT,
      executable_path TEXT,
      detected_version TEXT,
      adapter_method TEXT,
      meta_json TEXT
    );

    CREATE TABLE IF NOT EXISTS usage_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      limit_id TEXT NOT NULL,
      limit_name TEXT NOT NULL,
      used_percent REAL,
      remaining_percent REAL,
      used_amount REAL,
      remaining_amount REAL,
      limit_amount REAL,
      unit TEXT,
      resets_at TEXT,
      recorded_at TEXT NOT NULL,
      source TEXT NOT NULL,
      UNIQUE(provider, limit_id, recorded_at)
    );

    CREATE INDEX IF NOT EXISTS idx_usage_snapshots_provider_time
      ON usage_snapshots(provider, recorded_at);

    CREATE TABLE IF NOT EXISTS provider_latest (
      provider TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manual_cursor (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      plan TEXT,
      reset_date TEXT NOT NULL,
      cursor_models_used_percent REAL NOT NULL DEFAULT 0,
      other_models_used_percent REAL NOT NULL DEFAULT 0,
      other_models_allowance_usd REAL NOT NULL DEFAULT 20,
      on_demand_used_usd REAL NOT NULL DEFAULT 0,
      on_demand_limit_usd REAL NOT NULL DEFAULT 10,
      notes TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingest_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      received_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS zen_free_model_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recorded_at TEXT NOT NULL,
      recorded_at_utc TEXT NOT NULL,
      time_zone TEXT NOT NULL,
      available INTEGER NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_zen_free_model_snapshots_recorded_at
      ON zen_free_model_snapshots(recorded_at_utc);

    CREATE TABLE IF NOT EXISTS zen_free_model_latest (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      recorded_at_utc TEXT NOT NULL
    );
  `);

  migrateManualCursor(sqlite);
  migrateZenFreeModelLatest(sqlite);

  const seed = sqlite.prepare(`
    INSERT OR IGNORE INTO providers (id, name, enabled, integration_type, adapter_method)
    VALUES (?, ?, 1, ?, ?)
  `);
  seed.run("codex", "Codex", "local-cli", "Codex app-server account/rateLimits/read");
  seed.run("claude", "Claude Code", "statusline", "Claude Code status-line JSON");
  seed.run("antigravity", "Antigravity", "local-cli", "Cloud Code retrieveUserQuotaSummary");
  seed.run("cursor", "Cursor", "manual", "Manual tracking");
  seed.run("qwen", "Qwen", "estimated", "Estimated from local Qwen Code token usage logs");
  seed.run("muse", "Muse", "local-cli", "Local Muse CLI `muse usage --json` allowance");
}

function migrateZenFreeModelLatest(sqlite: Database.Database): void {
  const columns = tableColumns(sqlite, "zen_free_model_latest");
  if (columns.size > 0 && !columns.has("recorded_at_utc")) {
    sqlite.exec(
      "ALTER TABLE zen_free_model_latest ADD COLUMN recorded_at_utc TEXT",
    );
  }

  const rows = sqlite
    .prepare(`
      SELECT id, payload_json, updated_at
      FROM zen_free_model_latest
      WHERE recorded_at_utc IS NULL
    `)
    .all() as Array<{ id: number; payload_json: string; updated_at: string }>;
  const update = sqlite.prepare(`
    UPDATE zen_free_model_latest
    SET recorded_at_utc = ?
    WHERE id = ?
  `);
  for (const row of rows) {
    let recordedAtUtc: string | undefined;
    try {
      const payload = JSON.parse(row.payload_json) as { recordedAtUtc?: unknown };
      if (typeof payload.recordedAtUtc === "string") {
        recordedAtUtc = payload.recordedAtUtc;
      }
    } catch {
      // Fall back to the legacy updated_at value below.
    }
    const updatedAtMs = Date.parse(row.updated_at);
    update.run(
      recordedAtUtc ??
        (Number.isFinite(updatedAtMs)
          ? new Date(updatedAtMs).toISOString()
          : row.updated_at),
      row.id,
    );
  }
}

function tableColumns(sqlite: Database.Database, table: string): Set<string> {
  const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return new Set(rows.map((row) => row.name));
}

function migrateManualCursor(sqlite: Database.Database): void {
  const columns = tableColumns(sqlite, "manual_cursor");
  if (columns.size === 0) {
    return;
  }

  const needsRebuild =
    columns.has("monthly_allowance") || columns.has("used_amount");

  if (!needsRebuild) {
    const ensureColumn = (name: string, ddl: string): void => {
      if (!columns.has(name)) {
        sqlite.exec(`ALTER TABLE manual_cursor ADD COLUMN ${ddl}`);
        columns.add(name);
      }
    };
    ensureColumn("plan", "plan TEXT");
    ensureColumn(
      "cursor_models_used_percent",
      "cursor_models_used_percent REAL NOT NULL DEFAULT 0",
    );
    ensureColumn(
      "other_models_used_percent",
      "other_models_used_percent REAL NOT NULL DEFAULT 0",
    );
    ensureColumn(
      "other_models_allowance_usd",
      "other_models_allowance_usd REAL NOT NULL DEFAULT 20",
    );
    ensureColumn("on_demand_used_usd", "on_demand_used_usd REAL NOT NULL DEFAULT 0");
    ensureColumn("on_demand_limit_usd", "on_demand_limit_usd REAL NOT NULL DEFAULT 10");
    return;
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS manual_cursor_new (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      plan TEXT,
      reset_date TEXT NOT NULL,
      cursor_models_used_percent REAL NOT NULL DEFAULT 0,
      other_models_used_percent REAL NOT NULL DEFAULT 0,
      other_models_allowance_usd REAL NOT NULL DEFAULT 20,
      on_demand_used_usd REAL NOT NULL DEFAULT 0,
      on_demand_limit_usd REAL NOT NULL DEFAULT 10,
      notes TEXT,
      updated_at TEXT NOT NULL
    );

    INSERT OR REPLACE INTO manual_cursor_new (
      id, plan, reset_date,
      cursor_models_used_percent, other_models_used_percent, other_models_allowance_usd,
      on_demand_used_usd, on_demand_limit_usd,
      notes, updated_at
    )
    SELECT
      1,
      COALESCE(plan, 'Pro'),
      COALESCE(reset_date, '2026-08-20'),
      COALESCE(cursor_models_used_percent, 0),
      CASE
        WHEN other_models_used_percent IS NOT NULL AND other_models_used_percent > 0
          THEN other_models_used_percent
        WHEN monthly_allowance IS NOT NULL AND monthly_allowance > 0 AND used_amount IS NOT NULL
          THEN MIN(100, MAX(0, (used_amount * 100.0) / monthly_allowance))
        ELSE COALESCE(other_models_used_percent, 0)
      END,
      COALESCE(NULLIF(other_models_allowance_usd, 0), monthly_allowance, 20),
      COALESCE(on_demand_used_usd, 0),
      COALESCE(NULLIF(on_demand_limit_usd, 0), 10),
      notes,
      COALESCE(updated_at, datetime('now'))
    FROM manual_cursor
    WHERE id = 1;

    DROP TABLE manual_cursor;
    ALTER TABLE manual_cursor_new RENAME TO manual_cursor;
  `);
}

export function getSqlite(): Database.Database {
  if (!globalForDb.__aiUsageSqlite) {
    globalForDb.__aiUsageSqlite = createSqlite();
  }
  return globalForDb.__aiUsageSqlite;
}

export function getDb(): ReturnType<typeof drizzle<typeof schema>> {
  if (!globalForDb.__aiUsageDb) {
    globalForDb.__aiUsageDb = drizzle(getSqlite(), { schema });
  }
  return globalForDb.__aiUsageDb;
}

export function getDbPath(): string {
  return resolveDbPath();
}

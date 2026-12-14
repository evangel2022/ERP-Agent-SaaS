/**
 * Migration runner — idempotent, ordered SQL files from `migrations/`.
 *
 * Every migration is recorded in `schema_migrations`; re-running is a no-op.
 * Each migration executes inside a transaction so a failure leaves no partial
 * schema behind.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getDb, all, run } from "./client.js";
import { log } from "../lib/log.js";

import { config } from "../config.js";
const migrationsDir = resolve(config.root, "migrations");

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function runMigrations(dir: string = migrationsDir): MigrationResult {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);

  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const already = new Set(all<{ id: string }>("SELECT id FROM schema_migrations").map((r) => r.id));
  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const id = file.replace(/\.sql$/, "");
    if (already.has(id)) {
      skipped.push(id);
      continue;
    }
    const sql = readFileSync(join(dir, file), "utf8");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(sql);
      run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", id, new Date().toISOString());
      db.exec("COMMIT");
      applied.push(id);
      log.info("migration applied", { id });
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw new Error(`migration ${id} failed: ${(err as Error).message}`);
    }
  }
  return { applied, skipped };
}


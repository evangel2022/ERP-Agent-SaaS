/**
 * ERP Agent SaaS — database bootstrap.
 *
 * Uses Node's built-in `node:sqlite` (no native module, no install step).
 * The database is a single file; all access goes through this module so that
 * pragmas and error mapping are consistent.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "../config.js";
import { assertTestDatabaseIsolation } from "./test-isolation.js";

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const file = config.dbPath;
  // OSS 0.3.3 (P1): centralized fail-closed test isolation guard.
  // In a test environment (VITEST / ERP_TEST_MODE), getDb() REFUSES to open any
  // database that is not a temp-isolated file (or :memory:). This protects
  // against the v0.3.2 incident (config imported before DB_PATH was set).
  if (file !== ":memory:") {
    assertTestDatabaseIsolation({ dbPath: file, serverRoot: config.root });
  }
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  dbInstance = db;
  return db;
}

/** Close and forget the singleton (used by tests to reset state). */
export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      /* ignore */
    }
    dbInstance = null;
  }
}

/** Run a function inside a write transaction. Rolls back on any throw. */
export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  }
}

type SqlParam = string | number | bigint | null | Uint8Array;

export function all<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): T[] {
  return getDb().prepare(sql).all(...params) as unknown as T[];
}

export function get<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): T | undefined {
  return getDb().prepare(sql).get(...params) as unknown as T | undefined;
}

export function run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number } {
  const r = getDb().prepare(sql).run(...params);
  return {
    changes: Number(r.changes ?? 0),
    lastInsertRowid: Number(r.lastInsertRowid ?? 0),
  };
}


import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.3.4 (C) — migration failure handling, isolated temp DB.
 * DB_PATH is set at module top-level BEFORE any project import (fail-closed policy).
 */
const TEST_DIR = mkdtempSync(join(tmpdir(), "v034-migfail-"));
process.env.DB_PATH = join(TEST_DIR, "test.db");
process.env.BOOTSTRAP_FILE = join(TEST_DIR, "bootstrap.txt");
process.env.LOG_LEVEL = "error";
process.env.DEPLOYMENT_MODE = "development";

describe("C. migration failure handling (isolated)", () => {
  it("a failing migration rolls back (no partial table, no schema_migrations row) and the good one stays", async () => {
    const migDir = join(TEST_DIR, "migrations");
    mkdirSync(migDir, { recursive: true });
    writeFileSync(join(migDir, "001_ok.sql"), "CREATE TABLE ok_one (id TEXT PRIMARY KEY);");
    writeFileSync(join(migDir, "002_bad.sql"), "CREATE TABLE bad_two (id TEXT PRIMARY KEY);\nINSERT INTO does_not_exist (x) VALUES (1);");

    const { runMigrations } = await import("../db/migrate.js");
    const { getDb } = await import("../db/client.js");

    // first run: 001 applies, 002 fails (throws)
    let threw = false;
    let message = "";
    try {
      runMigrations(migDir);
    } catch (e) {
      threw = true;
      message = String((e as Error).message);
    }
    expect(threw).toBe(true);
    expect(message).toContain("002_bad");

    const tables = (getDb().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((r) => r.name);
    expect(tables).toContain("ok_one");
    expect(tables).not.toContain("bad_two"); // rollback → no partial schema

    const applied = (getDb().prepare("SELECT id FROM schema_migrations ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id);
    expect(applied).toContain("001_ok");
    expect(applied).not.toContain("002_bad"); // not recorded as applied

    // fix the bad migration and re-run → only 002 runs, 001 skipped (idempotent recovery)
    writeFileSync(join(migDir, "002_bad.sql"), "CREATE TABLE bad_two (id TEXT PRIMARY KEY);");
    const res = runMigrations(migDir);
    const applied2 = (getDb().prepare("SELECT id FROM schema_migrations ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id);
    expect(applied2).toEqual(["001_ok", "002_bad"]);
    expect(res.skipped).toContain("001_ok");
    expect(res.applied).toContain("002_bad");
  });
});

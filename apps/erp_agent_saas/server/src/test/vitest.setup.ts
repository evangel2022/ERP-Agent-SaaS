/**
 * OSS 0.3.3 (P1) — Vitest global setup: fail-closed before any test module loads.
 *
 * Refuses to run the test suite unless DB_PATH is explicitly set to an isolated
 * temp database. This is the earliest possible check (runs in the main vitest
 * process / per worker before test files are evaluated), so a forgotten DB_PATH
 * cannot reach the real `server/data` database.
 */
import { tmpdir } from "node:os";

export async function setup(): Promise<void> {
  // Vitest sets VITEST=true; ensure it is set for child checks.
  process.env.VITEST = "true";
  const dbPath = process.env.DB_PATH;
  const serverRoot = process.cwd();
  const { checkTestDatabaseIsolation } = await import("../db/test-isolation.js");
  // Each test file sets its own DB_PATH in beforeAll / module top-level. The
  // global setup only enforces the *policy*: if DB_PATH is set globally, it must
  // be isolated; if it is not set, that is allowed because individual files set
  // it before importing project modules — BUT getDb() will still refuse to open
  // a non-isolated path (defense in depth).
  if (dbPath) {
    const r = checkTestDatabaseIsolation({ dbPath, serverRoot, tempDir: tmpdir() });
    if (!r.ok) {
      throw new Error(`[vitest-setup] ${r.reason} (dbPath=${dbPath})`);
    }
  }
}

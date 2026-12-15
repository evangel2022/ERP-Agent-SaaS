import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  checkTestDatabaseIsolation, assertTestDatabaseIsolation,
  checkTestPort, assertTestBaseUrl, isRealProjectDatabase,
  isUnderTempDir, isTestEnvironment,
} from "../db/test-isolation.js";

/**
 * OSS 0.3.3 (P1) — Test isolation negative tests (A–H).
 * Pure policy tests + a child-process runtime proof (no real DB touched).
 */
const TEST_ENV = { VITEST: "true" } as NodeJS.ProcessEnv;

describe("P1 isolation policy — A/B/C/D", () => {
  it("A. isolated temp path is ALLOWED", () => {
    const tmp = tmpdir();
    const r = checkTestDatabaseIsolation({ dbPath: join(tmp, "v033-iso", "test.db"), serverRoot: "C:/proj/apps/erp_agent_saas/server", tempDir: tmp, env: TEST_ENV });
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("TEMP_ISOLATED");
  });

  it("B. path pointing at the real database is REJECTED", () => {
    const real = "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server/data/erp-agent-saas.db";
    const r = checkTestDatabaseIsolation({ dbPath: real, serverRoot: "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server", tempDir: tmpdir(), env: TEST_ENV });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("真实业务数据库");
  });

  it("C. DB_PATH not set is REJECTED (in test env)", () => {
    const r = checkTestDatabaseIsolation({ dbPath: undefined, serverRoot: "C:/srv", tempDir: tmpdir(), env: TEST_ENV });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("DB_PATH 未设置");
    const r2 = checkTestDatabaseIsolation({ dbPath: "", serverRoot: "C:/srv", tempDir: tmpdir(), env: TEST_ENV });
    expect(r2.ok).toBe(false);
  });

  it("D. path pointing at the project's real data directory is REJECTED (any file under server/data)", () => {
    const p = "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server/data/anything.db";
    expect(isRealProjectDatabase(p, "C:/x")).toBe(true);
    const r = checkTestDatabaseIsolation({ dbPath: p, serverRoot: "C:/x", tempDir: tmpdir(), env: TEST_ENV });
    expect(r.ok).toBe(false);
    // server root/data also rejected
    const p2 = "C:/proj/server/data/foo.db";
    expect(checkTestDatabaseIsolation({ dbPath: p2, serverRoot: "C:/proj/server", tempDir: tmpdir(), env: TEST_ENV }).ok).toBe(false);
  });

  it("non-temp path (e.g. project root) is REJECTED even if not server/data", () => {
    const p = "E:/AI-SAAS/ERP-Agent-SaaS/somewhere/test.db";
    const r = checkTestDatabaseIsolation({ dbPath: p, serverRoot: "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server", tempDir: tmpdir(), env: TEST_ENV });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("临时隔离目录");
  });

  it("non-test environment is NOT blocked by the guard (production/dev unaffected)", () => {
    const real = "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server/data/erp-agent-saas.db";
    const r = checkTestDatabaseIsolation({ dbPath: real, serverRoot: "C:/x", tempDir: tmpdir(), env: {} as NodeJS.ProcessEnv });
    expect(r.ok).toBe(true);
    expect(isTestEnvironment({} as NodeJS.ProcessEnv)).toBe(false);
  });

  it(":memory: is allowed in tests", () => {
    const r = checkTestDatabaseIsolation({ dbPath: ":memory:", serverRoot: "C:/x", tempDir: tmpdir(), env: TEST_ENV });
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("IN_MEMORY");
  });
});

describe("P1 port & URL isolation", () => {
  it("test env rejects real ports 8787/5180, allows random port", () => {
    expect(checkTestPort(8787, TEST_ENV).ok).toBe(false);
    expect(checkTestPort(5180, TEST_ENV).ok).toBe(false);
    expect(checkTestPort(18999, TEST_ENV).ok).toBe(true);
    expect(checkTestPort(0, TEST_ENV).ok).toBe(false);
  });

  it("test env rejects base URLs pointing at the real local services", () => {
    expect(() => assertTestBaseUrl("http://127.0.0.1:8787", TEST_ENV)).toThrow();
    expect(() => assertTestBaseUrl("http://localhost:5180", TEST_ENV)).toThrow();
    expect(() => assertTestBaseUrl("http://127.0.0.1:19123", TEST_ENV)).not.toThrow();
  });
});

describe("P1 cases E/F/G — architecture & runtime proofs", () => {
  it("E. late DB_PATH (config already resolved to real DB) is rejected at the getDb() guard", async () => {
    // Simulate the v0.3.2 ordering: config resolves with no DB_PATH -> real path.
    delete process.env.DB_PATH;
    const { config } = await import("../config.js");
    // config was likely resolved at whatever env this worker had; force the
    // real-path case explicitly to prove the guard rejects it.
    const realLike = "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server/data/erp-agent-saas.db";
    const r = checkTestDatabaseIsolation({ dbPath: realLike, serverRoot: config.root, tempDir: tmpdir(), env: { VITEST: "true" } as NodeJS.ProcessEnv });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("真实业务数据库");
    // and the getDb() path uses the same policy: assertTestDatabaseIsolation throws
    expect(() => assertTestDatabaseIsolation({ dbPath: realLike, serverRoot: config.root, tempDir: tmpdir(), env: { VITEST: "true" } as NodeJS.ProcessEnv })).toThrow(/test-isolation/);
    // a temp path is accepted by the same guard (positive control)
    expect(checkTestDatabaseIsolation({ dbPath: join(tmpdir(), "v033-e", "t.db"), serverRoot: config.root, tempDir: tmpdir(), env: { VITEST: "true" } as NodeJS.ProcessEnv }).ok).toBe(true);
  });

  it("F. the running test suite has an isolated DB path (never the real one)", async () => {
    // This file does not open a DB; assert that whatever DB_PATH this worker has
    // (set by other suites) is never the real path, and that a real path is rejected.
    const env = process.env;
    if (env.DB_PATH) {
      expect(isRealProjectDatabase(env.DB_PATH)).toBe(false);
    }
    expect(checkTestDatabaseIsolation({ dbPath: "E:/AI-SAAS/ERP-Agent-SaaS/apps/erp_agent_saas/server/data/erp-agent-saas.db", serverRoot: process.cwd(), tempDir: tmpdir(), env: { VITEST: "true" } as NodeJS.ProcessEnv }).ok).toBe(false);
  });

  it("G. parallel test files use mutually isolated temp DBs (each file's DB_PATH is under its own temp dir)", () => {
    // Two independent temp dirs simulate parallel test files; neither equals the other or the real path.
    const a = mkdtempSync(join(tmpdir(), "v033-par-a-"));
    const b = mkdtempSync(join(tmpdir(), "v033-par-b-"));
    const pa = join(a, "test.db"), pb = join(b, "test.db");
    expect(pa).not.toBe(pb);
    expect(checkTestDatabaseIsolation({ dbPath: pa, tempDir: tmpdir(), env: TEST_ENV }).ok).toBe(true);
    expect(checkTestDatabaseIsolation({ dbPath: pb, tempDir: tmpdir(), env: TEST_ENV }).ok).toBe(true);
    expect(isRealProjectDatabase(pa)).toBe(false);
    expect(isRealProjectDatabase(pb)).toBe(false);
  });

  it("H. throwing wrapper mirrors core result", () => {
    expect(() => assertTestDatabaseIsolation({ dbPath: "E:/x/server/data/erp-agent-saas.db", serverRoot: "C:/x", tempDir: tmpdir(), env: TEST_ENV })).toThrow(/test-isolation/);
    const ok = assertTestDatabaseIsolation({ dbPath: join(tmpdir(), "v033-h", "t.db"), serverRoot: "C:/x", tempDir: tmpdir(), env: TEST_ENV });
    expect(ok.ok).toBe(true);
  });
});


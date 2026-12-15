/**
 * OSS 0.3.3 (P1) — Centralized test-database / test-runtime isolation guard.
 *
 * ONE policy, used by every test entrypoint:
 *   • Vitest test files (via `db/client.ts` getDb() guard + an explicit
 *     vitest global setup that refuses to run without an isolated DB_PATH),
 *   • standalone Node test scripts (`e2e-check.mjs`, `perf-*.mjs`),
 *   • migration tests (child processes receive DB_PATH=temp),
 *   • UI/browser test scripts.
 *
 * Policy: when running in a test environment, the database MUST be:
 *   - explicitly set (DB_PATH present),
 *   - located under an explicit temp/isolated directory (os.tmpdir() or a
 *     directory that is NOT the project's real `server/data`),
 *   - not equal to the known real database file,
 *   - and the HTTP server must not be on the known real ports (8787 / 5180)
 *     unless the caller proves it is an isolated random port.
 *
 * Fail-closed: cannot prove isolation → throw. NEVER fall back to the real DB,
 * never auto-create a backup and continue, never delete unknown files.
 */

/**
 * Detect "we are running as a test".
 * Vitest sets VITEST=true; standalone scripts set ERP_TEST_MODE=1.
 */
export function isTestEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VITEST === "true" || env.VITEST === "1" || env.ERP_TEST_MODE === "1";
}

/** Normalize path separators and lowercase (Windows-safe comparisons). */
function norm(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "").toLowerCase();
}

const REAL_DB_BASENAMES = ["erp-agent-saas.db"];

/**
 * Return true if the path is the project's real database (or inside the real
 * `server/data` directory). Any file under `server/data` is considered real.
 */
export function isRealProjectDatabase(dbPath: string, serverRoot?: string): boolean {
  const n = norm(dbPath);
  if (n === ":memory:") return false;
  const root = norm(serverRoot ?? process.cwd());
  // Any path under <server>/data/ is treated as the real data directory.
  if (/(^|\/)server\/data(\/|$)/.test(n)) return true;
  if (/(^|\/)erp-agent-saas\.db(-wal|-shm)?$/.test(n)) return true;
  // Also cover the project root's data dir passed via config.root (server root)
  if (n.startsWith(root + "/data/")) return true;
  return false;
}

/** True when the path is under an explicit temp/isolated directory. */
export function isUnderTempDir(dbPath: string, tempDir = (process.env.TEMP || process.env.TMP || "")): boolean {
  const n = norm(dbPath);
  const t = norm(tempDir);
  if (!t) return false;
  return n === t || n.startsWith(t + "/");
}

export interface IsolationCheckInput {
  dbPath: string | undefined;
  serverRoot?: string;
  tempDir?: string;
  env?: NodeJS.ProcessEnv;
}

export interface IsolationCheckResult {
  ok: boolean;
  reason?: string;
  dbPath: string;
  /** e.g. "TEMP_ISOLATED" | "IN_MEMORY" */
  kind?: "TEMP_ISOLATED" | "IN_MEMORY";
}

/**
 * Core policy (pure — no side effects). Used by both runtime guards and the
 * negative tests (A–H).
 */
export function checkTestDatabaseIsolation(input: IsolationCheckInput): IsolationCheckResult {
  const env = input.env ?? process.env;
  const dbPath = input.dbPath ?? "";
  const inTest = isTestEnvironment(env);
  if (!inTest) {
    // Not a test run: normal production/dev behavior, caller decides.
    return { ok: true, dbPath, kind: dbPath === ":memory:" ? "IN_MEMORY" : undefined };
  }
  if (!dbPath || !dbPath.trim()) {
    return { ok: false, dbPath, reason: "DB_PATH 未设置：测试环境必须显式指定隔离数据库路径" };
  }
  if (dbPath === ":memory:") return { ok: true, dbPath, kind: "IN_MEMORY" };
  if (isRealProjectDatabase(dbPath, input.serverRoot)) {
    return { ok: false, dbPath, reason: "DB_PATH 指向真实业务数据库（server/data 或 erp-agent-saas.db）：拒绝执行测试" };
  }
  if (!isUnderTempDir(dbPath, input.tempDir)) {
    return { ok: false, dbPath, reason: "DB_PATH 不在明确的临时隔离目录内：拒绝执行测试（必须位于系统临时目录）" };
  }
  return { ok: true, dbPath, kind: "TEMP_ISOLATED" };
}

/** Throwing wrapper for runtime guards. */
export function assertTestDatabaseIsolation(input: IsolationCheckInput): IsolationCheckResult {
  const r = checkTestDatabaseIsolation(input);
  if (!r.ok) throw new Error(`[test-isolation] ${r.reason} (dbPath=${r.dbPath})`);
  return r;
}

const REAL_PORTS = new Set([8787, 5180]);

/**
 * Port isolation: in a test environment, a server must not bind the known
 * real service ports (8787 API / 5180 UI). Isolated ports must be random/free.
 */
export function checkTestPort(port: number, env: NodeJS.ProcessEnv = process.env): { ok: boolean; reason?: string } {
  if (!isTestEnvironment(env)) return { ok: true };
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return { ok: false, reason: `非法端口: ${port}` };
  }
  if (REAL_PORTS.has(port)) {
    return { ok: false, reason: `测试环境不得使用真实服务端口 ${port}（8787 API / 5180 UI）` };
  }
  return { ok: true };
}

export function assertTestPort(port: number, env: NodeJS.ProcessEnv = process.env): void {
  const r = checkTestPort(port, env);
  if (!r.ok) throw new Error(`[test-isolation] ${r.reason}`);
}

/** Base URL isolation: never point tests at the real local services. */
export function assertTestBaseUrl(url: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!isTestEnvironment(env)) return;
  const u = url.toLowerCase();
  if (/127\.0\.0\.1:8787|localhost:8787|127\.0\.0\.1:5180|localhost:5180/.test(u)) {
    throw new Error(`[test-isolation] 测试环境不得连接真实服务地址：${url}`);
  }
}

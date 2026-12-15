/**
 * OSS 0.3.3 (P1) — Centralized test isolation guard for Node scripts.
 *
 * Mirrors server/src/db/test-isolation.ts so standalone Node test scripts
 * (e2e-check.mjs, perf-*.mjs, migration runners) apply the SAME policy as
 * Vitest: a test DB must be an explicit temp-isolated path, never the real
 * server/data database; test HTTP ports must not be 8787/5180.
 *
 * Scripts call `guardScriptDatabase(DB_PATH)` and `guardScriptPort(port)`
 * BEFORE spawning anything; failures throw (fail-closed).
 */
import { tmpdir } from "node:os";

function norm(p) {
  return String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "").toLowerCase();
}

export function isRealProjectDatabase(dbPath) {
  const n = norm(dbPath);
  if (n === ":memory:") return false;
  if (/(^|\/)server\/data(\/|$)/.test(n)) return true;
  if (/(^|\/)erp-agent-saas\.db(-wal|-shm)?$/.test(n)) return true;
  return false;
}

export function isUnderTempDir(dbPath, tempDir = tmpdir()) {
  const n = norm(dbPath);
  const t = norm(tempDir);
  if (!t) return false;
  return n === t || n.startsWith(t + "/");
}

/** Returns { ok, reason } — does NOT throw. */
export function checkScriptDatabase(dbPath, tempDir = tmpdir()) {
  const db = String(dbPath ?? "");
  if (!db.trim()) return { ok: false, reason: "DB_PATH 未设置：测试脚本必须显式指定隔离数据库路径" };
  if (db === ":memory:") return { ok: true };
  if (isRealProjectDatabase(db)) return { ok: false, reason: "DB_PATH 指向真实业务数据库：拒绝执行测试脚本" };
  if (!isUnderTempDir(db, tempDir)) return { ok: false, reason: "DB_PATH 不在明确的临时隔离目录内：拒绝执行测试脚本" };
  return { ok: true };
}

export function guardScriptDatabase(dbPath, tempDir = tmpdir()) {
  const r = checkScriptDatabase(dbPath, tempDir);
  if (!r.ok) throw new Error(`[test-isolation] ${r.reason} (dbPath=${dbPath})`);
  return true;
}

const REAL_PORTS = new Set([8787, 5180]);
export function guardScriptPort(port) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`[test-isolation] 非法端口: ${port}`);
  }
  if (REAL_PORTS.has(port)) {
    throw new Error(`[test-isolation] 测试脚本不得使用真实服务端口 ${port}`);
  }
  return true;
}

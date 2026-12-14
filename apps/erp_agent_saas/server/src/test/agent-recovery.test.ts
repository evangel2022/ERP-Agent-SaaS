import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.2.1 — Agent runtime crash-recovery test (DEF-11) + router permission
 * defence (DEF-02) at the module level.
 *
 * Simulates a process crash while an agent step is `active` and already has a
 * successful tool_call recorded, then runs `recoverInterruptedRuns()` and
 * checks that the step is marked done exactly once (no duplicate side effect).
 */

let baseUrl = "";
let server: import("node:http").Server;

async function api(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.body !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.body); }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "erp-recovery-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.LOG_LEVEL = "error";
  process.env.DEPLOYMENT_MODE = "development";
  process.env.FORCE_PASSWORD_CHANGE = "0";
  delete process.env.ADMIN_PASSWORD;
  delete process.env.DEMO_PASSWORD;
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.AGENT_TICK_MS = "10000"; // we drive tick manually, not the timer

  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  runMigrations();
  seedDatabase();

  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerAgentRoutes } = await import("../routes/agent.js");
  registerMetaRoutes();
  registerAgentRoutes();

  server = createApiServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

async function login(email: string, password: string): Promise<string> {
  const r = await api("POST", "/api/auth/login", { body: { email, password } });
  if (r.status !== 200) throw new Error("login failed: " + JSON.stringify(r.data));
  return r.data.token;
}

describe("agent crash recovery (DEF-11)", () => {
  it("recoverInterruptedRuns marks an active step with a successful tool_call as done", async () => {
    const token = await login("admin@northwind.local", "admin12345");
    const { getDb } = await import("../db/client.js");
    const { recoverInterruptedRuns } = await import("../agent/runtime.js");
    const db = getDb();

    // Create a run through the normal API so the schema + tenant are valid.
    const run = await api("POST", "/api/agent/runs", { token, body: { scenario: "replenishment" } });
    expect(run.status).toBe(200);
    const runId = run.data.run.id;

    // Simulate a crash: force the run into `running` and its active step into
    // `active` with a successful tool_call already recorded.
    const steps = db.prepare("SELECT id, idx, state FROM agent_steps WHERE run_id = ? ORDER BY idx").all(runId) as { id: string; idx: number; state: string }[];
    const step = steps[0];
    db.prepare("UPDATE agent_runs SET status = 'running' WHERE id = ?").run(runId);
    db.prepare("UPDATE agent_steps SET state = 'active' WHERE id = ?").run(step.id);
    db.prepare(
      `INSERT INTO tool_calls (id, run_id, step_id, tool, args_json, decision, status, summary, started_at, duration_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run("tc-recover-" + Date.now(), runId, step.id, "inventory.query_low_stock", "{}", "ALLOW:R0", "ok", "4 条低库存", new Date().toISOString(), 1);

    const recovered = recoverInterruptedRuns();
    expect(recovered).toBeGreaterThanOrEqual(1);

    const after = db.prepare("SELECT state FROM agent_steps WHERE id = ?").get(step.id) as { state: string };
    expect(after.state).toBe("done");
  });

  it("recoverInterruptedRuns does NOT mark a step done when no tool_call succeeded", async () => {
    const token = await login("admin@northwind.local", "admin12345");
    const { getDb } = await import("../db/client.js");
    const { recoverInterruptedRuns } = await import("../agent/runtime.js");
    const db = getDb();

    const run = await api("POST", "/api/agent/runs", { token, body: { scenario: "receivables" } });
    const runId = run.data.run.id;
    const steps = db.prepare("SELECT id FROM agent_steps WHERE run_id = ? ORDER BY idx").all(runId) as { id: string }[];
    const step = steps[0];
    db.prepare("UPDATE agent_runs SET status = 'running' WHERE id = ?").run(runId);
    db.prepare("UPDATE agent_steps SET state = 'active' WHERE id = ?").run(step.id);

    recoverInterruptedRuns();
    const after = db.prepare("SELECT state FROM agent_steps WHERE id = ?").get(step.id) as { state: string };
    // no successful tool call -> leave it active so it can be retried
    expect(after.state).toBe("active");
  });
});

describe("router permission enforcement (DEF-02 module-level)", () => {
  it("agent scenarios route rejects a role without run:agent", async () => {
    const wh = await login("warehouse@northwind.local", "demo12345");
    const r = await api("GET", "/api/agent/scenarios", { token: wh });
    expect(r.status).toBe(403);
  });
});

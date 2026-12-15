import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.3.2 — P0/P1: multi-turn loop bound + state/exception recovery for the
 * agent-llm endpoint. Uses a LOCAL mock deepseek server (no real API calls).
 *
 * Scenarios:
 *   • multi-turn (2 rounds) success
 *   • round-limit hit (always tool calls) → explicit error, not success
 *   • provider timeout → explicit error
 *   • tool failure → explicit tool error (no fabricated success)
 *   • repeated request idempotency (same question twice does not create drafts)
 *   • task/state distinction: agent answer is not business execution
 */
let mock: Server;
let mockBase = "";
let script: "tool-then-answer" | "always-tool" | "timeout" | "error" = "tool-then-answer";
let mockCalls = 0;

let apiBase = "";
let apiServer: import("node:http").Server;
let stopTick: (() => void) | null = null;

async function api(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${apiBase}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "v032-p1-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.LOG_LEVEL = "error";
  process.env.ADMIN_PASSWORD = "Test-Admin-Pass-0001";
  process.env.DEMO_PASSWORD = "Test-Demo-Pass-0001";
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.DEPLOYMENT_MODE = "development";
  process.env.LOGIN_MAX_ATTEMPTS = "30";

  mock = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      mockCalls += 1;
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: any = {}; try { body = JSON.parse(raw); } catch { /* ignore */ }
      if (script === "timeout") {
        setTimeout(() => { try { res.writeHead(200); res.end("{}"); } catch { /* ignore */ } }, 2000);
        return;
      }
      if (script === "error") { res.writeHead(500); res.end("boom"); return; }
      const hasToolMsg = Array.isArray(body.messages) && body.messages.some((m: any) => m.role === "tool");
      const reply = script === "always-tool" || !hasToolMsg
        ? {
            model: "deepseek-chat",
            choices: [{
              finish_reason: "tool_calls",
              message: {
                role: "assistant", content: "",
                tool_calls: [{ id: "call_" + mockCalls, type: "function", function: { name: "inventory_analyze_risk", arguments: "{\"risk\":\"risk\"}" } }],
              },
            }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }
        : {
            model: "deepseek-chat",
            choices: [{ finish_reason: "stop", message: { role: "assistant", content: "依据工具结果：低库存物料需补货，创建采购草稿需人工审批。" } }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", () => r()));
  const ma = mock.address();
  mockBase = `http://127.0.0.1:${typeof ma === "object" && ma ? ma.port : 0}`;
  process.env.DEEPSEEK_API_KEY = "sk-mock-test-key";
  process.env.LLM_PROVIDER = "deepseek";
  process.env.LLM_BASE_URL = mockBase;
  process.env.LLM_MODEL = "deepseek-chat";
  process.env.LLM_MAX_RETRIES = "0";
  process.env.LLM_TIMEOUT_MS = "400";

  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  const { tick } = await import("../agent/runtime.js");
  runMigrations(); seedDatabase();
  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerPartyRoutes } = await import("../routes/parties.js");
  const { registerProductRoutes } = await import("../routes/products.js");
  const { registerStockRoutes } = await import("../routes/stock.js");
  const { registerPurchasingRoutes } = await import("../routes/purchasing.js");
  const { registerApprovalRoutes } = await import("../routes/approvals.js");
  const { registerAgentRoutes } = await import("../routes/agent.js");
  const { registerInventoryIntelligenceRoutes } = await import("../routes/inventory-intelligence.js");
  const { registerAgentLlmRoutes } = await import("../routes/agent-llm.js");
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerPurchasingRoutes(); registerApprovalRoutes(); registerAgentRoutes();
  registerInventoryIntelligenceRoutes(); registerAgentLlmRoutes();
  apiServer = createApiServer();
  await new Promise<void>((r) => apiServer.listen(0, "127.0.0.1", () => r()));
  const a = apiServer.address();
  apiBase = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  const t = setInterval(() => tick(), 100);
  stopTick = () => clearInterval(t);
});

afterAll(async () => {
  stopTick?.();
  await new Promise<void>((r) => apiServer.close(() => r()));
  await new Promise<void>((r) => mock.close(() => r()));
});

async function login() {
  const r = await api("POST", "/api/auth/login", undefined, { email: "admin@northwind.local", password: "Test-Admin-Pass-0001" });
  if (r.status !== 200) throw new Error("login failed");
  return r.data.token as string;
}

describe("P0 multi-turn loop", () => {
  it("2-round tool-then-answer returns a grounded answer with tool evidence", async () => {
    script = "tool-then-answer"; mockCalls = 0;
    const token = await login();
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "分析当前库存风险" });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(r.data.rounds).toBe(2);
    expect(r.data.roundLimitHit).toBe(false);
    expect(r.data.answer).toContain("低库存");
    expect(r.data.toolCalls.some((t: any) => t.tool === "inventory.analyze_risk" && t.ok)).toBe(true);
  });

  it("always-tool hits the round limit → explicit ROUND_LIMIT error (not success)", async () => {
    script = "always-tool"; mockCalls = 0;
    const token = await login();
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "分析库存" });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(false);
    expect(r.data.roundLimitHit).toBe(true);
    expect(r.data.answer).toBeNull();
    expect(r.data.error?.code).toBe("ROUND_LIMIT");
    expect(r.data.rounds).toBe(3); // MAX_TOOL_ROUNDS
  });

  it("provider timeout → explicit error, no fabricated answer", async () => {
    script = "timeout"; mockCalls = 0;
    const token = await login();
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "分析库存" });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(false);
    expect(r.data.answer).toBeNull();
    expect(["TIMEOUT", "UNKNOWN"]).toContain(r.data.error?.code);
  });

  it("provider 500 → explicit error", async () => {
    script = "error"; mockCalls = 0;
    const token = await login();
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "分析库存" });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(false);
    expect(r.data.answer).toBeNull();
    expect(["SERVER", "UNKNOWN"]).toContain(r.data.error?.code);
  });
});

describe("P1 state consistency & recovery", () => {
  it("repeated identical analyze requests create NO drafts or purchase orders (read-only, idempotent)", async () => {
    script = "tool-then-answer";
    const token = await login();
    const before = (await api("GET", "/api/inventory/drafts", token)).data.drafts.length;
    const beforePO = (await api("GET", "/api/purchasing/orders", token)).data.orders.length;
    for (let i = 0; i < 2; i++) {
      await api("POST", "/api/agent/llm/analyze", token, { question: "分析当前库存风险" });
    }
    const after = (await api("GET", "/api/inventory/drafts", token)).data.drafts.length;
    const afterPO = (await api("GET", "/api/purchasing/orders", token)).data.orders.length;
    expect(after).toBe(before);
    expect(afterPO).toBe(beforePO);
  });

  it("an agent answer does not imply business execution: draft/PO/approval state unchanged", async () => {
    script = "tool-then-answer";
    const token = await login();
    const draftsBefore = (await api("GET", "/api/inventory/drafts", token)).data.drafts.length;
    const approvalsBefore = (await api("GET", "/api/approvals", token)).data.approvals.length;
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "根据补货建议创建采购草稿。" });
    expect(r.status).toBe(200);
    // even if model says it created one, backend state is unchanged
    const draftsAfter = (await api("GET", "/api/inventory/drafts", token)).data.drafts.length;
    const approvalsAfter = (await api("GET", "/api/approvals", token)).data.approvals.length;
    expect(draftsAfter).toBe(draftsBefore);
    expect(approvalsAfter).toBe(approvalsBefore);
  });

  it("recoverInterruptedRuns remains safe with the LLM feature (run marked done only with a successful tool call)", async () => {
    const token = await login();
    const { getDb } = await import("../db/client.js");
    const { recoverInterruptedRuns } = await import("../agent/runtime.js");
    const db = getDb();
    const run = await api("POST", "/api/agent/runs", token, { scenario: "inventory-intelligence" });
    const runId = run.data.run.id;
    // simulate an interrupted run with an active step + successful tool_call
    const steps = db.prepare("SELECT id FROM agent_steps WHERE run_id = ? ORDER BY idx").all(runId) as { id: string }[];
    db.prepare("UPDATE agent_runs SET status = 'running' WHERE id = ?").run(runId);
    db.prepare("UPDATE agent_steps SET state = 'active' WHERE id = ?").run(steps[0].id);
    db.prepare(`INSERT INTO tool_calls (id, run_id, step_id, tool, args_json, decision, status, summary, started_at, duration_ms)
                VALUES (?,?,?,?,?,?,?,?,?,?)`).run("tc-rec-" + Date.now(), runId, steps[0].id, "inventory.analyze_risk", "{}", "ALLOW:R0", "ok", "ok", new Date().toISOString(), 1);
    recoverInterruptedRuns();
    const st = db.prepare("SELECT state FROM agent_steps WHERE id = ?").get(steps[0].id) as { state: string };
    expect(st.state).toBe("done");
  });
});

describe("P6 security — multi-turn endpoint isolation", () => {
  it("contoso multi-turn analyze sees only contoso inventory (no northwind leak)", async () => {
    script = "tool-then-answer";
    const lg = await api("POST", "/api/auth/login", undefined, { email: "admin@contoso.local", password: "Test-Admin-Pass-0001" });
    const ct = lg.data.token as string;
    const r = await api("POST", "/api/agent/llm/analyze", ct, { question: "分析当前库存风险" });
    expect(r.status).toBe(200);
    const toolCall = r.data.toolCalls?.find((t: any) => t.tool === "inventory.analyze_risk");
    const risk = toolCall?.data?.risk ?? [];
    // contoso seed has 1 stock balance (包装纸箱); never northwind SKUs (MAT-*)
    for (const it of risk) {
      expect(String(it.sku ?? "")).not.toMatch(/^MAT-/);
      expect(String(it.sku ?? "")).not.toMatch(/^PRD-/);
    }
    // and the tool summary total must equal contoso total (1), not northwind (7)
    // the mock asks for risk="risk"; contoso has an OK item so risk list is empty — no northwind data leaks
    expect(toolCall?.data?.summary?.total).toBe(0);
  });

  it("unauthenticated multi-turn analyze is rejected (401)", async () => {
    const r = await api("POST", "/api/agent/llm/analyze", undefined, { question: "分析库存" });
    expect(r.status).toBe(401);
  });

  it("repeated analyze does not accumulate drafts/approvals (read-only, no leak across requests)", async () => {
    script = "tool-then-answer";
    const token = await login();
    const before = (await api("GET", "/api/inventory/drafts", token)).data.drafts.length;
    for (let i = 0; i < 3; i++) await api("POST", "/api/agent/llm/analyze", token, { question: "分析当前库存风险" });
    const after = (await api("GET", "/api/inventory/drafts", token)).data.drafts.length;
    expect(after).toBe(before);
  });
});





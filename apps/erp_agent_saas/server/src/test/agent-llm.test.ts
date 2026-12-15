/**
 * OSS 0.3.1 — Agent-LLM flow verification against a LOCAL MOCK server.
 * Reproduces the tool-call round trip (round 1 → tool call, round 2 → final
 * answer) and asserts: the follow-up request carries tool_call_id; R2 tools
 * are never executed; R0 tool results come from the backend.
 * No real API calls, no key needed.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let mock: Server;
let mockBase = "";
let mockCalls: Array<{ body: any }> = [];
let round = 0;

let apiBase = "";
let apiServer: import("node:http").Server;

async function api(method: string, path: string, token: string | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${apiBase}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "v031-mock-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.LOG_LEVEL = "error";
  process.env.ADMIN_PASSWORD = "Test-Admin-Pass-0001";
  process.env.DEMO_PASSWORD = "Test-Demo-Pass-0001";
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.DEPLOYMENT_MODE = "development";
  process.env.LOGIN_MAX_ATTEMPTS = "30";

  // mock DeepSeek server (local, no auth needed)
  mock = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: any = {};
      try { body = JSON.parse(raw); } catch { /* ignore */ }
      mockCalls.push({ body });
      round += 1;
      const hasToolMsg = Array.isArray(body.messages) && body.messages.some((m: any) => m.role === "tool");
      const reply = hasToolMsg
        ? {
            model: "deepseek-chat",
            choices: [{ finish_reason: "stop", message: { role: "assistant", content: "依据工具返回：当前有 4 个低库存物料，建议按补货建议生成采购草稿并提交人工审批。" } }],
            usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 },
          }
        : {
            model: "deepseek-chat",
            choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: "", tool_calls: [{ id: "call_x", type: "function", function: { name: "inventory_analyze_risk", arguments: "{\"risk\":\"risk\"}" } }] } }],
            usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
          };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", () => r()));
  const ma = mock.address();
  mockBase = `http://127.0.0.1:${typeof ma === "object" && ma ? ma.port : 0}`;
  // Configure the provider to point at the mock and be "configured".
  process.env.DEEPSEEK_API_KEY = "sk-mock-test-key";
  process.env.LLM_PROVIDER = "deepseek";
  process.env.LLM_BASE_URL = mockBase;
  process.env.LLM_MODEL = "deepseek-chat";

  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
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
});

afterAll(async () => {
  await new Promise<void>((r) => apiServer.close(() => r()));
  await new Promise<void>((r) => mock.close(() => r()));
});

async function login() {
  const r = await api("POST", "/api/auth/login", null, { email: "admin@northwind.local", password: "Test-Admin-Pass-0001" });
  if (r.status !== 200) throw new Error("login failed: " + JSON.stringify(r.data));
  return r.data.token as string;
}

describe("OSS 0.3.1 — agent-llm flow (mock DeepSeek)", () => {
  it("round 2 follow-up carries tool_call_id (fixes the real 422) and produces a grounded answer from real tool data", async () => {
    mockCalls = []; round = 0;
    const token = await login();
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "分析当前库存风险" });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(r.data.answer).toContain("低库存");
    // the backend executed the R0 tool and returned real data
    expect(r.data.toolCalls.some((t: any) => t.tool === "inventory.analyze_risk" && t.ok)).toBe(true);
    // two LLM rounds happened
    expect(mockCalls.length).toBeGreaterThanOrEqual(2);
    // second call must carry a tool message with tool_call_id
    const second = mockCalls.find((c) => Array.isArray(c.body.messages) && c.body.messages.some((m: any) => m.role === "tool"));
    expect(second).toBeTruthy();
    const toolMsg = second!.body.messages.find((m: any) => m.role === "tool");
    expect(toolMsg.tool_call_id).toBe("call_x");
    // and the assistant message carries tool_calls
    const assistant = second!.body.messages.find((m: any) => m.role === "assistant");
    expect(assistant?.tool_calls?.[0]?.id).toBe("call_x");
  });

  it("R2 tool (create_purchase_draft) is never executed by the model — reports approval_required", async () => {
    mockCalls = [];
    // swap the mock reply for this test: return a tool call to purchasing_create_purchase_draft
    mock.removeAllListeners("request");
    mock.on("request", (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let body: any = {}; try { body = JSON.parse(raw); } catch { /* ignore */ }
        mockCalls.push({ body });
        const hasToolMsg = Array.isArray(body.messages) && body.messages.some((m: any) => m.role === "tool");
        const reply = hasToolMsg
          ? { model: "deepseek-chat", choices: [{ finish_reason: "stop", message: { role: "assistant", content: "创建采购草稿需要人工审批，请先在采购草稿界面提交并到审批中心处理。" } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }
          : { model: "deepseek-chat", choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: "", tool_calls: [{ id: "call_r2", type: "function", function: { name: "purchasing_create_purchase_draft", arguments: "{\"supplierId\":\"x\",\"warehouseId\":\"y\",\"items\":[]}" } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(reply));
      });
    });
    const token = await login();
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "根据补货建议创建采购草稿。" });
    expect(r.status).toBe(200);
    expect(r.data.approvalRequired).toBe(true);
    expect(r.data.toolCalls.some((t: any) => t.tool === "purchasing.create_purchase_draft" && t.approvalRequired)).toBe(true);
    // nothing was created: the model cannot execute R2
    expect(r.data.toolCalls.every((t: any) => !(t.tool === "purchasing.create_purchase_draft" && t.ok))).toBe(true);
  });
});



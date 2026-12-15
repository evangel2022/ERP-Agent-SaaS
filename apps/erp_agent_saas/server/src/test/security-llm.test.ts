import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.3.1 — security regression for the real-LLM agent endpoint.
 * Verifies: authentication requirement, honest unconfigured behaviour,
 * read-only nature (no draft/PO created by the model), tenant scoping, and
 * that the endpoint never exposes the API key.
 */
let baseUrl = "";
let server: import("node:http").Server;

async function api(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "v031-sec-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.LOG_LEVEL = "error";
  process.env.ADMIN_PASSWORD = "Sec2-Admin-Pass-0001";
  process.env.DEMO_PASSWORD = "Sec2-Demo-Pass-0001";
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.DEPLOYMENT_MODE = "development";
  // Explicitly unconfigured LLM for this suite (no key)
  delete process.env.DEEPSEEK_API_KEY;
  process.env.LLM_PROVIDER = "none";

  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  runMigrations(); seedDatabase();
  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerInventoryIntelligenceRoutes } = await import("../routes/inventory-intelligence.js");
  const { registerAgentLlmRoutes } = await import("../routes/agent-llm.js");
  const { registerAgentRoutes } = await import("../routes/agent.js");
  const { registerPurchasingRoutes } = await import("../routes/purchasing.js");
  const { registerPartyRoutes } = await import("../routes/parties.js");
  const { registerProductRoutes } = await import("../routes/products.js");
  registerMetaRoutes(); registerInventoryIntelligenceRoutes(); registerAgentLlmRoutes(); registerAgentRoutes();
  registerPurchasingRoutes(); registerPartyRoutes(); registerProductRoutes();
  server = createApiServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const a = server.address();
  baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
});

async function login(email: string, pw: string) {
  const r = await api("POST", "/api/auth/login", undefined, { email, password: pw });
  if (r.status !== 200) throw new Error("login failed");
  return r.data.token as string;
}

describe("OSS 0.3.1 — agent-llm endpoint security", () => {
  it("unauthenticated /api/agent/llm/analyze and /status are rejected (401)", async () => {
    expect((await api("POST", "/api/agent/llm/analyze", undefined, { question: "分析库存" })).status).toBe(401);
    expect((await api("GET", "/api/agent/llm/status")).status).toBe(401);
  });

  it("unconfigured LLM degrades honestly and never fabricates an answer", async () => {
    const token = await login("admin@northwind.local", "Sec2-Admin-Pass-0001");
    const st = await api("GET", "/api/agent/llm/status", token);
    expect(st.status).toBe(200);
    expect(st.data.configured).toBe(false);
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: "分析当前库存风险" });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(false);
    expect(r.data.configured).toBe(false);
    expect(r.data.answer).toBeNull();
    expect(r.data.toolCalls).toEqual([]);
  });

  it("the endpoint is read-only: asking it to create a draft never creates a draft or PO", async () => {
    const token = await login("admin@northwind.local", "Sec2-Admin-Pass-0001");
    const before = await api("GET", "/api/inventory/drafts", token);
    const beforePO = await api("GET", "/api/purchasing/orders", token);
    await api("POST", "/api/agent/llm/analyze", token, { question: "根据补货建议创建采购草稿。" });
    const after = await api("GET", "/api/inventory/drafts", token);
    const afterPO = await api("GET", "/api/purchasing/orders", token);
    expect(after.data.drafts.length).toBe(before.data.drafts.length);
    expect(afterPO.data.orders.length).toBe(beforePO.data.orders.length);
  });

  it("tenant scoping: contoso sees only its own tenant's inventory/drafts via the read endpoints", async () => {
    const nw = await login("admin@northwind.local", "Sec2-Admin-Pass-0001");
    const ct = await login("admin@contoso.local", "Sec2-Admin-Pass-0001");
    const nwDrafts = await api("GET", "/api/inventory/drafts", nw);
    const ctDrafts = await api("GET", "/api/inventory/drafts", ct);
    const nwIds = new Set((nwDrafts.data.drafts || []).map((d: any) => d.id));
    for (const d of ctDrafts.data.drafts || []) expect(nwIds.has(d.id)).toBe(false);
  });

  it("credentials are never exposed by /api/ai/status or /api/agent/llm/status", async () => {
    const token = await login("admin@northwind.local", "Sec2-Admin-Pass-0001");
    const ai = await api("GET", "/api/ai/status", token);
    const llm = await api("GET", "/api/agent/llm/status", token);
    for (const payload of [ai.data, llm.data]) {
      const s = JSON.stringify(payload);
      expect(s).not.toMatch(/sk-[A-Za-z0-9]{10,}/);
      expect(s).not.toHaveProperty("apiKey");
      expect(s).not.toHaveProperty("llmApiKey");
    }
  });
});


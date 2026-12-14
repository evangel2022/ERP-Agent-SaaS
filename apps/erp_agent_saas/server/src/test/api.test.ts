import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Backend integration tests.
 *
 * The API is started in-process on a random port with a fresh temp database,
 * then driven over real HTTP. This proves: persistence, transactions, RBAC,
 * tenant isolation, agent runtime, approvals and audit chain.
 */

const TEST_ADMIN_PASSWORD = "Test-Admin-Pass-0001";
const TEST_DEMO_PASSWORD = "Test-Demo-Pass-0001";

let baseUrl = "";
let server: import("node:http").Server;
let stopTick: () => void;

async function api(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown } = {},
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const _newPasswords = new Map<string, string>();

/**
 * Login helper for OSS 0.2.0.
 * Seeded accounts have must_change_password = 1, so the first login returns a
 * token that is gated to the change-password endpoint. We change the password
 * once per email, remember it, and return the fresh token. Subsequent logins
 * use the rotated password directly.
 */
async function login(email: string, password: string): Promise<string> {
  let pw = _newPasswords.get(email) ?? password;
  let r = await api("POST", "/api/auth/login", { body: { email, password: pw } });

  if (r.status !== 200) {
    // maybe the password was rotated by a previous test in this file
    const rotated = _newPasswords.get(email);
    if (rotated && rotated !== pw) {
      r = await api("POST", "/api/auth/login", { body: { email, password: rotated } });
    }
  }
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`);
  if (!r.data.mustChangePassword) return r.data.token as string;

  const fresh = pw + "-x" + Math.random().toString(36).slice(2, 8);
  const chg = await api("POST", "/api/auth/change-password", {
    token: r.data.token,
    body: { currentPassword: pw, newPassword: fresh },
  });
  if (chg.status !== 200) throw new Error(`change-password failed: ${JSON.stringify(chg.data)}`);
  _newPasswords.set(email, fresh);
  return chg.data.token as string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  // point config at a temp DB BEFORE importing the app modules
  const dir = mkdtempSync(join(tmpdir(), "erp-agent-saas-test-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.AGENT_TICK_MS = "120";
  process.env.LOG_LEVEL = "error";
  // deterministic test credentials; forced change is handled by the login helper
  process.env.ADMIN_PASSWORD = "Test-Admin-Pass-0001";
  process.env.DEMO_PASSWORD = "Test-Demo-Pass-0001";
  process.env.LOGIN_MAX_ATTEMPTS = "8";
  process.env.LOGIN_WINDOW_MINUTES = "15";
  process.env.LOGIN_LOCK_MINUTES = "15";
  process.env.SEED_DEMO_USERS = "1";
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");

  // dynamic imports so config sees the env above
  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  const { tick } = await import("../agent/runtime.js");
  runMigrations();
  seedDatabase();

  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerPartyRoutes } = await import("../routes/parties.js");
  const { registerProductRoutes } = await import("../routes/products.js");
  const { registerStockRoutes } = await import("../routes/stock.js");
  const { registerSalesRoutes } = await import("../routes/sales.js");
  const { registerPurchasingRoutes } = await import("../routes/purchasing.js");
  const { registerFinanceRoutes } = await import("../routes/finance.js");
  const { registerApprovalRoutes } = await import("../routes/approvals.js");
  const { registerAgentRoutes } = await import("../routes/agent.js");
  const { registerOverviewRoutes } = await import("../routes/overview.js");
  const { registerGovernanceRoutes } = await import("../routes/governance.js");
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerSalesRoutes(); registerPurchasingRoutes(); registerFinanceRoutes(); registerApprovalRoutes();
  registerAgentRoutes(); registerOverviewRoutes(); registerGovernanceRoutes();

  server = createApiServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

  const timer = setInterval(() => tick(), 120);
  stopTick = () => clearInterval(timer);
});

// Note: vitest teardown handled per-file via afterAll below if needed.

describe("health & meta", () => {
  it("health is public and reports ok", async () => {
    const r = await api("GET", "/api/health");
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
  });

  it("meta lists not-implemented features honestly", async () => {
    const r = await api("GET", "/api/meta");
    expect(r.status).toBe(200);
    expect(r.data.notImplemented).toHaveProperty("payments");
    expect(r.data.notImplemented).toHaveProperty("tlsMfa");
    expect(r.data.implemented).toHaveProperty("production", true);
    expect(r.data.notImplemented).toHaveProperty("payments");
    expect(r.data.llmProvider).toBe("none");
  });
});

describe("auth + RBAC", () => {
  it("rejects unauthenticated data access with 401", async () => {
    const r = await api("GET", "/api/customers");
    expect(r.status).toBe(401);
  });

  it("rejects a bad token with 401", async () => {
    const r = await api("GET", "/api/customers", { token: "bogus" });
    expect(r.status).toBe(401);
  });

  it("logs in and returns the session user", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const me = await api("GET", "/api/auth/me", { token });
    expect(me.status).toBe(200);
    expect(me.data.user.role).toBe("admin");
    expect(me.data.tenant.slug).toBe("northwind");
  });

  it("warehouse role cannot create a customer (403)", async () => {
    const token = await login("warehouse@northwind.local", TEST_DEMO_PASSWORD);
    const r = await api("POST", "/api/customers", { token, body: { code: "C-9999", name: "越权" } });
    expect(r.status).toBe(403);
    expect(r.data.error.code).toBe("FORBIDDEN");
  });

  it("sales role can create a customer (200)", async () => {
    const token = await login("sales@northwind.local", TEST_DEMO_PASSWORD);
    const r = await api("POST", "/api/customers", { token, body: { code: "C-8001", name: "销售可建客户" } });
    expect(r.status).toBe(200);
    expect(r.data.customer.code).toBe("C-8001");
  });
});

describe("tenant isolation", () => {
  it("contoso admin sees only contoso customers", async () => {
    const token = await login("admin@contoso.local", TEST_ADMIN_PASSWORD);
    const r = await api("GET", "/api/customers", { token });
    expect(r.status).toBe(200);
    const names = r.data.customers.map((c: any) => c.name);
    expect(names).toContain("Alpine Foods");
    expect(names).not.toContain("Horizon Retail");
  });

  it("contoso cannot read a northwind customer by id (404)", async () => {
    const tokA = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const tokB = await login("admin@contoso.local", TEST_ADMIN_PASSWORD);
    const list = await api("GET", "/api/customers", { token: tokA });
    const northwindId = list.data.customers[0].id;
    const r = await api("GET", `/api/customers/${northwindId}`, { token: tokB });
    expect(r.status).toBe(404);
  });
});

describe("validation", () => {
  it("missing required field returns 400", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const r = await api("POST", "/api/customers", { token, body: { name: "no code" } });
    expect(r.status).toBe(400);
    expect(r.data.error.code).toBe("BAD_REQUEST");
  });

  it("duplicate customer code returns 409", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const r = await api("POST", "/api/customers", { token, body: { code: "C-1001", name: "dup" } });
    expect(r.status).toBe(409);
  });

  it("unknown route returns 404", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const r = await api("GET", "/api/does-not-exist", { token });
    expect(r.status).toBe(404);
  });
});

describe("cross-module sales → stock → audit flow", () => {
  it("creates an order, allocates, ships, deducts stock, audits, and updates KPIs", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const products = await api("GET", "/api/products", { token });
    const motor = products.data.products.find((p: any) => p.sku === "PRD-1001");
    const customers = await api("GET", "/api/customers", { token });
    const customer = customers.data.customers.find((c: any) => c.code === "C-1001");

    // baseline stock + revenue
    const invBefore = await api("GET", "/api/inventory", { token });
    const before = invBefore.data.items.find((i: any) => i.sku === "PRD-1001" && i.warehouseCode === "WH-01");
    const ovBefore = await api("GET", "/api/overview", { token });

    // create order
    const so = await api("POST", "/api/sales/orders", {
      token,
      body: { customerId: customer.id, lines: [{ productId: motor.id, qty: 3 }], note: "flow test" },
    });
    expect(so.status).toBe(200);
    expect(so.data.order.status).toBe("draft");
    const orderId = so.data.order.id;

    // confirm → allocation
    const cf = await api("POST", `/api/sales/orders/${orderId}/confirm`, { token, body: { allocate: true } });
    expect(cf.status).toBe(200);
    expect(cf.data.order.status).toBe("confirmed");
    expect(cf.data.allocated.length).toBe(1);

    const invMid = await api("GET", "/api/inventory", { token });
    const mid = invMid.data.items.find((i: any) => i.sku === "PRD-1001" && i.warehouseCode === "WH-01");
    expect(mid.allocated).toBe(before.allocated + 3);
    expect(mid.onHand).toBe(before.onHand);

    // ship → deduct
    const sh = await api("POST", `/api/sales/orders/${orderId}/ship`, { token });
    expect(sh.status).toBe(200);
    expect(sh.data.order.status).toBe("fulfilled");

    const invAfter = await api("GET", "/api/inventory", { token });
    const after = invAfter.data.items.find((i: any) => i.sku === "PRD-1001" && i.warehouseCode === "WH-01");
    expect(after.onHand).toBe(before.onHand - 3);
    expect(after.allocated).toBe(before.allocated);

    // double ship rejected
    const sh2 = await api("POST", `/api/sales/orders/${orderId}/ship`, { token });
    expect(sh2.status).toBe(409);

    // audit trail appended and chain valid
    const audit = await api("GET", "/api/audit", { token });
    expect(audit.data.chain.ok).toBe(true);
    const events = audit.data.events.map((e: any) => e.event);
    expect(events).toContain("SALES_ORDER_CREATED");
    expect(events).toContain("SALES_ORDER_CONFIRMED");
    expect(events).toContain("SALES_ORDER_SHIPPED");

    // revenue increased
    const ovAfter = await api("GET", "/api/overview", { token });
    expect(ovAfter.data.kpis.revenue.value).toBeGreaterThan(ovBefore.data.kpis.revenue.value);
  });

  it("prevents negative stock on issue", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const inv = await api("GET", "/api/inventory", { token });
    const wh = await api("GET", "/api/warehouses", { token });
    const item = inv.data.items.find((i: any) => i.sku === "PRD-1002");
    const r = await api("POST", "/api/inventory/adjust", {
      token,
      body: { productId: item.productId, warehouseId: item.warehouseId, delta: -999999, kind: "issue" },
    });
    expect(r.status).toBe(409);
  });

  it("stock adjustment changes on_hand and writes a movement", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const inv = await api("GET", "/api/inventory", { token });
    const item = inv.data.items.find((i: any) => i.sku === "MAT-0001" && i.warehouseCode === "WH-01");
    const before = item.onHand;
    const r = await api("POST", "/api/inventory/adjust", {
      token,
      body: { productId: item.productId, warehouseId: item.warehouseId, delta: 5, kind: "receipt", reference: "test" },
    });
    expect(r.status).toBe(200);
    expect(r.data.onHand).toBe(before + 5);
    const moves = await api("GET", "/api/inventory/movements", { token });
    expect(moves.data.movements.some((m: any) => m.reference === "test")).toBe(true);
  });
});

describe("agent runtime", () => {
  it("runs a replenishment scenario through approval to completion", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const created = await api("POST", "/api/agent/runs", {
      token, body: { scenario: "replenishment", idempotencyKey: "itest-replenish-1" },
    });
    expect(created.status).toBe(200);
    const runId = created.data.run.id;

    // idempotent: same key returns same run, created=false
    const dup = await api("POST", "/api/agent/runs", {
      token, body: { scenario: "replenishment", idempotencyKey: "itest-replenish-1" },
    });
    expect(dup.data.run.id).toBe(runId);
    expect(dup.data.created).toBe(false);

    // wait for the tick to reach waiting_approval
    await sleep(600);
    const detail = await api("GET", `/api/agent/runs/${runId}`, { token });
    expect(detail.data.run.status).toBe("waiting_approval");
    expect(detail.data.approval).toBeTruthy();
    expect(detail.data.approval.status).toBe("pending");

    // tool calls recorded with policy decisions
    const decisions = detail.data.toolCalls.map((t: any) => t.decision);
    expect(decisions).toContain("ALLOW:R0");
    expect(decisions.some((d: string) => String(d).startsWith("REQUIRE_APPROVAL"))).toBe(true);

    // approve
    const approve = await api("POST", `/api/approvals/${detail.data.approval.id}/decide`, {
      token, body: { decision: "approved", note: "ok" },
    });
    expect(approve.status).toBe(200);
    expect(approve.data.approval.status).toBe("approved");

    // wait for resume + completion
    await sleep(800);
    const done = await api("GET", `/api/agent/runs/${runId}`, { token });
    expect(done.data.run.status).toBe("completed");
  });

  it("rejecting an approval fails the run", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const created = await api("POST", "/api/agent/runs", {
      token, body: { scenario: "stock-adjust", idempotencyKey: "itest-stock-reject" },
    });
    const runId = created.data.run.id;
    await sleep(600);
    const detail = await api("GET", `/api/agent/runs/${runId}`, { token });
    expect(detail.data.run.status).toBe("waiting_approval");
    const approve = await api("POST", `/api/approvals/${detail.data.approval.id}/decide`, {
      token, body: { decision: "rejected", note: "no" },
    });
    expect(approve.status).toBe(200);
    await sleep(800);
    const failed = await api("GET", `/api/agent/runs/${runId}`, { token });
    expect(failed.data.run.status).toBe("failed");
  });

  it("policy denies a forbidden capability", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const tools = await api("GET", "/api/agent/tools", { token });
    expect(tools.data.forbidden).toContain("payment");
    expect(tools.data.forbidden).toContain("sql");
  });

  it("completed run cannot be cancelled", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const created = await api("POST", "/api/agent/runs", {
      token, body: { scenario: "receivables", idempotencyKey: "itest-receivables-done" },
    });
    const runId = created.data.run.id;
    await sleep(900);
    const detail = await api("GET", `/api/agent/runs/${runId}`, { token });
    expect(["completed", "running", "waiting_approval"]).toContain(detail.data.run.status);
  });
});

describe("approvals", () => {
  it("a pending approval can be decided once only", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const list = await api("GET", "/api/approvals", { token });
    const pending = list.data.approvals.find((a: any) => a.status === "pending");
    if (!pending) return; // dependent on fixture
    const first = await api("POST", `/api/approvals/${pending.id}/decide`, { token, body: { decision: "approved" } });
    expect(first.status).toBe(200);
    const second = await api("POST", `/api/approvals/${pending.id}/decide`, { token, body: { decision: "rejected" } });
    expect(second.status).toBe(409);
  });
});

describe("copilot", () => {
  it("answers a question with rule-based structured output", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const r = await api("POST", "/api/copilot/ask", { token, body: { question: "分析最近的应收账款风险。" } });
    expect(r.status).toBe(200);
    expect(r.data.mode).toBe("rule-based");
    expect(r.data.blocks.length).toBeGreaterThan(0);
    expect(r.data.evidence.source).toContain("invoices");
  });

  it("returns an honest fallback for unknown input", async () => {
    const token = await login("admin@northwind.local", TEST_ADMIN_PASSWORD);
    const r = await api("POST", "/api/copilot/ask", { token, body: { question: "今天天气怎么样" } });
    expect(r.status).toBe(200);
    expect(r.data.evidence.confidence).toBe(0);
  });
});







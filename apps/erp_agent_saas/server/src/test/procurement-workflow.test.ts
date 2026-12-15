import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.3.2 — P2 ERP procurement workflow consistency.
 *
 * Verifies approvals are bound to the exact draft parameters
 * (supplier / qty / unit price / currency / total) and that changing any of
 * them invalidates the approval; duplicate / concurrent / rejected / expired
 * approvals cannot execute; execution is idempotent and creates only a LOCAL
 * draft purchase order (never a supplier order, never stock change).
 */
let baseUrl = "";
let server: import("node:http").Server;
let stopTick: (() => void) | null = null;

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
  const dir = mkdtempSync(join(tmpdir(), "v032-p2-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.LOG_LEVEL = "error";
  process.env.ADMIN_PASSWORD = "Test-Admin-Pass-0001";
  process.env.DEMO_PASSWORD = "Test-Demo-Pass-0001";
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.DEPLOYMENT_MODE = "development";
  process.env.LOGIN_MAX_ATTEMPTS = "40";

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
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerPurchasingRoutes(); registerApprovalRoutes(); registerAgentRoutes(); registerInventoryIntelligenceRoutes();
  server = createApiServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const a = server.address();
  baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  const t = setInterval(() => tick(), 100);
  stopTick = () => clearInterval(t);
});

async function login(email = "admin@northwind.local", pw = "Test-Admin-Pass-0001") {
  const r = await api("POST", "/api/auth/login", undefined, { email, password: pw });
  if (r.status !== 200) throw new Error("login failed: " + JSON.stringify(r.data));
  return r.data.token as string;
}

async function ctx(token: string) {
  const sup = (await api("GET", "/api/suppliers", token)).data.suppliers.find((s: any) => s.status === "active");
  const wh = (await api("GET", "/api/warehouses", token)).data.warehouses[0];
  const products = (await api("GET", "/api/products", token)).data.products;
  const p1 = products.find((p: any) => p.sku === "MAT-0001");
  const p2 = products.find((p: any) => p.sku === "MAT-0002");
  return { sup, wh, p1, p2 };
}

async function createDraft(token: string, items: Array<{ productId: string; qty: number; unitPrice?: number | null }>) {
  const c = await ctx(token);
  const r = await api("POST", "/api/inventory/drafts", token, { supplierId: c.sup.id, warehouseId: c.wh.id, items });
  if (r.status !== 200) throw new Error("create draft failed: " + JSON.stringify(r.data));
  return { draft: r.data.draft, c };
}

describe("P2 procurement workflow — approvals bound to draft parameters", () => {
  it("approval digest covers supplier/qty/price/currency/total (same values → same digest; any change → mismatch)", async () => {
    const { buildDraftApprovalArgs } = await import("../inventory/replenishment.js");
    const base = {
      draftId: "d1", supplierId: "s1", warehouseId: "w1", currency: "CNY", totalCents: 1000,
      items: [{ productId: "p1", qty: 2, unitPriceCents: 500 }],
    };
    const same = JSON.stringify(buildDraftApprovalArgs(base));
    expect(same).toBe(JSON.stringify(buildDraftApprovalArgs({ ...base })));
    // supplier change
    expect(JSON.stringify(buildDraftApprovalArgs({ ...base, supplierId: "s2" }))).not.toBe(same);
    // qty change
    expect(JSON.stringify(buildDraftApprovalArgs({ ...base, items: [{ productId: "p1", qty: 3, unitPriceCents: 500 }] }))).not.toBe(same);
    // price change
    expect(JSON.stringify(buildDraftApprovalArgs({ ...base, items: [{ productId: "p1", qty: 2, unitPriceCents: 600 }] }))).not.toBe(same);
    // currency change
    expect(JSON.stringify(buildDraftApprovalArgs({ ...base, currency: "USD" }))).not.toBe(same);
    // total change
    expect(JSON.stringify(buildDraftApprovalArgs({ ...base, totalCents: 1200 }))).not.toBe(same);
  });

  it("price change via edit invalidates a pending approval (old approval cannot execute)", async () => {
    const token = await login();
    const { draft, c } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 2, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    // edit the unit price while pending → approval detached
    const edit = await api("PATCH", `/api/inventory/drafts/${draft.id}`, token, { items: [{ productId: c.p1.id, qty: 2, unitPrice: 12 }] });
    expect(edit.status).toBe(200);
    expect(edit.data.draft.approvalId).toBeNull();
    // even if someone approves the old approval, execute must fail (draft not approved / digest mismatch)
    await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" });
    const exec = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, token, { approvalId });
    expect([409, 400]).toContain(exec.status);
    const det = (await api("GET", `/api/inventory/drafts/${draft.id}`, token)).data.draft;
    expect(det.status).not.toBe("executed");
  });

  it("approved drafts cannot be edited and a changed-price attempt returns 409 (approval remains valid)", async () => {
    const token = await login();
    const { draft, c } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 2, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" });
    const edit = await api("PATCH", `/api/inventory/drafts/${draft.id}`, token, { items: [{ productId: c.p1.id, qty: 2, unitPrice: 99 }] });
    expect(edit.status).toBe(409);
    const det = (await api("GET", `/api/inventory/drafts/${draft.id}`, token)).data.draft;
    expect(det.status).toBe("approved");
  });

  it("rejected approval cannot be executed; expired approval cannot be executed", async () => {
    const token = await login();
    const { draft } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 1, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    // reject
    await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "rejected" });
    const execRejected = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, token, { approvalId });
    expect([409, 400]).toContain(execRejected.status);

    // expired: create a fresh draft + approval, then force expiry in DB
    const { draft: d2 } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 1, unitPrice: 10 }]);
    const req2 = await api("POST", `/api/inventory/drafts/${d2.id}/request-approval`, token);
    const ap2 = req2.data.approvalId;
    const { getDb } = await import("../db/client.js");
    getDb().prepare("UPDATE approvals SET expires_at = ? WHERE id = ?").run(new Date(Date.now() - 60000).toISOString(), ap2);
    const decideExpired = await api("POST", `/api/approvals/${ap2}/decide`, token, { decision: "approved" });
    expect(decideExpired.status).toBe(409);
    const execExpired = await api("POST", `/api/inventory/drafts/${d2.id}/execute`, token, { approvalId: ap2 });
    expect([409, 400]).toContain(execExpired.status);
  });

  it("duplicate approval decision is rejected (second decide → 409)", async () => {
    const token = await login();
    const { draft } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 1, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    const first = await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" });
    expect(first.status).toBe(200);
    const second = await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" });
    expect(second.status).toBe(409);
  });

  it("concurrent approval decisions: exactly one succeeds", async () => {
    const token = await login();
    const { draft } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 1, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    const [a, b] = await Promise.all([
      api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" }),
      api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" }),
    ]);
    expect([a, b].filter((r) => r.status === 200).length).toBe(1);
    expect([a, b].filter((r) => r.status === 409).length).toBe(1);
  });

  it("cross-tenant approval execution is rejected (404)", async () => {
    const nw = await login();
    const ct = await login("admin@contoso.local", "Test-Admin-Pass-0001");
    const { draft } = await createDraft(nw, [{ productId: (await ctx(nw)).p1.id, qty: 1, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, nw);
    const approvalId = req.data.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, nw, { decision: "approved" });
    const crossExec = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, ct, { approvalId });
    expect(crossExec.status).toBe(404);
    const crossDecide = await api("POST", `/api/approvals/${approvalId}/decide`, ct, { decision: "rejected" });
    expect(crossDecide.status).toBe(404);
  });

  it("executed draft reports local purchase order draft only; never claims supplier transmission; stock unchanged", async () => {
    const token = await login();
    const before = await api("GET", "/api/inventory", token);
    const { draft } = await createDraft(token, [{ productId: (await ctx(token)).p1.id, qty: 2, unitPrice: 10 }]);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" });
    const exec = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, token, { approvalId });
    expect(exec.status).toBe(200);
    expect(exec.data.draft.purchaseOrderId).toBeTruthy();
    const det = (await api("GET", `/api/inventory/drafts/${draft.id}`, token)).data.draft;
    expect(det.result.purchaseOrderStatus).toBe("draft");
    expect(det.result.stockChanged).toBe(false);
    expect(String(det.result.note)).toContain("未向供应商发送");
    const po = await api("GET", `/api/purchasing/orders/${det.purchaseOrderId}`, token);
    expect(po.data.order.status).toBe("draft");
    const after = await api("GET", "/api/inventory", token);
    expect(after.data.summary.totalOnHand).toBe(before.data.summary.totalOnHand);
  });

  it("multi-item draft: all-item totals and per-item amounts are exact", async () => {
    const token = await login();
    const c = await ctx(token);
    const { draft } = await createDraft(token, [
      { productId: c.p1.id, qty: 3, unitPrice: 12.5 },
      { productId: c.p2.id, qty: 4, unitPrice: 3.25 },
    ]);
    expect(draft.items.length).toBe(2);
    expect(draft.total).toBe(3 * 12.5 + 4 * 3.25);
    for (const it of draft.items) {
      expect(it.amount).toBe(it.qty * it.unitPrice);
      expect(it.amountCents).toBe(it.qty * it.unitPriceCents);
    }
  });

  it("missing price keeps draft not approvable until priced", async () => {
    const token = await login();
    const c = await ctx(token);
    const { draft } = await createDraft(token, [{ productId: c.p1.id, qty: 2 }]);
    expect(draft.pricingComplete).toBe(false);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    expect(req.status).toBe(409);
    expect(req.data.error.code).toBe("CONFLICT");
  });
});


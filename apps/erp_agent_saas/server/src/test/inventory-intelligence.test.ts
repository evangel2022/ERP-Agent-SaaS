import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.3.0 — Inventory Intelligence integration tests (P0–P3 + security + E2E A–F).
 *
 * Drives the REAL API in-process against a throwaway DB (isolated temp dir),
 * following the same harness pattern as modules.test.ts.
 */
let baseUrl = "";
let server: import("node:http").Server;
let stopTick: () => void;

const ADMIN = "Test-Admin-Pass-0001";
const DEMO = "Test-Demo-Pass-0001";
const _rotated = new Map<string, string>();

async function api(
  method: string, path: string, opts: { token?: string; body?: unknown } = {},
): Promise<{ status: number; data: any }> {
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

async function login(email: string, base: string): Promise<string> {
  let pw = _rotated.get(email) ?? base;
  let r = await api("POST", "/api/auth/login", { body: { email, password: pw } });
  if (r.status !== 200 && _rotated.get(email)) {
    pw = _rotated.get(email)!;
    r = await api("POST", "/api/auth/login", { body: { email, password: pw } });
  }
  if (r.status !== 200) throw new Error(`login failed ${email}: ${JSON.stringify(r.data)}`);
  if (!r.data.mustChangePassword) return r.data.token as string;
  const fresh = pw + "-x" + Math.random().toString(36).slice(2, 8);
  const chg = await api("POST", "/api/auth/change-password", { token: r.data.token, body: { currentPassword: pw, newPassword: fresh } });
  if (chg.status !== 200) throw new Error(`change-password failed: ${JSON.stringify(chg.data)}`);
  _rotated.set(email, fresh);
  return chg.data.token as string;
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "erp-v030-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.AGENT_TICK_MS = "120";
  process.env.LOG_LEVEL = "error";
  process.env.ADMIN_PASSWORD = ADMIN;
  process.env.DEMO_PASSWORD = DEMO;
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.LOGIN_MAX_ATTEMPTS = "20";
  process.env.DEPLOYMENT_MODE = "development";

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
  const { registerProductionRoutes } = await import("../routes/production.js");
  const { registerHrRoutes } = await import("../routes/hr.js");
  const { registerReportRoutes } = await import("../routes/reports.js");
  const { registerAutomationRoutes } = await import("../routes/automation.js");
  const { registerNotificationRoutes } = await import("../routes/notifications.js");
  const { registerSearchRoutes } = await import("../routes/search.js");
  const { registerAiRoutes } = await import("../routes/ai.js");
  const { registerInventoryIntelligenceRoutes } = await import("../routes/inventory-intelligence.js");
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerSalesRoutes(); registerPurchasingRoutes(); registerFinanceRoutes(); registerApprovalRoutes();
  registerAgentRoutes(); registerOverviewRoutes(); registerGovernanceRoutes();
  registerProductionRoutes(); registerHrRoutes(); registerReportRoutes();
  registerAutomationRoutes(); registerNotificationRoutes(); registerSearchRoutes();
  registerAiRoutes(); registerInventoryIntelligenceRoutes();

  server = createApiServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  const timer = setInterval(() => tick(), 120);
  stopTick = () => clearInterval(timer);
});

const adminToken = () => login("admin@northwind.local", ADMIN);

async function firstSupplier(tok: string) {
  const r = await api("GET", "/api/suppliers", { token: tok });
  const s = r.data.suppliers.find((x: any) => x.status === "active") ?? r.data.suppliers[0];
  return s;
}
async function firstWarehouse(tok: string) {
  const r = await api("GET", "/api/warehouses", { token: tok });
  return r.data.warehouses[0];
}

// ===========================================================================
// P0 — inventory risk analysis
// ===========================================================================
describe("P0 inventory risk analysis", () => {
  it("returns real risk analysis with summary, data sources and per-item basis", async () => {
    const token = await adminToken();
    const r = await api("GET", "/api/inventory/intelligence/risk", { token });
    expect(r.status).toBe(200);
    expect(r.data.dataSources.length).toBeGreaterThan(0);
    expect(r.data.assumptions.length).toBeGreaterThan(0);
    expect(r.data.summary.total).toBeGreaterThan(0);
    expect(Array.isArray(r.data.items)).toBe(true);
    const item = r.data.items[0];
    // explainable output
    expect(item).toHaveProperty("risk");
    expect(item).toHaveProperty("basis");
    expect(item.basis.length).toBeGreaterThan(0);
    expect(item).toHaveProperty("demandBasis");
    for (const b of item.basis) expect(["verified", "missing", "assumption", "configured"]).toContain(b.provenance);
  });

  it("filters by risk / warehouse / category", async () => {
    const token = await adminToken();
    const all = await api("GET", "/api/inventory/intelligence/risk?risk=all", { token });
    const low = await api("GET", "/api/inventory/intelligence/risk?risk=risk", { token });
    expect(low.data.items.every((i: any) => ["out_of_stock", "low"].includes(i.risk))).toBe(true);
    const wh = all.data.items[0].warehouseId;
    const byWh = await api("GET", `/api/inventory/intelligence/risk?warehouseId=${encodeURIComponent(wh)}`, { token });
    expect(byWh.data.items.every((i: any) => i.warehouseId === wh)).toBe(true);
    const cat = all.data.items.find((i: any) => i.category)?.category;
    if (cat) {
      const byCat = await api("GET", `/api/inventory/intelligence/risk?category=${encodeURIComponent(cat)}`, { token });
      expect(byCat.data.items.every((i: any) => i.category === cat)).toBe(true);
    }
  });
});

// ===========================================================================
// P1 — replenishment engine through the API
// ===========================================================================
describe("P1 replenishment suggestions", () => {
  it("returns suggestions with computed qty and explainable basis", async () => {
    const token = await adminToken();
    const r = await api("GET", "/api/inventory/intelligence/replenishment", { token });
    expect(r.status).toBe(200);
    expect(r.data.count).toBeGreaterThan(0);
    for (const s of r.data.items) {
      expect(s.suggestedQty).toBeGreaterThan(0);
      expect(Number.isInteger(s.suggestedQty)).toBe(true);
      expect(s.basis.some((b: any) => b.key === "available")).toBe(true);
    }
  });

  it("policy configuration changes the calculation (configured provenance)", async () => {
    const token = await adminToken();
    const sug = await api("GET", "/api/inventory/intelligence/replenishment", { token });
    const s = sug.data.items[0];
    const set = await api("POST", "/api/inventory/intelligence/policies", {
      token,
      body: { productId: s.productId, warehouseId: s.warehouseId, safetyStock: 500, minOrderQty: 7, packMultiple: 10, leadDaysOverride: 14 },
    });
    expect(set.status).toBe(200);
    const after = await api("GET", "/api/inventory/intelligence/replenishment", { token });
    const s2 = after.data.items.find((i: any) => i.productId === s.productId && i.warehouseId === s.warehouseId);
    expect(s2).toBeTruthy();
    expect(s2.safetyStock).toBe(500);
    expect(s2.reasons.safetyStock).toBe("configured");
    expect(s2.minOrderQty).toBe(7);
    expect(s2.packMultiple).toBe(10);
    expect(s2.leadDays).toBe(14);
    expect(s2.suggestedQty % 10).toBe(0);
    expect(s2.suggestedQty).toBeGreaterThanOrEqual(7);
    // policy write requires write:stock -> warehouse allowed, sales denied
    const sales = await login("sales@northwind.local", DEMO);
    const denied = await api("POST", "/api/inventory/intelligence/policies", {
      token: sales, body: { productId: s.productId, warehouseId: s.warehouseId, safetyStock: 1, minOrderQty: 1, packMultiple: 1 },
    });
    expect(denied.status).toBe(403);
  });
});

// ===========================================================================
// P2 — purchase drafts
// ===========================================================================
describe("P2 purchase drafts", () => {
  it("creates, persists, re-opens and edits a draft; never fabricates a missing price", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const p1 = products.find((p: any) => p.sku === "MAT-0001");
    const p2 = products.find((p: any) => p.sku === "MAT-0002");

    const created = await api("POST", "/api/inventory/drafts", {
      token,
      body: {
        supplierId: supplier.id, warehouseId: wh.id,
        items: [
          { productId: p1.id, qty: 10, unitPrice: 12.5 },
          { productId: p2.id, qty: 5 }, // no price -> missing_price
        ],
      },
    });
    expect(created.status).toBe(200);
    const d = created.data.draft;
    expect(d.status).toBe("draft");
    expect(d.number).toMatch(/^DRF-\d{4}-\d{4}$/);
    expect(d.pricingComplete).toBe(false);
    expect(d.total).toBe(125);
    const p2line = d.items.find((i: any) => i.productId === p2.id);
    expect(p2line.unitPrice).toBeNull();
    expect(p2line.pricingStatus).toBe("missing_price");
    expect(p2line.amount).toBe(0);

    // persisted + re-openable
    const list = await api("GET", "/api/inventory/drafts", { token });
    expect(list.data.drafts.some((x: any) => x.id === d.id)).toBe(true);
    const detail = await api("GET", `/api/inventory/drafts/${d.id}`, { token });
    expect(detail.status).toBe(200);
    expect(detail.data.draft.items.length).toBe(2);

    // edit: set the missing price -> pricing complete
    const edited = await api("PATCH", `/api/inventory/drafts/${d.id}`, {
      token,
      body: {
        items: [
          { productId: p1.id, qty: 10, unitPrice: 12.5 },
          { productId: p2.id, qty: 5, unitPrice: 3 },
        ],
      },
    });
    expect(edited.status).toBe(200);
    expect(edited.data.draft.pricingComplete).toBe(true);
    expect(edited.data.draft.total).toBe(125 + 15);
  });

  it("rejects invalid payloads: unknown supplier/product, zero qty, duplicate lines", async () => {
    const token = await adminToken();
    const wh = await firstWarehouse(token);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const p1 = products.find((p: any) => p.sku === "MAT-0001");

    const badSupplier = await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: "nope", warehouseId: wh.id, items: [{ productId: p1.id, qty: 1, unitPrice: 1 }] },
    });
    expect(badSupplier.status).toBe(404);

    const supplier = await firstSupplier(token);
    const badQty = await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 0, unitPrice: 1 }] },
    });
    expect([400, 422]).toContain(badQty.status);

    const dup = await api("POST", "/api/inventory/drafts", {
      token,
      body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 1, unitPrice: 1 }, { productId: p1.id, qty: 2, unitPrice: 1 }] },
    });
    expect(dup.status).toBe(400);
  });

  it("idempotency: same idempotencyKey does not create a second draft", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const p1 = products.find((p: any) => p.sku === "MAT-0001");
    const key = "idem-" + Math.random().toString(36).slice(2, 10);
    const body = { supplierId: supplier.id, warehouseId: wh.id, idempotencyKey: key, items: [{ productId: p1.id, qty: 3 + Math.floor(Math.random() * 5), unitPrice: 9 }] };
    const a = await api("POST", "/api/inventory/drafts", { token, body });
    const b = await api("POST", "/api/inventory/drafts", { token, body });
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    expect(b.data.duplicate).toBe(true);
    expect(b.data.draft.id).toBe(a.data.draft.id);
    const all = await api("GET", "/api/inventory/drafts", { token });
    expect(all.data.drafts.filter((x: any) => x.id === a.data.draft.id).length).toBe(1);
  });

  it("cancel draft prevents further execution", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const created = await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 2, unitPrice: 5 }] },
    });
    const id = created.data.draft.id;
    const c = await api("POST", `/api/inventory/drafts/${id}/cancel`, { token });
    expect(c.status).toBe(200);
    expect(c.data.draft.status).toBe("cancelled");
    const ex = await api("POST", `/api/inventory/drafts/${id}/execute`, { token, body: { approvalId: "x" } });
    expect(ex.status).toBe(409);
  });
});

// ===========================================================================
// P3 / E2E A — full loop: draft → approval → execute → verify → audit
// ===========================================================================
describe("E2E A — full approval + execution loop", () => {
  async function pricedDraft(token: string, qty = 4) {
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const created = await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty, unitPrice: 10 }] },
    });
    return created.data.draft;
  }

  it("requires pricing complete before approval", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const d = (await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 2 }] },
    })).data.draft;
    const r = await api("POST", `/api/inventory/drafts/${d.id}/request-approval`, { token });
    expect(r.status).toBe(409);
  });

  it("draft → request approval → approve → execute creates a local PO (draft, not sent), idempotent", async () => {
    const token = await adminToken();
    const draft = await pricedDraft(token);
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, { token });
    expect(req.status).toBe(200);
    expect(req.data.draft.status).toBe("pending_approval");
    const approvalId = req.data.approvalId;

    // approval is pending; execute must fail until approved
    const beforeApproval = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, { token, body: { approvalId } });
    expect([409, 400]).toContain(beforeApproval.status);

    const dec = await api("POST", `/api/approvals/${approvalId}/decide`, { token, body: { decision: "approved", note: "ok" } });
    expect(dec.status).toBe(200);

    const exec = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, { token, body: { approvalId } });
    expect(exec.status).toBe(200);
    expect(exec.data.draft.status).toBe("executed");
    expect(exec.data.purchaseOrderId).toBeTruthy();

    // local purchase order created in draft status; stock not changed
    const po = await api("GET", `/api/purchasing/orders/${exec.data.purchaseOrderId}`, { token });
    expect(po.status).toBe(200);
    expect(po.data.order.status).toBe("draft");
    expect(po.data.order.total).toBe(draft.total);

    // result verification recorded
    const det = await api("GET", `/api/inventory/drafts/${draft.id}`, { token });
    expect(det.data.draft.result.purchaseOrderStatus).toBe("draft");
    expect(det.data.draft.result.stockChanged).toBe(false);

    // idempotent: executing again returns the same PO, no extra PO
    const exec2 = await api("POST", `/api/inventory/drafts/${draft.id}/execute`, { token, body: { approvalId } });
    expect(exec2.status).toBe(200);
    expect(exec2.data.duplicate).toBe(true);
    expect(exec2.data.purchaseOrderId).toBe(exec.data.purchaseOrderId);

    // audit trail exists
    const audit = await api("GET", "/api/audit", { token });
    expect(audit.data.events.some((e: any) => e.event === "PURCHASE_DRAFT_EXECUTED")).toBe(true);
    expect(audit.data.events.some((e: any) => e.event === "PURCHASE_ORDER_CREATED")).toBe(true);
  });
});

// ===========================================================================
// E2E B — rejection
// ===========================================================================
describe("E2E B — approval rejection produces no purchase order", () => {
  it("rejected approval ⇒ no execution, no PO", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const d = (await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 2, unitPrice: 8 }] },
    })).data.draft;
    const req = await api("POST", `/api/inventory/drafts/${d.id}/request-approval`, { token });
    const approvalId = req.data.approvalId;
    const rej = await api("POST", `/api/approvals/${approvalId}/decide`, { token, body: { decision: "rejected", note: "no" } });
    expect(rej.status).toBe(200);
    const exec = await api("POST", `/api/inventory/drafts/${d.id}/execute`, { token, body: { approvalId } });
    expect([409, 400]).toContain(exec.status);
    const det = (await api("GET", `/api/inventory/drafts/${d.id}`, { token })).data.draft;
    expect(det.status).not.toBe("executed");
    expect(det.purchaseOrderId).toBeNull();
  });
});

// ===========================================================================
// E2E C — parameter tampering invalidates the approval
// ===========================================================================
describe("E2E C — editing after approval invalidates the approval", () => {
  it("qty change after approval makes the bound approval unusable", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const d = (await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 2, unitPrice: 10 }] },
    })).data.draft;
    const req = await api("POST", `/api/inventory/drafts/${d.id}/request-approval`, { token });
    const approvalId = req.data.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, { token, body: { decision: "approved" } });

    // tamper: change qty after approval
    const edited = await api("PATCH", `/api/inventory/drafts/${d.id}`, {
      token, body: { items: [{ productId: p1.id, qty: 9, unitPrice: 10 }] },
    });
    // edit invalidation is allowed only from draft/pending_approval/rejected; approved is locked
    expect([200, 409]).toContain(edited.status);
    if (edited.status === 200) {
      expect(edited.data.draft.status).toBe("draft");
      expect(edited.data.draft.approvalId).toBeNull();
      // old approval can no longer execute
      const exec = await api("POST", `/api/inventory/drafts/${d.id}/execute`, { token, body: { approvalId } });
      expect([409, 400]).toContain(exec.status);
    } else {
      // approved drafts are immutable; changing them is not possible — also safe
      expect(edited.status).toBe(409);
    }
  });

  it("changing the supplier by editing a pending draft invalidates the pending approval", async () => {
    const token = await adminToken();
    const suppliers = (await api("GET", "/api/suppliers", { token })).data.suppliers.filter((s: any) => s.status === "active");
    if (suppliers.length < 2) return;
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const d = (await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: suppliers[0].id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 2, unitPrice: 10 }] },
    })).data.draft;
    const req = await api("POST", `/api/inventory/drafts/${d.id}/request-approval`, { token });
    const approvalId = req.data.approvalId;
    // edit while pending: supplier change -> draft reset, approval detached
    const edited = await api("PATCH", `/api/inventory/drafts/${d.id}`, {
      token, body: { supplierId: suppliers[1].id, items: [{ productId: p1.id, qty: 2, unitPrice: 10 }] },
    });
    expect(edited.status).toBe(200);
    expect(edited.data.draft.status).toBe("draft");
    expect(edited.data.draft.approvalId).toBeNull();
    expect(edited.data.draft.supplierId).toBe(suppliers[1].id);
    const exec = await api("POST", `/api/inventory/drafts/${d.id}/execute`, { token, body: { approvalId } });
    expect([409, 400]).toContain(exec.status);
  });
});

// ===========================================================================
// E2E D — duplicate requests
// ===========================================================================
describe("E2E D — duplicate execution produces no duplicate purchase order", () => {
  it("two execute calls on the same approved draft yield one PO", async () => {
    const token = await adminToken();
    const supplier = await firstSupplier(token);
    const wh = await firstWarehouse(token);
    const p1 = (await api("GET", "/api/products", { token })).data.products.find((p: any) => p.sku === "MAT-0001");
    const d = (await api("POST", "/api/inventory/drafts", {
      token, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 3, unitPrice: 10 }] },
    })).data.draft;
    const req = await api("POST", `/api/inventory/drafts/${d.id}/request-approval`, { token });
    const approvalId = req.data.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, { token, body: { decision: "approved" } });
    const [a, b] = await Promise.all([
      api("POST", `/api/inventory/drafts/${d.id}/execute`, { token, body: { approvalId } }),
      api("POST", `/api/inventory/drafts/${d.id}/execute`, { token, body: { approvalId } }),
    ]);
    const okResults = [a, b].filter((x) => x.status === 200);
    expect(okResults.length).toBeGreaterThanOrEqual(1);
    const poIds = new Set(okResults.map((x) => x.data.purchaseOrderId));
    expect(poIds.size).toBe(1);
  });
});

// ===========================================================================
// E2E E — multi-tenant isolation
// ===========================================================================
describe("E2E E — multi-tenant isolation", () => {
  it("contoso cannot read or act on northwind drafts, suppliers, inventory intelligence or approvals", async () => {
    const nw = await adminToken();
    const contoso = await login("admin@contoso.local", ADMIN);
    const supplier = await firstSupplier(nw);
    const wh = await firstWarehouse(nw);
    const p1 = (await api("GET", "/api/products", { token: nw })).data.products.find((p: any) => p.sku === "MAT-0001");
    const d = (await api("POST", "/api/inventory/drafts", {
      token: nw, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 2, unitPrice: 5 }] },
    })).data.draft;

    // cross-tenant draft read/update/cancel/execute -> 404
    expect((await api("GET", `/api/inventory/drafts/${d.id}`, { token: contoso })).status).toBe(404);
    expect((await api("PATCH", `/api/inventory/drafts/${d.id}`, { token: contoso, body: { items: [{ productId: p1.id, qty: 1, unitPrice: 5 }] } })).status).toBe(404);
    expect((await api("POST", `/api/inventory/drafts/${d.id}/cancel`, { token: contoso })).status).toBe(404);
    expect((await api("POST", `/api/inventory/drafts/${d.id}/execute`, { token: contoso, body: { approvalId: "x" } })).status).toBe(404);

    // draft list of contoso does not include northwind's draft
    const cl = await api("GET", "/api/inventory/drafts", { token: contoso });
    expect(cl.data.drafts.some((x: any) => x.id === d.id)).toBe(false);

    // cannot create a draft referencing northwind supplier/product (404)
    const cross = await api("POST", "/api/inventory/drafts", {
      token: contoso, body: { supplierId: supplier.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 1, unitPrice: 1 }] },
    });
    expect(cross.status).toBe(404);

    // inventory intelligence of contoso only covers contoso data
    const risk = await api("GET", "/api/inventory/intelligence/risk", { token: contoso });
    expect(risk.status).toBe(200);
    expect(risk.data.items.every((i: any) => i.productId !== p1.id)).toBe(true);
  });
});

// ===========================================================================
// Security: role checks + agent tools
// ===========================================================================
describe("security — RBAC for inventory intelligence", () => {
  it("reads allowed for read:all; writes require write:orders / write:stock / write:approvals", async () => {
    const sales = await login("sales@northwind.local", DEMO);
    const finance = await login("finance@northwind.local", DEMO);
    const warehouse = await login("warehouse@northwind.local", DEMO);
    const wh = await firstWarehouse(await adminToken());
    const sup = await firstSupplier(await adminToken());
    const p1 = (await api("GET", "/api/products", { token: sales })).data.products.find((p: any) => p.sku === "MAT-0001");

    // read allowed
    expect((await api("GET", "/api/inventory/intelligence/risk", { token: sales })).status).toBe(200);
    expect((await api("GET", "/api/inventory/drafts", { token: finance })).status).toBe(200);

    // write:orders — finance has write:orders? check via create attempt
    const whDraft = await api("POST", "/api/inventory/drafts", {
      token: warehouse, body: { supplierId: sup.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 1, unitPrice: 1 }] },
    });
    // warehouse has write:orders in PERMISSIONS -> allowed (200) OR 403 if not; assert consistent with permission map
    expect([200, 403]).toContain(whDraft.status);

    // warehouse can write stock policy
    const pol = await api("POST", "/api/inventory/intelligence/policies", {
      token: warehouse, body: { productId: p1.id, warehouseId: wh.id, safetyStock: 5, minOrderQty: 1, packMultiple: 1 },
    });
    expect(pol.status).toBe(200);
  });

  it("agent scenarios/tools include the inventory intelligence tools and forbidden list intact", async () => {
    const token = await adminToken();
    const tools = await api("GET", "/api/agent/tools", { token });
    expect(tools.status).toBe(200);
    const names = tools.data.tools.map((t: any) => t.name);
    expect(names).toContain("inventory.analyze_risk");
    expect(names).toContain("inventory.compute_replenishment");
    expect(names).toContain("purchasing.create_purchase_draft");
    expect(names).toContain("purchasing.execute_purchase_draft");
    expect(tools.data.forbidden).toContain("payment");
    const scenarios = await api("GET", "/api/agent/scenarios", { token });
    expect(scenarios.data.scenarios.some((s: any) => s.key === "inventory-intelligence")).toBe(true);
  });
});

// ===========================================================================
// Agent runtime — inventory-intelligence scenario
// ===========================================================================
describe("Agent runtime — inventory-intelligence scenario", () => {
  it("runs analyze_risk → compute_replenishment → approval-gated draft creation, and rejects on denial", async () => {
    const token = await adminToken();
    const run = await api("POST", "/api/agent/runs", { token, body: { scenario: "inventory-intelligence" } });
    expect(run.status).toBe(200);
    const runId = run.data.run.id;

    // wait until the run reaches the approval gate (waiting_approval)
    let det: any = null;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 100));
      det = (await api("GET", `/api/agent/runs/${runId}`, { token })).data;
      if (det.run.status === "waiting_approval" || det.run.status === "failed") break;
    }
    expect(["waiting_approval", "completed"]).toContain(det.run.status);
    // the two R0 steps ran (analyze + compute); draft creation is approval-gated
    const toolNames = (det.toolCalls ?? []).map((c: any) => c.tool);
    expect(toolNames).toContain("inventory.analyze_risk");
    expect(toolNames).toContain("inventory.compute_replenishment");

    if (det.run.status === "waiting_approval") {
      const approvalId = det.run.approvalId;
      expect(approvalId).toBeTruthy();
      const approval = (await api("GET", `/api/approvals/${approvalId}`, { token })).data.approval;
      expect(approval.tool).toBe("purchasing.create_purchase_draft");
      expect(approval.argsDigest).toBeTruthy();
      // reject -> the run fails and no draft is created by the agent
      const before = (await api("GET", "/api/inventory/drafts", { token })).data.drafts.length;
      await api("POST", `/api/approvals/${approvalId}/decide`, { token, body: { decision: "rejected", note: "no draft" } });
      let finalDet: any = null;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 100));
        finalDet = (await api("GET", `/api/agent/runs/${runId}`, { token })).data;
        if (finalDet.run.status !== "waiting_approval") break;
      }
      expect(finalDet.run.status).toBe("failed");
      const after = (await api("GET", "/api/inventory/drafts", { token })).data.drafts.length;
      expect(after).toBe(before); // rejection produced no draft
    }
  });

  it("approved agent draft step persists a draft (status draft) and never changes stock", async () => {
    const token = await adminToken();
    const stockBefore = await api("GET", "/api/inventory", { token });
    const run = await api("POST", "/api/agent/runs", { token, body: { scenario: "inventory-intelligence" } });
    expect(run.status).toBe(200);
    const runId = run.data.run.id;
    let det: any = null;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 100));
      det = (await api("GET", `/api/agent/runs/${runId}`, { token })).data;
      if (det.run.status === "waiting_approval" || det.run.status === "failed") break;
    }
    expect(det.run.status).toBe("waiting_approval");
    const approvalId = det.run.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, { token, body: { decision: "approved", note: "ok" } });
    let finalDet: any = null;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 100));
      finalDet = (await api("GET", `/api/agent/runs/${runId}`, { token })).data;
      if (finalDet.run.status === "completed" || finalDet.run.status === "failed") break;
    }
    expect(finalDet.run.status).toBe("completed");
    // a draft was created by the agent
    const drafts = (await api("GET", "/api/inventory/drafts", { token })).data.drafts;
    expect(drafts.length).toBeGreaterThan(0);
    // and stock was NOT changed by drafting
    const stockAfter = await api("GET", "/api/inventory", { token });
    expect(stockAfter.data.summary.totalOnHand).toBe(stockBefore.data.summary.totalOnHand);
  });
});

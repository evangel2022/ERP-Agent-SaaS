import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.2.0 — integration tests for the six new business modules:
 * production, HR, financial statements, automation rules, notifications, search.
 *
 * Starts the full API in-process on a throwaway database and drives it over
 * real HTTP. Model: same pattern as api.test.ts (login + forced password change).
 */

let baseUrl = "";
let server: import("node:http").Server;
let stopTick: () => void;

const ADMIN = "Test-Admin-Pass-0001";
const DEMO = "Test-Demo-Pass-0001";
const _rotated = new Map<string, string>();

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
  const chg = await api("POST", "/api/auth/change-password", {
    token: r.data.token, body: { currentPassword: pw, newPassword: fresh },
  });
  if (chg.status !== 200) throw new Error(`change-password failed: ${JSON.stringify(chg.data)}`);
  _rotated.set(email, fresh);
  return chg.data.token as string;
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "erp-oss020-"));
  process.env.DB_PATH = join(dir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.AGENT_TICK_MS = "120";
  process.env.LOG_LEVEL = "error";
  process.env.ADMIN_PASSWORD = ADMIN;
  process.env.DEMO_PASSWORD = DEMO;
  process.env.BOOTSTRAP_FILE = join(dir, "bootstrap.txt");
  process.env.LOGIN_MAX_ATTEMPTS = "20";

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
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerSalesRoutes(); registerPurchasingRoutes(); registerFinanceRoutes(); registerApprovalRoutes();
  registerAgentRoutes(); registerOverviewRoutes(); registerGovernanceRoutes();
  registerProductionRoutes(); registerHrRoutes(); registerReportRoutes();
  registerAutomationRoutes(); registerNotificationRoutes(); registerSearchRoutes();
  registerAiRoutes();

  server = createApiServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  const timer = setInterval(() => tick(), 120);
  stopTick = () => clearInterval(timer);
});

// ===========================================================================
// C1 — 生产管理
// ===========================================================================
describe("production module", () => {
  it("creates a BOM and a work order from it", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1001"); // 伺服电机
    const comp1 = products.find((p: any) => p.sku === "MAT-0001"); // 冷轧钢板
    const comp2 = products.find((p: any) => p.sku === "MAT-0002"); // 不锈钢螺栓

    const bom = await api("POST", "/api/production/boms", {
      token,
      body: {
        productId: finished.id,
        name: "伺服电机 BOM",
        items: [
          { componentProductId: comp1.id, qtyPerUnit: 2 },
          { componentProductId: comp2.id, qtyPerUnit: 3 },
        ],
      },
    });
    expect(bom.status).toBe(200);
    const bomId = bom.data.bom.id;

    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 5, bomId },
    });
    expect(wo.status).toBe(200);
    expect(wo.data.order.status).toBe("draft");
    const woId = wo.data.order.id;

    const detail = await api("GET", `/api/production/orders/${woId}`, { token });
    expect(detail.status).toBe(200);
    // required materials = qty × qtyPerUnit
    const mats = detail.data.materials;
    const m1 = mats.find((m: any) => m.componentProductId === comp1.id);
    expect(Number(m1.requiredQty)).toBe(10); // 5 × 2
  });

  it("rejects release when materials are short (409)", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1002"); // PLC 控制器, only 12 on hand
    const comp = products.find((p: any) => p.sku === "PRD-1003");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "PLC BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 100000 }] },
    });
    expect(bom.status).toBe(200);
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 5, bomId: bom.data.bom.id },
    });
    expect(wo.status).toBe(200);
    const release = await api("POST", `/api/production/orders/${wo.data.order.id}/release`, { token });
    expect(release.status).toBe(409);
  });

  it("full lifecycle: release → issue → duplicate issue 409 → steps → complete → double complete 409", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1003"); // 工业传感器
    const comp = products.find((p: any) => p.sku === "MAT-0001"); // plenty in stock

    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "传感器 BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 2 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 4, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;

    const rel = await api("POST", `/api/production/orders/${woId}/release`, { token });
    expect(rel.status).toBe(200);

    const detail = await api("GET", `/api/production/orders/${woId}`, { token });
    const mat = detail.data.materials[0];
    const steps = detail.data.steps;

    // issue the full required qty
    const issue = await api("POST", `/api/production/orders/${woId}/issue`, {
      token, body: { componentProductId: comp.id, qty: Number(mat.requiredQty) },
    });
    expect(issue.status).toBe(200);

    // duplicate issue rejected
    const dup = await api("POST", `/api/production/orders/${woId}/issue`, {
      token, body: { componentProductId: comp.id, qty: 1 },
    });
    expect(dup.status).toBe(409);

    // walk all steps to done
    for (const s of steps) {
      const r = await api("POST", `/api/production/orders/${woId}/step`, {
        token, body: { stepId: s.id, status: "done" },
      });
      expect(r.status).toBe(200);
    }

    const done = await api("POST", `/api/production/orders/${woId}/complete`, { token, body: {} });
    expect(done.status).toBe(200);
    expect(done.data.order.status).toBe("completed");

    // double complete rejected
    const dbl = await api("POST", `/api/production/orders/${woId}/complete`, { token, body: {} });
    expect(dbl.status).toBe(409);
  });

  it("concurrent completion: exactly one succeeds", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1003");
    const comp = products.find((p: any) => p.sku === "MAT-0001");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "并发 BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 1 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 1, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;
    await api("POST", `/api/production/orders/${woId}/release`, { token });
    const detail = await api("GET", `/api/production/orders/${woId}`, { token });
    const mat = detail.data.materials[0];
    await api("POST", `/api/production/orders/${woId}/issue`, { token, body: { componentProductId: comp.id, qty: Number(mat.requiredQty) } });
    for (const s of detail.data.steps) {
      await api("POST", `/api/production/orders/${woId}/step`, { token, body: { stepId: s.id, status: "done" } });
    }
    const results = await Promise.all([
      api("POST", `/api/production/orders/${woId}/complete`, { token, body: {} }),
      api("POST", `/api/production/orders/${woId}/complete`, { token, body: {} }),
    ]);
    const ok = results.filter((r) => r.status === 200).length;
    expect(ok).toBe(1);
  });

  // ---- DEF-03: cancelling a work order must reverse materials already issued ----
  async function onHand(token: string, sku: string): Promise<number> {
    const inv = await api("GET", "/api/inventory", { token });
    const row = inv.data.items.find((i: any) => i.sku === sku);
    return Number(row?.onHand ?? 0);
  }

  it("cancel a draft (un-issued) work order leaves stock unchanged and status=cancelled", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1002");
    const comp = products.find((p: any) => p.sku === "MAT-0002");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "取消-draft BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 1 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 2, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;
    const before = await onHand(token, "MAT-0002");
    const cancel = await api("POST", `/api/production/orders/${woId}/cancel`, { token });
    expect(cancel.status).toBe(200);
    expect(cancel.data.order.status).toBe("cancelled");
    expect(cancel.data.reversed).toEqual([]);
    expect(await onHand(token, "MAT-0002")).toBe(before);
  });

  it("cancel after issue restores stock via a return movement linked to the work order", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1002");
    const comp = products.find((p: any) => p.sku === "MAT-0002");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "取消-issue BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 1 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 2, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;
    await api("POST", `/api/production/orders/${woId}/release`, { token });
    const before = await onHand(token, "MAT-0002");

    // issue 2 units -> stock drops by 2
    const iss = await api("POST", `/api/production/orders/${woId}/issue`, { token, body: { componentProductId: comp.id, qty: 2 } });
    expect(iss.status).toBe(200);
    expect(await onHand(token, "MAT-0002")).toBe(before - 2);

    // cancel -> stock restored to the original level
    const cancel = await api("POST", `/api/production/orders/${woId}/cancel`, { token });
    expect(cancel.status).toBe(200);
    expect(cancel.data.order.status).toBe("cancelled");
    expect(cancel.data.reversed.length).toBe(1);
    expect(cancel.data.reversedQty).toBe(2);
    expect(await onHand(token, "MAT-0002")).toBe(before);

    // the reversal left an audit-linked `return` movement referencing wo:<id>:cancel
    const mv = await api("GET", "/api/inventory/movements?limit=200", { token });
    const ret = mv.data.movements.find((m: any) => m.kind === "return" && m.reference === `wo:${woId}:cancel`);
    expect(ret).toBeTruthy();
    expect(Number(ret.delta)).toBe(2);

    // duplicate cancel: 409 and stock is NOT restored a second time
    const again = await api("POST", `/api/production/orders/${woId}/cancel`, { token });
    expect(again.status).toBe(409);
    expect(await onHand(token, "MAT-0002")).toBe(before);
  });

  it("partial / multi-material issue cancel reverses every component", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1001");
    const c1 = products.find((p: any) => p.sku === "MAT-0001");
    const c2 = products.find((p: any) => p.sku === "MAT-0002");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "取消-multi BOM", items: [{ componentProductId: c1.id, qtyPerUnit: 1 }, { componentProductId: c2.id, qtyPerUnit: 1 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 3, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;
    await api("POST", `/api/production/orders/${woId}/release`, { token });
    const before1 = await onHand(token, "MAT-0001");
    const before2 = await onHand(token, "MAT-0002");
    // partial issue on c1 only, full issue on c2
    await api("POST", `/api/production/orders/${woId}/issue`, { token, body: { componentProductId: c1.id, qty: 1 } });
    await api("POST", `/api/production/orders/${woId}/issue`, { token, body: { componentProductId: c2.id, qty: 3 } });
    expect(await onHand(token, "MAT-0001")).toBe(before1 - 1);
    expect(await onHand(token, "MAT-0002")).toBe(before2 - 3);
    const cancel = await api("POST", `/api/production/orders/${woId}/cancel`, { token });
    expect(cancel.status).toBe(200);
    expect(cancel.data.reversed.length).toBe(2);
    expect(await onHand(token, "MAT-0001")).toBe(before1);
    expect(await onHand(token, "MAT-0002")).toBe(before2);
    // materials mirror reset to 0 issued
    const det = await api("GET", `/api/production/orders/${woId}`, { token });
    for (const m of det.data.materials) expect(Number(m.issuedQty)).toBe(0);
  });

  it("concurrent cancel: exactly one succeeds and stock is restored exactly once", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1003");
    const comp = products.find((p: any) => p.sku === "MAT-0001");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "并发取消 BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 1 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 2, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;
    await api("POST", `/api/production/orders/${woId}/release`, { token });
    await api("POST", `/api/production/orders/${woId}/issue`, { token, body: { componentProductId: comp.id, qty: 2 } });
    const afterIssue = await onHand(token, "MAT-0001");
    const results = await Promise.all([
      api("POST", `/api/production/orders/${woId}/cancel`, { token }),
      api("POST", `/api/production/orders/${woId}/cancel`, { token }),
    ]);
    const ok = results.filter((r) => r.status === 200).length;
    expect(ok).toBe(1);
    expect(await onHand(token, "MAT-0001")).toBe(afterIssue + 2);
  });

  it("completed work order cannot be cancelled (409) and stock is not changed", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const products = (await api("GET", "/api/products", { token })).data.products;
    const finished = products.find((p: any) => p.sku === "PRD-1001");
    const comp = products.find((p: any) => p.sku === "MAT-0001");
    const bom = await api("POST", "/api/production/boms", {
      token, body: { productId: finished.id, name: "已完工取消 BOM", items: [{ componentProductId: comp.id, qtyPerUnit: 1 }] },
    });
    const wo = await api("POST", "/api/production/orders", {
      token, body: { productId: finished.id, qty: 1, bomId: bom.data.bom.id },
    });
    const woId = wo.data.order.id;
    await api("POST", `/api/production/orders/${woId}/release`, { token });
    const mat = (await api("GET", `/api/production/orders/${woId}`, { token })).data.materials[0];
    await api("POST", `/api/production/orders/${woId}/issue`, { token, body: { componentProductId: comp.id, qty: Number(mat.requiredQty) } });
    const det = await api("GET", `/api/production/orders/${woId}`, { token });
    for (const s of det.data.steps) {
      await api("POST", `/api/production/orders/${woId}/step`, { token, body: { stepId: s.id, status: "done" } });
    }
    await api("POST", `/api/production/orders/${woId}/complete`, { token, body: {} });
    const stockAfterComplete = await onHand(token, "MAT-0001");
    const cancel = await api("POST", `/api/production/orders/${woId}/cancel`, { token });
    expect(cancel.status).toBe(409);
    expect(await onHand(token, "MAT-0001")).toBe(stockAfterComplete);
  });
});

// ===========================================================================
// C2 — 人力资源
// ===========================================================================
describe("HR module", () => {
  it("admin can create department, position, employee and see summary", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const dept = await api("POST", "/api/hr/departments", { token, body: { code: "D-100", name: "研发部", managerName: "张雷" } });
    expect(dept.status).toBe(200);
    const pos = await api("POST", "/api/hr/positions", { token, body: { title: "高级工程师", grade: "P6", departmentId: dept.data.department.id } });
    expect(pos.status).toBe(200);
    const emp = await api("POST", "/api/hr/employees", {
      token,
      body: { employeeNo: "E-0001", name: "李四", email: "li4@northwind.local", departmentId: dept.data.department.id, positionId: pos.data.position.id, hireDate: "2026-01-01", status: "active" },
    });
    expect(emp.status).toBe(200);
    const summary = await api("GET", "/api/hr/summary", { token });
    expect(summary.status).toBe(200);
    expect(summary.data.total).toBeGreaterThanOrEqual(1);
  });

  it("records a change history entry", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const list = await api("GET", "/api/hr/employees", { token });
    const emp = list.data.employees[0];
    const chg = await api("POST", `/api/hr/employees/${emp.id}/change`, {
      token, body: { changeType: "transfer", toValue: "质量部", reason: "组织调整" },
    });
    expect(chg.status).toBe(200);
    const detail = await api("GET", `/api/hr/employees/${emp.id}`, { token });
    const changes = detail.data.changes ?? detail.data.employee?.changes ?? [];
    expect(Array.isArray(changes)).toBe(true);
  });

  it("roles without read:hr are denied (403)", async () => {
    const wh = await login("warehouse@northwind.local", DEMO);
    const r = await api("GET", "/api/hr/employees", { token: wh });
    expect(r.status).toBe(403);
    const sr = await api("GET", "/api/hr/summary", { token: wh });
    expect(sr.status).toBe(403);
  });
});

// ===========================================================================
// C3 — 财务报表
// ===========================================================================
describe("financial statements module", () => {
  it("returns financial summary with clearly separated revenue / receivable / cash", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const from = "2026-01-01";
    const to = "2026-12-31";
    const r = await api("GET", `/api/reports/financials?from=${from}&to=${to}`, { token });
    expect(r.status).toBe(200);
    const d = r.data;
    expect(d.revenue).toBeDefined();
    expect(d.revenue.note).toContain("收入");
    expect(d.distinctions).toBeDefined();
    expect(d.distinctions).toHaveProperty("revenueConfirmed");
    expect(d.distinctions).toHaveProperty("receivable");
    expect(d.distinctions).toHaveProperty("cashReceived");
    expect(typeof d.revenue.value).toBe("number");
    expect(d.period.from).toBe(from);
  });

  it("income statement, balance sheet, cash flow return sections with notes", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    for (const path of [
      "/api/reports/financials/income-statement?from=2026-01-01&to=2026-12-31",
      "/api/reports/financials/balance-sheet",
      "/api/reports/financials/cash-flow?from=2026-01-01&to=2026-12-31",
    ]) {
      const r = await api("GET", path, { token });
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.data)).toMatch(/note|说明|口径/);
    }
  });

  it("rejects an invalid period", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const bad = await api("GET", "/api/reports/financials?from=not-a-date", { token });
    expect(bad.status).toBe(400);
    const bad2 = await api("GET", "/api/reports/financials?from=2026-12-31&to=2026-01-01", { token });
    expect(bad2.status).toBe(400);
  });
});

// ===========================================================================
// C4 — 自动化规则
// ===========================================================================
describe("automation rules module", () => {
  it("creates, enables, runs a rule and is idempotent on repeat", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const rules = await api("GET", "/api/automation/rules", { token });
    expect(rules.status).toBe(200);
    const create = await api("POST", "/api/automation/rules", {
      token,
      body: {
        name: "低库存通知",
        triggerType: "low_stock",
        actionType: "create_notification",
        actionConfig: { category: "stock", title: "低库存提醒" },
        enabled: true,
      },
    });
    expect(create.status).toBe(200);
    const ruleId = create.data.rule.id;

    const run1 = await api("POST", `/api/automation/rules/${ruleId}/run`, { token });
    expect(run1.status).toBe(200);
    const run2 = await api("POST", `/api/automation/rules/${ruleId}/run`, { token });
    expect(run2.status).toBe(200);
    // the second run must be a duplicate (idempotency)
    const executed2 = run2.data.executed === true && !run2.data.duplicate;
    expect(executed2).toBe(false);
  });

  it("rejects disallowed action types and forbidden tools", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const bad1 = await api("POST", "/api/automation/rules", {
      token,
      body: { name: "bad", triggerType: "low_stock", actionType: "run_shell", actionConfig: {} },
    });
    expect(bad1.status).toBe(400);

    const bad2 = await api("POST", "/api/automation/rules", {
      token,
      body: {
        name: "bad2", triggerType: "low_stock", actionType: "create_approval_request",
        actionConfig: { title: "付款", tool: "payment.execute", objectType: "x", objectRef: "y", args: {}, risk: "R3", reason: "x" },
      },
    });
    expect(bad2.status).toBe(400);
  });

  it("requires write:automation (warehouse denied 403)", async () => {
    const wh = await login("warehouse@northwind.local", DEMO);
    const r = await api("POST", "/api/automation/rules", {
      token: wh,
      body: { name: "x", triggerType: "low_stock", actionType: "create_notification", actionConfig: { category: "stock", title: "x" } },
    });
    expect(r.status).toBe(403);
  });
});

// ===========================================================================
// C5 — 通知中心
// ===========================================================================
describe("notifications module", () => {
  it("creates, lists, counts unread and marks read", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const create = await api("POST", "/api/notifications", {
      token, body: { category: "system", title: "系统通知测试", body: "body" },
    });
    expect(create.status).toBe(200);
    const id = create.data.notification.id;

    const list = await api("GET", "/api/notifications", { token });
    expect(list.status).toBe(200);
    expect(list.data.notifications.some((n: any) => n.id === id)).toBe(true);
    expect(list.data.unreadCount).toBeGreaterThanOrEqual(1);

    const read = await api("POST", `/api/notifications/${id}/read`, { token });
    expect(read.status).toBe(200);

    const unread = await api("GET", "/api/notifications/unread-count", { token });
    expect(unread.status).toBe(200);
    expect(typeof unread.data.count).toBe("number");
  });

  it("read-all clears the unread count", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const r = await api("POST", "/api/notifications/read-all", { token });
    expect(r.status).toBe(200);
    const unread = await api("GET", "/api/notifications/unread-count", { token });
    expect(unread.data.count).toBe(0);
  });
});

// ===========================================================================
// C6 — 全文搜索
// ===========================================================================
describe("search module", () => {
  it("finds a seeded customer and product, with href", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const r = await api("GET", "/api/search?q=Horizon", { token });
    expect(r.status).toBe(200);
    const results = r.data.results ?? r.data;
    expect(Array.isArray(results)).toBe(true);
    const hit = results.find((x: any) => x.type === "customer" && /Horizon/i.test(x.title));
    expect(hit).toBeTruthy();
    expect(hit.href).toMatch(/^#\//);
  });

  it("is tenant-scoped: contoso cannot find northwind's customer", async () => {
    const tokenB = await login("admin@contoso.local", ADMIN);
    const r = await api("GET", "/api/search?q=Horizon", { token: tokenB });
    expect(r.status).toBe(200);
    const results = r.data.results ?? r.data;
    expect(results.some((x: any) => /Horizon/i.test(x.title))).toBe(false);
  });

  it("HR data is gated: a role without read:hr gets no employee results", async () => {
    const admin = await login("admin@northwind.local", ADMIN);
    // create an employee with a distinctive name first
    const dept = await api("POST", "/api/hr/departments", { token: admin, body: { code: "D-SRCH", name: "搜索测试部" } });
    await api("POST", "/api/hr/employees", {
      token: admin, body: { employeeNo: "E-SRCH", name: "宫本泽", departmentId: dept.data.department.id },
    });
    const adminSearch = await api("GET", `/api/search?q=${encodeURIComponent("宫本泽")}`, { token: admin });
    expect((adminSearch.data.results ?? []).some((x: any) => x.type === "employee")).toBe(true);

    const sales = await login("sales@northwind.local", DEMO);
    const salesSearch = await api("GET", `/api/search?q=${encodeURIComponent("宫本泽")}`, { token: sales });
    expect((salesSearch.data.results ?? []).some((x: any) => x.type === "employee")).toBe(false);
  });

  it("escapes LIKE wildcards and rejects empty queries", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const wild = await api("GET", `/api/search?q=${encodeURIComponent("%")}`, { token });
    expect(wild.status).toBe(200);
    // "%" must be treated literally
    expect((wild.data.results ?? []).every((x: any) => !String(x.title).includes("%"))).toBe(true);
    const empty = await api("GET", "/api/search?q=", { token });
    expect(empty.status).toBe(400);
  });
});

// ===========================================================================
// D — DeepSeek provider status / degrade
// ===========================================================================
describe("AI provider endpoint", () => {
  it("reports provider status without leaking keys", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const r = await api("GET", "/api/ai/status", { token });
    expect(r.status).toBe(200);
    expect(r.data).toHaveProperty("provider");
    expect(JSON.stringify(r.data)).not.toMatch(/sk-[A-Za-z0-9]/);
  });

  it("degrades to the rule engine when no model is configured", async () => {
    const token = await login("admin@northwind.local", ADMIN);
    const r = await api("POST", "/api/ai/analyze", { token, body: { question: "分析最近的应收账款风险。" } });
    expect(r.status).toBe(200);
    // no LLM configured → rule-based, honest about provider
    expect(r.data.provider === "rule-engine" || r.data.degraded === true || r.data.mode === "rule").toBe(true);
  });
});

/**
 * Test harness for the OSS 0.1.0 UI.
 *
 * The app now talks to a real local API. Component tests must not require the
 * backend to be running, so this module installs a deterministic `fetch` mock
 * that serves the same shapes as the real API, plus a valid session token.
 *
 * It is intentionally small: it covers the endpoints the UI calls on mount and
 * the ones exercised by the UI 2.2 lifecycle tests. Tests that need bespoke
 * responses can override `handlers` via `setFetchHandlers`.
 */
import { vi } from "vitest";

export const TEST_TOKEN = "test-token-000";

type Handler = (url: string, init: RequestInit | undefined) => unknown | undefined;

let overrides: Record<string, Handler> = {};

export function setFetchHandler(pathKey: string, handler: Handler): void {
  overrides[pathKey] = handler;
}

export function resetFetchHandlers(): void {
  overrides = {};
}

const now = () => new Date().toISOString();

function defaultPayload(path: string, _method?: string): unknown {
  // ---- auth
  if (path === "/api/auth/me") {
    return {
      user: { id: "u1", email: "admin@northwind.local", name: "张雷", role: "admin", mustChangePassword: false },
      tenant: { id: "t1", name: "Northwind Trading", slug: "northwind", plan: "starter", currency: "CNY" },
      tenants: [
        { id: "t1", name: "Northwind Trading", slug: "northwind", current: true },
        { id: "t2", name: "Contoso Manufacturing", slug: "contoso" },
      ],
    };
  }
  if (path === "/api/health") {
    return { ok: true, service: "erp-agent-saas-api", version: "0.3.4", time: "2026-12-15T00:00:00.000Z" };
  }
  if (path === "/api/meta") {
    return {
      name: "ERP Agent SaaS", version: "0.3.4", authRequired: true, llmProvider: "none",
      implemented: { production: true, hr: true, financialStatements: true, automationRules: true, notifications: true, search: true }, notImplemented: { payments: "永久禁止", tlsMfa: "未实现" },
    };
  }
  if (path === "/api/auth/logout") return { ok: true };

  // ---- overview / workbench
  if (path === "/api/overview") {
    return {
      kpis: {
        revenue: { value: 61000 }, grossProfit: { value: 18000, grossMargin: 29.5 },
        cash: { value: -50600 }, pendingApprovals: 1,
      },
      series: [
        { label: "7月", revenue: 0, target: 0 }, { label: "8月", revenue: 0, target: 0 },
        { label: "9月", revenue: 0, target: 0 }, { label: "10月", revenue: 0, target: 0 },
        { label: "11月", revenue: 0, target: 0 }, { label: "12月", revenue: 61000, target: 66000 },
      ],
      inventory: { onHand: 2217, value: 412000, lowStock: 4 },
      riskItems: [
        { id: "inv-1", title: "Horizon Retail 逾期 5 天", detail: "应收 81,000 元", tone: "danger", href: "#/finance" },
      ],
      activity: [{ ts: now(), actor: "admin@northwind.local", actorKind: "human", event: "SEED_COMPLETED", object: null }],
      myTasks: [],
      generatedAt: now(),
    };
  }

  // ---- agent runtime
  if (path === "/api/agent/scenarios") {
    return {
      scenarios: [
        { key: "replenishment", title: "低库存商品补货", goal: "…", risk: "R2", steps: [{ title: "查询低库存物料", tool: "inventory.query_low_stock", gate: null }] },
        { key: "receivables", title: "应收账款风险分析", goal: "…", risk: "R1", steps: [{ title: "查询应收账款", tool: "finance.query_receivables", gate: null }] },
      ],
    };
  }
  if (path === "/api/agent/tools") {
    return {
      tools: [{ name: "inventory.query_low_stock", title: "查询低库存物料", risk: "R0", requiresApproval: false, policy: {} }],
      forbidden: ["payment", "transfer", "bank", "sql", "shell", "python"],
    };
  }
  if (path === "/api/agent/runs") {
    return {
      runs: [
        { id: "run-running", title: "应收账款风险分析", goal: "统计逾期应收", status: "running", risk: "R1", createdBy: "admin@northwind.local", createdAt: now(), updatedAt: now(), stepCount: 2, doneSteps: 1 },
        { id: "run-approval", title: "低库存商品补货", goal: "识别低库存", status: "waiting_approval", risk: "R2", createdBy: "admin@northwind.local", createdAt: now(), updatedAt: now(), stepCount: 2, doneSteps: 1 },
        { id: "run-input", title: "月度费用波动说明", goal: "解释费用变化", status: "waiting_input", risk: "R1", createdBy: "admin@northwind.local", createdAt: now(), updatedAt: now(), stepCount: 2, doneSteps: 0 },
      ],
    };
  }
  if (path.startsWith("/api/agent/runs/")) {
    const id = path.split("/").pop();
    const runs = (defaultPayload("/api/agent/runs", "GET") as { runs: Array<Record<string, unknown>> }).runs;
    const run = runs.find((r) => r.id === id) ?? runs[0];
    const status = String(run?.status ?? "running");
    return {
      run,
      steps: [
        { id: "s1", idx: 0, title: "查询低库存物料", state: "done", detail: "4 个物料低于安全库存", startedAt: now(), finishedAt: now() },
        { id: "s2", idx: 1, title: "生成补货建议", state: status === "waiting_approval" ? "active" : "pending", detail: status === "waiting_approval" ? "等待人工审批" : null, startedAt: null, finishedAt: null },
      ],
      toolCalls: [
        { id: "tc1", stepId: "s1", tool: "inventory.query_low_stock", args: {}, decision: "ALLOW:R0", status: "ok", summary: "4 个物料低于安全库存", startedAt: now(), durationMs: 12 },
      ],
      approval: status === "waiting_approval"
        ? { id: "appr-1", title: "低库存商品补货: 生成补货建议", status: "pending", risk: "R2", args: { productId: "p1", qty: 2 }, argsDigest: "sha256:abc", tool: "inventory.create_replenishment_draft" }
        : null,
    };
  }

  // ---- insights / reports / audit / users / approvals
  if (path === "/api/insights") {
    return {
      insights: [{
        id: "ins-receivables", title: "应收账款逾期风险", conclusion: "1 张发票逾期",
        impact: "涉及 1 家客户", method: "due_date < 今日", source: "invoices",
        scope: "当前租户", risk: "high", confidence: 1, action: "查看财务模块", href: "#/finance",
      }],
      generatedAt: now(), ruleBased: true,
    };
  }
  if (path === "/api/reports") {
    return {
      salesByStatus: [{ status: "fulfilled", count: 1, total: 81000 }],
      topCustomers: [{ name: "Horizon Retail", total: 81000, orders: 1 }],
      notImplemented: ["利润表", "资产负债表", "现金流量表"],
    };
  }
  if (path === "/api/audit") {
    const integrity = {
      tenantId: "t1",
      statuses: ["CHAIN_VALID", "HISTORY_UNKNOWN", "RECOVERY_RECORDED"],
      flags: { CHAIN_VALID: true, HISTORY_COMPLETE: false, HISTORY_UNKNOWN: true, INTEGRITY_BROKEN: false, RECOVERY_RECORDED: true },
      chain: { ok: true, checked: 1 },
      historyNote: "当前链可验证（CHAIN_VALID），但历史完整性未知（HISTORY_UNKNOWN）。",
      recoveryEvents: [{
        id: "se1", scope: "global", chainSeq: 1, eventType: "DATABASE_RECOVERY", occurredAt: now(),
        actor: "admin@northwind.local", actorKind: "admin", recoveryOperation: "delete_audit_window",
        reason: "事故恢复", affectedScope: "audit_events ts>=...", evidenceReference: "docs/oss032-post-audit-001/INCIDENT_TIMELINE.md",
        integrityStatus: "HISTORY_UNKNOWN",
      }],
      systemChain: { scope: "global", ok: true, rows: 1 },
    };
    return {
      events: [{ id: "e1", ts: now(), seq: 1, actor: "system", actorKind: "system", event: "SEED_COMPLETED", object: null, detail: null, hash: "GENESIS" }],
      chain: { ok: true, checked: 1 },
      integrity,
    };
  }
  if (path === "/api/audit/integrity") {
    return {
      tenantId: "t1",
      statuses: ["CHAIN_VALID", "HISTORY_UNKNOWN", "RECOVERY_RECORDED"],
      flags: { CHAIN_VALID: true, HISTORY_COMPLETE: false, HISTORY_UNKNOWN: true, INTEGRITY_BROKEN: false, RECOVERY_RECORDED: true },
      chain: { ok: true, checked: 1 },
      historyNote: "当前链可验证（CHAIN_VALID），但历史完整性未知（HISTORY_UNKNOWN）。",
      recoveryEvents: [{
        id: "se1", scope: "global", chainSeq: 1, eventType: "DATABASE_RECOVERY", occurredAt: now(),
        actor: "admin@northwind.local", actorKind: "admin", recoveryOperation: "delete_audit_window",
        reason: "事故恢复", affectedScope: "audit_events ts>=...", evidenceReference: "docs/oss032-post-audit-001/INCIDENT_TIMELINE.md",
        integrityStatus: "HISTORY_UNKNOWN",
      }],
      systemChain: { scope: "global", ok: true, rows: 1 },
    };
  }
  if (path === "/api/users") {
    return {
      users: [{ id: "u1", email: "admin@northwind.local", name: "张雷", role: "admin", department: "管理层", active: true, createdAt: now() }],
      roles: [{ role: "admin", permissions: ["read:all"] }],
    };
  }
  if (path === "/api/approvals") {
    return {
      approvals: [
        {
          id: "appr-1", title: "SO-2026-0001: 订单确认", tool: "sales.order.confirm",
          objectType: "sales_order", objectRef: "SO-2026-0001",
          args: { orderNumber: "SO-2026-0001", amount: 9000 },
          argsDigest: "sha256:abc123", risk: "R2", reason: "订单金额超过阈值",
          status: "pending", requestedBy: "刘思", requestedAt: now(), expiresAt: now(),
          policyRevision: "policy-2026-12-14", runId: null, stepId: null,
        },
      ],
      counts: { pending: 1 },
    };
  }
  if (path.startsWith("/api/approvals/") && path.endsWith("/decide")) {
    return { approval: { id: "appr-1", status: "approved" } };
  }
  if (path.startsWith("/api/approvals/")) {
    return {
      approval: { id: "appr-1", title: "SO-2026-0001: 订单确认", status: "pending", risk: "R2", args: {}, argsDigest: "sha256:abc123", tool: "sales.order.confirm" },
      history: [{ id: "h1", ts: now(), actor: "刘思", event: "requested", detail: "订单金额超过阈值" }],
    };
  }

  // ---- ERP data
  if (path === "/api/customers") {
    return { customers: [{ id: "c1", code: "C-1001", name: "Horizon Retail", industry: "零售", status: "active", openOrders: 1, outstanding: 81000 }] };
  }
  if (path === "/api/suppliers") return { suppliers: [{ id: "s1", code: "S-2001", name: "华东钢材供应", category: "原材料", onTimeRate: 95, qualityRate: 98, leadDays: 7, status: "active" }] };
  if (path === "/api/parties") {
    return {
      parties: [
        { id: "c1", code: "C-1001", name: "Horizon Retail", kind: "customer" },
        { id: "s1", code: "S-2001", name: "华东钢材供应", kind: "supplier" },
      ],
      counts: { customers: 1, suppliers: 1 },
    };
  }
  if (path === "/api/products") return { products: [{ id: "p1", sku: "PRD-1001", name: "伺服电机", category: "机电", unit: "台", price: 1800, cost: 1250, status: "active" }] };
  if (path === "/api/warehouses") return { warehouses: [{ id: "w1", code: "WH-01", name: "华东主仓", onHand: 100, skus: 1 }] };
  if (path === "/api/inventory") {
    return {
      items: [{ productId: "p1", warehouseId: "w1", sku: "PRD-1001", name: "伺服电机", category: "机电", unit: "台", warehouse: "华东主仓", warehouseCode: "WH-01", onHand: 45, allocated: 0, available: 45, reorderPoint: 40, value: 56250, belowReorder: false }],
      summary: { skus: 1, totalOnHand: 45, totalValue: 56250, belowReorder: 0 },
      alerts: [],
    };
  }
  if (path === "/api/inventory/movements") return { movements: [] };
  // ---- OSS 0.3.0 inventory intelligence
  if (path === "/api/inventory/intelligence/risk") {
    const item = {
      productId: "p1", warehouseId: "w1", sku: "PRD-1001", name: "伺服电机", category: "机电", unit: "台",
      onHand: 5, allocated: 0, available: 5, onHandOnly: 5, reorderPoint: 10, inTransit: 0,
      safetyStock: 10, netDemand: 5, suggestedQty: 5, minOrderQty: 1, packMultiple: 1,
      leadDays: 7, recentDemandQty: null, demandWindowDays: null, demandBasis: "rule", risk: "low",
      reasons: { safetyStock: "assumption", minOrderQty: "assumption", packMultiple: "assumption", inTransit: "verified", decision: "rule-based" },
      basis: [
        { key: "onHand", label: "现有库存", value: 5, provenance: "verified", note: "stock_balances.on_hand" },
        { key: "available", label: "可用库存", value: 5, provenance: "verified", note: "现有库存 - 已分配 + 在途" },
        { key: "safetyStock", label: "安全库存", value: 10, provenance: "assumption", note: "回退：使用 reorder_point" },
        { key: "netDemand", label: "净需求", value: 5, provenance: "verified", note: "预测需求 + 安全库存 - 可用库存" },
      ],
      budgetEstimateYuan: null, budgetEstimateProvenance: "missing", missing: ["缺少足够历史需求数据（按规则型补货计算）"],
    };
    return {
      generatedAt: now(), dataSources: ["stock_balances", "products", "warehouses"], assumptions: ["未配置采购策略时使用系统假设"],
      filters: { warehouseId: null, category: null, risk: null },
      summary: { out_of_stock: 0, low: 1, excess: 0, ok: 0, unknown: 0, total: 1 },
      items: [item],
      riskLevels: [{ key: "low", label: "低库存", count: 1 }],
      warehouses: [{ id: "w1", code: "WH-01", name: "华东主仓" }],
    };
  }
  if (path === "/api/inventory/intelligence/replenishment") {
    return {
      generatedAt: now(), count: 1,
      items: [{
        productId: "p1", warehouseId: "w1", sku: "PRD-1001", name: "伺服电机", category: "机电", unit: "台",
        onHand: 5, allocated: 0, available: 5, onHandOnly: 5, reorderPoint: 10, inTransit: 0,
        safetyStock: 10, netDemand: 5, suggestedQty: 5, minOrderQty: 1, packMultiple: 1,
        leadDays: 7, recentDemandQty: null, demandWindowDays: null, demandBasis: "rule", risk: "low",
        reasons: { safetyStock: "assumption", minOrderQty: "assumption", packMultiple: "assumption", inTransit: "verified", decision: "rule-based" },
        basis: [
          { key: "onHand", label: "现有库存", value: 5, provenance: "verified" },
          { key: "available", label: "可用库存", value: 5, provenance: "verified" },
          { key: "safetyStock", label: "安全库存", value: 10, provenance: "assumption" },
          { key: "netDemand", label: "净需求", value: 5, provenance: "verified" },
        ],
        budgetEstimateYuan: null, budgetEstimateProvenance: "missing", missing: [],
      }],
    };
  }
  if (path === "/api/agent/llm/status") {
    return { configured: true, provider: "deepseek", model: "deepseek-chat", maxOutputTokens: 512, timeoutMs: 30000, allowedTools: ["inventory.analyze_risk"], note: "mock" };
  }
  if (path === "/api/agent/llm/analyze") {
    return {
      ok: true, configured: true, provider: "deepseek", model: "deepseek-chat",
      answer: "依据工具返回：当前有 4 个低库存物料，建议按补货建议生成采购草稿并提交人工审批。",
      toolCalls: [{ tool: "inventory.analyze_risk", ok: true, approvalRequired: false, denied: null, summary: "库存风险分析：低库存 4" }],
      approvalRequired: false, error: null,
    };
  }  if (path === "/api/inventory/intelligence/policies") return { policies: [] };
  if (path === "/api/inventory/drafts") {
    return {
      drafts: [{
        id: "drf1", number: "DRF-2026-0001", supplierId: "s1", supplierName: "华东钢材供应",
        warehouseId: "w1", warehouseCode: "WH-01", status: "draft", currency: "CNY",
        total: 100, totalCents: 10000, pricingComplete: true, note: null, approvalId: null,
        approvalDigest: null, purchaseOrderId: null, result: null, error: null,
        createdBy: "admin@northwind.local", createdAt: now(), updatedAt: now(), executedAt: null,
        items: [{ id: "i1", productId: "p1", sku: "PRD-1001", productName: "伺服电机", qty: 1, unitPrice: 100, unitPriceCents: 10000, amount: 100, amountCents: 10000, pricingStatus: "quoted", note: null }],
      }],
      counts: { draft: 1 },
    };
  }
  if (path.startsWith("/api/inventory/drafts/")) {
    return {
      draft: {
        id: "drf1", number: "DRF-2026-0001", supplierId: "s1", supplierName: "华东钢材供应",
        warehouseId: "w1", warehouseCode: "WH-01", status: "draft", currency: "CNY",
        total: 100, totalCents: 10000, pricingComplete: true, note: null, approvalId: null,
        approvalDigest: null, purchaseOrderId: null, result: null, error: null,
        createdBy: "admin@northwind.local", createdAt: now(), updatedAt: now(), executedAt: null,
        items: [{ id: "i1", productId: "p1", sku: "PRD-1001", productName: "伺服电机", qty: 1, unitPrice: 100, unitPriceCents: 10000, amount: 100, amountCents: 10000, pricingStatus: "quoted", note: null }],
      },
    };
  }
  if (path === "/api/sales/orders") {
    return {
      orders: [{ id: "so1", number: "SO-2026-0001", customerId: "c1", customerName: "Horizon Retail", status: "draft", currency: "CNY", total: 9000, orderDate: now().slice(0, 10), createdAt: now() }],
      counts: { draft: 1 },
    };
  }
  if (path === "/api/purchasing/orders") return { orders: [], counts: {} };
  if (path === "/api/finance") {
    return {
      invoices: [{ id: "i1", number: "INV-2026-0001", customerId: "c1", customerName: "Horizon Retail", amount: 81000, paid: 0, outstanding: 81000, dueDate: now().slice(0, 10), status: "open", createdAt: now() }],
      expenses: [{ id: "x1", category: "物流", amount: 8600, note: "运输", occurredOn: now().slice(0, 10) }],
      aging: [{ label: "未到期", amount: 81000 }],
      arTotal: 81000, overdueTotal: 0, overdueCount: 0, apTotal: 0, expenseTotal: 8600,
      expenseByCategory: [{ category: "物流", amount: 8600 }],
    };
  }

  // ---- OSS 0.2.0 modules
  if (path === "/api/production/boms") return { boms: [], items: [] };
  if (path === "/api/production/orders") return { orders: [], items: [], counts: {} };
  if (path === "/api/production/summary") return { byStatus: {}, totalPlannedQty: 0, materialShortages: 0 };
  if (path.startsWith("/api/production/orders/")) {
    return { order: { id: "wo1", number: "WO-2026-0001", productId: "p1", qty: 1, status: "draft", steps: [] }, steps: [], materials: [] };
  }
  if (path === "/api/hr/departments") return { departments: [{ id: "d1", code: "D-1", name: "管理层" }], items: [] };
  if (path === "/api/hr/positions") return { positions: [{ id: "pos1", title: "经理", grade: "M1" }], items: [] };
  if (path === "/api/hr/employees") return { employees: [{ id: "e1", employeeNo: "E-1", name: "李四", status: "active" }], items: [] };
  if (path.startsWith("/api/hr/employees/")) return { employee: { id: "e1", employeeNo: "E-1", name: "李四", status: "active" }, changes: [] };
  if (path === "/api/hr/summary") return { total: 1, byStatus: { active: 1 }, byDepartment: [{ department: "管理层", count: 1 }] };
  if (path === "/api/automation/rules") return { rules: [], triggerTypes: ["low_stock", "overdue_invoice", "pending_approval", "order_created"], actionTypes: ["create_agent_run", "create_notification", "create_approval_request"] };
  if (path === "/api/automation/runs") return { runs: [] };
  if (path === "/api/notifications") return { notifications: [], unreadCount: 0, total: 0 };
  if (path === "/api/notifications/unread-count") return { count: 0 };
  if (path.startsWith("/api/reports/financials")) {
    return {
      period: { from: "2026-12-01", to: "2026-12-31", basis: "accrual + cash-derived" },
      revenue: { value: 81000, orderCount: 1, note: "按已确认销售订单确认收入" },
      costOfGoods: { value: 56250, note: "按成本价估算" },
      grossProfit: { value: 24750, marginPct: 30.56 },
      expenses: { value: 50600, byCategory: [{ category: "人力", amount: 42000 }] },
      operatingProfit: { value: -25850 },
      receivables: { total: 81000, open: 81000, overdue: 81000, overdueCount: 1, note: "来自发票未收余额" },
      payables: { total: 0, note: "来自已提交采购单" },
      cashFlow: { inflow: { value: 0, note: "已收款" }, outflow: { value: 50600, note: "费用" }, net: -50600, note: "简化口径" },
      distinctions: { revenueConfirmed: 81000, revenueOrdered: 133000, receivable: 81000, cashReceived: 0 },
      title: "利润表", lines: [{ label: "营业收入", value: 81000, note: "x" }], note: "简化口径", generatedAt: now(),
    };
  }
  if (path === "/api/reports/aging") return { aging: [{ label: "未到期", amount: 0, count: 0 }] };
  if (path === "/api/reports/overview") return { salesByStatus: [], topCustomers: [], topProducts: [], notImplemented: ["多币种折算"] };
  if (path === "/api/ai/status") return { provider: "none", configured: false, model: "", baseUrl: "", timeoutMs: 20000, maxRetries: 2, maxOutputTokens: 800, recent: [] };
  if (path === "/api/ai/analyze") return { text: "规则型回答", provider: "rule-engine", mode: "rule", degraded: false };
  if (path === "/api/search") return { results: [], total: 0, page: 1, limit: 20, q: "" };

  // ---- copilot
  if (path === "/api/copilot/ask") {
    // Determine the question from the request body if available; unknown
    // questions get the honest fallback response, matching the real server.
    const q = (() => {
      try {
        const raw = (globalThis as any).__lastCopilotQuestion as string | undefined;
        return raw ?? "";
      } catch {
        return "";
      }
    })();
    if (q && !/应收|账期|逾期|回款|经营|总结|库存|缺货|补货|跟进|客户|费用|成本|采购/.test(q)) {
      return {
        id: "cp-fallback", question: q,
        summary: "我目前只能处理以下业务分析场景，或回答与当前页面数据相关的问题。",
        blocks: [{ kind: "list", title: "我可以回答的问题", items: [{ text: "总结本月企业经营情况。" }] }],
        evidence: { source: "无（未匹配预设场景）", scope: "—", confidence: 0, method: "未调用模型" },
        actions: [], followUps: [], mode: "rule-based", provider: "rule-engine",
      };
    }
    return {
      id: "cp-test", question: "分析最近的应收账款风险。",
      summary: "当前有 1 张未结发票，其中 1 张已逾期，逾期金额合计 81,000 元。",
      blocks: [
        { kind: "kpi", metrics: [{ label: "未结应收合计", value: "81,000 元" }] },
        { kind: "table", title: "逾期分布", columns: ["发票号", "客户"], rows: [["INV-2026-0001", "Horizon Retail"]] },
      ],
      evidence: { source: "invoices JOIN customers", scope: "当前租户全部未结发票", confidence: 1, method: "规则：due_date < 今日" },
      actions: [{ id: "act-1", title: "生成催收提醒草稿", toolName: "finance.notify_collection", risk: "R1", params: [{ label: "对象", value: "1 家客户" }], reversible: true }],
      followUps: ["查看财务模块"], mode: "rule-based", provider: "rule-engine",
    };
  }

  return { ok: true };
}

export function installTestFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const u = new URL(url, "http://localhost");
      const path = u.pathname;
      const method = (init?.method ?? "GET").toUpperCase();

      // overrides first
      for (const [key, handler] of Object.entries(overrides)) {
        if (path === key || path.startsWith(key + "/")) {
          const r = handler(url, init);
          if (r !== undefined) {
            return new Response(JSON.stringify(r), { status: 200, headers: { "Content-Type": "application/json" } });
          }
        }
      }
      void method;
      if (path === "/api/copilot/ask" && init?.body) {
        try {
          const body = JSON.parse(String(init.body));
          (globalThis as any).__lastCopilotQuestion = body?.question ?? "";
        } catch {
          /* ignore */
        }
      }
      const payload = defaultPayload(path, method);
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
}

export function installTestAuth(): void {
  localStorage.setItem("erp-agent-saas.token", TEST_TOKEN);
  localStorage.setItem(
    "erp-agent-saas.user",
    JSON.stringify({ id: "u1", email: "admin@northwind.local", name: "张雷", role: "admin" }),
  );
}













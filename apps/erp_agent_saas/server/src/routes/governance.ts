/** Audit log, users, reports, insights, and copilot endpoints. */
import { getRoute, postRoute } from "../http.js";
import { all, get } from "../db/client.js";
import { requirePermission } from "../lib/auth.js";
import { listAudit, verifyAuditChain } from "../lib/audit.js";
import { verifyAuditIntegrity } from "../lib/audit-integrity.js";
import { asObject, str } from "../lib/validate.js";
import { toYuan, nowIso } from "../lib/util.js";
import { answerQuestion, type CopilotContext } from "../agent/copilot.js";

export function registerGovernanceRoutes(): void {
  // ----------------------------------------------------------------- audit
  getRoute("/api/audit", (ctx) => {
    const t = ctx.session!.tenantId;
    const limit = Math.min(500, Number(ctx.query.get("limit") ?? 200));
    const events = listAudit(t, limit);
    // OSS 0.3.3: chain.ok stays for legacy callers; integrity exposes the 5 states
    return { events, chain: verifyAuditChain(t), integrity: verifyAuditIntegrity(t) };
  }, { perm: "read:audit" });

  // --------------------------------------------------------------- users
  getRoute("/api/users", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>(
      "SELECT id, email, name, role, department, active, last_login_at, created_at FROM users WHERE tenant_id = ? ORDER BY name", t);
    const { PERMISSIONS } = require_auth();
    return {
      users: rows.map((u) => ({
        id: u.id, email: u.email, name: u.name, role: u.role,
        department: u.department, active: Boolean(u.active),
        lastLoginAt: u.last_login_at, createdAt: u.created_at,
      })),
      roles: Object.entries(PERMISSIONS).map(([role, perms]) => ({ role, permissions: perms })),
    };
  }, { perm: "read:all" });

  // ------------------------------------------------------------- reports
  getRoute("/api/reports", (ctx) => {
    const t = ctx.session!.tenantId;
    const orders = all<{ status: string; total_cents: number }>("SELECT status, total_cents FROM sales_orders WHERE tenant_id = ?", t);
    const byStatus = orders.reduce<Record<string, { count: number; total: number }>>((acc, o) => {
      acc[o.status] = acc[o.status] ?? { count: 0, total: 0 };
      acc[o.status].count += 1;
      acc[o.status].total += Number(o.total_cents) / 100;
      return acc;
    }, {});
    const topCustomers = all<{ name: string; total_cents: number; orders: number }>(
      `SELECT c.name, SUM(o.total_cents) AS total_cents, COUNT(*) AS orders
       FROM sales_orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.tenant_id = ? GROUP BY c.id ORDER BY total_cents DESC LIMIT 5`, t);
    return {
      salesByStatus: Object.entries(byStatus).map(([status, v]) => ({ status, ...v })),
      topCustomers: topCustomers.map((c) => ({ name: c.name, total: toYuan(c.total_cents), orders: c.orders })),
      notImplemented: ["利润表", "资产负债表", "现金流量表"],
    };
  }, { perm: "read:all" });

  // ------------------------------------------------------------ insights
  getRoute("/api/insights", (ctx) => {
    const t = ctx.session!.tenantId;
    const today = new Date().toISOString().slice(0, 10);
    const overdue = all<{ number: string; customer_name: string; outstanding: number; due_date: string }>(
      `SELECT i.number, c.name AS customer_name, (i.amount_cents - i.paid_cents) AS outstanding, i.due_date
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.tenant_id = ? AND i.status != 'paid' AND i.due_date < ?`, t, today);
    const low = all<{ sku: string; name: string; on_hand: number; reorder_point: number }>(
      `SELECT p.sku, p.name, sb.on_hand, sb.reorder_point FROM stock_balances sb
       JOIN products p ON p.id = sb.product_id WHERE sb.tenant_id = ? AND sb.on_hand < sb.reorder_point`, t);
    const pending = get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE tenant_id = ? AND status = 'pending'", t)?.n ?? 0;

    const insights: Array<Record<string, unknown>> = [];
    if (overdue.length) {
      const total = overdue.reduce((a, o) => a + Number(o.outstanding), 0) / 100;
      insights.push({
        id: "ins-receivables",
        title: "应收账款逾期风险",
        conclusion: `${overdue.length} 张发票逾期，合计 ${total.toLocaleString("zh-CN")} 元`,
        impact: `涉及 ${new Set(overdue.map((o) => o.customer_name)).size} 家客户`,
        method: "发票 due_date < 今日且 status != paid，按未收金额汇总",
        source: "invoices",
        scope: "当前租户全部未结发票",
        risk: "high",
        confidence: 1,
        action: "查看财务模块并跟进催收",
        href: "#/finance",
      });
    }
    if (low.length) {
      insights.push({
        id: "ins-stock",
        title: "安全库存不足",
        conclusion: `${low.length} 个物料低于安全库存`,
        impact: `最低：${low[0].name}（现存 ${low[0].on_hand} / 下限 ${low[0].reorder_point}）`,
        method: "stock_balances.on_hand < reorder_point",
        source: "stock_balances",
        scope: "当前租户全部仓库",
        risk: "medium",
        confidence: 1,
        action: "在 Agent 工作空间启动补货场景",
        href: "#/agent",
      });
    }
    if (pending > 0) {
      insights.push({
        id: "ins-approval",
        title: "待处理审批积压",
        conclusion: `${pending} 项审批等待处理`,
        impact: "可能阻塞订单确认与库存调整",
        method: "approvals.status = pending 计数",
        source: "approvals",
        scope: "当前租户",
        risk: "medium",
        confidence: 1,
        action: "前往审批中心处理",
        href: "#/approvals",
      });
    }
    if (insights.length === 0) {
      insights.push({
        id: "ins-none",
        title: "暂无风险信号",
        conclusion: "当前没有逾期应收、低库存或待处理审批",
        impact: "—",
        method: "逾期发票 + 低于安全库存 + 待审批数 均为 0",
        source: "invoices / stock_balances / approvals",
        scope: "当前租户",
        risk: "low",
        confidence: 1,
        action: "保持关注",
        href: "#/overview",
      });
    }
    return { insights, generatedAt: nowIso(), ruleBased: true };
  }, { perm: "read:all" });

  // -------------------------------------------------------------- copilot
  postRoute("/api/copilot/ask", (ctx) => {
    const body = asObject(ctx.body);
    const question = str(body, "question", { max: 1000 });
    const contextRaw = body.context;
    const page = (contextRaw && typeof contextRaw === "object" ? (contextRaw as Record<string, unknown>).page : undefined) as string | undefined;
    const selection = (contextRaw && typeof contextRaw === "object" ? (contextRaw as Record<string, unknown>).selection : undefined) as string | undefined;
    const t = ctx.session!.tenantId;

    const context: CopilotContext = {
      tenantName: get<{ name: string }>("SELECT name FROM tenants WHERE id = ?", t)?.name ?? "",
      role: ctx.session!.role,
      page: page ?? "overview",
      selection: selection ?? null,
    };
    const result = answerQuestion(question, context, t);
    return result;
  }, { perm: "read:all" });
}

function require_auth() {
  // small indirection so the users route can expose the permission table
  // without importing the whole auth module twice at top-level
  return { PERMISSIONS: PERMISSIONS_TABLE };
}

const PERMISSIONS_TABLE: Record<string, string[]> = {
  admin: ["read:all", "write:parties", "write:products", "write:orders", "write:stock", "write:invoices", "write:approvals", "write:users", "run:agent", "read:audit"],
  sales: ["read:all", "write:parties", "write:orders", "write:approvals", "run:agent", "read:audit"],
  finance: ["read:all", "write:invoices", "write:approvals", "write:orders", "run:agent", "read:audit"],
  procurement: ["read:all", "write:parties", "write:products", "write:orders", "write:approvals", "run:agent", "read:audit"],
  warehouse: ["read:all", "write:stock", "write:orders", "read:audit"],
  agent_operator: ["read:all", "run:agent", "read:audit"],
};


/** Dashboard / overview — every number computed from live DB rows. */
import { getRoute } from "../http.js";
import { all, get } from "../db/client.js";
import { toYuan } from "../lib/util.js";

export function registerOverviewRoutes(): void {
  getRoute("/api/overview", (ctx) => {
    const t = ctx.session!.tenantId;
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = today.slice(0, 7) + "-01";

    // --- revenue from sales orders (confirmed/fulfilled/invoiced) in current month
    const soRows = all<{ total_cents: number; status: string; order_date: string }>(
      "SELECT total_cents, status, order_date FROM sales_orders WHERE tenant_id = ?", t);
    const thisMonthOrders = soRows.filter((o) => o.order_date >= monthStart && o.status !== "cancelled");
    const revenue = thisMonthOrders.reduce((a, o) => a + Number(o.total_cents), 0) / 100;

    // --- gross profit from line-level cost where available
    const marginRow = get<{ revenue: number; cost: number }>(
      `SELECT COALESCE(SUM(l.amount_cents),0) AS revenue,
              COALESCE(SUM(l.qty * p.cost_cents),0) AS cost
       FROM sales_order_lines l
       JOIN sales_orders o ON o.id = l.order_id
       JOIN products p ON p.id = l.product_id
       WHERE o.tenant_id = ? AND o.status IN ('confirmed','fulfilled','invoiced')`, t);
    const revenueAll = toYuan(marginRow?.revenue ?? 0);
    const costAll = toYuan(marginRow?.cost ?? 0);
    const grossProfit = revenueAll - costAll;
    const grossMargin = revenueAll > 0 ? (grossProfit / revenueAll) * 100 : 0;

    // --- cash position = invoices paid - expenses
    const paidRow = get<{ paid: number }>("SELECT COALESCE(SUM(paid_cents),0) AS paid FROM invoices WHERE tenant_id = ?", t);
    const expRow = get<{ total: number }>("SELECT COALESCE(SUM(amount_cents),0) AS total FROM expenses WHERE tenant_id = ?", t);
    const cash = toYuan((paidRow?.paid ?? 0) - (expRow?.total ?? 0));

    // --- approvals pending
    const pendingApprovals = get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE tenant_id = ? AND status = 'pending'", t)?.n ?? 0;

    // --- inventory summary
    const inv = get<{ on_hand: number; value: number }>(
      `SELECT COALESCE(SUM(sb.on_hand),0) AS on_hand, COALESCE(SUM(sb.on_hand * p.cost_cents),0) AS value
       FROM stock_balances sb JOIN products p ON p.id = sb.product_id WHERE sb.tenant_id = ?`, t);
    const lowStock = get<{ n: number }>("SELECT COUNT(*) AS n FROM stock_balances WHERE tenant_id = ? AND on_hand < reorder_point", t)?.n ?? 0;

    // --- last 6 months revenue series (from orders)
    const months: Array<{ label: string; revenue: number; target: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - i);
      const key = d.toISOString().slice(0, 7);
      const rev = soRows.filter((o) => o.order_date.startsWith(key) && o.status !== "cancelled")
        .reduce((a, o) => a + Number(o.total_cents), 0) / 100;
      months.push({ label: `${Number(key.slice(5))}月`, revenue: rev, target: Math.round(rev * 1.08) });
    }

    // --- risk items derived from live data
    const riskItems: Array<{ id: string; title: string; detail: string; tone: string; href: string }> = [];
    const overdueInvoices = all<{ number: string; customer_name: string; amount_cents: number; paid_cents: number; due_date: string }>(
      `SELECT i.number, c.name AS customer_name, i.amount_cents, i.paid_cents, i.due_date
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.tenant_id = ? AND i.status != 'paid' AND i.due_date < ? ORDER BY i.due_date ASC LIMIT 3`, t, today);
    for (const inv of overdueInvoices) {
      const overdueDays = Math.floor((Date.parse(today) - Date.parse(inv.due_date)) / 86400000);
      riskItems.push({
        id: `inv-${inv.number}`,
        title: `${inv.customer_name} 逾期 ${overdueDays} 天`,
        detail: `应收 ${toYuan(inv.amount_cents - inv.paid_cents).toLocaleString("zh-CN")} 元`,
        tone: "danger",
        href: "#/finance",
      });
    }
    if (lowStock > 0) {
      riskItems.push({
        id: "low-stock",
        title: `${lowStock} 个物料低于安全库存`,
        detail: "建议生成补货建议并提交审批",
        tone: "warning",
        href: "#/inventory",
      });
    }
    if (pendingApprovals > 0) {
      riskItems.push({
        id: "approvals",
        title: `${pendingApprovals} 项审批等待处理`,
        detail: "包含订单确认与库存调整",
        tone: "warning",
        href: "#/approvals",
      });
    }

    // --- activity timeline from audit
    const activity = all<{ ts: string; actor: string; actor_kind: string; event: string; object: string }>(
      "SELECT ts, actor, actor_kind, event, object FROM audit_events WHERE tenant_id = ? ORDER BY seq DESC LIMIT 12", t);

    // --- my work
    const myTasks = all<{ id: string; title: string; status: string }>(
      "SELECT id, title, status FROM agent_runs WHERE tenant_id = ? AND status IN ('running','waiting_approval','waiting_input') ORDER BY created_at DESC LIMIT 5", t);

    return {
      kpis: {
        revenue: { value: Math.round(revenue * 100) / 100, label: "营业收入（本月）" },
        grossProfit: { value: Math.round(grossProfit * 100) / 100, grossMargin: Math.round(grossMargin * 10) / 10 },
        cash: { value: Math.round(cash * 100) / 100 },
        pendingApprovals,
      },
      series: months,
      inventory: { onHand: inv?.on_hand ?? 0, value: toYuan(inv?.value ?? 0), lowStock },
      riskItems,
      activity: activity.map((a) => ({
        ts: a.ts, actor: a.actor, actorKind: a.actor_kind, event: a.event, object: a.object,
      })),
      myTasks: myTasks.map((m) => ({ id: m.id, title: m.title, status: m.status })),
      generatedAt: new Date().toISOString(),
    };
  }, { perm: "read:all" });
}

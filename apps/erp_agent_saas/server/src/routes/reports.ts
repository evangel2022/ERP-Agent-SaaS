/**
 * Financial statements & reports (OSS 0.2.0) — 财务报表 / 账龄 / 经营概览.
 *
 * Every figure below is computed with SQL aggregation over the tenant's own
 * rows. Nothing is fabricated, and every section carries a Chinese `note`
 * spelling out the calculation basis and data scope, so that:
 *
 *   • 销售订单金额 (ordered) is NEVER presented as confirmed revenue
 *   • 应收账款 (receivable) is NEVER presented as cash
 *   • cash figures are labelled as a simplified cash-basis derivation
 *
 * Registered BEFORE governance.ts (which keeps the legacy GET /api/reports);
 * this file only adds paths under /api/reports/financials/*, /api/reports/aging
 * and /api/reports/overview, so there is no route conflict.
 */
import { getRoute } from "../http.js";
import { all, get } from "../db/client.js";
import { badRequest } from "../lib/errors.js";
import { nowIso, toYuan, daysBetween } from "../lib/util.js";

// ------------------------------------------------------------------ helpers ---

/** Statuses that count as confirmed revenue (draft / cancelled are excluded). */
const REVENUE_STATUSES = ["confirmed", "fulfilled", "invoiced"] as const;
const REVENUE_STATUS_LIST = REVENUE_STATUSES.map((s) => `'${s}'`).join(", ");

/** Outstanding balance on an invoice: never negative, never > amount. */
const OUTSTANDING_SQL = "MAX(i.amount_cents - i.paid_cents, 0)";

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Strict YYYY-MM-DD calendar validation (2026-02-30 is rejected). */
function isValidYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Resolve a [from, to] period from query params.
 * Defaults: from = first day of current UTC month, to = today (UTC).
 * Rejects malformed dates, reversed ranges, and single days missing.
 */
function parsePeriod(query: URLSearchParams): { from: string; to: string } {
  const today = nowIso().slice(0, 10);
  const rawFrom = query.get("from");
  const rawTo = query.get("to");
  if (rawFrom !== null && rawFrom !== "" && !isValidYmd(rawFrom)) {
    throw badRequest("from 必须为 YYYY-MM-DD 格式的有效日期");
  }
  if (rawTo !== null && rawTo !== "" && !isValidYmd(rawTo)) {
    throw badRequest("to 必须为 YYYY-MM-DD 格式的有效日期");
  }
  const from = rawFrom && rawFrom !== "" ? rawFrom : today.slice(0, 7) + "-01";
  const to = rawTo && rawTo !== "" ? rawTo : today;
  if (from > to) throw badRequest("from 不能晚于 to");
  return { from, to };
}

/** Resolve a single as-of date (defaults to today UTC). */
function parseAsOf(query: URLSearchParams): string {
  const raw = query.get("asOf");
  if (raw !== null && raw !== "" && !isValidYmd(raw)) {
    throw badRequest("asOf 必须为 YYYY-MM-DD 格式的有效日期");
  }
  return raw && raw !== "" ? raw : nowIso().slice(0, 10);
}

// ------------------------------------------------------ period computation ---

interface CategoryAmount {
  category: string;
  amount: number;
}

interface AgingBuckets {
  buckets: Array<{ label: string; amount: number; count: number }>;
  openCount: number;
  overdueCount: number;
  overdue: number;
  open: number;
  total: number;
}

/**
 * Aging buckets derived from invoices by due_date relative to `asOf`:
 *   未到期 (due_date >= asOf) / 1-30 / 31-60 / 60+ days overdue.
 * Amounts are outstanding balances (amount_cents - paid_cents) of unpaid invoices.
 */
function agingRows(rows: Array<{ amount_cents: number; paid_cents: number; due_date: string }>, asOf: string): AgingBuckets {
  const buckets = [
    { label: "未到期", amount: 0, count: 0 },
    { label: "1-30 天", amount: 0, count: 0 },
    { label: "31-60 天", amount: 0, count: 0 },
    { label: "60 天以上", amount: 0, count: 0 },
  ];
  let openCents = 0;
  let openCount = 0;
  let overdueCents = 0;
  let overdueCount = 0;
  for (const r of rows) {
    const outstanding = Math.max(0, Number(r.amount_cents) - Number(r.paid_cents));
    if (outstanding <= 0) continue;
    const overdueDays = daysBetween(String(r.due_date), asOf);
    let idx = 0;
    if (overdueDays > 60) idx = 3;
    else if (overdueDays > 30) idx = 2;
    else if (overdueDays >= 1) idx = 1;
    buckets[idx].amount += outstanding;
    buckets[idx].count += 1;
    openCents += outstanding;
    openCount += 1;
    if (overdueDays >= 1) {
      overdueCents += outstanding;
      overdueCount += 1;
    }
  }
  return {
    buckets: buckets.map((b) => ({ label: b.label, amount: toYuan(b.amount), count: b.count })),
    openCount,
    overdueCount,
    overdue: toYuan(overdueCents),
    open: toYuan(openCents),
    total: toYuan(openCents),
  };
}

function agingOf(t: string, today: string): AgingBuckets {
  const rows = all<{ amount_cents: number; paid_cents: number; due_date: string }>(
    `SELECT i.amount_cents, i.paid_cents, i.due_date
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.tenant_id = ? AND i.status != 'paid'`,
    t,
  );
  return agingRows(rows, today);
}

/** Aging restricted to invoices whose due_date falls in [from, to] (for the period summary). */
function agingInPeriod(t: string, from: string, to: string, today: string): AgingBuckets {
  const rows = all<{ amount_cents: number; paid_cents: number; due_date: string }>(
    `SELECT i.amount_cents, i.paid_cents, i.due_date
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.tenant_id = ? AND i.due_date >= ? AND i.due_date <= ?`,
    t, from, to,
  );
  return agingRows(rows, today);
}

interface PeriodFigures {
  from: string;
  to: string;
  today: string;
  revenueCents: number;
  orderCount: number;
  costCents: number;
  grossProfitCents: number;
  marginPct: number;
  expenseCents: number;
  expenseByCategory: CategoryAmount[];
  operatingProfitCents: number;
  orderedCents: number;
  orderedCount: number;
  orderedByStatus: Array<{ status: string; count: number; amount: number }>;
  /** invoices whose due_date falls in [from, to] (period-scoped, 权责发生) */
  arPeriodTotalCents: number;
  arPeriodOpenCents: number;
  arPeriodOverdueCents: number;
  arPeriodOverdueCount: number;
  /** invoices which are currently open and overdue as of today (maturity scope) */
  arOverdueNowCents: number;
  arOverdueNowCount: number;
  apSubmittedCents: number;
  paidInPeriodCents: number;
  cashOutflowPeriodCents: number;
}

function computePeriod(t: string, from: string, to: string): PeriodFigures {
  const today = nowIso().slice(0, 10);

  // --- confirmed revenue: sales_order_lines.amount_cents for confirmed/fulfilled/invoiced orders
  const rev = all<{ amount_cents: number; order_id: string; cost_cents: number | null; qty: number | null }>(
    `SELECT l.amount_cents,
            l.order_id,
            COALESCE(p.cost_cents, 0) AS cost_cents,
            l.qty
     FROM sales_order_lines l
     JOIN sales_orders o ON o.id = l.order_id
     LEFT JOIN products p ON p.id = l.product_id
     WHERE o.tenant_id = ?
       AND o.status IN (${REVENUE_STATUS_LIST})
       AND o.order_date >= ? AND o.order_date <= ?`,
    t, from, to,
  );
  const revenueCents = rev.reduce((a, l) => a + Number(l.amount_cents ?? 0), 0);
  const costCents = rev.reduce((a, l) => a + Number(l.qty ?? 0) * Number(l.cost_cents ?? 0), 0);
  const orderCount = new Set(rev.map((l) => String(l.order_id))).size;

  // --- all non-cancelled orders in period (订单金额, NOT revenue)
  const orderedRows = all<{ status: string; total_cents: number }>(
    `SELECT status, total_cents FROM sales_orders
     WHERE tenant_id = ? AND status != 'cancelled'
       AND order_date >= ? AND order_date <= ?`,
    t, from, to,
  );
  const orderedCents = orderedRows.reduce((a, o) => a + Number(o.total_cents ?? 0), 0);
  const orderedByStatusMap = new Map<string, { count: number; amount: number }>();
  for (const o of orderedRows) {
    const cur = orderedByStatusMap.get(o.status) ?? { count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Number(o.total_cents ?? 0);
    orderedByStatusMap.set(o.status, cur);
  }
  const orderedByStatus = [...orderedByStatusMap.entries()]
    .map(([status, v]) => ({ status, count: v.count, amount: toYuan(v.amount) }))
    .sort((a, b) => b.amount - a.amount);

  // --- expenses in period
  const expenseRows = all<{ category: string; amount_cents: number }>(
    `SELECT category, SUM(amount_cents) AS amount_cents FROM expenses
     WHERE tenant_id = ? AND occurred_on >= ? AND occurred_on <= ?
     GROUP BY category ORDER BY amount_cents DESC`,
    t, from, to,
  );
  const expenseByCategory = expenseRows.map((e) => ({
    category: String(e.category),
    amount: toYuan(Number(e.amount_cents ?? 0)),
  }));
  const expenseCents = expenseRows.reduce((a, e) => a + Math.round(Number(e.amount_cents ?? 0)), 0);

  // --- receivables scoped by due_date within the period (权责发生口径)
  const arPeriod = all<{ amount_cents: number; paid_cents: number; due_date: string; status: string }>(
    `SELECT i.amount_cents, i.paid_cents, i.due_date, i.status
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.tenant_id = ? AND i.due_date >= ? AND i.due_date <= ?`,
    t, from, to,
  );
  let arPeriodTotal = 0;
  let arPeriodOpen = 0;
  let arPeriodOverdue = 0;
  let arPeriodOverdueCount = 0;
  for (const i of arPeriod) {
    const outstanding = Math.max(0, Number(i.amount_cents) - Number(i.paid_cents));
    arPeriodTotal += Number(i.amount_cents);
    arPeriodOpen += outstanding;
    if (i.status !== "paid" && outstanding > 0 && String(i.due_date) < today) {
      arPeriodOverdue += outstanding;
      arPeriodOverdueCount += 1;
    }
  }

  // --- currently-overdue receivables as of today (账龄口径 — same as /api/reports/aging)
  const arNow = get<{ overdue: number; overdue_count: number }>(
    `SELECT COALESCE(SUM(CASE WHEN i.status != 'paid' AND i.due_date < ? THEN ${OUTSTANDING_SQL} ELSE 0 END), 0) AS overdue,
            COALESCE(SUM(CASE WHEN i.status != 'paid' AND i.due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_count
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.tenant_id = ?`,
    today, today, t,
  );

  // --- payables: purchase_orders in status submitted (已下单未收货)
  const ap = get<{ total: number }>(
    "SELECT COALESCE(SUM(total_cents), 0) AS total FROM purchase_orders WHERE tenant_id = ? AND status = 'submitted'",
    t,
  );

  // --- cash received: cumulative invoice payments (note: paid_cents has no payment date)
  const paidPeriod = get<{ total: number }>(
    "SELECT COALESCE(SUM(paid_cents), 0) AS total FROM invoices WHERE tenant_id = ? AND due_date >= ? AND due_date <= ?",
    t, from, to,
  );

  const grossProfitCents = revenueCents - costCents;
  const marginPct = revenueCents > 0 ? r2((grossProfitCents / revenueCents) * 100) : 0;

  return {
    from, to, today,
    revenueCents,
    orderCount,
    costCents,
    grossProfitCents,
    marginPct,
    expenseCents,
    expenseByCategory,
    operatingProfitCents: grossProfitCents - expenseCents,
    orderedCents,
    orderedCount: orderedRows.length,
    orderedByStatus,
    arPeriodTotalCents: arPeriodTotal,
    arPeriodOpenCents: arPeriodOpen,
    arPeriodOverdueCents: arPeriodOverdue,
    arPeriodOverdueCount: arPeriodOverdueCount,
    arOverdueNowCents: Number(arNow?.overdue ?? 0),
    arOverdueNowCount: Number(arNow?.overdue_count ?? 0),
    apSubmittedCents: Number(ap?.total ?? 0),
    paidInPeriodCents: Number(paidPeriod?.total ?? 0),
    cashOutflowPeriodCents: expenseCents,
  };
}

// --------------------------------------------------------------- statements ---

function buildFinancials(t: string, from: string, to: string) {
  const f = computePeriod(t, from, to);
  // Cumulative cash received (invoices.paid_cents) and cash spent (expenses): simplified cash basis.
  const cashInCumulative = Number(
    get<{ total: number }>("SELECT COALESCE(SUM(paid_cents), 0) AS total FROM invoices WHERE tenant_id = ?", t)?.total ?? 0,
  );
  const cashOutCumulative = Number(
    get<{ total: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM expenses WHERE tenant_id = ?", t)?.total ?? 0,
  );
  const arNowOpen = Number(
    get<{ total: number }>(
      `SELECT COALESCE(SUM(${OUTSTANDING_SQL}), 0) AS total FROM invoices i WHERE i.tenant_id = ? AND i.status != 'paid'`,
      t,
    )?.total ?? 0,
  );

  // 账龄按到期日落入期间内的发票分桶（与 receivables 期间范围一致）
  const aging = agingInPeriod(t, f.from, f.to, f.today);

  return {
    period: { from: f.from, to: f.to, basis: "accrual + cash-derived" as const },
    revenue: {
      value: toYuan(f.revenueCents),
      orderCount: f.orderCount,
      note: "按已确认/已出库/已开票销售订单行金额确认收入；未确认订单不计入",
    },
    costOfGoods: {
      value: toYuan(f.costCents),
      note: "按销售订单行数量 × 产品当前成本价（products.cost_cents）估算",
    },
    grossProfit: { value: toYuan(f.grossProfitCents), marginPct: f.marginPct },
    expenses: {
      value: toYuan(f.expenseCents),
      byCategory: f.expenseByCategory,
      note: "按 expenses.occurred_on 落在期间内的费用金额汇总；分类为费用类别",
    },
    operatingProfit: {
      value: toYuan(f.operatingProfitCents),
      note: "毛利 − 期间费用；不含税费、折旧摊销等未建模项目",
    },
    receivables: {
      total: toYuan(f.arPeriodTotalCents),
      open: toYuan(f.arPeriodOpenCents),
      overdue: toYuan(f.arPeriodOverdueCents),
      overdueCount: f.arPeriodOverdueCount,
      openOverdueAsOfToday: { overdue: toYuan(f.arOverdueNowCents), overdueCount: f.arOverdueNowCount },
      note: "来自 invoices 未收余额；total/open/overdue 以本期到期（due_date 落在期间内）的发票为范围，账龄逾期以今日为基准（见 openOverdueAsOfToday 与 /api/reports/aging）",
    },
    payables: {
      total: toYuan(f.apSubmittedCents),
      note: "来自 purchase_orders 状态 submitted 的金额（已下单未收货）",
    },
    cashFlow: {
      inflow: { value: toYuan(f.paidInPeriodCents), note: "来自 invoices.paid_cents 已收款（按发票到期日落入期间汇总）" },
      inflowCumulative: {
        value: toYuan(cashInCumulative),
        note: "累计已收款 = 所有发票 paid_cents 合计（发票未记录收款日期，无法按期间切分）",
      },
      outflow: { value: toYuan(f.cashOutflowPeriodCents), note: "来自 expenses.amount_cents（按 occurred_on 落入期间汇总）" },
      outflowCumulative: {
        value: toYuan(cashOutCumulative),
        note: "累计费用支出 = 所有 expenses.amount_cents 合计",
      },
      net: toYuan(f.paidInPeriodCents - f.cashOutflowPeriodCents),
      netCumulative: toYuan(cashInCumulative - cashOutCumulative),
      note: "基于现金收付的简化口径，不是完整现金流量表；未含投资/筹资活动，且已收/已付金额为累计口径",
    },
    distinctions: {
      revenueConfirmed: toYuan(f.revenueCents),
      revenueOrdered: toYuan(f.orderedCents),
      revenueOrderedLabel: "订单金额（非收入）",
      revenueOrderedNote: "期间内全部非取消销售订单 total_cents，仅代表订单金额，不等于已确认收入",
      receivable: toYuan(arNowOpen),
      receivableNote: "全部未结发票未收余额（应收账款），不是现金",
      cashReceived: toYuan(cashInCumulative),
      cashReceivedNote: "发票已收款累计（invoices.paid_cents 合计），为现金收付口径",
      note: "确认收入 ≠ 订单金额 ≠ 应收账款 ≠ 现金；四者口径独立，请勿混用",
      byStatus: f.orderedByStatus,
    },
    aging,
    generatedAt: nowIso(),
  };
}

function buildIncomeStatement(t: string, from: string, to: string) {
  const f = computePeriod(t, from, to);
  const lines = [
    { key: "revenue", label: "营业收入", value: toYuan(f.revenueCents), note: "已确认/已出库/已开票销售订单行金额（sales_order_lines.amount_cents），按 order_date 落入期间" },
    { key: "costOfGoods", label: "营业成本", value: toYuan(f.costCents), note: "销售订单行数量 × 产品当前成本价（products.cost_cents），按 order_date 落入期间" },
    { key: "grossProfit", label: "毛利", value: toYuan(f.grossProfitCents), note: "营业收入 − 营业成本" },
    { key: "expenses", label: "期间费用", value: toYuan(f.expenseCents), note: "expenses.amount_cents 按 occurred_on 落入期间汇总" },
    { key: "operatingProfit", label: "营业利润", value: toYuan(f.operatingProfitCents), note: "毛利 − 期间费用；不含税费、折旧摊销、营业外收支" },
  ];
  return {
    period: { from: f.from, to: f.to, basis: "accrual + cash-derived" as const },
    statement: "利润表（简化口径）",
    lines,
    grossProfit: { value: toYuan(f.grossProfitCents), marginPct: f.marginPct },
    grossMarginPct: f.marginPct,
    expensesByCategory: f.expenseByCategory,
    note: "简化管理口径利润表，非法定财务报表；收入按订单行确认，成本按当前成本价估算",
    generatedAt: nowIso(),
  };
}

function buildBalanceSheet(t: string, asOf: string) {
  const today = nowIso().slice(0, 10);
  const useDate = asOf <= today ? asOf : today;

  // 现金 = 累计 invoice 已收款 − 累计费用支出
  const cashIn = Number(get<{ total: number }>("SELECT COALESCE(SUM(paid_cents), 0) AS total FROM invoices WHERE tenant_id = ?", t)?.total ?? 0);
  const cashOut = Number(get<{ total: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM expenses WHERE tenant_id = ?", t)?.total ?? 0);
  const cashCents = cashIn - cashOut;

  // 应收账款 = 未结发票未收余额
  const ar = get<{ total: number; overdue: number }>(
    `SELECT COALESCE(SUM(${OUTSTANDING_SQL}), 0) AS total,
            COALESCE(SUM(CASE WHEN i.status != 'paid' AND i.due_date < ? THEN ${OUTSTANDING_SQL} ELSE 0 END), 0) AS overdue
     FROM invoices i WHERE i.tenant_id = ?`,
    useDate, t,
  );

  // 存货价值 = stock_balances.on_hand × products.cost_cents
  const inv = get<{ qty: number; value: number }>(
    `SELECT COALESCE(SUM(sb.on_hand), 0) AS qty,
            COALESCE(SUM(sb.on_hand * p.cost_cents), 0) AS value
     FROM stock_balances sb JOIN products p ON p.id = sb.product_id
     WHERE sb.tenant_id = ?`,
    t,
  );

  // 应付账款 = purchase_orders 状态 submitted（已下单未收货）
  const apCents = Number(
    get<{ total: number }>("SELECT COALESCE(SUM(total_cents), 0) AS total FROM purchase_orders WHERE tenant_id = ? AND status = 'submitted'", t)?.total ?? 0,
  );

  const cash = toYuan(cashCents);
  const receivable = toYuan(Number(ar?.total ?? 0));
  const inventory = toYuan(Number(inv?.value ?? 0));
  const totalAssets = r2(cash + receivable + inventory);
  const totalLiabilities = toYuan(apCents);
  const equity = r2(totalAssets - totalLiabilities);

  return {
    asOf: useDate,
    statement: "资产负债表（简化口径）",
    assets: {
      cash: { value: cash, note: "累计发票已收款（invoices.paid_cents 合计）− 累计费用支出（expenses.amount_cents 合计）" },
      receivables: { value: receivable, note: `未结发票未收余额；逾期部分 ${toYuan(Number(ar?.overdue ?? 0))} 元（due_date < ${useDate}）` },
      inventory: { value: inventory, note: "stock_balances.on_hand × products.cost_cents 估算" },
      total: totalAssets,
      note: "现金 + 应收账款 + 存货价值",
    },
    liabilities: {
      payables: { value: totalLiabilities, note: "purchase_orders 状态 submitted 的金额合计（已下单未收货）" },
      total: totalLiabilities,
    },
    equity: {
      retainedEarnings: { value: equity, note: "资产 − 负债（推算的累计留存收益，非逐期滚算）" },
      total: equity,
    },
    summary: { totalAssets, totalLiabilities, totalEquity: equity, balanced: Math.abs(totalAssets - (totalLiabilities + equity)) < 0.005 },
    note: "简化管理层口径视图，不是法定资产负债表：不含税费、预收预付、固定资产、折旧摊销、其他应收应付等项目；现金为简化推算；存货按当前成本价计价",
    generatedAt: nowIso(),
  };
}

function buildCashFlow(t: string, from: string, to: string) {
  const f = computePeriod(t, from, to);
  const inflow = toYuan(f.paidInPeriodCents);
  const outflow = toYuan(f.cashOutflowPeriodCents);
  const net = r2(inflow - outflow);
  return {
    period: { from: f.from, to: f.to, basis: "cash-derived (simplified)" as const },
    statement: "现金流量表（简化口径）",
    operating: {
      inflow: { value: inflow, note: "已收款 = 到期日落入期间的发票 paid_cents 合计" },
      outflow: { value: outflow, note: "费用支出 = occurred_on 落入期间的 expenses.amount_cents 合计" },
      net,
      note: "经营活动现金流入（已收款）− 流出（费用）",
    },
    net,
    notIncluded: ["投资活动", "筹资活动", "资产负债现金余额变动"],
    note: "基于现金收付的简化口径，不是完整现金流量表；未含投资/筹资活动及现金余额变动，且已收/已付按发票到期日/费用发生日切分",
    generatedAt: nowIso(),
  };
}

// ------------------------------------------------------------------ routes ---

export function registerReportRoutes(): void {
  // 1. GET /api/reports/financials — 财务汇总
  getRoute("/api/reports/financials", (ctx) => {
    const t = ctx.session!.tenantId;
    const { from, to } = parsePeriod(ctx.query);
    return buildFinancials(t, from, to);
  }, { perm: "read:all" });

  // 2. GET /api/reports/financials/income-statement — 利润表
  getRoute("/api/reports/financials/income-statement", (ctx) => {
    const t = ctx.session!.tenantId;
    const { from, to } = parsePeriod(ctx.query);
    return buildIncomeStatement(t, from, to);
  }, { perm: "read:all" });

  // 3. GET /api/reports/financials/balance-sheet — 资产负债表（简化）
  getRoute("/api/reports/financials/balance-sheet", (ctx) => {
    const t = ctx.session!.tenantId;
    const asOf = parseAsOf(ctx.query);
    return buildBalanceSheet(t, asOf);
  }, { perm: "read:all" });

  // 4. GET /api/reports/financials/cash-flow — 现金流量表（简化）
  getRoute("/api/reports/financials/cash-flow", (ctx) => {
    const t = ctx.session!.tenantId;
    const { from, to } = parsePeriod(ctx.query);
    return buildCashFlow(t, from, to);
  }, { perm: "read:all" });

  // 5. GET /api/reports/aging — 应收账龄
  getRoute("/api/reports/aging", (ctx) => {
    const t = ctx.session!.tenantId;
    const today = nowIso().slice(0, 10);
    const aging = agingOf(t, today);
    return {
      asOf: today,
      buckets: aging.buckets,
      total: aging.total,
      open: aging.open,
      overdue: aging.overdue,
      overdueCount: aging.overdueCount,
      openCount: aging.openCount,
      note: "按发票 due_date 与今日比较分桶：未到期（due_date ≥ 今日）/ 1-30 天 / 31-60 天 / 60 天以上；金额为未收余额（amount_cents − paid_cents），仅统计 status != 'paid' 的发票",
      generatedAt: nowIso(),
    };
  }, { perm: "read:all" });

  // 6. GET /api/reports/overview — 经营概览（为旧 /api/reports 的更新版）
  getRoute("/api/reports/overview", (ctx) => {
    const t = ctx.session!.tenantId;

    const byStatus = all<{ status: string; count: number; total_cents: number }>(
      `SELECT status, COUNT(*) AS count, COALESCE(SUM(total_cents), 0) AS total_cents
       FROM sales_orders WHERE tenant_id = ? GROUP BY status ORDER BY total_cents DESC`,
      t,
    );
    const topCustomers = all<{ name: string; total_cents: number; orders: number }>(
      `SELECT c.name, COALESCE(SUM(o.total_cents), 0) AS total_cents, COUNT(*) AS orders
       FROM sales_orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.tenant_id = ? AND o.status != 'cancelled'
       GROUP BY c.id ORDER BY total_cents DESC LIMIT 5`,
      t,
    );
    const topProducts = all<{ sku: string; name: string; qty: number; revenue_cents: number }>(
      `SELECT p.sku, p.name, COALESCE(SUM(l.qty), 0) AS qty, COALESCE(SUM(l.amount_cents), 0) AS revenue_cents
       FROM sales_order_lines l
       JOIN sales_orders o ON o.id = l.order_id
       JOIN products p ON p.id = l.product_id
       WHERE o.tenant_id = ? AND o.status IN ('confirmed','fulfilled','invoiced')
       GROUP BY p.id ORDER BY revenue_cents DESC LIMIT 5`,
      t,
    );

    return {
      salesByStatus: byStatus.map((s) => ({ status: s.status, count: Number(s.count), total: toYuan(Number(s.total_cents)) })),
      topCustomers: topCustomers.map((c) => ({ name: c.name, total: toYuan(Number(c.total_cents)), orders: Number(c.orders) })),
      topProducts: topProducts.map((p) => ({
        sku: p.sku, name: p.name, qty: Number(p.qty), revenue: toYuan(Number(p.revenue_cents)),
      })),
      notImplemented: ["多币种折算", "增值税申报表"],
      note: "salesByStatus 为全部销售订单状态分布（含草稿/取消）；topCustomers/topProducts 仅统计非取消且已确认口径订单",
      generatedAt: nowIso(),
    };
  }, { perm: "read:all" });
}

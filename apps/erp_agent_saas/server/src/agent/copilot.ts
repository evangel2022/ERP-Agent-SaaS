/**
 * Copilot — rule-based business analysis over LIVE data.
 *
 * The default provider is "none": answers are computed from real SQL rows by
 * deterministic rules. When LLM_PROVIDER is configured, an optional provider
 * may rephrase/aggregate, but the data blocks always come from the database.
 *
 * No fabricated numbers: every structured block quotes a real query.
 */
import { all, get } from "../db/client.js";
import { toYuan } from "../lib/util.js";
import { config } from "../config.js";

export interface CopilotContext {
  tenantName: string;
  role: string;
  page: string;
  selection: string | null;
}

export interface CopilotBlock {
  kind: "kpi" | "table" | "list" | "callout" | "text";
  title?: string;
  text?: string;
  tone?: "info" | "warning" | "danger" | "success";
  columns?: string[];
  rows?: string[][];
  items?: Array<{ text: string; meta?: string; tone?: "good" | "warning" | "danger" | "neutral" }>;
  metrics?: Array<{ label: string; value: string; delta?: number }>;
}

export interface CopilotAnswer {
  id: string;
  question: string;
  summary: string;
  blocks: CopilotBlock[];
  evidence: { source: string; scope: string; confidence: number; method: string };
  actions: Array<{
    id: string; title: string; toolName: string; risk: "R1" | "R2" | "R3";
    params: Array<{ label: string; value: string }>;
    reversible: boolean;
  }>;
  followUps: string[];
  mode: "rule-based";
  provider: string;
}

function answerId(): string {
  return "cp-" + Math.random().toString(36).slice(2, 10);
}

function fmt(n: number): string {
  return n.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}

function receivables(tenantId: string): CopilotAnswer {
  const today = new Date().toISOString().slice(0, 10);
  const rows = all<{ number: string; customer_name: string; outstanding: number; due_date: string }>(
    `SELECT i.number, c.name AS customer_name, (i.amount_cents - i.paid_cents) AS outstanding, i.due_date
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.tenant_id = ? AND i.status != 'paid' ORDER BY i.due_date ASC`, tenantId);
  const overdue = rows.filter((r) => r.due_date < today);
  const totalOverdue = overdue.reduce((a, r) => a + Number(r.outstanding), 0) / 100;
  const totalAll = rows.reduce((a, r) => a + Number(r.outstanding), 0) / 100;

  const top = overdue.slice(0, 5);
  return {
    id: answerId(), question: "分析最近的应收账款风险。",
    summary: `当前有 ${rows.length} 张未结发票，其中 ${overdue.length} 张已逾期，逾期金额合计 ${fmt(totalOverdue)} 元。`,
    blocks: [
      {
        kind: "kpi",
        metrics: [
          { label: "未结应收合计", value: `${fmt(totalAll)} 元` },
          { label: "逾期金额", value: `${fmt(totalOverdue)} 元` },
          { label: "逾期发票", value: `${overdue.length} 张` },
        ],
      },
      {
        kind: "table", title: "逾期分布（按到期日）",
        columns: ["发票号", "客户", "到期日", "未收金额", "逾期天数"],
        rows: top.map((r) => [
          r.number, r.customer_name, r.due_date,
          `${fmt(Number(r.outstanding))} 元`,
          String(Math.max(0, Math.floor((Date.parse(today) - Date.parse(r.due_date)) / 86400000))),
        ]),
      },
      {
        kind: "list", title: "判断依据",
        items: [
          { text: "到期日早于今天且状态非已结清，即计为逾期", tone: "neutral" },
          { text: "金额取发票未收余额（金额 - 已收）", tone: "neutral" },
        ],
      },
    ],
    evidence: {
      source: "invoices JOIN customers",
      scope: `当前租户全部未结发票（${rows.length} 张）`,
      confidence: 1,
      method: "规则：due_date < 今日 且 status != paid",
    },
    actions: overdue.length ? [{
      id: "act-collection", title: "生成催收提醒草稿",
      toolName: "finance.notify_collection", risk: "R1",
      params: [
        { label: "对象", value: `${new Set(overdue.map((o) => o.customer_name)).size} 家逾期客户` },
        { label: "金额", value: `${fmt(totalOverdue)} 元` },
      ],
      reversible: true,
    }] : [],
    followUps: ["查看财务模块", "查看逾期发票"],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

function lowStock(tenantId: string): CopilotAnswer {
  const rows = all<{ product_id: string; sku: string; name: string; on_hand: number; reorder_point: number; warehouse_name: string }>(
    `SELECT sb.product_id, p.sku, p.name, sb.on_hand, sb.reorder_point, w.name AS warehouse_name
     FROM stock_balances sb JOIN products p ON p.id = sb.product_id JOIN warehouses w ON w.id = sb.warehouse_id
     WHERE sb.tenant_id = ? AND sb.on_hand < sb.reorder_point ORDER BY sb.on_hand`, tenantId);
  const over = all<{ n: number }>("SELECT COUNT(*) AS n FROM stock_balances WHERE tenant_id = ?", tenantId)[0]?.n ?? 0;
  return {
    id: answerId(), question: "哪些商品存在库存不足风险？",
    summary: rows.length
      ? `共 ${rows.length} 个物料低于安全库存（共跟踪 ${over} 条库存记录）。`
      : `当前没有物料低于安全库存（共跟踪 ${over} 条库存记录）。`,
    blocks: rows.length ? [
      {
        kind: "table", title: "低于安全库存的物料",
        columns: ["SKU", "产品", "仓库", "现存", "安全库存", "缺口"],
        rows: rows.slice(0, 8).map((r) => [
          r.sku, r.name, r.warehouse_name, String(r.on_hand), String(r.reorder_point),
          String(Math.max(0, Number(r.reorder_point) - Number(r.on_hand))),
        ]),
      },
      {
        kind: "callout", tone: "warning",
        text: "补货建议需要人工审批后才会执行；当前不会自动补货。",
      },
    ] : [{ kind: "callout", tone: "success", text: "库存状态正常。" }],
    evidence: {
      source: "stock_balances JOIN products JOIN warehouses",
      scope: "当前租户全部仓库库存",
      confidence: 1,
      method: "规则：on_hand < reorder_point",
    },
    actions: rows.length ? [{
      id: "act-replenish", title: "创建补货建议（需审批）",
      toolName: "inventory.create_replenishment_draft", risk: "R2",
      params: rows.slice(0, 3).map((r) => ({ label: r.sku, value: `建议补货 ${Math.max(1, Number(r.reorder_point) - Number(r.on_hand))}` })),
      reversible: true,
    }] : [],
    followUps: ["查看库存管理", "查看低库存明细"],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

function monthlySummary(tenantId: string): CopilotAnswer {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0, 7) + "-01";
  const orders = all<{ number: string; customer_name: string; status: string; total_cents: number; order_date: string }>(
    `SELECT o.number, c.name AS customer_name, o.status, o.total_cents, o.order_date
     FROM sales_orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.tenant_id = ? AND o.order_date >= ? ORDER BY o.order_date DESC`, tenantId, monthStart);
  const revenue = orders.filter((o) => o.status !== "cancelled").reduce((a, o) => a + Number(o.total_cents), 0) / 100;
  const margin = get<{ revenue: number; cost: number }>(
    `SELECT COALESCE(SUM(l.amount_cents),0) AS revenue, COALESCE(SUM(l.qty * p.cost_cents),0) AS cost
     FROM sales_order_lines l JOIN sales_orders o ON o.id = l.order_id JOIN products p ON p.id = l.product_id
     WHERE o.tenant_id = ? AND o.status IN ('confirmed','fulfilled','invoiced')`, tenantId);
  const grossProfit = toYuan(margin?.revenue ?? 0) - toYuan(margin?.cost ?? 0);
  const pendingApprovals = get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE tenant_id = ? AND status='pending'", tenantId)?.n ?? 0;
  const low = get<{ n: number }>("SELECT COUNT(*) AS n FROM stock_balances WHERE tenant_id = ? AND on_hand < reorder_point", tenantId)?.n ?? 0;

  return {
    id: answerId(), question: "总结本月企业经营情况。",
    summary: `本月共 ${orders.length} 张销售订单，有效收入 ${fmt(revenue)} 元，毛利 ${fmt(grossProfit)} 元。`,
    blocks: [
      {
        kind: "kpi",
        metrics: [
          { label: "本月订单", value: `${orders.length} 张` },
          { label: "本月收入", value: `${fmt(revenue)} 元` },
          { label: "毛利", value: `${fmt(grossProfit)} 元` },
          { label: "待审批", value: `${pendingApprovals} 项` },
        ],
      },
      {
        kind: "list", title: "关键变化",
        items: [
          { text: `本月订单中已确认/已出库/已开票的毛利按成本价计算`, meta: `利润 ${fmt(grossProfit)} 元`, tone: grossProfit >= 0 ? "good" : "warning" },
          { text: `低于安全库存的物料`, meta: `${low} 个`, tone: low > 0 ? "warning" : "neutral" },
          { text: `待处理审批`, meta: `${pendingApprovals} 项`, tone: pendingApprovals > 0 ? "warning" : "neutral" },
        ],
      },
    ],
    evidence: {
      source: "sales_orders / sales_order_lines / approvals / stock_balances",
      scope: `本月（${monthStart} 起）当前租户`,
      confidence: 1,
      method: "汇总 SQL 聚合，无估算",
    },
    actions: [],
    followUps: ["分析最近的应收账款风险。", "哪些商品存在库存不足风险？"],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

function weeklyFollowUps(tenantId: string): CopilotAnswer {
  const rows = all<{ name: string; phone: string; email: string; industry: string; outstanding: number }>(
    `SELECT c.name, c.phone, c.email, c.industry,
            COALESCE((SELECT SUM(i.amount_cents - i.paid_cents) FROM invoices i WHERE i.customer_id = c.id AND i.status != 'paid'), 0) AS outstanding
     FROM customers c WHERE c.tenant_id = ? ORDER BY outstanding DESC LIMIT 8`, tenantId);
  return {
    id: answerId(), question: "帮我整理本周需要跟进的客户。",
    summary: `按未收余额排序，前 ${rows.length} 家客户建议本周跟进。`,
    blocks: [{
      kind: "table", title: "本周跟进清单",
      columns: ["客户", "行业", "未收余额", "联系方式"],
      rows: rows.map((r) => [r.name, r.industry ?? "—", `${fmt(Number(r.outstanding))} 元`, r.phone ?? r.email ?? "—"]),
    }, {
      kind: "callout", tone: "info",
      text: "清单依据未收余额排序，所有数据来自当前租户发票。",
    }],
    evidence: {
      source: "customers + invoices",
      scope: "当前租户全部活跃客户",
      confidence: 1,
      method: "按未收余额降序取前 8",
    },
    actions: [],
    followUps: ["分析最近的应收账款风险。"],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

function expenseExplanation(tenantId: string): CopilotAnswer {
  const rows = all<{ category: string; amount_cents: number }>(
    "SELECT category, SUM(amount_cents) AS amount_cents FROM expenses WHERE tenant_id = ? GROUP BY category ORDER BY amount_cents DESC", tenantId);
  const total = rows.reduce((a, r) => a + Number(r.amount_cents), 0) / 100;
  return {
    id: answerId(), question: "解释本月费用变化。",
    summary: rows.length ? `共 ${rows.length} 个费用类别，合计 ${fmt(total)} 元。` : "当前没有记录任何费用。",
    blocks: rows.length ? [{
      kind: "table", title: "费用拆解",
      columns: ["类别", "金额", "占比"],
      rows: rows.map((r) => [r.category, `${fmt(Number(r.amount_cents) / 100)} 元`, `${total > 0 ? Math.round((Number(r.amount_cents) / 100 / total) * 100) : 0}%`]),
    }] : [{ kind: "callout", tone: "info", text: "在财务模块新增费用后可再次查询。" }],
    evidence: {
      source: "expenses",
      scope: "当前租户全部费用记录",
      confidence: 1,
      method: "按类别聚合 SUM(amount_cents)",
    },
    actions: [],
    followUps: ["总结本月企业经营情况。"],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

function purchaseSuggestion(tenantId: string): CopilotAnswer {
  const low = all<{ product_id: string; sku: string; name: string; on_hand: number; reorder_point: number }>(
    `SELECT sb.product_id, p.sku, p.name, sb.on_hand, sb.reorder_point
     FROM stock_balances sb JOIN products p ON p.id = sb.product_id
     WHERE sb.tenant_id = ? AND sb.on_hand < sb.reorder_point ORDER BY sb.on_hand`, tenantId);
  return {
    id: answerId(), question: "生成一份采购建议。",
    summary: low.length ? `${low.length} 个物料建议补货。` : "当前没有需要补货的物料。",
    blocks: low.length ? [{
      kind: "table", title: "采购建议明细",
      columns: ["SKU", "产品", "现存", "安全库存", "建议采购数量"],
      rows: low.map((r) => [r.sku, r.name, String(r.on_hand), String(r.reorder_point),
        String(Math.max(1, Number(r.reorder_point) * 2 - Number(r.on_hand)))]),
    }, {
      kind: "callout", tone: "info",
      text: "建议数量按（安全库存×2 - 现存）计算；执行补货需经人工审批。",
    }] : [{ kind: "callout", tone: "success", text: "无需采购建议。" }],
    evidence: {
      source: "stock_balances JOIN products",
      scope: "当前租户全部仓库",
      confidence: 1,
      method: "规则：on_hand < reorder_point",
    },
    actions: low.length ? [{
      id: "act-po", title: "创建补货建议（需审批）",
      toolName: "inventory.create_replenishment_draft", risk: "R2",
      params: low.slice(0, 3).map((r) => ({ label: r.sku, value: `建议采购 ${Math.max(1, Number(r.reorder_point) * 2 - Number(r.on_hand))}` })),
      reversible: true,
    }] : [],
    followUps: ["查看采购管理"],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

function fallback(question: string, ctx: CopilotContext): CopilotAnswer {
  return {
    id: answerId(), question,
    summary: "我目前只能处理以下业务分析场景，或回答与当前页面数据相关的问题。",
    blocks: [
      {
        kind: "list", title: "我可以回答的问题",
        items: [
          { text: "总结本月企业经营情况。" },
          { text: "分析最近的应收账款风险。" },
          { text: "哪些商品存在库存不足风险？" },
          { text: "帮我整理本周需要跟进的客户。" },
          { text: "解释本月费用变化。" },
          { text: "生成一份采购建议。" },
        ],
      },
      {
        kind: "callout", tone: "info",
        text: `当前上下文：页面 ${ctx.page}，租户 ${ctx.tenantName}，角色 ${ctx.role}。`,
      },
    ],
    evidence: {
      source: "无（未匹配预设场景）",
      scope: "—",
      confidence: 0,
      method: "未调用模型；请使用推荐问题之一",
    },
    actions: [],
    followUps: [],
    mode: "rule-based",
    provider: "rule-engine",
  };
}

export function answerQuestion(question: string, ctx: CopilotContext, tenantId: string): CopilotAnswer {
  const q = question.trim().toLowerCase();
  const has = (...words: string[]) => words.some((w) => q.includes(w));
  if (has("应收", "账期", "逾期", "回款")) return receivables(tenantId);
  if (has("库存不足", "安全库存", "缺货", "补货") && !has("采购")) return lowStock(tenantId);
  if (has("经营", "总结", "总体", "概况")) return monthlySummary(tenantId);
  if (has("跟进", "客户")) return weeklyFollowUps(tenantId);
  if (has("费用", "成本")) return expenseExplanation(tenantId);
  if (has("采购建议", "采购")) return purchaseSuggestion(tenantId);
  return fallback(question, ctx);
}

export function providerName(): string {
  return config.llmProvider === "none" ? "rule-engine (LLM 未配置)" : config.llmProvider;
}

/**
 * LLM-backed AI endpoints (OSS 0.2.0).
 *
 *   GET  /api/ai/status   → provider status + usage ring buffer summary (no secrets)
 *   POST /api/ai/analyze  → grounded answer from REAL tenant data via the LLM,
 *                           degrading to the deterministic rule engine on any
 *                           configuration/transport failure.
 *
 * Safety properties:
 *   • the model only sees data queried server-side for the caller's tenant
 *   • if the LLM is unconfigured or fails, we never fabricate an answer: we
 *     return the rule-engine baseline with `degraded: true` and `llmError`
 *   • all endpoints are tenant-scoped from the session
 */
import { getRoute, postRoute } from "../http.js";
import { all, get } from "../db/client.js";
import { asObject, oneOf, str } from "../lib/validate.js";
import { toYuan } from "../lib/util.js";
import { answerQuestion, type CopilotContext } from "../agent/copilot.js";
import { config } from "../config.js";
import { log } from "../lib/log.js";
import { LlmError } from "../llm/types.js";
import {
  clearLlmUsageContext,
  getLlmProvider,
  llmStatus,
  recentLlmUsage,
  setLlmUsageContext,
  usageSummaryByDay,
} from "../llm/deepseek.js";

const SYSTEM_PROMPT =
  "你是 ERP Agent SaaS 的业务分析助手。只能基于提供的真实租户数据回答，不得编造数字。若数据不足请明确说明。用中文回答，输出简洁的要点。";

const MODES = ["auto", "rule", "llm"] as const;
type Mode = (typeof MODES)[number];

interface RealDataSummary {
  tenantName: string;
  generatedAt: string;
  customers: { total: number };
  products: { total: number };
  lowStock: { count: number; items: Array<{ sku: string; name: string; onHand: number; reorderPoint: number }> };
  salesOrders: { open: number; total: number; openAmountYuan: number };
  invoices: { open: number; overdue: number; overdueAmountYuan: number; openAmountYuan: number };
  approvals: { pending: number };
  audit: { recentEvents: number };
  expenses: { totalYuan: number; byCategory: Array<{ category: string; amountYuan: number }> };
}

/** Query REAL tenant data for grounding. Every query is tenant-scoped. */
function buildRealDataSummary(tenantId: string, tenantName: string): RealDataSummary {
  const today = new Date().toISOString().slice(0, 10);
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  const customers = get<{ n: number }>("SELECT COUNT(*) AS n FROM customers WHERE tenant_id = ?", tenantId)?.n ?? 0;
  const products = get<{ n: number }>("SELECT COUNT(*) AS n FROM products WHERE tenant_id = ?", tenantId)?.n ?? 0;

  const lowStockCount = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM stock_balances WHERE tenant_id = ? AND on_hand < reorder_point", tenantId)?.n ?? 0;
  const lowStockItems = all<{ sku: string; name: string; on_hand: number; reorder_point: number }>(
    `SELECT p.sku, p.name, sb.on_hand, sb.reorder_point
     FROM stock_balances sb JOIN products p ON p.id = sb.product_id
     WHERE sb.tenant_id = ? AND sb.on_hand < sb.reorder_point
     ORDER BY sb.on_hand ASC LIMIT 20`, tenantId);

  const orders = get<{ open: number; total: number; open_amount: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN status IN ('draft','confirmed') THEN 1 ELSE 0 END), 0) AS open,
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN status IN ('draft','confirmed') THEN total_cents ELSE 0 END), 0) AS open_amount
     FROM sales_orders WHERE tenant_id = ?`, tenantId);

  const invoices = get<{ open: number; overdue: number; open_amount: number; overdue_amount: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN status != 'paid' THEN 1 ELSE 0 END), 0) AS open,
       COALESCE(SUM(CASE WHEN status != 'paid' AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
       COALESCE(SUM(CASE WHEN status != 'paid' THEN (amount_cents - paid_cents) ELSE 0 END), 0) AS open_amount,
       COALESCE(SUM(CASE WHEN status != 'paid' AND due_date < ? THEN (amount_cents - paid_cents) ELSE 0 END), 0) AS overdue_amount
     FROM invoices WHERE tenant_id = ?`, today, today, tenantId);

  const pendingApprovals = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM approvals WHERE tenant_id = ? AND status = 'pending'", tenantId)?.n ?? 0;

  const recentAudit = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM audit_events WHERE tenant_id = ? AND ts >= ?", tenantId, since)?.n ?? 0;

  const expenseRows = all<{ category: string; amount_cents: number }>(
    "SELECT category, SUM(amount_cents) AS amount_cents FROM expenses WHERE tenant_id = ? GROUP BY category ORDER BY amount_cents DESC LIMIT 10",
    tenantId);

  return {
    tenantName,
    generatedAt: new Date().toISOString(),
    customers: { total: Number(customers) },
    products: { total: Number(products) },
    lowStock: {
      count: Number(lowStockCount),
      items: lowStockItems.map((r) => ({
        sku: r.sku, name: r.name, onHand: Number(r.on_hand), reorderPoint: Number(r.reorder_point),
      })),
    },
    salesOrders: {
      open: Number(orders?.open ?? 0),
      total: Number(orders?.total ?? 0),
      openAmountYuan: toYuan(Number(orders?.open_amount ?? 0)),
    },
    invoices: {
      open: Number(invoices?.open ?? 0),
      overdue: Number(invoices?.overdue ?? 0),
      overdueAmountYuan: toYuan(Number(invoices?.overdue_amount ?? 0)),
      openAmountYuan: toYuan(Number(invoices?.open_amount ?? 0)),
    },
    approvals: { pending: Number(pendingApprovals) },
    audit: { recentEvents: Number(recentAudit) },
    expenses: {
      totalYuan: toYuan(expenseRows.reduce((a, r) => a + Number(r.amount_cents), 0)),
      byCategory: expenseRows.map((r) => ({ category: r.category, amountYuan: toYuan(Number(r.amount_cents)) })),
    },
  };
}

export function registerAiRoutes(): void {
  // ------------------------------------------------------------- status
  getRoute("/api/ai/status", (ctx) => {
    const t = ctx.session!.tenantId;
    const visible = recentLlmUsage().filter((e) => e.tenantId === undefined || e.tenantId === t);
    return {
      ...llmStatus(),
      usage: usageSummaryByDay(visible),
      recent: visible.slice(-20),
      note: "LLM 未配置时 AI 接口自动降级为规则引擎；状态中不包含任何密钥。",
    };
  }, { perm: "read:all" });

  // ------------------------------------------------------------ analyze
  postRoute("/api/ai/analyze", async (ctx) => {
    const body = asObject(ctx.body);
    // str() rejects missing/empty/non-string values with 400
    const question = str(body, "question", { max: 1000 });
    const mode = oneOf<Mode>(body, "mode", MODES, { optional: true });
    const contextRaw = body.context;
    const page = (contextRaw && typeof contextRaw === "object"
      ? (contextRaw as Record<string, unknown>).page : undefined) as string | undefined;
    const selection = (contextRaw && typeof contextRaw === "object"
      ? (contextRaw as Record<string, unknown>).selection : undefined) as string | undefined;

    const t = ctx.session!.tenantId;
    const tenantName = get<{ name: string }>("SELECT name FROM tenants WHERE id = ?", t)?.name ?? "";
    const copilotCtx: CopilotContext = {
      tenantName,
      role: ctx.session!.role,
      page: page ?? "ai",
      selection: selection ?? null,
    };

    const ruleAnswer = () => answerQuestion(question, copilotCtx, t);
    const provider = getLlmProvider();
    const wantLlm = mode !== "rule" && provider.configured;

    // Rule path: explicitly requested, or LLM not configured.
    if (!wantLlm) {
      const base = ruleAnswer();
      return {
        text: base.summary,
        provider: "rule-engine",
        model: null,
        usage: null,
        elapsedMs: 0,
        mode: "rule",
        degraded: false,
        ruleBaseline: base.summary,
        ...(mode === "llm" && !provider.configured
          ? { llmError: { code: "CONFIG", message: "LLM 未配置，已使用规则引擎回答" } }
          : {}),
      };
    }

    // LLM path: grounded on a server-side, tenant-scoped data summary.
    const summary = buildRealDataSummary(t, tenantName);
    const summaryJson = JSON.stringify(summary).slice(0, Math.max(200, config.llmMaxContextChars));
    const messages = [
      { role: "system" as const, content: SYSTEM_PROMPT },
      { role: "user" as const, content: `${question}\n\n上下文数据JSON:\n${summaryJson}` },
    ];

    setLlmUsageContext({ tenantId: t, userId: ctx.session!.userId });
    try {
      const res = await provider.complete({ messages });
      return {
        text: res.content.trim(),
        provider: provider.name,
        model: res.model,
        usage: res.usage,
        elapsedMs: res.elapsedMs,
        mode: "llm",
        degraded: false,
        ruleBaseline: ruleAnswer().summary,
      };
    } catch (err) {
      // Never fabricate: degrade to the deterministic rule engine, HTTP 200.
      const base = ruleAnswer();
      const llmError = err instanceof LlmError
        ? { code: err.code, message: err.message }
        : { code: "UNKNOWN", message: (err as Error)?.message ?? "LLM 调用失败" };
      log.warn("ai analyze degraded", { code: llmError.code, tenantId: t });
      return {
        text: base.summary,
        provider: "rule-engine",
        model: null,
        usage: null,
        elapsedMs: 0,
        mode: "rule",
        degraded: true,
        ruleBaseline: base.summary,
        llmError,
      };
    } finally {
      clearLlmUsageContext();
    }
  }, { perm: "read:all" });
}

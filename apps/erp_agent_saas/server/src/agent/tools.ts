/**
 * Tool registry + policy engine.
 *
 * Every tool declares a risk class and whether it needs approval. Anything not
 * in this registry is denied. A hard-forbidden list is checked FIRST and can
 * never be overridden by approval.
 */
import { applyStockMovement } from "../routes/stock.js";
import { get, run, all, withTransaction } from "../db/client.js";
import { createApproval, consumeApproval } from "../routes/approvals.js";
import { nowIso, uuid, toYuan, toCents } from "../lib/util.js";
import { analyzeInventoryRisk, replenishmentSuggestions } from "../inventory/service.js";
import { createDraft, executeDraft, loadDraft } from "../inventory/purchase-drafts.js";

export type Risk = "R0" | "R1" | "R2" | "R3";

export interface ToolContext {
  tenantId: string;
  actor: string;
  runId: string;
  stepId: string;
}

export interface ToolResult {
  summary: string;
  data?: unknown;
}

export interface JsonSchema {
  type: "object";
  properties?: Record<string, { type: string; description?: string; enum?: string[]; minimum?: number }>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  risk: Risk;
  requiresApproval: boolean;
  /** JSON schema for the tool arguments (validated before execute). */
  inputSchema?: JsonSchema;
  /** JSON schema for the tool result data (documentation). */
  outputSchema?: JsonSchema;
  /** execute is called ONLY after schema + policy + approval checks pass. */
  execute: (ctx: ToolContext, args: Record<string, unknown>) => ToolResult;
}

/**
 * Capabilities that can NEVER be autonomously executed, regardless of any
 * approval. Kept as name patterns so future tool names cannot slip through.
 */
export const FORBIDDEN_CAPABILITIES = [
  "payment", "transfer", "bank", "privilege", "escalate", "admin",
  "sql", "shell", "python", "exec", "delete_audit", "tamper",
];

export function isForbidden(toolName: string): boolean {
  const n = toolName.toLowerCase();
  return FORBIDDEN_CAPABILITIES.some((p) => n.includes(p));
}

function requireTenantProduct(tenantId: string, productId: string): void {
  if (!get("SELECT 1 FROM products WHERE tenant_id=? AND id=?", tenantId, productId)) {
    throw new Error(`产品不存在: ${productId}`);
  }
}

export const TOOLS: ToolDef[] = [
  {
    name: "inventory.query_low_stock",
    title: "查询低库存物料",
    risk: "R0",
    requiresApproval: false,
    execute: (ctx) => {
      const rows = all<{ product_id: string; name: string; on_hand: number; reorder_point: number }>(
        `SELECT sb.product_id, p.name, sb.on_hand, sb.reorder_point
         FROM stock_balances sb JOIN products p ON p.id = sb.product_id
         WHERE sb.tenant_id = ? AND sb.on_hand < sb.reorder_point ORDER BY sb.on_hand`, ctx.tenantId);
      return {
        summary: `${rows.length} 个物料低于安全库存`,
        data: rows.map((r) => ({ productId: r.product_id, name: r.name, onHand: r.on_hand, reorderPoint: r.reorder_point })),
      };
    },
  },
  {
    name: "sales.query_orders",
    title: "查询销售订单",
    risk: "R0",
    requiresApproval: false,
    execute: (ctx, args) => {
      const rows = all<{ id: string; number: string; customer_name: string; status: string; total_cents: number }>(
        `SELECT o.id, o.number, c.name AS customer_name, o.status, o.total_cents
         FROM sales_orders o JOIN customers c ON c.id = o.customer_id
         WHERE o.tenant_id = ? ORDER BY o.created_at DESC LIMIT 10`, ctx.tenantId);
      const status = String(args.status ?? "");
      const filtered = status ? rows.filter((r) => r.status === status) : rows;
      return {
        summary: `${filtered.length} 张销售订单`,
        data: filtered.map((r) => ({ id: r.id, number: r.number, customer: r.customer_name, status: r.status, total: toYuan(r.total_cents) })),
      };
    },
  },
  {
    name: "finance.query_receivables",
    title: "查询应收账款",
    risk: "R0",
    requiresApproval: false,
    execute: (ctx) => {
      const rows = all<{ id: string; number: string; customer_name: string; due_date: string; outstanding: number }>(
        `SELECT i.id, i.number, c.name AS customer_name, i.due_date, (i.amount_cents - i.paid_cents) AS outstanding
         FROM invoices i JOIN customers c ON c.id = i.customer_id
         WHERE i.tenant_id = ? AND i.status != 'paid' ORDER BY i.due_date ASC`, ctx.tenantId);
      const today = nowIso().slice(0, 10);
      const overdue = rows.filter((r) => r.due_date < today);
      return {
        summary: `逾期应收合计 ${toYuan(overdue.reduce((a, r) => a + Number(r.outstanding), 0))} 元`,
        data: rows.map((r) => ({ id: r.id, number: r.number, customer: r.customer_name, dueDate: r.due_date, outstanding: toYuan(Number(r.outstanding)), overdue: r.due_date < today })),
      };
    },
  },
  {
    name: "inventory.create_replenishment_draft",
    title: "创建补货建议（草稿）",
    risk: "R2",
    requiresApproval: true,
    execute: (ctx, args) => {
      const productId = String(args.productId ?? "");
      const qty = Number(args.qty ?? 0);
      requireTenantProduct(ctx.tenantId, productId);
      if (!Number.isInteger(qty) || qty <= 0) throw new Error("补货数量必须为正整数");
      return { summary: `已记录补货建议：产品 ${productId} × ${qty}（未改动库存）`, data: { productId, qty } };
    },
  },
  {
    name: "inventory.adjust_stock",
    title: "调整库存",
    risk: "R2",
    requiresApproval: true,
    execute: (ctx, args) => {
      const productId = String(args.productId ?? "");
      const delta = Number(args.delta ?? 0);
      const warehouse = get<{ id: string }>("SELECT id FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1", ctx.tenantId);
      if (!warehouse) throw new Error("没有可用仓库");
      requireTenantProduct(ctx.tenantId, productId);
      const result = applyStockMovement({
        tenantId: ctx.tenantId, productId, warehouseId: warehouse.id,
        delta, kind: delta >= 0 ? "receipt" : "issue", reference: `agent:${ctx.runId}`,
      });
      return { summary: `库存调整 ${delta > 0 ? "+" : ""}${delta}，剩余 ${result.onHand}`, data: { onHand: result.onHand } };
    },
  },
  {
    name: "sales.quote_update",
    title: "更新销售报价",
    risk: "R2",
    requiresApproval: true,
    execute: (_ctx, args) => ({ summary: `报价更新草稿：${String(args.note ?? "")}`, data: args }),
  },
  {
    name: "finance.notify_collection",
    title: "发送催收提醒（草稿）",
    risk: "R1",
    requiresApproval: false,
    inputSchema: { type: "object", properties: { customer: { type: "string" } }, additionalProperties: true },
    outputSchema: { type: "object", properties: { customer: { type: "string" } } },
    execute: (ctx, args) => ({ summary: `催收提醒草稿：${String(args.customer ?? "")}`, data: args }),
  },
  // ---------------------------------------------------- OSS 0.2.0 tools --
  {
    name: "customer.query_profile",
    title: "查询客户档案与往来",
    risk: "R0",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: { customerId: { type: "string", description: "客户 ID（可选，缺省为全部客户）" } },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { customers: { type: "array" }, outstandingTotal: { type: "number" } },
    },
    execute: (ctx, args) => {
      const customerId = args.customerId ? String(args.customerId) : null;
      const params: unknown[] = [ctx.tenantId];
      let where = "WHERE c.tenant_id = ?";
      if (customerId) {
        where += " AND c.id = ?";
        params.push(customerId);
      }
      const rows = all<{
        id: string; code: string; name: string; industry: string | null; credit_limit_cents: number;
        open_orders: number; outstanding_cents: number;
      }>(
        `SELECT c.id, c.code, c.name, c.industry, c.credit_limit_cents,
                COALESCE((SELECT COUNT(*) FROM sales_orders o WHERE o.customer_id = c.id AND o.tenant_id = c.tenant_id AND o.status NOT IN ('cancelled','fulfilled','invoiced')), 0) AS open_orders,
                COALESCE((SELECT SUM(i.amount_cents - i.paid_cents) FROM invoices i WHERE i.customer_id = c.id AND i.tenant_id = c.tenant_id AND i.status != 'paid'), 0) AS outstanding_cents
         FROM customers c ${where} ORDER BY outstanding_cents DESC LIMIT 15`,
        ...(params as never[]),
      );
      const outstandingTotal = rows.reduce((a, r) => a + Number(r.outstanding_cents), 0) / 100;
      return {
        summary: `${rows.length} 家客户，未收余额合计 ${outstandingTotal.toLocaleString("zh-CN")} 元`,
        data: {
          customers: rows.map((r) => ({
            id: r.id, code: r.code, name: r.name, industry: r.industry,
            creditLimit: Number(r.credit_limit_cents) / 100, openOrders: r.open_orders,
            outstanding: Number(r.outstanding_cents) / 100,
          })),
          outstandingTotal,
        },
      };
    },
  },
  {
    name: "sales.analyze_orders",
    title: "分析销售订单",
    risk: "R0",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", enum: ["draft", "confirmed", "fulfilled", "cancelled"] } },
      additionalProperties: false,
    },
    execute: (ctx, args) => {
      const rows = all<{ status: string; n: number; total_cents: number }>(
        "SELECT status, COUNT(*) AS n, COALESCE(SUM(total_cents),0) AS total_cents FROM sales_orders WHERE tenant_id = ? GROUP BY status",
        ctx.tenantId,
      );
      const byStatus = rows.reduce<Record<string, { count: number; total: number }>>((acc, r) => {
        acc[r.status] = { count: Number(r.n), total: Number(r.total_cents) / 100 };
        return acc;
      }, {});
      const wanted = typeof args.status === "string" ? args.status : null;
      const filtered = wanted ? { [wanted]: byStatus[wanted] ?? { count: 0, total: 0 } } : byStatus;
      const orderCount = Object.values(filtered).reduce((a, v) => a + v.count, 0);
      const orderTotal = Object.values(filtered).reduce((a, v) => a + v.total, 0);
      return {
        summary: `${orderCount} 张订单，合计 ${orderTotal.toLocaleString("zh-CN")} 元`,
        data: { byStatus: filtered, orderCount, orderTotal },
      };
    },
  },
  {
    name: "sales.create_order_draft",
    title: "创建销售订单草稿（需审批）",
    risk: "R2",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      properties: {
        customerId: { type: "string" },
        productId: { type: "string" },
        qty: { type: "number", minimum: 1 },
      },
      required: ["customerId", "productId", "qty"],
      additionalProperties: false,
    },
    execute: (ctx, args) => {
      const customerId = String(args.customerId ?? "");
      const productId = String(args.productId ?? "");
      const qty = Number(args.qty ?? 0);
      const customer = get<{ id: string; name: string }>("SELECT id, name FROM customers WHERE tenant_id = ? AND id = ?", ctx.tenantId, customerId);
      if (!customer) throw new Error("客户不存在");
      const product = get<{ id: string; sku: string; name: string; price_cents: number; status: string }>(
        "SELECT id, sku, name, price_cents, status FROM products WHERE tenant_id = ? AND id = ?", ctx.tenantId, productId);
      if (!product) throw new Error("产品不存在");
      if (product.status !== "active") throw new Error("产品已停用");
      if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) throw new Error("数量必须为 1-100000 的整数");
      // create a draft order; no stock movement happens until confirm/ship
      const orderId = uuid();
      const count = (get<{ n: number }>("SELECT COUNT(*) AS n FROM sales_orders WHERE tenant_id = ?", ctx.tenantId)?.n) ?? 0;
      const number = `SO-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, "0")}`;
      const now = nowIso();
      const amountCents = qty * Number(product.price_cents);
      withTransaction(() => {
        run(
          "INSERT INTO sales_orders (id, tenant_id, number, customer_id, status, currency, total_cents, owner, order_date, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
          orderId, ctx.tenantId, number, customerId, "draft", "CNY", amountCents, `agent:${ctx.actor}`, now.slice(0, 10), `由 Agent 创建（run ${ctx.runId}）`, now, now,
        );
        run(
          "INSERT INTO sales_order_lines (id, order_id, product_id, qty, unit_price_cents, amount_cents) VALUES (?,?,?,?,?,?)",
          uuid(), orderId, productId, qty, product.price_cents, amountCents,
        );
      });
      return {
        summary: `已创建销售订单草稿 ${number}（${customer.name} × ${product.name} × ${qty}）`,
        data: { orderId, number, customerId, productId, qty, amount: amountCents / 100 },
      };
    },
  },
  {
    name: "production.query_shortages",
    title: "查询生产物料缺口",
    risk: "R0",
    requiresApproval: false,
    inputSchema: { type: "object", properties: { workOrderId: { type: "string", description: "可选：特定工单" } }, additionalProperties: false },
    execute: (ctx, args) => {
      const workOrderId = args.workOrderId ? String(args.workOrderId) : null;
      const params: unknown[] = [ctx.tenantId];
      let where = "WHERE w.tenant_id = ?";
      if (workOrderId) { where += " AND w.id = ?"; params.push(workOrderId); }
      const rows = all<{ work_order_id: string; number: string; product_id: string; sku: string; req: number; issued: number; on_hand: number | null }>(
        `SELECT w.id AS work_order_id, w.number, m.component_product_id AS product_id, p.sku,
                m.required_qty AS req, m.issued_qty AS issued,
                (SELECT SUM(sb.on_hand) FROM stock_balances sb WHERE sb.tenant_id = w.tenant_id AND sb.product_id = p.id) AS on_hand
         FROM work_orders w
         JOIN work_order_materials m ON m.work_order_id = w.id
         JOIN products p ON p.id = m.component_product_id
         ${where} AND w.status IN ('draft','released','in_progress')
         ORDER BY w.number`,
        ...(params as never[]),
      );
      const shortages = rows.filter((r) => Number(r.req) - Number(r.issued) > Number(r.on_hand ?? 0));
      return {
        summary: shortages.length ? `${shortages.length} 个物料存在缺口` : "当前工单物料充足",
        data: {
          total: rows.length,
          shortages: shortages.map((r) => ({
            workOrder: r.number, productId: r.product_id, sku: r.sku,
            required: r.req, issued: r.issued, onHand: r.on_hand ?? 0,
            shortfall: Number(r.req) - Number(r.issued) - Number(r.on_hand ?? 0),
          })),
        },
      };
    },
  },
  {
    name: "approval.recommend",
    title: "生成审批建议",
    risk: "R0",
    requiresApproval: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: (ctx) => {
      const rows = all<{ id: string; title: string; risk: string; reason: string; requested_by: string; requested_at: string }>(
        "SELECT id, title, risk, reason, requested_by, requested_at FROM approvals WHERE tenant_id = ? AND status = 'pending' ORDER BY requested_at ASC LIMIT 20",
        ctx.tenantId,
      );
      const recommended = rows.map((r) => ({
        approvalId: r.id, title: r.title, risk: r.risk, reason: r.reason,
        requestedBy: r.requested_by, requestedAt: r.requested_at,
        // risk-based advice only; never auto-decides
        advice: r.risk === "R3" ? "高风险：建议驳回或要求补充说明" : r.risk === "R2" ? "中风险：核对参数后决策" : "低风险：可按常规流程处理",
      }));
      return {
        summary: `${recommended.length} 项待审批，已生成处理建议（仅建议，不自动决策）`,
        data: { pending: recommended.length, recommendations: recommended },
      };
    },
  },
  // --------------------------------------------- OSS 0.3.0 inventory intel --
  {
    name: "inventory.analyze_risk",
    title: "库存风险分析",
    risk: "R0",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        warehouseId: { type: "string", description: "仓库 ID（可选）" },
        category: { type: "string", description: "物料分类（可选）" },
        risk: { type: "string", enum: ["all", "risk", "out_of_stock", "low", "excess", "ok", "unknown"] },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { summary: { type: "object" }, risk: { type: "array" } },
    },
    execute: (ctx, args) => {
      const result = analyzeInventoryRisk(ctx.tenantId, {
        warehouseId: args.warehouseId ? String(args.warehouseId) : undefined,
        category: args.category ? String(args.category) : undefined,
        risk: args.risk ? String(args.risk) : undefined,
      });
      const risk = result.items.filter((i) => i.risk === "out_of_stock" || i.risk === "low");
      return {
        summary: `库存风险分析：共 ${result.summary.total} 条库存记录，缺货 ${result.summary.out_of_stock}、低库存 ${result.summary.low}、积压 ${result.summary.excess}`,
        data: {
          generatedAt: result.generatedAt,
          summary: result.summary,
          risk: risk.map((i) => ({
            productId: i.productId, warehouseId: i.warehouseId, sku: i.sku, name: i.name,
            onHand: i.onHand, allocated: i.allocated, inTransit: i.inTransit, available: i.available,
            reorderPoint: i.reorderPoint, suggestedQty: i.suggestedQty, risk: i.risk,
            demandBasis: i.demandBasis,
          })),
        },
      };
    },
  },
  {
    name: "inventory.compute_replenishment",
    title: "计算补货建议",
    risk: "R0",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        warehouseId: { type: "string", description: "仓库 ID（可选）" },
        category: { type: "string", description: "物料分类（可选）" },
      },
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { suggestions: { type: "array" } } },
    execute: (ctx, args) => {
      const result = replenishmentSuggestions(ctx.tenantId, {
        warehouseId: args.warehouseId ? String(args.warehouseId) : undefined,
        category: args.category ? String(args.category) : undefined,
      });
      const top = result.items.slice(0, 20).map((i) => ({
        productId: i.productId, warehouseId: i.warehouseId, sku: i.sku, name: i.name,
        suggestedQty: i.suggestedQty, netDemand: i.netDemand, available: i.available,
        inTransit: i.inTransit, safetyStock: i.safetyStock,
        minOrderQty: i.minOrderQty, packMultiple: i.packMultiple,
        risk: i.risk, demandBasis: i.demandBasis,
        unit: i.unit,
        basis: i.basis.map((b) => ({ key: b.key, value: b.value, provenance: b.provenance })),
        missing: i.missing,
      }));
      return {
        summary: `计算得到 ${result.count} 条补货建议（规则型/可解释；不落库）`,
        data: { generatedAt: result.generatedAt, count: result.count, suggestions: top },
      };
    },
  },
  {
    name: "purchasing.create_purchase_draft",
    title: "创建采购草稿（内部）",
    risk: "R2",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      properties: {
        supplierId: { type: "string", description: "供应商 ID" },
        warehouseId: { type: "string", description: "仓库 ID" },
        items: { type: "array", description: "采购明细" },
        note: { type: "string" },
        idempotencyKey: { type: "string" },
      },
      required: ["supplierId", "warehouseId", "items"],
      additionalProperties: false,
    },
    execute: (ctx, args) => {
      const items = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
      if (items.length === 0) throw new Error("采购草稿至少需要一行明细");
      const result = createDraft({
        tenantId: ctx.tenantId, actor: ctx.actor,
        supplierId: String(args.supplierId ?? ""),
        warehouseId: String(args.warehouseId ?? ""),
        note: args.note ? String(args.note) : undefined,
        idempotencyKey: args.idempotencyKey ? String(args.idempotencyKey) : undefined,
        items: items.map((it) => ({
          productId: String(it.productId ?? ""),
          qty: Number(it.qty ?? 0),
          unitPriceCents: it.unitPriceCents === null || it.unitPriceCents === undefined ? null : Number(it.unitPriceCents),
          note: it.note ? String(it.note) : undefined,
        })),
      });
      return {
        summary: `已创建采购草稿 ${result.draft.number}（${result.draft.items?.length ?? 0} 行，内部草稿，未向供应商下单）`,
        data: { draftId: result.draft.id, number: result.draft.number, status: result.draft.status, created: result.created, duplicate: result.duplicate ?? false },
      };
    },
  },
  {
    name: "purchasing.execute_purchase_draft",
    title: "执行已审批采购草稿",
    risk: "R2",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      properties: {
        draftId: { type: "string", description: "采购草稿 ID" },
        supplierId: { type: "string" },
        warehouseId: { type: "string" },
        currency: { type: "string" },
        totalCents: { type: "number" },
        items: { type: "array" },
      },
      required: ["draftId"],
      additionalProperties: true,
    },
    execute: (ctx, args) => {
      // Approval binding is validated by executeTool (tool + args digest) before this runs.
      const draftId = String(args.draftId ?? "");
      const draft = loadDraft(ctx.tenantId, draftId);
      if (!draft) throw new Error("采购草稿不存在");
      if (draft.status !== "approved") throw new Error(`采购草稿状态为 ${draft.status}，需先审批通过`);
      const approvalId = draft.approvalId;
      if (!approvalId) throw new Error("采购草稿缺少审批记录");
      const result = executeDraft({ tenantId: ctx.tenantId, actor: ctx.actor, draftId, approvalId });
      return {
        summary: `已执行采购草稿 ${draft.number} → 本地采购单 ${result.draft.purchaseOrderId ? "已创建(draft)" : ""}（未向供应商发送）`,
        data: {
          draftId, status: result.draft.status,
          purchaseOrderId: result.purchaseOrderId,
          purchaseOrderStatus: "draft",
          duplicate: result.duplicate ?? false,
          result: result.draft.resultJson ? JSON.parse(result.draft.resultJson) : null,
        },
      };
    },
  },
];

// --- schema validation -----------------------------------------------------

/**
 * Validate tool arguments against the tool's inputSchema (when defined).
 * Unknown keys are rejected when additionalProperties === false.
 */
export function validateToolArgs(tool: ToolDef, args: Record<string, unknown>): { ok: true } | { ok: false; message: string } {
  const schema = tool.inputSchema;
  if (!schema) return { ok: true };
  const props = schema.properties ?? {};
  for (const key of Object.keys(args ?? {})) {
    if (!(key in props) && schema.additionalProperties === false) {
      return { ok: false, message: `不允许的参数: ${key}` };
    }
  }
  for (const req of schema.required ?? []) {
    if (args[req] === undefined || args[req] === null || args[req] === "") {
      return { ok: false, message: `缺少必需参数: ${req}` };
    }
  }
  for (const [key, def] of Object.entries(props)) {
    const v = args[key];
    if (v === undefined || v === null) continue;
    if (def.type === "string") {
      if (typeof v !== "string") return { ok: false, message: `参数 ${key} 应为字符串` };
      if (def.enum && !def.enum.includes(v)) return { ok: false, message: `参数 ${key} 取值不在允许范围` };
    }
    if (def.type === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, message: `参数 ${key} 应为数字` };
      if (def.minimum !== undefined && v < def.minimum) return { ok: false, message: `参数 ${key} 必须 >= ${def.minimum}` };
    }
  }
  return { ok: true };
}

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}

// ----------------------------------------------------------------- policy --

export interface PolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  risk: Risk;
  reason: string;
  decision: string;
}

export const POLICY_REVISION = "policy-2026-12-14";

export function evaluatePolicy(toolName: string): PolicyDecision {
  if (isForbidden(toolName)) {
    return { allowed: false, requiresApproval: false, risk: "R3", reason: "永久禁止的能力", decision: "DENY:R3" };
  }
  const tool = findTool(toolName);
  if (!tool) {
    return { allowed: false, requiresApproval: false, risk: "R3", reason: "工具未在白名单中", decision: "DENY:unknown" };
  }
  if (tool.requiresApproval) {
    return {
      allowed: true, requiresApproval: true, risk: tool.risk,
      reason: `${tool.title} 需要人工审批`, decision: `REQUIRE_APPROVAL:${tool.risk}`,
    };
  }
  return {
    allowed: true, requiresApproval: false, risk: tool.risk,
    reason: `${tool.title} 允许自动执行`, decision: `ALLOW:${tool.risk}`,
  };
}

/**
 * Execute a tool on behalf of an agent with full policy + approval gating.
 * Returns the tool result, or throws a policy/approval error.
 */
export function executeTool(
  ctx: ToolContext,
  toolName: string,
  args: Record<string, unknown>,
  opts: { approvalId?: string } = {},
): ToolResult {
  const decision = evaluatePolicy(toolName);
  if (!decision.allowed) {
    throw new Error(`政策拒绝：${decision.reason}`);
  }
  if (decision.requiresApproval) {
    if (!opts.approvalId) {
      throw new Error(`该工具需要人工审批（${toolName}）`);
    }
    consumeApproval(opts.approvalId, ctx.tenantId, toolName, args);
  }
  const tool = findTool(toolName)!;
  const check = validateToolArgs(tool, args ?? {});
  if (!check.ok) throw new Error(`参数校验失败：${check.message}`);
  return tool.execute(ctx, args);
}

/** Create an approval request for a tool that needs one. */
export function requestToolApproval(
  ctx: ToolContext,
  toolName: string,
  args: Record<string, unknown>,
  opts: { title: string; reason: string; objectType: string; objectRef: string; ttlMinutes?: number },
): { id: string; expiresAt: string } {
  const tool = findTool(toolName);
  if (!tool) throw new Error(`未知工具 ${toolName}`);
  const d = createApproval({
    tenantId: ctx.tenantId,
    title: opts.title,
    tool: toolName,
    objectType: opts.objectType,
    objectRef: opts.objectRef,
    args,
    risk: tool.risk,
    reason: opts.reason,
    requestedBy: ctx.actor,
    policyRevision: POLICY_REVISION,
    ttlMinutes: opts.ttlMinutes ?? 60,
    runId: ctx.runId,
    stepId: ctx.stepId,
  });
  return { id: d.id, expiresAt: d.expiresAt };
}




